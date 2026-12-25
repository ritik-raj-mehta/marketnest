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
- **Current Phase:** Phase 2 — Technical Foundation (Task 2.1 complete)
- **Active Task:** Scaffold npm workspaces (`packages/contracts`), commit `package-lock.json`, and unit-test shared integer money math, RBAC delegation helpers, state transitions, and Zod/CSV validation.
- **Completed Features:**
  - Phase 0: Environment inspection, Git init (`main`), handover files, zero-spend cost verification.
  - Phase 1: Architecture, domain model, permissions matrix, threat model, security, payments, and deployment docs.
  - Phase 2 (Task 2.1): Root npm workspace, `tsconfig.base.json`, and `@marketnest/contracts` (`money`, `permissions`, `states`, `validation`, `errors` + 14 unit tests passing).
- **Exact Next Task:** **Phase 2 (Task 2.2):** Configure `apps/api` Prisma 7 schema covering all 31 domain entities + auth/support models, initialize `embedded-postgres` local dev/test database harness (`scripts/local-pg.mjs`), and verify SQL migrations.

## 6. Important File Paths
- [package.json](package.json)
- [tsconfig.base.json](tsconfig.base.json)
- [packages/contracts/src/index.ts](packages/contracts/src/index.ts)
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
- Typecheck contracts: `npm --workspace=@marketnest/contracts run typecheck`
- Build contracts: `npm --workspace=@marketnest/contracts run build`
- Unit test contracts: `npm --workspace=@marketnest/contracts run test`
- API and Web dev/build/test commands will be added in Tasks 2.2–2.4.

## 8. Environment Variable Names Only
`NODE_ENV`, `PORT`, `LOG_LEVEL`, `APP_URL`, `API_URL`, `ALLOWED_ORIGINS`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_NAME`, `DATABASE_URL`, `DIRECT_DATABASE_URL`, `TEST_DATABASE_URL`, `PRISMA_POOL_MAX`, `BETTER_AUTH_SECRET`, `CSRF_SECRET`, `PAYMENTS_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `STORAGE_MODE`, `EMAIL_MODE`

## 9. Database & Migration Status
- Not yet initialized (Prisma schema and initial migrations planned in Phase 2).
- Local system PostgreSQL not installed; `embedded-postgres` setup planned in Phase 2.

## 10. Verified Deployed Resources & URLs
- None yet. (Early hosting proof planned for Phase 3 after verifying user account eligibility.)

## 11. Last Tests Executed & Actual Results
- **2026-12-25 (`@marketnest/contracts`):** `npm --workspace=@marketnest/contracts run typecheck && npm --workspace=@marketnest/contracts run build && npm --workspace=@marketnest/contracts run test` -> **4 files, 14 tests passed** (money bounds & Hamilton allocations, RBAC delegation & entitlements, state transitions, validation & CSV sanitization).
- **Environment check (2026-12-25):** Node `v22.18.0`, npm `11.6.0`, Corepack `0.33.0`, Git `2.42.0.windows.2`.

## 12. Known Failures & Blockers
- **GitHub Remote Push Blocker:** `https://github.com/ritik-raj-mehta/marketnest.git` does not exist yet and `gh` CLI is not installed. Local commits are preserved cleanly; remote push awaits repository creation or remote URL from user.
- **Local PostgreSQL Binary Missing:** System PostgreSQL is not installed locally; Task 2.2 will configure user-space `embedded-postgres` for local dev and isolated integration testing without Docker.

## 13. Git Commits & Push Status
- **Previous commit:** `603e12f` (`docs(phase-1): design architecture, domain model, RBAC matrix, threat model, and payments`)
- **Current commit:** This commit (Phase 2 Task 2.1: npm workspace, `package-lock.json`, and `@marketnest/contracts` + unit tests).
- **Push status:** Blocked (no remote repository exists yet; local history preserved cleanly on `main`).
- **Uncommitted work:** None after Task 2.1 commit.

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
