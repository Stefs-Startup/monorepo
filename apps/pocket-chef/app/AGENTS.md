# Agent Guidelines (`apps/pocket-chef/app`)

Android UI, data, and pure Kotlin domain module for Pocket Chef v0.3.0 (`versionCode = 3`, `versionName = "0.3.0-demo"`). Keep changes aligned with [../AGENTS.md](../AGENTS.md) and root [`AGENTS.md`](../../../AGENTS.md).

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

- **Pinned Versions**: AGP `8.7.3`, Kotlin `2.1.0`, `compileSdk`/`targetSdk = 35`, `minSdk = 28`, Java/Kotlin JVM target `17` (CI runs JDK 21 alongside build-logic Java 17 toolchain). Uses `libs.okhttp`, `libs.androidx.datastore.preferences`, and `libs.mockwebserver` from `../../gradle/libs.versions.toml`.
- **Pure Functional Core (`ADR-007`)**: Keep everything under `domain/` stateless with zero `android.*` or `androidx.*` imports (verified in `RemoteSseAndEvalTest`).
- **Transport, Persistence & Eval Loop (`data/`)**:
  - `RemoteSseA2UiTransport` + `SwitchableChefTransport`: OkHttp SSE client (`5s` connect/write, `30s` read, `15s` first-frame timeout, W3C `traceparent`) with automatic offline fallback to `LocalChefAgentEngine`.
  - `ServerConfigStore`: Jetpack DataStore (`pocket_chef_prefs`) persisting `serverUrl`, `transportMode`, `sessionId`, `relationshipMemoryJson` (corrupt JSON recovers to `RelationshipMemory.empty()`), and `behaviorPolicyJson`.
  - `RemoteEvalClient`: Zero-PII scrubbed `eval_queue.jsonl` (`<= 500` lines / `<= 512 KB`, atomic temp+rename, 4xx drop, exponential backoff `1s/2s/4s/8s`) flushing to `/api/v1/evals/feedback` and `/api/v1/evals/signal`.
- **UI & Accessibility**: Support all 12 A2UI components (including `CulinaryNoteCard` single/collection modes), per-turn micro-feedback (`turn_2+`), WCAG 2.2 AA text contrast (`>= 4.5:1`) verified by `ColorContrastAuditTest`, and `>= 48.dp` touch targets.
- **Safety Invariant**: Never bypass `AllergenFirewall` (both candidate filtering and `inspectWireFrames` output gate across all 8 allergens).
- **Network Security**: Cleartext HTTP is strictly restricted to `10.0.2.2`, `127.0.0.1`, and `localhost` via `res/xml/network_security_config.xml`.

## Do Not Touch

- **Do NOT add `package.json` or couple `apps/pocket-chef` into `pnpm-workspace.yaml`** — Gradle isolation is intentional.
- **Do NOT bump AGP, Compose BOM, or Gradle wrapper major versions** inside `apps/pocket-chef` without monorepo-wide toolchain parity verification.
- Never commit `local.properties`, `.keystore` files, `.gradle/`, `.kotlin/`, or compiled `.apk` binaries.

## Common Pitfalls

- Running `./gradlew` inside `apps/pocket-chef/app` fails because the Gradle wrapper lives one level up in `apps/pocket-chef/gradlew`.
- Running `:app:lintDebug` or `:app:testDebugUnitTest` requires `ANDROID_HOME` / `ANDROID_SDK_ROOT` (or `apps/pocket-chef/local.properties`) and JDK 17 available for `:build-logic` toolchain provisioning.
