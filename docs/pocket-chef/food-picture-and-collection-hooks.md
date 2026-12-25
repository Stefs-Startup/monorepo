# Pocket Chef 4-Pillar Food Picture, Collection Hooks & Deferred Nudges

> **Version:** v1.0.0  
> **Status:** Active Architecture & Product Specification  
> **Scope:** `@cmp/pocket-chef-api` ([`apps/pocket-chef-api/src/`](../../apps/pocket-chef-api/src/)), Web Companion, Pocket Chef Android ([`apps/pocket-chef/`](../../apps/pocket-chef/README.md)), and Zero-PII Datadog Telemetry  
> **Related Docs:** [Household Pantry Likelihood Research](./household-pantry-likelihood-research.md) · [Web & Mobile Sync and Health Integrations](./web-mobile-sync-and-health-integrations.md) · [Persona Taxonomy & 100-Point Rubric](./persona-taxonomy-and-rubric.md) · [Datadog Flow Observability](./datadog-flow-observability.md)

---

## 1. Motivation: Why Day-1 Forms Fail & Earned Food Pictures Win

Most food, pantry, and nutrition apps fail in the first 90 seconds because they demand an upfront inventory spreadsheet, a restaurant preference quiz, and a macro target form before delivering a single useful meal idea. Meanwhile, real users drop in with partial context (*"Need a quick breakfast on a lazy day"* -> *"I could do eggs and turkey bacon, trying to lean bulk"*), only reveal pantry gaps mid-conversation (*"out of oats, grab at Trader Joe's"*), and cannot pause a weekday morning to photograph their fridge.

Pocket Chef solves this with an **invisible-until-earned, progressive 4-pillar Food Picture** backed by natural in-flow **collection hooks** and **quiet deferred nudges**:

1. **Zero upfront empty forms:** At `0` entries, the Food Picture summary strip stays compact/collapsed with zero blank-slate clutter.
2. **Earned through natural dialogue:** Mentioning a favorite breakfast tweak, a spot to repeat or never order again, or an item running low automatically surfaces a 1-tap save/update hook or merges cleanly into `RelationshipMemory`.
3. **Respects the user's clock:** When a user is rushed, tired, or away from their fridge, Pocket Chef defers fridge discovery into a quiet, dismissible/snoozable nudge (`Remind later` / `Snap fridge now` / `Dismiss`) instead of nagging.
4. **Proactive Macro & Satiety Depth (`STE-85`):** Health and breakfast turns proactively balance **protein, fiber, carbs/fats, and satiety** in plain culinary language without turning into a clinical calorie ledger.

---

## 2. The 4-Pillar Food Picture Model

The Food Picture is stored as backward-compatible extensions on `RelationshipMemory` (`apps/pocket-chef-api/src/domain/models.ts`) and summarized purely via `summarizeFoodPicture(memory)`:

| Pillar | Backing `RelationshipMemory` Fields | What It Captures | When It Lights Up |
| :--- | :--- | :--- | :--- |
| **1. Kitchen** | `knownIngredients`, `activeCookPlan`, `culinaryNotes`, `learnedFacts` | Confirmed on-hand ingredients, active stove plans, saved technique notes, and preference/goal weights | When user shares fridge/pantry items, starts a plan, or reveals dietary/goal context |
| **2. Cookbook** | `cookbookEntries` | Repeatable personal recipes, go-to builds, and user tweaks (e.g., *"Eggs & Turkey Bacon Lean-Bulk Plate — add 2 extra egg whites + berries/oats for fiber"*) | When user likes, cooks, tweaks, or taps a `save_cookbook` hook |
| **3. Black Book** | `blackBookEntries` | Trusted local spots, exact dishes to order, and explicit vetoes/avoid notes (e.g., *"Pho Spot — charred chicken vermicelli, sauce on side; skip pad thai (soggy)"*) | When user mentions a favorite restaurant, orders a hit, or blacklists a disappointing dish |
| **4. Supply Chain** | `supplyChainEntries` | Staples running low (`running_low`), out (`out`), needing restock (`restock_needed`), or stocked (`on_hand`), plus preferred stores (`Trader Joe's`, `Costco`, `Whole Foods`, etc.) | When user mentions *"out of oats"*, *"running low on turkey bacon"*, or taps a restock/status chip |

### 2.1 Invariants
- **Strict ADR-007 Domain Purity:** All Food Picture types, normalizers, union-merge rules (`mergeRelationshipMemories`), NL extraction (`nl-parser.ts`), and `summarizeFoodPicture` stay pure with zero Node/FS/HTTP/env dependencies.
- **1:1 Web ↔ Mobile Sync & Android Backward Compatibility:** Unknown fields decode safely in Android (`RelationshipModels.kt` / `RemoteMemoryCodec.kt`), and `POST /api/v1/sessions` union-merges Cookbook, Black Book, Supply Chain, and `pendingNudges` across Web and Mobile.
- **Condensed & Discoverable UI:** The Web Companion renders a slim `Kitchen · Cookbook · Black Book · Supply Chain` summary strip that stays quiet at `0` total entries and expands on demand as entries are earned, supporting 1-click save, restock-status toggle, and removal via `food_picture.*` A2UI actions.

---

## 3. Collection Hooks & Deferred Fridge-Photo Nudges

```mermaid
flowchart TD
    User["User Turn (Chat / Voice / Action)"] --> Parse["Pure NL Extraction (nl-parser.ts)\nSupply cues · Black Book · Cookbook · Macro cues"]
    User --> LLM["Gemini Structured Turn (llm-provider.ts)\nChefTurnSpec.collectionHooks + <= 4 QuickReplies"]
    Parse --> Merge["Auto-merge & Nudge Scheduling\n(models.ts + server.ts)"]
    LLM --> Merge
    Merge --> Bubble["ChefBubble + Contextual Insights\n+ Macro/Satiety Guidance (STE-85)"]
    Merge --> Hooks["1-Tap Collection Hooks\n(save_cookbook · save_black_book · update_supply)"]
    Merge --> Nudge["Quiet Deferred Nudge Bar\n(Snap fridge now · Remind later · Dismiss)"]
    Hooks -->|"food_picture.*"| Persist["sessions.json + food_picture_saved"]
    Nudge -->|"nudge.complete / snooze / dismiss"| Telemetry["Zero-PII Datadog Signals\n(nudge_shown · nudge_acted · nudge_dismissed)"]
```

### 3.1 `ChefTurnSpec.collectionHooks` & Quick-Reply Nudges

`ChefTurnSpec` (`apps/pocket-chef-api/src/domain/chef-turn-compiler.ts`) supports optional structured hooks emitted when earned (never forced on greetings or urgent mid-cook crises):
- `cookbookCandidate`: Candidate dish title, summary, ingredients/tweaks, and macro/satiety angle ready for 1-tap Cookbook saving.
- `blackBookCandidate`: Restaurant/spot name, dish order note, or veto/avoid note ready for Black Book capture.
- `supplyChainUpdates`: Extracted or suggested `on_hand` / `running_low` / `out` / `restock_needed` items with optional preferred store (`ChefSupplyChainUpdateSpec`).
- `deferFridgePhotoNudge`: Schedules a quiet fridge/pantry capture nudge when the user is busy or away from the kitchen (surface-aware: native camera reminder on mobile vs. local photo upload / staple drawer on web).

`QuickReplyNudgeKind` extends conversational nudges with:
- `save_cookbook`
- `save_black_book`
- `update_supply`
- `remind_fridge_photo`

Total quick-reply chips remain strictly capped at `<= 4` per turn to prevent choice overload.

### 3.2 A2UI Action Contracts & Zero-PII Telemetry

| Action / Signal | Surface Trigger | Server Behavior (`server.ts`) | Zero-PII Datadog Signal (`eval-store.ts`) |
| :--- | :--- | :--- | :--- |
| `food_picture.save_cookbook` | Save / tweak dish into Cookbook | Upserts `cookbookEntries` in `RelationshipMemory` and persists session | `food_picture_saved` (`pillar: "cookbook"`) |
| `food_picture.save_black_book` | Save spot, order note, or veto | Upserts `blackBookEntries` in `RelationshipMemory` and persists session | `food_picture_saved` (`pillar: "black_book"`) |
| `food_picture.update_supply` | Mark item `running_low`, `out`, `restock_needed`, `on_hand`, or remove | Updates `supplyChainEntries` and syncs pantry `used` status | `food_picture_saved` (`pillar: "supply_chain"`) |
| `nudge.complete` | Tap **Snap fridge now** on deferred nudge | Opens surface-appropriate fridge capture (web drawer/photo or mobile scan) and marks nudge completed | `nudge_acted` (`outcome: "complete"`) |
| `nudge.snooze` | Tap **Remind later** on deferred nudge | Snoozes `pendingNudges` entry for later follow-up without nagging | `nudge_acted` (`outcome: "snooze"`) |
| `nudge.dismiss` | Tap **Dismiss** on deferred nudge | Marks nudge dismissed so it stays hidden | `nudge_dismissed` |
| Initial render of active nudge | Deferred nudge bar becomes visible | — | `nudge_shown` |

All signals carry the turn's W3C `traceparent`, surface metadata (`web` / `android` / `ios`), and zero raw user text or images.

---

## 4. Proactive Macro & Satiety Coaching (`STE-85`)

When a user signals breakfast, lean-bulk, energy, recovery, or general health intent (e.g., *"I could do eggs and turkey bacon, trying to lean bulk"*):
- Pocket Chef proactively pairs **protein adequacy** (e.g., rounding out eggs + turkey bacon with extra egg whites or Greek yogurt) with **fiber & slow-burn carbs/fats** (e.g., oats, berries if confirmed, or whole-grain toast) for **4-hour satiety** rather than stopping at a shallow 2-item reply.
- Nutritional framing stays **practical and non-clinical**: concrete kitchen ratios and hunger durability over medical claims or unsolicited calorie spreadsheets.
- The strict 100-point rubric (`apps/pocket-chef-api/src/domain/chef-rubric.ts`) verifies both macro/satiety depth on health/breakfast loops and authentic `learnedFacts` + Food Picture progression across 3–4 turn E2E journeys.

---

## 5. Changelog

| Version | Date | Summary |
| :--- | :--- | :--- |
| `v1.0.0` | `2026-12-13` | Initial canonical specification for the 4-pillar Food Picture (`Kitchen · Cookbook · Black Book · Supply Chain`), invisible-until-earned progressive disclosure, `collectionHooks`, deferred fridge-photo nudges (`nudge.*`), proactive macro/satiety depth (`STE-85`), and Zero-PII Datadog telemetry. |
