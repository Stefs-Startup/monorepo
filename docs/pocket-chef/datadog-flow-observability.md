# Pocket Chef — End-to-End Datadog Flow Observability

> **Status:** Active  
> **Scope:** `@cmp/observability`, `@cmp/pocket-chef-api` (`pocket-chef-api`), and Pocket Chef Web Companion (`pocket-chef-web`)  
> **Related Specs:** [Household Pantry Likelihood Research](./household-pantry-likelihood-research.md) · [Web & Mobile Sync and Health Integrations](./web-mobile-sync-and-health-integrations.md) · [Persona Taxonomy & 100-Point Scorecard Rubric](./persona-taxonomy-and-rubric.md)

---

## 1. End-to-End Flow Telemetry Architecture

Every Pocket Chef interaction — whether initiated from the Web Companion, an Android/iOS client syncing 1:1 over `/api/v1/sessions`, or the automated 6-persona live evaluator (`eval-cli.ts --mode=live`) — is correlated end-to-end using a single **W3C `traceparent`** header (`00-<32-hex-traceId>-<16-hex-spanId>-01`).

Zero third-party telemetry SDKs are required at runtime. `@cmp/observability` exports pure, Zero-PII-scrubbed HTTP/JSON payloads directly to all three Datadog backend intakes plus optional Browser RUM in the Web Companion:

```mermaid
flowchart LR
  subgraph Client["Clients (Web / Android / iOS / Eval CLI)"]
    UI["User Action / Chat Turn\n(W3C traceparent)"]
    RUM["Datadog Browser RUM\n(pocket-chef-web)\naddAction + pocket_chef.surface"]
  end

  subgraph API["@cmp/pocket-chef-api (server.ts + eval-store.ts)"]
    Turn["POST /api/v1/chef/stream\nexecuteTurn()"]
    Stages["Child Waterfall Stages\n1. pocket_chef.nl_parse\n2. pocket_chef.llm.generate\n3. pocket_chef.allergen_firewall\n4. pocket_chef.a2ui.compile"]
    Signals["POST /api/v1/evals/signal\nPOST /api/v1/evals/feedback\nPOST /api/v1/evals/persona-report"]
    Scrub["Zero-PII Scrubber\n(emails, JWT, Bearer, API keys,\nSHA-256 session pseudonym)"]
  end

  subgraph Datadog["Datadog Intake (DD_SITE)"]
    APM["APM Traces (OTLP/HTTP)\nhttps://otlp.<DD_SITE>/v1/traces"]
    Metrics["Custom Metrics (v2 Series)\nhttps://api.<DD_SITE>/api/v2/series"]
    Logs["Correlated JSON Logs (v2)\nhttps://http-intake.logs.<DD_SITE>/api/v2/logs"]
    RumIntake["Browser RUM Sessions & Actions"]
  end

  UI -->|"W3C traceparent"| Turn
  UI -->|"W3C traceparent"| Signals
  UI --> RUM
  RUM --> RumIntake
  Turn --> Stages
  Stages --> Scrub
  Signals --> Scrub
  Scrub -->|"Root + child spans"| APM
  Scrub -->|"Gauge & count series"| Metrics
  Scrub -->|"dd.trace_id + otel.trace_id"| Logs
```

### Log-to-Trace Correlation (W3C ↔ Datadog)

Datadog APM and Logs correlate traces using the **lower 64 bits** of the 128-bit W3C `traceId` formatted as an unsigned 64-bit decimal string (`dd.trace_id`) alongside the 64-bit unsigned decimal `dd.span_id`. `@cmp/observability` computes both deterministically via `w3cTraceIdToDatadogTraceId` and `w3cSpanIdToDatadogSpanId` while also preserving `otel.trace_id` (32-hex) and `otel.span_id` (16-hex) on every log record.

The Observability & Loop Inspector in the Web Companion (`GET /`) and the Eval Replay dashboard (`GET /evals`) use `buildDatadogDeepLinks(ddSite, service, traceId?)` to render 1-click **Open in Datadog APM**, **Open in Datadog Logs**, and **Metrics Explorer** links — both at the service level and scoped to each individual turn's `trace_id`.

---

## 2. Telemetry Catalog (Exact Code Contract)

### 2.1 APM Spans (`https://otlp.<DD_SITE>/v1/traces`)

| Span Name | Kind | Parent | Key Attributes |
| :--- | :--- | :--- | :--- |
| `pocket_chef.turn` | `SERVER` (`2`) | Root (W3C `traceparent`) | `gen_ai.system`, `gen_ai.operation.name`, `gen_ai.prompt` (scrubbed), `gen_ai.completion` (scrubbed), `pocket_chef.session_pseudonym`, `pocket_chef.turn_id`, `pocket_chef.input_type`, `pocket_chef.agent_mode`, `pocket_chef.fallback_used`, `pocket_chef.fallback_reason`, `pocket_chef.allergen_blocks`, `pocket_chef.frame_count`, `pocket_chef.policy_revision`, `pocket_chef.surface`, `pocket_chef.health_platform`, `pocket_chef.unverified_perishables`, `pocket_chef.learned_fact_count`, `pocket_chef.phase.nl_parse_ms`, `pocket_chef.phase.llm_ms`, `pocket_chef.phase.firewall_ms`, `pocket_chef.phase.compile_ms` |
| `pocket_chef.nl_parse` | `INTERNAL` (`1`) | `pocket_chef.turn` | `pocket_chef.turn_id`, `pocket_chef.input_type`, `pocket_chef.learned_fact_count`, `pocket_chef.duration_ms` |
| `pocket_chef.llm.generate` | `CLIENT` (`3`) | `pocket_chef.turn` | `gen_ai.system`, `pocket_chef.fallback_used`, `pocket_chef.repair_passes`, `pocket_chef.duration_ms` |
| `pocket_chef.allergen_firewall` | `INTERNAL` (`1`) | `pocket_chef.turn` | `pocket_chef.allergen_blocks`, `pocket_chef.hard_allergen_count`, `pocket_chef.duration_ms` |
| `pocket_chef.a2ui.compile` | `INTERNAL` (`1`) | `pocket_chef.turn` | `pocket_chef.frame_count`, `pocket_chef.rendered_components`, `pocket_chef.duration_ms` |
| `pocket_chef.feedback` | `SERVER` (`2`) | Turn span (when linked) | `pocket_chef.feedback.rating`, `pocket_chef.feedback.reason_tag`, `pocket_chef.feedback.tags`, `pocket_chef.feedback.approval_rate`, `pocket_chef.policy_revision`, `pocket_chef.surface` |
| `pocket_chef.signal` | `SERVER` (`2`) | Turn span (when linked) | `pocket_chef.signal.type`, `pocket_chef.signal.value`, `pocket_chef.surface`, `pocket_chef.turn_id` |
| `pocket_chef.eval.persona` | `INTERNAL` (`1`) | Root / session trace | `pocket_chef.eval.persona_id`, `pocket_chef.eval.persona_name`, `pocket_chef.eval.score_100`, `pocket_chef.eval.passed`, `pocket_chef.eval.disqualifiers`, `pocket_chef.eval.unverified_perishables`, `pocket_chef.eval.dim.<dimensionId>` |

SSE `done` events also stream `phaseTimings: { nlParseMs, llmMs, firewallMs, compileMs }` to the Web Companion so each trace card renders a live color-coded **Turn Flow Waterfall** (`parse → LLM → firewall → compile`).

### 2.2 Custom Metrics (`https://api.<DD_SITE>/api/v2/series` or OTLP `/v1/metrics`)

All series carry base tags `service:pocket-chef-api`, `env:<DD_ENV>`, and `version:0.3.0` plus the flow-specific tags below:

| Metric Name | Type | Unit | Flow Tags | Meaning |
| :--- | :--- | :--- | :--- | :--- |
| `pocket_chef.turn.latency_ms` | `gauge` | `millisecond` | `surface`, `agent_mode`, `health_platform`, `input_type` | End-to-end turn execution duration |
| `pocket_chef.turn.count` | `count` | — | `surface`, `agent_mode`, `health_platform`, `input_type` | Completed turns per surface & provider |
| `pocket_chef.turn.fallback` | `count` | — | `surface`, `agent_mode`, `health_platform`, `input_type` | `1` when LLM fell back to deterministic local coach, else `0` |
| `pocket_chef.allergen.blocks` | `count` | — | `surface`, `agent_mode`, `health_platform`, `input_type` | Number of unsafe allergen outputs blocked by `AllergenFirewall` |
| `pocket_chef.pantry.unverified_perishables` | `gauge` | — | `surface`, `agent_mode`, `health_platform`, `input_type` | Count of unverified Tier-3 perishable assumptions in a home-cooking reply |
| `pocket_chef.memory.learned_facts` | `gauge` | — | `surface`, `agent_mode`, `health_platform`, `input_type` | Cumulative learned facts in `RelationshipMemory` after the turn |
| `pocket_chef.feedback.count` | `count` | — | `rating`, `reason_tag`, `surface` | Explicit thumbs-up / coaching feedback submissions |
| `pocket_chef.feedback.approval_rate` | `gauge` | — | `surface` | Rolling explicit approval ratio (`[0, 1]`) |
| `pocket_chef.signal.count` | `count` | — | `signal_type`, `surface` | Implicit UI engagement signals streamed from Web/Mobile clients |
| `pocket_chef.eval.score_100` | `gauge` | — | `persona_id`, `surface`, `agent_mode`, `health_platform`, `passed` | 100-point Relational & Actionability Scorecard result per persona |
| `pocket_chef.eval.disqualifiers` | `gauge` | — | `persona_id`, `surface`, `agent_mode`, `health_platform`, `passed` | Hard disqualifier count per evaluated persona |

### 2.3 Correlated JSON Logs (`https://http-intake.logs.<DD_SITE>/api/v2/logs`)

Every log entry is tagged with `ddsource: "nodejs"`, `service: "pocket-chef-api"`, `dd.trace_id`, `dd.span_id`, `otel.trace_id`, and `otel.span_id`:

- `event: "pocket_chef.turn"` — per-turn summary (`turnId`, `surface`, `agentMode`, `latencyMs`, `nlParseMs`, `llmMs`, `firewallMs`, `compileMs`, `unverifiedPerishables`, `learnedFactCount`, scrubbed `userInput`, scrubbed `chefReply`, `renderedComponents`, `fallbackReason`).
- `event: "pocket_chef.feedback"` — closed-loop feedback event (`rating`, `reasonTag`, `tags`, `approvalRate`, `policyRevision`, scrubbed `comment`).
- `event: "pocket_chef.signal"` — implicit client interaction (`signalType`, `surface`, `turnId`, scrubbed `value` & `attributes`).
- `event: "pocket_chef.eval.persona"` — live 6-persona scorecard record (`personaId`, `totalScore`, `maxScore`, `passed`, `disqualifierCount`, `hardDisqualifiers`, `unverifiedPerishableHits`, `learnedFactTrajectory`).

### 2.4 Web Companion UI Signals & Browser RUM (`pocket-chef-web`)

When `DD_RUM_CLIENT_TOKEN` and `DD_RUM_APPLICATION_ID` are set, the Web Companion initializes Datadog Browser RUM with `defaultPrivacyLevel: 'mask-user-input'` and `allowedTracingUrls: [window.location.origin]`, and keeps global context properties `pocket_chef.surface` and `pocket_chef.health_platform` synchronized across surface switches.

Every interactive control automatically posts a Zero-PII `POST /api/v1/evals/signal` event (carrying a W3C `traceparent` + `surface`) AND mirrors an action to `window.DD_RUM?.addAction(...)`:

| User Interaction | Backend `signalType` | Browser RUM Action |
| :--- | :--- | :--- |
| Tap a quick-reply / conversational nudge chip | `reply_chip_tapped` | `pocket_chef.reply_chip_tapped` |
| Tap **Pick** on a dining/takeout spot | `spot_picked` | `pocket_chef.spot_picked` |
| Tap **Skip** on a dining/takeout spot | `spot_vetoed` | `pocket_chef.spot_vetoed` |
| Tap **Save Note** on a culinary note | `note_saved` | `pocket_chef.note_saved` |
| Tap **×** to forget a learned fact | `fact_forgotten` | `pocket_chef.fact_forgotten` |
| Share fridge/pantry items (drawer or camera scan) | `reply_chip_tapped` (`action: share_pantry`) | `pocket_chef.pantry_shared` |
| Pick a recipe card / toggle cook step | `recipe_started` / `step_toggled` | `pocket_chef.recipe_started` / `pocket_chef.step_toggled` |
| Accept / decline My Kitchen graduation | `graduation_accepted` / `graduation_declined` | `pocket_chef.graduation_accepted` / `pocket_chef.graduation_declined` |
| Submit turn rating (`Helpful` / `Coach`) | `POST /api/v1/evals/feedback` | `pocket_chef.feedback_submitted` |
| Switch Device Surface / Health Connect toggle | Included in next turn's `deviceContext` | `pocket_chef.surface_changed` / `pocket_chef.health_sync_toggled` |

---

## 3. Ready-to-Use Datadog Dashboard Queries

Import these queries into a **Pocket Chef — Flow & Quality Observability** Datadog Dashboard (`service:pocket-chef-api`):

### 3.1 100-Point Scorecard Trend (by Persona & Surface)

- **Timeseries — Average 100-Point Score by Persona:**
  ```text
  avg:pocket_chef.eval.score_100{service:pocket-chef-api} by {persona_id,surface}
  ```
- **Query Value — Active Hard Disqualifiers (must remain `0`):**
  ```text
  sum:pocket_chef.eval.disqualifiers{service:pocket-chef-api} by {persona_id}
  ```
- **Log Stream — Failing Persona Evals:**
  ```text
  service:pocket-chef-api @event:pocket_chef.eval.persona @attributes.passed:false
  ```

### 3.2 Unverified Perishables Rate (Pantry Grounding Guardrail)

- **Timeseries — Average Unverified Tier-3 Perishable Assumptions per Turn:**
  ```text
  avg:pocket_chef.pantry.unverified_perishables{service:pocket-chef-api,input_type:message} by {surface,agent_mode}
  ```
- **Log Search — Inspect Exact Turns Assuming Unverified Perishables:**
  ```text
  service:pocket-chef-api @event:pocket_chef.turn @attributes.unverifiedPerishables:>0
  ```

### 3.3 LLM Fallback Rate & Allergen Firewall Blocks

- **Timeseries — Fallback Ratio (% of turns falling back to local coach):**
  ```text
  (sum:pocket_chef.turn.fallback{service:pocket-chef-api,input_type:message}.as_count() / sum:pocket_chef.turn.count{service:pocket-chef-api,input_type:message}.as_count()) * 100
  ```
- **Bar Chart — Allergen Firewall Blocks by Provider & Surface:**
  ```text
  sum:pocket_chef.allergen.blocks{service:pocket-chef-api} by {agent_mode,surface}.as_count()
  ```
- **Log Search — Fallback & Firewall Audit Trail:**
  ```text
  service:pocket-chef-api @event:pocket_chef.turn (@attributes.fallbackUsed:true OR @attributes.allergenBlocks:>0)
  ```

### 3.4 Turn Latency (Gauge Avg/Max + APM p95) & Per-Stage Waterfall Breakdown

- **Timeseries — Average & Peak Turn Latency (ms) by Provider & Surface (`gauge` metric):**
  ```text
  avg:pocket_chef.turn.latency_ms{service:pocket-chef-api,input_type:message} by {agent_mode,surface}
  max:pocket_chef.turn.latency_ms{service:pocket-chef-api,input_type:message} by {agent_mode,surface}
  ```
- **APM Trace Analytics — True p95 End-to-End Turn Latency:**
  - Query: `service:pocket-chef-api resource_name:pocket_chef.turn`
  - Measure: `p95(@duration)` grouped by `@pocket_chef.agent_mode`, `@pocket_chef.surface`
- **APM Trace Analytics — Stage Duration Breakdown (Stacked Bar):**
  - Query: `service:pocket-chef-api resource_name:(pocket_chef.nl_parse OR pocket_chef.llm.generate OR pocket_chef.allergen_firewall OR pocket_chef.a2ui.compile)`
  - Measure: `p95(@duration)` grouped by `resource_name`
- **Memory Learning Velocity — Average Learned Facts per Turn:**
  ```text
  avg:pocket_chef.memory.learned_facts{service:pocket-chef-api,input_type:message} by {surface}
  ```

### 3.5 Web vs. Android/iOS Engagement & Signals

- **Stacked Bar — Implicit UI Signals by Surface & Signal Type:**
  ```text
  sum:pocket_chef.signal.count{service:pocket-chef-api} by {surface,signal_type}.as_count()
  ```
- **Timeseries — Turns by Surface (`web` vs. `android` vs. `ios`):**
  ```text
  sum:pocket_chef.turn.count{service:pocket-chef-api,input_type:message} by {surface}.as_count()
  ```
- **Query Value — Explicit User Approval Rate by Surface:**
  ```text
  avg:pocket_chef.feedback.approval_rate{service:pocket-chef-api} by {surface}
  ```
- **RUM Explorer — Web Companion Interactive Actions:**
  ```text
  service:pocket-chef-web @type:action @action.name:pocket_chef.*
  ```

---

## 4. Recommended Datadog Monitors & Alerts

| Monitor Name | Metric / Log Query | Alert Threshold | Warning Threshold | Runbook Action |
| :--- | :--- | :--- | :--- | :--- |
| **Pocket Chef — Persona 100-Pt Regression** | `min(last_30m):avg:pocket_chef.eval.score_100{service:pocket-chef-api} by {persona_id} < 80` | `< 80` | `< 88` | Open linked APM trace & `/evals` scorecard, inspect failing rubric dimension, and run `mise run eval:pocket-chef:live`. |
| **Pocket Chef — Hard Disqualifier Triggered** | `sum(last_30m):max:pocket_chef.eval.disqualifiers{service:pocket-chef-api} by {persona_id} >= 1` | `>= 1` | — | Block release immediately; check `hardDisqualifiers` in `pocket_chef.eval.persona` logs. |
| **Pocket Chef — Unverified Perishable Assumptions** | `avg(last_15m):avg:pocket_chef.pantry.unverified_perishables{service:pocket-chef-api,input_type:message} > 0.05` | `> 0.05` | `> 0.01` | Audit prompt pantry-grounding rules (`pantry-likelihood.ts`) and inspect offending turns via `dd.trace_id`. |
| **Pocket Chef — Elevated LLM Fallback Rate** | `sum(last_10m):sum:pocket_chef.turn.fallback{service:pocket-chef-api,input_type:message}.as_count() / sum:pocket_chef.turn.count{service:pocket-chef-api,input_type:message}.as_count() > 0.15` | `> 15%` | `> 5%` | Check `fallbackReason` in correlated logs (`upstream_timeout`, `upstream_http_429`, `invalid_a2ui_output`) and Gemini/OpenAI/Anthropic upstream status. |
| **Pocket Chef — Allergen Firewall Violations** | `sum(last_15m):sum:pocket_chef.allergen.blocks{service:pocket-chef-api}.as_count() >= 1` | `>= 1` | — | Verify firewall blocked unsafe output before SSE emission, inspect repair pass behavior, and review system prompt allergen discipline. |
| **Pocket Chef — High Turn Latency (Gauge Avg / APM p95)** | Metric monitor: `avg(last_10m):avg:pocket_chef.turn.latency_ms{service:pocket-chef-api,input_type:message} > 6000` (or APM Trace Analytics monitor: `p95(@duration)` on `service:pocket-chef-api resource_name:pocket_chef.turn > 8s`) | `> 6000 ms` avg / `> 8s` APM p95 | `> 4000 ms` avg / `> 5s` APM p95 | Open APM waterfall spans to isolate `pocket_chef.llm.generate` vs. `pocket_chef.a2ui.compile` latency spikes. |
| **Pocket Chef — Explicit Approval Drop** | `avg(last_1h):avg:pocket_chef.feedback.approval_rate{service:pocket-chef-api} < 0.75` | `< 0.75` | `< 0.85` | Review `reason_tag` breakdown (`felt_scripted`, `overbearing`, `too_generic`) and verify `<eval_loop_calibration>` policy revision bumped. |

---

## 5. Zero-PII & Secret Hygiene Contract

Every outbound payload across Traces, Metrics, Logs, and JSONL disk persistence passes through `@cmp/observability` (`scrubSensitiveText`, `scrubAttributes`, `scrubHeaders`, `pseudonymizeIdentifier`) and `scrubEvalText`:

- **Redacted Patterns:** email addresses (`[REDACTED_EMAIL]`), Bearer/OAuth `ya29.` tokens (`[REDACTED_TOKEN]`), JWTs (`[REDACTED_JWT]`), sensitive query parameters (`[REDACTED_PARAM]`), and OpenAI/Anthropic/Google API keys (`[REDACTED_API_KEY]`).
- **Actor Pseudonymization:** non-UUID session identifiers are replaced with a deterministic 16-hex SHA-256 digest (`sessionPseudonym`); raw emails are never used as tags or keys.
- **Zero Secret Leakage:** `DD_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, and `ANTHROPIC_API_KEY` are sent only as outbound HTTP request headers to their respective providers and are **never** serialized into `GET /health`, `GET /`, `GET /evals`, SSE streams, or Datadog payloads.

---

## 6. Configuration & Live Verification

Configure environment variables in `apps/pocket-chef-api/.env` (see `apps/pocket-chef-api/.env.example`):

```bash
DD_API_KEY=<your-datadog-api-key>
DD_SITE=datadoghq.com
DD_ENV=development
# Optional toggles (enabled by default whenever DD_API_KEY is present):
DD_METRICS_ENABLED=true
DD_LOGS_ENABLED=true
# Optional Browser RUM for pocket-chef-web:
DD_RUM_CLIENT_TOKEN=<optional-public-rum-client-token>
DD_RUM_APPLICATION_ID=<optional-public-rum-application-id>
```

### Local Verification Workflow

1. **Start the API with proxy support (for environments behind an HTTP/HTTPS proxy):**
   ```bash
   node --use-env-proxy --env-file-if-exists=apps/pocket-chef-api/.env apps/pocket-chef-api/dist/src/server.js
   ```
2. **Run the live 6-persona evaluation suite (pushes turns, scorecards, and persona reports to Datadog):**
   ```bash
   node apps/pocket-chef-api/dist/src/eval-cli.js --mode=live --base-url=http://127.0.0.1:8787
   ```
3. **Verify all three Datadog pipelines succeeded with zero errors:**
   ```bash
   curl -s http://127.0.0.1:8787/health | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.datadog);"
   ```
   Confirm `traces.exported > 0 && traces.failed === 0`, `metrics.exported > 0 && metrics.failed === 0`, and `logs.exported > 0 && logs.failed === 0`.
4. **Inspect visually in the browser:** Open `http://127.0.0.1:8787/` to verify the **Datadog Pipeline & Flow Telemetry** badges, the **Turn Flow Waterfall** bar (`parse → LLM → firewall → compile`), and clickable **Open in Datadog APM** / **Open in Datadog Logs** links, or open `http://127.0.0.1:8787/evals` for session replay and 100-point scorecards.
