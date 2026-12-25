# MarketNest Known Limitations & Scope Boundaries (`docs/known-limitations.md`)

**Important:** MarketNest is strictly a **personal, non-commercial portfolio demonstration**. It is **not** approved for commercial launch or live financial transactions.

## 1. Hosting & Execution Constraints (Zero-Spend Design)
- **External Free-Tier Provisioning Gate (Phase 3):** `vercel`, `render`, and `neonctl` CLIs/accounts are not authenticated on this build environment, so actual workspace billing / zero-card settings on Render Free could not be programmatically inspected. Per strict zero-spend rules, external resources were not auto-created; deploy manifests (`render.yaml`, `vercel.json`) are prepared for owner-verified free-tier setup.
- **Idle Service Sleep & Scheduled Jobs:** On Render Free web services, the Express API sleeps after ~15 minutes of inactivity and takes ~15–60 seconds to cold-start. Background jobs rely on PostgreSQL polling (`JobRunner`) on startup and requests; **exact-time scheduled notifications, SLA timers, or sleeping cron delivery cannot be guaranteed without a paid worker/cron.**
- **No Keep-Alive Traffic:** Artificial traffic pings to bypass idle sleep are explicitly prohibited.

## 2. Payments & Financial Simulation Boundaries
- **No Live Money Movement:** Startup explicitly rejects `rzp_live_*` credentials (`apps/api/src/config/env.ts`). All checkouts, subscription bills, refunds, commissions, and settlements operate strictly in `simulator` or `razorpay_test` mode.
- **Simulated Sub-Modules:** Seller subscription recurring charges (Razorpay Subscriptions), multi-seller split payouts (Razorpay Route / Transfers), COD delivery status progression, carrier tracking numbers, and seller settlement payouts are **simulated in database tables** (`settlement_entries`, `commission_entries`, `shipments`) rather than wired to custodial wallets or live banking rails.

## 3. Media Storage & Email Delivery Constraints
- **Hosted Media Uploads Disabled by Default (`STORAGE_MODE=seed_only`):** Render Free filesystems are ephemeral (`no durable uploads`), and no zero-spend external object storage was verified without a credit card. Hosted demos rely on curated raster PNG seed media ([apps/web/public/seed-media](../apps/web/public/seed-media)); `local_dev` magic-byte upload handling works during local VS Code development.
- **Transactional Email & Account Recovery (`EMAIL_MODE=dev_sink`):** Self-service password reset tokens log safely to a redacted local `email_outbox` development sink (never leaked in public API responses or logs). Because no zero-cost verified SMTP/API email domain provider is configured, end-to-end hosted recovery email delivery is intentionally marked **blocked** outside local dev inspection.

## 4. Security & Tooling Scope Limits
- **Not Guaranteed Against All Threats:** While OWASP controls (session revocation, MFA for privileged actions, CSRF tokens, origin checks, helmet CSP, Zod validation, `FOR UPDATE` inventory locks, CSV escaping) are verified by automated suites, no application eliminates all attack classes without external WAF/DDoS protection, operational monitoring, and independent penetration testing.
- **PostgreSQL CLI Binaries on Windows Dev:** `@embedded-postgres/windows-x64` does not bundle `pg_dump.exe`, so local Windows verification uses `scripts/backup-restore-drill.mjs` (or requires separate PostgreSQL client tools for binary `.dump` archives).
- **Reviewed `npm audit` Advisories (Pinned Dependencies):**
  - `GHSA-7589-6fvf-x4pw` (`effect` ReDoS inside `@prisma/config` -> `prisma` CLI) and `GHSA-f763-mv98-7rv9` (`mysql2` SQL injection pulled transitively by `@prisma/config` / `prisma`) — remediating requires upgrading `prisma` to breaking `8.0.1`; MarketNest uses PostgreSQL (`pg`) at runtime, not MySQL, and does not expose `@prisma/config` at runtime.
  - `GHSA-wp8c-jm64-5g84` (`parse5` via dev-only `jsdom` in Vitest) — dev/test only, absent from production bundles.
  - Retained pinned stable versions to avoid breaking upgrades; upgrade once non-breaking upstream Prisma 7 / Vitest patches release.
