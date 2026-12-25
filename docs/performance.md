# MarketNest Performance, Bundle & Index Verification (`docs/performance.md`)

**Last Measured:** 2026-12-25 (local Node.js v22.18.0 + Next.js 16.5.3 Turbopack + Express 5 + PostgreSQL 17.12 via `embedded-postgres`)

## 1. Responsive, Accessibility & Motion Summary
- **Verified Viewports:** Playwright E2E ([apps/web/e2e/responsive-a11y.spec.ts](../apps/web/e2e/responsive-a11y.spec.ts)) checked `360px`, `390px`, `768px`, `1024px`, and `1440px` across `/`, `/marketplace`, `/auth/login`, `/cart`, `/notifications`, and `/admin` with zero horizontal overflow (`scrollWidth <= innerWidth`).
- **Accessibility Controls Verified:**
  - Semantic landmarks (`<header>`, `<nav>`, `<main id="main-content">`, `<footer>`).
  - Keyboard `Skip to main content` link tested via Playwright `Tab` focus.
  - Accessible mobile navigation drawer (`aria-expanded`, `aria-controls="mobile-nav-panel"`).
  - High-contrast color palette and focus-visible rings (`globals.css`), plus `@media (prefers-reduced-motion: reduce)` honoring OS motion settings without blocking forms or checkout.

## 2. Client Bundle Audit (`npm run audit:bundles`)
Executed [scripts/audit-bundles.mjs](../scripts/audit-bundles.mjs) against `apps/web/.next/static`:
- **Total JS Chunks:** 28 files (`863.1 KiB` uncompressed raw size across shared runtime + route chunks)
- **Total CSS Chunks:** 1 file (`20.7 KiB` uncompressed raw CSS)
- **Top 5 Largest JS Chunks (raw):**
  1. `chunks/1w998bag4a2ul.js` — `224.2 KiB`
  2. `chunks/1ptgyqi-mvd4a.js` — `166.9 KiB`
  3. `chunks/0cz1d0mv5g_q7.js` — `110.0 KiB`
  4. `chunks/29zzzwjp1yhhz.js` — `104.3 KiB`
  5. `chunks/1ao5ep5in93xu.js` — `39.4 KiB`
- **Secret / Private Env Exposure Scan:** `0` forbidden patterns (`BETTER_AUTH_SECRET`, `CSRF_SECRET`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `DATABASE_URL`, `DIRECT_DATABASE_URL`, `rzp_live_`, `postgresql://`) found in client assets.

## 3. PostgreSQL Query Plans (`EXPLAIN ANALYZE`)
Executed [scripts/perf-check.mjs](../scripts/perf-check.mjs) against local `marketnest_test`:
- **Full-Text Search + Active Shop Join (`products` + `shops`):**
  - Planner used `shops_status_idx` Index Scan + `products_shopId_slug_key` Index Scan with filter on `"searchVector" @@ tsquery`, `status = 'PUBLISHED'`, and `"moderationStatus" = 'APPROVED'` on small local fixture counts.
  - Measured execution time: `5.665 ms` (initial cold planning time: `74.531 ms`).
  - Migration [20261225073040_init](../apps/api/prisma/migrations/20261225073040_init/migration.sql) creates a PostgreSQL trigger-maintained `tsvector` column and `GIN` index (`products_searchVector_idx`) for scale without adding external paid search services.
- **Active Variant Stock Lookup:**
  - Measured execution time: `0.331 ms` (`7.947 ms` planning time).
- **Transaction & Pool Discipline:**
  - Connection pool is bounded (`PRISMA_POOL_MAX`, default `5`) to protect Neon Free / Render Free connection limits.
  - Remote payment API calls (`RazorpayTestPaymentProvider`) occur **outside** open PostgreSQL transactions so locks (`FOR UPDATE`) are never held across network waits.

## 4. Local Endpoint Latency Benchmark (`npm run perf:check`)
Measured sequentially/concurrently (`n=40` requests, `concurrency=5` per route, zero errors) against Express 5 + local PostgreSQL 17.12:

| Endpoint | Min | p50 | p95 | Max | Failures |
| --- | ---: | ---: | ---: | ---: | ---: |
| `GET /healthz` | 6.16 ms | 10.48 ms | 73.96 ms | 76.91 ms | 0 |
| `GET /readyz` | 3.47 ms | 9.48 ms | 101.53 ms | 120.10 ms | 0 |
| `GET /api/v1/public/meta` | 9.40 ms | 12.93 ms | 24.24 ms | 25.14 ms | 0 |
| `GET /api/v1/public/categories` | 55.62 ms | 74.52 ms | 81.74 ms | 86.51 ms | 0 |
| `GET /api/v1/public/products?q=Brass&limit=18` | 19.70 ms | 33.78 ms | 79.18 ms | 80.84 ms | 0 |

## 5. Free-Tier Runtime Considerations
- These measurements were captured locally on loopback (`127.0.0.1`).
- On hosted **Render Free**, a web service spun down after 15 minutes of inactivity can experience a 15–60s cold-start delay on the first request; MarketNest surfaces a user-friendly `503 SERVICE_UNAVAILABLE` wake-up state in the BFF proxy rather than crashing.
- **No artificial keep-alive pinging** is used or permitted under zero-spend constraints.
