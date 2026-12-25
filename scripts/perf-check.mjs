import http from "node:http";
import { performance } from "node:perf_hooks";
import { createApp, createDefaultAppContext } from "../apps/api/dist/app.js";
import { parseConfig } from "../apps/api/dist/config/env.js";
import { createLogger } from "../apps/api/dist/lib/logger.js";
import { createPrismaDatabase } from "../apps/api/dist/lib/prisma.js";
import { ensureDefaultCategories } from "../apps/api/dist/modules/catalog/service.js";
import { ensureDefaultPlans } from "../apps/api/dist/modules/subscriptions/service.js";

function quantile(sorted, q) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * q));
  return sorted[idx];
}

async function benchmarkRoute(baseUrl, path, totalRequests = 40, concurrency = 5) {
  const latenciesMs = [];
  let failures = 0;
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < totalRequests) {
      nextIdx += 1;
      const start = performance.now();
      const res = await fetch(`${baseUrl}${path}`);
      await res.arrayBuffer();
      const elapsed = performance.now() - start;
      if (!res.ok) failures += 1;
      latenciesMs.push(elapsed);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const sorted = [...latenciesMs].sort((a, b) => a - b);

  return {
    path,
    requests: totalRequests,
    concurrency,
    failures,
    minMs: Number(sorted[0].toFixed(2)),
    p50Ms: Number(quantile(sorted, 0.5).toFixed(2)),
    p95Ms: Number(quantile(sorted, 0.95).toFixed(2)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
  };
}

async function main() {
  const config = parseConfig({
    NODE_ENV: "test",
    PORT: "4000",
    LOG_LEVEL: "error",
    APP_URL: "http://127.0.0.1:3000",
    ALLOWED_ORIGINS: "http://127.0.0.1:3000",
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ||
      process.env.DATABASE_URL ||
      "postgresql://postgres:postgres@127.0.0.1:55433/marketnest_test?schema=public",
    BETTER_AUTH_SECRET: "perf-check-better-auth-secret-32-chars",
    CSRF_SECRET: "perf-check-csrf-secret-32-characters",
    PAYMENTS_MODE: "simulator",
    STORAGE_MODE: "seed_only",
    EMAIL_MODE: "dev_sink",
    AUTH_RATE_LIMIT_MAX: "500",
  });

  const db = createPrismaDatabase(config.DATABASE_URL, 5);
  await ensureDefaultPlans(db.prisma);
  await ensureDefaultCategories(db.prisma);

  const app = createApp(createDefaultAppContext(config, db, createLogger("error"), () => false));
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    console.log("PostgreSQL EXPLAIN ANALYZE Verification (local marketnest_test):");
    const ftsPlan = await db.prisma.$queryRawUnsafe(`
      EXPLAIN (ANALYZE, BUFFERS)
      SELECT p."id", p."title"
      FROM products p
      JOIN shops s ON s."id" = p."shopId"
      WHERE p."status" = 'PUBLISHED'
        AND p."moderationStatus" = 'APPROVED'
        AND s."status" = 'ACTIVE'
        AND p."searchVector" @@ plainto_tsquery('english', 'brass')
      ORDER BY p."updatedAt" DESC
      LIMIT 18
    `);
    for (const row of ftsPlan) {
      console.log(`  ${row["QUERY PLAN"]}`);
    }

    const variantLockPlan = await db.prisma.$queryRawUnsafe(`
      EXPLAIN (ANALYZE)
      SELECT "id", "stockOnHand", "stockReserved"
      FROM variants
      WHERE "productId" IS NOT NULL AND "isActive" = true
      LIMIT 10
    `);
    console.log("\nVariant Active Stock Index Plan:");
    for (const row of variantLockPlan) {
      console.log(`  ${row["QUERY PLAN"]}`);
    }

    console.log("\nRepresentative Local Express + PostgreSQL Endpoint Latency (n=40, c=5):");
    const results = [
      await benchmarkRoute(baseUrl, "/healthz"),
      await benchmarkRoute(baseUrl, "/readyz"),
      await benchmarkRoute(baseUrl, "/api/v1/public/meta"),
      await benchmarkRoute(baseUrl, "/api/v1/public/categories"),
      await benchmarkRoute(baseUrl, "/api/v1/public/products?q=Brass&limit=18"),
    ];

    for (const r of results) {
      console.log(
        `  ${r.path.padEnd(42)} min=${r.minMs}ms p50=${r.p50Ms}ms p95=${r.p95Ms}ms max=${r.maxMs}ms failures=${r.failures}`,
      );
    }

    if (results.some((r) => r.failures > 0)) {
      throw new Error("One or more benchmark requests failed.");
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
