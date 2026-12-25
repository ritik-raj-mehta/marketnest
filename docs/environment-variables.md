# Environment Variables (`docs/environment-variables.md`)

Never commit `.env` files or paste real secrets, tokens, or private connection strings into documentation. Only variable names, formats, and security rules are recorded here.

| Variable Name | Scope | Required | Allowed / Expected Values & Security Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | API & Web | Yes | `development`, `test`, or `production` |
| `PORT` | API | Yes | Listening port (`4000` locally; provided by Render in hosted runtime) |
| `LOG_LEVEL` | API | No | `debug`, `info`, `warn`, `error` (default `info`) |
| `APP_URL` | API & Web | Yes | Canonical web app origin (e.g. `http://localhost:3000` or `https://<demo>.vercel.app`) |
| `API_URL` | Web (Server BFF) | Yes | Express API origin used by Next.js server proxy (`http://localhost:4000` or `https://<demo>.onrender.com`); **never** prefixed `NEXT_PUBLIC_` if internal routing differs |
| `ALLOWED_ORIGINS` | API | Yes | Comma-separated exact origin allowlist (no wildcard `*`, no unverified preview wildcards) |
| `NEXT_PUBLIC_APP_URL` | Web (Client) | Yes | Public browser origin for canonical metadata/links |
| `NEXT_PUBLIC_APP_NAME` | Web (Client) | No | Display name (`MarketNest`) |
| `DATABASE_URL` | API (Runtime) | Yes | PostgreSQL connection URL (pooled URL on Neon with `sslmode=require` in hosted runtime) |
| `DIRECT_DATABASE_URL` | API (Migrations) | Yes | Direct non-pooled PostgreSQL URL for `prisma migrate` |
| `TEST_DATABASE_URL` | Tests only | Yes (tests) | Isolated local test PostgreSQL URL; API test harness must refuse non-local / hosted DB URLs unless explicitly overridden for isolated dev test DB |
| `PRISMA_POOL_MAX` | API | No | Small pool cap for free tiers (e.g. `5`) |
| `BETTER_AUTH_SECRET` | API | Yes | High-entropy random secret (`>= 32` chars) for session/auth signing; never `NEXT_PUBLIC_*` |
| `CSRF_SECRET` | API | Yes | Separate high-entropy random secret (`>= 32` chars) for CSRF token HMAC binding |
| `PAYMENTS_MODE` | API | Yes | Strictly `simulator` or `razorpay_test`. Any other value fails startup |
| `RAZORPAY_KEY_ID` | API | Conditional | Required if `PAYMENTS_MODE=razorpay_test`; MUST start with `rzp_test_`. Startup rejects `rzp_live_` |
| `RAZORPAY_KEY_SECRET` | API | Conditional | Required if `PAYMENTS_MODE=razorpay_test`; never exposed to browser |
| `RAZORPAY_WEBHOOK_SECRET` | API | Conditional | Required for Razorpay webhook verification; never exposed to browser |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Web (Client) | Conditional | Public `rzp_test_...` key only when `razorpay_test` checkout script is active |
| `STORAGE_MODE` | API | Yes | `seed_only` (hosted demo default) or `local_dev` (local testing only) |
| `EMAIL_MODE` | API | Yes | `dev_sink` (local/test outbox sink) or `blocked` (hosted demo without verified free email provider) |
