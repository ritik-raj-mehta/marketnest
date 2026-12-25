# MarketNest Backup & Restore Procedures (`docs/backup-and-restore.md`)

**Last Drill Verified:** 2026-12-25

## 1. Free-Tier Backup Reality & Policy
- **Do not assume Point-in-Time Recovery (PITR) or automatic backups** on Neon Free or local development instances unless explicitly enabled and verified on the active tier.
- **Never commit `.dump`, `.bak`, or `.sql` data exports** to Git (`.gitignore` excludes `*.dump`, `*.bak`, `*.sql`, and `.local-pg/`).
- **Never test restoration against a live or shared database.** Always restore into a separate verification database (`marketnest_restore_verify`).

## 2. Local Automated Restore Verification (`npm run backup:drill`)
Because `@embedded-postgres/windows-x64` bundles `postgres.exe`, `pg_ctl.exe`, and `initdb.exe` without `pg_dump.exe` / `psql.exe` client binaries on machines without full PostgreSQL installed, MarketNest provides an executable Node + PostgreSQL drill ([scripts/backup-restore-drill.mjs](../scripts/backup-restore-drill.mjs)):

```bash
npm run backup:drill
```

What the verified drill performs:
1. Enumerates all public schema tables in topological foreign-key dependency order (excluding `_prisma_migrations` and regenerating trigger-maintained `products.searchVector`).
2. Exports every table into `.local-pg/backups/marketnest-restore-drill.json` (gitignored).
3. Provisions a separate isolated verification database (`marketnest_restore_verify`).
4. Runs `npx --workspace=@marketnest/api prisma migrate deploy` against `marketnest_restore_verify` so schema constraints, indexes, and full-text triggers are recreated identically.
5. Restores all exported rows inside a single PostgreSQL transaction (restoring hierarchical `categories` parent rows before child rows).
6. Verifies **100% row-count parity across every table** (latest run: `318.8 KiB` exported across `42` tables, **`1269` rows restored with `0` mismatches**), then drops `marketnest_restore_verify`.

## 3. Native `pg_dump` / `pg_restore` Procedure (PostgreSQL Client Tools / Neon Direct URL)
When PostgreSQL 17 client binaries (`pg_dump`, `pg_restore`, `psql`) are installed locally or in a recovery environment (use `DIRECT_DATABASE_URL`, never pooled URLs, with `sslmode=require` on Neon):

```bash
# 1. Custom-format logical dump from source DB (keep file outside repo or in .local-pg/backups/)
pg_dump --format=custom --no-owner --no-acl --file=".local-pg/backups/marketnest-YYYYMMDD.dump" "$DIRECT_DATABASE_URL"

# 2. Restore into a separate empty verification database after creating it
pg_restore --clean --if-exists --no-owner --no-acl --dbname="$VERIFY_DIRECT_DATABASE_URL" ".local-pg/backups/marketnest-YYYYMMDD.dump"

# 3. Verify row parity across critical tables
psql "$VERIFY_DIRECT_DATABASE_URL" -c "SELECT 'users' AS t, count(*) FROM users UNION ALL SELECT 'shops', count(*) FROM shops UNION ALL SELECT 'parent_orders', count(*) FROM parent_orders UNION ALL SELECT 'settlement_entries', count(*) FROM settlement_entries;"
```
