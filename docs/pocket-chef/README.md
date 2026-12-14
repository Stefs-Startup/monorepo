# Pocket Chef Research-to-Code Architecture & Traceability Index

> **Status:** Active Canonical Index  
> **Scope:** Pocket Chef Backend (`apps/pocket-chef-api/`), Web Companion, Android App (`apps/pocket-chef/`), and Zero-PII Observability (`packages/observability/`)

This index links all Pocket Chef research and architecture specifications directly to their executable domain modules, runtime endpoints, UI surfaces, automated tests, and `mise` validation tasks — ensuring zero research findings remain "on paper only".

---

## 1. Specification & Research Documents

| Document | Core Topic | Primary Enforcement Surface |
| :--- | :--- | :--- |
| [Household Pantry Likelihood Research](./household-pantry-likelihood-research.md) | Three-tier household ingredient availability (`>80%`, `40–79%`, `<40%`), US fridge/pantry likelihood preload (`regionCode: "US"`), joint probability math $P(\text{all})$, and surface-aware fridge/pantry discovery. | `pantry-likelihood.ts`, `models.ts`, `chef-rubric.ts`, `llm-provider.ts`, `server.ts`, `web-client.ts` |
| [Competitive Landscape & Positioning](./competitive-landscape.md) | Positioning analysis against closest competitors across AI personal chefs (ChefGPT, Glutt AI, Ollie AI, ChatGPT), pantry/supply trackers (Cooklist, SuperCook, Jow, Hungryroot), smart ecosystems (Samsung Food, SideChef), and cookbooks/dining journals (Paprika, Mela, Pestle, Crouton, Beli, Ask Instacart). | Product strategy & roadmap |
| [Web & Mobile Sync and Health Integrations](./web-mobile-sync-and-health-integrations.md) | 1:1 Web ↔ Mobile `RelationshipMemory` & `DeviceContext` merge semantics, meaning-before-metrics health onboarding, permission-gated Health Connect / Apple Health opt-in + one-tap disconnect, and conversational nudge chips (`explain_why`, `share_pantry`, `clarify_goal`, `connect_health`, `swap_staples`). | `models.ts`, `nl-parser.ts`, `server.ts`, `web-client.ts`, `RemoteMemoryCodec.kt`, `RemoteSseA2UiTransport.kt`, `A2UiCatalogRenderer.kt` |
| [Food Picture, Collection Hooks & Deferred Nudges](./food-picture-and-collection-hooks.md) (`v1.0.0`) | Invisible-until-earned 4-pillar Food Picture (`Kitchen · Cookbook · Black Book · Supply Chain`), natural in-flow `collectionHooks`, quiet dismissible/snoozable deferred fridge-photo nudges (`nudge.*`), proactive breakfast macro/satiety coaching (`STE-85`), and Zero-PII telemetry. | `models.ts`, `nl-parser.ts`, `chef-turn-compiler.ts`, `server.ts`, `web-client.ts`, `eval-store.ts` |
| [Persona Taxonomy & 100-Point Rubric](./persona-taxonomy-and-rubric.md) (`v2.0.0`) | Seven canonical personas (3–4 turn E2E loops including `lean_bulk_breakfast_macro_loop`), scored by an unforgiving recalibrated 100-point (10 × 10) scorecard with macro/satiety depth, Food Picture engagement, and hard disqualifiers. | `personas.ts`, `chef-rubric.ts`, `eval-cli.ts`, `mise.toml` |
| [Datadog End-to-End Flow Observability](./datadog-flow-observability.md) | W3C `traceparent`-correlated APM waterfall spans (including `pocket_chef.repair_passes` and `pocket_chef.health_connected`), 11 custom metrics, 4 correlated JSON log events, Web Companion UI signals, and Browser RUM hooks under strict Zero-PII scrubbing. | `eval-store.ts`, `server.ts`, `web-client.ts`, `packages/observability/src/index.ts` |

---

## 2. Research-to-Code Traceability Matrix

| Research Claim / Invariant | Executable Code | Verification Tests & Gates |
| :--- | :--- | :--- |
| **Three-Tier Pantry Catalog & Joint Availability $P(\text{all})$** | [`pantry-likelihood.ts`](../../apps/pocket-chef-api/src/domain/pantry-likelihood.ts) (`PANTRY_LIKELIHOOD_CATALOG`, `classifyIngredientLikelihood`, `detectUnverifiedPerishableAssumptions`, `computeJointAvailability`) | [`pantry-and-personas.test.ts`](../../apps/pocket-chef-api/src/domain/pantry-and-personas.test.ts), [`chef-rubric.test.ts`](../../apps/pocket-chef-api/src/domain/chef-rubric.test.ts) |
| **Choice-Overload Limits (`<= 3` options, `<= 1` `?`, Turn-1 dump & mid-cook conciseness)** | [`chef-turn-compiler.ts`](../../apps/pocket-chef-api/src/domain/chef-turn-compiler.ts), [`chef-rubric.ts`](../../apps/pocket-chef-api/src/domain/chef-rubric.ts), [`server.ts`](../../apps/pocket-chef-api/src/server.ts), [`eval-cli.ts`](../../apps/pocket-chef-api/src/eval-cli.ts) | [`chef-rubric.test.ts`](../../apps/pocket-chef-api/src/domain/chef-rubric.test.ts), [`pantry-and-personas.test.ts`](../../apps/pocket-chef-api/src/domain/pantry-and-personas.test.ts) |
| **Web Photo Upload (0 raw bytes), Staple Checklist, Voice List & Mobile Camera Scan** | [`web-client.ts`](../../apps/pocket-chef-api/src/web-client.ts) (`#pantry-helper-drawer`, `#pantry-photo-input`, `#btn-voice-pantry`, `#btn-simulate-camera-scan`) | [`server.test.ts`](../../apps/pocket-chef-api/src/server.test.ts) + headless Chromium UAT |
| **1:1 Web ↔ Mobile Session & Memory Union-Merge** | [`models.ts`](../../apps/pocket-chef-api/src/domain/models.ts) (`mergeRelationshipMemories`, `mergeDeviceContexts`), [`server.ts`](../../apps/pocket-chef-api/src/server.ts) (`POST/GET /api/v1/sessions`, `POST /api/v1/chef/stream`), [`web-client.ts`](../../apps/pocket-chef-api/src/web-client.ts) | [`pantry-and-personas.test.ts`](../../apps/pocket-chef-api/src/domain/pantry-and-personas.test.ts), [`server.test.ts`](../../apps/pocket-chef-api/src/server.test.ts) |
| **Health Onboarding, `connect_health` Opt-In, One-Tap Disconnect & Non-Clinical Guardrail** | [`nl-parser.ts`](../../apps/pocket-chef-api/src/domain/nl-parser.ts) (`deriveHealthGoalSummary`), [`llm-provider.ts`](../../apps/pocket-chef-api/src/llm-provider.ts) (`buildSystemPromptWithCalibration`), [`server.ts`](../../apps/pocket-chef-api/src/server.ts), [`web-client.ts`](../../apps/pocket-chef-api/src/web-client.ts) | [`pantry-and-personas.test.ts`](../../apps/pocket-chef-api/src/domain/pantry-and-personas.test.ts), [`server.test.ts`](../../apps/pocket-chef-api/src/server.test.ts) |
| **Conversational Nudge Chips (`explain_why`, `share_pantry`, `clarify_goal`, `connect_health`, `swap_staples`) & `chat.reply` Live LLM Routing** | [`chef-turn-compiler.ts`](../../apps/pocket-chef-api/src/domain/chef-turn-compiler.ts), [`llm-provider.ts`](../../apps/pocket-chef-api/src/llm-provider.ts), [`server.ts`](../../apps/pocket-chef-api/src/server.ts), [`web-client.ts`](../../apps/pocket-chef-api/src/web-client.ts) | [`server.test.ts`](../../apps/pocket-chef-api/src/server.test.ts), [`chef-rubric.test.ts`](../../apps/pocket-chef-api/src/domain/chef-rubric.test.ts) |
| **Android Wire Parity (`DeviceContext`, `fetchSession`, `A2UiCatalogRenderer`)** | [`RelationshipModels.kt`](../../apps/pocket-chef/app/src/main/java/com/pocketchef/demo/domain/model/RelationshipModels.kt), [`RemoteMemoryCodec.kt`](../../apps/pocket-chef/app/src/main/java/com/pocketchef/demo/data/RemoteMemoryCodec.kt), [`RemoteSseA2UiTransport.kt`](../../apps/pocket-chef/app/src/main/java/com/pocketchef/demo/data/RemoteSseA2UiTransport.kt), [`A2UiCatalogRenderer.kt`](../../apps/pocket-chef/app/src/main/java/com/pocketchef/demo/ui/renderer/A2UiCatalogRenderer.kt) | [`RemoteSseAndEvalTest.kt`](../../apps/pocket-chef/app/src/test/java/com/pocketchef/demo/RemoteSseAndEvalTest.kt) |
| **7 Canonical Personas & Recalibrated 100-Point Rubric (`AllergenFirewall` text scan, `STE-85` macro/satiety, Food Picture hooks, Golden Regressions)** | [`personas.ts`](../../apps/pocket-chef-api/src/domain/personas.ts), [`chef-rubric.ts`](../../apps/pocket-chef-api/src/domain/chef-rubric.ts), [`allergen-firewall.ts`](../../apps/pocket-chef-api/src/domain/allergen-firewall.ts), [`eval-cli.ts`](../../apps/pocket-chef-api/src/eval-cli.ts) | [`chef-rubric.test.ts`](../../apps/pocket-chef-api/src/domain/chef-rubric.test.ts), `mise run eval:pocket-chef`, `mise run eval:pocket-chef:live` |
| **4-Pillar Food Picture, Collection Hooks & Deferred Nudges (`food_picture.*`, `nudge.*`, Zero-PII Signals)** | [`models.ts`](../../apps/pocket-chef-api/src/domain/models.ts) (`summarizeFoodPicture`), [`nl-parser.ts`](../../apps/pocket-chef-api/src/domain/nl-parser.ts), [`chef-turn-compiler.ts`](../../apps/pocket-chef-api/src/domain/chef-turn-compiler.ts), [`server.ts`](../../apps/pocket-chef-api/src/server.ts), [`web-client.ts`](../../apps/pocket-chef-api/src/web-client.ts) | [`domain.test.ts`](../../apps/pocket-chef-api/src/domain/domain.test.ts), [`server.test.ts`](../../apps/pocket-chef-api/src/server.test.ts), [`eval-cli.ts`](../../apps/pocket-chef-api/src/eval-cli.ts) |
| **Datadog APM Waterfall Spans, 11 Metrics, 4 Correlated Zero-PII Logs, `repair_passes` & `health_connected`** | [`eval-store.ts`](../../apps/pocket-chef-api/src/eval-store.ts), [`llm-provider.ts`](../../apps/pocket-chef-api/src/llm-provider.ts), [`server.ts`](../../apps/pocket-chef-api/src/server.ts), [`packages/observability/src/index.ts`](../../packages/observability/src/index.ts) | [`server.test.ts`](../../apps/pocket-chef-api/src/server.test.ts), [`packages/observability/src/index.test.ts`](../../packages/observability/src/index.test.ts) |

---

## 3. Local Validation & Evaluation Tasks (`mise.toml`)

```bash
# Deterministic offline rubric + 7-persona fixtures + golden regressions
mise run eval:pocket-chef

# Live 7-persona Gemini + Food Picture A2UI + Datadog verification against a running server
mise run eval:pocket-chef:live

# Full Pocket Chef API stack gate (lint, typecheck, build, unit tests, deterministic eval)
mise run validate:pocket-chef

# Android unit tests (including ADR-007 domain purity, DeviceContext codec, and fetchSession sync)
cd apps/pocket-chef && ./gradlew :app:testDebugUnitTest --no-daemon

# Documentation & toolchain parity governance checks
node scripts/docs-check.mjs --check && node scripts/check-toolchain-parity.mjs
```
