import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, createDefaultAppContext } from "../app.js";
import { parseConfig } from "../config/env.js";
import { createLogger } from "../lib/logger.js";
import { createPrismaDatabase, type DatabaseHandles } from "../lib/prisma.js";
import { createPgRateLimiter } from "../middleware/rateLimit.js";

const testDbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;

describe("API core foundation & PostgreSQL integration", () => {
  const config = parseConfig({
    NODE_ENV: "test",
    PORT: "4000",
    LOG_LEVEL: "error",
    APP_URL: "http://localhost:3000",
    ALLOWED_ORIGINS: "http://localhost:3000",
    DATABASE_URL:
      testDbUrl || "postgresql://postgres:postgres@127.0.0.1:55432/marketnest_test?schema=public",
    BETTER_AUTH_SECRET: "test-better-auth-secret-minimum-32-chars",
    CSRF_SECRET: "test-csrf-secret-minimum-32-characters",
    PAYMENTS_MODE: "simulator",
    STORAGE_MODE: "seed_only",
    EMAIL_MODE: "dev_sink",
  });

  let db: DatabaseHandles;
  let shuttingDown = false;

  beforeAll(async () => {
    db = createPrismaDatabase(config.DATABASE_URL, 3);
    await db.prisma.rateLimitBucket.deleteMany({
      where: { key: { startsWith: "test-rl:" } },
    });
    await db.prisma.job.deleteMany({
      where: { idempotencyKey: { startsWith: "test-job-" } },
    });
  });

  afterAll(async () => {
    await db.disconnect();
  });

  it("serves /healthz, /readyz, and /api/v1/auth/csrf with security & no-store headers", async () => {
    const logger = createLogger("error");
    const ctx = createDefaultAppContext(config, db, logger, () => shuttingDown);
    const app = createApp(ctx);

    const health = await request(app).get("/healthz");
    expect(health.status).toBe(200);
    expect(health.body.paymentsMode).toBe("simulator");
    expect(health.headers["x-request-id"]).toBeTruthy();

    const ready = await request(app).get("/readyz");
    expect(ready.status).toBe(200);
    expect(ready.body.db).toBe("connected");

    const csrf = await request(app).get("/api/v1/auth/csrf");
    expect(csrf.status).toBe(200);
    expect(csrf.body.csrfToken).toContain(".");
    expect(csrf.headers["cache-control"]).toContain("no-store");
    expect(csrf.headers["set-cookie"]?.[0]).toContain("mn_csrf=");
  });

  it("rejects CSRF bypasses and disallowed origins on mutating requests", async () => {
    const logger = createLogger("error");
    const ctx = createDefaultAppContext(config, db, logger, () => false);
    const app = createApp(ctx);

    const noCsrf = await request(app)
      .post("/api/v1/nonexistent-mutation")
      .set("Origin", "http://localhost:3000")
      .send({});
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe("CSRF_INVALID");

    const badOrigin = await request(app)
      .post("/api/v1/nonexistent-mutation")
      .set("Origin", "https://attacker.example")
      .send({});
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.error.code).toBe("ORIGIN_FORBIDDEN");
  });

  it("enforces durable PostgreSQL rate limits", async () => {
    const miniApp = express();
    miniApp.use(cookieParser());
    miniApp.get(
      "/limited",
      createPgRateLimiter(db.prisma, {
        namespace: "test-rl",
        limit: 2,
        windowMs: 60_000,
        keyBuilder: () => "single-client",
      }),
      (_req, res) => res.json({ ok: true }),
    );

    const r1 = await request(miniApp).get("/limited");
    const r2 = await request(miniApp).get("/limited");
    const r3 = await request(miniApp).get("/limited");

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.headers["retry-after"]).toBeTruthy();
  });

  it("claims, retries, and dead-letters PostgreSQL jobs cleanly", async () => {
    const logger = createLogger("error");
    const ctx = createDefaultAppContext(config, db, logger, () => false);
    let runs = 0;

    ctx.jobs.register("test.always_fail", async () => {
      runs += 1;
      throw new Error("Simulated transient failure");
    });

    await ctx.jobs.enqueue("test.always_fail", { hello: "world" }, "test-job-1", 2);

    const claimed1 = await ctx.jobs.processBatch(5);
    expect(claimed1).toBe(1);
    expect(runs).toBe(1);

    const after1 = await db.prisma.job.findUniqueOrThrow({
      where: { idempotencyKey: "test-job-1" },
    });
    expect(after1.status).toBe("FAILED_RETRY");
    expect(after1.attempts).toBe(1);

    // Move runAfter to the past so second attempt runs immediately
    await db.prisma.job.update({
      where: { id: after1.id },
      data: { runAfter: new Date(Date.now() - 1000) },
    });

    const claimed2 = await ctx.jobs.processBatch(5);
    expect(claimed2).toBe(1);
    expect(runs).toBe(2);

    const after2 = await db.prisma.job.findUniqueOrThrow({
      where: { idempotencyKey: "test-job-1" },
    });
    expect(after2.status).toBe("DEAD_LETTER");
    expect(after2.attempts).toBe(2);
  });
});
