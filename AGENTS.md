# Agent Guidelines (monorepo root)

## Validate before you push

Run the CI gates locally; they are the same commands CI runs (see `docs/local-validation.md`):

```bash
scripts/check.sh --changed                  # all gates for stacks you touched
scripts/check.sh --stack <name> --gate quality
scripts/check.sh --list                     # stacks: pnpm-turborepo, angular, springboot, android, kmp
```

- Git hooks (Lefthook) run Gate 1 on `git push` for changed stacks. Do not bypass with `--no-verify` / `LEFTHOOK=0` unless the user asks.
- If a stack is reported as `SKIP` (missing JDK/Android SDK), say so in your summary rather than claiming it passed. Use `CHECK_STRICT=1` to make this an error.
- Never push a stack change without Gate 1 passing for that stack.
- When you change `.github/workflows/ci-stack-*.yml`, update `scripts/check.sh` and `docs/local-validation.md`.

Stack-specific guidance: `apps/pulse/AGENTS.md`. Live repo health & release readiness: `pnpm scorecard` (see [`docs/scorecard.md`](docs/scorecard.md)).

## Agent Memory & Iteration Harness

- **Memory Store**: [`.agents/memory/INDEX.md`](.agents/memory/INDEX.md) (progressive disclosure: root index -> folder index -> leaf). `dream-consolidate` mapping: gotchas -> `gotchas/<topic>.md`, decisions -> `decisions/ADR-MEM-NNN-*.md`, process rules -> `process/`, per-cycle judgments -> [`docs/experiments/iteration-log/`](docs/experiments/iteration-log/README.md).
- **Process Rules (Must-Read)**: [`.agents/memory/process/INDEX.md`](.agents/memory/process/INDEX.md) — read before claiming work is verified, deleting files, or coordinating a swarm.
- **Iteration Log & Harness**: [`docs/experiments/iteration-log/README.md`](docs/experiments/iteration-log/README.md) and [`docs/software-factory/05-sota-agentic-memory-and-iteration-harness.md`](docs/software-factory/05-sota-agentic-memory-and-iteration-harness.md).

## Verification Rules

Before writing or changing code or tests, read [`agents/verification.md`](agents/verification.md). Agent knowledge base index: [`agents/README.md`](agents/README.md). The human-facing reasoning is in [`docs/verification/`](docs/verification/README.md).
