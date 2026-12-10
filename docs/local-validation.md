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

| Stack (`--stack`) | Directory | Gate 1 `quality` | Gate 2 `build` | Gate 3 `test` |
|---|---|---|---|---|
| `pnpm-turborepo` | `.` | `pnpm run lint && pnpm run typecheck` | `pnpm run build` | `pnpm run test` |
| `angular` | `apps/pulse/web` | `npm run lint && npm run typecheck` | `npm run build` | `npm test` |
| `springboot` | `apps/pulse/backend` | `./gradlew codeQuality` | `./gradlew bootJar testClasses` | `./gradlew test` |
| `android` | `apps/pulse` | `./gradlew :app:lintDebug` | `./gradlew :app:assembleDebug` | `./gradlew :app:testDebugUnitTest` |
| `kmp` | `apps/pulse/kmp` | `./gradlew codeQuality` | `./gradlew jvmJar compileProductionExecutableKotlinWasmJs` | `./gradlew jvmTest` |
| `ytm-menubar` | `apps/ytm-menubar` | `swift build --build-system native` (`MacOSX26.5.sdk`) | `swift build --build-system native` (`MacOSX26.5.sdk`) | `swift test --build-system native` (with `Testing.framework` `-F` flags) |
| `gov-org-chart` | `apps/gov-org-chart` | `npm run lint && npm run typecheck` | `npm run build` | `npm test` (Node 22+) |

`pnpm-turborepo` covers `apps/web`, `packages/*`, and `tools/*` (`@cmp/blast-radius`, `@cmp/blast-radius-ui`). `scripts/check.sh --changed` maps changes under `tools/*` to `pnpm-turborepo`, matching `.github/workflows/ci-stack-pnpm-turborepo.yml`.

Gate 4 (Release Readiness Scorecard) only aggregates Gates 1-3, so it has no local step.

### Repo-wide & SOTA QE gates (`--gate`)

| Gate (`--gate`) | Scope | What it runs | Behavior when tool is missing |
|---|---|---|---|
| `security` | Repo-wide | `gitleaks protect --staged --no-banner` + `osv-scanner scan -r .` | `SKIP` (or `FAIL` with `CHECK_STRICT=1`) |
| `arch` | JS/TS & JVM | `dependency-cruiser` (JS/TS module boundaries) / ArchUnit (`./gradlew test`) | `SKIP` (or `FAIL` with `CHECK_STRICT=1`) |
| `a11y` | `apps/web` | Playwright + `@axe-core/playwright` (`test:a11y`, WCAG 2.2 AA) | `SKIP` (or `FAIL` with `CHECK_STRICT=1`) |
| `mutation` | JS/TS & JVM | Stryker (`stryker.config.mjs`) / PITest | `SKIP` (or `FAIL` with `CHECK_STRICT=1`) |
| `eval` | `@cmp/factory` | Golden-dataset evaluation (`plan-critic.eval.test.ts`) | Fails if Node/pnpm unavailable |
| `verify` | Workspace | `@cmp/factory` guardrails, WCAG/Zero-PII self-test, `REQ-*` traceability | Fails if Node/pnpm unavailable |
| `uat` | Repo-wide | Spec-bound automated UAT (`uat/manifest.json` against production entrypoints) | Fails if any probe or coverage fails |

Example:

```bash
scripts/check.sh --gate security
scripts/check.sh --gate arch
scripts/check.sh --gate a11y
scripts/check.sh --gate mutation
scripts/check.sh --gate eval --json
scripts/check.sh --gate verify --json
scripts/check.sh --gate uat --json
```

## `mise.toml` Task Hierarchy (`validate:*`, `eval:*`, `uat:*`)

`mise.toml` groups local, sandbox, and CI commands into three composable namespaces (verified by `node scripts/check-toolchain-parity.mjs`):

| Namespace | Tasks | Purpose |
| :--- | :--- | :--- |
| `validate:*` | `validate:parity`, `validate:discover`, `validate:changed`, `validate:quality`, `validate:build`, `validate:test`, `validate:arch`, `validate:security`, `validate:a11y`, `validate:slice`, `validate:all` | 1:1 local parity with `scripts/check.sh` and GitHub Actions CI gates. |
| `eval:*` | `eval:factory`, `eval:scorecard`, `eval:spec`, `eval:critic` | Deterministic evaluation suites, release-readiness scorecard, and spec/plan critics. |
| `uat:*` | `uat`, `uat:dry-run`, `uat:web`, `uat:factory`, `uat:ci` | Automated UAT against production entrypoints (`uat/manifest.json`) with JSON/Markdown reports. |

Legacy aliases `mise run parity`, `mise run discover`, and `mise run check` remain supported.

## Spec-Bound Automated UAT (`uat/manifest.json`)

Tasks described in Markdown specs (`REQ-*` / `UAT-*` acceptance criteria) can be evaluated directly against real production entrypoints via `@cmp/factory`:

```bash
# Dry-run: validate manifest schema and spec requirement coverage without executing probes
node packages/factory/dist/src/cli.js uat --manifest=uat/manifest.json --spec=path/to/spec.md --dry-run --json

# Run all or surface-scoped UAT probes and emit JSON + Markdown reports
node packages/factory/dist/src/cli.js uat --manifest=uat/manifest.json --out=uat-report.json --md-out=uat-report.md
node packages/factory/dist/src/cli.js uat --manifest=uat/manifest.json --surface=web
```

- **`command` probes** run real CLI/binary commands and assert exit codes, stdout substrings, and JSON dot-paths (`expectJsonPath`).
- **`http` probes** optionally boot `setupServer`, poll `readyUrl`, assert HTTP status/body substrings, and tear down the server process tree cleanly.
- **`manual` probes** emit `MANUAL_REQUIRED` and a `NEEDS_HUMAN_UAT` verdict (exit `0` by default, or exit `2` with `--strict-manual`) so human-only steps are never reported as automated passes.
- In CI, [`.github/workflows/uat.yml`](../.github/workflows/uat.yml) runs `check-toolchain-parity.mjs`, `@cmp/factory` evals, and `uat/manifest.json`, publishing the Markdown report to `$GITHUB_STEP_SUMMARY` and uploading `uat-report.json` / `uat-report.md`.

## Git hooks (Lefthook)

| Hook | Runs | Budget |
|---|---|---|
| `pre-commit` | Staged files only: no `@ts-ignore`, no secret-like files, `bash -n` on shell scripts, `actionlint` if installed | ~2s |
| `pre-push` | `scripts/check.sh --changed --gate quality` (Gate 1 of only the stacks in the outgoing diff) | seconds to ~2 min |

Hooks never build or run tests on commit. Gate 1 includes Kotlin/Java compilation (`lintDebug`, `codeQuality`) and TypeScript typechecks, which catch the most common CI breakages (missing imports, unbuilt workspace types) before they reach GitHub.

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
