import type { PrismaClient } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../lib/errors.js";

export interface RateLimitOptions {
  namespace: string;
  limit: number;
  windowMs: number;
  keyBuilder?: (req: Request) => string;
}

/**
 * Durable PostgreSQL-backed fixed-window rate limiter safe across Render Free restarts.
 */
export function createPgRateLimiter(prisma: PrismaClient, options: RateLimitOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const identity = options.keyBuilder ? options.keyBuilder(req) : req.ip || "unknown";
    const key = `${options.namespace}:${identity}`.slice(0, 180);
    const now = new Date();
    const nextExpiry = new Date(now.getTime() + options.windowMs);

    try {
      const rows = await prisma.$queryRaw<Array<{ count: number; window_expires_at: Date }>>`
        INSERT INTO rate_limit_buckets ("key", "count", "windowExpiresAt", "updatedAt")
        VALUES (${key}, 1, ${nextExpiry}, ${now})
        ON CONFLICT ("key") DO UPDATE
        SET
          "count" = CASE
            WHEN rate_limit_buckets."windowExpiresAt" <= ${now} THEN 1
            ELSE rate_limit_buckets."count" + 1
          END,
          "windowExpiresAt" = CASE
            WHEN rate_limit_buckets."windowExpiresAt" <= ${now} THEN ${nextExpiry}
            ELSE rate_limit_buckets."windowExpiresAt"
          END,
          "updatedAt" = ${now}
        RETURNING "count", "windowExpiresAt" AS window_expires_at
      `;

      const bucket = rows[0];
      const count = bucket?.count ?? 1;
      const remaining = Math.max(0, options.limit - count);
      res.setHeader("X-RateLimit-Limit", String(options.limit));
      res.setHeader("X-RateLimit-Remaining", String(remaining));

      if (count > options.limit) {
        const retryAfterSec = bucket
          ? Math.max(1, Math.ceil((new Date(bucket.window_expires_at).getTime() - now.getTime()) / 1000))
          : Math.ceil(options.windowMs / 1000);
        res.setHeader("Retry-After", String(retryAfterSec));
        return next(new AppError("RATE_LIMITED", "Too many requests; please wait and retry."));
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
