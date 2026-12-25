# MarketNest — Security Controls (`docs/security.md`)

## 1. Authentication & Sessions
- **Library:** Better Auth (`better-auth` + `@better-auth/prisma-adapter`), backed by PostgreSQL `User`, `Session`, `Account`, `Verification`, and `TwoFactor` tables.
- **Passwords:** Minimum 10 characters, maximum 128 characters, hashed via Better Auth's scrypt implementation with per-password salt.
- **Sessions:** Opaque random tokens stored in PostgreSQL `Session` table, `cookieCache` disabled so logout, password change, and staff permission revocation take effect immediately on the next request.
- **Cookies:** `HttpOnly: true`, `SameSite: "lax"`, `Path: "/"`, `Secure: true` when `NODE_ENV === "production"` (or HTTPS origin). Host-only cookies scoped cleanly via same-origin Next.js `/api/*` proxy.
- **MFA (`twoFactor`):** TOTP + backup codes enabled via Better Auth `twoFactor` plugin. Enforced by Express middleware before granting access to `OWNER` shop operations and `SUPER_ADMIN`/`MODERATOR`/`SUPPORT` platform routes.

## 2. CSRF & Origin Protection
- Every state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) on `/api/v1/*` (except `/api/v1/webhooks/razorpay`) validates:
  1. Exact `Origin` (or fallback `Referer` origin) against `ALLOWED_ORIGINS` (`http://localhost:3000` locally, exact production Vercel URL in hosted mode — never `*` and never arbitrary `*.vercel.app` preview wildcards).
  2. Double-submit / HMAC-bound CSRF token (`x-csrf-token` matching `mn_csrf` signed token issued on `GET /api/v1/auth/csrf`, bound to active session ID when authenticated).

## 3. Rate Limiting (Durable PostgreSQL Counters)
- Stored in PostgreSQL (`RateLimitBucket` table with atomic upsert/window reset) so counters survive Render Free restarts/cold starts without needing Redis.
- Covered endpoints:
  - Auth login / registration / password reset / MFA verification
  - Checkout attempt creation & payment confirmation
  - File upload (when `STORAGE_MODE=local_dev`)
  - Search & admin export endpoints
- Client IP extraction trusts proxy hops only when explicitly configured (`TRUST_PROXY=1` on Render/Vercel), never blindly reading spoofable `X-Forwarded-For` lists.

## 4. Input Validation, Body Limits & Safe Exports
- Global JSON body cap (`256kb`, `1mb` strictly for multipart upload dev route if enabled, `128kb` for Razorpay webhook raw body with strict `application/json` content-type check).
- Pagination capped globally (`limit <= 50`).
- All payloads parsed through `zod` schemas from `packages/contracts` before touching Prisma.
- CSV export sanitizer neutralizes spreadsheet formulas (`=`, `+`, `-`, `@`, `\t`, `\r`).

## 5. Logging, Headers & Secrets
- **Request Correlation:** `x-request-id` generated/propagated on every request (`crypto.randomUUID()` if missing).
- **Redaction:** Structured JSON logger automatically redacts `password`, `token`, `cookie`, `authorization`, `secret`, `signature`, `totp`, `otp`, and sensitive PII fields. No stack traces returned in production HTTP errors.
- **Security Headers:** `helmet` configured with tested CSP (`default-src 'self'`, strict `script-src`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cache-Control: private, no-store` on API routes. HSTS enabled only when hosted HTTPS topology is verified.
- **Configuration Checks:** Startup validates all env vars, rejects `rzp_live_*`, rejects `PAYMENTS_MODE` outside `simulator|razorpay_test`, and CI/audit script checks Next.js client bundles for secret leakage.

## 6. Explicit Security Scope Disclaimer
No system guarantees immunity against every attack. This portfolio demonstration uses synthetic demo accounts and sandbox payments only and is **not** an approved commercial deployment; commercial launch requires the independent operational, legal, PCI/KYC, and hosting steps in `docs/commercial-launch-checklist.md`.
