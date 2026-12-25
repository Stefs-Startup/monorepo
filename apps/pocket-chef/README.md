# Pocket Chef v0.4.0 — Bounded Relational Food Companion & A2UI v1.0 App (`apps/pocket-chef`)

An isolated Jetpack Compose Material 3 Android app (`versionCode = 4`, `versionName = "0.4.0-demo"`) in `Stefs-Startup/monorepo` implementing [RFC-0006: Bounded Relational Food Companion (Takeout & Dining Wedge)](../../docs/rfcs/0006-pocket-chef-bounded-relational-food-companion.md) around a **human-agent relationship model** (`TrustStage`, `TakeoutAxes`, 1-tap rejection reasons, 2-second post-meal micro-checks, trust-ramped Habit Mirror), real **OkHttp A2UI v1.0 SSE streaming** against `@cmp/pocket-chef-api`, and **closed-loop behavioral calibration** — starting on a 100% blank slate with zero upfront forms or prefilled guesses:

1. **Zero-Prefill Day-1 Conversation & Open-Ended Culinary Coaching (`Chef` Tab):** Launches straight into conversation inside [`PocketChefApp`](app/src/main/java/com/pocketchef/demo/ui/PocketChefApp.kt) with open-ended invitations across dinner planning, cooking technique & flavor science, pantry use, grocery runs, and dining picks. Enforces `<= 1` follow-up question per turn, non-repeating `askedTopics`, Turn-1 graduation restraint, permanent `declinedOffers` respect, and deterministic 8-allergen safety filtering + wire auditing (`PEANUT`, `TREE_NUT`, `DAIRY`, `GLUTEN`, `SHELLFISH`, `EGG`, `SOY`, `SESAME`) via [`AllergenFirewall`](app/src/main/java/com/pocketchef/demo/domain/engine/AllergenFirewall.kt).
2. **Real A2UI v1.0 SSE Streaming & Automatic Fallback ([`RemoteSseA2UiTransport`](app/src/main/java/com/pocketchef/demo/data/RemoteSseA2UiTransport.kt)):** Connects over OkHttp SSE (`POST /api/v1/chef/stream` with W3C `traceparent`) to `@cmp/pocket-chef-api` and streams the strict 12-component `pocketchef/relationship-ui/v1` catalog (including dual-mode [`CulinaryNoteCard`](app/src/main/java/com/pocketchef/demo/ui/renderer/A2UiCatalogRenderer.kt)). Falls back within milliseconds to [`LocalChefAgentEngine`](app/src/main/java/com/pocketchef/demo/domain/engine/LocalChefAgentEngine.kt) on timeout, HTTP 5xx, offline state, or `Local Only` mode while preserving session memory.
3. **Earned Permanent Interface (`My Kitchen` Tab), DataStore Persistence & Closed-Loop Eval Calibration:** `My Kitchen` starts empty and grows one module at a time (`Tonight's Plan`, `Grocery List`, `On Hand`, `Weekly Spend`, `Saved Spots`, `Chef's Notes`) strictly on user consent. [`ServerConfigStore`](app/src/main/java/com/pocketchef/demo/data/ServerConfigStore.kt) persists server URL, transport mode, session ID, `RelationshipMemory`, and `AgentBehaviorPolicy` in Jetpack `DataStore` (`pocket_chef_prefs`). Per-turn micro-feedback (`Helpful` / `Coach`) on `turn_2+` and implicit signals calibrate local behavior synchronously and queue Zero-PII scrubbed events in bounded `eval_queue.jsonl` via [`RemoteEvalClient`](app/src/main/java/com/pocketchef/demo/data/RemoteEvalClient.kt).

## Monorepo Integration & Operating Docs

- **Agent Guidelines:** [`AGENTS.md`](AGENTS.md) · [`app/AGENTS.md`](app/AGENTS.md) · Root [`../../AGENTS.md`](../../AGENTS.md)
- **Gradle Convention:** Uses `id("stefs.android-app")` from `../../build-logic` and `../../gradle/libs.versions.toml` (`compileSdk = 35`, `minSdk = 28`, JVM target `17`).
- **Network Security:** Cleartext HTTP is strictly scoped to `10.0.2.2`, `127.0.0.1`, and `localhost` via [`network_security_config.xml`](app/src/main/res/xml/network_security_config.xml); HTTPS is enforced elsewhere.
- **CI Discovery:** Automatically discovered as an Android Gradle project (`gradle-apps-pocket-chef`) by [`.github/scripts/discover_projects.py`](../../.github/scripts/discover_projects.py) and built via [`.github/workflows/reusable-gradle.yml`](../../.github/workflows/reusable-gradle.yml).

## Build, Validate & Install

```bash
# Run all CI gates via monorepo validation entrypoint (from repo root):
scripts/check.sh --stack pocket-chef

# Or run directly inside apps/pocket-chef:
./gradlew :app:lintDebug :app:assembleDebug :app:testDebugUnitTest --stacktrace
adb install -r app/build/outputs/apk/debug/app-debug.apk
```
