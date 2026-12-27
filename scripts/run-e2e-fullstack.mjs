import EmbeddedPostgres from "embedded-postgres";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stopEmbeddedPgSafe } from "./pg-stop-safe.mjs";
import { parseConfig } from "../apps/api/dist/config/env.js";
import { createAuth } from "../apps/api/dist/lib/auth.js";
import { createLogger } from "../apps/api/dist/lib/logger.js";
import { createPrismaDatabase } from "../apps/api/dist/lib/prisma.js";
import { seedDemoData } from "./seed-demo-lib.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function getFreePort(preferredPort) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => {
      const fb = net.createServer();
      fb.unref();
      fb.on("error", reject);
      fb.listen(0, "0.0.0.0", () => {
        const addr = fb.address();
        fb.close(() => resolve(typeof addr === "object" && addr ? addr.port : preferredPort));
      });
    });
    server.listen(preferredPort, "0.0.0.0", () => {
      const addr = server.address();
      server.close(() => resolve(typeof addr === "object" && addr ? addr.port : preferredPort));
    });
  });
}

async function waitForHttp(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function runSyncLike(cmd, args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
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

function stopChild(child) {
  if (!child || child.killed) return Promise.resolve();
  return new Promise((resolve) => {
    child.on("exit", () => resolve());
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill", ["/pid", String(child.pid), "/f", "/t"]);
    } else {
      child.kill("SIGTERM");
    }
    setTimeout(resolve, 3000);
  });
}

async function main() {
  const pgPort = await getFreePort(55433);
  const apiPort = await getFreePort(4100);
  const webPort = await getFreePort(3100);
  const databaseDir = path.join(rootDir, ".local-pg", "test");
  const dbName = "marketnest_test";
  const dbUrl = `postgresql://postgres:postgres@127.0.0.1:${pgPort}/${dbName}?schema=public`;

  const pg = new EmbeddedPostgres({
    databaseDir,
    user: "postgres",
    password: "postgres",
    port: pgPort,
    persistent: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
  });

  if (!fs.existsSync(path.join(databaseDir, "PG_VERSION"))) {
    await pg.initialise();
  }
  await pg.start();

  const client = pg.getPgClient("postgres", "127.0.0.1");
  await client.connect();
  try {
    const res = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (res.rowCount === 0) {
      await client.query(`CREATE DATABASE ${client.escapeIdentifier(dbName)}`);
    }
  } finally {
    await client.end();
  }

  const sharedEnv = {
    ...process.env,
    NODE_ENV: "test",
    PORT: String(apiPort),
    DATABASE_URL: dbUrl,
    DIRECT_DATABASE_URL: dbUrl,
    APP_URL: `http://127.0.0.1:${webPort}`,
    API_URL: `http://127.0.0.1:${apiPort}`,
    ALLOWED_ORIGINS: `http://127.0.0.1:${webPort},http://localhost:${webPort}`,
    BETTER_AUTH_SECRET: "e2e-test-better-auth-secret-32-chars-min",
    CSRF_SECRET: "e2e-test-csrf-secret-32-chars-minimum",
    PAYMENTS_MODE: "simulator",
    STORAGE_MODE: "seed_only",
    EMAIL_MODE: "dev_sink",
    AUTH_RATE_LIMIT_MAX: "500",
    PRISMA_POOL_MAX: "10",
    E2E_FULLSTACK: "1",
    E2E_SKIP_WEBSERVER: "1",
    E2E_BASE_URL: `http://127.0.0.1:${webPort}`,
  };

  let apiProc;
  let webProc;
  try {
    await runSyncLike("npx", ["--workspace=@marketnest/api", "prisma", "migrate", "deploy"], rootDir, sharedEnv);

    // Seed synthetic fixtures cleanly and reset E2E super-admin MFA state for repeatable runs
    const db = createPrismaDatabase(dbUrl, 5);
    try {
      const cfg = parseConfig(sharedEnv);
      const auth = createAuth(cfg, db.prisma, createLogger("error"));
      await seedDemoData(db.prisma, auth);
      const e2eAdmin = await db.prisma.user.findUnique({ where: { email: "admin@marketnest.demo" } });
      if (e2eAdmin) {
        await db.prisma.twoFactor.deleteMany({ where: { userId: e2eAdmin.id } });
        await db.prisma.user.update({
          where: { id: e2eAdmin.id },
          data: { twoFactorEnabled: false, platformRole: "SUPER_ADMIN" },
        });
      }
    } finally {
      await db.disconnect();
    }

    apiProc = spawn("node", ["apps/api/dist/server.js"], {
      cwd: rootDir,
      env: sharedEnv,
      stdio: "inherit",
    });
    await waitForHttp(`http://127.0.0.1:${apiPort}/readyz`);

    webProc = spawn("npx", ["next", "start", "-p", String(webPort), "-H", "127.0.0.1"], {
      cwd: path.join(rootDir, "apps", "web"),
      env: sharedEnv,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    await waitForHttp(`http://127.0.0.1:${webPort}/`);

    const e2eArgs = process.argv.slice(2);
    await runSyncLike(
      "npx",
      ["--workspace=@marketnest/web", "playwright", "test", ...e2eArgs],
      rootDir,
      sharedEnv,
    );
  } finally {
    await stopChild(webProc);
    await stopChild(apiProc);
    await stopEmbeddedPgSafe(pg);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error("E2E fullstack runner failed:", err);
  process.exit(1);
});
