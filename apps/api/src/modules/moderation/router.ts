import {
  moneyMinorSchema,
  paginationQuerySchema,
  sanitizeCsvCell,
  slugSchema,
} from "@marketnest/contracts";
import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import type { JobRunner } from "../../jobs/runner.js";
import { AppError } from "../../lib/errors.js";
import { requireAuth, requirePlatformCapability } from "../../middleware/auth.js";
import { recordAuditEntry } from "../audit/service.js";
import { ensureDefaultPlans } from "../subscriptions/service.js";

const shopStatusUpdateSchema = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED"]),
  reason: z.string().trim().min(5).max(300),
});

const moderateListingSchema = z.object({
  moderationStatus: z.enum(["APPROVED", "FLAGGED", "REMOVED"]),
  notes: z.string().trim().max(400).optional().default(""),
});

const upsertPlanSchema = z.object({
  code: slugSchema,
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().min(5).max(300),
  monthlyPriceMinor: moneyMinorSchema,
  maxActiveProducts: z.number().int().min(1).max(10_000),
  maxStaffSeats: z.number().int().min(1).max(500),
  commissionBps: z.number().int().min(0).max(5_000),
  isActive: z.boolean().default(true),
});

const createDisputeSchema = z.object({
  parentOrderId: z.string().trim().min(1),
  sellerOrderId: z.string().trim().min(1).optional(),
  subject: z.string().trim().min(4).max(140),
  description: z.string().trim().min(10).max(2000),
});

const updateDisputeSchema = z.object({
  status: z.enum(["INVESTIGATING", "RESOLVED", "CLOSED"]),
  resolutionNotes: z.string().trim().min(4).max(1000),
});

export function createCustomerDisputesRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/mine", requireAuth, async (req, res, next) => {
    try {
      const disputes = await prisma.supportDispute.findMany({
        where: { userId: req.auth!.user.id },
        include: {
          parentOrder: { select: { orderNumber: true } },
          sellerOrder: { select: { sellerOrderNumber: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 30,
      });
      res.json({ disputes });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", requireAuth, async (req, res, next) => {
    try {
      const input = createDisputeSchema.parse(req.body);
      const userId = req.auth!.user.id;

      const order = await prisma.parentOrder.findFirst({
        where: { id: input.parentOrderId, userId },
      });
      if (!order) {
        return next(new AppError("NOT_FOUND", "Order not found"));
      }
      if (input.sellerOrderId) {
        const so = await prisma.sellerOrder.findFirst({
          where: { id: input.sellerOrderId, parentOrderId: order.id },
        });
        if (!so) {
          return next(new AppError("NOT_FOUND", "Seller order not found on this order"));
        }
      }

      const dispute = await prisma.supportDispute.create({
        data: {
          parentOrderId: order.id,
          sellerOrderId: input.sellerOrderId ?? null,
          userId,
          subject: input.subject,
          description: input.description,
          status: "OPEN",
        },
      });
      res.status(201).json({ dispute });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createAdminPlatformRouter(prisma: PrismaClient, jobs: JobRunner): Router {
  const router = Router();

  // 1. Shop review & suspension (MODERATOR + SUPER_ADMIN)
  router.get("/shops", requirePlatformCapability("shops.suspend"), async (req, res, next) => {
    try {
      const query = paginationQuerySchema.parse(req.query);
      const [shops, total] = await Promise.all([
        prisma.shop.findMany({
          include: {
            owner: { select: { id: true, name: true, email: true } },
            _count: { select: { products: true, sellerOrders: true } },
          },
          orderBy: { createdAt: "desc" },
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        prisma.shop.count(),
      ]);
      res.json({ shops, page: query.page, limit: query.limit, total });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/shops/:shopId/status",
    requirePlatformCapability("shops.suspend"),
    async (req, res, next) => {
      try {
        const shopId = String(req.params.shopId || "");
        const input = shopStatusUpdateSchema.parse(req.body);
        const actorId = req.auth!.user.id;

        const shop = await prisma.$transaction(async (tx) => {
          const existing = await tx.shop.findUnique({ where: { id: shopId } });
          if (!existing) {
            throw new AppError("NOT_FOUND", "Shop not found");
          }
          const updated = await tx.shop.update({
            where: { id: shopId },
            data: { status: input.status },
          });
          await tx.notification.create({
            data: {
              userId: existing.ownerId,
              type: "SHOP_MODERATION_STATUS",
              title: `Storefront "${existing.name}" status updated to ${input.status}`,
              body: input.reason,
              linkPath: "/seller",
            },
          });
          await recordAuditEntry(tx, {
            actorUserId: actorId,
            scopeType: "PLATFORM",
            shopId,
            action: `admin.shop_${input.status.toLowerCase()}`,
            targetType: "Shop",
            targetId: shopId,
            metadata: { reason: input.reason },
            requestId: req.requestId,
            ipAddress: req.ip,
          });
          return updated;
        });

        res.json({ shop });
      } catch (err) {
        next(err);
      }
    },
  );

  // 2. Listing moderation (MODERATOR + SUPER_ADMIN)
  router.get("/listings", requirePlatformCapability("listings.moderate"), async (req, res, next) => {
    try {
      const query = paginationQuerySchema.parse(req.query);
      const [products, total] = await Promise.all([
        prisma.product.findMany({
          include: {
            shop: { select: { id: true, slug: true, name: true } },
            category: { select: { name: true } },
          },
          orderBy: { updatedAt: "desc" },
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        prisma.product.count(),
      ]);
      res.json({ products, page: query.page, limit: query.limit, total });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/listings/:productId/moderate",
    requirePlatformCapability("listings.moderate"),
    async (req, res, next) => {
      try {
        const productId = String(req.params.productId || "");
        const input = moderateListingSchema.parse(req.body);

        const product = await prisma.$transaction(async (tx) => {
          const existing = await tx.product.findUnique({ where: { id: productId } });
          if (!existing) {
            throw new AppError("NOT_FOUND", "Product not found");
          }
          const updated = await tx.product.update({
            where: { id: productId },
            data: {
              moderationStatus: input.moderationStatus,
              moderationNotes: input.notes,
              ...(input.moderationStatus === "REMOVED" ? { status: "ARCHIVED" } : {}),
            },
          });
          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "PLATFORM",
            shopId: existing.shopId,
            action: `admin.listing_${input.moderationStatus.toLowerCase()}`,
            targetType: "Product",
            targetId: productId,
            metadata: { notes: input.notes },
            requestId: req.requestId,
            ipAddress: req.ip,
          });
          return updated;
        });

        res.json({ product });
      } catch (err) {
        next(err);
      }
    },
  );

  // 3. Plan management (SUPER_ADMIN only)
  router.get("/plans", requirePlatformCapability("plans.manage"), async (_req, res, next) => {
    try {
      await ensureDefaultPlans(prisma);
      const plans = await prisma.plan.findMany({ orderBy: { monthlyPriceMinor: "asc" } });
      res.json({ plans });
    } catch (err) {
      next(err);
    }
  });

  router.post("/plans", requirePlatformCapability("plans.manage"), async (req, res, next) => {
    try {
      const input = upsertPlanSchema.parse(req.body);
      const plan = await prisma.plan.upsert({
        where: { code: input.code },
        create: input,
        update: {
          name: input.name,
          description: input.description,
          monthlyPriceMinor: input.monthlyPriceMinor,
          maxActiveProducts: input.maxActiveProducts,
          maxStaffSeats: input.maxStaffSeats,
          commissionBps: input.commissionBps,
          isActive: input.isActive,
        },
      });
      await recordAuditEntry(prisma, {
        actorUserId: req.auth!.user.id,
        scopeType: "PLATFORM",
        action: "admin.plan_upserted",
        targetType: "Plan",
        targetId: plan.id,
        metadata: { code: plan.code, monthlyPriceMinor: plan.monthlyPriceMinor },
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      res.status(201).json({ plan });
    } catch (err) {
      next(err);
    }
  });

  // 4. Platform reports (SUPER_ADMIN only)
  router.get("/reports", requirePlatformCapability("reports.platform"), async (_req, res, next) => {
    try {
      const [paidOrdersAgg, shopCounts, productCounts, openDisputes, commissionAgg] =
        await Promise.all([
          prisma.parentOrder.aggregate({
            where: { paymentStatus: { in: ["PAID", "PARTIALLY_REFUNDED"] } },
            _sum: { totalMinor: true },
            _count: { id: true },
          }),
          prisma.shop.count({ where: { status: "ACTIVE" } }),
          prisma.product.count({ where: { status: "PUBLISHED", moderationStatus: "APPROVED" } }),
          prisma.supportDispute.count({ where: { status: { in: ["OPEN", "INVESTIGATING"] } } }),
          prisma.commissionEntry.aggregate({ _sum: { commissionMinor: true } }),
        ]);

      res.json({
        notice: "Demo telemetry — synthetic sandbox transactions only",
        metrics: {
          demoGmvMinor: paidOrdersAgg._sum.totalMinor ?? 0,
          paidOrdersCount: paidOrdersAgg._count.id,
          activeShopsCount: shopCounts,
          publishedListingsCount: productCounts,
          openDisputesCount: openDisputes,
          simulatedCommissionMinor: commissionAgg._sum.commissionMinor ?? 0,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get("/reports.csv", requirePlatformCapability("reports.platform"), async (_req, res, next) => {
    try {
      const orders = await prisma.sellerOrder.findMany({
        include: {
          shop: { select: { slug: true, name: true } },
          parentOrder: { select: { orderNumber: true, paymentStatus: true, currency: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 500,
      });

      const header = [
        "ParentOrderNumber",
        "SellerOrderNumber",
        "ShopSlug",
        "ShopName",
        "PaymentStatus",
        "FulfilmentStatus",
        "TotalMinorINR",
        "Currency",
        "CreatedAt",
      ]
        .map(sanitizeCsvCell)
        .join(",");

      const rows = orders.map((o) =>
        [
          o.parentOrder.orderNumber,
          o.sellerOrderNumber,
          o.shop.slug,
          o.shop.name,
          o.parentOrder.paymentStatus,
          o.fulfilmentStatus,
          o.totalMinor,
          o.parentOrder.currency,
          o.createdAt.toISOString(),
        ]
          .map(sanitizeCsvCell)
          .join(","),
      );

      const csv = [header, ...rows].join("\r\n");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="marketnest-platform-report-demo.csv"');
      res.status(200).send(csv);
    } catch (err) {
      next(err);
    }
  });

  // 5. Support & Disputes (SUPPORT + SUPER_ADMIN)
  router.get("/disputes", requirePlatformCapability("disputes.manage"), async (req, res, next) => {
    try {
      const query = paginationQuerySchema.parse(req.query);
      const [disputes, total] = await Promise.all([
        prisma.supportDispute.findMany({
          include: {
            user: { select: { id: true, name: true, email: true } },
            parentOrder: { select: { id: true, orderNumber: true, paymentStatus: true, totalMinor: true } },
            sellerOrder: { select: { id: true, sellerOrderNumber: true, fulfilmentStatus: true } },
          },
          orderBy: { createdAt: "desc" },
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        prisma.supportDispute.count(),
      ]);
      res.json({ disputes, page: query.page, limit: query.limit, total });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    "/disputes/:disputeId",
    requirePlatformCapability("disputes.manage"),
    async (req, res, next) => {
      try {
        const disputeId = String(req.params.disputeId || "");
        const input = updateDisputeSchema.parse(req.body);
        const actorId = req.auth!.user.id;

        const dispute = await prisma.$transaction(async (tx) => {
          const existing = await tx.supportDispute.findUnique({ where: { id: disputeId } });
          if (!existing) {
            throw new AppError("NOT_FOUND", "Dispute not found");
          }
          const updated = await tx.supportDispute.update({
            where: { id: disputeId },
            data: {
              status: input.status,
              resolutionNotes: input.resolutionNotes,
              assignedToUserId: actorId,
            },
          });
          await tx.notification.create({
            data: {
              userId: existing.userId,
              type: "DISPUTE_UPDATED",
              title: `Support update: ${existing.subject}`,
              body: `Status: ${input.status} — ${input.resolutionNotes}`,
              linkPath: `/orders/${existing.parentOrderId}`,
            },
          });
          await recordAuditEntry(tx, {
            actorUserId: actorId,
            scopeType: "PLATFORM",
            action: `admin.dispute_${input.status.toLowerCase()}`,
            targetType: "SupportDispute",
            targetId: disputeId,
            metadata: { resolutionNotes: input.resolutionNotes },
            requestId: req.requestId,
            ipAddress: req.ip,
          });
          return updated;
        });

        res.json({ dispute });
      } catch (err) {
        next(err);
      }
    },
  );

  // 6. Payment, Webhook & Dead-Letter Job Diagnostics (SUPPORT + SUPER_ADMIN)
  router.get(
    "/diagnostics/payments",
    requirePlatformCapability("payments.diagnostics"),
    async (_req, res, next) => {
      try {
        const [attempts, events, jobsList] = await Promise.all([
          prisma.paymentAttempt.findMany({
            select: {
              id: true,
              purpose: true,
              providerMode: true,
              providerOrderId: true,
              amountMinor: true,
              currency: true,
              status: true,
              failureReason: true,
              createdAt: true,
            },
            orderBy: { createdAt: "desc" },
            take: 25,
          }),
          prisma.providerEvent.findMany({
            select: {
              id: true,
              provider: true,
              eventId: true,
              eventType: true,
              signatureValid: true,
              processingStatus: true,
              processingError: true,
              createdAt: true,
            },
            orderBy: { createdAt: "desc" },
            take: 25,
          }),
          prisma.job.findMany({
            orderBy: { createdAt: "desc" },
            take: 25,
          }),
        ]);

        res.json({
          paymentAttempts: attempts,
          providerEvents: events,
          jobs: jobsList,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/diagnostics/jobs/:jobId/requeue",
    requirePlatformCapability("payments.diagnostics"),
    async (req, res, next) => {
      try {
        const jobId = String(req.params.jobId || "");
        const job = await prisma.job.findUnique({ where: { id: jobId } });
        if (!job) {
          return next(new AppError("NOT_FOUND", "Job not found"));
        }
        await prisma.job.update({
          where: { id: jobId },
          data: {
            status: "QUEUED",
            attempts: 0,
            lockedUntil: null,
            runAfter: new Date(),
            lastError: null,
          },
        });
        const processed = await jobs.processBatch(10);
        await recordAuditEntry(prisma, {
          actorUserId: req.auth!.user.id,
          scopeType: "PLATFORM",
          action: "admin.job_requeued",
          targetType: "Job",
          targetId: jobId,
          metadata: { processedCount: processed },
          requestId: req.requestId,
          ipAddress: req.ip,
        });
        const updated = await prisma.job.findUnique({ where: { id: jobId } });
        res.json({ job: updated, processed });
      } catch (err) {
        next(err);
      }
    },
  );

  // 7. Scoped Platform Audit Log Inspection
  router.get("/audit", requirePlatformCapability("audit.read"), async (req, res, next) => {
    try {
      const query = paginationQuerySchema.parse(req.query);
      const role = req.auth!.user.platformRole;
      const actionSearch =
        typeof req.query.action === "string" ? req.query.action.trim().slice(0, 64) : "";

      const actionFilter =
        role === "SUPER_ADMIN"
          ? undefined
          : role === "MODERATOR"
            ? { startsWith: "admin." }
            : { in: ["admin.dispute_investigating", "admin.dispute_resolved", "admin.dispute_closed", "admin.job_requeued", "refund.succeeded", "refund.failed"] };

      const where = {
        scopeType: "PLATFORM",
        ...(actionFilter ? { action: actionFilter } : {}),
        ...(actionSearch ? { AND: [{ action: { contains: actionSearch, mode: "insensitive" as const } }] } : {}),
      };

      const [entries, total] = await Promise.all([
        prisma.auditEntry.findMany({
          where,
          include: { actorUser: { select: { id: true, name: true, email: true, platformRole: true } } },
          orderBy: { createdAt: "desc" },
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        prisma.auditEntry.count({ where }),
      ]);
      res.json({ entries, page: query.page, limit: query.limit, total });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
