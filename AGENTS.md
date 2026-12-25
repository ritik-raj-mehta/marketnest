# AGENTS.md — MarketNest Working Instructions

Any AI coding assistant or developer working in `E:\projects dev\marketnest` MUST follow these instructions strictly:

1. **Read `CONTEXT.md` first** to understand current project state, active phase, blockers, environment, and exact next task.
2. **Read `docs/plan.md` and `docs/progress.md`** to review the phased roadmap and verified task history.
3. **Inspect Git status and recent commits** (`git status`, `git log -n 10 --oneline`) before editing anything.
4. **Verify actual files and tests before trusting any handover claim.** Never assume a file, migration, or test exists or passes without checking.
5. **Preserve existing work.** Do not modify unrelated repositories in `E:\projects dev`, global Git configuration, or existing passing features unintentionally.
6. **Continue the next unfinished task** following the `Task -> Test -> Commit -> Push` workflow. Work on one focused, reviewable task at a time.
7. **Follow zero-spend and sandbox-only restrictions strictly:**
   - Never add payment cards, start paid plans/trials, enable metered billing, or provision external resources without documenting official plan verification in `docs/cost-controls.md`.
   - Never accept live payment credentials (`rzp_live_*`); `PAYMENTS_MODE` must only be `simulator` or `razorpay_test`.
   - Never use Docker, Dockerfiles, Compose, or Kubernetes.
   - Never run automated tests against a deployed/hosted production demo database.
   - Never commit secrets, session tokens, connection strings, or database dumps.
8. **Update `CONTEXT.md` and `docs/progress.md` before stopping** or completing any task. If blocked, preserve local commits and record the exact blocker clearly.
