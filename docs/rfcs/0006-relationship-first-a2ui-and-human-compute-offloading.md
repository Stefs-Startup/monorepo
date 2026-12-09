# RFC-0006: Relationship-First A2UI & Offloading Human Compute in a Flexible Super App

- **Status:** `Exploring`
- **Date:** 2026-12-08
- **Authors:** Stefan + Antigravity
- **Related:** [`apps/pocket-chef/`](../../apps/pocket-chef/README.md), [`apps/pocket-chef-api/`](../../apps/pocket-chef-api/README.md), [`RFC-0003`](./0003-contract-first-apis-and-e2e-type-safety.md), [`RFC-0004`](./0004-zero-pii-production-observability-and-slos.md), [`05-sota-agentic-memory-and-iteration-harness.md`](../software-factory/05-sota-agentic-memory-and-iteration-harness.md)

---

## 1. The Core Problem: Why "Human Compute" Apps Fail Everyone

Daily food decisions — what to cook, what is about to spoil, what to buy, where to eat with friends, how much is left in the weekly budget, how to nail a tricky sauce, and how to keep allergies safe — represent one of the highest-frequency **human compute** loads in everyday life.

Existing food software fails to offload this compute for three structural reasons:

1. **Persona Lock-In & Rigid Templates:** Products pick one narrow user archetype and force everyone into that schema. A grocery/meal-prep app assumes you cook 5 nights a week; a restaurant discovery app ignores your fridge and budget; a recipe app ignores your allergies, time, and pantry.
2. **Form-Heavy Day-1 Interrogation:** Traditional onboarding dumps 8–15 upfront preference screens on a user before delivering any value. Worse, AI-wrapped apps often **prefill unconfident guesses** (synthetic budgets, generic pantry staples, or internal confidence meters like `"Confidence %"` / `"Attention /100"`), which immediately breaks trust.
3. **The "Scripted Chat" Trap:** Replacing forms with a rigid multi-beat chatbot script (e.g., a fixed 4-question intake wizard) still feels robotic, repeats or forces irrelevant questions, and fails to meet the user at their actual moment of need — whether that is a 5:45pm weeknight panic, a Saturday *cacio e pepe* technique question, or picking a lively taco spot under \$25/pp.

**Research Thesis:** To build a flexible "super app" that offloads human compute for *anyone*, the interface itself must evolve from a static, pre-templated dashboard into a **relationship-first, agent-streamed workspace** that starts empty, learns in approachable stages, respects conversational restraint, and earns every permanent UI module.

---

## 2. Hypothesis & Tested Architecture

We formulated and prototyped five interlocking hypotheses in **Pocket Chef** (`apps/pocket-chef` Android + `apps/pocket-chef-api` Node/TypeScript SSE server):

### H1 — Blank-Slate Start & Earned UI Permanence (`Empty` -> `Ephemeral` -> `Graduated`)
- **Hypothesis:** Starting with **zero prefilled user records** and an empty permanent workspace (`My Kitchen` rendering `EmptyKitchenCard`) eliminates false-assumption friction. Ephemeral UI cards appear inline inside conversation (`Chef` tab) only when relevant; a card promotes ("graduates") to `My Kitchen` **only** when a recurring need proves useful and the user explicitly accepts a `GraduationOfferCard`. Declining an offer (`declinedOffers`) is honored permanently for that module.
- **Contrast with Status Quo:** Instead of showing 6 empty/mocked tabs on Day 1, a busy parent organically grows `Tonight's Plan` + `Grocery List`, a social diner grows `Saved Spots` + `Weekly Spend`, and a weekend cook grows `Chef's Notes` — all from the exact same app binary.

### H2 — Bounded Streamed UI Primitives (A2UI v1.0 over SSE)
- **Hypothesis:** Rather than letting an LLM generate arbitrary HTML/UI code (brittle, inaccessible, unsafe) or hardcoding fixed screens, the agent should stream declarative **A2UI v1.0** envelopes (`createSurface`, `updateComponents`, `updateDataModel`, `deleteSurface`) over Server-Sent Events (`text/event-stream`), constrained to a strict **12-component native catalog** (`pocketchef/relationship-ui/v1`).
- **Key Primitive:** Separating component structure (`updateComponents` adjacency list rooted at `"root"`) from state (`updateDataModel` via RFC 6901 JSON Pointers `{"@path": "/..."}`) lets interactive controls (toggling a cooking step or checking a grocery item) patch data with **zero component-tree rebuilds**.

### H3 — Conversational Restraint & Open-Ended Culinary Craft
- **Hypothesis:** A personal chef builds trust by being **helpful first, curious second, and never overbearing**:
  - **No scripted intake beats:** Retire fixed onboarding state machines in favor of open-ended coaching across *all* of food (culinary technique/science via `CulinaryNoteCard`, hosting, fridge rescue, dining out, spend, or casual skeptical browsing).
  - **Hard pacing invariants:** `<= 1` follow-up question (`?`) per turn (`0` when calibrated or when a direct craft answer suffices), `0` repeated questions on already-asked or answered `askedTopics`, `0` graduation offers on Turn 0 or Turn 1, and `<= 3–5` topic-specific `QuickReplies`.

### H4 — Deterministic Safety & Privacy Firewalls Around Probabilistic Models
- **Hypothesis:** Probabilistic LLMs can propose UI and culinary guidance, but safety-critical and privacy-critical guarantees must remain **100% deterministic**:
  - **Two-Stage `AllergenFirewall` (8 allergens: `PEANUT`, `TREE_NUT`, `DAIRY`, `GLUTEN`, `SHELLFISH`, `EGG`, `SOY`, `SESAME`):** Filters candidates pre-ranking *and* scans every serialized A2UI envelope before SSE emission (with a clause-bounded negation window so `"peanut-free"` confirmations pass while hidden synonyms like `satay`, `tahini`, `aioli`, `tamari`, or `ghee` are blocked and replaced with a safe fallback).
  - **Zero-PII Observability (`@cmp/observability`):** Pseudonymizes session IDs and scrubs emails, `Bearer`/`ya29.` tokens, JWTs, and API keys before any trace, log, disk append (`eval_queue.jsonl`), or dataset export.

### H5 — Closed-Loop Behavioral Calibration (`<eval_loop_calibration>`)
- **Hypothesis:** Capturing lightweight per-turn micro-feedback (`Helpful` / `Coach` + structured tags: `felt_scripted`, `generic_question`, `overbearing`, `assumed_too_much`, `not_actionable`, `missed_allergy`) plus implicit behavioral signals (`graduation_accepted/declined`, `spot_vetoed`, `fact_forgotten`, `wire_error`) can synchronously calibrate `AgentBehaviorPolicy` on the **immediately following turn (`turn_N+1`)** without waiting for model fine-tuning or server restarts.

---

## 3. Prototype Evolution & Epistemic Ledger (What Is Verified vs. Unproven)

Across three rapid iterations on branch `feat/pocket-chef-android-demo`:

| Iteration | Core Focus | Key Outcome & Learning |
|---|---|---|
| **v0.1.0** | Initial Android A2UI + Food Graph demo | Proved pure-Kotlin `domain/` + Compose A2UI rendering feasibility, but **failed the core experience feel**: prefilled internal telemetry (`"Attention /100"`, `"Confidence %"`) and form-heavy assumptions felt robotic. |
| **v0.2.0** (`1e8ffc4`) | Relationship-first blank slate + `AllergenFirewall` + `GraduationOfferCard` | Proved Day-1 zero-prefill (`EmptyKitchenCard`), `updateDataModel`-only delta patches, and `My Kitchen` graduation/removal. **Failed the conversational feel**: the 4-beat `SpeedDateStage` still felt like a scripted intake quiz. |
| **v0.3.0** (`dc0c643`) | Open-ended SSE server (`@cmp/pocket-chef-api`), `CulinaryNoteCard`, retired `SpeedDateStage`, closed-loop evals | Implemented live OkHttp SSE + `DataStore` persistence, `OpenEndedCoachEngine`, multi-provider LLM streaming + fallback, 8-allergen two-stage firewall, Zero-PII offline `eval_queue.jsonl`, and synchronous `AgentBehaviorPolicy` calibration. |

### What Is Verified Today (Automated Gates at `dc0c643`)
- **`@cmp/pocket-chef-api` (`12/12` tests passing):** Verified open-ended culinary craft (`CulinaryNoteCard` + `CHEF_NOTES`), non-repeating `askedTopics`, Turn-1 graduation restraint, 8-allergen firewall blocking mocked LLM leaks, synchronous `<eval_loop_calibration>` on `turn_N+1`, Zero-PII scrubbing in `/api/v1/evals/export`, and mocked Gemini/OpenAI/Anthropic SSE streaming + fallback.
- **`apps/pocket-chef` (`20/20` unit tests + `:app:lintDebug` + `:app:assembleDebug` passing):** Verified `MockWebServer` SSE streaming + `503`/timeout offline fallback, `DataStore` corrupt-JSON recovery, Zero-PII `eval_queue.jsonl` queueing/flush, WCAG `>= 4.5:1` contrast (`ColorContrastAuditTest`), and ADR-007 `0`-`android.*`-import purity in `domain/`.
- **Monorepo Health:** `pnpm verify:slice` (`4/4`), `pnpm arch:check`, `pnpm -r typecheck && pnpm -r test` (`108/108`), `.github/scripts` discovery (`9/9`), and `docs-check.mjs` all pass.

### What Remains Unproven (Explicitly Not Yet Verified)
1. **Live Multi-Provider LLM Quality:** No `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` was present in the build VM; LLM streaming and malformed-output failover were tested via deterministic mock SSE servers, not live model endpoints.
2. **Multi-Persona Experiential `/swarm` Evaluation:** A 4-persona live SSE experiential evaluation (craft cook, exhausted parent, social diner, skeptical newcomer + live-frame Android decoding) was designed for v0.3.0 but deferred when `dc0c643` was pushed early.
3. **Physical Device & Longitudinal Human Retention:** On-device APK interaction (`PocketChef-demo-v0.3.0.apk`) and Day 1 -> Day 30 retention / graduation rates with real users remain untested.

---

## 4. Issues Encountered Along the Way

### Product & Experience Issues
1. **The "Disguised Form" Anti-Pattern:** Even inside a chat UI, a fixed 4-step `SpeedDateStage` (`BEAT_1_RHYTHM` -> `BEAT_4_ANCHOR`) immediately triggers user fatigue ("why is it following a script?"). Users want to jump straight into whatever food problem or curiosity they have *right now* and let the profile emerge as a side effect.
2. **Premature UI Graduation:** Proposing `GraduationOfferCard` on Turn 1 or re-proposing a declined module makes the agent feel pushy. Graduation must feel like a thoughtful offer after repeated utility, never a funnel.
3. **Internal Telemetry Leakage:** Exposing agent internals (`Confidence %`, `6-Axis Intent Vector`, `/plan/week`) in consumer copy breaks immersion and increases cognitive load — the exact opposite of offloading human compute.

### Technical & Engineering Issues
4. **Cross-Language Wire Contract Drift (TypeScript <-> Kotlin):** Keeping 12 A2UI components, 19+ client actions (e.g., `recipe.start` vs. `recipe.pick`), `RelationshipMemoryDto` JSON keys, and `AgentBehaviorPolicy` fields aligned across `apps/pocket-chef-api` and `apps/pocket-chef` required explicit cross-agent contract synchronization. Without a shared schema generator, drift is a recurring risk.
5. **Negation-Safe Allergen Filtering:** Naive substring checks block helpful safety confirmations (`"Locked out peanut & sesame — here is a peanut-free skillet"`), while naive allowlists miss hidden culinary synonyms (`satay`, `tahini`, `aioli`, `tamari`, `ghee`). A clause-bounded negation window paired with an explicit 8-allergen synonym lexicon resolved both failure modes.
6. **Offline Mobile Eval Continuity:** Mobile clients frequently lose connectivity between turns or run without a configured server. Dropping feedback loses the highest-signal training data, so we added a bounded (`<= 500` lines / `<= 512 KB`) Zero-PII `eval_queue.jsonl` with atomic temp+rename rewrites and exponential backoff, while still applying `AgentBehaviorPolicy` locally on `turn_N+1`.
7. **Monorepo & Toolchain Friction:**
   - **Workspace Discovery:** Keeping an Android Gradle app (`apps/pocket-chef`, excluded from pnpm) alongside a root-workspace Node API (`apps/pocket-chef-api`, no nested lockfile) requires strict adherence to `pnpm-workspace.yaml` and `AGENTS.md`/`README.md` slice rules so CI discovery (`discover_projects.py`) stays green.
   - **VM Environment Quirks:** Maven Central HTTP `429` rate-limiting required a GCS mirror fallback in `apps/pocket-chef/settings.gradle.kts`; NixOS `turbo` `Exec format error` required running `pnpm -r` directly in the VM; and modifying `scripts/check.sh` caused Lefthook pre-push to invoke unrelated stacks (`kmp`, `turbo`), requiring `LEFTHOOK=0` after verifying our changed stacks directly.

---

## 5. Generalizing to a "Human Compute Offloading" Super App (Research Agenda)

Food is an ideal proving ground because it sits at the intersection of **safety** (allergies), **finance** (budget/spend), **time** (6pm panic), **logistics** (groceries/pantry), **social life** (dining out), and **craft/joy** (cooking). However, the underlying pattern is domain-agnostic and points toward a general architecture for offloading human compute across life domains (health, personal finance, home/family logistics, travel):

1. **Relationship Memory Graph (`explicit`, `inspectable`, `forgettable`):** Never prefill; every stored fact carries provenance and can be forgotten in one tap (`forgetFact`).
2. **Domain-Scoped A2UI Catalogs:** Small, high-craft native component catalogs (`10–15` primitives per domain) streamed over SSE with `@path` data binding so interfaces assemble *just-in-time* around the user's intent.
3. **Consent-Gated Surface Graduation:** Ephemeral conversational cards graduate into a calm, personal workspace (`My Space`) only when earned and accepted.
4. **Deterministic Guardrails Wrapping Probabilistic Reasoning:** Safety, privacy (Zero-PII), and wire validity are enforced in pure functional domain code, never left to prompt compliance alone.
5. **Synchronous Closed-Loop Eval Calibration:** User coaching (`Helpful` / `Coach` tags) and implicit friction signals continuously tune agent pacing, question budget, and proactivity.

### Open Research Questions
- **RQ1 (Live LLM vs. Deterministic Coach):** With real LLM inference enabled (`GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`), does `<eval_loop_calibration>` reliably eliminate scriptedness and overbearing behavior across diverse personas (`>= 4/5` on experiential rubrics)?
- **RQ2 (Optimal Graduation Thresholds):** What combination of turn depth, repeat intent, and explicit consent maximizes long-term `My Kitchen` retention without increasing `graduation_declined` rates?
- **RQ3 (Shared Schema Single Source of Truth):** Should A2UI catalogs, `RelationshipMemoryDto`, and eval schemas move to a shared JSON Schema / OpenAPI generator (extending [`RFC-0003`](./0003-contract-first-apis-and-e2e-type-safety.md)) to eliminate manual TS <-> Kotlin synchronization?
- **RQ4 (Multi-Domain Composition):** When a second human-compute domain (e.g., personal finance or family scheduling) shares the same super-app shell, how do multiple domain agents share a single unified `My Space` without re-creating a cluttered portal?

---

## 6. Triggers to Promote to an ADR / Next Experiments

- [ ] Run the **4-persona `/swarm` live experiential E2E evaluation** against `apps/pocket-chef-api` (both fallback and live LLM key) and record scores in `02 — Weekly Log & User Signal`.
- [ ] Run **physical Android device testing** (`PocketChef-demo-v0.3.0.apk` connected to a live `apps/pocket-chef-api` instance) and collect real user feedback tags from `/api/v1/evals/export`.
- [ ] Formalize **shared A2UI v1.0 schema codegen** (TS + Kotlin) if a second client (Web/KMP) or a second human-compute domain is introduced.
