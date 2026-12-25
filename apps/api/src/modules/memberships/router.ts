import { canDelegateRole, paginationQuerySchema } from "@marketnest/contracts";
import type { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { requireAuth } from "../../middleware/auth.js";
import { recordAuditEntry } from "../audit/service.js";
import { requireShopCapability, resolveShopAccess } from "../permissions/service.js";

const inviteSchema = z.object({
  email: z.string().trim().email().max(160),
  roleId: z.string().trim().min(1),
});

const acceptInviteSchema = z.object({
  inviteToken: z.string().trim().min(16).max(160),
});

const updateMemberRoleSchema = z.object({
  roleId: z.string().trim().min(1),
});

const transferOwnershipSchema = z.object({
  targetMembershipId: z.string().trim().min(1),
});

function hashInviteToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function createShopMembershipsRouter(prisma: PrismaClient): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    requireShopCapability(prisma, ["staff.invite", "staff.manage"], { requireAny: true }),
    async (req, res, next) => {
      try {
        const shopId = req.shopAccess!.shop.id;
        const [members, invitations] = await Promise.all([
          prisma.membership.findMany({
            where: { shopId, status: { not: "REVOKED" } },
            include: {
              user: { select: { id: true, name: true, email: true, twoFactorEnabled: true } },
              role: { select: { id: true, key: true, name: true, isSystem: true } },
            },
            orderBy: { createdAt: "asc" },
          }),
          prisma.staffInvitation.findMany({
            where: { shopId, status: "PENDING" },
            include: {
              role: { select: { id: true, key: true, name: true } },
            },
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
        ]);

        res.json({ members, invitations });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/invitations",
    requireShopCapability(prisma, "staff.invite"),
    async (req, res, next) => {
      try {
        const input = inviteSchema.parse(req.body);
        const access = req.shopAccess!;
        const normalizedEmail = input.email.toLowerCase();

        const rawToken = crypto.randomBytes(24).toString("base64url");
        const tokenHash = hashInviteToken(rawToken);
        const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);

        const invitation = await prisma.$transaction(async (tx) => {
          const targetRole = await tx.role.findFirst({
            where: { id: input.roleId, shopId: access.shop.id },
            include: {
              permissions: { include: { permission: { select: { code: true } } } },
            },
          });
          if (!targetRole) {
            throw new AppError("NOT_FOUND", "Target role does not belong to this shop");
          }

          const targetCaps = targetRole.permissions.map((p) => p.permission.code);
          const delegation = canDelegateRole({
            actorCapabilities: [...access.capabilities],
            actorIsOwner: access.isOwner,
            actorMaxRefundLimitMinor: access.role.maxRefundLimitMinor,
            targetCapabilities: targetCaps,
            targetMaxRefundLimitMinor: targetRole.maxRefundLimitMinor,
            targetIsOwnerRole: targetRole.isSystem && targetRole.key === "OWNER",
          });
          if (!delegation.allowed) {
            throw new AppError("FORBIDDEN", delegation.reason || "Privilege escalation denied");
          }

          // Enforce active subscription staff seat allowance if shop has an active subscription
          const activeSub = await tx.subscription.findFirst({
            where: { shopId: access.shop.id, status: { in: ["ACTIVE", "TRIAL", "GRACE"] } },
            include: { plan: true },
            orderBy: { createdAt: "desc" },
          });
          if (activeSub) {
            const currentCount = await tx.membership.count({
              where: { shopId: access.shop.id, status: "ACTIVE" },
            });
            if (currentCount >= activeSub.plan.maxStaffSeats) {
              throw new AppError(
                "SUBSCRIPTION_RESTRICTED",
                `Current plan allows up to ${activeSub.plan.maxStaffSeats} active staff seats`,
              );
            }
          }

          const created = await tx.staffInvitation.create({
            data: {
              shopId: access.shop.id,
              email: normalizedEmail,
              roleId: targetRole.id,
              invitedByUserId: req.auth!.user.id,
              tokenHash,
              expiresAt,
            },
          });

          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "SHOP",
            shopId: access.shop.id,
            action: "staff.invitation_created",
            targetType: "StaffInvitation",
            targetId: created.id,
            metadata: { roleId: targetRole.id, roleKey: targetRole.key },
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return created;
        });

        // Returned directly to the authorized shop inviter so they can share it in demo mode
        res.status(201).json({
          invitation: {
            id: invitation.id,
            email: invitation.email,
            roleId: invitation.roleId,
            status: invitation.status,
            expiresAt: invitation.expiresAt,
          },
          inviteToken: rawToken,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    "/:membershipId",
    requireShopCapability(prisma, "staff.manage", { requireMfa: true }),
    async (req, res, next) => {
      try {
        const membershipId = String(req.params.membershipId || "");
        const input = updateMemberRoleSchema.parse(req.body);
        const access = req.shopAccess!;

        const updated = await prisma.$transaction(async (tx) => {
          const targetMembership = await tx.membership.findFirst({
            where: { id: membershipId, shopId: access.shop.id, status: "ACTIVE" },
            include: { role: true },
          });
          if (!targetMembership) {
            throw new AppError("NOT_FOUND", "Active shop membership not found");
          }

          const targetRole = await tx.role.findFirst({
            where: { id: input.roleId, shopId: access.shop.id },
            include: {
              permissions: { include: { permission: { select: { code: true } } } },
            },
          });
          if (!targetRole) {
            throw new AppError("NOT_FOUND", "Target role does not belong to this shop");
          }

          const delegation = canDelegateRole({
            actorCapabilities: [...access.capabilities],
            actorIsOwner: access.isOwner,
            actorMaxRefundLimitMinor: access.role.maxRefundLimitMinor,
            targetCapabilities: targetRole.permissions.map((p) => p.permission.code),
            targetMaxRefundLimitMinor: targetRole.maxRefundLimitMinor,
            targetIsOwnerRole: targetRole.isSystem && targetRole.key === "OWNER",
          });
          if (!delegation.allowed) {
            throw new AppError("FORBIDDEN", delegation.reason || "Privilege escalation denied");
          }

          const wasOwner = targetMembership.role.isSystem && targetMembership.role.key === "OWNER";
          const willBeOwner = targetRole.isSystem && targetRole.key === "OWNER";

          if (wasOwner && !willBeOwner) {
            // Lock OWNER memberships in this shop so concurrent requests cannot remove the final owner
            const ownerRows = await tx.$queryRaw<Array<{ id: string }>>`
              SELECT m."id"
              FROM memberships m
              JOIN roles r ON m."roleId" = r."id"
              WHERE m."shopId" = ${access.shop.id}
                AND m."status" = 'ACTIVE'
                AND r."isSystem" = true
                AND r."key" = 'OWNER'
              FOR UPDATE
            `;
            if (ownerRows.length <= 1) {
              throw new AppError("CONFLICT", "Cannot demote the final shop owner");
            }
          }

          const saved = await tx.membership.update({
            where: { id: targetMembership.id },
            data: { roleId: targetRole.id },
            include: {
              user: { select: { id: true, name: true, email: true } },
              role: { select: { id: true, key: true, name: true } },
            },
          });

          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "SHOP",
            shopId: access.shop.id,
            action: "staff.role_changed",
            targetType: "Membership",
            targetId: saved.id,
            metadata: { previousRoleId: targetMembership.roleId, nextRoleId: targetRole.id },
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return saved;
        });

        res.json({ membership: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    "/:membershipId",
    requireShopCapability(prisma, "staff.manage", { requireMfa: true }),
    async (req, res, next) => {
      try {
        const membershipId = String(req.params.membershipId || "");
        const access = req.shopAccess!;

        await prisma.$transaction(async (tx) => {
          const targetMembership = await tx.membership.findFirst({
            where: { id: membershipId, shopId: access.shop.id, status: "ACTIVE" },
            include: { role: true },
          });
          if (!targetMembership) {
            throw new AppError("NOT_FOUND", "Active shop membership not found");
          }

          if (targetMembership.role.isSystem && targetMembership.role.key === "OWNER") {
            const ownerRows = await tx.$queryRaw<Array<{ id: string }>>`
              SELECT m."id"
              FROM memberships m
              JOIN roles r ON m."roleId" = r."id"
              WHERE m."shopId" = ${access.shop.id}
                AND m."status" = 'ACTIVE'
                AND r."isSystem" = true
                AND r."key" = 'OWNER'
              FOR UPDATE
            `;
            if (ownerRows.length <= 1) {
              throw new AppError("CONFLICT", "Cannot remove the final shop owner");
            }
          }

          await tx.membership.update({
            where: { id: targetMembership.id },
            data: { status: "REVOKED" },
          });

          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "SHOP",
            shopId: access.shop.id,
            action: "staff.membership_revoked",
            targetType: "Membership",
            targetId: targetMembership.id,
            metadata: { revokedUserId: targetMembership.userId },
            requestId: req.requestId,
            ipAddress: req.ip,
          });
        });

        res.status(204).end();
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

export function createStaffInvitationsAcceptRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.post("/accept", requireAuth, async (req, res, next) => {
    try {
      const input = acceptInviteSchema.parse(req.body);
      const tokenHash = hashInviteToken(input.inviteToken);
      const user = req.auth!.user;

      const membership = await prisma.$transaction(async (tx) => {
        const invite = await tx.staffInvitation.findUnique({
          where: { tokenHash },
          include: { role: true, shop: true },
        });
        if (!invite || invite.status !== "PENDING") {
          throw new AppError("NOT_FOUND", "Valid pending staff invitation not found");
        }
        if (invite.expiresAt.getTime() < Date.now()) {
          await tx.staffInvitation.update({
            where: { id: invite.id },
            data: { status: "EXPIRED" },
          });
          throw new AppError("CONFLICT", "Staff invitation has expired");
        }
        if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
          throw new AppError("FORBIDDEN", "This invitation was issued to a different email address");
        }

        const existingMembership = await tx.membership.findUnique({
          where: { shopId_userId: { shopId: invite.shopId, userId: user.id } },
        });

        const saved = existingMembership
          ? await tx.membership.update({
              where: { id: existingMembership.id },
              data: {
                roleId: invite.roleId,
                status: "ACTIVE",
                invitedByUserId: invite.invitedByUserId,
              },
            })
          : await tx.membership.create({
              data: {
                shopId: invite.shopId,
                userId: user.id,
                roleId: invite.roleId,
                status: "ACTIVE",
                invitedByUserId: invite.invitedByUserId,
              },
            });

        await tx.staffInvitation.update({
          where: { id: invite.id },
          data: {
            status: "ACCEPTED",
            acceptedByUserId: user.id,
          },
        });

        await recordAuditEntry(tx, {
          actorUserId: user.id,
          scopeType: "SHOP",
          shopId: invite.shopId,
          action: "staff.invitation_accepted",
          targetType: "Membership",
          targetId: saved.id,
          metadata: { roleId: invite.roleId, roleKey: invite.role.key },
          requestId: req.requestId,
          ipAddress: req.ip,
        });

        return saved;
      });

      res.status(200).json({ membership });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createShopGovernanceRouter(prisma: PrismaClient): Router {
  const router = Router({ mergeParams: true });

  router.post(
    "/transfer-ownership",
    requireShopCapability(prisma, "staff.manage", { requireMfa: true }),
    async (req, res, next) => {
      try {
        const input = transferOwnershipSchema.parse(req.body);
        const access = req.shopAccess!;

        if (!access.isOwner) {
          return next(new AppError("FORBIDDEN", "Only the current shop owner can transfer ownership"));
        }

        const result = await prisma.$transaction(async (tx) => {
          const freshAccess = await resolveShopAccess(tx, req.auth!.user.id, access.shop.id);
          if (!freshAccess || !freshAccess.isOwner) {
            throw new AppError("FORBIDDEN", "Only the current shop owner can transfer ownership");
          }

          const targetMember = await tx.membership.findFirst({
            where: {
              id: input.targetMembershipId,
              shopId: access.shop.id,
              status: "ACTIVE",
            },
            include: { user: true },
          });
          if (!targetMember) {
            throw new AppError("NOT_FOUND", "Target active shop member not found");
          }
          if (targetMember.userId === req.auth!.user.id) {
            throw new AppError("CONFLICT", "Cannot transfer ownership to yourself");
          }
          if (!targetMember.user.twoFactorEnabled) {
            throw new AppError(
              "MFA_REQUIRED",
              "Target member must enable two-factor authentication before receiving shop ownership",
            );
          }

          const [ownerRole, managerRole] = await Promise.all([
            tx.role.findUniqueOrThrow({
              where: { shopId_key: { shopId: access.shop.id, key: "OWNER" } },
            }),
            tx.role.findUniqueOrThrow({
              where: { shopId_key: { shopId: access.shop.id, key: "MANAGER" } },
            }),
          ]);

          await tx.shop.update({
            where: { id: access.shop.id },
            data: { ownerId: targetMember.userId },
          });

          await tx.membership.update({
            where: { id: targetMember.id },
            data: { roleId: ownerRole.id },
          });

          await tx.membership.update({
            where: { id: freshAccess.membership.id },
            data: { roleId: managerRole.id },
          });

          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "SHOP",
            shopId: access.shop.id,
            action: "shop.ownership_transferred",
            targetType: "Shop",
            targetId: access.shop.id,
            metadata: {
              previousOwnerId: req.auth!.user.id,
              newOwnerId: targetMember.userId,
            },
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return { newOwnerId: targetMember.userId };
        });

        res.json({ transferred: true, ...result });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/audit",
    requireShopCapability(prisma, ["staff.manage", "reports.read"], { requireAny: true }),
    async (req, res, next) => {
      try {
        const query = paginationQuerySchema.parse(req.query);
        const shopId = req.shopAccess!.shop.id;
        const [entries, total] = await Promise.all([
          prisma.auditEntry.findMany({
            where: { shopId },
            orderBy: { createdAt: "desc" },
            skip: (query.page - 1) * query.limit,
            take: query.limit,
            include: {
              actorUser: { select: { id: true, name: true, email: true } },
            },
          }),
          prisma.auditEntry.count({ where: { shopId } }),
        ]);

        res.json({ entries, page: query.page, limit: query.limit, total });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
