# Pocket Chef — Android Demo (`apps/pocket-chef`)

An isolated Jetpack Compose Material 3 Android demo demonstrating how a personalized food super-app resolves the three foundational problems without rigid templates:

1. **What the user even wants (Cold-Start Discovery):** [`AdaptiveIntakeFlow`](app/src/main/java/com/pocketchef/demo/ui/onboarding/AdaptiveIntakeFlow.kt) runs a 3-beat zero-typing intake that feeds a 6-axis continuous `IntentVector` (`Cook`, `Dine Out`, `Budget`, `Household`, `Zero Waste`, `Horizon`) with a live Confidence meter.
2. **What the app should even present (Surface Compilation):** [`A2UiSurfaceCompiler`](app/src/main/java/com/pocketchef/demo/domain/engine/A2UiSurfaceCompiler.kt) scores 7 typed food primitives (`intentDot + contextBoost + urgencyBoost`) within a mobile Attention Budget (`<= 4` home cards, `<= 100` cognitive weight) and detects cross-domain trade-offs (overspend recovery, perishable rescue, weeknight crunch) with zero persona `if`-statements.
3. **How architecturally it adapts and modifies intent (Stability + Two-Timescale Learning):** [`BayesianIntentEngine`](app/src/main/java/com/pocketchef/demo/domain/engine/BayesianIntentEngine.kt) separates slow `baseline` learning from fast `sessionOverlay` pivots and `contextWindow` priors, while [`WorkspaceStabilityGuard`](app/src/main/java/com/pocketchef/demo/domain/engine/WorkspaceStabilityGuard.kt) prevents UI whiplash via `0ms` `updateDataModel` data patches, `ModalBottomSheet` ephemeral surfaces, user pin locks, `Δ >= 0.12f` hysteresis, and Calm Ask-First `LayoutProposal` banners. A deterministic FoodOn [`AllergenFirewall`](app/src/main/java/com/pocketchef/demo/domain/engine/BayesianIntentEngine.kt) runs before any option renders.

## Build, Test & Install

```bash
cd apps/pocket-chef
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Inside the running app, tap the top-right **Analytics (X-Ray)** icon to inspect the live 6-axis Intent Vector, Undoable Provenance Log, Primitive Utility Scorer, Calm/Fluid toggle, and real-time `A2UI v1.0` JSON stream.
