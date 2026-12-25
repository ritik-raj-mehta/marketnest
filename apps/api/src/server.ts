import { createApp, createDefaultAppContext } from "./app.js";
import { parseConfig } from "./config/env.js";
import { createLogger } from "./lib/logger.js";
import { createPrismaDatabase } from "./lib/prisma.js";

async function main() {
  const config = parseConfig();
  const logger = createLogger(config.LOG_LEVEL);
  const db = createPrismaDatabase(config.DATABASE_URL, config.PRISMA_POOL_MAX);

  let shuttingDown = false;
  const ctx = createDefaultAppContext(config, db, logger, () => shuttingDown);
  const app = createApp(ctx);

  const server = app.listen(config.PORT, "0.0.0.0", () => {
    logger.info("MarketNest API listening", {
      port: config.PORT,
      nodeEnv: config.NODE_ENV,
      paymentsMode: config.PAYMENTS_MODE,
      storageMode: config.STORAGE_MODE,
    });
    // Opportunistically drain any pending PostgreSQL jobs on startup (bounded)
    void ctx.jobs.processBatch(10).catch((err) => {
      logger.warn("Startup job drain failed", { error: err });
    });
  });

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Graceful shutdown initiated", { signal });

    const forceTimer = setTimeout(() => {
      logger.error("Forced shutdown after timeout");
      process.exit(1);
    }, 5_000);
    forceTimer.unref();

    server.close(async () => {
      try {
        await db.disconnect();
        logger.info("MarketNest API shutdown complete");
        process.exit(0);
      } catch (err) {
        logger.error("Error during DB disconnect", { error: err });
        process.exit(1);
      }
    });
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("Failed to start MarketNest API:", err instanceof Error ? err.message : err);
  process.exit(1);
});
