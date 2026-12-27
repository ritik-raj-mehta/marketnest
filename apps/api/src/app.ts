import { toNodeHandler } from "better-auth/node";
import { buildMarketNestOpenApiSpec } from "@marketnest/contracts";
import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import path from "node:path";
import type { AppConfig } from "./config/env.js";
import type { JobRunner } from "./jobs/runner.js";
import { createJobRunner } from "./jobs/runner.js";
import { createAuth, type MarketNestAuth } from "./lib/auth.js";
import type { Logger } from "./lib/logger.js";
import type { DatabaseHandles } from "./lib/prisma.js";
import { createStorageAdapter, type StorageAdapter } from "./lib/storage.js";
import { attachSessionMiddleware } from "./middleware/auth.js";
import {
  createCsrfMiddleware,
  createOriginCheckMiddleware,
  issueCsrfToken,
  setCsrfCookie,
} from "./middleware/csrf.js";
import { createErrorHandler } from "./middleware/errorHandler.js";
import { createPgRateLimiter } from "./middleware/rateLimit.js";
import { requestIdMiddleware } from "./middleware/requestId.js";
import { createSecurityHeadersMiddleware } from "./middleware/securityHeaders.js";
import { createCartRouter, createWishlistRouter } from "./modules/carts/router.js";
import {
  createPublicCatalogRouter,
  createSellerCatalogRouter,
} from "./modules/catalog/router.js";
import {
  createCheckoutRouter,
  createCustomerOrdersRouter,
} from "./modules/checkout/service.js";
import { createIdentityRouter } from "./modules/identity/router.js";
import { createShopInventoryRouter } from "./modules/inventory/router.js";
import {
  createCustomerOrderActionsRouter,
  createShopOrdersRouter,
} from "./modules/orders/router.js";
import {
  createAdminPlatformRouter,
  createCustomerDisputesRouter,
} from "./modules/moderation/router.js";
import { createNotificationsRouter } from "./modules/notifications/router.js";
import { createPaymentProvider, type PaymentProvider } from "./modules/payments/provider.js";
import {
  createAdminRefundsRouter,
  createPaymentsRouter,
  createRazorpayWebhookRouter,
  createShopRefundsRouter,
} from "./modules/payments/router.js";
import {
  createShopGovernanceRouter,
  createShopMembershipsRouter,
  createStaffInvitationsAcceptRouter,
} from "./modules/memberships/router.js";
import { createShopRolesRouter } from "./modules/permissions/router.js";
import {
  createCustomerReturnsRouter,
  createShopReturnsRouter,
} from "./modules/returns/router.js";
import { createShopSettlementsRouter } from "./modules/settlements/router.js";
import {
  createAdminApplicationsRouter,
  createSellerApplicationsRouter,
  createShopSettingsRouter,
  createShopSubscriptionsRouter,
} from "./modules/shops/router.js";
import { ensureDefaultPlans } from "./modules/subscriptions/service.js";

export interface AppContext {
  config: AppConfig;
  db: DatabaseHandles;
  logger: Logger;
  jobs: JobRunner;
  auth: MarketNestAuth;
  storage: StorageAdapter;
  paymentProvider: PaymentProvider;
  isShuttingDown: () => boolean;
}

export function createApp(ctx: AppContext): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", ctx.config.TRUST_PROXY === "1" ? 1 : false);

  app.use(requestIdMiddleware);
  app.use(createSecurityHeadersMiddleware(ctx.config));
  app.use(cookieParser());

  // Enforce exact Origin check on mutating auth requests before Better Auth handles the raw stream
  const windowMs = 15 * 60_000;
  const maxAuthReqs = ctx.config.AUTH_RATE_LIMIT_MAX;
  app.use(
    "/api/auth/sign-in",
    createPgRateLimiter(ctx.db.prisma, { namespace: "auth-signin", limit: maxAuthReqs, windowMs }),
  );
  app.use(
    "/api/auth/sign-up",
    createPgRateLimiter(ctx.db.prisma, { namespace: "auth-signup", limit: maxAuthReqs, windowMs }),
  );
  app.use(
    "/api/auth/request-password-reset",
    createPgRateLimiter(ctx.db.prisma, { namespace: "auth-reset", limit: maxAuthReqs, windowMs }),
  );
  app.use(
    "/api/auth/two-factor",
    createPgRateLimiter(ctx.db.prisma, { namespace: "auth-2fa", limit: maxAuthReqs, windowMs }),
  );
  app.use("/api/auth", createOriginCheckMiddleware(ctx.config));
  app.all("/api/auth/*splat", async (req, res, next) => {
    try {
      await toNodeHandler(ctx.auth)(req, res);
    } catch (err) {
      next(err);
    }
  });

  // Capture raw JSON bytes for webhook signature verification before express.json()
  app.use(
    "/api/v1/webhooks/razorpay",
    (req, res, next) => {
      if (!req.is("application/json")) {
        res.status(415).json({
          error: {
            code: "VALIDATION_ERROR",
            message: "Webhook Content-Type must be application/json",
            requestId: req.requestId,
          },
        });
        return;
      }
      next();
    },
    createPgRateLimiter(ctx.db.prisma, { namespace: "webhook-razorpay", limit: 240, windowMs: 5 * 60_000 }),
    express.raw({ type: "application/json", limit: "128kb" }),
  );
  app.use(
    "/api/v1/webhooks/razorpay",
    createRazorpayWebhookRouter(ctx.db.prisma, ctx.paymentProvider, ctx.logger),
  );
  app.use(express.json({ limit: "256kb" }));

  // Liveness probe (no database query so Render/load checks stay instant)
  app.get("/healthz", (_req, res) => {
    if (ctx.isShuttingDown()) {
      res.status(503).json({ status: "shutting_down" });
      return;
    }
    res.status(200).json({
      status: "ok",
      service: "marketnest-api",
      paymentsMode: ctx.config.PAYMENTS_MODE,
      storageMode: ctx.config.STORAGE_MODE,
    });
  });

  // Readiness probe (verifies PostgreSQL connection)
  app.get("/readyz", async (_req, res) => {
    if (ctx.isShuttingDown()) {
      res.status(503).json({ status: "shutting_down" });
      return;
    }
    try {
      await ctx.db.prisma.$queryRaw`SELECT 1`;
      res.status(200).json({ status: "ready", db: "connected" });
    } catch {
      res.status(503).json({ status: "not_ready", db: "disconnected" });
    }
  });

  // Enforce exact Origin & signed CSRF token on mutating cookie-authenticated requests
  app.use(createCsrfMiddleware(ctx.config));
  app.use(attachSessionMiddleware(ctx.auth, ctx.db.prisma));

  app.get("/api/v1/auth/csrf", (_req, res) => {
    const token = issueCsrfToken(ctx.config.CSRF_SECRET);
    setCsrfCookie(res, token, ctx.config);
    res.status(200).json({ csrfToken: token });
  });

  app.get("/api/v1/public/meta", (_req, res) => {
    res.status(200).json({
      name: "MarketNest",
      demoMode: true,
      paymentsMode: ctx.config.PAYMENTS_MODE,
      emailMode: ctx.config.EMAIL_MODE,
      notice: "Demo — no real payments",
    });
  });

  app.get("/api/v1/public/openapi.json", (_req, res) => {
    res.status(200).json(buildMarketNestOpenApiSpec("/"));
  });

  app.get("/api/v1/public/plans", async (_req, res, next) => {
    try {
      await ensureDefaultPlans(ctx.db.prisma);
      const plans = await ctx.db.prisma.plan.findMany({
        where: { isActive: true },
        orderBy: { monthlyPriceMinor: "asc" },
      });
      res.status(200).json({ plans, notice: "Demo — no real payments" });
    } catch (err) {
      next(err);
    }
  });

  app.use(
    "/api/v1/public/products",
    createPgRateLimiter(ctx.db.prisma, {
      namespace: "public-search",
      limit: Math.max(300, maxAuthReqs),
      windowMs: 60_000,
    }),
  );
  app.use("/api/v1/public", createPublicCatalogRouter(ctx.db.prisma));
  app.use("/api/v1/identity", createIdentityRouter(ctx.db.prisma, ctx.config));
  app.use("/api/v1/wishlist", createWishlistRouter(ctx.db.prisma));
  app.use("/api/v1/cart", createCartRouter(ctx.db.prisma));
  app.use(
    "/api/v1/checkout/attempts",
    createPgRateLimiter(ctx.db.prisma, {
      namespace: "checkout-attempts",
      limit: Math.max(60, maxAuthReqs),
      windowMs,
    }),
  );
  app.use("/api/v1/checkout", createCheckoutRouter(ctx.db.prisma, ctx.config));
  app.use("/api/v1/payments", createPaymentsRouter(ctx.db.prisma, ctx.config, ctx.paymentProvider));
  app.use("/api/v1/orders", createCustomerOrdersRouter(ctx.db.prisma));
  app.use("/api/v1/orders", createCustomerOrderActionsRouter(ctx.db.prisma, ctx.paymentProvider));
  app.use("/api/v1/returns", createCustomerReturnsRouter(ctx.db.prisma));
  app.use("/api/v1/disputes", createCustomerDisputesRouter(ctx.db.prisma));
  app.use("/api/v1/notifications", createNotificationsRouter(ctx.db.prisma, ctx.config));
  app.use("/api/v1/seller-applications", createSellerApplicationsRouter(ctx.db.prisma));
  app.use("/api/v1/admin/seller-applications", createAdminApplicationsRouter(ctx.db.prisma));
  app.use("/api/v1/admin/refunds", createAdminRefundsRouter(ctx.db.prisma, ctx.paymentProvider));
  app.use("/api/v1/admin", createAdminPlatformRouter(ctx.db.prisma, ctx.jobs));
  app.use("/api/v1/staff-invitations", createStaffInvitationsAcceptRouter(ctx.db.prisma));
  app.use("/api/v1/shops/:shopId/roles", createShopRolesRouter(ctx.db.prisma));
  app.use("/api/v1/shops/:shopId/staff", createShopMembershipsRouter(ctx.db.prisma));
  app.use("/api/v1/shops/:shopId/subscription", createShopSubscriptionsRouter(ctx.db.prisma, ctx.config));
  app.use(
    "/api/v1/shops/:shopId/products/media/upload",
    createPgRateLimiter(ctx.db.prisma, {
      namespace: "media-upload",
      limit: Math.max(60, maxAuthReqs),
      windowMs,
    }),
  );
  app.use("/api/v1/shops/:shopId/products", createSellerCatalogRouter(ctx.db.prisma, ctx.storage));
  app.use("/api/v1/shops/:shopId/inventory", createShopInventoryRouter(ctx.db.prisma));
  app.use("/api/v1/shops/:shopId/orders", createShopOrdersRouter(ctx.db.prisma, ctx.paymentProvider));
  app.use("/api/v1/shops/:shopId/orders", createShopRefundsRouter(ctx.db.prisma, ctx.paymentProvider));
  app.use("/api/v1/shops/:shopId/returns", createShopReturnsRouter(ctx.db.prisma, ctx.paymentProvider));
  app.use("/api/v1/shops/:shopId/reports", createShopSettlementsRouter(ctx.db.prisma));
  app.use("/api/v1/shops/:shopId", createShopSettingsRouter(ctx.db.prisma));
  app.use("/api/v1/shops/:shopId", createShopGovernanceRouter(ctx.db.prisma));

  // Placeholder 404 for unknown API paths
  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
      },
    });
  });

  app.use(createErrorHandler(ctx.config, ctx.logger));
  return app;
}

export function createDefaultAppContext(
  config: AppConfig,
  db: DatabaseHandles,
  logger: Logger,
  isShuttingDown: () => boolean,
): AppContext {
  const jobs = createJobRunner(db.prisma, logger);
  jobs.register("notification.create", async (payload) => {
    const p = payload as { userId: string; type: string; title: string; body: string; linkPath?: string };
    await db.prisma.notification.create({
      data: {
        userId: p.userId,
        type: p.type,
        title: p.title,
        body: p.body,
        linkPath: p.linkPath ?? null,
      },
    });
  });
  const auth = createAuth(config, db.prisma, logger);
  const storage = createStorageAdapter(
    config,
    path.resolve(process.cwd(), ".local-uploads"),
  );
  const paymentProvider = createPaymentProvider(config);
  return { config, db, logger, jobs, auth, storage, paymentProvider, isShuttingDown };
}
