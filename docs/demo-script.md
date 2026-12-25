# MarketNest Portfolio Demo Walkthrough Script (`docs/demo-script.md`)

**Estimated Runtime:** 4–5 minutes (using `npm run seed:demo` locally on `http://localhost:3000`).

## Demo Narrative Overview
MarketNest demonstrates multi-tenant B2B2C marketplace correctness: row-locked reservations, shop-scoped RBAC with anti-escalation, server-side minor-unit multi-shop order splits, sandbox-only payments, and tiered platform governance—built on a strict zero-spend stack.

### 1. Public Storefront & Search (30 seconds)
1. Open `http://localhost:3000` (`01-home-desktop.png`) — point out the persistent **`Demo — no real payments`** / **`Portfolio Demo`** safety indicators and architectural summary.
2. Open `/marketplace` — demonstrate live category filtering (`Brass & Metalwork`, `Handloom Textiles`) and PostgreSQL `tsvector` full-text search (`brass`).
3. Click through to `/stores/jaipur-brass-atelier` to highlight independent storefront isolation and committed raster seed media.

### 2. Customer Shopping, Reservations & Sandbox Checkout (60 seconds)
1. Sign in at `/auth/login` with `buyer@marketnest.demo` / `MarketNestDemo!2026`.
2. Add one item from *Jaipur Brass & Teak Atelier* and one item from *Kochi Loom & Paper Studio* to `/cart`.
3. Proceed to `/checkout`, apply coupon `CRAFT10` or `WELCOME100`, verify deterministic integer-paise discount/shipping totals, and click **Simulator: Succeed** (or showcase **Simulate Late Payment (After Expiry)** routing stock-unavailable late payments safely to pending refunds).
4. Inspect `/orders/[id]`: point out the single `ParentOrder` cleanly split into two isolated `SellerOrder` records whose totals sum identically (`ParentOrder.totalMinor === Σ SellerOrder.totalMinor`).

### 3. Shop Owner MFA, RBAC & Fulfilment (90 seconds)
1. Sign in as `seller.brass@marketnest.demo`, visit `/account`, and demonstrate **TOTP MFA enrollment** (showing how owner-level changes require MFA).
2. Open `/seller/team`: show the 16 explicit shop capabilities (`products.*`, `orders.*`, `refunds.*`, `staff.*`, `billing.manage`, `shop.settings.manage`), delegation anti-escalation rules, and shop audit log.
3. Open `/seller/orders`: advance the newly placed `SellerOrder` through `PACKED -> SHIPPED -> DELIVERED` with simulated tracking, show commission/settlement entries, and highlight formula-injection-safe CSV export (`'=` prefixing).

### 4. Tiered Platform Governance & Job Recovery (45 seconds)
1. Sign in as `mod@marketnest.demo` (with MFA) on `/admin`: show that `MODERATOR` can approve *Terracotta Craft Guild* or suspend a shop (immediately hiding `/stores/[slug]` from public search), while GMV reports & support disputes remain `403`.
2. Optionally switch to `admin@marketnest.demo` to show full `SUPER_ADMIN` GMV telemetry, plan tiers, support dispute resolution triggering `/notifications`, and PostgreSQL job diagnostics.
