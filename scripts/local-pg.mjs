import EmbeddedPostgres from "embedded-postgres";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stopEmbeddedPgSafe } from "./pg-stop-safe.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const mode = process.argv[2] === "test" ? "test" : "dev";
const isTest = mode === "test";
const port = Number(process.env.LOCAL_PG_PORT || (isTest ? 55433 : 5433));
const dbName = isTest ? "marketnest_test" : "marketnest_dev";
const databaseDir = path.join(rootDir, ".local-pg", mode);

const pg = new EmbeddedPostgres({
  databaseDir,
  user: "postgres",
  password: "postgres",
  port,
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
});

async function ensureDatabase(client, targetDb) {
  await client.connect();
  try {
    const res = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [targetDb]);
    if (res.rowCount === 0) {
      await client.query(`CREATE DATABASE ${client.escapeIdentifier(targetDb)}`);
      console.log(`Created local PostgreSQL database "${targetDb}".`);
    }
  } finally {
    await client.end();
  }
}

async function main() {
  if (!fs.existsSync(path.join(databaseDir, "PG_VERSION"))) {
    await pg.initialise();
  }
  await pg.start();

  const client = pg.getPgClient("postgres", "127.0.0.1");
  await ensureDatabase(client, dbName);

  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/${dbName}?schema=public`;
  console.log(`Local PostgreSQL (${mode}) ready at ${url}`);
  console.log("Press Ctrl+C to stop cleanly.");

  const shutdown = async () => {
    console.log("Stopping local PostgreSQL...");
    await stopEmbeddedPgSafe(pg);
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Failed to start local PostgreSQL:", err);
  process.exit(1);
});
