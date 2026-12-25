import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import type { AppConfig } from "./config/env.js";
import type { JobRunner } from "./jobs/runner.js";
import { createJobRunner } from "./jobs/runner.js";
import type { Logger } from "./lib/logger.js";
import type { DatabaseHandles } from "./lib/prisma.js";
import {
  createCsrfMiddleware,
  issueCsrfToken,
  setCsrfCookie,
} from "./middleware/csrf.js";
import { createErrorHandler } from "./middleware/errorHandler.js";
import { requestIdMiddleware } from "./middleware/requestId.js";
import { createSecurityHeadersMiddleware } from "./middleware/securityHeaders.js";

export interface AppContext {
  config: AppConfig;
  db: DatabaseHandles;
  logger: Logger;
  jobs: JobRunner;
  isShuttingDown: () => boolean;
}

export function createApp(ctx: AppContext): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", ctx.config.TRUST_PROXY === "1" ? 1 : false);

  app.use(requestIdMiddleware);
  app.use(createSecurityHeadersMiddleware(ctx.config));
  app.use(cookieParser());

  // Capture raw JSON bytes for webhook signature verification before express.json()
  app.use(
    "/api/v1/webhooks/razorpay",
    express.raw({ type: "application/json", limit: "128kb" }),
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
      notice: "Demo — no real payments",
    });
  });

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
  return { config, db, logger, jobs, isShuttingDown };
}
