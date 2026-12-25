import {
  canDelegateRole,
  MAX_MONEY_MINOR,
  SHOP_CAPABILITIES,
  slugSchema,
} from "@marketnest/contracts";
import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { recordAuditEntry } from "../audit/service.js";
import { ensureCanonicalPermissions, requireShopCapability } from "./service.js";

const capabilityEnum = z.enum(SHOP_CAPABILITIES);

const createRoleSchema = z.object({
  key: slugSchema,
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(240).optional().nullable(),
  capabilities: z.array(capabilityEnum).min(1).max(SHOP_CAPABILITIES.length),
  maxRefundLimitMinor: z.number().int().min(0).max(MAX_MONEY_MINOR).nullable().default(0),
});

const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(240).optional().nullable(),
  capabilities: z.array(capabilityEnum).min(1).max(SHOP_CAPABILITIES.length).optional(),
  maxRefundLimitMinor: z.number().int().min(0).max(MAX_MONEY_MINOR).nullable().optional(),
});

export function createShopRolesRouter(prisma: PrismaClient): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    requireShopCapability(prisma, ["staff.invite", "staff.manage"], { requireAny: true }),
    async (req, res, next) => {
      try {
        const shopId = req.shopAccess!.shop.id;
        const roles = await prisma.role.findMany({
          where: { shopId },
          include: {
            permissions: {
              include: { permission: { select: { code: true } } },
            },
            _count: { select: { memberships: true } },
          },
          orderBy: [{ isSystem: "desc" }, { createdAt: "asc" }],
        });

        res.json({
          roles: roles.map((r) => ({
            id: r.id,
            key: r.key,
            name: r.name,
            description: r.description,
            isSystem: r.isSystem,
            maxRefundLimitMinor: r.maxRefundLimitMinor,
            memberCount: r._count.memberships,
            capabilities: r.permissions.map((p) => p.permission.code),
          })),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/",
    requireShopCapability(prisma, "staff.manage", { requireMfa: true }),
    async (req, res, next) => {
      try {
        const input = createRoleSchema.parse(req.body);
        const access = req.shopAccess!;
        const uniqueCaps = [...new Set(input.capabilities)];

        const delegation = canDelegateRole({
          actorCapabilities: [...access.capabilities],
          actorIsOwner: access.isOwner,
          actorMaxRefundLimitMinor: access.role.maxRefundLimitMinor,
          targetCapabilities: uniqueCaps,
          targetMaxRefundLimitMinor: input.maxRefundLimitMinor,
        });

        if (!delegation.allowed) {
          return next(new AppError("FORBIDDEN", delegation.reason || "Privilege escalation denied"));
        }

        const role = await prisma.$transaction(async (tx) => {
          const permIds = await ensureCanonicalPermissions(tx);
          const existing = await tx.role.findUnique({
            where: { shopId_key: { shopId: access.shop.id, key: input.key } },
          });
          if (existing) {
            throw new AppError("CONFLICT", `Role key "${input.key}" already exists in this shop`);
          }

          const created = await tx.role.create({
            data: {
              shopId: access.shop.id,
              key: input.key,
              name: input.name,
              description: input.description ?? null,
              isSystem: false,
              maxRefundLimitMinor: input.maxRefundLimitMinor,
            },
          });

          await tx.rolePermission.createMany({
            data: uniqueCaps.map((cap) => ({
              roleId: created.id,
              permissionId: permIds.get(cap)!,
            })),
          });

          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "SHOP",
            shopId: access.shop.id,
            action: "permissions.role_created",
            targetType: "Role",
            targetId: created.id,
            metadata: {
              key: created.key,
              capabilities: uniqueCaps,
              maxRefundLimitMinor: created.maxRefundLimitMinor,
            },
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return created;
        });

        res.status(201).json({
          role: {
            ...role,
            capabilities: uniqueCaps,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    "/:roleId",
    requireShopCapability(prisma, "staff.manage", { requireMfa: true }),
    async (req, res, next) => {
      try {
        const roleId = String(req.params.roleId || "");
        const input = updateRoleSchema.parse(req.body);
        const access = req.shopAccess!;

        const updated = await prisma.$transaction(async (tx) => {
          const existing = await tx.role.findFirst({
            where: { id: roleId, shopId: access.shop.id },
            include: {
              permissions: { include: { permission: { select: { code: true } } } },
            },
          });
          if (!existing) {
            throw new AppError("NOT_FOUND", "Role not found in this shop");
          }
          if (existing.isSystem) {
            throw new AppError("CONFLICT", "Built-in system roles cannot be modified");
          }

          const nextCaps = input.capabilities
            ? [...new Set(input.capabilities)]
            : existing.permissions.map((p) => p.permission.code);
          const nextLimit =
            input.maxRefundLimitMinor !== undefined
              ? input.maxRefundLimitMinor
              : existing.maxRefundLimitMinor;

          const delegation = canDelegateRole({
            actorCapabilities: [...access.capabilities],
            actorIsOwner: access.isOwner,
            actorMaxRefundLimitMinor: access.role.maxRefundLimitMinor,
            targetCapabilities: nextCaps,
            targetMaxRefundLimitMinor: nextLimit,
          });
          if (!delegation.allowed) {
            throw new AppError("FORBIDDEN", delegation.reason || "Privilege escalation denied");
          }

          const saved = await tx.role.update({
            where: { id: existing.id },
            data: {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.description !== undefined ? { description: input.description } : {}),
              ...(input.maxRefundLimitMinor !== undefined
                ? { maxRefundLimitMinor: input.maxRefundLimitMinor }
                : {}),
            },
          });

          if (input.capabilities) {
            const permIds = await ensureCanonicalPermissions(tx);
            await tx.rolePermission.deleteMany({ where: { roleId: existing.id } });
            await tx.rolePermission.createMany({
              data: nextCaps.map((cap) => ({
                roleId: existing.id,
                permissionId: permIds.get(cap)!,
              })),
            });
          }

          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "SHOP",
            shopId: access.shop.id,
            action: "permissions.role_updated",
            targetType: "Role",
            targetId: saved.id,
            metadata: { capabilities: nextCaps, maxRefundLimitMinor: saved.maxRefundLimitMinor },
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return { ...saved, capabilities: nextCaps };
        });

        res.json({ role: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
