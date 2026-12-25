---
name: monorepo-validation
description: Standard validation, toolchain parity, and workflow conventions for Stefs-Startup/monorepo. Use before committing or opening a PR across any stack (pnpm/Turborepo, Angular, Spring Boot, Android, KMP, or GitHub Actions).
---

# Monorepo Validation & Conventions

Follow this checklist whenever making code, workflow, or configuration changes in `Stefs-Startup/monorepo`.

## 1. Local CI-Parity Validation

Run the local script matching CI gates before committing or pushing:

```bash
# Validate only stacks touched vs origin/main (+ uncommitted files)
scripts/check.sh --changed

# Validate Gate 1 (quality) quickly across changed stacks
scripts/check.sh --changed --gate quality

# Validate a specific stack
scripts/check.sh --stack pnpm-turborepo
scripts/check.sh --stack angular
scripts/check.sh --stack springboot
scripts/check.sh --stack android
scripts/check.sh --stack pocket-chef
scripts/check.sh --stack kmp
```

If `pnpm` is not in a non-interactive shell `PATH`, invoke `npx --yes pnpm@9.12.3 <command>` for root workspace tasks.

## 2. Toolchain Parity & Sandbox Check

Whenever changing Node, pnpm, Java, Kotlin, or Android SDK versions, run:

```bash
node scripts/check-toolchain-parity.mjs
CI=true node --test scripts/check-toolchain-parity.test.mjs
./scripts/bootstrap.sh --check-only
```

Update `mise.toml` and the matching stack manifest together so `check-toolchain-parity.mjs` never drifts.

## 3. Factory Guardrails & Architecture Boundaries

Before finalizing changes to `packages/*` or `apps/*`:

```bash
pnpm --filter @cmp/factory... build
pnpm verify:slice
pnpm arch:check
pnpm scorecard
```

## 4. Workspace & Security Invariants

1. **Preserve `apps/pulse` isolation**: `pnpm-workspace.yaml` excludes `apps/pulse/**`. Do not add `apps/pulse/web` (`npm` + `package-lock.json`) or Gradle sub-apps into the root pnpm workspace.
2. **Pin all GitHub Actions `uses:` by 40-char commit SHA**: `scorecard` enforces 100% SHA pinning across `.github/workflows/*.yml`.
3. **Never interpolate `${{ ... }}` directly inside `run:` blocks**: Pass GitHub context/inputs via step `env:` variables.
4. **Enforce Linear PR discipline**: Automated/agent PRs must target an `agent-ready` Linear issue (`STE-XX`), use a Linear branch slug, and keep one open PR per issue (`agent-pr-guard.yml`).

## 5. Live App & Full Emulator Validation (Standard Before PR)

Unit tests, lint, and a 100/100 scorecard do **not** verify live cross-layer serialization or UI behavior. Whenever changing an app or its backend:

1. **Boot the real backend** (e.g., `PORT=8787 HOST=0.0.0.0 node apps/pocket-chef-api/dist/src/server.js`) and run live `mise run uat` (`node packages/factory/dist/src/cli.js uat --manifest=uat/manifest.json`).
2. **Launch and exercise the real Android APK on the full emulator** (`pocket_chef_phone`):
   - Install & cold-launch (`adb install -r ...`, `adb shell am start -W -n <pkg>/.MainActivity`).
   - Connect to the live backend (`10.0.2.2:<port>`), tap through multi-turn user flows (`adb shell input tap/text`), inspect `uiautomator dump` + `adb exec-out screencap -p`, and verify state persists across turns and restarts.
3. **Close holistic SDLC gaps before opening a PR:**
   - Ensure bumped/new components are version-synced and registered in `release-please-config.json` + `.release-please-manifest.json`.
   - Add/update live production-entrypoint scenarios in `uat/manifest.json`.
   - Verify `node scripts/docs-check.mjs --check`, `node scripts/check-toolchain-parity.mjs`, and `node packages/factory/dist/src/cli.js scorecard --check`.
