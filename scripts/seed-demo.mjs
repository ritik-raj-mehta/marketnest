import EmbeddedPostgres from "embedded-postgres";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { stopEmbeddedPgSafe } from "./pg-stop-safe.mjs";
import { parseConfig } from "../apps/api/dist/config/env.js";
import { createAuth } from "../apps/api/dist/lib/auth.js";
import { createLogger } from "../apps/api/dist/lib/logger.js";
import { createPrismaDatabase } from "../apps/api/dist/lib/prisma.js";
import { DEMO_PASSWORD, seedDemoData } from "./seed-demo-lib.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(rootDir, ".env") });

function isPortOpen(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(1000);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function runCmd(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: rootDir,
      env,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} exited with ${code}`));
    });
  });
}

async function main() {
  const dbUrl =
    process.env.DATABASE_URL ||
    "postgresql://postgres:postgres@127.0.0.1:5433/marketnest_dev?schema=public";
  const parsed = new URL(dbUrl);

  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error(
      `Refusing to seed non-local host "${parsed.hostname}". Demo seed script runs strictly against local dev PostgreSQL.`,
    );
  }

  const port = Number(parsed.port || 5433);
  const dbName = parsed.pathname.replace(/^\//, "") || "marketnest_dev";
  const alreadyRunning = await isPortOpen(parsed.hostname, port);

  let pg = null;
  if (!alreadyRunning) {
    const databaseDir = path.join(rootDir, ".local-pg", "dev");
    pg = new EmbeddedPostgres({
      databaseDir,
      user: "postgres",
      password: "postgres",
      port,
      persistent: true,
      initdbFlags: ["--encoding=UTF8", "--locale=C"],
    });
    if (!fs.existsSync(path.join(databaseDir, "PG_VERSION"))) {
      await pg.initialise();
    }
    await pg.start();
  }

  try {
    // Ensure target database exists
    if (pg) {
      const adminClient = pg.getPgClient("postgres", "127.0.0.1");
      await adminClient.connect();
      try {
        const res = await adminClient.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
        if (res.rowCount === 0) {
          await adminClient.query(`CREATE DATABASE ${adminClient.escapeIdentifier(dbName)}`);
        }
      } finally {
        await adminClient.end();
      }
    }

    const seedEnv = {
      ...process.env,
      NODE_ENV: process.env.NODE_ENV || "development",
      PORT: process.env.PORT || "4000",
      APP_URL: process.env.APP_URL || "http://localhost:3000",
      ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || "http://localhost:3000",
      DATABASE_URL: dbUrl,
      DIRECT_DATABASE_URL: process.env.DIRECT_DATABASE_URL || dbUrl,
      BETTER_AUTH_SECRET:
        process.env.BETTER_AUTH_SECRET || "local-dev-better-auth-secret-32-chars",
      CSRF_SECRET: process.env.CSRF_SECRET || "local-dev-csrf-secret-32-characters-min",
      PAYMENTS_MODE: "simulator",
      STORAGE_MODE: process.env.STORAGE_MODE || "seed_only",
      EMAIL_MODE: "dev_sink",
    };

    await runCmd(
      "npx",
      ["--workspace=@marketnest/api", "prisma", "migrate", "deploy"],
      seedEnv,
    );

    const config = parseConfig(seedEnv);
    const logger = createLogger("warn");
    const db = createPrismaDatabase(config.DATABASE_URL, 5);
    try {
      const auth = createAuth(config, db.prisma, logger);
      const summary = await seedDemoData(db.prisma, auth);
      console.log("\nMarketNest local demo seed complete (synthetic sandbox data only):");
      console.log(`- Storefronts seeded: ${summary.shops.join(", ")}`);
      console.log(`- Published demo products: ${summary.productCount}`);
      console.log(`- Demo password for all seeded local accounts: ${DEMO_PASSWORD}`);
      for (const acc of summary.accounts) {
        console.log(`  * ${acc.email.padEnd(28)} [${acc.role}] — ${acc.note}`);
      }
    } finally {
      await db.disconnect();
    }
  } finally {
    if (pg) {
      await stopEmbeddedPgSafe(pg);
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("Demo seed failed:", err);
  process.exit(1);
});
