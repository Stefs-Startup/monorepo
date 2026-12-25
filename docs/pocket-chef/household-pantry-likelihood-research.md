# Household Pantry Likelihood Research & Low-Friction Inventory Discovery

> **Status:** Active Research & Product Specification  
> **Scope:** Pocket Chef domain model ([`apps/pocket-chef-api/src/domain/`](../../apps/pocket-chef-api/src/domain/)), Web Client, and Android/iOS surfaces  
> **Related Docs:** [Web & Mobile Sync and Health Integrations](./web-mobile-sync-and-health-integrations.md) · [Persona Taxonomy & 100-Point Rubric](./persona-taxonomy-and-rubric.md) · [Pocket Chef Android App](../../apps/pocket-chef/README.md)

---

## 1. Incident Motivation: The "Healthy Breakfast" Dogfooding Failure

During live dogfooding on Pocket Chef Web (`http://127.0.0.1:8787/`), a two-turn morning exchange exposed a critical failure mode in AI culinary assistants:

1. **Turn 1 — User:** `"Need a healthy breakfast today"`
   - **What happened:** Without asking whether the user wanted to cook at home or order out, what was actually in their kitchen, or what "healthy" meant to them, Pocket Chef immediately emitted a 3-item takeout `DiningSpotsCard` deck (*Sourdough Avocado Smash*, *Steel-Cut Oats with Roasted Seeds*, *Green Goddess Egg White Wrap*).
2. **Turn 2 — User:** `"What about something more simple"`
   - **What happened:** Pocket Chef pivoted to a home-assembly suggestion requiring **sourdough bread, a ripe avocado, flaky finishing salt, and fresh lemon** — assuming four specialty/perishable ingredients on a blank-slate `RelationshipMemory` (`knownIngredients: []`).

Even though "avocado toast" feels culturally simple to a food editor or LLM trained on recipe blogs, it is **operationally fragile** in a real household at 7:45 AM. Assuming a user happens to own ripe avocado, artisan sourdough, and fresh lemon simultaneously transforms a supportive suggestion into an immediate dead end and triggers avoidable friction.

This document establishes the evidence-backed **Three-Tier Household Pantry Likelihood Model**, explains the cognitive-load mechanics of unactionable culinary advice, and specifies polite, surface-aware fridge/pantry discovery flows for mobile and web.

---

## 2. Why "Simple to Cook" ≠ "Likely to Be in the Kitchen"

LLMs conflate **culinary simplicity** (few steps, low technique) with **inventory probability** (the joint probability that every required ingredient is present and usable right now).

### 2.1 The Joint Availability Penalty

Even if an individual perishable item is purchased regularly, the probability that a household possesses it in a **usable state** at an arbitrary moment $t$ is governed by three independent factors:

$$P(\text{usable at } t) = P(\text{household buys item}) \times \frac{\text{Usable Window (days)}}{\text{Shopping Cadence (days)}} \times P(\text{not already consumed})$$

For an item like a **ripe avocado**:
- **Household penetration on a given shopping trip:** ~35–45% in US urban households (lower nationally).
- **Usable ripeness window:** ~2–3 days out of a typical 7-day grocery cycle (under-ripe for 2–4 days, over-ripe/browned shortly after).
- **Resulting point-in-time usability:** $0.40 \times \frac{2.5}{7} \times 0.70 \approx \mathbf{10\%}$.

When a "simple" 4-ingredient dish assumes **sourdough + ripe avocado + fresh lemon + flaky salt** without verification, even generous independent point-in-time probabilities multiply downward:

$$P(\text{all 4 on hand}) \approx 0.20 \times 0.10 \times 0.30 \times 0.25 = \mathbf{0.15\%}$$

Even if correlated among food-enthusiast households, the probability that a random user opening the app on a weekday morning has *all* of those items ready to eat rarely exceeds **5–15%**. Suggesting it as the "simpler" fallback guarantees failure for ~85–95% of users.

### 2.2 Recipe-Blog Training Bias

Pretrained LLMs systematically over-index on food media, Instagram/TikTok recipes, and restaurant menus where:
- Ingredients are pre-staged (*mise en place* already purchased specifically for the shoot).
- Aesthetic/editorial signifiers (*sourdough*, *flaky Maldon salt*, *fresh lemon zest*, *toasted pepitas*, *fresh tarragon*, *microgreens*) signal "healthy" and "chef-y" in text corpora.
- Zero penalty is attached in pretraining for recommending an ingredient the reader does not own.

Pocket Chef must actively counteract this prior through deterministic domain classification (`apps/pocket-chef-api/src/domain/pantry-likelihood.ts`), prompt calibration, and hard evaluation penalties.

---

## 3. Three-Tier Household Pantry Likelihood Model

Pocket Chef classifies ingredients into three canonical availability tiers mirrored directly in code (`PantryLikelihoodTier` in `apps/pocket-chef-api/src/domain/pantry-likelihood.ts`).

| Tier | Canonical Code ID | Point-in-Time Availability | Operational Rule for Pocket Chef | Representative Ingredients |
| :--- | :--- | :---: | :--- | :--- |
| **Tier 1** | `universal_staple` | **> 80%** | **Safe baseline fallback** when the user wants an immediate zero-assumption idea, still paired with a light check ("if you've got eggs or oats handy"). | Salt (table/kosher), black pepper, cooking oil (vegetable/olive), water, rice, dry pasta, rolled/instant oats, eggs, butter or oil, basic bread/toast, peanut butter, garlic/onion powder, sugar/honey, canned beans or tuna |
| **Tier 2** | `common_conditional` | **40% – 79%** | **Ask-or-offer-swap before anchoring a meal.** Mention conditionally ("if you have plain yogurt or a banana") and pair with a Tier-1 fallback. | Milk or plant milk, plain/Greek yogurt, cheddar/shredded cheese, bananas, apples, frozen berries/vegetables, tortillas, bagged spinach/greens, canned tomatoes, chicken breast, soy sauce, vinegar, mustard, garlic cloves, onions, potatoes |
| **Tier 3** | `perishable_never_assume` | **< 40%** | **NEVER assume when `knownIngredients` is empty or does not explicitly include the item.** Only recommend if the user confirmed ownership, asked for a grocery list, or explicitly chose takeout/dining out. | Ripe avocado, artisan sourdough, fresh lemon/lime, fresh herbs (tarragon, dill, cilantro, basil, chives, mint), pepitas/pumpkin seeds, chia/hemp/flax seeds, steel-cut oats, fresh berries, microgreens, smoked salmon, burrata/feta/goat cheese, flaky finishing salt, tahini, miso, harissa, truffle oil, pine nuts, capers |

### 3.1 Why Specific Dogfooding Items Sit in Tier 3 (`perishable_never_assume`)

| Ingredient | Shelf / Usability Constraint | Why Assuming It Causes Friction | Safe Tier-1 / Tier-2 Substitute |
| :--- | :--- | :--- | :--- |
| **Ripe avocado** | Narrow 24–72h ripeness window; expensive; rapid browning | Hardest single breakfast ingredient to time accurately; unusable if rock-hard or brown | Scrambled/fried eggs, peanut butter, olive oil + salt, or cheese on toast |
| **Artisan sourdough** | Stales in 2–3 days unless frozen; specialty bakery/aisle buy | Most households carry sliced sandwich bread, wraps, or oats instead | Any bread/toast on hand, oats, or rice |
| **Fresh lemon / lime** | Perishable citrus; frequently absent in weekday kitchens | Recipe relies on bright acid that cannot be conjured from thin air | Splash of pantry vinegar (if needed), or recipes that do not depend on fresh citrus |
| **Fresh herbs (tarragon, dill, basil, cilantro)** | 3–6 day fridge life; purchased for specific recipes | Almost never sitting fresh in a sparse fridge on a random morning | Dried oregano/thyme, black pepper, chili flakes, or omit entirely |
| **Pepitas / roasted seeds / chia** | Niche health-aisle dry goods (<25% household penetration) | Signals "wellness blog" disconnect when user asked for "simple" | Omit garnish or use chopped peanuts/nuts only if allergen-safe and confirmed |
| **Flaky finishing salt** | Specialty culinary pantry item | Signals tone-deafness after user asks for simpler; kosher/table salt does the job | Regular salt + black pepper |
| **Steel-cut oats** | 25–35 min cook time + niche pantry stock vs. rolled/instant oats | Violates both inventory likelihood *and* weekday morning time constraints | Rolled or instant oats (2–5 min) |

### 3.2 Deterministic Detection Boundary

To prevent prompt drift from reintroducing Tier-3 assumptions, Pocket Chef enforces a deterministic pure-domain check (`detectUnverifiedPerishableAssumptions(text, knownIngredients)`):
- Inspects the assistant's reply and rendered card strings against the `perishable_never_assume` lexicon (including multi-word phrases such as `"ripe avocado"`, `"fresh lemon"`, `"flaky salt"`, `"steel-cut oats"`, `"roasted seeds"`, `"fresh tarragon"`, `"fresh dill"`).
- Exempts any ingredient explicitly present in `RelationshipMemory.knownIngredients` (case-insensitive canonical match) or explicitly mentioned by the user in the current turn.
- Exempts explicit *conditional questions* that ask whether the user owns an item rather than prescribing a dish built on it, while still flagging prescriptive recipes/assembly instructions.
- Feeds directly into the **100-Point Relational & Actionability Rubric** ([Persona Taxonomy & Rubric](./persona-taxonomy-and-rubric.md)) as an Actionability cap and hard disqualifier.

### 3.3 US Household Refrigerator Penetration & Regional Preload Baseline (`regionCode: "US"`)

To make the Kitchen helpful immediately on Day 1 without violating `REQ-PC-11` zero-prefill rules or fabricating confirmed inventory, Pocket Chef separates kitchen state into a **Two-Layer Kitchen Model**:

1. **Confirmed On Hand (`RelationshipMemory.knownIngredients`)**: Starts empty (`[]`) on Day 1 (`REQ-PC-11` compliant) and is populated only when the user confirms a preloaded item, mentions ingredients in chat, checks a staple helper, or uploads a fridge snapshot.
2. **Regional Fridge & Pantry Likelihood Preload (`regionCode: "US"` default)**: A probabilistic, read-only baseline sorted by US household penetration, separated by storage zone (`fridge` vs. `pantry` vs. `freezer`), tagged with allergens so `hardAllergens` auto-filter unsafe items, and pruneable with 1 tap (`Don't have` → `dismissedLikelihoodKeys`) or promoted to **Confirmed On Hand** (`Tap to confirm` → `knownIngredients`).

Cross-referencing USDA Economic Research Service (ERS) food availability & egg-washing refrigeration standards, US Bureau of Labor Statistics (BLS) weekly grocery expenditure trackers, and US consumer refrigerator surveys (YouGov / Statista) yields the default **`US` Kitchen Likelihood Preload**:

| Storage Zone | Sub-Zone | Ingredient | US Household Likelihood | Research Basis | Allergen Tags |
| :--- | :--- | :--- | :---: | :--- | :--- |
| **Fridge** | Fridge Door | Ketchup | **92%** | YouGov / US consumer condiment surveys cite ketchup as the #1 resident of US fridge doors (>90%). | — |
| **Fridge** | Dairy & Eggs | Eggs | **86%** | USDA ERS disappearance (~280–300 eggs/yr) + USDA commercial washing strips the protective cuticle, requiring refrigeration in US homes. | `EGG` |
| **Fridge** | Dairy & Eggs | Butter | **84%** | BLS weekly purchase staple; majority of US households refrigerate butter sticks/tubs to extend shelf life. | `DAIRY` |
| **Fridge** | Dairy & Eggs | Milk / Plant Milk | **82%** | USDA ERS / BLS weekly fluid milk & plant-milk refrigerator core item across ~80–85% of US households. | `DAIRY` |
| **Fridge** | Dairy & Eggs | Cheddar / Shredded Cheese | **78%** | Packaged sliced/shredded cheese sits in ~3 of 4 US refrigerators for snacking and quick cooking. | `DAIRY` |
| **Fridge** | Fridge Door | Mayonnaise | **76%** | Core US fridge-door sandwich & dressing condiment (~75%+ penetration). | `EGG` |
| **Fridge** | Fridge Door | Salad Dressing | **76%** | Bottled ranch/vinaigrette/Italian dressings consistently rank top-3 in US fridge-door audits. | — |
| **Fridge** | Fridge Door | Mustard | **74%** | Long-shelf-life US condiment staple; high cold-door retention across grocery cycles. | — |
| **Fridge** | Fridge Door | Jam / Jelly | **72%** | Breakfast spread staple with months-long refrigerated shelf life. | — |
| **Fridge** | Fridge Door | Soy Sauce | **72%** | Long-shelf-life savory seasoning sauce; commonly chilled after opening. | `SOY`, `GLUTEN` |
| **Fridge** | Fridge Door | Hot Sauce | **70%** | Shelf-stable/refrigerated flavor booster with high household persistence. | — |
| **Fridge** | Produce Drawer | Apples | **65%** | Top crisper-drawer fruit in US households (longer 2–4 week cold storage window vs. berries/avocado). | — |
| **Fridge** | Dairy & Eggs | Plain / Greek Yogurt | **64%** | High weekday breakfast adoption (~60–65% in active households); always confirm or frame flexibly. | `DAIRY` |
| **Fridge** | Produce Drawer | Carrots | **62%** | High-durability crisper vegetable staple (2–4 week usable fridge window). | — |
| **Fridge** | Produce Drawer | Spinach / Salad Greens | **58%** | Common weekday greens (~55–60%); shorter 4–6 day usable window, so kept conditional. | — |
| **Pantry** | Dry Pantry | Salt, Black Pepper, Olive / Cooking Oil, Pasta, Garlic Powder, Bread, Rice, Peanut Butter, Rolled Oats, Canned Beans | **81% – 98%** | BLS / USDA dry-goods staples with multi-month pantry life (>80% availability). | `GLUTEN` (pasta/bread), `PEANUT` (peanut butter) |
| **Freezer** | Freezer | Frozen Vegetables (72%), Frozen Berries (58%) | **58% – 72%** | Long-horizon backup produce that avoids the crisper-spoilage penalty. | — |

---

## 4. Cognitive Load & Stress Mechanics of Unactionable Suggestions

Behavioral science and human-factors research explain why an ungrounded meal suggestion is worse than asking one polite clarifying question:

1. **Working-Memory Overload (Cognitive Load Theory — Sweller):** Deciding what to eat requires simultaneous constraint satisfaction across time, hunger, nutrition goals, budget, household preferences, and perishable inventory. When an assistant proposes a dish with 3 missing ingredients, the user must mentally run a *gap-analysis and substitution loop* ("Do I have sourdough? No. Can I use regular bread? Do I have an avocado? No. Then what's the point of this suggestion?"). That shifts *extraneous cognitive load* back onto a tired user.
2. **Choice Overload & Decision Avoidance (Iyengar & Lepper; Schwartz):** Presenting an uninvited 3-item takeout deck on Turn 1 ("Sourdough Avocado Smash", "Steel-Cut Oats with Roasted Seeds", "Green Goddess Egg White Wrap") before establishing cook-vs-takeout forces premature comparison across an irrelevant choice set. Under morning time pressure or evening decision fatigue, irrelevant options increase anxiety and push users toward abandonment or default inertia.
3. **Expectation Violation & Perceived Incompetence:** Asking *"What about something more simple?"* is a clear distress/friction signal indicating *"your first answer missed my real-world constraints."* Responding with a still-aspirational grocery-store fantasy signals that the assistant is not listening — eroding trust faster than any UI glitch.
4. **The "Helpful Default" Principle:** Behavioral economics shows that under cognitive load, people succeed when friction is minimized through **one low-friction clarifying question** (never an interrogation) paired with **zero-assumption defaults** only when the user signals urgency ("I have 5 minutes, just tell me").

---

## 5. Polite Fridge & Pantry Discovery Patterns (Mobile vs. Web)

When `RelationshipMemory.knownIngredients` is empty (Day 1 or cold session) and the user makes an open-ended meal request (e.g., `"Need a healthy breakfast today"`), Pocket Chef follows a **Two-Beat Grounding Pattern** before committing to a full recipe or dining deck:

```mermaid
flowchart TD
    U["User asks open meal question<br/>(knownIngredients is empty)"] --> CheckUrgency{"Did user specify<br/>takeout or ingredients?"}
    CheckUrgency -- "Yes (ingredients given)" --> MatchPantry["Propose 1–2 grounded options<br/>using ONLY confirmed + Tier-1 staples"]
    CheckUrgency -- "Yes (explicit takeout)" --> TakeoutFlow["Clarify vibe/budget or give<br/>1–2 targeted dining picks"]
    CheckUrgency -- "No (ambiguous)" --> Orient["Beat 1: Warm orientation<br/>(<= 1 question, zero 3-card dump)"]
    Orient --> Surface{"Check DeviceContext"}
    Surface -- "Mobile (supportsCamera = true)" --> MobPrompt["Invite quick fridge/pantry photo,<br/>quick voice list, OR cook-vs-grab check"]
    Surface -- "Web (supportsCamera = false)" --> WebPrompt["Invite quick pantry text, photo upload,<br/>or 1-tap staple checklist"]
    MobPrompt --> OfferNudges["Emit conversational nudge chips:<br/>Share fridge / Basic staples / Clarify 'healthy'"]
    WebPrompt --> OfferNudges
```

### 5.1 Golden Rules for Polite Discovery

- **Never interrogate:** Strictly `<= 1` question mark per turn (existing Pocket Chef invariant). Combine orientation cleanly rather than firing a 4-question intake form.
- **Normalize an empty/sparse kitchen:** Frame pantry checks warmly ("Working with whatever's in the fridge, or grabbing something out?"), never judgmentally.
- **Offer an immediate escape hatch:** Pair the discovery prompt with conversational nudge chips (e.g., `"Use only basic staples"`, `"Show you my fridge"`, `"Grabbing something out"`) so a user in a rush can skip inventory sharing in a single tap.
- **Remember once, never nag again:** Once the user shares even 2–3 items (e.g., `"eggs, oats, peanut butter"`), persist them immediately into `RelationshipMemory.knownIngredients` and `learnedFacts` so subsequent turns build naturally on real inventory.

### 5.2 Surface-Specific Discovery Affordances

| Surface | `DeviceContext` Signals | Primary Discovery Modality | Secondary Modality | Example Chef Copy (Warm, Non-Pushy) |
| :--- | :--- | :--- | :--- | :--- |
| **Android / iOS Mobile** | `surface: "android" \| "ios"`, `supportsCamera: true` | **Quick Fridge / Pantry Camera Scan** (snap open door or shelf; extracts confirmed items into `knownIngredients`) | **Quick Voice Dump** ("eggs, spinach, tortillas") or 1-tap staple chips | *"Are you cooking at home or grabbing something on the way? If you're in the kitchen, snap a quick shot of the fridge or tell me 2–3 staples you've got—and tell me what 'healthy' means for you today (protein, steady energy, or something light)."* |
| **Web Desktop** | `surface: "web"`, `supportsCamera: false` | **1-Tap "Share Fridge / Pantry" Drawer** (toggle common Tier-1/Tier-2 staples or type 2–3 items inline) | **Photo Upload** (drag/drop fridge snapshot from desktop) or free-text list | *"Are we cooking from your kitchen or grabbing something out? Tap 'Share Fridge' below or rattle off 2–3 things you have on hand—and let me know whether 'healthy' today means high-protein, lighter, or steady morning energy."* |

### 5.3 Progressive Inventory Hydration (Zero-Prefill Compliant)

Per `apps/pocket-chef/AGENTS.md` (Zero-Prefill Day-1 Conversation):
- **Turn 0 / Cold Start:** `knownIngredients` MUST remain `[]` — never pre-populate fake pantry items.
- **Turn 1–2 Discovery:** Any ingredients typed, checked via the Web "Share Fridge / Pantry" helper, or scanned via Mobile camera hydrate `knownIngredients` via `nl-parser.ts` / `POST /api/v1/chef/stream`.
- **Earned Graduation:** Only after the user actively uses pantry items across turns may Pocket Chef politely offer to graduate the `pantry` (`On Hand`) module into `My Kitchen` — strictly on user consent and never on Turn 1.

---

## 6. Research-to-Code Traceability

| Research Principle | Code / Evaluation Enforcement |
| :--- | :--- |
| Three-tier pantry availability (`universal_staple`, `common_conditional`, `perishable_never_assume`) | `apps/pocket-chef-api/src/domain/pantry-likelihood.ts` |
| US fridge & pantry regional likelihood preload (`regionCode: "US"`, zone & allergen filtering) | `getRegionalKitchenPreload` in `apps/pocket-chef-api/src/domain/pantry-likelihood.ts` + `GET /api/v1/kitchen/preload` |
| Direct Confirm / Don't Have (`dismiss`) / Restore actions on preloaded items | `food_picture.kitchen_item` in `apps/pocket-chef-api/src/server.ts` |
| Deterministic unverified perishable detector | `detectUnverifiedPerishableAssumptions(text, knownIngredients)` |
| Surface-aware fridge/pantry discovery prompting | `buildSystemPromptWithCalibration` in `apps/pocket-chef-api/src/llm-provider.ts` |
| Web "Share Fridge / Pantry" staple helper & preloaded US Kitchen view | `apps/pocket-chef-api/src/web-client.ts` |
| Actionability & Premature-Dump penalties (0–10 each + hard disqualifier) | `apps/pocket-chef-api/src/domain/chef-rubric.ts` |
