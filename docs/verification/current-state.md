# Current state of verification

_Last reviewed: 2026-12-07. Update this page whenever a check is added or a problem is fixed._

The repo is an early scaffold. None of the six layers in the
[coverage map](coverage-map.md) is wired up, including the high-maturity ones.

## By phase

| Phase | In the repo | State |
|---|---|---|
| 1. Requirements | Nothing | No specs or acceptance criteria. |
| 2. Architecture | Nothing | No boundary rules between `apps/`, `packages/` and `backends/`. |
| 3. Code and security | `tsc` (strict) and ESLint in `backends/web-api` only | Run by hand only. No SAST, secret scanning or dependency audit. No lint for Kotlin or the Expo app. |
| 4. Testing | `kotlin("test")` dependency declared in `packages/shared` | Zero tests. No test runner in `backends/web-api` or `apps/frontend`. |
| 5. Infrastructure | `backends/web-api/Dockerfile`, `docker-compose.yml` | Not scanned. |
| 6. Operations | Nothing | Expected: nothing is deployed yet. |

There is no CI (`.github/` does not exist), no pre-commit config and no agent hooks.

## Known problems

These pass silently today, which is the failure the coverage map warns about.

1. **Untested bug in shared logic.**
   `packages/shared/src/commonMain/kotlin/com/monorepo/shared/Greeting.kt` returns
   `"Hello, \${platform.name}!"`. The backslash escapes the `$`, so it outputs the literal
   text `${platform.name}`. A test written by reading this code could easily assert the
   broken string; a test written from the intent ("greets the platform by name") would catch it.
2. **The Makefile hides failures.** `test-backend` ends in `|| echo "No tests defined…"` and
   `build-frontend` ends in `|| echo "…skipped"`. `apps/frontend` has no `web:build` script,
   so `make build` always reports success for the frontend.
3. **The Docker build likely fails.** The build context is `backends/web-api`, but the only
   `pnpm-lock.yaml` is at the repo root, so `pnpm i --frozen-lockfile` has no lockfile to use.
   (Found by reading; not yet confirmed by running the build.)
4. **"Shared" logic is not shared.** `packages/shared` builds an Android library and an iOS
   framework. Neither the Expo app nor the Next.js API uses it, and there is no contract
   between the three.
5. **Gradle includes non-Gradle folders.** `settings.gradle.kts` includes `apps` and
   `backends`, which have no Gradle builds.
6. **Hard-coded database password** in `docker-compose.yml`. Fine for local development,
   but it should be flagged and kept out of any deployed configuration.
