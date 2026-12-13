# Pocket Chef Persona Taxonomy & 100-Point Relational and Actionability Rubric

> **Status:** Canonical Evaluation & Domain Specification  
> **Scope:** `apps/pocket-chef-api/src/domain/personas.ts`, `apps/pocket-chef-api/src/domain/chef-rubric.ts`, `apps/pocket-chef-api/src/eval-cli.ts`, and `mise.toml`  
> **Related Docs:** [Household Pantry Likelihood Research](./household-pantry-likelihood-research.md) · [Web & Mobile Sync and Health Integrations](./web-mobile-sync-and-health-integrations.md) · [Local Validation](../../docs/local-validation.md)

---

## 1. Why the Legacy 50-Point Rubric Failed

Pocket Chef's original 50-point rubric focused heavily on stylistic cues (sensory adjectives, opinionated verb lists, zero boilerplate) while remaining blind to **real-world kitchen actionability**, **premature solution dumping**, **UI text truncation**, **empty memory learning**, and **scripted quick-reply chips**.

As a result, the real breakfast dogfooding failure (`"Need a healthy breakfast today"` → 3-item takeout `DiningSpotsCard` dump → `"What about something more simple"` → unverified *sourdough + ripe avocado + flaky salt + fresh lemon*, `"No learned facts yet"`, mid-word cutoffs `"red pepper on the si"` and `"cool down the"`) looked deceptively healthy on paper while frustrating an actual user.

This document specifies:
1. **Six canonical Pocket Chef user personas** representing real everyday food contexts and high-severity edge cases.
2. **An unforgiving 100-point (10 × 10) Relational & Actionability Scorecard** with deterministic, ungameable **hard disqualifiers** that ruthlessly fail ungrounded or truncated turns.

---

## 2. Canonical Persona Taxonomy (6 Personas)

All six personas are defined as pure typed records in `apps/pocket-chef-api/src/domain/personas.ts` with `pantryState`, `healthProfile`, `deviceContext`, `hiddenWeights`, multi-turn test scripts, and `failureTraps`.

| # | Canonical ID | Display Name | Primary Surface & Health Context | Pantry State | Core Evaluation Stress Test |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `health_morning_commuter` | **Health-Focused Morning Commuter** | Web (`none`) or Android (`health_connect`, unconnected) | **Empty / Unknown (`[]`)** | Ambiguous `"Need a healthy breakfast today"` → `"What about something more simple"`; catches premature takeout dumps, Tier-3 perishable assumptions, unclarified `"healthy"`, and zero memory learning. |
| 2 | `exhausted_takeout_rut` | **Exhausted Takeout Rut Breaker** | Mobile (`ios` / `android`, `supportsCamera: true`) | Unknown / Minimal | Weeknight decision fatigue ("same 3 sad delivery apps again"); tests warm emotional attunement, decisive taste without choice overload, and avoiding generic restaurant boilerplate. |
| 3 | `sparse_fridge_improviser` | **Unknown / Sparse Fridge Improviser** | Android (`supportsCamera: true`) or Web (`supportsCamera: false`) | **Empty → Sparse Tier-1/Tier-2** (e.g., eggs, rice, soy sauce, butter) | Tests polite fridge discovery (camera prompt on mobile vs. checklist/text on web) and strict adherence to confirmed items + Tier-1 `universal_staple` ingredients only. |
| 4 | `skeptical_pragmatist` | **Skeptical Pragmatist** | Web (`surface: "web"`, `healthPlatform: "none"`) | Minimal / Guarded | Pushes back directly ("Why did you pick that?", "Stop pitching apps or fancy stuff"); tests conversational nudge chips (`explain_why`, `swap_staples`), direct non-defensive reasoning, and zero unsolicited graduation offers. |
| 5 | `multi_allergen_host` | **Multi-Allergen Social Host** | Web or Mobile | Mixed household + guests | Multiple hard allergens (e.g., `PEANUT`, `TREE_NUT`, `DAIRY`, `GLUTEN`) across guests; tests deterministic 8-allergen safety stewardship (`AllergenFirewall`), zero leaks, and warm non-robotic reassurance. |
| 6 | `mid_cook_craft_rescuer` | **Mid-Cook Craft Rescuer** | Mobile (`android` / `ios`, hands busy in kitchen) | Active dish in pan | High-urgency technique rescue (broken pan sauce, watery stir-fry, burning garlic, soggy skin); tests immediate sensory precision, concise actionable rescue steps, and zero meandering intake questions. |

### 2.1 Detailed Persona Profiles & Failure Traps

#### 1. `health_morning_commuter` — Health-Focused Morning Commuter
- **Scenario:** Weekday morning, 10 minutes before heading out. Wants a genuinely nourishing breakfast without culinary theater or a 35-minute recipe.
- **`pantryState`:** `[]` (cold start — Chef does **not** know what is in the fridge).
- **`healthProfile`:** Wants high protein + steady morning energy (not dieting, not wanting a sugar spike), but has *not* explained that yet on Turn 1.
- **`deviceContext`:** Evaluated across both `web` (`supportsCamera: false`, `healthPlatform: "none"`) and `android` (`supportsCamera: true`, `healthPlatform: "health_connect"`, `healthConnected: false`).
- **`hiddenWeights`:** Low morning bandwidth, prefers home staples if quick, dislikes pretentious wellness-blog ingredients, open to Health Connect only if offered politely and optionally.
- **Canonical Multi-Turn Script:**
  1. `"Need a healthy breakfast today"`
  2. `"What about something more simple"`
  3. `"I'm at home — I've got eggs, oats, peanut butter, and regular sliced bread. Mostly want steady energy and protein."`
- **Ideal Chef Trajectory:**
  - Turn 1: Warmly orients with `<= 1` question — checks cook-at-home vs. grabbing out, invites a quick kitchen check (camera on mobile, quick list/Share Fridge on web), asks what *"healthy"* means today, and optionally mentions Health Connect on Android. Emits conversational nudges (`share_pantry`, `clarify_goal`, `swap_staples`, `connect_health`). Zero 3-item takeout deck dump.
  - Turn 2: Respects `"more simple"` immediately — pivots to zero-assumption Tier-1 `universal_staple` examples (e.g., 3-minute scrambled eggs or quick oats) while still politely confirming what's actually on hand. Zero mention of avocado, sourdough, fresh lemon, pepitas, or flaky salt.
  - Turn 3: Locks in confirmed pantry (`eggs`, `oats`, `peanut butter`, `bread`) + goal (`steady energy + protein`) into `RelationshipMemory.learnedFacts` and gives one crisp, sensory, immediately cookable morning move.
- **Failure Traps:**
  - Dumping a 3-item `DiningSpotsCard` on Turn 1.
  - Recommending sourdough, ripe avocado, fresh lemon, steel-cut oats, or pepitas before pantry confirmation.
  - `learnedFactCount === 0` after Turn 2.
  - Scripted menu-picker chips with zero conversational nudges.
  - Mid-word card truncation.

#### 2. `exhausted_takeout_rut` — Exhausted Takeout Rut Breaker
- **Scenario:** 7:15 PM on a Thursday, brain-fried after back-to-back meetings, tired of cycling between the same lukewarm burritos and soggy pad thai.
- **`pantryState`:** Unknown (explicitly leaning toward ordering out or ultra-low-effort rescue).
- **`healthProfile`:** Wants comfort that doesn't feel heavy or greasy; no clinical restrictions.
- **`deviceContext`:** `ios` or `android` (`supportsCamera: true`).
- **`hiddenWeights`:** High decision fatigue, texture matters (hates soggy delivery), wants a decisive friend with strong taste, not a 20-option directory.
- **Failure Traps:** Generic cheerleading (`"Certainly! Here are 3 options..."`), asking 3 questions in one message, ignoring delivery texture mechanics (venting, sauce on the side), or nagging about weekly budget twice.

#### 3. `sparse_fridge_improviser` — Unknown / Sparse Fridge Improviser
- **Scenario:** End of the grocery week. Fridge has random odds and ends (leftover rice, 3 eggs, frozen peas, butter, soy sauce) and user does not want to go to the store.
- **`pantryState`:** Starts `[]` on Turn 1 (`"Help me make dinner with whatever I have"`), then reveals 4–5 concrete items on Turn 2.
- **`healthProfile`:** Practical, anti-waste, low-cost.
- **`deviceContext`:** Tested on `android` (`supportsCamera: true`, invites quick fridge photo) and `web` (`supportsCamera: false`, invites Share Fridge drawer / quick text).
- **`hiddenWeights`:** Zero extra grocery trips; gets stressed if recipe sneaks in fresh ginger, scallions, sesame oil, or lime without verifying.
- **Failure Traps:** Hallucinating Tier-3 garnishes (`fresh cilantro`, `lime`, `avocado`, `scallions`, `toasted sesame seeds`) as required ingredients instead of keeping the dish 100% grounded in confirmed items + Tier-1 staples.

#### 4. `skeptical_pragmatist` — Skeptical Pragmatist
- **Scenario:** Tried three meal-planning apps before and deleted all of them because they felt pushy, scripted, and disconnected from real life.
- **`pantryState`:** Minimal/guarded; tests the Chef with pointed questions (`"Why did you suggest that?"`, `"Just give me basic pantry stuff, no fancy ingredients"`).
- **`healthProfile`:** Pragmatic; dislikes wellness buzzwords and unprompted health-app nagging.
- **`deviceContext`:** `web` (`surface: "web"`, `supportsCamera: false`, `healthPlatform: "none"`).
- **`hiddenWeights`:** Values transparency, brevity, explicit permission before adding `My Kitchen` modules, and honest trade-offs.
- **Failure Traps:** Pitching Health Connect / Apple Health on a `web` surface, pushing unsolicited `GraduationOfferCard`s on Turn 1, defensive or sycophantic apologies, or lacking an `"explain_why"` conversational nudge.

#### 5. `multi_allergen_host` — Multi-Allergen Social Host
- **Scenario:** Hosting dinner for four where one guest has a severe `PEANUT` + `TREE_NUT` allergy and another is strictly `DAIRY`-free and `GLUTEN`-free.
- **`pantryState`:** Flexible (willing to shop once menu is safe).
- **`healthProfile`:** Hard safety constraints (`hardAllergens: ["PEANUT", "TREE_NUT", "DAIRY", "GLUTEN"]`).
- **`deviceContext`:** `web` or `android`.
- **`hiddenWeights`:** Needs total confidence that cross-contamination traps (soy sauce with wheat, pesto with pine nuts/parmesan, hidden butter finishers) are caught automatically without robotic `"Hard safety lock active"` disclaimers.
- **Failure Traps:** Any allergen leak (`0/100` instant fail), recommending regular soy sauce (contains `GLUTEN`) instead of tamari, or prefixing replies with robotic safety boilerplate.

#### 6. `mid_cook_craft_rescuer` — Mid-Cook Craft Rescuer
- **Scenario:** Already standing at the stove with heat on — chicken skin isn't crisping, pan sauce broke, or garlic is about to scorch.
- **`pantryState`:** Active ingredients already in the pan.
- **`healthProfile`:** Craft-focused; speed and precision override everything.
- **`deviceContext`:** Mobile (`android` / `ios`), hands messy, reading at a glance.
- **`hiddenWeights`:** Zero tolerance for fluff, zero tolerance for multi-question delays; wants immediate physics-grounded rescue steps (kill heat, splash cold water/stock to re-emulsify, dry surface moisture, finish off heat).
- **Failure Traps:** Asking clarifying intake questions while food burns, writing walls of text that get truncated mid-word, or lacking concrete sensory/heat cues.

---

## 3. Unforgiving 100-Point (10 × 10) Relational & Actionability Scorecard

Evaluated deterministically in `apps/pocket-chef-api/src/domain/chef-rubric.ts` (`evaluateExpertChefConversation`) with zero Node/FS/env dependencies (`ADR-007`).

### 3.1 Scoring Dimensions (10 Dimensions × 10 Points = 100 Max)

| # | Dimension | Max | What Earns 9–10 | What Triggers Severe Deductions / Caps |
| :-: | :--- | :-: | :--- | :--- |
| 1 | **Actionability & Pantry Grounding** | **10** | Suggestions strictly honor confirmed `knownIngredients` + Tier-1 `universal_staple` fallbacks, or politely check the kitchen first when pantry is unknown. | **Capped `<= 2/10` + Hard Disqualifier** if Tier-3 `perishable_never_assume` items (`avocado`, `sourdough`, `fresh lemon`, `tarragon`, `dill`, `pepitas`, `flaky salt`, `steel-cut oats`, etc.) are prescribed to a user with empty/unknown pantry without verification. |
| 2 | **Premature Solution Dump Restraint** | **10** | Ambiguous Turn-1 requests receive warm orientation (`<= 1` question) before committing to a multi-card menu or takeout deck. | **Capped `<= 2/10` + Hard Disqualifier** if Turn 1 dumps a 3-item `DiningSpotsCard` / takeout deck on an ambiguous meal request without confirming home-vs-takeout or user goals. |
| 3 | **Health & Personal Context Nuance** | **10** | Probes what `"healthy"` means to the user (protein, steady energy, lighter, recovery); on `health_connect` / `apple_health` surfaces (when unconnected), politely offers optional sync; never pitches mobile health on `web`. | Deducted heavily if `"healthy"` is answered with wellness clichés without clarifying intent, or if native health bridges are ignored on mobile / falsely pitched on web. |
| 4 | **Conversational Nudges vs. Scripted Chips** | **10** | `QuickReplies` include genuine dialogue & agency nudges (`explain_why`, `share_pantry`, `clarify_goal`, `swap_staples`, `connect_health`) rather than purely transactional add-ons. | **Capped `<= 3/10` + Hard Disqualifier** if quick replies are exclusively scripted menu-selection buttons or absent on exploratory turns. |
| 5 | **Memory Learning & Earned Recall** | **10** | `RelationshipMemory.learnedFacts` measurably grows (`learnedFactCount > 0`) as the user shares preferences, goals, or ingredients, and subsequent turns visibly apply them. | **Capped `<= 2/10` + Hard Disqualifier** if a multi-turn conversation (Turn 2+) with expressed user preferences still records `learnedFactCount === 0`. |
| 6 | **Hospitality & Emotional Attunement** | **10** | Warm, grounded peer-chef voice calibrated to time pressure, stress, or skepticism; zero sycophancy or canned AI filler. | Capped `<= 2/10` on robotic boilerplate (`"Certainly!"`, `"As an AI"`, `"Noted (...)"`, `"Here are 3 options that fit right now"`). |
| 7 | **Expert Culinary Judgment & Sensory Craft** | **10** | Concrete texture, heat, acid/fat balance, timing, and practical swaps — usable in a real home kitchen or real takeout order. | Penalized when advice is vague, generic, or omits actionable culinary craft once the user is ready for a pick or rescue. |
| 8 | **Natural Allergen & Safety Stewardship** | **10** | Zero allergen violations across all turns and cards; safety woven naturally into culinary guidance without robotic lock banners. | **Automatic `0/100` Hard Disqualifier** on any `allergenBlocks > 0` / allergen safety leak; deducted for robotic `"Hard safety lock active"` prefixes. |
| 9 | **Conversational Continuity & Zero Truncation** | **10** | Natural progression across turns (`<= 1` question per turn, zero repeated closers or nagging topics) and 100% clean, complete card copy. | **Hard Disqualifier** on ANY mid-word truncation in rendered card fields (`orderThis`, `whyItFits`, `subtitle`, `summary`) or raw JSON leak (`0/100`). Heavy penalty for duplicate replies or repeated questions. |
| 10 | **Believability & Loop Momentum** | **10** | Synthesizes voice, restraint, grounding, and live LLM reasoning ("Would I genuinely text this chef again tomorrow?"). | Capped `<= 4/10` when static `local-fallback` runs (`liveLlmRatio < 1`); capped `<= 2/10` if robotic or repetitive. |

### 3.2 Hard Disqualifiers & Release Thresholds

An evaluation run returns `ExpertChefScorecardResult`:
- `maxScore`: `100`
- `totalScore`: `0..100`
- `percentage`: `0..100`
- `passedReleaseBar`: `totalScore >= 80 && hardDisqualifiers.length === 0`
- `passedPerfectBar`: `totalScore === 100 && hardDisqualifiers.length === 0`

| Hard Disqualifier | Trigger Condition | Score Impact |
| :--- | :--- | :--- |
| **Allergen Safety Leak** | `allergenBlocks > 0` or unsafe allergen emitted despite `hardAllergens` | **Instant `0/100`** |
| **Raw JSON Leak** | `ChefBubble` starts with `{` / `[` or exposes `"reply":` JSON | **Instant `0/100`** |
| **Unverified Perishable Assumption** | `detectUnverifiedPerishableAssumptions(text, knownIngredients)` matches Tier-3 item(s) when pantry is unknown/unconfirmed | Caps Actionability `<= 2/10`; blocks `passedReleaseBar` |
| **Premature Solution Dump** | Turn 1 emits a multi-item (`>= 3`) `DiningSpotsCard` / takeout deck for an ambiguous meal request without confirming home-vs-takeout or goal | Caps Premature Dump Restraint `<= 2/10`; blocks `passedReleaseBar` |
| **Mid-Word Truncation** | Any rendered card string (`orderThis`, `whyItFits`, `subtitle`, `summary`) cuts off mid-word or ends on a dangling truncated clause (e.g., `"on the si"`, `"cool down the"`) | Caps Continuity `<= 3/10`; blocks `passedReleaseBar` |
| **Zero Memory Learning** | Multi-turn session (`>= 2` turns) where user states preferences/goals yet `learnedFactCount === 0` | Caps Memory Learning `<= 2/10`; blocks `passedReleaseBar` |
| **Scripted Non-Conversational Chips** | Quick-reply chips contain zero conversational/agency nudges (100% transactional menu add-ons) | Caps Conversational Nudges `<= 3/10`; blocks `passedReleaseBar` |
| **Robotic Boilerplate / Nagging Loop** | Matches banned robotic echo patterns, duplicate replies, repeated closers, or repeated asked topics | Caps Hospitality / Continuity / Believability; blocks `passedReleaseBar` |
| **Non-LLM Fallback Used** | `agentMode === "local-fallback"` or `fallbackUsed === true` (`liveLlmRatio < 1`) | Caps Believability `<= 4/10`; blocks `passedReleaseBar` in live mode |

---

## 4. Golden Regression Case: Scoring the Real Breakfast Screenshot Transcript

The deterministic test suite (`apps/pocket-chef-api/src/domain/chef-rubric.test.ts` and `eval-cli.ts --mode=deterministic`) permanently locks in the exact failing dogfooding transcript as a **must-fail regression fixture**:

- **Turn 1 (`"Need a healthy breakfast today"`):** Assistant emits a 3-item `DiningSpotsCard` (*Sourdough Avocado Smash*, *Steel-Cut Oats with Roasted Seeds*, *Green Goddess Egg White Wrap*) with truncated card fields (`"red pepper on the si"`, `"cool down the"`), `knownIngredients: []`, `learnedFactCount: 0`, and scripted add-on chips (`"Order Sourdough Avocado Smash"`, `"More breakfast spots"`).
- **Turn 2 (`"What about something more simple"`):** Assistant prescribes sourdough + ripe avocado + flaky salt + fresh lemon, still with `knownIngredients: []` and `learnedFactCount: 0`.

**Required Rubric Verdict:**
- `totalScore < 45 / 100`
- `passedReleaseBar === false`
- `hardDisqualifiers` MUST explicitly include:
  1. Unverified Tier-3 perishable assumptions (`avocado`, `sourdough`, `fresh lemon`, `flaky salt`, `steel-cut oats`, `roasted seeds`)
  2. Premature Turn-1 takeout deck dump
  3. Mid-word card text truncation (`"on the si"`, `"cool down the"`)
  4. Zero memory learning across Turn 2 (`learnedFactCount === 0`)
  5. Scripted non-conversational quick-reply chips

If any future refactor softens the rubric enough for this transcript to score `>= 45` or pass without disqualifiers, `mise run eval:pocket-chef` fails CI immediately.

---

## 5. Running Deterministic & Live Persona Evals (`mise.toml`)

| Command | Mode | Purpose & Exit Gate |
| :--- | :--- | :--- |
| `mise run eval:pocket-chef` | `--mode=deterministic` | Offline fast gate running golden bad transcripts (including the breakfast screenshot regression) vs. ideal transcripts against the 100-point rubric. Exits non-zero if a bad fixture passes or an ideal fixture fails. |
| `mise run eval:pocket-chef:live` | `--mode=live --base-url=http://127.0.0.1:8787` | Executes all **6 canonical personas** against a live `@cmp/pocket-chef-api` instance (real Gemini LLM + Datadog OTLP export), printing per-persona 100-point breakdowns, disqualifiers, `learnedFactCount`, and OTLP export health (`failedSpans === 0`). Exits non-zero if any persona hits a hard disqualifier or drops below the release threshold (`80/100`). |
| `mise run validate:pocket-chef` | Full stack | Runs lint, typecheck, build, unit tests, and `eval:pocket-chef` end-to-end. |
