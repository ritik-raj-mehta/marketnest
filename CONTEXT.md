# CONTEXT.md — MarketNest AI Handover

- **Last Updated:** 2026-12-27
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
- **Current Phase:** Phase 15 — Local Demo Seeder, Live Screenshots, VS Code Run & Role Manual, Final Suite & Portfolio Handover (Complete)
- **Active Task:** Complete deterministic demo seeding (`npm run seed:demo`), capture live Playwright screenshots (`docs/screenshots/`), author VS Code setup & full all-role user manual (`docs/local-run-and-user-guide.md`) and demo walkthrough (`docs/demo-script.md`), update `README.md` with Mermaid architecture diagram & CV highlights, and verify the full end-to-end test, security, performance, and restore suite.
- **Completed Features:**
  - **Phases 0–15 Complete:** All core customer, shop owner, shop staff, moderator, support, and super-admin workflows implemented, verified, and documented across 16 modular Express modules, Next.js 16 App Router UI + BFF proxy, 42 PostgreSQL models, Better Auth cookie sessions + TOTP MFA, 16 shop-scoped capabilities + anti-escalation delegation, minor-unit multi-shop allocations, deterministic simulator + Razorpay Test Mode adapter, raw-body webhook deduplication, concurrent-safe refunds, Postgres `tsvector` FTS + lease-based jobs, security regression suite, isolated restore drill, and local demo seed/guide.
- **Exact Next Task:** Verify live zero-card billing status cleanly on Vercel Hobby, Render Free, and Neon Free before optional external portfolio hosting (currently deferred by zero-spend verification gate in `docs/cost-controls.md`). Do **not** describe the project as production-ready for commercial launch without completing `docs/commercial-launch-checklist.md`.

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
- Seed local demo stores & accounts: `npm run seed:demo`

## 8. Environment Variable Names Only
`NODE_ENV`, `PORT`, `LOG_LEVEL`, `APP_URL`, `API_URL`, `ALLOWED_ORIGINS`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_NAME`, `DATABASE_URL`, `DIRECT_DATABASE_URL`, `TEST_DATABASE_URL`, `PRISMA_POOL_MAX`, `BETTER_AUTH_SECRET`, `CSRF_SECRET`, `PAYMENTS_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `STORAGE_MODE`, `EMAIL_MODE`, `TRUST_PROXY`, `ENABLE_HSTS`, `AUTH_RATE_LIMIT_MAX`

## 9. Database & Migration Status
- **Schema:** `apps/api/prisma/schema.prisma` (42 models covering all 31 core entities + Better Auth & control tables).
- **Migrations:** `20261225073040_init`, `20261225080000_better_auth_two_factor_fields`.
- **Local Test DB Status:** Verified `prisma migrate deploy` and integration tests against local PostgreSQL 17.12 (`embedded-postgres`) on isolated `marketnest_test`.

## 10. Verified Deployed Resources & URLs
- **GitHub Remote:** `https://github.com/ritik-raj-mehta/marketnest.git`
- **Vercel Hobby Frontend (`READY`, verified 2026-12-29):** `https://marketnest-eta.vercel.app` (`prj_kDKf9D7nlb7UJ1guov5qURrR6AeG`, team `rajmehta9835-5523` / `team_cioCxtdbZcsP2x65lufAVgvV`, deployment `dpl_dvzXRb2afU3g3P2TRcnGne6TiuMV`, commit `0b87b2a`, Node `22.x`, `outputDirectory: apps/web/.next`, `excessBillingEnabled: false`).
- **Render Free API & Neon Free PostgreSQL:** Not yet provisioned (pending owner verification of Render cardless Free workspace and Neon Free project count). Once provisioned, set `API_URL` on Vercel (`marketnest`) to connect the BFF proxy.

## 11. Last Tests Executed & Actual Results
- **2026-12-27 (Verified across clean runs after final edits):**
  - `npm run typecheck && npm run build`: `0` errors (`@marketnest/contracts`, `@marketnest/api`, `@marketnest/web` 18 App Router routes incl. `/auth/forgot-password` & `/auth/reset-password`)
  - `npm run test:unit`: `15/15` contracts (`5` files incl. `openapi.test.ts`) + `3/3` web component/proxy tests (`2` files) passed
  - `npm run test:api`: `12` test files, `21/21` PostgreSQL integration & security regression tests passed (including webhook `415` content-type validation, JPEG/PNG metadata stripping + local upload, search rate-limit headers, redacted email verification sink, and admin CSV RBAC)
  - `npm run test:e2e:fullstack`: `19` passed, **`0` skipped** (`25.5s` across `desktop-chrome` & `mobile-390`)
  - `npm run audit:bundles`: `30` JS chunks (`892.5 KiB` raw), `1` CSS chunk (`20.9 KiB` raw), `0` leaked secret patterns
  - `npm run perf:check`: FTS `EXPLAIN ANALYZE` execution `2.181 ms`, Variant `0.416 ms`; `n=40, c=5` latency `p50` `9.27–64.91 ms` (`0` failures)
  - `npm run backup:drill`: `649.3 KiB` snapshot across `42` tables restored into isolated `marketnest_restore_verify` (`2475` rows matched, `0` mismatches)
  - `npm run seed:demo`: Seeded `jaipur-brass-atelier`, `kochi-handloom-house`, `5` craft products (`7` variants), `1` pending application, delivered demo order `MN-DEMO-1001`, and `8` role accounts in local `marketnest_dev` (clean exit `0`)

## 12. Known Failures & Blockers
- **Render Free & Neon Free Provisioning Gate (Phase 3):** Vercel Hobby is now verified and deployed (`https://marketnest-eta.vercel.app`), while `render` and `neonctl` CLIs/accounts remain unavailable locally (and Chrome remote debugging was unavailable to inspect cardless Render billing status). Per zero-spend controls, Render and Neon were not provisioned; `API_URL` on Vercel remains unset (so proxied `/api/*` endpoints safely return `503 SERVICE_UNAVAILABLE` until Render Free + Neon Free are connected).
- **Hosted Email Delivery (`EMAIL_MODE=dev_sink`):** Self-service password reset tokens log safely to the redacted local dev sink without external SMTP/email spend; hosted email recovery remains blocked until a verified zero-cost domain email provider is connected.
- **Hosted Object Storage (`STORAGE_MODE=seed_only`):** Deployed ephemeral instances disable user uploads cleanly and render committed seed PNGs cleanly (`local_dev` uploads supported on localhost).

## 13. Git Commits & Push Status
- **Previous commits:** `0b87b2a` (cross-platform `package-lock.json` fixing Linux `npm ci` + `vercel.json` `outputDirectory`), `d7097dd` (bounded PG shutdown helper + verified docs), `f0e4143`, `0ce99d0`, `c3b581c`, `72a6c50`, `fece0dc`, `4199815`, `0490a47`, `191da84`.
- **Current commit:** This commit (record verified Vercel Hobby deployment `https://marketnest-eta.vercel.app` and Render/Neon zero-spend gate status in `CONTEXT.md`, `docs/cost-controls.md`, and `docs/progress.md`).
- **Push status:** Ready to push to `https://github.com/ritik-raj-mehta/marketnest.git` (`main`).
- **Uncommitted work:** None after this commit.

## 14. Detailed Project Documents
- [docs/local-run-and-user-guide.md](docs/local-run-and-user-guide.md)
- [docs/demo-script.md](docs/demo-script.md)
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
