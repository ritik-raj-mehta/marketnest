# MarketNest — Threat Model (`docs/threat-model.md`)

## 1. Assets to Protect
- **Authentication & Session State:** Better Auth DB session tokens, TOTP secrets, backup codes, CSRF secrets.
- **Authorization Integrity:** Shop membership boundaries, custom role permission bounds, platform admin tier isolation.
- **Commerce & Inventory Integrity:** Stock counts (`stockOnHand`, `stockReserved`), server-calculated order totals, refundable balances, commission/settlement ledgers.
- **Payment & Webhook Integrity:** Razorpay test keys/webhook secret, payment-to-order bindings, idempotency invariants.
- **PII & Private Shop Data:** User emails, saved addresses, staff lists, internal audit records.

## 2. Trust Boundaries
1. **Browser <-> Next.js (`apps/web`):** Untrusted client inputs, cookies, CSRF header, origin header.
2. **Next.js BFF Proxy <-> Express (`apps/api`):** Forwarded cookies & request IDs; Next.js must not be treated as a security bypass.
3. **Razorpay Webhook -> Express (`apps/api`):** Public internet POST endpoint verified exclusively by raw-body HMAC-SHA256 signature (`x-razorpay-signature`) and `ProviderEvent` deduplication.
4. **Express <-> PostgreSQL:** Parameterized Prisma queries and row-level transactional locks (`FOR UPDATE`).

## 3. Threat Matrix & Mitigations

| Threat | Vector | Mitigation |
| --- | --- | --- |
| **Privilege Escalation (Mass Assignment / Role Forgery)** | Attacker sends `platformRole: "SUPER_ADMIN"` or grants `billing.manage` via staff API | Explicit Zod input whitelisting strips unknown fields; server enforces `actorPermissions ⊇ targetPermissions`; `platformRole` cannot be set by public/self-service endpoints |
| **Cross-Tenant IDOR** | Seller A sends Seller B's `productId` or `sellerOrderId` in URL/body | Express verifies `(userId, shopId)` membership and enforces `WHERE id = :id AND shopId = :shopId` on all reads, lists, updates, and transactions |
| **Session Hijacking / XSS Token Theft** | JavaScript tries reading session cookie or stealing localStorage token | Sessions are opaque DB tokens in `HttpOnly`, `SameSite=Lax`, `Secure` (prod) cookies; never stored in `localStorage`/`sessionStorage`; strict CSP |
| **CSRF on Cookie-Auth Writes** | Malicious third-party site submits form/fetch to `/api/v1/*` | Double-defense: exact `Origin`/`Referer` allowlist check + HMAC session-bound `x-csrf-token` header required on all cookie-authenticated mutating routes |
| **Webhook Spoofing & Replay** | Attacker posts fake `payment.captured` JSON or replays captured webhook | Raw body captured before JSON parsing; constant-time HMAC signature check via official SDK/crypto; `ProviderEvent(provider, eventId)` unique constraint enforces idempotent single execution |
| **Race Condition / Overselling** | Concurrent checkouts attempt to buy last unit of a SKU | `SELECT ... FOR UPDATE` locks `Variant` rows in deterministic ID order inside Prisma transaction; checks `stockOnHand - stockReserved >= qty`; rejects if insufficient |
| **Concurrent Over-Refund** | Two staff members click Approve Refund simultaneously | Transaction locks `SellerOrder` & `ParentOrder`, computes `refundable = paidMinor - sum(nonFailedRefunds)`, rejects if `amountMinor > refundable` |
| **Duplicate Purchase on Double-Click** | User double-clicks Pay button or retries network request | Client generates/reuses `idempotencyKey` per checkout submission; `CheckoutAttempt.idempotencyKey` unique index returns the existing attempt/order safely |
| **Late Payment After Reservation Expiry** | User finishes payment after 15m reservation expired | Server evaluates `now <= expiresAt` using DB/server time; late payments check unreserved stock and otherwise route to `PAYMENT_EXCEPTION_REFUND_PENDING` + auto-refund |
| **Brute-Force Login / MFA / Recovery** | Automated password or TOTP guessing | Durable PostgreSQL rate-limit counters per IP + normalized email/user account on auth, MFA, recovery, checkout, and search endpoints |
| **Malicious Uploads / Stored XSS** | Upload `.svg`/`.html` disguised as `.png`, or `<script>` in product bio | Hosted demo defaults to `STORAGE_MODE=seed_only`; `local_dev` validates magic bytes, enforces byte/pixel limits, rejects SVG/HTML, re-encodes raster images, strips EXIF, generates UUID keys; React safe rendering + CSP |
| **CSV Formula Injection** | Seller puts `=CMD(...)` in product title or customer name exported to CSV | CSV serializer prefixes values beginning with `=`, `+`, `-`, `@`, `\t`, `\r` with `'` and quotes fields safely |
| **Public Cache Leakage of Private Data** | CDN caches `/api/v1/orders` or SSR seller dashboard | Express sets `Cache-Control: private, no-store` on all non-public endpoints; Next.js private routes opt out of caching (`noStore()`) |
