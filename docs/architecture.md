# MarketNest — System Architecture (`docs/architecture.md`)

## 1. Architectural Style
MarketNest is structured as a **modular monolith API** (`apps/api`, Node.js + Express 5 + TypeScript + Prisma + PostgreSQL) paired with a **Next.js App Router frontend** (`apps/web`, React + TypeScript + Tailwind CSS + TanStack Query) and **shared contracts** (`packages/contracts`).

- **Single Authoritative Backend:** `apps/api` owns all domain invariants, RBAC/permission checks, transactional inventory locks, order state machines, payment verification, commission/settlement ledgers, and persistence.
- **No Microservices / No Paid Infrastructure:** Avoids Redis, external queues, Elasticsearch, or S3-compatible paid buckets. PostgreSQL handles relational state, full-text search (`tsvector` + GIN), durable rate-limit buckets, and outbox background jobs (`Job` table).

## 2. Workspace Layout
```text
marketnest/
  apps/
    web/
      src/
        app/              # App Router pages + /api/* BFF proxy routes
        components/       # Design system primitives & shared layout chrome
        features/         # Customer, Seller, Admin, and Auth feature views
        lib/              # Server fetchers, API client, CSRF helper, formatters
        styles/           # Tailwind & MarketNest design tokens
    api/
      src/
        config/           # Strict startup env validation (rejects live payment keys)
        middleware/       # Request ID, logging, CSRF, auth/session, RBAC, rate limits, error handler
        modules/          # 16 domain modules
        jobs/             # Lease-based PostgreSQL job processor
        lib/              # Prisma client, PaymentProvider adapters, StorageAdapter, MailSink
      prisma/             # schema.prisma & SQL migrations
  packages/
    contracts/            # Zod schemas, permission constants, money math, domain errors
  docs/                   # Architecture, security, payments, cost controls, testing, operations
  scripts/                # Local embedded PostgreSQL manager, backup/restore, bundle audit
```

## 3. Sixteen Express Domain Modules
| Module | Responsibility |
| --- | --- |
| `identity` | Registration, login, Better Auth session resolution, TOTP MFA enforcement, profile, addresses, account recovery |
| `shops` | Storefront profile, slug validation, branding, shop status lifecycle, public `/stores/[slug]` reads |
| `memberships` | Shop staff invitations, membership acceptance/revocation, final-owner protection, ownership transfer |
| `permissions` | System default roles, custom shop roles, capability checks, delegation guard, refund caps |
| `catalog` | Categories, products, variants, seed/dev media attachment, PostgreSQL full-text search |
| `inventory` | Transactional stock reservation, expiry validation, release, immutable `InventoryMovement` ledger |
| `carts` | Persistent customer cart items, quantity checks, wishlist |
| `checkout` | Price/discount/delivery authoritative totals, checkout idempotency, single & multi-shop order creation |
| `orders` | `ParentOrder`, `SellerOrder`, `OrderLine`, `Shipment` fulfilment transitions, reviews eligibility |
| `payments` | `PaymentProvider` interface (`simulator` & `razorpay_test`), webhooks, reconciliation, refunds |
| `subscriptions` | Seller plan catalog, simulated/sandbox subscription billing, grace/expiry entitlement enforcement |
| `returns` | Customer return/cancellation requests, seller review, stock restoration linkage, refund orchestration |
| `settlements` | Simulated platform `CommissionEntry` & seller `SettlementEntry` ledgers (no live payouts) |
| `notifications` | In-app notifications & email outbox jobs (`dev_sink` / `blocked` in hosted demo) |
| `moderation` | Platform admin shop review/suspension, product moderation, platform analytics, dispute queue |
| `audit` | Append-only `AuditEntry` records for sensitive permission, moderation, billing, and refund actions |

## 4. Next.js <-> Express Boundary & BFF Proxy
- Browser traffic talks to **same-origin `/api/*`** on Next.js (`apps/web`):
  - `/api/auth/*` forwards cleanly to `API_URL/api/auth/*`, preserving `Cookie`, `Set-Cookie`, `Origin`, and `User-Agent` headers.
  - `/api/v1/*` forwards authenticated & public API traffic to `API_URL/api/v1/*`, passing session cookies, `x-csrf-token`, `x-request-id`, and response `Cache-Control: private, no-store` headers.
  - Server Components (`apps/web`) fetch public catalogue data from `API_URL/api/v1/public/*` or forward incoming request cookies explicitly on private SSR routes with `cache: "no-store"`.
- **Exception:** Razorpay provider webhooks target `https://<api-host>/api/v1/webhooks/razorpay` directly so Express receives the exact raw HTTP body bytes required for HMAC-SHA256 signature verification without Next.js proxy transformation.

## 5. PostgreSQL Search & Background Jobs
- **Search:** `Product` maintains a `search_vector` (`tsvector`) column indexed with GIN over product title, description, category name, and shop name, paired with trigram/prefix matching and indexed pagination.
- **Jobs:** `Job` records (`type`, `payload`, `idempotencyKey`, `status`, `attempts`, `maxAttempts`, `runAfter`, `lockedUntil`) are processed by a bounded in-process runner triggered opportunistically on Express startup and relevant lifecycle transitions using PostgreSQL `FOR UPDATE SKIP LOCKED` leases.
- **Free Hosting Caveat:** Because Render Free spins down after 15 minutes of inactivity, scheduled cron-like notifications or exact-time job execution are **not guaranteed** in the deployed portfolio demo. All critical time correctness (such as reservation expiry) is evaluated synchronously against database server time during checkout/payment rather than relying on background timers.
