# Agent Guidelines (`apps/pocket-chef/app`)

Android UI & domain module for Pocket Chef (Kotlin + Jetpack Compose). Keep changes aligned with [../AGENTS.md](../AGENTS.md) and root [`AGENTS.md`](../../../AGENTS.md).

## Build & Test

Run commands from the parent `apps/pocket-chef` Gradle root (or via repo root `scripts/check.sh`):

```bash
scripts/check.sh --stack pocket-chef

# Or directly inside apps/pocket-chef:
./gradlew :app:lintDebug --stacktrace
./gradlew :app:assembleDebug --stacktrace
./gradlew :app:testDebugUnitTest --stacktrace
```

## Conventions

- **Pinned Versions**: AGP `8.7.3`, Kotlin `2.1.0`, `compileSdk`/`targetSdk = 35`, `minSdk = 28`, Java/Kotlin JVM target `17` (CI runs JDK 21 alongside build-logic Java 17 toolchain).
- **Pure Functional Core (`ADR-007`)**: Keep everything under `domain/` stateless with zero `android.*` dependencies.
- **UI & Accessibility**: Maintain WCAG 2.2 AA text contrast (`>= 4.5:1`) in Light & Dark schemes verified by `ColorContrastAuditTest` and keep Material 3 `>= 48.dp` touch targets.
- **Safety Invariant**: Never bypass `AllergenFirewall` when filtering dining venues or recipes.

## Do Not Touch

- **Do NOT add `package.json` or couple `apps/pocket-chef` into `pnpm-workspace.yaml`** — Gradle isolation is intentional.
- **Do NOT bump AGP, Compose BOM, or Gradle wrapper major versions** inside `apps/pocket-chef` without monorepo-wide toolchain parity verification.
- Never commit `local.properties`, `.keystore` files, `.gradle/`, `.kotlin/`, or compiled `.apk` binaries.

## Common Pitfalls

- Running `./gradlew` inside `apps/pocket-chef/app` fails because the Gradle wrapper lives one level up in `apps/pocket-chef/gradlew`.
- Running `:app:lintDebug` or `:app:testDebugUnitTest` requires `ANDROID_HOME` / `ANDROID_SDK_ROOT` (or `apps/pocket-chef/local.properties`) and JDK 17 available for `:build-logic` toolchain provisioning.
