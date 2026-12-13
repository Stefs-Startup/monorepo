# Web & Mobile 1:1 Sync, Permission-Gated Health Integrations, and Conversational Nudge Design

> **Status:** Active Architecture Specification  
> **Scope:** `@cmp/pocket-chef-api` ([`apps/pocket-chef-api/src/`](../../apps/pocket-chef-api/src/)), Pocket Chef Web Client, Pocket Chef Android ([`apps/pocket-chef/`](../../apps/pocket-chef/README.md)), and planned iOS Swift/KMP client  
> **Related Docs:** [Household Pantry Likelihood Research](./household-pantry-likelihood-research.md) · [Persona Taxonomy & 100-Point Rubric](./persona-taxonomy-and-rubric.md)

---

## 1. Design Goals

Users move fluidly across devices during a single meal arc: asking for breakfast ideas on a desktop browser before commuting, snapping a fridge photo on Android/iOS at home, or checking a saved grocery/cook plan on mobile at the store. Pocket Chef treats **Web, Android, and iOS as interchangeable windows onto one continuous `RelationshipMemory`**, while adapting affordances (camera scan, Health Connect, Apple HealthKit, desktop checklist) to the active surface via `DeviceContext`.

Four invariants govern this architecture:
1. **1:1 Session & Memory Parity:** Any `sessionId` created on Web can be opened on Android/iOS (and vice versa) with identical `RelationshipMemory`, `learnedFacts`, `hardAllergens`, `knownIngredients`, `graduatedModules`, and `deviceContext`.
2. **Meaning Before Metrics (Health Onboarding):** Never assume what `"healthy"` means to a user, and never push native health permissions before clarifying the user's goal in plain language.
3. **Zero-PII Biomarker Abstraction:** Raw health records (exact glucose readings, calorie logs, weight, step logs) stay strictly on-device; only a user-approved, scrubbed `healthGoalSummary` crosses the wire to `@cmp/pocket-chef-api` and never enters OTLP traces or eval queues as PII.
4. **Conversational Nudges Over Scripted Add-Ons:** Quick-reply chips and card actions must invite real dialogue (explaining *"why"*, sharing the fridge, swapping unavailable ingredients, clarifying goals) rather than locking users into scripted menu buttons.

---

## 2. 1:1 Web + Mobile Session & Memory Sync Architecture

### 2.1 Shared Domain Contract (`DeviceContext` + `RelationshipMemory`)

`DeviceContext` is persisted as an optional, backward-compatible field on `RelationshipMemory` (`apps/pocket-chef-api/src/domain/models.ts`):

```ts
export type ClientSurface = "web" | "android" | "ios";
export type HealthPlatform = "health_connect" | "apple_health" | "none";

export interface DeviceContext {
  readonly surface: ClientSurface;
  readonly supportsCamera: boolean;
  readonly healthPlatform: HealthPlatform;
  readonly healthConnected?: boolean;
  readonly healthGoalSummary?: string | null;
}
```

| Field | Semantics | Web Default | Android Default | iOS Default |
| :--- | :--- | :--- | :--- | :--- |
| `surface` | Active client runtime rendering the A2UI v1.0 stream | `"web"` | `"android"` | `"ios"` |
| `supportsCamera` | Whether instant fridge/pantry camera capture is available | `false` (file upload supported) | `true` | `true` |
| `healthPlatform` | Native OS health store bridge available on the active device | `"none"` | `"health_connect"` | `"apple_health"` |
| `healthConnected` | Whether the user explicitly opted into native health sync on a mobile surface | `false` (preserves synced mobile status when joined) | `false` until granted | `false` until granted |
| `healthGoalSummary` | Scrubbed, non-PII culinary intent summary (e.g., `"high-protein mornings, steady blood sugar"`) | `null` or user-stated goal | `null` or on-device summary | `null` or on-device summary |

### 2.2 End-to-End Sync Topology

```mermaid
sequenceDiagram
    participant Web as Web Client (Browser)
    participant API as @cmp/pocket-chef-api (SSE + REST)
    participant Mob as Mobile Client (Android / iOS)
    participant OS as Health Connect / HealthKit (On-Device)

    Web->>API: POST /api/v1/sessions { deviceContext: { surface: "web", supportsCamera: false, healthPlatform: "none" } }
    API-->>Web: 201 { sessionId, memory, policy }

    Web->>API: POST /api/v1/chef/stream { sessionId, message: "Need a healthy breakfast today", deviceContext }
    API-->>Web: SSE event: a2ui (ChefBubble + QuickReplies)
    API-->>Web: SSE event: memory (updated learnedFacts + deviceContext)

    Note over Web,Mob: User copies or resumes same sessionId on Mobile

    Mob->>API: GET /api/v1/sessions/:sessionId
    API-->>Mob: 200 { sessionId, memory (learnedFacts, knownIngredients, hardAllergens), policy }

    Mob->>OS: User opts in -> request native read permissions (on-device)
    OS-->>Mob: Local records -> summarized on-device to Zero-PII healthGoalSummary

    Mob->>API: POST /api/v1/chef/stream { sessionId, message, deviceContext: { surface: "android", supportsCamera: true, healthPlatform: "health_connect", healthConnected: true, healthGoalSummary } }
    API-->>Mob: SSE event: a2ui + SSE event: memory (synced state)

    Web->>API: GET /api/v1/sessions/:sessionId
    API-->>Web: 200 { memory with mobile-hydrated knownIngredients + healthGoalSummary }
```

### 2.3 Wire Endpoints & Persistence Rules

| Endpoint | Direction | Sync Behavior |
| :--- | :--- | :--- |
| `POST /api/v1/sessions` | Client → API | Creates or hydrates a session; accepts optional `deviceContext` and persists it on `session.engineState.memory.deviceContext`. |
| `GET /api/v1/sessions/:sessionId` | Client → API | Returns canonical `RelationshipMemory` (including `deviceContext`, `learnedFacts`, `knownIngredients`, `hardAllergens`, `graduatedModules`) and active `AgentBehaviorPolicy`. Used by both Android `RemoteSseA2UiTransport` and Web's **Sync Session ID** load control. |
| `POST /api/v1/chef/stream` | Client → API (SSE) | Accepts optional `deviceContext` alongside `sessionId`, `message` / `clientAction`, and W3C `traceparent`. Merges updated surface capability fields into `memory.deviceContext` (preserving `healthGoalSummary` and `healthConnected` when switching temporarily from mobile back to web), persists both deterministic `nl-parser.ts` extractions and LLM-observed `learnedWeights` (`hiddenWeightsObserved`) into deduplicated, Zero-PII-scrubbed `RelationshipMemory.learnedFacts`, and streams `a2ui`, `memory`, and `done` SSE events. |
| `GET /api/v1/evals/sessions/:sessionId/scorecard` | Inspector → API | Returns the live **100-Point Relational & Actionability Scorecard** + `hardDisqualifiers` computed over the session's full-fidelity `TraceRecord`s (including rendered card texts, quick-reply labels, known ingredients, and `learnedFactCount`). |

### 2.4 Cross-Surface State Merge Semantics

When a user switches from **Android** (`healthConnected: true`, `healthGoalSummary: "post-run protein focus"`) to **Web** (`surface: "web"`, `supportsCamera: false`, `healthPlatform: "none"`):
- **Active capability fields overwrite immediately:** `surface`, `supportsCamera`, and `healthPlatform` reflect the device *currently in the user's hand* so Pocket Chef never tells a desktop user to "point your phone camera at the fridge" or "open Apple Health here."
- **Durable relationship state persists:** `learnedFacts`, `knownIngredients`, `hardAllergens`, `healthGoalSummary`, and `graduatedModules` remain intact across device hops.
- **Offline fallback parity (Android):** On Android, `ServerConfigStore` persists `sessionId`, `RelationshipMemory`, and `AgentBehaviorPolicy` in Jetpack `DataStore` (`pocket_chef_prefs`). If `RemoteSseA2UiTransport` times out or receives HTTP 5xx, `SwitchableChefTransport` falls back to `LocalChefAgentEngine` while keeping the same memory snapshot.

### 2.5 Fixing the "Zero Learned Facts" Bug

In the original breakfast dogfooding run, Turn 2 still displayed `"No learned facts yet"` even after the user stated `"Need a healthy breakfast today"` and `"What about something more simple"`. Sync fixes this at two layers:
1. **Deterministic NLP Extraction (`nl-parser.ts`):** Immediately captures durable preference cues (`"healthy breakfast"`, `"high protein"`, `"simple"`, `"low effort"`, `"blood sugar"`, `"workout"`, `"eat cleaner"`, `"dairy-free"`, etc.) into `RelationshipMemory.learnedFacts` on the very turn they appear.
2. **LLM Weight Persistence (`llm-provider.ts` → `server.ts`):** Surfaces `hiddenWeightsObserved` / `learnedWeights` from `ChefTurnSpec` in `LlmGenerationResult`, scrubs them via `ZeroPiiScrubber`, deduplicates against existing facts, and appends them to `RelationshipMemory.learnedFacts` before emitting the SSE `memory` frame.

---

## 3. Polite, Permission-Gated Health Onboarding

### 3.1 Step 1: Clarify What "Healthy" Means Before Assuming

"Healthy" is deeply subjective and context-dependent. Treating it as a fixed stereotype (avocado toast, egg whites, low-fat salads) alienates users whose actual goal is different:

| User's Mental Model of "Healthy" | Typical Culinary Direction | Why Blind Assumption Fails |
| :--- | :--- | :--- |
| **High-protein / Satiety** | Eggs, Greek yogurt, cottage cheese, beans, lean meat | Suggesting plain oats + fruit leaves them starving by 10 AM |
| **Steady energy / Blood sugar** | Protein + fiber + healthy fat pairing; lower glycemic spikes | Suggesting sweet smoothies or toast-only triggers mid-morning crash |
| **Lighter / Calorie-conscious** | Volume-rich, lower-oil, balanced portions | Suggesting dense nut-butter/avocado bowls overshoots their target |
| **Workout recovery / Athletic** | Carbs + 25–40g protein timed around training | Suggesting a tiny egg-white wrap under-fuels recovery |
| **Whole-food / Minimally processed** | Real basic staples, less takeout sodium/seed oils | Dumping a 3-item takeout deck directly contradicts the goal |

**Interaction Contract:**
- On the first turn where a user expresses a health goal without specifying its meaning, Pocket Chef asks **one warm clarifying question** (combined with the cook-vs-takeout / kitchen check if needed) offering 2–3 concrete poles (e.g., *high-protein, steady energy, or something lighter*) — never lecturing or counting calories unsolicited.
- Once clarified, persist the user's definition into `RelationshipMemory.learnedFacts` and `deviceContext.healthGoalSummary`.

### 3.2 Step 2: Native Mobile Health Bridges (Strict Opt-In)

When `deviceContext.healthPlatform` is `"health_connect"` (Android) or `"apple_health"` (iOS) **and** `deviceContext.healthConnected` is not yet `true`, Pocket Chef may offer **one low-pressure, optional invitation** *after* the user signals a health goal (never on a cold Turn 0 welcome screen, and never repeated if declined):

> *"If you ever want me to factor in your workouts or nutrition targets automatically, you can optionally connect Health Connect — totally up to you, we can also just go by feel."*

#### Android: Jetpack Health Connect (`health_connect`)

- **Manifest Permissions (`apps/pocket-chef/app/src/main/AndroidManifest.xml` when enabled):**
  - `android.permission.health.READ_NUTRITION`
  - `android.permission.health.READ_ACTIVE_CALORIES_BURNED`
  - `android.permission.health.READ_EXERCISE`
  - `android.permission.health.READ_BLOOD_GLUCOSE` *(strictly optional, only if user selects blood-sugar focus)*
- **Runtime Permission Flow:**
  - Use `HealthConnectClient.permissionController.getGrantedPermissions()` to check exact grant status deterministically.
  - Trigger `PermissionController.createRequestPermissionResultContract()` **only** after the user taps an explicit `"Connect Health Connect"` CTA (never on app launch).
  - Support partial grants cleanly (e.g., user grants `READ_EXERCISE` but denies `READ_BLOOD_GLUCOSE` → summarize only workout timing).
- **On-Device Abstraction:** Compute a short qualitative string on-device (e.g., `"morning workouts ~4x/wk; favors 30g+ protein breakfast"`). Never transmit raw `BloodGlucoseRecord` or `NutritionRecord` time series to the backend LLM.

#### iOS: Apple HealthKit (`apple_health`)

- **Info.plist Keys:**
  - `NSHealthShareUsageDescription`: Plain-language explanation that Pocket Chef reads selected workout/nutrition summaries strictly on-device to tailor meal suggestions.
- **Runtime Authorization Flow:**
  - Guard with `HKHealthStore.isHealthDataAvailable()`.
  - Request read-only `HKObjectType` permissions via `requestAuthorization(toShare: [], read: requestedTypes)` for `.activeEnergyBurned`, `.dietaryEnergyConsumed`, `.dietaryProtein`, and optionally `.bloodGlucose`.
  - **Apple Privacy Asymmetry Handling:** Unlike Android Health Connect, iOS intentionally hides whether a user denied read access (`requestAuthorization` succeeds and queries simply return empty samples). Pocket Chef must treat empty query results gracefully without accusing the user of denying permissions or re-prompting in a loop: confirm connection calmly and rely on conversational goals when no samples are present.

#### Web Desktop (`healthPlatform: "none"`)

- Never suggest opening Health Connect or Apple Health on a desktop browser.
- Provide lightweight conversational chips (`"High protein"`, `"Steady energy"`, `"Lighter meal"`, `"Post-workout"`) and honor any `healthGoalSummary` already synced from a mobile device on the same `sessionId`.

### 3.3 Privacy, Consent & Zero-PII Telemetry Guardrails

1. **Explicit Opt-In & One-Tap Disconnect:** Disconnecting health sync clears `deviceContext.healthConnected = false` and wipes `deviceContext.healthGoalSummary` immediately across client and server.
2. **Zero-PII OTLP Boundary:** `@cmp/observability` and `EvalStore` scrub all trace attributes, prompt excerpts, and card texts (`scrubEvalText`). Only boolean capability flags (`healthPlatform`, `healthConnected`) and non-PII rubric scores are exported to Datadog OTLP — never raw medical readings, user names, emails, or addresses.
3. **No Medical Advice:** Pocket Chef is a culinary coach, not a clinician. When blood sugar or clinical conditions arise, focus strictly on culinary composition (protein/fiber/fat balance, cooking methods) without diagnosing or prescribing medical regimens.

---

## 4. Conversational Nudge Chip & Card Integrity Design

### 4.1 Why Scripted Add-On Chips Fail

In the original breakfast screenshot, bottom quick-reply chips acted as rigid form buttons (`"Order Sourdough Avocado Smash"`, `"Add steel-cut oats"`, `"More spots"`). When the assistant's premise was wrong, none of the chips gave the user a natural way to push back, ask *why*, or correct the assistant's assumptions.

### 4.2 Canonical Nudge Taxonomy (`nudgeKind`)

`ChefQuickReplySpec` (`apps/pocket-chef-api/src/domain/chef-turn-compiler.ts`) introduces an optional `nudgeKind` classification so both prompt generation and the 100-point rubric can guarantee genuine conversational agency:

| `nudgeKind` | Purpose | Example Chip Labels |
| :--- | :--- | :--- |
| `explain_why` | Invites the Chef to justify a pick or trade-off transparently | `"Why did you pick this?"`, `"Why this over takeout?"` |
| `share_pantry` | Low-friction invitation to share real kitchen inventory | `"Here's what's in my fridge"`, `"Snap my fridge"` *(mobile)*, `"Share my staples"` *(web)* |
| `clarify_goal` | Lets the user define subjective goals in their own words | `"What I mean by healthy..."`, `"I want high protein"`, `"Just need 5-min simple"` |
| `connect_health` | Non-pushy optional mobile bridge (only when `healthPlatform !== "none"` and `!healthConnected`) | `"Optionally connect Health Connect"`, `"Sync Apple Health goals"` |
| `swap_staples` | Escapes missing/perishable ingredients immediately | `"Use only basic staples"`, `"Swap out the perishable stuff"` |
| `next_move` | Advances once alignment is established (cooking steps, order tweaks, save note) | `"Walk me through cooking this"`, `"Save this to Chef's Notes"` |

**Turn Composition Rule:**
- Emit **2 to 4** concise chips per turn (`<= 64` chars each).
- At least **1–2 chips per turn** must be dialogue/agency nudges (`explain_why`, `share_pantry`, `clarify_goal`, `swap_staples`, or surface-appropriate `connect_health`) — never a row of purely transactional menu-selection buttons.
- Recommendation cards (`DiningSpotsCard`, `ChoiceDeckCard`, `CulinaryNoteCard`) expose a dedicated **"Why this?"** action that triggers a grounded explanation turn without losing context.

### 4.3 Word-Boundary Integrity & Zero-Clipping UI Contract

Dogfooding screenshots revealed mid-word truncation such as `"red pepper on the si"` and `"cool down the"` caused by raw `.slice(0, N)` limits in `chef-turn-compiler.ts` combined with tight CSS clamping.

To eliminate truncated copy permanently:
1. **Compiler (`chef-turn-compiler.ts`):** Replace raw `.slice()` with pure `truncateAtWordBoundary(text, maxChars)` and raise field budgets (`orderThis <= 280`, `whyItFits <= 300`, `summary <= 600`) so real culinary guidance fits cleanly without chopping mid-word or trailing off on an article/preposition.
2. **Web Client (`web-client.ts`) & Android (`A2UiCatalogRenderer.kt`):** Render full card copy with natural text wrapping (`overflow-wrap: anywhere` / unrestricted multi-line `Text` in Compose) rather than single-line ellipsis truncation on primary advice fields.
3. **Rubric Enforcement (`chef-rubric.ts`):** Any rendered card string (`orderThis`, `whyItFits`, `subtitle`, `summary`) ending in a cut word or dangling incomplete clause triggers an automatic **Mid-Word Truncation Hard Disqualifier** ([Persona Taxonomy & Rubric](./persona-taxonomy-and-rubric.md)).

---

## 5. Web Client Verification Surface (`http://127.0.0.1:8787/`)

To test Web + Mobile sync and native health flows deterministically before building native iOS or requiring a physical Android device for every iteration, the Web Client (`apps/pocket-chef-api/src/web-client.ts`) exposes:
- **Surface Switcher** in the Observability & Loop Inspector:
  - `Web Desktop` (`surface: "web"`, `supportsCamera: false`, `healthPlatform: "none"`)
  - `Android (Camera + Health Connect)` (`surface: "android"`, `supportsCamera: true`, `healthPlatform: "health_connect"`)
  - `iOS (Camera + Apple Health)` (`surface: "ios"`, `supportsCamera: true`, `healthPlatform: "apple_health"`)
- **Sync Session ID** copy/load bar (`GET /api/v1/sessions/:sessionId`) and **Mobile API Endpoint** copy bar to verify live 1:1 state handoff across tabs or between Web and Android emulator/device.
- **"Share Fridge / Pantry" Helper** next to the composer (quick Tier-1/Tier-2 staple toggles, free-text pantry entry, and simulated fridge photo scan in Android/iOS mode).
- **"Why this?" Card Action** and **Live 100-Point Scorecard & Disqualifiers** panel updated after every turn.

---

## 6. Always-On Tailscale Homelab Topology & Compute Split

Because Android enforces `cleartextTrafficPermitted="false"` for all non-loopback hosts (`apps/pocket-chef/app/src/main/res/xml/network_security_config.xml`), physical devices must reach `@cmp/pocket-chef-api` over **system-trusted HTTPS** so live SSE turns and offline `eval_queue.jsonl` feedback flushes reach Datadog reliably.

### 6.1 Always-On Relay Node (`raspberrypi` via Tailscale Serve HTTPS)

- **Endpoint:** `https://raspberrypi.tail9b71e5.ts.net:8787` (private tailnet-only Let's Encrypt HTTPS via `tailscale serve --bg --https=8787 http://127.0.0.1:8787`).
- **Runtime Stack:** Lean `node:22-alpine` non-root Docker container (`apps/pocket-chef-api/Dockerfile` + `apps/pocket-chef-api/deploy/homelab/docker-compose.yml`) deployed to `pi:~/stacks/pocket-chef` via `mise run deploy:pocket-chef:homelab` (`scripts/deploy-pocket-chef-homelab.sh`).
- **Infra Hardening:**
  - Zero third-party npm dependencies (sub-2 MB app layer, <50 MB runtime RAM).
  - SD-card log rotation (`max-size: 10m`, `max-file: 3`), `init: true`, `no-new-privileges:true`, built-in Docker `HEALTHCHECK` against `/health`, and graceful `SIGTERM` drain.
  - `X-Accel-Buffering: no` on `/api/v1/chef/stream` so reverse proxies flush SSE chunks immediately.
  - Atomic Zero-PII session snapshot persistence (`sessions.json`) alongside `traces.jsonl`, `feedback.jsonl`, `signals.jsonl`, and `behavior-policy.json` in `~/stacks/pocket-chef/data` — automatically covered by the Pi's daily 3-2-1 `restic` backup (`local + GCS + Windows SFTP`).
  - Tagged `DD_ENV=homelab` in Datadog (`otlp.datadoghq.com`, `api.datadoghq.com`, `http-intake.logs.datadoghq.com`) to separate always-on dogfood telemetry from local workstation runs.

### 6.2 Baked-In Android & Web Defaults

- **Android (`apps/pocket-chef/app/build.gradle.kts`, `ServerConfigStore.kt`, `PocketChefApp.kt`):**
  - `BuildConfig.DEFAULT_POCKET_CHEF_SERVER_URL` defaults to `https://raspberrypi.tail9b71e5.ts.net:8787` (overridable via `-PpocketChefDefaultServerUrl=...` or `POCKET_CHEF_DEFAULT_SERVER_URL`).
  - Fresh installs automatically connect to the always-on Tailscale HTTPS endpoint and flush `eval_queue.jsonl` on launch and after turns; tapping **Clear URL** persists an explicit empty string so offline/local mode still works cleanly.
  - **Server & Eval Loop** exposes a 1-tap **Homelab (Tailscale)** button alongside **Emulator (`10.0.2.2:8787`)** and **Clear URL**.
- **Web Companion:** Accessible from any tailnet device at `https://raspberrypi.tail9b71e5.ts.net:8787/` (and bookmarked on the Glance homelab dashboard at `https://home.tail9b71e5.ts.net`).

### 6.3 Role of the Windows PC (`win-wsl`, 12 cores / 23 GiB RAM)

- `@cmp/pocket-chef-api` itself is I/O-bound (<1% CPU, ~45 MB RAM) and runs best on the 24/7 Raspberry Pi so live mobile turns and feedback flushes never depend on Wake-on-LAN or Windows sleep state.
- The Windows PC (`stefans-windows-1.tail9b71e5.ts.net`) has direct tailnet reachability to `https://raspberrypi.tail9b71e5.ts.net:8787` and is reserved for bursty heavy compute: parallel persona eval sweeps (`mise run eval:pocket-chef:homelab`), heavy monorepo/Android Gradle builds, or future local-LLM inference via Ollama (`https://llm.tail9b71e5.ts.net/v1`) if swapping off Gemini later.
