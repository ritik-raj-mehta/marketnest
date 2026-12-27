import EmbeddedPostgres from "embedded-postgres";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stopEmbeddedPgSafe } from "./pg-stop-safe.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const sepIdx = args.indexOf("--");
if (sepIdx === -1 || sepIdx === args.length - 1) {
  console.error("Usage: node scripts/run-with-local-pg.mjs [dev|test] -- <command> [args...]");
  process.exit(1);
}

function getFreePort(preferredPort) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.on("error", reject);
      fallback.listen(0, "127.0.0.1", () => {
        const addr = fallback.address();
        const freePort = typeof addr === "object" && addr ? addr.port : preferredPort;
        fallback.close(() => resolve(freePort));
      });
    });
    server.listen(preferredPort, "127.0.0.1", () => {
      const addr = server.address();
      const freePort = typeof addr === "object" && addr ? addr.port : preferredPort;
      server.close(() => resolve(freePort));
    });
  });
}

async function ensureDatabase(client, targetDb) {
  await client.connect();
  try {
    const res = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [targetDb]);
    if (res.rowCount === 0) {
      await client.query(`CREATE DATABASE ${client.escapeIdentifier(targetDb)}`);
    }
  } finally {
    await client.end();
  }
}

const mode = args[0] === "dev" ? "dev" : "test";
const commandParts = args.slice(sepIdx + 1);
const preferredPort = Number(process.env.LOCAL_PG_PORT || (mode === "test" ? 55433 : 5433));
const dbName = mode === "test" ? "marketnest_test" : "marketnest_dev";
const databaseDir = path.join(rootDir, ".local-pg", mode);

async function main() {
  const port = await getFreePort(preferredPort);
  const connectionUrl = `postgresql://postgres:postgres@127.0.0.1:${port}/${dbName}?schema=public`;

  const pg = new EmbeddedPostgres({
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

  const client = pg.getPgClient("postgres", "127.0.0.1");
  await ensureDatabase(client, dbName);

  const childEnv = {
    ...process.env,
    DATABASE_URL: connectionUrl,
    DIRECT_DATABASE_URL: connectionUrl,
    TEST_DATABASE_URL: mode === "test" ? connectionUrl : process.env.TEST_DATABASE_URL || "",
  };

  let exitCode = 1;
  try {
    exitCode = await new Promise((resolve) => {
      const cmd = commandParts[0];
      const cmdArgs = commandParts.slice(1);
      const child = spawn(cmd, cmdArgs, {
        cwd: rootDir,
        env: childEnv,
        stdio: "inherit",
        shell: cmd.toLowerCase() !== "cmd" && process.platform === "win32",
      });
      child.on("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    await stopEmbeddedPgSafe(pg);
  }

  process.exit(exitCode);
}

main().catch((err) => {
  console.error("run-with-local-pg failed:", err);
  process.exit(1);
});
