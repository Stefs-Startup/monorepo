# Pocket Chef — Relationship UI & A2UI v1.0 Demo (`apps/pocket-chef`)

An isolated Jetpack Compose Material 3 Android app in `Stefs-Startup/monorepo` built around a **human-agent relationship model** and genuine **A2UI v1.0 JSONL UI streaming** — starting on a 100% blank slate with zero upfront forms or prefilled guesses:

1. **Zero-Prefill Day 1 Conversation (`Chef` Tab):** Launches straight into conversation inside [`PocketChefApp`](app/src/main/java/com/pocketchef/demo/ui/PocketChefApp.kt). The agent asks focused questions, reflects back only facts you explicitly shared ([`ChefNaturalLanguageParser`](app/src/main/java/com/pocketchef/demo/domain/engine/ChefNaturalLanguageParser.kt)), and filters recipes and restaurants through deterministic [`AllergenFirewall`](app/src/main/java/com/pocketchef/demo/domain/engine/AllergenFirewall.kt).
2. **Real A2UI v1.0 JSONL Streaming ([`domain/a2ui`](app/src/main/java/com/pocketchef/demo/domain/a2ui/A2UiProtocol.kt)):** [`LocalChefAgentTransport`](app/src/main/java/com/pocketchef/demo/data/LocalChefAgentTransport.kt) streams spec-compliant `"version": "1.0"` envelopes (`createSurface`, `updateComponents` adjacency lists rooted at `"root"`, `updateDataModel` RFC 6901 JSON Pointer patches, and `deleteSurface`). [`A2UiSurfaceStore`](app/src/main/java/com/pocketchef/demo/domain/a2ui/A2UiSurfaceStore.kt) + [`JsonPointerStore`](app/src/main/java/com/pocketchef/demo/domain/a2ui/JsonPointerStore.kt) bind dynamic `{"@path": "/..."}` properties so [`A2UiSurfaceView`](app/src/main/java/com/pocketchef/demo/ui/renderer/A2UiCatalogRenderer.kt) renders exclusively from the decoded stream.
3. **Earned Permanent Interface (`My Kitchen` Tab) & 60s Speed Date:** `My Kitchen` starts empty and grows one module at a time (`Tonight's Plan`, `Grocery List`, `On Hand`, `Weekly Spend`, `Saved Spots`) strictly when you accept a `GraduationOfferCard`. Includes a 4-beat conversational **Speed Date**, two animated playback stories in the `⋮` menu, an editable **What Chef Knows About You** memory sheet, and a hidden **A2UI Stream X-Ray** developer inspector.

## Monorepo Integration & Operating Docs

- **Agent Guidelines:** [`AGENTS.md`](AGENTS.md) · [`app/AGENTS.md`](app/AGENTS.md) · Root [`../../AGENTS.md`](../../AGENTS.md)
- **Gradle Convention:** Uses `id("stefs.android-app")` from `../../build-logic` and `../../gradle/libs.versions.toml` (`compileSdk = 35`, `minSdk = 28`, JVM target `17`).
- **CI Discovery:** Automatically discovered as an Android Gradle project (`gradle-apps-pocket-chef`) by [`.github/scripts/discover_projects.py`](../../.github/scripts/discover_projects.py) and built via [`.github/workflows/reusable-gradle.yml`](../../.github/workflows/reusable-gradle.yml).
- **Google Drive Workspace (`01 — Active Projects / Pocket Chef — Food Super App`):**
  - [Project Drive Folder](https://drive.google.com/drive/folders/1lAoi415yKeNrdnblQ2vk9NoIHQypxAqs)
  - [01 — Brief & Launch Checklist](https://docs.google.com/document/d/1YoEsTxClx-iTJW_5kAUEOr-JoqMo0PgklTSOxYpfQGw/edit)
  - [02 — Weekly Log & User Signal](https://docs.google.com/document/d/1BD6dHK6s2g-CRVmaLM602uUxmGQ9M_Ok_UbSY-ixppo/edit)

## Build, Validate & Install

```bash
# Run all CI gates via monorepo validation entrypoint (from repo root):
scripts/check.sh --stack pocket-chef

# Or run directly inside apps/pocket-chef:
./gradlew :app:lintDebug :app:assembleDebug :app:testDebugUnitTest --stacktrace
adb install -r app/build/outputs/apk/debug/app-debug.apk
```
