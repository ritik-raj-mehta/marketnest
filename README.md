# MarketNest

> **Personal, non-commercial portfolio demonstration** of a production-oriented multi-vendor e-commerce marketplace featuring individual seller storefronts, seller subscriptions, shop-scoped RBAC staff permissions, customer accounts, and tiered platform administration.
>
> **Important Notice:** All payments run exclusively in sandbox/simulator mode (**Demo — no real payments**). Hosted free-tier services (Vercel Hobby, Render Free, Neon Free) are subject to cold starts, usage caps, and non-commercial restrictions. Do not treat this demonstration as a commercial launch without completing the checks in `docs/commercial-launch-checklist.md`.

## Stack
- **Frontend (`apps/web`):** Next.js App Router, React, TypeScript, Tailwind CSS, React Hook Form, Zod, TanStack Query
- **Backend (`apps/api`):** Node.js, Express, TypeScript, Prisma ORM (`@prisma/adapter-pg`), PostgreSQL
- **Shared Contracts (`packages/contracts`):** Zod schemas, permission matrix constants, deterministic money math
- **Auth & Payments:** Better Auth (database-backed cookie sessions + TOTP MFA), Razorpay Test Mode adapter + local deterministic simulator
- **Testing:** Vitest, Testing Library, Supertest, Playwright

## Documentation Index
- [CONTEXT.md](CONTEXT.md) — Current handover state, next task, blockers, and commands
- [AGENTS.md](AGENTS.md) — Mandatory workflow rules for AI assistants
- [docs/plan.md](docs/plan.md) — Full phased build plan (Phases 0–15)
- [docs/progress.md](docs/progress.md) — Chronological log of completed tasks and test runs
- [docs/cost-controls.md](docs/cost-controls.md) — Verified zero-spend limits and overage policies
- [docs/environment-variables.md](docs/environment-variables.md) — Environment variable reference (names and semantics only)
