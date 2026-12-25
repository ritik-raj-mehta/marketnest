# CONTEXT.md — MarketNest AI Handover

- **Last Updated:** 2026-12-25
- **Project Location:** `E:\projects dev\marketnest`

## 1. Project Objective & Scope
Build **MarketNest**, a multi-vendor e-commerce marketplace with individual seller storefronts (`/stores/[slug]`), seller subscriptions, configurable shop-scoped staff permissions, customer accounts, and a tiered platform administration dashboard. Deployed only as a personal, non-commercial portfolio demonstration using free services and sandbox payments. Do **not** describe the project as production-ready until controls, tests, recovery procedures, and deployment behavior are verified and remaining launch requirements are documented.

## 2. Mandatory Zero-Spend & Sandbox Constraints
- **Strict Zero Spend:** No credit cards, no paid plans, no paid trials, no metered billing, no custom domains, no paid databases/disks/workers/cron/queues/search/email/SMS/monitoring/AI APIs.
- **No Docker / Compose / Kubernetes.** Use local Node processes and local PostgreSQL (`embedded-postgres` or local PG) for development and tests.
- **Sandbox Payments Only:** `PAYMENTS_MODE` must be `simulator` or `razorpay_test`. Express startup must reject live keys (`rzp_live_*`). UI must clearly state **"Demo — no real payments"**.
- **No test mixing:** Never run automated tests against a deployed hosted database.
- **No secret exposure:** Never commit `.env`, private connection strings, tokens, or `NEXT_PUBLIC_*` secrets.

## 3. Stack & Directory Structure
- **Frontend:** Next.js App Router (`16.x`), React (`19.x`), TypeScript, Tailwind CSS, React Hook Form, Zod, TanStack Query.
- **Backend:** Node.js (`22.18.0`), Express (`5.x`), TypeScript, Prisma (`7.x` with `@prisma/adapter-pg` + `pg`), PostgreSQL.
- **Auth & Security:** Better Auth (`1.7.x`) with `@better-auth/prisma-adapter` (opaque DB-backed sessions, HttpOnly/SameSite/Secure cookies, TOTP `twoFactor` MFA for owners/admins), explicit CSRF protection, `helmet`, `zod` input validation.
- **Payments:** `razorpay` official SDK (test mode only) + deterministic local payment simulator.
- **Testing:** Vitest, Testing Library, Supertest, Playwright.
- **Target Workspace Structure:**
  - `apps/web/` — Next.js App Router frontend & `/api/*` BFF proxy
  - `apps/api/` — Express modular monolith API + Prisma schema/migrations + PostgreSQL job runner
  - `packages/contracts/` — Shared Zod schemas, permission constants, money/domain types
  - `docs/` — Architecture, threat model, permissions, cost controls, operations, testing docs
  - `scripts/` — Local PostgreSQL helper, backup/restore, bundle checks

## 4. Architecture Decisions
- **Modular Express Monolith:** Express (`apps/api`) owns all business logic, RBAC, inventory locking, order state machines, payment reconciliation, and authoritative persistence across 16 domain modules (`identity`, `shops`, `memberships`, `permissions`, `catalog`, `inventory`, `carts`, `checkout`, `orders`, `payments`, `subscriptions`, `returns`, `settlements`, `notifications`, `moderation`, `audit`).
- **Next.js BFF Proxy:** `apps/web` forwards browser API requests through same-origin `/api/*` routes to Express so session cookies stay host-only on the web origin while Express validates sessions, CSRF, and authorization. Razorpay webhooks target the Express endpoint directly with raw-body HMAC signature verification.
- **Initial Search & Jobs in PostgreSQL:** Full-text search via PostgreSQL `tsvector` + GIN indexes; background jobs via PostgreSQL outbox/job table with leases, bounded execution, and retry limits (documenting that sleeping Render Free services cannot guarantee scheduled execution).
- **Local PostgreSQL Strategy:** System PostgreSQL (`psql`/`pg_ctl`) is not installed on this Windows machine; Plan is to wire a local `embedded-postgres` dev/test harness (`scripts/`) without Docker or admin elevation, using separate `marketnest_dev` and `marketnest_test` databases.

## 5. Current Phase, Active Task & Next Task
- **Current Phase:** Phase 14 — Final Security Regression, Backup/Restore Drill, Advisory Audit & Launch Docs (Complete)
- **Active Task:** Execute final security regression tests (`security-regression.test.ts`), run isolated PostgreSQL backup/restore drill across all 42 tables (`backup:drill`), capture `npm audit` findings, and create `docs/testing.md`, `docs/backup-and-restore.md`, `docs/known-limitations.md`, and `docs/commercial-launch-checklist.md`.
- **Completed Features:**
  - Phase 0–13: Architecture, 42-model schema, Better Auth + TOTP MFA, shop-scoped RBAC, seller onboarding & subscriptions, catalog/inventory/storefronts, checkout reservations, Razorpay test mode + webhooks/refunds, fulfilment/returns/multi-shop split/settlements CSV, tiered platform admin governance (`/admin`), support disputes, notifications (`/notifications`), responsive/a11y Playwright verification across `360px`–`1440px`, bundle secret scan, and endpoint/FTS benchmarks.
  - Phase 14: Verified security regression suite (`security-regression.test.ts`), backup/restore parity drill (`42/42` tables, `1269` rows matched against isolated `marketnest_restore_verify`), reviewed `npm audit` advisories cleanly, and wrote `docs/testing.md`, `docs/backup-and-restore.md`, `docs/known-limitations.md`, and `docs/commercial-launch-checklist.md`.
- **Exact Next Task:** **Phase 15 — Demo Seed Data, Live Screenshots, VS Code Run Guide, Role Manual & Final Portfolio Handover:** Build `scripts/seed-demo.mjs` (`npm run seed:demo`), capture verified UI screenshots into `docs/screenshots/`, write `docs/local-run-and-user-guide.md` + `docs/demo-script.md`, add Mermaid architecture diagram & CV bullets in `README.md`, run the complete end-to-end final verification suite, and finalize `CONTEXT.md`.

## 6. Important File Paths
- [package.json](package.json)
- [tsconfig.base.json](tsconfig.base.json)
- [render.yaml](render.yaml)
- [vercel.json](vercel.json)
- [.github/workflows/ci.yml](.github/workflows/ci.yml)
- [packages/contracts/src/index.ts](packages/contracts/src/index.ts)
- [apps/api/prisma/schema.prisma](apps/api/prisma/schema.prisma)
- [apps/api/prisma.config.ts](apps/api/prisma.config.ts)
- [apps/api/src/app.ts](apps/api/src/app.ts)
- [apps/api/src/server.ts](apps/api/src/server.ts)
- [apps/api/src/config/env.ts](apps/api/src/config/env.ts)
- [apps/web/src/app/layout.tsx](apps/web/src/app/layout.tsx)
- [apps/web/src/app/page.tsx](apps/web/src/app/page.tsx)
- [apps/web/src/lib/proxy.ts](apps/web/src/lib/proxy.ts)
- [apps/web/src/lib/api-client.ts](apps/web/src/lib/api-client.ts)
- [apps/web/src/components/ui.tsx](apps/web/src/components/ui.tsx)
- [scripts/local-pg.mjs](scripts/local-pg.mjs)
- [scripts/run-with-local-pg.mjs](scripts/run-with-local-pg.mjs)
- [AGENTS.md](AGENTS.md)
- [CONTEXT.md](CONTEXT.md)
- [README.md](README.md)
- [.env.example](.env.example)
- [docs/plan.md](docs/plan.md)
- [docs/progress.md](docs/progress.md)
- [docs/cost-controls.md](docs/cost-controls.md)
- [docs/environment-variables.md](docs/environment-variables.md)
- [docs/architecture.md](docs/architecture.md)
- [docs/domain-model.md](docs/domain-model.md)
- [docs/permissions.md](docs/permissions.md)
- [docs/threat-model.md](docs/threat-model.md)
- [docs/security.md](docs/security.md)
- [docs/payments.md](docs/payments.md)
- [docs/deployment.md](docs/deployment.md)

## 7. Commands (Current / Planned)
- Install workspaces: `npm install`
- Start local dev Postgres: `npm run db:dev`
- Dev API / Web: `npm run dev:api` and `npm run dev:web`
- Typecheck all: `npm run typecheck`
- Build all: `npm run build`
- Run contracts + web unit/component tests: `npm run test:unit`
- Migrate & run API tests on local PG: `npm run test:api`
- Run Playwright browser smoke tests: `npm --workspace=@marketnest/web run test:e2e`
- Run full-stack Postgres + Express + Next.js E2E suite: `npm run test:e2e:fullstack`
- Audit client bundles for size/secrets: `npm run audit:bundles`
- Benchmark DB query plans & local API latency: `npm run perf:check`
- Run isolated DB backup & restore drill: `npm run backup:drill`

## 8. Environment Variable Names Only
`NODE_ENV`, `PORT`, `LOG_LEVEL`, `APP_URL`, `API_URL`, `ALLOWED_ORIGINS`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_NAME`, `DATABASE_URL`, `DIRECT_DATABASE_URL`, `TEST_DATABASE_URL`, `PRISMA_POOL_MAX`, `BETTER_AUTH_SECRET`, `CSRF_SECRET`, `PAYMENTS_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `STORAGE_MODE`, `EMAIL_MODE`, `TRUST_PROXY`, `ENABLE_HSTS`, `AUTH_RATE_LIMIT_MAX`

## 9. Database & Migration Status
- **Schema:** `apps/api/prisma/schema.prisma` (42 models covering all 31 core entities + Better Auth & control tables).
- **Migrations:** `20261225073040_init`, `20261225080000_better_auth_two_factor_fields`.
- **Local Test DB Status:** Verified `prisma migrate deploy` and integration tests against local PostgreSQL 17.12 (`embedded-postgres`) on isolated `marketnest_test`.

## 10. Verified Deployed Resources & URLs
- **GitHub Remote:** `https://github.com/ritik-raj-mehta/marketnest.git`
- Hosted Vercel / Render / Neon deployments not yet provisioned (Phase 3 verification).

## 11. Last Tests Executed & Actual Results
- **2026-12-25 (`npm run test:api && npm run backup:drill`):**
  - `@marketnest/api`: `12 test files, 21/21 tests passed` against local PostgreSQL (`marketnest_test`), including `security-regression.test.ts` (IDOR, role escalation, CSRF/Origin, bad webhook signature, revoked session, SVG upload block, `413` body cap, CSV formula escaping, CSP & `no-store` headers)
  - `backup:drill`: Exported `318.8 KiB` across `42` tables, migrated fresh `marketnest_restore_verify`, restored all rows cleanly, verified **100% parity (`1269` rows restored, `0` mismatches)**
  - `npm audit --omit=dev`: `0` critical, `4` high transitive advisories in `@prisma/config`/`prisma` CLI (`GHSA-7589-6fvf-x4pw`, `GHSA-f763-mv98-7rv9`; MySQL driver & Prisma CLI config only, non-breaking upgrades avoided and risk documented)

## 12. Known Failures & Blockers
- **External Free-Tier Provisioning Gate (Phase 3):** `vercel`, `render`, and `neonctl` CLIs and authenticated accounts are not present locally, so actual account/workspace billing status (specifically confirming no credit card on Render) cannot be verified. Per zero-spend controls, external resources were not provisioned; deploy-ready manifests (`render.yaml`, `vercel.json`) remain prepared.

## 13. Git Commits & Push Status
- **Previous commits:** `0490a47` (Phase 13 responsive/a11y E2E, bundle audit & perf check), `191da84`, `a5ebf6e`, `24856c0`, `8b4242b`, `8187460`, `82904af`, `efe9101`, `f94d98e`, `70dfadd`, `6b9fe7f`, `2adecc3`, `c8bbd70`, `75812ba`, `04dca41`, `21cb7ac`, `ebf6a3b`, `603e12f`, `4b6012e`.
- **Current commit:** This commit (Phase 14 security regression suite, backup/restore drill, dependency audit & launch docs).
- **Push status:** Ready to push to `https://github.com/ritik-raj-mehta/marketnest.git` (`main`).
- **Uncommitted work:** None after Phase 14 commit.

## 14. Detailed Project Documents
- [docs/plan.md](docs/plan.md)
- [docs/progress.md](docs/progress.md)
- [docs/cost-controls.md](docs/cost-controls.md)
- [docs/environment-variables.md](docs/environment-variables.md)
- [docs/architecture.md](docs/architecture.md)
- [docs/domain-model.md](docs/domain-model.md)
- [docs/permissions.md](docs/permissions.md)
- [docs/threat-model.md](docs/threat-model.md)
- [docs/security.md](docs/security.md)
- [docs/payments.md](docs/payments.md)
- [docs/deployment.md](docs/deployment.md)
- [docs/performance.md](docs/performance.md)
- [docs/testing.md](docs/testing.md)
- [docs/backup-and-restore.md](docs/backup-and-restore.md)
- [docs/known-limitations.md](docs/known-limitations.md)
- [docs/commercial-launch-checklist.md](docs/commercial-launch-checklist.md)
