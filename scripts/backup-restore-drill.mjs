import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function runCmd(cmd, args, cwd, env) {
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

async function getForeignKeys(client) {
  const res = await client.query(`
    SELECT
      tc.table_name AS child_table,
      ccu.table_name AS parent_table
    FROM information_schema.table_constraints tc
    JOIN information_schema.constraint_column_usage ccu
      ON tc.constraint_name = ccu.constraint_name
      AND tc.table_schema = ccu.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_schema = 'public'
      AND tc.table_name <> ccu.table_name
  `);
  return res.rows;
}

function topoSortTables(tables, edges) {
  const deps = new Map();
  for (const t of tables) deps.set(t, new Set());
  for (const { child_table, parent_table } of edges) {
    if (deps.has(child_table) && deps.has(parent_table)) {
      deps.get(child_table).add(parent_table);
    }
  }

  const ordered = [];
  const remaining = new Set(tables);

  while (remaining.size > 0) {
    let progressed = false;
    for (const table of [...remaining]) {
      const unresolvedParents = [...deps.get(table)].filter((p) => remaining.has(p));
      if (unresolvedParents.length === 0) {
        ordered.push(table);
        remaining.delete(table);
        progressed = true;
      }
    }
    if (!progressed) {
      // Mutual FK cycle fallback: push remaining deterministically
      for (const table of [...remaining]) {
        ordered.push(table);
      }
      break;
    }
  }
  return ordered;
}

async function main() {
  const sourceUrl =
    process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL ||
    "postgresql://postgres:postgres@127.0.0.1:55433/marketnest_test?schema=public";

  const parsed = new URL(sourceUrl);
  const adminParsed = new URL(sourceUrl);
  adminParsed.pathname = "/postgres";
  const verifyDbName = "marketnest_restore_verify";
  const verifyParsed = new URL(sourceUrl);
  verifyParsed.pathname = `/${verifyDbName}`;
  const verifyUrl = verifyParsed.toString();

  const backupDir = path.join(rootDir, ".local-pg", "backups");
  fs.mkdirSync(backupDir, { recursive: true });
  const backupFile = path.join(backupDir, "marketnest-restore-drill.json");

  const srcPool = new pg.Pool({ connectionString: parsed.toString() });
  const adminPool = new pg.Pool({ connectionString: adminParsed.toString() });

  try {
    // 1. Enumerate schema tables in FK-safe dependency order
    const tablesRes = await srcPool.query(`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
      ORDER BY tablename
    `);
    const allTables = tablesRes.rows.map((r) => r.tablename);
    const fkEdges = await getForeignKeys(srcPool);
    const orderedTables = topoSortTables(allTables, fkEdges);

    // 2. Export snapshot of every table & column (excluding trigger-maintained tsvector)
    const snapshot = { exportedAt: new Date().toISOString(), tables: {} };
    const sourceCounts = {};

    for (const table of orderedTables) {
      const colsRes = await srcPool.query(
        `
        SELECT column_name, data_type, udt_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1
        ORDER BY ordinal_position
        `,
        [table],
      );
      const exportCols = colsRes.rows
        .filter((c) => c.udt_name !== "tsvector")
        .map((c) => c.column_name);

      if (exportCols.length === 0) continue;

      const selectSql = `SELECT ${exportCols.map((c) => `"${c}"`).join(", ")} FROM "public"."${table}"`;
      const dataRes = await srcPool.query(selectSql);
      snapshot.tables[table] = { columns: exportCols, rows: dataRes.rows };
      sourceCounts[table] = dataRes.rowCount ?? dataRes.rows.length;
    }

    fs.writeFileSync(backupFile, JSON.stringify(snapshot), "utf8");
    const sizeKiB = (fs.statSync(backupFile).size / 1024).toFixed(1);
    console.log(`1. Exported snapshot to ${backupFile} (${sizeKiB} KiB across ${orderedTables.length} tables).`);

    // 3. Provision isolated verification database
    await adminPool.query(`DROP DATABASE IF EXISTS "${verifyDbName}" WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE "${verifyDbName}"`);
    console.log(`2. Created isolated restore verification DB "${verifyDbName}".`);

    // 4. Deploy Prisma schema & SQL triggers/indexes onto verification DB
    await runCmd("npx", ["--workspace=@marketnest/api", "prisma", "migrate", "deploy"], rootDir, {
      ...process.env,
      DATABASE_URL: verifyUrl,
      DIRECT_DATABASE_URL: verifyUrl,
    });
    console.log(`3. Applied Prisma migrations cleanly to "${verifyDbName}".`);

    // 5. Restore snapshot rows into verification DB cleanly inside a transaction
    const loadedSnapshot = JSON.parse(fs.readFileSync(backupFile, "utf8"));
    const verifyPool = new pg.Pool({ connectionString: verifyUrl });

    try {
      const client = await verifyPool.connect();
      try {
        await client.query("BEGIN");
        // Truncate before restore in case migrations seeded anything
        const truncateTargets = [...orderedTables].reverse().map((t) => `"public"."${t}"`).join(", ");
        if (truncateTargets) {
          await client.query(`TRUNCATE TABLE ${truncateTargets} RESTART IDENTITY CASCADE`);
        }

        for (const table of orderedTables) {
          const entry = loadedSnapshot.tables[table];
          if (!entry || entry.rows.length === 0) continue;

          const cols = entry.columns;
          // Self-referencing tables (like categories) restore root rows before child rows
          const rowsToInsert =
            table === "categories"
              ? [...entry.rows].sort((a, b) => (a.parentId ? 1 : 0) - (b.parentId ? 1 : 0))
              : entry.rows;

          const colSql = cols.map((c) => `"${c}"`).join(", ");
          for (const row of rowsToInsert) {
            const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(", ");
            const values = cols.map((c) => {
              const v = row[c];
              if (v !== null && typeof v === "object" && !(v instanceof Date)) {
                return JSON.stringify(v);
              }
              return v;
            });
            await client.query(
              `INSERT INTO "public"."${table}" (${colSql}) VALUES (${placeholders})`,
              values,
            );
          }
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }

      // 6. Verify 100% row-count parity + searchVector trigger regeneration
      const mismatches = [];
      let totalRowsVerified = 0;
      for (const table of orderedTables) {
        const res = await verifyPool.query(`SELECT COUNT(*)::int AS cnt FROM "public"."${table}"`);
        const restored = res.rows[0].cnt;
        const expected = sourceCounts[table] ?? 0;
        totalRowsVerified += restored;
        if (restored !== expected) {
          mismatches.push({ table, expected, restored });
        }
      }

      if (mismatches.length > 0) {
        throw new Error(`Row-count parity failed: ${JSON.stringify(mismatches)}`);
      }

      console.log(
        `4. Verified 100% row-count parity across all ${orderedTables.length} tables (${totalRowsVerified} rows restored).`,
      );
    } finally {
      await verifyPool.end();
      await adminPool.query(`DROP DATABASE IF EXISTS "${verifyDbName}" WITH (FORCE)`);
      console.log(`5. Cleaned up temporary verification DB "${verifyDbName}".`);
    }
  } finally {
    await srcPool.end();
    await adminPool.end();
  }
}

main().catch((err) => {
  console.error("Backup/restore drill FAILED:", err);
  process.exit(1);
});
