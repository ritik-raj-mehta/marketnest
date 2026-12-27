# MarketNest — VS Code Local Run Guide & Complete All-Role Website Manual

> **Scope Notice:** MarketNest runs locally as a personal, non-commercial portfolio demonstration (**Demo — no real payments**). All PostgreSQL data stays local in `.local-pg/` (`marketnest_dev` and `marketnest_test`) with **zero Docker** and **zero external spend**.

---

## Part 1: Running MarketNest Locally in VS Code

### 1.1 Prerequisites
- **Node.js `>= 22.0.0`** (verified with `v22.18.0`) and **npm**
- **Git** and **VS Code**
- **PostgreSQL installation NOT required:** `@embedded-postgres/windows-x64` downloads and manages PostgreSQL `17.12` locally under `.local-pg/`.

### 1.2 First-Time Setup in VS Code
1. Open the folder `E:\projects dev\marketnest` in VS Code (**File → Open Folder...**).
2. Open the VS Code Integrated Terminal (**Ctrl+`**).
3. Copy the example environment configuration to `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
   *(Optional)* Generate fresh random 32+ character local secrets in `.env` for `BETTER_AUTH_SECRET` and `CSRF_SECRET`:
   ```powershell
   node -e "console.log('BETTER_AUTH_SECRET=' + require('crypto').randomBytes(32).toString('hex')); console.log('CSRF_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
   ```
   > **Keep `.env` strictly local.** It is gitignored and must never contain `rzp_live_*` keys.

4. Install workspace dependencies (only needed once or after `package.json` updates):
   ```powershell
   npm install
   ```

### 1.3 Start the Application (3 VS Code Terminals)
Use VS Code's **Split Terminal** or **New Terminal (+)** icon so all 3 processes stay visible:

- **Terminal 1 — Local PostgreSQL (`127.0.0.1:5433`):**
  ```powershell
  npm run db:dev
  ```
  Wait until you see: `Local PostgreSQL (dev) ready at postgresql://postgres:postgres@127.0.0.1:5433/marketnest_dev?schema=public`. Keep this terminal running.

- **One-Time (or Idempotent Re-run) — Migrate & Seed Demo Storefronts/Accounts:**
  In Terminal 2, run:
  ```powershell
  npm run seed:demo
  ```
  This applies Prisma migrations to `marketnest_dev` and seeds 2 artisan storefronts, 5 craft products (with 7 variants), 1 pending seller application, 1 delivered demo order, 1 sample dispute, and 8 role-specific demo accounts. *(Safe to run whether `db:dev` is already running or stopped.)*

- **Terminal 2 — Express Backend API (`http://localhost:4000`):**
  ```powershell
  npm run dev:api
  ```
  Wait until you see: `MarketNest API listening` on port `4000`.

- **Terminal 3 — Next.js Frontend (`http://localhost:3000`):**
  ```powershell
  npm run dev:web
  ```
  Open **[http://localhost:3000](http://localhost:3000)** in your browser.

> **Stopping Cleanly:** Press `Ctrl+C` in Terminals 3, 2, and 1 (stopping `db:dev` last flushes PostgreSQL WAL cleanly).

### 1.4 Optional Developer Utilities in VS Code
- **Browse DB tables visually:** `npx --workspace=@marketnest/api prisma studio` (while `db:dev` is running).
- **Inspect redacted local email sink:** Look under `.local-mail/` or query `email_outbox` when triggering password reset flows.
- **Enable local image uploads (`local_dev`) instead of `seed_only`:** Set `STORAGE_MODE=local_dev` in `.env` and restart Terminal 2 (`dev:api`). Uploads validate PNG/JPEG/WebP magic bytes and strip non-essential PNG metadata chunks into `.local-uploads/`.
- **Test real Razorpay Sandbox Mode (Manual):** Change `.env` to `PAYMENTS_MODE=razorpay_test`, set your non-commercial test keys (`RAZORPAY_KEY_ID=rzp_test_...`, `RAZORPAY_KEY_SECRET=...`, `RAZORPAY_WEBHOOK_SECRET=...`, `NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_test_...`), and restart `dev:api` & `dev:web`. Express refuses to boot if an `rzp_live_*` key is supplied.
- **Run full checks & drills:**
  - `npm run typecheck` — Workspace TypeScript check
  - `npm run build` — Production build across contracts, API, and Next.js
  - `npm run test:unit` — Unit & React component tests
  - `npm run test:api` — PostgreSQL integration + security regression suite (uses isolated `marketnest_test` on port `55433`, never `marketnest_dev`)
  - `npm run test:e2e:fullstack` — Full-stack Playwright desktop & mobile verification
  - `npm run audit:bundles` — Client bundle size & leaked-secret scan
  - `npm run perf:check` — PostgreSQL `EXPLAIN ANALYZE` + endpoint latency report
  - `npm run backup:drill` — Snapshot export + isolated verification DB restore parity test

---

## Part 2: Seeded Local Demo Accounts

All seeded accounts share the local synthetic password **`MarketNestDemo!2026`** (non-commercial demo only):

| Role / Experience | Email | Password | Pre-Seeded Context |
| --- | --- | --- | --- |
| **Customer (Buyer)** | `buyer@marketnest.demo` | `MarketNestDemo!2026` | Saved Jaipur address, delivered order `MN-DEMO-1001`, unread notification, open dispute |
| **Shop Owner #1** | `seller.brass@marketnest.demo` | `MarketNestDemo!2026` | Owns `jaipur-brass-atelier` (*Jaipur Brass & Teak Atelier*, `artisan-growth` plan, 3 products) |
| **Shop Staff** | `staff.brass@marketnest.demo` | `MarketNestDemo!2026` | Assigned `CATALOG_EDITOR` on *Jaipur Brass & Teak Atelier* |
| **Shop Owner #2** | `seller.loom@marketnest.demo` | `MarketNestDemo!2026` | Owns `kochi-handloom-house` (*Kochi Loom & Paper Studio*, `starter-free` plan, 2 products) |
| **Seller Applicant** | `applicant@marketnest.demo` | `MarketNestDemo!2026` | Submitted pending shop application (*Terracotta Craft Guild*) |
| **Platform Moderator** | `mod@marketnest.demo` | `MarketNestDemo!2026` | Can review applications, suspend/activate shops, moderate listings, read admin audit |
| **Platform Support** | `support@marketnest.demo` | `MarketNestDemo!2026` | Can investigate/resolve disputes, inspect payment/job diagnostics, requeue dead-letter jobs |
| **Platform Super Admin** | `admin@marketnest.demo` | `MarketNestDemo!2026` | Full platform governance including plans management & GMV/commission metrics |

> **Important Security Note — Privileged TOTP MFA:** Shop owners (for settings, staff/role management, billing, and ownership transfer) and all Platform staff (`MODERATOR`, `SUPPORT`, `SUPER_ADMIN`) **must enable 2FA (TOTP)** on `/account` before the Express backend grants privileged routes (`403 MFA_REQUIRED`). See **Section 3.0** below for generating your TOTP 6-digit code locally in 10 seconds!

---

## Part 3: Step-by-Step Website Guide by Role & Process

### 3.0 Account Sign-In, Recovery, Addresses, Sessions & Enabling TOTP MFA
1. **Register, Sign In or Reset Password:** Visit `/auth/register`, `/auth/login`, or click **Forgot password?** (`/auth/forgot-password` → `/auth/reset-password?token=...`), enter credentials (`MarketNestDemo!2026`), and submit. *(Remember: in hosted free-tier mode without verified domain email (`EMAIL_MODE=blocked`), outbound reset email delivery is disabled; locally in `dev_sink`, inspect `.local-mail/` for redacted test tokens.)*
2. **Manage Delivery Addresses, Saved Wishlist & Support Disputes:** On `/account`, save/delete delivery addresses, inspect your **Saved Wishlist** (jump to saved products or remove items), and monitor **Support Disputes** opened on your orders.
3. **Inspect / Revoke Active Sessions:** Scroll to **Active Sessions** on `/account` to inspect IP/User-Agent timestamps and click **Revoke** on any stale session (takes effect immediately via database session lookup).
4. **Enable TOTP MFA (Required for Shop Owner & Platform Admin Actions):**
   - Go to `/account` → **Two-Factor Authentication (TOTP)**.
   - Enter your password and click **Enable Two-Factor Authentication**.
   - A `totpURI` (`otpauth://totp/...secret=BASE32SECRET...`) and backup codes appear on screen.
   - Scan the URI with Google Authenticator / 1Password / Bitwarden, **or** compute the current 6-digit code right in your VS Code terminal using Node.js:
     ```powershell
     node -e "const crypto=require('crypto'),s='PASTE_SECRET_HERE',a='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let b=0,v=0,o=[];for(const c of s.replace(/=+/g,'').toUpperCase()){const i=a.indexOf(c);if(i<0)continue;v=(v<<5)|i;b+=5;if(b>=8){o.push((v>>>(b-8))&255);b-=8;}}const buf=Buffer.alloc(8);buf.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const h=crypto.createHmac('sha1',Buffer.from(o)).update(buf).digest(),off=h[h.length-1]&15;console.log(String((((h[off]&127)<<24)|((h[off+1]&255)<<16)|((h[off+2]&255)<<8)|(h[off+3]&255))%1e6).padStart(6,'0'));"
     ```
   - Enter the 6-digit code in the verification input on `/account` and submit. Your account badge now displays TOTP enabled!
   - *(On subsequent logins to that account, `/auth/login` automatically prompts for the 6-digit TOTP code before completing login.)*

---

### 3.1 Customer Role (`buyer@marketnest.demo`)
1. **Discover & Search Marketplace (`/marketplace`):**
   - Browse the public SSR catalogue with **Search** (`tsvector` full-text search, e.g., search `brass` or `cotton`), **Category filter pills**, and **Sort** (`Newest`, `Relevance`, `Price: Low to High`, `Price: High to Low`).
2. **Explore Individual Storefronts (`/stores/[slug]`):**
   - Click any storefront link (e.g., `/stores/jaipur-brass-atelier` or `/stores/kochi-handloom-house`) to view storefront details and shop-scoped products. Suspended stores return `404` automatically.
3. **Product Variants, Stock & Wishlist (`/products/[id]`):**
   - Open a product page, select between variants (e.g., `Compact (14 cm)` vs `Ceremonial (22 cm)`), inspect available stock (`stockOnHand - stockReserved`), read verified buyer reviews, click **Save to Wishlist** or **Add to Cart**.
4. **Shopping Cart & Multi-Shop Checkout (`/cart` → `/checkout`):**
   - Open `/cart` from the header, adjust quantities, or **Proceed to Checkout**.
   - **Tip to test Multi-Shop Split Orders:** Add one item from *Jaipur Brass & Teak Atelier* **and** one item from *Kochi Loom & Paper Studio* to your cart!
   - On `/checkout`, notice the clear **`Demo — no real payments`** notice, select your saved delivery address, optionally enter a demo promo coupon:
     - `CRAFT10` — 10% discount capped at ₹500
     - `WELCOME100` — ₹100 flat off orders ≥ ₹999
     *(Orders ≥ ₹999 automatically receive ₹0 shipping; orders under ₹999 carry ₹79 shipping).*
   - Click **Create Reservation & Proceed**: Express reserves inventory inside a row-locked (`FOR UPDATE`) database transaction with a deterministic server-side expiry window and generates an idempotent `CheckoutAttempt`.
5. **Sandbox Payment Outcomes (Inside `/checkout`):**
   - **Simulated Card/UPI Success:** Captures simulated payment, creates `ParentOrder` + per-seller `SellerOrder` allocations (verifying exact integer-paise sums), decrements stock via `InventoryMovement`, writes simulated commission/settlement entries, and clears your cart.
   - **Simulated Failure (Releases Reservation):** Displays a clear decline banner on `/checkout`, frees reserved stock immediately so items stay purchasable, refreshes your `idempotencyKey`, and links to **View Failed Order**.
   - **Simulate Late Payment (After Expiry):** Demonstrates explicit post-expiry handling—if stock was claimed after reservation expiry, payment safely creates an exception & pending refund record instead of silently overselling.
   - **Cash on Delivery (Simulated COD):** Creates a `COD_PENDING` order that sellers can still pack/deliver cleanly.
   - **Razorpay Test Mode (`PAYMENTS_MODE=razorpay_test`):** Launches the official Razorpay Test Checkout modal and verifies signatures + remote capture status via `/api/v1/payments/checkout/:attemptId/razorpay-verify` and `/reconcile`.
6. **Track Orders, Cancel, Request Return, Write Review & Open Dispute (`/orders` & `/orders/[id]`):**
   - Visit `/orders`, click `MN-DEMO-1001` (or your new order).
   - **Cancel:** While a `SellerOrder` is `PENDING_FULFILMENT` or `PACKED`, click **Cancel Seller Order** to trigger partial/seller-scoped refund + inventory release.
   - **Request Return:** On a `DELIVERED` order (like `MN-DEMO-1001`), click **Request Return** on any line item.
   - **Verified Purchase Review:** On a `DELIVERED` order item, click **Leave Review**, choose a 1–5 star rating, enter headline & feedback, and publish (unverified accounts or undelivered orders are rejected by Express).
   - **Open Support Dispute:** Inspect existing order disputes or fill out **Need help? Open Support Dispute** (`Submit Support Dispute`).
7. **Notifications Inbox (`/notifications`):**
   - Click **Inbox** (bell icon) in the top header to read order, moderation, and support notifications and mark individual items or all items as read.

---

### 3.2 Shop Owner Role (`seller.brass@marketnest.demo` / New Applicant)
1. **Onboarding, Subscriptions & Storefront Branding (`/seller`):**
   - *(New Sellers)* Visit `/seller` and submit a **Seller Application** (shop name, slug, summary). Log in as Moderator/Super Admin on `/admin` to approve it!
   - First **enable TOTP MFA on `/account`** (see Section 3.0). Notice navigation buttons across `/seller` are permission-aware to match your role.
   - Select your storefront (`Jaipur Brass & Teak Atelier`), inspect current plan limits, and click **Simulate Test Payment** or **Simulate Failed Payment**.
   - Scroll to **Storefront Branding & Settings** to customize display name, support email, bio/tagline, and banner image (`/stores/[slug]`).
2. **Catalogue, Bulk Actions & Inventory Ledger (`/seller/catalog`):**
   - Click **Catalogue & Stock** from `/seller`.
   - Create a new product with title, slug, category, seed image selection (from committed `/seed-media/*.png`), initial SKU, INR price, and initial stock.
   - Select checkboxes across products to run **Bulk Publish** or **Bulk Archive** (with explicit confirmation), adjust variant stock (`+1` / `-1`), and inspect the **Immutable Inventory Ledger**.
3. **Shop Staff, Custom Roles, Role Updates & Ownership Transfer (`/seller/team`):**
   - Click **Staff & Roles**.
   - **Custom Role Creation:** Create a custom role choosing from the 16 explicit shop capabilities (`orders.read`, `orders.fulfil`, `refunds.request`, etc.) and optional refund cap. Express blocks granting any capability you do not possess!
   - **Invite, Reassign & Revoke Staff:** Invite a registered user email into your shop, have them accept on `/account`, change any non-owner staff member's role via the inline role selector, or click **Revoke** (takes effect immediately on the next request!).
   - **Storefront Ownership Transfer & Audit:** View the **Recent Shop Audit Events** or transfer shop ownership cleanly (blocked if attempting to remove the final owner).
4. **Fulfilment, Simulated Shipments, Returns, Sandbox Refunds & Settlements CSV (`/seller/orders`):**
   - Click **Orders & Returns**.
   - Advance newly paid orders step-by-step: **Mark Packed → Ship (with simulated tracking) → Mark Delivered**. Invalid state jumps return `409`.
   - Click **Issue Sandbox Refund** (when holding `refunds.approve`) or review customer **Return Requests** (`Approve & Refund` restocks inventory into `InventoryMovement` and records a refund entry; `Reject` leaves stock unchanged).
   - Review **Simulated Settlements & Commission** totals (`accruedMinor`, `settledSimulatedMinor`, `commissionNetMinor`) and click **Export CSV** (`/api/v1/shops/:shopId/reports/settlements.csv`) — spreadsheets are protected from formula injection (`'=` prefixing).

---

### 3.3 Shop Staff Role (`staff.brass@marketnest.demo`)
1. Sign in as `staff.brass@marketnest.demo` (`MarketNestDemo!2026`).
2. Visit `/seller/catalog` → select **Jaipur Brass & Teak Atelier** → you **can** create/edit products because your assigned role (`CATALOG_EDITOR`) holds `products.read`, `products.create`, `products.update`, `products.archive`, and `inventory.read`.
3. Try opening `/seller/team` or adjusting subscriptions/refunds: Express enforces server-side RBAC (`403 FORBIDDEN`) regardless of client navigation, and completely hides other shops (`kochi-handloom-house`).

---

### 3.4 Platform Moderator Role (`mod@marketnest.demo`)
1. Sign in as `mod@marketnest.demo`, enable **TOTP MFA** on `/account` (Section 3.0), then click **Platform Admin** (`/admin`).
2. **Seller Applications Queue:** Approve or Reject *Terracotta Craft Guild* (`terracotta-craft-guild`). Approving provisions a storefront, default shop roles, owner membership, and starter subscription inside one transaction.
3. **Storefront Moderation:** Click **Suspend Shop** on any active shop → storefront immediately returns `404` publicly and hides all products from `/marketplace`, while sending a `SHOP_MODERATION_STATUS` notification to the shop owner. Click **Reactivate Shop** to restore it.
4. **Listing Moderation:** Click **Flag** or **Remove** on a product (`REMOVED` archives and hides it from `/marketplace`).
5. **Least-Privilege Verification:** Notice Platform GMV Reports, Seller Plans CRUD, Support Disputes, and Job Diagnostics are intentionally hidden/blocked (`403`) for `MODERATOR`.

---

### 3.5 Platform Support Specialist Role (`support@marketnest.demo`)
1. Sign in as `support@marketnest.demo`, enable **TOTP MFA** on `/account`, and visit **Platform Admin** (`/admin`).
2. **Support & Disputes Desk:** Locate the seeded dispute *"Sample Demo Dispute: Corner dent on gift box"*, click **Investigate** or **Resolve**. Resolving updates the case, records an audit entry, and creates an in-app notification for `buyer@marketnest.demo` (verify by logging in as `buyer@marketnest.demo` and opening `/notifications`).
3. **Payment, Webhook & Dead-Letter Job Diagnostics:** Inspect redacted recent `PaymentAttempt` records (clicking **Reconcile** on `PENDING_PROVIDER` attempts), recent **Webhook & Provider Events**, and PostgreSQL `jobs` (clicking **Requeue** for `DEAD_LETTER` or `FAILED_RETRY` jobs).
4. **Least-Privilege Verification:** Storefront suspension, listing moderation, and plan pricing modifications remain restricted (`403`) for `SUPPORT`.

---

### 3.6 Platform Super Administrator Role (`admin@marketnest.demo`)
1. Sign in as `admin@marketnest.demo`, enable **TOTP MFA** on `/account`, and open **Platform Admin** (`/admin`).
2. You see every tiered governance section in one console:
   - **Platform Reports (`SUPER_ADMIN` only):** Demo GMV, Paid Orders count, Active Shops, Live Listings, Open Disputes, Simulated Commission telemetry, and formula-safe **Export CSV** (`/api/v1/admin/reports.csv`).
   - **Seller Subscription Plans (`SUPER_ADMIN` only):** View configured plans and create or update plan tiers (`code`, INR monthly price, commission bps, product/seat limits) via the inline **Save Plan** form.
   - All **Moderation**, **Support Disputes**, **Diagnostics**, and filterable **Platform Audit Trail** (`Filter audit action`) tables.

### 3.7 Machine-Readable API Contract
- Visit `/api/v1/public/openapi.json` (served by Express and proxied cleanly at `http://localhost:3005/api/v1/public/openapi.json`) for the OpenAPI 3.1 contract specification.
