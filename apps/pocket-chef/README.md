# Pocket Chef — Android Demo (`apps/pocket-chef`)

An isolated Jetpack Compose Material 3 Android demo in `Stefs-Startup/monorepo` solving three foundational food super-app architecture questions without persona templates:

1. **What the user even wants (Cold-Start Discovery):** [`AdaptiveIntakeFlow`](app/src/main/java/com/pocketchef/demo/ui/onboarding/AdaptiveIntakeFlow.kt) runs a 3-beat zero-typing intake that feeds a continuous 6-axis `IntentVector` (`Cook`, `Dine Out`, `Budget`, `Household`, `Zero Waste`, `Horizon`) with a live confidence score.
2. **What the app should even present (Surface Compilation):** [`A2UiSurfaceCompiler`](app/src/main/java/com/pocketchef/demo/domain/engine/A2UiSurfaceCompiler.kt) scores 7 typed food primitives (`intentDot + contextBoost + urgencyBoost`) within a 100-unit mobile attention budget (`<= 4` home cards, `<= 1` cross-domain `TradeoffNudgeBanner`) with zero persona `if`-branches.
3. **How it adapts & modifies intent safely:** [`BayesianIntentEngine`](app/src/main/java/com/pocketchef/demo/domain/engine/BayesianIntentEngine.kt) separates slow EMA `baseline` learning from decaying `sessionOverlay` pivots and `ContextWindow` priors, while [`WorkspaceStabilityGuard`](app/src/main/java/com/pocketchef/demo/domain/engine/WorkspaceStabilityGuard.kt) prevents UI whiplash (`0ms` `updateDataModel` patches, `ModalBottomSheet` ephemeral surfaces, pin locks, `Δ >= 0.12f` hysteresis, Calm Ask-First `LayoutProposal` banners). FoodOn [`AllergenFirewall`](app/src/main/java/com/pocketchef/demo/domain/engine/BayesianIntentEngine.kt) filters every candidate deterministically before rendering.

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

Inside the running app, tap **Persona** (top-right) to inspect cold start vs. seeded routines through the identical compiler, or tap the **Analytics (X-Ray)** icon to inspect the live 6-axis `IntentVector`, Undoable Provenance Log, Primitive Utility Scorer, Calm/Fluid toggle, and `A2UI` JSON stream.
