import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { requireAuth } from "../../middleware/auth.js";
import { recordAuditEntry } from "../audit/service.js";

const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(80),
});

const addressInputSchema = z.object({
  label: z.string().trim().min(2).max(40),
  fullName: z.string().trim().min(2).max(80),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+\- ]{8,16}$/, "Enter a valid contact number"),
  line1: z.string().trim().min(4).max(160),
  line2: z.string().trim().max(160).optional().nullable(),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  postalCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9 -]{4,12}$/, "Enter a valid postal code"),
  countryCode: z.literal("IN").default("IN"),
  isDefault: z.boolean().optional().default(false),
});

export function createIdentityRouter(prisma: PrismaClient, config: AppConfig): Router {
  const router = Router();

  router.get("/me", async (req, res, next) => {
    if (!req.auth) {
      return next(new AppError("UNAUTHORIZED", "Authentication required"));
    }

    try {
      const memberships = await prisma.membership.findMany({
        where: {
          userId: req.auth.user.id,
          status: "ACTIVE",
        },
        include: {
          shop: {
            select: {
              id: true,
              slug: true,
              name: true,
              status: true,
            },
          },
          role: {
            include: {
              permissions: {
                include: {
                  permission: {
                    select: { code: true },
                  },
                },
              },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      });

      res.json({
        user: req.auth.user,
        session: {
          id: req.auth.session.id,
          expiresAt: req.auth.session.expiresAt,
        },
        capabilities: {
          emailDeliveryMode: config.EMAIL_MODE,
          paymentsMode: config.PAYMENTS_MODE,
        },
        memberships: memberships.map((m) => ({
          id: m.id,
          shop: m.shop,
          role: {
            id: m.role.id,
            key: m.role.key,
            name: m.role.name,
            isSystem: m.role.isSystem,
            maxRefundLimitMinor: m.role.maxRefundLimitMinor,
          },
          permissions: m.role.permissions.map((rp) => rp.permission.code),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/me", requireAuth, async (req, res, next) => {
    try {
      const parsed = updateProfileSchema.parse(req.body);
      const updated = await prisma.user.update({
        where: { id: req.auth!.user.id },
        data: { name: parsed.name },
        select: {
          id: true,
          name: true,
          email: true,
          platformRole: true,
          twoFactorEnabled: true,
          emailVerified: true,
        },
      });
      res.json({ user: updated });
    } catch (err) {
      next(err);
    }
  });

  router.get("/sessions", requireAuth, async (req, res, next) => {
    try {
      const sessions = await prisma.session.findMany({
        where: {
          userId: req.auth!.user.id,
          expiresAt: { gt: new Date() },
        },
        select: {
          id: true,
          createdAt: true,
          updatedAt: true,
          expiresAt: true,
          ipAddress: true,
          userAgent: true,
        },
        orderBy: { createdAt: "desc" },
        take: 25,
      });

      res.json({
        currentSessionId: req.auth!.session.id,
        sessions,
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/sessions/:sessionId", requireAuth, async (req, res, next) => {
    try {
      const sessionId = String(req.params.sessionId || "");
      const deleted = await prisma.session.deleteMany({
        where: {
          id: sessionId,
          userId: req.auth!.user.id,
        },
      });
      if (deleted.count === 0) {
        return next(new AppError("NOT_FOUND", "Session not found"));
      }
      await recordAuditEntry(prisma, {
        actorUserId: req.auth!.user.id,
        scopeType: "USER",
        action: "identity.session_revoked",
        targetType: "Session",
        targetId: sessionId,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.post("/sessions/revoke-others", requireAuth, async (req, res, next) => {
    try {
      const deleted = await prisma.session.deleteMany({
        where: {
          userId: req.auth!.user.id,
          id: { not: req.auth!.session.id },
        },
      });
      res.json({ revokedCount: deleted.count });
    } catch (err) {
      next(err);
    }
  });

  router.get("/addresses", requireAuth, async (req, res, next) => {
    try {
      const addresses = await prisma.address.findMany({
        where: { userId: req.auth!.user.id },
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
        take: 20,
      });
      res.json({ addresses });
    } catch (err) {
      next(err);
    }
  });

  router.post("/addresses", requireAuth, async (req, res, next) => {
    try {
      const input = addressInputSchema.parse(req.body);
      const userId = req.auth!.user.id;
      const address = await prisma.$transaction(async (tx) => {
        if (input.isDefault) {
          await tx.address.updateMany({
            where: { userId },
            data: { isDefault: false },
          });
        }
        return tx.address.create({
          data: {
            userId,
            label: input.label,
            fullName: input.fullName,
            phone: input.phone,
            line1: input.line1,
            line2: input.line2 ?? null,
            city: input.city,
            state: input.state,
            postalCode: input.postalCode,
            countryCode: input.countryCode,
            isDefault: input.isDefault,
          },
        });
      });
      res.status(201).json({ address });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/addresses/:addressId", requireAuth, async (req, res, next) => {
    try {
      const addressId = String(req.params.addressId || "");
      const input = addressInputSchema.partial().parse(req.body);
      const userId = req.auth!.user.id;

      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.address.findFirst({
          where: { id: addressId, userId },
        });
        if (!existing) {
          throw new AppError("NOT_FOUND", "Address not found");
        }
        if (input.isDefault) {
          await tx.address.updateMany({
            where: { userId, id: { not: addressId } },
            data: { isDefault: false },
          });
        }
        return tx.address.update({
          where: { id: addressId },
          data: {
            ...(input.label !== undefined ? { label: input.label } : {}),
            ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            ...(input.line1 !== undefined ? { line1: input.line1 } : {}),
            ...(input.line2 !== undefined ? { line2: input.line2 } : {}),
            ...(input.city !== undefined ? { city: input.city } : {}),
            ...(input.state !== undefined ? { state: input.state } : {}),
            ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
            ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
          },
        });
      });

      res.json({ address: updated });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/addresses/:addressId", requireAuth, async (req, res, next) => {
    try {
      const addressId = String(req.params.addressId || "");
      const deleted = await prisma.address.deleteMany({
        where: { id: addressId, userId: req.auth!.user.id },
      });
      if (deleted.count === 0) {
        return next(new AppError("NOT_FOUND", "Address not found"));
      }
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
