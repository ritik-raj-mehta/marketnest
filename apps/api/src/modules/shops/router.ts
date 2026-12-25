import {
  idempotencyKeySchema,
  paginationQuerySchema,
  slugSchema,
} from "@marketnest/contracts";
import type { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { Router } from "express";
import Razorpay from "razorpay";
import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { requireAuth, requirePlatformCapability } from "../../middleware/auth.js";
import { recordAuditEntry } from "../audit/service.js";
import { provisionDefaultRolesForShop, requireShopCapability } from "../permissions/service.js";

const submitApplicationSchema = z.object({
  proposedName: z.string().trim().min(3).max(80),
  proposedSlug: slugSchema,
  businessSummary: z.string().trim().min(20).max(1000),
});

const reviewApplicationSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  reviewNotes: z.string().trim().max(500).optional().default(""),
});

const updateShopSettingsSchema = z.object({
  name: z.string().trim().min(3).max(80).optional(),
  description: z.string().trim().max(1000).optional().nullable(),
  supportEmail: z.string().trim().email().max(160).optional().nullable(),
  logoUrl: z
    .string()
    .trim()
    .max(300)
    .refine(
      (u) => u.startsWith("/seed-media/") || u.startsWith("https://"),
      "Logo URL must be a /seed-media/ asset or https URL",
    )
    .optional()
    .nullable(),
  bannerUrl: z
    .string()
    .trim()
    .max(300)
    .refine(
      (u) => u.startsWith("/seed-media/") || u.startsWith("https://"),
      "Banner URL must be a /seed-media/ asset or https URL",
    )
    .optional()
    .nullable(),
});

export function createSellerApplicationsRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/mine", requireAuth, async (req, res, next) => {
    try {
      const applications = await prisma.sellerApplication.findMany({
        where: { applicantUserId: req.auth!.user.id },
        include: {
          shop: { select: { id: true, slug: true, name: true, status: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 20,
      });
      res.json({ applications });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", requireAuth, async (req, res, next) => {
    try {
      const input = submitApplicationSchema.parse(req.body);
      const userId = req.auth!.user.id;

      const application = await prisma.$transaction(async (tx) => {
        const [existingShop, existingPending] = await Promise.all([
          tx.shop.findUnique({ where: { slug: input.proposedSlug } }),
          tx.sellerApplication.findFirst({
            where: {
              proposedSlug: input.proposedSlug,
              status: { in: ["SUBMITTED", "UNDER_REVIEW", "APPROVED"] },
            },
          }),
        ]);
        if (existingShop || existingPending) {
          throw new AppError("CONFLICT", `Storefront slug "${input.proposedSlug}" is already taken`);
        }

        const created = await tx.sellerApplication.create({
          data: {
            applicantUserId: userId,
            proposedName: input.proposedName,
            proposedSlug: input.proposedSlug,
            businessSummary: input.businessSummary,
            status: "SUBMITTED",
          },
        });

        await recordAuditEntry(tx, {
          actorUserId: userId,
          scopeType: "USER",
          action: "seller_application.submitted",
          targetType: "SellerApplication",
          targetId: created.id,
          metadata: { proposedSlug: input.proposedSlug },
          requestId: req.requestId,
          ipAddress: req.ip,
        });

        return created;
      });

      res.status(201).json({ application });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createAdminApplicationsRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/", requirePlatformCapability("shops.review"), async (req, res, next) => {
    try {
      const query = paginationQuerySchema.parse(req.query);
      const statusFilter =
        typeof req.query.status === "string" ? req.query.status : undefined;
      const where = statusFilter
        ? { status: statusFilter as "SUBMITTED" | "UNDER_REVIEW" | "APPROVED" | "REJECTED" }
        : {};

      const [applications, total] = await Promise.all([
        prisma.sellerApplication.findMany({
          where,
          include: {
            applicantUser: { select: { id: true, name: true, email: true, twoFactorEnabled: true } },
            shop: { select: { id: true, slug: true, status: true } },
          },
          orderBy: { createdAt: "desc" },
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        prisma.sellerApplication.count({ where }),
      ]);

      res.json({ applications, page: query.page, limit: query.limit, total });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/:applicationId/review",
    requirePlatformCapability("shops.review"),
    async (req, res, next) => {
      try {
        const applicationId = String(req.params.applicationId || "");
        const input = reviewApplicationSchema.parse(req.body);
        const reviewerId = req.auth!.user.id;

        const result = await prisma.$transaction(async (tx) => {
          const app = await tx.sellerApplication.findUnique({
            where: { id: applicationId },
          });
          if (!app) {
            throw new AppError("NOT_FOUND", "Seller application not found");
          }
          if (app.status !== "SUBMITTED" && app.status !== "UNDER_REVIEW") {
            throw new AppError("CONFLICT", `Application is already in terminal state "${app.status}"`);
          }

          if (input.decision === "REJECT") {
            const rejected = await tx.sellerApplication.update({
              where: { id: app.id },
              data: {
                status: "REJECTED",
                reviewedByUserId: reviewerId,
                reviewNotes: input.reviewNotes,
                reviewedAt: new Date(),
              },
            });
            await tx.notification.create({
              data: {
                userId: app.applicantUserId,
                type: "SELLER_APPLICATION_REJECTED",
                title: "Seller application update",
                body: `Your storefront application "${app.proposedName}" was not approved. ${input.reviewNotes}`,
                linkPath: "/seller",
              },
            });
            await recordAuditEntry(tx, {
              actorUserId: reviewerId,
              scopeType: "PLATFORM",
              action: "admin.seller_application_rejected",
              targetType: "SellerApplication",
              targetId: app.id,
              metadata: { reviewNotes: input.reviewNotes },
              requestId: req.requestId,
              ipAddress: req.ip,
            });
            return { application: rejected, shop: null };
          }

          const slugInUse = await tx.shop.findUnique({ where: { slug: app.proposedSlug } });
          if (slugInUse) {
            throw new AppError("CONFLICT", `Slug "${app.proposedSlug}" is already claimed by another shop`);
          }

          const shop = await tx.shop.create({
            data: {
              slug: app.proposedSlug,
              name: app.proposedName,
              description: app.businessSummary,
              status: "PENDING_ONBOARDING",
              ownerId: app.applicantUserId,
            },
          });

          const roleIds = await provisionDefaultRolesForShop(tx, shop.id);
          await tx.membership.create({
            data: {
              shopId: shop.id,
              userId: app.applicantUserId,
              roleId: roleIds.OWNER!,
              status: "ACTIVE",
              invitedByUserId: reviewerId,
            },
          });

          const approved = await tx.sellerApplication.update({
            where: { id: app.id },
            data: {
              status: "APPROVED",
              reviewedByUserId: reviewerId,
              reviewNotes: input.reviewNotes,
              reviewedAt: new Date(),
              shopId: shop.id,
            },
          });

          await tx.notification.create({
            data: {
              userId: app.applicantUserId,
              type: "SELLER_APPLICATION_APPROVED",
              title: "Storefront approved — choose a subscription plan",
              body: `Your storefront "${shop.name}" is approved. Enable TOTP MFA and activate a demo plan to begin selling.`,
              linkPath: "/seller",
            },
          });

          await recordAuditEntry(tx, {
            actorUserId: reviewerId,
            scopeType: "PLATFORM",
            shopId: shop.id,
            action: "admin.seller_application_approved",
            targetType: "SellerApplication",
            targetId: app.id,
            metadata: { shopId: shop.id, slug: shop.slug },
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return { application: approved, shop };
        });

        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

export function createShopSettingsRouter(prisma: PrismaClient): Router {
  const router = Router({ mergeParams: true });

  router.patch(
    "/settings",
    requireShopCapability(prisma, "shop.settings.manage", { requireMfa: true }),
    async (req, res, next) => {
      try {
        const input = updateShopSettingsSchema.parse(req.body);
        const shopId = req.shopAccess!.shop.id;
        const shop = await prisma.$transaction(async (tx) => {
          const updated = await tx.shop.update({
            where: { id: shopId },
            data: {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.description !== undefined ? { description: input.description } : {}),
              ...(input.supportEmail !== undefined ? { supportEmail: input.supportEmail } : {}),
              ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
              ...(input.bannerUrl !== undefined ? { bannerUrl: input.bannerUrl } : {}),
            },
          });
          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "SHOP",
            shopId,
            action: "shop.settings_updated",
            targetType: "Shop",
            targetId: shopId,
            metadata: { fields: Object.keys(input) },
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

  return router;
}

const subscribeCheckoutSchema = z.object({
  planCode: z.string().trim().min(2).max(60),
  idempotencyKey: idempotencyKeySchema,
  simulatorOutcome: z.enum(["SUCCEED", "FAIL"]).optional().default("SUCCEED"),
});

const confirmRazorpaySubscriptionSchema = z.object({
  paymentAttemptId: z.string().trim().min(1),
  razorpayOrderId: z.string().trim().min(1),
  razorpayPaymentId: z.string().trim().min(1),
  razorpaySignature: z.string().trim().min(1),
});

export function createShopSubscriptionsRouter(prisma: PrismaClient, config: AppConfig): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    requireShopCapability(prisma, ["billing.manage", "reports.read"], { requireAny: true }),
    async (req, res, next) => {
      try {
        const shopId = req.shopAccess!.shop.id;
        const sub = await prisma.subscription.findFirst({
          where: { shopId },
          include: { plan: true },
          orderBy: { createdAt: "desc" },
        });
        const payments = await prisma.paymentAttempt.findMany({
          where: { subscription: { shopId } },
          orderBy: { createdAt: "desc" },
          take: 15,
        });
        res.json({
          shop: req.shopAccess!.shop,
          subscription: sub,
          payments,
          paymentsMode: config.PAYMENTS_MODE,
          notice: "Demo — no real payments",
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/checkout",
    requireShopCapability(prisma, "billing.manage", { requireMfa: true }),
    async (req, res, next) => {
      try {
        const input = subscribeCheckoutSchema.parse(req.body);
        const shopId = req.shopAccess!.shop.id;
        const actorId = req.auth!.user.id;

        const existingAttempt = await prisma.paymentAttempt.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
          include: { subscription: { include: { plan: true } } },
        });
        if (existingAttempt) {
          res.status(200).json({
            idempotentReplay: true,
            paymentAttempt: existingAttempt,
            subscription: existingAttempt.subscription,
          });
          return;
        }

        const plan = await prisma.plan.findUnique({
          where: { code: input.planCode },
        });
        if (!plan || !plan.isActive) {
          return next(new AppError("NOT_FOUND", "Subscription plan not found or inactive"));
        }

        // Free ₹0 plan or explicit simulator mode
        if (plan.monthlyPriceMinor === 0 || config.PAYMENTS_MODE === "simulator") {
          const outcome =
            plan.monthlyPriceMinor === 0 ? "SUCCEED" : input.simulatorOutcome;
          const now = new Date();
          const periodEnd = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 30);

          const result = await prisma.$transaction(async (tx) => {
            const subStatus = outcome === "SUCCEED" ? "ACTIVE" : "INCOMPLETE";
            if (outcome === "SUCCEED") {
              await tx.subscription.updateMany({
                where: { shopId, status: { in: ["ACTIVE", "TRIAL", "GRACE"] } },
                data: { status: "CANCELED", canceledAt: now },
              });
            }
            const sub = await tx.subscription.create({
              data: {
                shopId,
                planId: plan.id,
                status: subStatus,
                providerMode: "simulator",
                currentPeriodStart: now,
                currentPeriodEnd: periodEnd,
                graceEndsAt: new Date(periodEnd.getTime() + 1000 * 60 * 60 * 24 * 3),
              },
              include: { plan: true },
            });

            let attempt = null;
            if (plan.monthlyPriceMinor > 0) {
              attempt = await tx.paymentAttempt.create({
                data: {
                  purpose: "SELLER_SUBSCRIPTION",
                  subscriptionId: sub.id,
                  userId: actorId,
                  providerMode: "simulator",
                  providerOrderId: `sim_sub_ord_${crypto.randomBytes(8).toString("hex")}`,
                  providerPaymentId:
                    outcome === "SUCCEED"
                      ? `sim_sub_pay_${crypto.randomBytes(8).toString("hex")}`
                      : null,
                  amountMinor: plan.monthlyPriceMinor,
                  currency: plan.currency,
                  status: outcome === "SUCCEED" ? "CAPTURED" : "FAILED",
                  failureReason:
                    outcome === "FAIL" ? "Simulated subscription payment failure" : null,
                  idempotencyKey: input.idempotencyKey,
                },
              });
            }

            if (outcome === "SUCCEED") {
              await tx.shop.updateMany({
                where: {
                  id: shopId,
                  status: { in: ["PENDING_ONBOARDING", "RESTRICTED_EXPIRED_PLAN"] },
                },
                data: { status: "ACTIVE" },
              });
            }

            await recordAuditEntry(tx, {
              actorUserId: actorId,
              scopeType: "SHOP",
              shopId,
              action:
                outcome === "SUCCEED"
                  ? "subscription.activated_simulated"
                  : "subscription.payment_failed_simulated",
              targetType: "Subscription",
              targetId: sub.id,
              metadata: { planCode: plan.code, amountMinor: plan.monthlyPriceMinor },
              requestId: req.requestId,
              ipAddress: req.ip,
            });

            return { sub, attempt };
          });

          res.status(outcome === "SUCCEED" ? 201 : 402).json({
            notice: "Demo — no real payments",
            subscription: result.sub,
            paymentAttempt: result.attempt,
          });
          return;
        }

        // Razorpay Test Mode order creation happens outside any DB transaction
        const rzp = new Razorpay({
          key_id: config.RAZORPAY_KEY_ID,
          key_secret: config.RAZORPAY_KEY_SECRET,
        });
        const order = await rzp.orders.create({
          amount: plan.monthlyPriceMinor,
          currency: plan.currency,
          receipt: `sub_${shopId.slice(-8)}_${Date.now()}`,
          notes: {
            purpose: "SELLER_SUBSCRIPTION",
            shopId,
            planCode: plan.code,
          },
        });

        const now = new Date();
        const periodEnd = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 30);

        const created = await prisma.$transaction(async (tx) => {
          const sub = await tx.subscription.create({
            data: {
              shopId,
              planId: plan.id,
              status: "INCOMPLETE",
              providerMode: "razorpay_test",
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
            },
            include: { plan: true },
          });

          const attempt = await tx.paymentAttempt.create({
            data: {
              purpose: "SELLER_SUBSCRIPTION",
              subscriptionId: sub.id,
              userId: actorId,
              providerMode: "razorpay_test",
              providerOrderId: order.id,
              amountMinor: plan.monthlyPriceMinor,
              currency: plan.currency,
              status: "PENDING_PROVIDER",
              idempotencyKey: input.idempotencyKey,
            },
          });
          return { sub, attempt };
        });

        res.status(201).json({
          notice: "Demo — no real payments",
          subscription: created.sub,
          paymentAttempt: created.attempt,
          razorpayOrder: {
            id: order.id,
            amount: order.amount,
            currency: order.currency,
            keyId: config.RAZORPAY_KEY_ID,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/confirm",
    requireShopCapability(prisma, "billing.manage", { requireMfa: true }),
    async (req, res, next) => {
      try {
        if (config.PAYMENTS_MODE !== "razorpay_test") {
          return next(
            new AppError("VALIDATION_ERROR", "Razorpay confirmation requires PAYMENTS_MODE=razorpay_test"),
          );
        }
        const input = confirmRazorpaySubscriptionSchema.parse(req.body);
        const shopId = req.shopAccess!.shop.id;

        const expected = crypto
          .createHmac("sha256", config.RAZORPAY_KEY_SECRET)
          .update(`${input.razorpayOrderId}|${input.razorpayPaymentId}`)
          .digest("hex");

        const actualBuf = Buffer.from(input.razorpaySignature, "utf8");
        const expectedBuf = Buffer.from(expected, "utf8");
        if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
          return next(new AppError("PAYMENT_VERIFICATION_FAILED", "Invalid Razorpay callback signature"));
        }

        const updated = await prisma.$transaction(async (tx) => {
          const attempt = await tx.paymentAttempt.findFirst({
            where: {
              id: input.paymentAttemptId,
              providerOrderId: input.razorpayOrderId,
              subscription: { shopId },
            },
          });
          if (!attempt || !attempt.subscriptionId) {
            throw new AppError("NOT_FOUND", "Subscription payment attempt not found");
          }
          await tx.paymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: "CAPTURED",
              providerPaymentId: input.razorpayPaymentId,
            },
          });
          const sub = await tx.subscription.update({
            where: { id: attempt.subscriptionId },
            data: { status: "ACTIVE" },
            include: { plan: true },
          });
          await tx.shop.updateMany({
            where: { id: shopId, status: { in: ["PENDING_ONBOARDING", "RESTRICTED_EXPIRED_PLAN"] } },
            data: { status: "ACTIVE" },
          });
          return sub;
        });

        res.json({ subscription: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/cancel",
    requireShopCapability(prisma, "billing.manage", { requireMfa: true }),
    async (req, res, next) => {
      try {
        const shopId = req.shopAccess!.shop.id;
        const result = await prisma.$transaction(async (tx) => {
          const current = await tx.subscription.findFirst({
            where: { shopId, status: { in: ["ACTIVE", "TRIAL", "GRACE"] } },
            orderBy: { createdAt: "desc" },
          });
          if (!current) {
            throw new AppError("NOT_FOUND", "No active subscription to cancel");
          }
          const updated = await tx.subscription.update({
            where: { id: current.id },
            data: { status: "CANCELED", canceledAt: new Date() },
            include: { plan: true },
          });
          await tx.shop.updateMany({
            where: { id: shopId, status: "ACTIVE" },
            data: { status: "RESTRICTED_EXPIRED_PLAN" },
          });
          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "SHOP",
            shopId,
            action: "subscription.canceled",
            targetType: "Subscription",
            targetId: current.id,
            requestId: req.requestId,
            ipAddress: req.ip,
          });
          return updated;
        });
        res.json({ subscription: result });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
