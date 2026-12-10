# RFC-0006: Pocket Chef — Bounded Relational Food Companion (Takeout & Dining Wedge)

- **Status:** `Exploring`
- **Date:** 2026-12-10
- **Author:** Stefan + Gemini
- **Related:** `apps/pocket-chef/`, `apps/pocket-chef-api/`, [Pocket Chef Drive Folder](https://drive.google.com/drive/folders/1lAoi415yKeNrdnblQ2vk9NoIHQypxAqs)

---

## 1. What It Is (Executive Thesis: Universal Hypothesis, Bounded v0/v1 Audience)

Pocket Chef's long-term hypothesis remains unchanged: build a food companion flexible enough for anyone that earns a genuine relationship with the user and compiles a calm, lovable permanent interface over time via **A2UI v1.0** (`pocketchef/relationship-ui/v1`).

However, current technology and data-collection realities require narrowing the v0/v1 audience from *"all human compute for food"* to a bounded domain where flexibility is achieved without excessive user data entry:

- **The Private-State Tax of Home Cooking:** Good home-cooking decisions depend on continuously accurate private state—what is in the fridge, what is half-used, what is expiring, and what kitchen gear is available. Even with fridge photos and probabilistic decay, fighting pantry entropy creates friction before the relationship is earned.
- **The Public-State Advantage of Takeout & Dining Out:** The inventory of the outside food world (open hours, distance, menus, price tiers, cuisine, reviews, and vibe) is already public via APIs such as Google Places. The user supplies only lightweight, in-the-moment intent, allowing A2UI to shine immediately while personal context is earned passively.

**Bounded v0/v1 Audience:** Frequent takeout and dining-out users (solo, couples, or small groups eating out or ordering 3+ times per week) who want to move from reactive, autopilot ordering toward a more satisfying, intentional personal food flow.

---

## 2. Problem It Solves: Relational Hospitality vs. Recommendation Engine

Pocket Chef is explicitly **not** a transactional food recommendation engine (Yelp, Google Maps, or DoorDash with a chat wrapper). A recommendation engine optimizes for the immediate click—which traps users in a filter bubble of their own worst autopilot habits.

A human hired as a personal food companion builds an intimate, evolving understanding of what **"ideal takeout"** looks like for that specific person:

- **Multi-Axis Ideal Takeout Model:** Almost nobody optimizes for a single variable. A user's ideal meal is a shifting blend of **value, portion/quantity, cultural authenticity, exploring new spots vs. reliable comfort, speed/convenience, and getting healthier while still eating genuinely tasty food**.
- **Uncovering Hidden Weights:** Users often state aspirational goals (*"I want to eat healthier"*) while their actual behavior reveals unspoken drivers (stress relief on late Thursdays, craving crunch or warmth, avoiding long waits, or wanting leftovers for tomorrow's lunch). The Chef models both explicit goals and revealed hidden weights inside `RelationshipMemory` and `AgentBehaviorPolicy`.
- **Intimate Hospitality, Surprises & Food Knowledge:** Like a great host or food-obsessed friend, the Chef keeps interactions warm, personal, and unhurried—introducing calibrated surprises to break ruts and sharing practical food knowledge (what dish to actually order, why a regional spot stands out, or how a swap hits the same craving with better value or energy) via `CulinaryNoteCard` and `Chef's Notes`.

---

## 3. The Core Engine: Feedback Loop Extraction

The defining capability of v0/v1 is not search—it is **extracting high-signal feedback loops from available information** to create a lovable experience without making the user feel interrogated.

Building directly on `apps/pocket-chef`'s `RemoteEvalClient` and `apps/pocket-chef-api`'s `<eval_loop_calibration>`, the Chef extracts signal across four low-friction layers:

1. **Passive Ambient Context:** Automatic time of day, day of week, location/neighborhood, and weather—zero typing required.
2. **In-Decision Signals:** Which option the user picks, which they skip, and 1-tap rejection reasons (*"too heavy tonight," "too far," "not in the mood for noodles"*) that immediately update hidden weights.
3. **Lightweight Post-Meal Micro-Checks:** A single 2-second follow-up card (*"How did that hit?"* with chips like `Hit the Spot`, `Great Value`, `Too Heavy`, `Add to Rotation`, `Never Again`) that closes the loop between expectation and reality.
4. **Conversational Nuance:** Casual remarks (*"I'm beat today," "want something bright," "trying to spend less this week"*) parsed into provenance-backed memory without upfront forms.

---

## 4. The Approachable Habit Mirror (Trust Ramp)

A real relationship doesn't just enable autopilot—it gently exposes habit friction and guides growth toward an **ideal flow**. Because premature critique feels preachy or intrusive, the Habit Mirror scales progressively on a **trust ramp** calibrated to the user:

| Trust Stage | Trigger / Cadence | Hospitality Posture | Example Chef Behavior |
|---|---|---|---|
| **Stage 1: Listening & Warmth** | Sessions 1–3 | Pure hospitality, zero judgment, zero prefilled guesses | Learn baseline rhythm, deliver quick high-hit takeout wins, and establish 2-second post-meal micro-checks. |
| **Stage 2: Curious Reflection** | Sessions 4–10 | Light, approachable observations + calibrated surprises | Surface gentle patterns (*"Late Thursdays usually turn into heavy pickup—want something fast and crisp instead?"*) and include 1 stretch/wildcard pick alongside safe favorites. |
| **Stage 3: Ideal Flow Partnership** | Week 3+ | Proactive growth coaching grounded in earned trust | Co-design the user's weekly flow across value, novelty, cultural exploration, and tasty-healthy defaults; flag autopilot drift early with appetizing alternatives and culinary context. |

---

## 5. A2UI v1.0 Scope Within Bounds (`pocketchef/relationship-ui/v1`)

Narrowing to takeout and dining out lets A2UI v1.0 flex across decision contexts and relationship stages without maintaining high-entropy private pantry state:

| Relationship Moment | Compiled A2UI Surface | Active Modules / Primitives |
|---|---|---|
| **In-the-Moment Decision** | 2 aligned picks + 1 calibrated **Surprise / Stretch** card, tagged by which priorities they hit (value, portion, cultural, tasty-healthy) rather than raw star ratings | Decision cards, `Saved Spots`, `CulinaryNoteCard` |
| **Habit Mirror & Trade-Off** | Approachable pattern card contrasting a recurring autopilot loop against a better-aligned alternative, gated by trust stage | Trade-off / reflection card, `Weekly Spend` |
| **Feedback Loop Micro-Check** | 1-tap post-meal outcome card capturing satisfaction, energy, and value in 2 seconds to update hidden weights | Micro-feedback chips (`Helpful` / `Coach` + outcome tags) |
| **Earned Permanent Home ("Ideal Flow")** | Calm, evolving home surface showing current taste priorities, comfort-vs-discovery balance, saved rotation, and quiet habit insights | Earned modules: `Saved Spots`, `Weekly Spend`, `Chef's Notes` |

**Deferred from v0/v1 (kept in architecture for later expansion):** `On Hand` pantry tracking, `Grocery List` aisle checklists, fridge OCR, multi-day recipe calendars, and Instacart cart handoff.

---

## 6. Validation Wedge, Metrics & Triggers to Revisit

**Hard Constraint (90/10 Wedge):** Validate the conversation-first feedback loop, hidden-weight learning, trust-ramped habit mirror, and earned A2UI home surface with **5 frequent takeout/dining-out users over 1–2 weeks** before expanding back into home cooking or heavy backend integrations.

- **Primary KPI:** **Weekly Decisions Beating Default** — number of takeout/dining choices per week where the user confirms the outcome beat their usual autopilot default (or adopts a Chef-introduced spot/habit), with voluntary return in Week 2.
- **Secondary Diagnostics:** Post-meal micro-check completion rate (target `>= 60%`); calibrated surprise acceptance rate; habit-mirror engagement vs. dismissal rate; earned permanent surface graduation acceptance.
- **Kill / Pivot Criteria:** If fewer than 2 of 5 test users return voluntarily in Week 2, or if feedback micro-check completion falls below 40%, pivot the feedback loop and hospitality tone before expanding scope.

### Triggers to Promote to an ADR / Expand Scope

- [ ] At least 3 of 5 beta users voluntarily return in Week 2+ and complete `>= 60%` of post-meal micro-checks.
- [ ] Hidden-weight calibration and Stage 2–3 habit-mirror nudges demonstrably shift at least one recurring autopilot pattern without increasing dismissals.
- [ ] Users organically pull the Chef into home-cooking/grocery workflows (justifying re-enabling `On Hand` and `Grocery List` modules).

---

## 7. References

- [`apps/pocket-chef/README.md`](../../apps/pocket-chef/README.md) — v0.4.0 Android Compose + A2UI v1.0 app
- [`apps/pocket-chef-api/README.md`](../../apps/pocket-chef-api/README.md) — v0.4.0 SSE server, `OpenEndedCoachEngine`, `AllergenFirewall`, `takeout-companion.ts`, and `<eval_loop_calibration>`
- [Google Drive: 03 — RFC: Bounded Relational Food Companion](https://docs.google.com/document/d/159MY0W4gNTc3-VAFeJ6MjOFEL6n5IvLmej_qMU9Wcso/edit)

---

## 8. Implementation & Holistic SDLC Status (`v0.4.0`)

- **Pure Functional Core (1:1 Android + API Parity):** Implemented `TrustStage`, `TakeoutAxes`, `TakeoutRejectionReason`, `MicroCheckOutcome`, and `buildHabitMirrorInsight` in both `apps/pocket-chef` (`TakeoutCompanionModels.kt`, wired into `RelationshipMemory`) and `apps/pocket-chef-api` (`src/domain/takeout-companion.ts`, wired into `RelationshipMemory` and `VALID_SIGNAL_TYPES` with `micro_check_completed`).
- **Versioning & Release Automation:** Bumped both apps to `v0.4.0` (`versionCode = 4` / `0.4.0-demo` on Android, `0.4.0` on `@cmp/pocket-chef-api` + `/health` + `/evals`) and registered both in `release-please-config.json` and `.release-please-manifest.json`.
- **Automated UAT & Governance:** Added live HTTP UAT scenario `UAT-POCKET-CHEF-001` in `uat/manifest.json` so `mise run uat` / `@cmp/factory uat` boots the production server entrypoint and verifies `/health` (`status: ok`, `version: 0.4.0`, `catalogId: pocketchef/relationship-ui/v1`). Human-in-the-loop UAT (5 takeout users over 1–2 weeks) remains the next gate before promoting RFC-0006 to an ADR.
