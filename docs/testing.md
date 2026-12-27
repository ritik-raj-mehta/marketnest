# MarketNest Testing & Verification Strategy (`docs/testing.md`)

**Last Verified:** 2026-12-27

MarketNest separates automated deterministic CI/local verification (running strictly against isolated local PostgreSQL `marketnest_test` and `PAYMENTS_MODE=simulator`) from manual Razorpay Test Mode verification so external provider calls never run inside CI loops or touch hosted resources.

## 1. Automated Test Layers & Exact Commands

| Suite | Command | Environment | What It Verifies | Latest Verified Result |
| --- | --- | --- | --- | --- |
| Workspace TypeScript | `npm run typecheck` | Local Node | Builds `@marketnest/contracts` & checks strict types across contracts, API, and Next.js | Passed (0 errors) |
| Production Build | `npm run build` | Local Node | Prisma client generation + Express JS build + Next.js App Router build (18 routes) | Passed (0 errors) |
| Unit & Component | `npm run test:unit` | Vitest / jsdom | Minor-unit money math, coupon rules, order state transitions, RBAC anti-escalation, CSV escaping, OpenAPI spec integrity, proxy headers, mobile header toggle | `15/15` contracts + `3/3` web passed |
| API & PostgreSQL Integration | `npm run test:api` | Local `embedded-postgres` (`marketnest_test`) | Identity/MFA, RBAC/ownership transfer, onboarding/plan expiry, catalog FTS + inventory ledger, concurrent final-unit checkout & late post-expiry safe refund, raw-body webhooks & concurrent over-refund lock, multi-shop split invariants, returns & restock, platform moderation/disputes/jobs, **and security regression suite** | `12` test files, `21/21` passed |
| Full-Stack Browser E2E | `npm run test:e2e:fullstack` | Local PG + Express + Next.js + Playwright (`desktop-chrome` + `mobile-390`) | SSR pages, BFF `/api` proxy & host-only cookies, CSRF/Origin checks, signup/address persistence, 360px/390px/768px/1024px/1440px overflow = false, keyboard skip link, mobile nav drawer, plus full end-to-end onboarding/approval/MFA/billing/branding/catalog-bulk/staff-role-refund-caps/ownership-transfer-UI/storefront-JSON-LD/checkout-fail-&-success/fulfilment/returns/reviews/disputes/admin-diagnostics-CSV/notifications/degraded `503` workflows | `19` passed, `0` skipped |
| Bundle Secret Audit | `npm run audit:bundles` | `.next/static` build | JS/CSS chunk sizes and zero secret/env string exposure in client bundles | Passed (`30` JS chunks / `892.5 KiB`, `0` leaked patterns) |
| PostgreSQL Query & Load Check | `npm run perf:check` | Local PG + Express loopback | `EXPLAIN ANALYZE` plans & `n=40, c=5` latency quantiles on public/health routes | Passed (`0` failures; `p50` `9.27–64.91 ms`) |
| Backup & Restore Drill | `npm run backup:drill` | Local PG + isolated `marketnest_restore_verify` | Full logical export + fresh migration + transactional restore + table-by-table row parity | Passed (`42/42` tables, `2475` rows matched) |

## 2. Manual Razorpay Test Mode Verification (Non-Automated)
Keep Razorpay Test API calls manual outside automated CI runs using non-commercial **Test Mode** credentials (`rzp_test_*`) only:
1. Set `PAYMENTS_MODE=razorpay_test`, `RAZORPAY_KEY_ID=rzp_test_...`, `RAZORPAY_KEY_SECRET=...`, `RAZORPAY_WEBHOOK_SECRET=...`, and `NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_test_...` in local `.env`.
2. Restart Express and confirm startup rejects any `rzp_live_*` key cleanly.
3. On `/checkout`, confirm the banner displays **"Demo — no real payments"**, create an order, and launch Razorpay Test Checkout with official Razorpay test UPI (`success@razorpay` / test card details documented by Razorpay).
4. Verify `POST /api/v1/payments/verify` verifies the HMAC signature via official SDK/HMAC checks and `POST /api/v1/webhooks/razorpay` deduplicates delivered webhook events in `provider_events`.
5. Test timeout reconciliation via `POST /api/v1/payments/:attemptId/reconcile` and sandbox refund execution in Seller Orders.
