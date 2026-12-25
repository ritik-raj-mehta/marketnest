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
- **Current Phase:** Phases 11 & 12 — Platform Governance, Moderation, Disputes, Notifications & Jobs (Complete)
- **Active Task:** Implement tiered platform administration (shop moderation/suspension, listing moderation, seller plan CRUD, platform metrics, customer support disputes, payment/webhook & dead-letter job requeue diagnostics, scoped platform audit trail), notifications center, background `notification.create` job wiring, and full `/admin` + `/notifications` + dispute submission UI.
- **Completed Features:**
  - Phase 0–10: Workspace, architecture/security docs, Prisma schema/migrations, Express & Next.js foundations, BFF proxy proof, Better Auth + TOTP MFA + shop-scoped RBAC, seller onboarding & subscriptions, catalog/inventory/storefronts, checkout reservations, PaymentProvider (`simulator` & `razorpay_test`), raw-body webhooks/refunds, seller fulfilment, returns, multi-shop split orders, settlements CSV, and verified reviews.
  - Phases 11 & 12: Tiered platform RBAC (`SUPER_ADMIN`, `MODERATOR`, `SUPPORT`) with mandatory MFA (`403 MFA_REQUIRED`), shop suspension/reactivation notifying owners and hiding storefronts, listing moderation hiding removed items from search, plan upsert & platform reports (`SUPER_ADMIN`), support disputes lifecycle & customer UI on `/orders/[id]`, dead-letter job diagnostics + requeue, scoped platform audit logs, and in-app notifications inbox (`/notifications`).
- **Exact Next Task:** **Phase 13 — Responsive Polish, Accessibility Audit, Bundle Check & Performance Benchmarks:** Add responsive/a11y Playwright verification across 360px/390px/768px/1024px/1440px viewports, scan `.next/static` bundles for accidental secret exposure, and benchmark PostgreSQL queries & API endpoints (`docs/performance.md`).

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
- **2026-12-25 (`npm run typecheck && npm run build && npm run test:unit && npm run test:api && npm run test:e2e:fullstack`):**
  - TypeScript typecheck & workspace build (`@marketnest/contracts`, `@marketnest/api`, `@marketnest/web`, 16 Next.js routes including `/admin` & `/notifications`) passed (`0` errors)
  - `@marketnest/contracts`: `14/14` passed
  - `@marketnest/web` unit/component: `3/3` passed
  - `@marketnest/api`: `11 test files, 20 tests passed` against local PostgreSQL (includes Phases 11 & 12 MFA/tiered admin RBAC, shop suspension/reactivation, listing moderation, disputes, notifications, dead-letter job requeue, plans CRUD, and platform reports)
  - Full-stack Playwright E2E (`desktop-chrome` + `mobile-390`): `6/6` passed

## 12. Known Failures & Blockers
- **External Free-Tier Provisioning Gate (Phase 3):** `vercel`, `render`, and `neonctl` CLIs and authenticated accounts are not present locally, so actual account/workspace billing status (specifically confirming no credit card on Render) cannot be verified. Per zero-spend controls, external resources were not provisioned; deploy-ready manifests (`render.yaml`, `vercel.json`) remain prepared.

## 13. Git Commits & Push Status
- **Previous commits:** `a5ebf6e` (Phases 9 & 10 fulfilment, returns, multi-shop split & settlements), `24856c0`, `8b4242b`, `8187460`, `82904af`, `efe9101`, `f94d98e`, `70dfadd`, `6b9fe7f`, `2adecc3`, `c8bbd70`, `75812ba`, `04dca41`, `21cb7ac`, `ebf6a3b`, `603e12f`, `4b6012e`.
- **Current commit:** This commit (Phases 11 & 12 tiered platform admin governance, moderation, support disputes, notifications center & job diagnostics).
- **Push status:** Ready to push to `https://github.com/ritik-raj-mehta/marketnest.git` (`main`).
- **Uncommitted work:** None after Phases 11 & 12 commit.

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
