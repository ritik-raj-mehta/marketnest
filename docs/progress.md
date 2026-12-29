# MarketNest — Progress Log

## 2026-12-25 — Phase 0: Workspace, Git, Cost Controls & Handover Initialization
- **Intent:** Inspect the local development environment, verify official free-tier hosting and sandbox rules before creating external resources, initialize `E:\projects dev\marketnest` with Git (`main`), configure `.gitignore` and `.env.example`, and create handover documentation (`CONTEXT.md`, `AGENTS.md`, `README.md`, `docs/plan.md`, `docs/progress.md`, `docs/cost-controls.md`, `docs/environment-variables.md`).
- **Environment Verification:**
  - Node `v22.18.0`, npm `11.6.0`, Corepack `0.33.0`, Git `2.42.0.windows.2`.
  - Local PostgreSQL (`psql`/`pg_ctl`), Docker, `gh`, `vercel`, `neonctl`, and `render` CLIs are not installed.
  - Global Git identity preserved untouched (`Ritik Raj Mehta` / `ritikmehta9835@gmail.com`).
  - Checked `git ls-remote https://github.com/ritik-raj-mehta/marketnest.git` -> `Repository not found` (GitHub remote does not exist yet).
- **Zero-Spend Research Recorded:**
  - Documented current official limits and overage policies for Vercel Hobby, Render Free, Neon Free, GitHub Free, and Razorpay Test Mode in `docs/cost-controls.md`.
  - Noted critical Render caveat: free workspaces without a card suspend services on 5 GB bandwidth limit, whereas accounts with a card on file can incur $0.15/GB bandwidth overage — requiring explicit account inspection before any Phase 3 provisioning.
- **Checks / Results:**
  - Verified `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), `.local-pg/`, database dumps, and build/test artifacts before any secrets or dependencies exist.
  - Checked `git status` after staging Phase 0 documentation.
- **Next:** Phase 1 — Architecture (`docs/domain-model.md`, `docs/permissions.md`, `docs/architecture.md`, `docs/threat-model.md`, `docs/security.md`, `docs/payments.md`, `docs/deployment.md`).

## 2026-12-25 — Phase 1: Architecture, Domain Model, RBAC & Threat Model
- **Intent:** Define the complete system architecture, 31-entity domain model & state machines, shop-scoped RBAC & platform admin permission matrix, threat model, security controls, sandbox payment flows, and Vercel/Render/Neon deployment topology before writing application code.
- **Files Created:** `docs/architecture.md`, `docs/domain-model.md`, `docs/permissions.md`, `docs/threat-model.md`, `docs/security.md`, `docs/payments.md`, `docs/deployment.md`.
- **Checks / Results:** Cross-checked all 31 domain entities, money minor-unit invariants, 16 backend modules, 16 shop capabilities, platform admin role separation, and zero-spend/sandbox rules across docs.
- **Next:** Phase 2 — Initialize npm workspaces (`apps/web`, `apps/api`, `packages/contracts`), shared contracts, Prisma + local PostgreSQL harness, Express foundation, Next.js foundation, and test setup.

## 2026-12-25 — Phase 2 (Task 2.1): Workspace Scaffolding & `@marketnest/contracts`
- **Intent:** Initialize root npm workspaces, `tsconfig.base.json`, `package-lock.json`, and `@marketnest/contracts` (`money.ts`, `permissions.ts`, `states.ts`, `validation.ts`, `errors.ts`).
- **Checks / Results:**
  - `npm --workspace=@marketnest/contracts run typecheck` -> passed (0 errors)
  - `npm --workspace=@marketnest/contracts run build` -> passed
  - `npm --workspace=@marketnest/contracts run test` -> **4 test files, 14 tests passed**
- **Next:** Phase 2 (Task 2.2) — Set up `apps/api` dependencies, Prisma 7 schema (`schema.prisma`, `prisma.config.ts`), `embedded-postgres` local dev/test database helper, and initial migration.

## 2026-12-25 — Phase 2 (Tasks 2.2 & 2.3): Prisma Schema, Local PostgreSQL & Express Foundation
- **Intent:** Define Prisma 7 schema (`42` models), generate & verify SQL migration with stock `CHECK` constraints and PostgreSQL GIN `tsvector` search trigger, wire `embedded-postgres` local dev/test harness, and build Express 5 core (`env` validation rejecting `rzp_live_*`, redacted JSON logging, `helmet` security headers, exact Origin + HMAC CSRF, PostgreSQL rate limiter, lease-based job runner, `/healthz`, `/readyz`, graceful shutdown).
- **Checks / Results:**
  - `npm --workspace=@marketnest/contracts run test` -> **4 test files, 14 tests passed**
  - `npm --workspace=@marketnest/api run build` (`prisma generate && tsc`) -> **passed**
  - `node scripts/run-with-local-pg.mjs test -- cmd /c "npx --workspace=@marketnest/api prisma migrate deploy && npm --workspace=@marketnest/api run test"` -> **3 test files, 10 tests passed**
- **Next:** Phase 2 (Task 2.4) — Scaffold Next.js App Router frontend (`apps/web`), design tokens, accessible UI primitives, `/api/*` BFF proxy, Testing Library + Playwright setup, and deploy-ready config.

## 2026-12-25 — Phase 2 (Task 2.4): Next.js Frontend, BFF Proxy, Design System & Remote Push
- **Intent:** Build the Next.js 16 App Router frontend (`apps/web`), Tailwind CSS v4 design tokens, accessible UI primitives, responsive navigation, same-origin `/api/*` BFF proxy with multi-cookie forwarding and cold-start `503` handling, Testing Library + Playwright smoke suite, deploy-ready `render.yaml`/`vercel.json`, manual-dispatch CI workflow, and push `main` to `https://github.com/ritik-raj-mehta/marketnest.git`.
- **Checks / Results:**
  - `npm run test:unit` -> `@marketnest/contracts` (`14/14` passed) and `@marketnest/web` (`3/3` passed)
  - `npm run typecheck` + `npx --workspace=@marketnest/web tsc -p tsconfig.test.json --noEmit` -> passed
  - `npm run build` (`contracts`, `api`, `web` `next build`) -> passed
  - `npm --workspace=@marketnest/web run test:e2e` -> **2/2 passed** (`desktop-chrome`, `mobile-390` responsive check)
- **Next:** Phase 3 — Early Hosting Proof / proxy verification & Phase 4 — Identity, Better Auth, TOTP MFA & Shop RBAC.

## 2026-12-25 — Phase 3: Full-Stack Proxy Proof & External Provisioning Gate
- **Intent:** Verify the Next.js `/api/*` BFF proxy, host-only cookies, `Cache-Control: private, no-store`, Origin enforcement, and CSRF protection against real running Express + PostgreSQL (`scripts/run-e2e-fullstack.mjs`), and record the external hosting provisioning gate in `docs/cost-controls.md`.
- **Checks / Results:**
  - `npm run test:e2e:fullstack` -> **4/4 passed** across `desktop-chrome` and `mobile-390` (`smoke.spec.ts` + `proxy-proof.spec.ts`).
  - External Vercel Hobby / Render Free / Neon Free provisioning paused cleanly under the Strict Zero-Spend Rule because no authenticated service CLIs/accounts are present locally to verify cardless/free-tier billing status.
- **Next:** Phase 4 — Identity, Better Auth database-backed sessions, TOTP MFA (`twoFactor`), shop-scoped RBAC, delegation guards, and isolation tests.

## 2026-12-25 — Phase 4 (Task 4.1): Identity, Better Auth Sessions & TOTP MFA
- **Intent:** Integrate Better Auth + Prisma adapter (`cookieCache: false`, `input: false` on `platformRole`), `twoFactor` TOTP MFA plugin, `auth` & `audit` services, identity/sessions/addresses API routes, and PostgreSQL integration tests.
- **Checks / Results:**
  - `npm --workspace=@marketnest/api run build` -> passed
  - `npm run test:api` -> **4 test files, 12 tests passed** (registration, mass-assignment block, address isolation, immediate session revocation, TOTP MFA verification, tokenless dev-sink password reset).
- **Next:** Phase 4 (Task 4.2) — Shop-scoped RBAC, default & custom roles, delegation bounds, staff invitations, final-owner guard, ownership transfer, and cross-shop isolation tests.

## 2026-12-25 — Phase 4 (Task 4.2): Shop-Scoped RBAC, Custom Roles & Cross-Shop Isolation
- **Intent:** Implement canonical 16-capability permission seeding, default & custom roles, anti-escalation delegation checks, staff invitation/acceptance flow, final-owner guard, MFA-verified ownership transfer, immediate membership revocation, and PostgreSQL audit entries.
- **Checks / Results:**
  - `npm --workspace=@marketnest/api run build` -> passed
  - `npm run test:api` -> **5 test files, 13 tests passed**
- **Next:** Phase 4 (Task 4.3) — Build Login, Register, TOTP MFA, Account (Profile/Sessions/Addresses), and Seller Team & Roles management UI in `apps/web` + Playwright E2E checks.

## 2026-12-25 — Phase 4 (Task 4.3): Auth, MFA, Account & Seller Team UI
- **Intent:** Build `/auth/login`, `/auth/register`, `/account` (TOTP MFA setup, saved addresses, session list & revocation, staff invite acceptance), `/seller/team` (team roster, invitations, custom role builder, shop audit feed), live header session state, and Playwright full-stack browser tests.
- **Checks / Results:**
  - `npm run typecheck && npm run test:unit && npm run build && npm run test:e2e:fullstack` -> **14/14 contracts + 3/3 web unit + 6/6 E2E browser tests passed** across `desktop-chrome` and `mobile-390`.
- **Next:** Phase 5 — Seller onboarding, subscription plans, entitlements, simulated/sandbox billing, and expiry restriction policy.

## 2026-12-25 — Phase 5: Seller Onboarding, Plans & Subscription Entitlements
- **Intent:** Implement synthetic seller applications, platform moderation review, default demo plans (`starter-free`, `artisan-growth`, `studio-scale`), simulated/test-mode subscription billing, expiry restriction policy (`assertShopSellingAllowed`), and Seller Studio + Admin queue UI.
- **Checks / Results:**
  - `npm run typecheck && npm run build && npm run test:unit && npm run test:api && npm run test:e2e:fullstack` -> **14/14 contracts, 3/3 web unit, 14/14 API PostgreSQL tests, and 6/6 E2E tests passed**.
- **Next:** Phase 6 — Catalogue, Inventory Ledger, Media Adapter & Storefronts.

## 2026-12-25 — Phase 6: Catalogue, Inventory Ledger, Storage Adapter & Storefronts
- **Intent:** Implement committed raster PNG seed media (`apps/web/public/seed-media/`), `StorageAdapter` (`seed_only` vs `local_dev` magic-byte & SVG/HTML rejection), seller product/variant/stock APIs, immutable `InventoryMovement` ledger, PostgreSQL `tsvector` + GIN search, SSR `/marketplace`, `/products/[id]`, `/stores/[slug]`, and Seller Catalogue UI.
- **Checks / Results:**
  - `npm run typecheck && npm run build && npm run test:unit && npm run test:api && npm run test:e2e:fullstack` -> **14/14 contracts, 3/3 web unit, 16/16 API PostgreSQL tests, and 6/6 E2E tests passed**.
- **Next:** Phase 7 — Customer Shopping (Wishlist, Persistent Cart, Row-Locked Reservations, Single-Shop Checkout & Concurrent Final-Unit Tests).

## 2026-12-25 — Phase 7: Wishlist, Persistent Cart, Reservations & Single-Shop Checkout
- **Intent:** Implement wishlist, persistent cart, minor-unit pricing & discount/shipping allocation (`pricing.ts`), row-locked `Reservation` checkout, duplicate-click idempotency, late post-expiry safe refund routing, deterministic simulator payment + COD lifecycle, concurrent final-unit PostgreSQL integration tests, and `/cart`, `/checkout`, `/orders`, `/orders/[id]` UI.
- **Checks / Results:**
  - `npm run typecheck && npm run build && npm run test:unit && npm run test:api && npm run test:e2e:fullstack` -> **14/14 contracts, 3/3 web unit, 17/17 API PostgreSQL tests, and 6/6 E2E tests passed**.
- **Next:** Phases 8 & 9 — Razorpay Test Mode Adapter, Raw-Body Webhooks, Reconciliation, Refunds, Seller Fulfilment & Returns.

## 2026-12-25 — Phase 8: Razorpay Test Mode, Webhooks, Reconciliation & Concurrent-Safe Refunds
- **Intent:** Implement `PaymentProvider` (`SimulatorPaymentProvider` + `RazorpayTestPaymentProvider`), Razorpay order & verification APIs, reconciliation route, raw-body HMAC webhook handler with `ProviderEvent` deduplication & monotone out-of-order handling, and row-locked concurrent-safe refunds.
- **Checks / Results:**
  - `npm --workspace=@marketnest/api run build && npm run test:api` -> **9 test files, 18 tests passed**.
- **Next:** Phase 9 — Seller Fulfilment Queue, Simulated Shipment Tracking, Cancellations, Return Requests, Restock Ledger & Verified Reviews.

## 2026-12-25 — Phases 9 & 10: Fulfilment, Shipments, Returns, Multi-Shop Split & Settlements
- **Intent:** Implement seller order queue, fulfilment state machine validation, simulated shipment tracking, customer cancellations, return requests/approvals with stock restoration & refunds, verified-purchase reviews, multi-shop `ParentOrder`/`SellerOrder` split allocations, simulated settlements with formula-safe CSV export, and Seller Orders UI.
- **Checks / Results:**
  - `npm run typecheck && npm run build && npm run test:unit && npm run test:api && npm run test:e2e:fullstack` -> **14/14 contracts, 3/3 web unit, 19/19 API PostgreSQL tests, and 6/6 E2E tests passed**.
- **Next:** Phases 11 & 12 — Tiered Platform Administration, Moderation, Disputes, Notifications & Background Jobs.

## 2026-12-25 — Phases 11 & 12: Tiered Platform Governance, Moderation, Disputes, Notifications & Jobs
- **Intent:** Implement MFA-gated tiered platform admin APIs & UI (`/admin`), storefront/listing moderation hiding suspended shops and removed listings publicly, plan CRUD and platform metrics (`SUPER_ADMIN`), customer support disputes (`/orders/[id]` & `/api/v1/disputes`), dead-letter job requeue diagnostics, `notification.create` background handler, and `/notifications` inbox.
- **Checks / Results:**
  - `npm run typecheck && npm run build && npm run test:unit && npm run test:api && npm run test:e2e:fullstack` -> **0 typecheck/build errors, 14/14 contracts, 3/3 web unit, 20/20 API PostgreSQL tests (11 files), and 6/6 E2E tests passed**.
- **Next:** Phase 13 — Responsive Layout Verification, Accessibility Audit, Bundle Check & Performance Benchmarks.

## 2026-12-25 — Phase 13: Responsive Breakpoints, Accessibility, Bundle Audit & Benchmarks
- **Intent:** Verify responsive UI without horizontal overflow across `360px`, `390px`, `768px`, `1024px`, and `1440px`, keyboard skip-link focus & mobile drawer accessibility, `.next/static` secret/env leakage audit, PostgreSQL `EXPLAIN ANALYZE`, and endpoint latency measurements (`docs/performance.md`).
- **Checks / Results:**
  - `npm run audit:bundles` -> **28 JS chunks (863.1 KiB raw), 1 CSS chunk (20.7 KiB raw), 0 leaked secrets/env names**.
  - `npm run perf:check` -> **EXPLAIN ANALYZE FTS execution 5.665ms; p50 9.48–74.52ms across 5 public/health endpoints (`failures=0`)**.
  - `npm run test:e2e:fullstack` -> **18/18 Playwright checks passed across desktop & mobile**.
- **Next:** Phase 14 — Security Regression Suite, Backup/Restore Drill, Dependency Audit & Launch Checklists.

## 2026-12-25 — Phase 14: Security Regression Suite, Backup/Restore Drill & Launch Readiness Docs
- **Intent:** Implement end-to-end security regression tests (`security-regression.test.ts`), automated isolated backup & restore parity drill (`backup:drill`), dependency advisory review (`npm audit`), and documentation covering testing, recovery, known limitations, and commercial launch blockers.
- **Checks / Results:**
  - `npm run test:api` -> **12 test files, 21/21 API PostgreSQL tests passed**.
  - `npm run backup:drill` -> **Exported `318.8 KiB` across `42` tables, migrated `marketnest_restore_verify`, restored `1269` rows with `0` mismatches**.
  - `npm audit --omit=dev` -> Reviewed 4 transitive high advisories inside unused MySQL/Prisma CLI tooling (`GHSA-7589-6fvf-x4pw`, `GHSA-f763-mv98-7rv9`); documented without applying breaking `prisma@8` upgrade.
- **Next:** Phase 15 — Local Demo Seeder, Live Screenshots, VS Code Run & Role Guides, Final Suite & Portfolio Handover.

## 2026-12-25 — Phase 15: Demo Seeder, Screenshots, VS Code Setup & Role Guide, Final Handover
- **Intent:** Build idempotent local demo seeding (`npm run seed:demo`), capture live UI screenshots across desktop and mobile (`docs/screenshots/`), publish comprehensive VS Code setup + step-by-step all-role manual (`docs/local-run-and-user-guide.md`) and demo script (`docs/demo-script.md`), update `README.md` with Mermaid architecture diagram & CV highlights, resolve host `0.0.0.0` port probing in scripts, and execute complete end-to-end final verification.
- **Checks / Results (Complete Final Pass):**
  - `npm run typecheck && npm run build` -> **0 errors (16 Next.js routes, Express API, contracts)**
  - `npm run test:unit` -> **14/14 contracts + 3/3 web passed**
  - `npm run test:api` -> **12 test files, 21/21 PostgreSQL integration & security tests passed**
  - `npm run test:e2e:fullstack` -> **18/18 Playwright checks passed**
  - `npm run audit:bundles` -> **28 JS chunks (863.1 KiB), 1 CSS chunk (20.7 KiB), 0 secret leaks**
  - `npm run perf:check` -> **FTS `EXPLAIN ANALYZE` 2.611ms, latency `p50` 6.36–44.61ms (`0` failures)**
  - `npm run backup:drill` -> **42/42 tables, 1499 rows restored with `0` mismatches**
- **Next:** Optional owner-verified zero-card free-tier deployment (`docs/cost-controls.md`, `docs/deployment.md`).

## 2026-12-27 — Gap-Closure Audit & End-to-End Browser Workflow Completion
- **Intent:** Audit all prompt requirements line by line and complete OpenAPI 3.1 contract + `/api/v1/public/openapi.json`, `/auth/forgot-password` & `/auth/reset-password` UI, Saved Wishlist & Support Disputes views on `/account`, inline 1–5 star verified review editor on `/orders/[id]`, itemized checkout breakdown + Razorpay Test Mode browser checkout + clean `402` failure UX & `idempotencyKey` refresh, permission-aware Seller Studio navigation + Storefront Branding Settings, Bulk Publish/Archive with confirmation on `/seller/catalog`, staff role assignment dropdown on `/seller/team`, seller sandbox refunds on `/seller/orders`, Admin Seller Plan CRUD form on `/admin`, `503` unavailable-API alert on `/notifications`, and full multi-role Playwright E2E coverage (`full-marketplace-workflows.spec.ts`).
- **Checks / Results (Complete 8-Stage Verification Pass):**
  - `npm run typecheck && npm run build` -> **0 errors (18 App Router routes, Express API, contracts)**
  - `npm run test:unit` -> **15/15 contracts (`openapi.test.ts` incl.) + 3/3 web passed**
  - `npm run test:api` -> **12 test files, 21/21 PostgreSQL integration & security tests passed**
  - `npm run test:e2e:fullstack` -> **19 passed, 1 skipped (incl. full end-to-end onboarding -> admin approval -> MFA -> billing -> product/bulk -> staff roles -> checkout failure/success -> fulfilment -> return -> refund -> review -> dispute -> notifications -> 503 UX)**
  - `npm run audit:bundles` -> **30 JS chunks (887.2 KiB raw), 1 CSS chunk (21.0 KiB raw), 0 secret leaks**
  - `npm run perf:check` -> **FTS `EXPLAIN ANALYZE` 0.240ms, latency `p50` 7.88–58.99ms (`0` failures)**
  - `npm run backup:drill` -> **42/42 tables, 2203 rows restored with `0` mismatches**
- **Next:** Optional owner-verified zero-card free-tier deployment (`docs/cost-controls.md`, `docs/deployment.md`).

## 2026-12-27 — Final Security Hardening, UI Polish & Zero-Skip Verification
- **Intent:** Close remaining security and UI polish details across all roles and tests: enforce webhook `415` `application/json` validation and durable PostgreSQL rate limiting on `/api/v1/webhooks/razorpay`, `/api/v1/checkout/attempts`, `/api/v1/shops/:shopId/products/media/upload`, and `/api/v1/public/products`; strip JPEG EXIF/COM and WebP EXIF/XMP metadata alongside PNG chunks in `storage.ts`; add Better Auth `emailVerification` dev-sink/blocked handler + `/account` UI trigger; add `<script type="application/ld+json">` `Store` structured data to `/stores/[slug]`; expose custom role refund cap and MFA-gated storefront ownership transfer UI on `/seller/team`; render Webhook & Provider Events, manual `Reconcile` button, audit action filtering, and formula-safe `/api/v1/admin/reports.csv` export in `/admin`; fix `embedded-postgres` bounded Windows shutdown via `scripts/pg-stop-safe.mjs`; eliminate skipped Playwright project runs; and ignore auto-generated `apps/web/AGENTS.md`.
- **Checks / Results (Verified after edits):**
  - `npm run typecheck && npm run build` -> **0 errors (18 App Router routes, Express API, contracts)**
  - `npm run test:unit` -> **15/15 contracts (`openapi.test.ts` incl.) + 3/3 web passed**
  - `npm run test:api` -> **12 test files, 21/21 PostgreSQL integration & security tests passed (incl. webhook `415`, JPEG EXIF stripping + upload, public search rate-limit headers, redacted email verification sink, and admin CSV RBAC)**
  - `npm run test:e2e:fullstack` -> **19 passed, 0 skipped across `desktop-chrome` & `mobile-390` (`25.5s`)**
  - `npm run audit:bundles` -> **30 JS chunks (892.5 KiB raw), 1 CSS chunk (20.9 KiB raw), 0 leaked secret patterns**
  - `npm run perf:check` -> **FTS `EXPLAIN ANALYZE` execution 2.181ms, Variant 0.416ms, latency `p50` 9.27–64.91ms (`0` failures)**
  - `npm run backup:drill` -> **649.3 KiB across 42 tables, 2475 rows restored into isolated `marketnest_restore_verify` (`0` mismatches)**
  - `npm run seed:demo` -> **Seeded cleanly (exit 0)**
- **Next:** Owner-verified zero-card free-tier external hosting (Vercel Hobby, Render Free, Neon Free) when account credentials/CLIs are authenticated (`docs/cost-controls.md`, `docs/deployment.md`).

## 2026-12-29 — Vercel Hobby Least-Privilege Verification, Lockfile Fix & Frontend Deploy
- **Intent:** Verify the authenticated Vercel workspace (`rajmehta9835-5523`) is strictly on Hobby/Free with least-privilege access scoped exclusively to `marketnest` (`prj_kDKf9D7nlb7UJ1guov5qURrR6AeG`), diagnose & fix the initial Linux `npm ci` failure (`EUSAGE` missing optional `@esbuild/*` and platform binaries in `package-lock.json`), pin Node `22.x` + `outputDirectory: apps/web/.next`, configure public Hobby env vars (`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_NAME`, `APP_URL`), and deploy cleanly.
- **Checks / Results:**
  - Verified `team_cioCxtdbZcsP2x65lufAVgvV` plan is `hobby` (`excessBillingEnabled: false`, `buildMachineType: "basic"`, `elasticConcurrencyEnabled: false`).
  - Regenerated cross-platform `package-lock.json` cleanly (`0` missing optional dependencies across Linux/macOS/Windows, exact core versions preserved) and committed/pushed `0b87b2a`.
  - Vercel production deployment `dpl_dvzXRb2afU3g3P2TRcnGne6TiuMV` reached `READY` in `39s` at `https://marketnest-eta.vercel.app`.
- **Next:** Verify **Neon Free** (PostgreSQL) and **Render Free** (confirming no payment card attached), deploy `marketnest-api` with `render.yaml`, set `API_URL` on Vercel (`marketnest`), and run hosted end-to-end smoke tests.
