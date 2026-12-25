# MarketNest — Deployment Topology (`docs/deployment.md`)

## 1. Free-Tier Architecture
- **Frontend:** Next.js App Router on **Vercel Hobby** (`https://<app>.vercel.app`) — personal, non-commercial portfolio demo only.
- **Backend API:** Node.js + Express 5 on **Render Free Web Service** (`https://<api>.onrender.com`) — native Node build/start (no Docker), listening on `0.0.0.0:${PORT}`.
- **Database:** PostgreSQL on **Neon Free** — separate demo project (`sslmode=require`), pooled connection string for runtime `DATABASE_URL` (`PRISMA_POOL_MAX=5`), direct connection string for `DIRECT_DATABASE_URL` (`prisma migrate deploy`).

## 2. Same-Origin Proxy & Cookie Mechanics
- Browser requests target `https://<app>.vercel.app/api/*`.
- Next.js BFF route handlers (`apps/web/src/app/api/auth/[...path]/route.ts` and `apps/web/src/app/api/v1/[...path]/route.ts`) proxy requests to `API_URL` (`https://<api>.onrender.com`):
  - **Host-Only Cookies:** Auth cookies are returned to the browser from the Vercel origin (`SameSite=Lax`, `HttpOnly`, `Secure` in prod) without needing fragile cross-site third-party cookies (`SameSite=None`).
  - **Origin & CSRF:** Next.js BFF validates/preserves origin context and passes a verified `Origin` / `x-forwarded-host` contract only from configured origins (`ALLOWED_ORIGINS`), while Express enforces CSRF tokens on cookie-authenticated mutations.
  - **No Public Caching:** Proxy responses enforce `Cache-Control: private, no-store` for authenticated/mutating endpoints.
  - **Webhooks Exception:** Razorpay webhooks hit `https://<api>.onrender.com/api/v1/webhooks/razorpay` directly with raw-body signature verification.

## 3. Render Free & Neon Free Constraints Handled in Code
- **Cold Starts (~60s on Render Free + ~1–3s Neon scale-to-zero):**
  - Next.js BFF proxy sets clean timeout/error handling (`503 Service Waking`) rather than raw crashes.
  - Frontend shows a calm "Waking demo API service..." retry state when Render Free is spinning up.
  - Health endpoints: `GET /healthz` (fast process liveness, no DB hit) and `GET /readyz` (verifies DB `SELECT 1` connectivity).
- **Graceful Shutdown:** Express traps `SIGTERM` and `SIGINT`, stops accepting new requests, drains in-flight requests and bounded jobs within 5s, and closes the `pg.Pool` cleanly.
- **No Ephemeral Uploads:** Hosted demo sets `STORAGE_MODE=seed_only` so no assets are ever saved to Render's ephemeral disk.
- **No Keep-Alive Traffic:** No artificial pings or external cron monitors are configured to defeat Render's 15-minute idle sleep.
