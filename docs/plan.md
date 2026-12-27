# MarketNest — Phased Build Plan

This plan tracks Phases 0–15. Each phase is broken into focused, reviewable tasks following `Task -> Test -> Commit -> Push (when remote available) -> Context update`.

## Phase 0 — Workspace & Handover
- [x] Inspect OS, Node, Git, PostgreSQL, and CLI tooling
- [x] Initialize `E:\projects dev\marketnest`, `.gitignore`, `.env.example`, and Git branch `main`
- [x] Write `CONTEXT.md`, `AGENTS.md`, `README.md`, `docs/plan.md`, `docs/progress.md`, `docs/cost-controls.md`, `docs/environment-variables.md`
- [x] Connect GitHub private remote `marketnest` (`https://github.com/ritik-raj-mehta/marketnest.git`)

## Phase 1 — Architecture & Security Design
- Create `docs/domain-model.md` (all 31 named entities / 42 Prisma models, money minor-unit rules, snapshots, constraints)
- Create `docs/permissions.md` (platform roles vs shop-scoped roles, explicit capabilities, delegation rules, escalation guards)
- Create `docs/architecture.md` (modular Express monolith, 16 modules, Next.js BFF proxy, PostgreSQL full-text search, PostgreSQL job queue)
- Create `docs/threat-model.md` and `docs/security.md` (CSRF, origin allowlists, session hardening, MFA, rate limits, headers, logging redaction)
- Create `docs/payments.md` and `docs/deployment.md` (state machines, webhook idempotency, reservation expiry, Vercel/Render/Neon topology)

## Phase 2 — Technical Foundation
- Initialize npm workspaces (`apps/web`, `apps/api`, `packages/contracts`) and commit `package-lock.json`
- Set up shared Zod contracts, integer money utilities, and error schemas in `packages/contracts`
- Configure Prisma 7 (`prisma.config.ts`, `@prisma/adapter-pg`, initial schema & migrations) + local `embedded-postgres` dev/test harness (`scripts/local-pg.mjs`)
- Build Express core (`config` env validation rejecting live keys, structured logging with redaction, request IDs, `/healthz` & `/readyz`, graceful shutdown, error middleware)
- Build Next.js App Router scaffold + Tailwind CSS + accessible UI primitives + original MarketNest design tokens
- Set up Vitest + Supertest + Testing Library + Playwright base config + `.github/workflows/ci.yml` (`workflow_dispatch` manual trigger to avoid silent private repo quota burn)

## Phase 3 — Early Hosting Proof
- Verify user-owned Vercel Hobby, Render Free, and Neon Free accounts against zero-spend controls
- Deploy minimal Next.js frontend + Express API + Neon Free database if accounts & zero-spend verification are confirmed
- Verify BFF `/api/*` cookie proxy, CSRF, host-only cookies, and health endpoints
- If external accounts are unavailable, document exact blocker and keep all configs deploy-ready (`render.yaml`, `vercel.json`, Neon pooled/direct env docs)

## Phase 4 — Identity & Permissions
- Integrate Better Auth with Prisma adapter (opaque DB sessions, `cookieCache: false`, HttpOnly/SameSite/Secure cookies, session rotation, revocation)
- Implement TOTP MFA (`twoFactor`) required for seller owners and platform admins
- Implement CSRF protection, durable PostgreSQL rate-limit counters, strict origin checks
- Implement Shop Memberships, Default & Custom Roles, Capability checks, resource ownership scoping, final-owner protection, ownership transfer, and permission-change audit entries
- Integration & security tests: privilege escalation, cross-shop access rejection, immediate revocation

## Phase 5 — Seller Onboarding & Subscription Plans
- Seller application submission, admin review workflow, simulated KYC-free onboarding
- Platform subscription `Plan` catalog (`Free Starter`, `Growth`, `Scale Demo`) with entitlement checks (product limits, staff limits)
- Simulated subscription billing + optional Razorpay test-mode subscription flow
- Subscription expiry/grace/restriction policy (blocks new selling while keeping fulfilment/refund/support access intact)

## Phase 6 — Catalogue, Inventory & Storefronts
- Categories, Products, Variants, committed seed images + media storage adapter (`seed_only` in hosted demo, local adapter in dev with magic-byte & size checks, SVG/HTML rejection)
- Immutable `InventoryMovement` ledger & stock reservation helpers
- Public marketplace home, search/filter/pagination backed by PostgreSQL `tsvector` + GIN indexes
- Individual storefronts `/stores/[slug]` with shop branding, SEO metadata, and JSON-LD structured data

## Phase 7 — Customer Shopping & Single-Shop Checkout
- Customer wishlist, persistent cart, saved addresses
- Server-authoritative price/discount/delivery calculation in minor units (INR paise)
- Transactional `Reservation` creation & expiry validation using server timestamps
- Single-shop checkout + deterministic payment simulator + "Demo — no real payments" UI + duplicate-click idempotency
- Concurrent final-unit PostgreSQL integration test

## Phase 8 — Razorpay Test Mode & Reconciliation
- PaymentProvider interface (`simulator` & `razorpay_test` adapters)
- Server-created Razorpay test orders bound to checkout, user, amount, currency
- Verified client callback + direct Render raw-body webhook signature verification + `ProviderEvent` deduplication & out-of-order safety
- Late payment after reservation expiry -> safe exception/auto-refund path
- Refunds with concurrent over-refund lock and balance validation

## Phase 9 — Seller Fulfilment & Returns
- Seller order queue scoped by shop membership and permissions
- Simulated shipment tracking & state transitions
- Order cancellation, customer return requests, seller return review, refund linkage, and explicit stock restoration ledger entries

## Phase 10 — Multi-Shop Checkout & Settlements
- `ParentOrder` + `SellerOrder` split checkout with multi-shop atomic reservation semantics
- Deterministic discount, shipping, and refund allocation across seller orders (tested to exact paise sums)
- Partial cancellations/refunds and simulated `CommissionEntry` + `SettlementEntry` ledgers

## Phase 11 — Platform Administration
- Tiered platform admin roles (`super_admin`, `support`, `moderator`)
- Shop review & suspension, listing moderation queues, plan management, platform reports, support/dispute workflow
- Full `AuditEntry` inspection log

## Phase 12 — Notifications, Jobs & Account Recovery
- In-app notifications center
- PostgreSQL-backed `Job` outbox/worker with leases, retry limits, idempotent effects, dead-letter diagnostics, opportunistic startup/request processing
- Verified free email adapter or honest `dev_sink` / blocked delivery documentation (never leaking reset tokens in logs/UI)

## Phase 13 — Polish, Accessibility & Performance
- Responsive verification across `360px`, `390px`, `768px`, `1024px`, `1440px`
- Keyboard navigation, focus management, contrast, reduced motion
- Image optimization, SQL index/EXPLAIN review, Next.js bundle analysis, cold-start handling UI, representative local load benchmarks

## Phase 14 — Final Security, Backup & Deployment Review
- Full security regression suite (IDOR, CSRF, webhook tampering, XSS, CSV formula injection, oversized uploads, public cache leakage)
- Dependency audit, secret scan & client bundle scan
- Automated `npm run backup:drill` + native `pg_dump` backup & restore procedures into a separate test database (`docs/backup-and-restore.md`)
- Finalize `docs/known-limitations.md`, `docs/commercial-launch-checklist.md`, and `docs/testing.md`

## Phase 15 — Portfolio Handover
- Capture UI screenshots, architecture diagram, `docs/demo-script.md`, CV summary
- Create `docs/local-run-and-user-guide.md` covering step-by-step VS Code local run setup and complete role-by-role user workflows (Customer, Shop Owner, Shop Staff, Super Admin, Moderator, Support)
- Verify final test suite, build, Git status, and remote push (or document blocker)
- Write final `CONTEXT.md` update and comprehensive final report
