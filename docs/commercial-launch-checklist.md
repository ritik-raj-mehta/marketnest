# MarketNest Commercial Launch Readiness Checklist (`docs/commercial-launch-checklist.md`)

**Status:** **NOT APPROVED FOR COMMERCIAL USE** (Current release is a personal sandbox portfolio demonstration only).

Before accepting real shoppers, real sellers, or live INR transactions, every item below is mandatory:

## 1. Infrastructure, Hosting & Data Durability
- [ ] Upgrade hosting from sleeping Hobby/Free tiers to dedicated always-on compute with autoscaling and health-check failover.
- [ ] Enable managed PostgreSQL automatic daily backups + verified **Point-in-Time Recovery (PITR)** and test encrypted cross-region restore drills.
- [ ] Provision durable S3-compatible / R2 object storage with private/public bucket separation, antivirus scanning, CDN caching, and `STORAGE_MODE=s3_or_r2` (retire ephemeral/seed-only mode).
- [ ] Run background job processing in an isolated always-on worker queue with external dead-letter alerting instead of opportunistic request-time execution.
- [ ] Configure dedicated transactional email provider (DKIM, SPF, DMARC verified custom domain) and verify end-to-end password recovery, email verification, and order receipts.

## 2. Payments, Tax & Settlement Compliance (India Commerce)
- [ ] Complete Razorpay business KYC, Live Mode activation, webhook secret rotation, and official Razorpay Route / Marketplace Transfer onboarding if acting as marketplace facilitator (never build an unlicensed custodial wallet).
- [ ] Integrate official GST invoicing, HSN/SAC rate computation, TCS/TDS marketplace seller deductions under Indian GST law, and CA-reviewed settlement reconciliation.
- [ ] Remove local simulator fallback in production environment validation and lock live webhook IP/signature monitoring + automated daily bank reconciliation alerts.

## 3. Security Operations & Verification
- [ ] Configure managed secret store (never `.env` files on instances), scheduled secret/key rotation, and strict WAF + DDoS rate limiting at edge DNS/proxy.
- [ ] Add structured log shipping, APM, uptime alerting, and immutable tamper-evident audit archival.
- [ ] Conduct independent third-party penetration test covering IDOR, multi-tenant seller isolation, SSRF, XSS, CSRF, payment tampering, and privilege escalation.
- [ ] Resolve or patch tracked transitive advisories (`prisma` / `effect` / `mysql2`) via tested non-breaking dependency upgrades.

## 4. Legal & Marketplace Governance
- [ ] Draft and review Terms of Service, Privacy Policy (DPDP Act alignment), Seller Agreement, Refund/Cancellation Policy, and Data Deletion workflows.
- [ ] Establish real seller KYC/bank verification workflow before publishing storefronts (replacing simulated demo onboarding).
