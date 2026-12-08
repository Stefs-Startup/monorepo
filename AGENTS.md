# Agent Guidelines (monorepo root)

## Trunk-Based Development (TBD)

This monorepo uses **Trunk-Based Development** on `main` so solo + interactive agent loops stay fast without long-lived branch drift:

- **Interactive local work (human + agents):** Work directly on `main` (or short-lived branches `< 1` day). Validate locally with `mise run trunk` (or `pnpm trunk:check`), then commit and push small, green increments directly to `main`.
- **Incomplete features:** Merge safely to `main` behind feature flags (`@cmp/flags` for TS, `PulseFlagsAndExperimentEngine` for KMP) instead of holding open feature branches.
- **Unattended / remote automations & bots:** Dependabot, Renovate, and scheduled remote automations open PRs against `main` as an async sandbox (eligible for auto-merge when CI + `@cmp/blast-radius` pass).
- **Post-push safety net:** `push: main` workflows (`Monorepo CI`, `Security & Supply Chain`, `Deploy`) run asynchronously after push. If `main` turns red, revert or fix forward immediately.

## Validate before you push

Use declarative **`mise.toml` tasks** and the typed **`@cmp/factory` CLI** (with `scripts/check.sh` for per-stack CI parity — see [`docs/local-validation.md`](docs/local-validation.md)):

```bash
mise run trunk                              # full pre-push validation: changed stacks + governance gates
mise run governance                         # PR-parity guardrails locally (parity, docs:check, scorecard --check)
pnpm trunk:check                            # pnpm equivalent when mise is not on PATH
scripts/check.sh --changed                  # all gates for stacks you touched
scripts/check.sh --staged --gate quality    # Gate 1 on staged files (runs in pre-commit)
scripts/check.sh --changed --gate e2e       # simulated real-env user-flow E2E (runs in pre-push)
scripts/check.sh --stack <name> --gate quality
scripts/check.sh --list                     # stacks: pnpm-turborepo, gov-org-chart, angular, springboot, android, pocket-chef, kmp, ytm-menubar
```

- Git hooks (`lefthook.yml`) run staged hygiene + Gate 1 (`quality`) on `pre-commit`, `commitlint` on `commit-msg`, and `quality` -> `build` -> `test` -> `e2e` (simulated real-environment user flows) + `governance` on `pre-push` for changed stacks. Do not bypass with `--no-verify` / `LEFTHOOK=0` unless the user asks.
- Acceptance criteria for every task requires a clean commit and push passing these hooks with tests exercising user flows in a simulated real environment.
- If a stack is reported as `SKIP` (missing JDK/Android SDK), say so in your summary rather than claiming it passed. Use `CHECK_STRICT=1` to make this an error.
- Never push a stack change without Gate 1 (`quality`) and `governance` passing.
- When you change `.github/workflows/ci-stack-*.yml`, update `scripts/check.sh` and `docs/local-validation.md`.

### Test Real User Flows Before Claiming Done

- **Derive user flows from the task description**: Convert every user-facing requirement in the request into concrete `Given -> When -> Then` flows and exercise them in the **real target environment** (real server, real browser/device interactions & reloads, real hydrated data/cache, real external integrations/proxies) before reporting completion.
- **No unit/mock-only sign-off**: Passing CI gates or mocked suites proves compilation and isolated logic, not working user journeys. Report every flow's status explicitly (`Verified (real env)` vs `Verified (automated/mocked only)` vs `Not exercised`) per [`.agents/memory/process/testing-standards.md`](.agents/memory/process/testing-standards.md).

Stack-specific guidance: `apps/pulse/AGENTS.md` and `apps/pocket-chef/AGENTS.md`. Live repo health & release readiness: `pnpm scorecard -- --check` (see [`docs/scorecard.md`](docs/scorecard.md)).

## Agent Memory & Iteration Harness

- **Memory Store**: [`.agents/memory/INDEX.md`](.agents/memory/INDEX.md) (progressive disclosure: root index -> folder index -> leaf). `dream-consolidate` mapping: gotchas -> `gotchas/<topic>.md`, decisions -> `decisions/ADR-MEM-NNN-*.md`, process rules -> `process/`, per-cycle judgments -> [`docs/experiments/iteration-log/`](docs/experiments/iteration-log/README.md).
- **Process Rules (Must-Read)**: [`.agents/memory/process/INDEX.md`](.agents/memory/process/INDEX.md) — read before claiming work is verified, deleting files, or coordinating a swarm.
- **Iteration Log & Harness**: [`docs/experiments/iteration-log/README.md`](docs/experiments/iteration-log/README.md) and [`docs/software-factory/05-sota-agentic-memory-and-iteration-harness.md`](docs/software-factory/05-sota-agentic-memory-and-iteration-harness.md).

## Verification Rules

Before writing or changing code or tests, read [`agents/verification.md`](agents/verification.md). Agent knowledge base index: [`agents/README.md`](agents/README.md). The human-facing reasoning is in [`docs/verification/`](docs/verification/README.md).
