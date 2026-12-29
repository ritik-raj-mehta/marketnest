# Cost Controls & Zero-Spend Verification (`docs/cost-controls.md`)

**Hard Constraint:** MarketNest is strictly a **zero-spend, personal, non-commercial portfolio demonstration**. No payment cards, paid plans, paid trials, metered add-ons, custom domains, or live payment charges are allowed.

Every external resource must be verified against official documentation and the user's actual selected account/workspace before provisioning.

---

## Verified Free-Tier Policies (Verified Date: 2026-12-25)

### 1. Vercel — Hobby Plan (Frontend Hosting)
- **Official Sources:**
  - https://vercel.com/docs/accounts/plans/hobby
  - https://vercel.com/docs/limits/overview
- **Eligibility & Terms:** Free (`$0/month`). Strictly restricted to **personal, non-commercial use**. Commercial, business, client, or monetized sites violate Fair Use and require Pro.
- **Key Included Limits:**
  - Fast Data Transfer: 100 GB / month
  - Fast Origin Transfer: 10 GB / month
  - Edge / CDN Requests: 1,000,000 / month
  - Function Invocations: 1,000,000 / month
  - Active CPU: 4 CPU-hours / month; Provisioned Memory: 360 GB-hours / month
  - Image Optimization Transformations: 5,000 / month
  - Deployments: 100 / day; 1 concurrent build
- **Overage Behaviour:** **No overage billing.** Hobby accounts cannot pay to bypass limits; exceeding limits pauses the affected feature/project until the usage cycle resets (typically 30 days).
- **Selected Configuration (when deployed):** Personal Hobby workspace, free `.vercel.app` subdomain only, no credit card attached, image transformations kept minimal or unoptimized where appropriate for static demo assets.
- **Account Inspection Status:** **Verified 2026-12-29** — Authenticated workspace `rajmehta9835-5523` (`team_cioCxtdbZcsP2x65lufAVgvV`) confirmed on **`hobby` (`$0/month`, `billing.status: "active"`, `trial: null`, `dataCache.excessBillingEnabled: false`, `buildMachineType: "basic"`, `elasticConcurrencyEnabled: false`)**. Least-privilege MCP scope granted to `marketnest` (`prj_kDKf9D7nlb7UJ1guov5qURrR6AeG`) only; live deployment verified `READY` at `https://marketnest-eta.vercel.app`.

### 2. Render — Free Web Service (Backend Express API)
- **Official Sources:**
  - https://render.com/docs/free
  - https://render.com/pricing
- **Eligibility & Terms:** Free (`$0/month`). No credit card is required to sign up or deploy Free web services.
- **Key Included Limits:**
  - RAM: 512 MB; CPU: shared (<1 CPU)
  - Filesystem: Ephemeral (no persistent disks allowed; uploads wiped on restart/redeploy)
  - Instance Hours: 750 free instance hours per workspace per month
  - Idle Spin-Down: Spins down after **15 minutes** without inbound traffic; cold-start wake-up takes ~1 minute
  - Outbound Bandwidth: 5 GB / month on Free/Hobby workspace
- **Overage Behaviour (CRITICAL CHECK):**
  - **Without a credit card on file:** Exceeding instance hours or bandwidth **suspends** Free services until the next month without billing.
  - **With a credit card on file / paid workspace:** Outbound bandwidth overage is billed at `$0.15/GB`. Therefore, **before provisioning**, verify the selected Render workspace has **no credit card on file** and is on the Free workspace tier; otherwise do **not** provision!
- **Selected Configuration (when deployed):** Single Free Node Web Service, native Node deployment (no Docker), `PRISMA_POOL_MAX=5`, free `.onrender.com` subdomain, `STORAGE_MODE=seed_only` (no ephemeral uploads), no keep-alive pings.
- **Account Inspection Status:** **Pending Phase 3** (blocked from provisioning until account cardless/free-tier status is confirmed).

### 3. Neon — Free Plan (Hosted PostgreSQL)
- **Official Sources:**
  - https://neon.com/docs/introduction/plans
- **Eligibility & Terms:** Free (`$0/month`), no automatic paid upgrade without explicit upgrade.
- **Key Included Limits:**
  - Compute Allowance: 100 CU-hours / project / month (autoscale up to 2 CU, scale-to-zero after 5 minutes idle)
  - Storage: 1 GB / project
  - Egress / Public Network Transfer: 5 GB / project / month
  - Branches: 10 / project; Monitoring history: 1 day (no long PITR guarantees assumed)
- **Overage Behaviour:**
  - Exceeding CU-hours or network egress **suspends that project's compute** (`HTTP 402` / connections closed) until next billing period.
  - Exceeding 1 GB storage blocks storage-increasing write operations until space is freed. Does **not** incur automatic monetary charges.
- **Selected Configuration (when deployed):** Separate Neon Free project strictly for hosted portfolio demo (never used by local/CI tests), pooled connection string for runtime `DATABASE_URL`, direct connection string for `DIRECT_DATABASE_URL` migrations, TLS (`sslmode=require`).
- **Account Inspection Status:** **Pending Phase 3**.

### 4. GitHub — Free Plan (Source Repository & CI)
- **Official Sources:**
  - https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions
- **Key Included Limits (Private Repository):**
  - 2,000 Linux Actions minutes / month (Windows = 2x burn, macOS = 10x burn)
  - 500 MB packages/artifacts storage
- **Overage Behaviour:** With the default `$0` spending limit and no payment method, Actions pause when exhausted rather than charging.
- **Selected Configuration:** Workflow provided under `.github/workflows/ci.yml` using `workflow_dispatch` (manual trigger only) so normal commits do not burn private minutes; all checks are executed locally.

### 5. Razorpay — Test Mode (Sandbox Payments Only)
- **Official Sources:**
  - https://razorpay.com/docs/payments/payments/test-card-details/
  - https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/
- **Eligibility & Terms:** Free in Test Mode (`rzp_test_*` keys) without live business KYC or real money movement.
- **Controls:**
  - Express startup **refuses to boot** if `PAYMENTS_MODE` is anything other than `simulator` or `razorpay_test`, or if `RAZORPAY_KEY_ID` starts with `rzp_live_`.
  - Automated unit/integration/E2E tests run exclusively against `PAYMENTS_MODE=simulator` so CI/tests never hammer provider endpoints.

### 6. Storage, Email & Search Controls
- **Media Storage:** Default `STORAGE_MODE=seed_only` in deployed demo using committed static assets (`apps/web/public/seed-media/`) so no paid object storage or Render ephemeral disk persistence is needed. Local development supports `STORAGE_MODE=local_dev` for testing validation/re-encoding logic without external storage.
- **Email:** Default `EMAIL_MODE=dev_sink` locally (in-memory/local DB outbox inspection for dev tests, never leaked in public production UI/logs). Hosted email delivery stays marked blocked unless a verified `$0` no-card provider configuration is explicitly added and documented here.
- **Search & Jobs:** Handled natively inside PostgreSQL (`tsvector` + GIN indexes, PostgreSQL `Job` outbox table). No Redis, Algolia, Elasticsearch, SQS, or paid cron.

---

## Provisioning Gate Checklist & Phase 3 Status (Checked 2026-12-25)
Before creating any external service in Phase 3:
1. Inspect the actual logged-in Vercel, Render, and Neon accounts/workspaces.
2. Confirm no payment card or paid workspace billing risk exists (especially on Render).
3. Record exact account tier, project names, region, and limits in this file.
4. If any check fails or cannot be verified, **abort provisioning**, document the blocker here and in `CONTEXT.md`, and keep the repository deploy-ready locally.

### Phase 3 Verification Outcome (Updated 2026-12-29)
- **Vercel Hobby Frontend:** **VERIFIED & DEPLOYED (`READY`).** Team `rajmehta9835-5523` (`team_cioCxtdbZcsP2x65lufAVgvV`) confirmed on `hobby` (`excessBillingEnabled: false`, `buildMachineType: "basic"`, `elasticConcurrencyEnabled: false`, Node `22.x`). Project `marketnest` (`prj_kDKf9D7nlb7UJ1guov5qURrR6AeG`, least-privilege OAuth scope only) deployed cleanly from commit `0b87b2a` (`dpl_dvzXRb2afU3g3P2TRcnGne6TiuMV`) to `https://marketnest-eta.vercel.app`.
- **Render Free API & Neon Free PostgreSQL:** **Pending owner verification.** Neither `render` nor `neonctl` CLIs/accounts are authenticated locally, and Chrome remote debugging (`DevToolsActivePort`) was unavailable to inspect the Render billing/cardless status and Neon Free project count. Per the Strict Zero-Spend Rule, Render and Neon resources were not created automatically. Once provisioned and verified free/cardless, set `API_URL` on Vercel (`marketnest`) to the Render `.onrender.com` URL and redeploy.
