# Local Validation (CI Parity)

CI is a thin orchestrator over native commands. `scripts/check.sh` runs those **same commands** locally, so a green local run means a green CI run. Git hooks (Lefthook) call it automatically.

## Quick start

```bash
pnpm install                 # installs deps and registers git hooks (prepare -> lefthook install)

pnpm check                   # all gates for stacks changed vs. main (incl. uncommitted work)
pnpm check:all               # every stack, every gate
scripts/check.sh --stack angular --gate quality
scripts/check.sh --list      # show the exact command behind every stack/gate
```

## Stacks and gates

| Stack (`--stack`) | Directory | Gate 1 `quality` | Gate 2 `build` | Gate 3 `test` | Gate 4 `e2e` (Real Env) |
|---|---|---|---|---|---|
| `pnpm-turborepo` | `.` | `pnpm run lint && pnpm run typecheck` | `pnpm run build` | `pnpm run test` | `—` |
| `gov-org-chart` | `apps/gov-org-chart` | `npm run lint` | `npm run build` | `npm test` | `npm run test:e2e` |
| `angular` | `apps/pulse/web` | `npm run lint && npm run typecheck` | `npm run build` | `npm test` | `—` |
| `springboot` | `apps/pulse/backend` | `./gradlew codeQuality` | `./gradlew bootJar testClasses` | `./gradlew test` | `—` |
| `android` | `apps/pulse` | `./gradlew :app:lintDebug` | `./gradlew :app:assembleDebug` | `./gradlew :app:testDebugUnitTest` | `—` |
| `kmp` | `apps/pulse/kmp` | `./gradlew codeQuality` | `./gradlew jvmJar compileProductionExecutableKotlinWasmJs` | `./gradlew jvmTest` | `—` |
| `ytm-menubar` | `apps/ytm-menubar` | `swift build --build-system native` (`MacOSX26.5.sdk`) | `swift build --build-system native` (`MacOSX26.5.sdk`) | `swift test --build-system native` (with `Testing.framework` `-F` flags) | `—` |

`pnpm-turborepo` covers `apps/web`, `packages/*`, and `tools/*` (`@cmp/blast-radius`, `@cmp/blast-radius-ui`). `scripts/check.sh --changed` maps changes under `tools/*` to `pnpm-turborepo`, matching `.github/workflows/ci-stack-pnpm-turborepo.yml`.

Gate 4 (Release Readiness Scorecard) only aggregates Gates 1-3, so it has no local step.

### Repo-wide & SOTA QE gates (`--gate`)

| Gate (`--gate`) | Scope | What it runs | Behavior when tool is missing |
|---|---|---|---|
| `security` | Repo-wide | `gitleaks protect --staged --no-banner` + `osv-scanner scan -r .` | `SKIP` (or `FAIL` with `CHECK_STRICT=1`) |
| `arch` | JS/TS & JVM | `dependency-cruiser` (JS/TS module boundaries) / ArchUnit (`./gradlew test`) | `SKIP` (or `FAIL` with `CHECK_STRICT=1`) |
| `a11y` | `apps/web` | Playwright + `@axe-core/playwright` (`test:a11y`, WCAG 2.2 AA) | `SKIP` (or `FAIL` with `CHECK_STRICT=1`) |
| `mutation` | JS/TS & JVM | Stryker (`stryker.config.mjs`) / PITest | `SKIP` (or `FAIL` with `CHECK_STRICT=1`) |

Example:

```bash
scripts/check.sh --gate security
scripts/check.sh --gate arch
scripts/check.sh --gate a11y
scripts/check.sh --gate mutation
```

## Git hooks (Lefthook)

| Hook | Runs | Budget |
|---|---|---|
| `pre-commit` | Staged hygiene (`no-ts-ignore`, `no-secrets`, `gitleaks-staged`, `bash -n`, `actionlint`) + `staged-quality` (`scripts/check.sh --staged --gate quality`) | seconds to ~15s |
| `pre-push` | Sequential gates for changed stacks: `quality` -> `build` -> `test` -> `real-env-e2e` (`scripts/check.sh --changed --gate e2e`) | ~15s to ~3 min |

Task acceptance requires committing and pushing with hooks active so both staged quality checks (`pre-commit`) and full build, unit tests, and simulated real-environment user flow E2E tests (`pre-push`) execute and pass.

Bypass in an emergency: `LEFTHOOK=0 git push` or `git push --no-verify`. CI remains the source of truth.

## Environment variables

| Variable | Effect |
|---|---|
| `CHECK_STRICT=1` | Fail instead of skipping a stack whose toolchain (JDK, Android SDK, pnpm) is missing |
| `CHECK_INSTALL=0` | Never auto-run `pnpm install` / `npm ci` |

Without `CHECK_STRICT`, stacks whose toolchain is missing are skipped with a warning (for example, no Android SDK on a backend developer's machine).

## Keeping it in sync

When you change a command in `.github/workflows/ci-stack-*.yml`, update `stack_cmd` in `scripts/check.sh` and the table above. New stacks: add them to `ALL_STACKS`, `stack_dir`, `stack_cmd`, `stack_prereq`, and `path_to_stacks`.

## When to use `nektos/act`

Only for debugging workflow YAML itself (matrix syntax, cache keys, action inputs). It is not the code-validation path.

## Dependency Blast-Radius & Renovate Validation

When modifying dependency manifests, lockfiles, or Renovate/Blast-Radius tooling:

```bash
# Build @cmp/blast-radius and generate JSON + Markdown blast-radius reports
pnpm --filter @cmp/blast-radius... build
pnpm blast-radius -- --base origin/main --out blast-radius-report.json --md-out blast-radius-report.md

# Enforce the CI auto-merge safety gate locally (0=HIGH, 10=MODERATE, 20=CRITICAL PATH)
pnpm blast-radius -- --base origin/main --gate

# Inspect the generated report in the local React Flow viewer (http://127.0.0.1:4173/)
pnpm blast-ui -- --report blast-radius-report.json

# Validate self-hosted Renovate OSS configuration without pushing branches
node -e 'const cfg = require("./renovate/config.js"); console.log("dryRun:", cfg.dryRun, "rules:", cfg.packageRules.length);'
docker compose -f renovate/docker-compose.yml config -q
```

In CI, [`.github/workflows/blast-radius.yml`](../.github/workflows/blast-radius.yml) runs `@cmp/blast-radius` on dependency-touching PRs, uploads `blast-radius-report.json`, posts/updates the sticky `<!-- cmp-blast-radius-report -->` PR comment, and runs the `--gate` safety check.

## Real-Environment User Flow Verification

`scripts/check.sh` enforces build, lint, static quality, and automated unit/integration test parity. For any user-facing change or task deliverable, agents must also verify **task-derived user flows in the real environment** per [`.agents/memory/process/testing-standards.md`](../.agents/memory/process/testing-standards.md):

1. Derive concrete `Given -> When -> Then` flows directly from the user's task description.
2. Execute them against the real running entrypoint (real browser/DOM + HTTP cache + reload transitions, real desktop binary, or live local/device stack with hydrated data—not mocked-only tests).
3. Exercise realistic failure, timeout, and dirty/degraded-cache transitions and confirm both recovery UX and server telemetry.
4. Report a clear per-flow verification status in the completion summary (`Verified (real env)` vs `Verified (automated/mocked only)` vs `Not exercised`).
