import { chromium } from "@playwright/test";
import EmbeddedPostgres from "embedded-postgres";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseConfig } from "../apps/api/dist/config/env.js";
import { createAuth } from "../apps/api/dist/lib/auth.js";
import { createLogger } from "../apps/api/dist/lib/logger.js";
import { createPrismaDatabase } from "../apps/api/dist/lib/prisma.js";
import { DEMO_PASSWORD, seedDemoData } from "./seed-demo-lib.mjs";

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
      // retry
    }
    await new Promise((r) => setTimeout(r, 350));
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
  const outDir = path.join(rootDir, "docs", "screenshots");
  fs.mkdirSync(outDir, { recursive: true });

  const pgPort = await getFreePort(55433);
  const apiPort = await getFreePort(4150);
  const webPort = await getFreePort(3150);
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
    BETTER_AUTH_SECRET: "screenshot-better-auth-secret-32-chars",
    CSRF_SECRET: "screenshot-csrf-secret-32-characters",
    PAYMENTS_MODE: "simulator",
    STORAGE_MODE: "seed_only",
    EMAIL_MODE: "dev_sink",
  };

  let apiProc;
  let webProc;
  try {
    await runSyncLike("npx", ["--workspace=@marketnest/api", "prisma", "migrate", "deploy"], rootDir, sharedEnv);

    const db = createPrismaDatabase(dbUrl, 5);
    try {
      const cfg = parseConfig(sharedEnv);
      const auth = createAuth(cfg, db.prisma, createLogger("error"));
      await seedDemoData(db.prisma, auth);
    } finally {
      await db.disconnect();
    }

    apiProc = spawn("node", ["apps/api/dist/server.js"], { cwd: rootDir, env: sharedEnv, stdio: "inherit" });
    await waitForHttp(`http://127.0.0.1:${apiPort}/readyz`);

    webProc = spawn("npx", ["next", "start", "-p", String(webPort), "-H", "127.0.0.1"], {
      cwd: path.join(rootDir, "apps", "web"),
      env: sharedEnv,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    await waitForHttp(`http://127.0.0.1:${webPort}/`);

    const browser = await chromium.launch();
    try {
      const base = `http://127.0.0.1:${webPort}`;
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();

      await page.goto(`${base}/`, { waitUntil: "load" });
      await page.locator("h1").first().waitFor();
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(outDir, "01-home-desktop.png"), fullPage: false });

      await page.goto(`${base}/marketplace`, { waitUntil: "load" });
      await page.getByText(/Hammered Brass Temple Diya Lamp/i).first().waitFor();
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(outDir, "02-marketplace-desktop.png"), fullPage: false });

      await page.goto(`${base}/stores/jaipur-brass-atelier`, { waitUntil: "load" });
      await page.getByText(/Jaipur Brass & Teak Atelier/i).first().waitFor();
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(outDir, "03-storefront-desktop.png"), fullPage: false });

      // Sign in as Seller Owner and capture Seller Studio
      await page.goto(`${base}/auth/login`, { waitUntil: "load" });
      await page.getByLabel("Email").fill("seller.brass@marketnest.demo");
      await page.getByLabel("Password").fill(DEMO_PASSWORD);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.waitForURL("**/account");
      await page.goto(`${base}/seller`, { waitUntil: "load" });
      await page.getByLabel("Select storefront").waitFor();
      await page.getByText(/Artisan Growth/i).first().waitFor();
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(outDir, "04-seller-studio-desktop.png"), fullPage: false });

      // Mobile 390px Marketplace screenshot
      const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const mobilePage = await mobileCtx.newPage();
      await mobilePage.goto(`${base}/marketplace`, { waitUntil: "load" });
      await mobilePage.getByText(/Hammered Brass Temple Diya Lamp/i).first().waitFor();
      await mobilePage.waitForTimeout(400);
      await mobilePage.screenshot({ path: path.join(outDir, "05-marketplace-mobile-390.png"), fullPage: false });

      console.log("Captured 5 live portfolio screenshots in docs/screenshots/.");
    } finally {
      await browser.close();
    }
  } finally {
    await stopChild(webProc);
    await stopChild(apiProc);
    await pg.stop();
  }
}

main().catch((err) => {
  console.error("Screenshot capture failed:", err);
  process.exit(1);
});
