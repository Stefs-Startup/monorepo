# `pocket-chef` Engineering Constitution (Android Kotlin / Jetpack Compose App)

## 1. Source of Truth Split (`GitHub` vs. `Linear` vs. `Google Drive`)

- **GitHub Monorepo (`apps/pocket-chef`)**: Kotlin source, Gradle build, pure functional domain engine tests, WCAG 2.2 AA contrast audit, architecture decisions, and local dev instructions.
- **Linear (`STE`)**: Milestones and plain-language execution issues (no story points).
- **Google Drive (`01 — Active Projects / Pocket Chef — Food Super App`)**: Living 90/10 brief (`01 — Brief & Launch Checklist.md`), sub-150-word weekly KPI & dogfood log (`02 — Weekly Log & User Signal.md`), and archived pre-build charter/spec docs in `Reference/`. Never duplicate ticket lists into Drive.

## 2. Pure Functional Core & Edge-to-Edge Compose (`ADR-007`)

- Keep all A2UI v1.0 wire reduction (`A2UiSurfaceStore`, `JsonPointerStore`), natural-language fact parsing (`ChefNaturalLanguageParser`), 8-allergen deterministic filtering and wire auditing (`AllergenFirewall`), Zero-PII eval scrubbing (`ZeroPiiScrubber`), RFC-0006 takeout companion models (`TakeoutCompanionModels`), and open-ended conversational state reduction (`LocalChefAgentEngine`) pure and stateless under `domain/`, with **0 `android.*` or `androidx.*` imports** (enforced by automated unit test).
- Single-Activity Jetpack Compose Material 3 UI (`MainActivity` + `PocketChefApp` + `A2UiCatalogRenderer`) rendering exclusively from the strict 12-component `pocketchef/relationship-ui/v1` catalog (including `CulinaryNoteCard` in `single` and `collection` modes), `enableEdgeToEdge()`, `minSdk = 28`, `targetSdk = 35`.
- Remote transport (`RemoteSseA2UiTransport` + `SwitchableChefTransport`) connects over OkHttp SSE to `@cmp/pocket-chef-api` (`POST /api/v1/chef/stream` with W3C `traceparent`), falls back to `LocalChefAgentEngine` on timeout/5xx/offline, persists session/memory/policy via Jetpack `DataStore` (`pocket_chef_prefs`), and queues scrubbed feedback/signals in bounded `eval_queue.jsonl` (`<= 500` lines / `<= 512 KB`).

## 3. Convention Plugin, Isolation, Security & Accessibility

- Applies `id("stefs.android-app")` from `../../build-logic` (`compileSdk = 35`, `minSdk = 28`, `targetSdk = 35`, Compose enabled, `lint { abortOnError = true }`) and consumes shared `../../gradle/libs.versions.toml` (`versionCode = 4`, `versionName = "0.4.0-demo"`).
- Standalone Gradle build: keep `apps/pocket-chef` free of any `package.json` or `catalog-info.yaml` so root `pnpm` never treats it as a JS workspace package.
- Cleartext HTTP is strictly scoped via `res/xml/network_security_config.xml` to `10.0.2.2`, `127.0.0.1`, and `localhost`; HTTPS is enforced for all other hosts.
- Color tokens in [`PocketChefTheme.kt`](app/src/main/java/com/pocketchef/demo/ui/theme/PocketChefTheme.kt) are audited deterministically in [`ColorContrastAuditTest.kt`](app/src/test/java/com/pocketchef/demo/ColorContrastAuditTest.kt) (`>= 4.5:1` WCAG 2.2 AA across Light and Dark themes) with `>= 48.dp` interactive touch targets. Maintain Zero-PII discipline and keep hard 8-allergen filtering (`PEANUT`, `TREE_NUT`, `DAIRY`, `GLUTEN`, `SHELLFISH`, `EGG`, `SOY`, `SESAME`) deterministic inside `AllergenFirewall`.

## 4. Verification Gate

All changes to `apps/pocket-chef` must pass CI-parity gates from the monorepo root or module directory before push:

```bash
# Monorepo root (Gate 1–3 CI parity):
scripts/check.sh --stack pocket-chef

# Or inside apps/pocket-chef:
./gradlew :app:lintDebug --stacktrace
./gradlew :app:assembleDebug --stacktrace
./gradlew :app:testDebugUnitTest --stacktrace
```
