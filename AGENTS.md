# Agent Guidelines (monorepo root)

## Validate before you push

Run the CI gates locally; they are the same commands CI runs (see `docs/local-validation.md`):

```bash
scripts/check.sh --changed                  # all gates for stacks you touched
scripts/check.sh --staged --gate quality    # Gate 1 on staged files (runs in pre-commit)
scripts/check.sh --changed --gate e2e       # simulated real-env user-flow E2E (runs in pre-push)
scripts/check.sh --stack <name> --gate quality
scripts/check.sh --list                     # stacks: pnpm-turborepo, gov-org-chart, angular, springboot, android, kmp
```

- Git hooks (Lefthook) run staged hygiene + Gate 1 (`quality`) on `git commit`, and run `quality` -> `build` -> `test` -> `e2e` (simulated real-environment user flows) on `git push` for changed stacks. Do not bypass with `--no-verify` / `LEFTHOOK=0` unless the user asks.
- Acceptance criteria for every task requires a clean commit and push passing these hooks with tests exercising user flows in a simulated real environment.
- If a stack is reported as `SKIP` (missing JDK/Android SDK), say so in your summary rather than claiming it passed. Use `CHECK_STRICT=1` to make this an error.
- Never push a stack change without Gate 1 passing for that stack.
- When you change `.github/workflows/ci-stack-*.yml`, update `scripts/check.sh` and `docs/local-validation.md`.

### Test Real User Flows Before Claiming Done

- **Derive user flows from the task description**: Convert every user-facing requirement in the request into concrete `Given -> When -> Then` flows and exercise them in the **real target environment** (real server, real browser/device interactions & reloads, real hydrated data/cache, real external integrations/proxies) before reporting completion.
- **No unit/mock-only sign-off**: Passing CI gates or mocked suites proves compilation and isolated logic, not working user journeys. Report every flow's status explicitly (`Verified (real env)` vs `Verified (automated/mocked only)` vs `Not exercised`) per [`.agents/memory/process/testing-standards.md`](.agents/memory/process/testing-standards.md).

Stack-specific guidance: `apps/pulse/AGENTS.md`. Live repo health & release readiness: `pnpm scorecard` (see [`docs/scorecard.md`](docs/scorecard.md)).

## Agent Memory & Iteration Harness

- **Memory Store**: [`.agents/memory/INDEX.md`](.agents/memory/INDEX.md) (progressive disclosure: root index -> folder index -> leaf). `dream-consolidate` mapping: gotchas -> `gotchas/<topic>.md`, decisions -> `decisions/ADR-MEM-NNN-*.md`, process rules -> `process/`, per-cycle judgments -> [`docs/experiments/iteration-log/`](docs/experiments/iteration-log/README.md).
- **Process Rules (Must-Read)**: [`.agents/memory/process/INDEX.md`](.agents/memory/process/INDEX.md) — read before claiming work is verified, deleting files, or coordinating a swarm.
- **Iteration Log & Harness**: [`docs/experiments/iteration-log/README.md`](docs/experiments/iteration-log/README.md) and [`docs/software-factory/05-sota-agentic-memory-and-iteration-harness.md`](docs/software-factory/05-sota-agentic-memory-and-iteration-harness.md).
