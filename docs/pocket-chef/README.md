# Pocket Chef Research-to-Code Architecture & Traceability Index

> **Status:** Active Canonical Index  
> **Scope:** Pocket Chef Backend (`apps/pocket-chef-api/`), Web Companion, Android App (`apps/pocket-chef/`), and Zero-PII Observability (`packages/observability/`)

This index links all four Pocket Chef research and architecture specifications directly to their executable domain modules, runtime endpoints, UI surfaces, automated tests, and `mise` validation tasks — ensuring zero research findings remain "on paper only".

---

## 1. Specification & Research Documents

| Document | Core Topic | Primary Enforcement Surface |
| :--- | :--- | :--- |
| [Household Pantry Likelihood Research](./household-pantry-likelihood-research.md) | Three-tier household ingredient availability (`>80%`, `40–79%`, `<40%`), joint probability math $P(\text{all})$, choice-overload bounds, and surface-aware fridge/pantry discovery (Web photo upload / staple checklist / voice vs. Mobile camera). | `pantry-likelihood.ts`, `chef-rubric.ts`, `llm-provider.ts`, `web-client.ts` |
| [Web & Mobile Sync and Health Integrations](./web-mobile-sync-and-health-integrations.md) | 1:1 Web ↔ Mobile `RelationshipMemory` & `DeviceContext` merge semantics, meaning-before-metrics health onboarding, permission-gated Health Connect / Apple Health opt-in + one-tap disconnect, and conversational nudge chips (`explain_why`, `share_pantry`, `clarify_goal`, `connect_health`, `swap_staples`). | `models.ts`, `nl-parser.ts`, `server.ts`, `web-client.ts`, `RemoteMemoryCodec.kt`, `RemoteSseA2UiTransport.kt`, `A2UiCatalogRenderer.kt` |
| [Persona Taxonomy & 100-Point Rubric](./persona-taxonomy-and-rubric.md) | Six canonical personas covering empty-fridge, takeout-rut, sparse-kitchen, skeptical, 4-allergen hosting (`PEANUT`, `TREE_NUT`, `DAIRY`, `GLUTEN`), and mid-cook rescue scenarios, scored by an unforgiving 100-point (10 × 10) scorecard with hard disqualifiers. | `personas.ts`, `chef-rubric.ts`, `eval-cli.ts`, `mise.toml` |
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
| **6 Canonical Personas & 100-Point Rubric (`AllergenFirewall` text scan, `expectConversationalNudge`, Golden Breakfast Regression)** | [`personas.ts`](../../apps/pocket-chef-api/src/domain/personas.ts), [`chef-rubric.ts`](../../apps/pocket-chef-api/src/domain/chef-rubric.ts), [`allergen-firewall.ts`](../../apps/pocket-chef-api/src/domain/allergen-firewall.ts), [`eval-cli.ts`](../../apps/pocket-chef-api/src/eval-cli.ts) | [`chef-rubric.test.ts`](../../apps/pocket-chef-api/src/domain/chef-rubric.test.ts), `mise run eval:pocket-chef`, `mise run eval:pocket-chef:live` |
| **Datadog APM Waterfall Spans, 11 Metrics, 4 Correlated Zero-PII Logs, `repair_passes` & `health_connected`** | [`eval-store.ts`](../../apps/pocket-chef-api/src/eval-store.ts), [`llm-provider.ts`](../../apps/pocket-chef-api/src/llm-provider.ts), [`server.ts`](../../apps/pocket-chef-api/src/server.ts), [`packages/observability/src/index.ts`](../../packages/observability/src/index.ts) | [`server.test.ts`](../../apps/pocket-chef-api/src/server.test.ts), [`packages/observability/src/index.test.ts`](../../packages/observability/src/index.test.ts) |

---

## 3. Local Validation & Evaluation Tasks (`mise.toml`)

```bash
# Deterministic offline rubric + 6-persona fixtures + golden breakfast regression
mise run eval:pocket-chef

# Live 6-persona Gemini + Datadog APM/Metrics/Logs verification against a running server
mise run eval:pocket-chef:live

# Full Pocket Chef API stack gate (lint, typecheck, build, unit tests, deterministic eval)
mise run validate:pocket-chef

# Android unit tests (including ADR-007 domain purity, DeviceContext codec, and fetchSession sync)
cd apps/pocket-chef && ./gradlew :app:testDebugUnitTest --no-daemon

# Documentation & toolchain parity governance checks
node scripts/docs-check.mjs --check && node scripts/check-toolchain-parity.mjs
```
