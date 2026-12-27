# MarketNest

> **Personal, non-commercial portfolio demonstration** of a production-oriented multi-vendor e-commerce marketplace featuring individual seller storefronts (`/stores/[slug]`), seller subscriptions, configurable shop-scoped RBAC staff permissions, customer accounts, and a tiered platform administration console.
>
> **Important Notice:** All payments run strictly in sandbox/simulator mode (**Demo — no real payments**). Hosted free-tier services (Vercel Hobby, Render Free, Neon Free) have strict cold-start, quota, and non-commercial constraints. This demo is **not** approved for commercial launch until every gate in [docs/commercial-launch-checklist.md](docs/commercial-launch-checklist.md) is completed.

## Architecture Diagram

```mermaid
flowchart LR
  Browser["Next.js App Router UI<br/>(360px - 1440px Responsive)"] -->|Same-Origin HTTPS/HTTP<br/>Host-Only Cookies + CSRF| Proxy["Next.js BFF Proxy<br/>(/api/auth/* & /api/v1/*)"]
  Proxy -->|Server Fetch + Cookie Forward<br/>503 Cold-Start Handling| API["Express 5 Modular Monolith<br/>(16 Domain Modules + Better Auth)"]
  Razorpay["Razorpay Test Webhook<br/>(Direct Raw-Body HMAC)"] -->|POST /api/v1/webhooks/razorpay<br/>Event Dedup| API
  API -->|Bounded Pool (max 5)<br/>FOR UPDATE Locks + Outbox Jobs| PG[("PostgreSQL 17<br/>Prisma 7 + tsvector GIN Search")]
  API -->|seed_only / local_dev| Media["Committed Seed PNGs<br/>(.local-uploads when enabled)"]
```

## Quick Start in VS Code (Zero Docker, Zero Spend)

Detailed instructions + complete role-by-role website manual: **[docs/local-run-and-user-guide.md](docs/local-run-and-user-guide.md)**

```powershell
Copy-Item .env.example .env
npm install

# Terminal 1: Start local PostgreSQL 17 (embedded-postgres, port 5433)
npm run db:dev

# Terminal 2: Migrate, seed 8 demo accounts + 2 storefronts + 5 craft products, then run API
npm run seed:demo
npm run dev:api

# Terminal 3: Start Next.js frontend on http://localhost:3000
npm run dev:web
```

## Technology Stack
- **Frontend (`apps/web`):** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4, React Hook Form, Zod, TanStack Query
- **Backend (`apps/api`):** Node.js 22, Express 5, TypeScript, Prisma 7 (`@prisma/adapter-pg` + `pg`), PostgreSQL 17
- **Shared Contracts (`packages/contracts`):** Zod schemas, OpenAPI 3.1 spec (`buildMarketNestOpenApiSpec` exposed at `/api/v1/public/openapi.json`), 16-capability RBAC matrix & delegation rules, minor-unit integer INR math, order/payment state machines, CSV formula sanitization
- **Auth & Security:** Better Auth (opaque DB-backed cookie sessions + TOTP MFA), HMAC CSRF protection, exact Origin allowlist, Helmet CSP, PostgreSQL rate limiting
- **Payments:** Official `razorpay` test-mode adapter (`PAYMENTS_MODE=razorpay_test`, live keys rejected at startup) + deterministic local simulator (`PAYMENTS_MODE=simulator`)
- **Verification:** Vitest, Testing Library, Supertest, Playwright, bundle secret scanner, `EXPLAIN ANALYZE` latency benchmarks, isolated restore parity drill

## Implemented Portfolio Highlights (CV-Ready Engineering Facts)
- **Multi-Tenant Shop RBAC & Anti-Escalation:** Designed 16 shop-scoped capabilities with custom role creation, delegation ceiling enforcement, MFA verification for owners and tiered platform admins (`MODERATOR`, `SUPPORT`, `SUPER_ADMIN`), atomic final-owner guards (`FOR UPDATE`), and immediate membership/session revocation.
- **Transactional Inventory & Multi-Shop Checkout:** Prevented concurrent oversell via deterministic row-locked `Variant` reservations, idempotent `CheckoutAttempt` tracking, server-side expiry validation routing late post-expiry payments to safe refund exceptions, and exact integer-paise Hamilton allocation splitting multi-seller carts across `ParentOrder` / `SellerOrder` records.
- **Sandbox Payment & Webhook Integrity:** Separated raw-body HMAC verification, `ProviderEvent` deduplication, monotone out-of-order state handling, reconciliation queries, and concurrency-locked partial/full refunds outside open database transactions.
- **Zero-Spend PostgreSQL Search, Jobs & Recovery:** Built trigger-maintained PostgreSQL `tsvector` + GIN product search, lease-locked background job queues with dead-letter recovery, formula-safe CSV settlement & platform exports, EXIF/XMP-stripped raster upload sanitization, and an automated 42-table snapshot/restore parity drill (`2475` rows verified with zero mismatches).

## Documentation Index
- [CONTEXT.md](CONTEXT.md) — Current handover state, commands, tests, blockers & git status
- [AGENTS.md](AGENTS.md) — AI assistant continuity rules
- [docs/local-run-and-user-guide.md](docs/local-run-and-user-guide.md) — **VS Code setup + step-by-step usage manual for every role**
- [docs/demo-script.md](docs/demo-script.md) — 4-minute portfolio walkthrough script
- [docs/plan.md](docs/plan.md) & [docs/progress.md](docs/progress.md) — Phased plan and verified milestone log
- [docs/architecture.md](docs/architecture.md), [docs/domain-model.md](docs/domain-model.md), [docs/permissions.md](docs/permissions.md)
- [docs/threat-model.md](docs/threat-model.md), [docs/security.md](docs/security.md), [docs/payments.md](docs/payments.md)
- [docs/deployment.md](docs/deployment.md), [docs/cost-controls.md](docs/cost-controls.md), [docs/environment-variables.md](docs/environment-variables.md)
- [docs/testing.md](docs/testing.md), [docs/performance.md](docs/performance.md), [docs/backup-and-restore.md](docs/backup-and-restore.md)
- [docs/known-limitations.md](docs/known-limitations.md) & [docs/commercial-launch-checklist.md](docs/commercial-launch-checklist.md)
