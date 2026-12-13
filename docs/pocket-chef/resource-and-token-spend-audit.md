# Pocket Chef — Resource & Token-Spend Process Audit

> **Version:** `v1.0.0`  
> **Status:** Active Audit & Guardrail Specification  
> **Snapshot Date / Baseline Commit:** `2026-12-13T22:00:04Z` · Baseline `5ab7984`  
> **Scope:** Host Agent / Swarm Execution (`~/.gemini/antigravity/brain/*`), `@cmp/pocket-chef-api` LLM Runtime ([`llm-provider.ts`](../../apps/pocket-chef-api/src/llm-provider.ts)), Live Persona Eval Harness ([`eval-cli.ts`](../../apps/pocket-chef-api/src/eval-cli.ts)), and Monorepo Governance ([`AGENTS.md`](../../AGENTS.md), [`.agents/memory/process/`](../../.agents/memory/process/INDEX.md), [`.github/workflows/`](../../.github/workflows/weekly-agent-metrics.yml))  
> **Related Specs:** [Pocket Chef Traceability Index](./README.md) · [Persona Taxonomy & 100-Point Rubric](./persona-taxonomy-and-rubric.md) · [Datadog End-to-End Flow Observability](./datadog-flow-observability.md)

---

## 1. Executive Summary

This audit measures observed token, context-window, and compute spend across today's (`2026-12-13`) agent/swarm sessions and Pocket Chef's runtime LLM + live evaluation pipeline, isolates business-process gaps driving avoidable spend, and specifies prioritized engineering and governance guardrails.

### Key Findings (Verified at Snapshot `2026-12-13T22:00:04Z`)

1. **Workspace & Pocket Chef Swarm Scale:** Across all **38** conversation/subagent transcripts active on `2026-12-13`, Antigravity logged **1,780** `PLANNER_RESPONSE` turns, **26** compaction `CHECKPOINT` events, **14,944,634** uncached `input_tokens`, **239,882,864** `cache_read_tokens`, and **1,905,890** `output_tokens` (**10,188,351 B** compact / **27,380,085 B** full JSONL). Isolating the **23** Pocket Chef transcripts (`7b343143` + 2 browser subagents + 6 swarm waves + persistent monitor) yields **1,058** planner turns, **8,135,302** uncached `input_tokens`, **169,766,242** `cache_read_tokens`, and **1,030,331** `output_tokens` (**5,726,565 B** compact / **12,981,562 B** full JSONL).
2. **Idle Monitor & Multi-Wave Swarm Overhead:** A single persistent `monitor` agent (`660621c4`, `13:33:06Z`–`21:58:51Z`) remained alive across all 6 waves without being killed between waves, logging **75** `read_board` calls and **77** planner turns (**338,881** uncached input + **4,234,545** cache-read tokens) while Waves 1–5 spawned and killed 15 scoped workers.
3. **Cache-Busted Application System Prompt (`~11.8 KB` / turn):** [`buildSystemPromptWithCalibration`](../../apps/pocket-chef-api/src/llm-provider.ts#L292-L481) emits **11,786 chars** (**11,809 bytes**) on empty memory (`10,881–12,417` chars across the 6 baseline personas) with zero Gemini `cachedContent` usage. Dynamic `Target surfaceId: "${turnId}"` is injected *before* a **1,771-char** JSON example, `<relationship_memory>`, and `<eval_loop_calibration>`, while `generationConfig.responseSchema` transmits an additional **1,775-byte** `GEMINI_CHEF_TURN_RESPONSE_SCHEMA` on every Gemini call.
4. **Up to `12×` Worst-Case HTTP / `3×` LLM Multiplier per Turn:** [`generateLlmTurnFrames`](../../apps/pocket-chef-api/src/llm-provider.ts#L709-L1016) layers a **2-attempt** stall retry (`fetchAndReadWithStallRetry`) *inside* a **3-pass** generation loop (1 primary + up to 2 `AllergenFirewall` rephrase passes), with each attempt also retrying HTTP `502`/`503`/`504` once (`2 × 2 × 3 = 12` upstream fetches).
5. **Zero Runtime LLM Token Telemetry:** [`readUpstreamSseText`](../../apps/pocket-chef-api/src/llm-provider.ts#L602-L707) extracts only `candidates[0].content.parts` text from Gemini SSE chunks and discards `usageMetadata` (`promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`), leaving Datadog APM, custom metrics, and `/evals` completely blind to per-turn LLM token cost.
6. **Un-Gated Live Eval Fan-Out:** Pocket Chef transcripts executed **12** `--mode=live` runs alongside **30** `--mode=deterministic` runs (plus **40** Node test runs and **12** Gradle runs) — including sequential localhost/proxy retry invocations (`7b343143` L874/L877/L879 within 21 seconds) — with no CLI guard requiring `eval:deterministic` pass before invoking live Gemini personas.

---

## 2. Epistemic Tagging Legend

Per [`.agents/memory/process/evidence-and-claims.md`](../../.agents/memory/process/evidence-and-claims.md):

- **`[Verified]`**: Directly measured from local `transcript.jsonl` / `transcript_full.jsonl` files or inspected repository source/CLI output at `2026-12-13T22:00:04Z` (`5ab7984`).
- **`[Calculated Estimate]`**: Deterministic arithmetic projection derived from verified byte/char counts and documented token-scaling assumptions (explicitly stated; never reported as observed telemetry).

---

## 3. Quantitative Inventory: `2026-12-13` Agent & Swarm Transcripts

### 3.1 Workspace-Wide Breakdown (All 38 Dec 13 Transcripts) `[Verified]`

Inspecting `/Users/stefan/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl` (and sibling `transcript_full.jsonl`) for all files modified on `2026-12-13` separates cleanly into three independent workstreams:

| Workstream Cluster | Transcripts | Compact JSONL | Full JSONL | Lines | `PLANNER_RESPONSE` | `CHECKPOINT` | Uncached `input_tokens` | `cache_read_tokens` | `output_tokens` |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Pocket Chef + Monorepo Swarm (`7b343143` cluster)** | 23 | 5,726,565 B | 12,981,562 B | 3,235 | 1,058 | 1 | 8,135,302 | 169,766,242 | 1,030,331 |
| **YouTube Subscriptions Browser Automation (`75492955` cluster)** | 14 | 4,414,205 B | 14,348,622 B | 1,583 | 705 | 25 | 6,687,179 | 69,485,547 | 870,120 |
| **OpenCode / Hermes Setup (`9e7af1fd`)** | 1 | 47,581 B | 49,901 B | 45 | 17 | 0 | 122,153 | 631,075 | 5,439 |
| **Total (`2026-12-13`, all 38 transcripts)** | **38** | **10,188,351 B** | **27,380,085 B** | **4,863** | **1,780** | **26** | **14,944,634** | **239,882,864** | **1,905,890** |

> **Cross-Session Contrast (`[Verified]`):** Browser-DOM scraping loops in the separate YouTube cluster (`webview_browser`) triggered **25** context compactions (`5d45ce3a` alone hit **12** compactions across **243** planner turns and **7,207,390 B** full transcript), whereas the Pocket Chef engineering cluster hit **1** compaction (inside the long-lived coordinator `7b343143`) because subagents and swarm waves isolated file reads.

### 3.2 Coordinator Transcript Growth & Compaction (`7b343143`) `[Verified]`

Transcript `/Users/stefan/.gemini/antigravity/brain/7b343143-1f9e-49fe-918d-16403b62c760/.system_generated/logs/transcript.jsonl` (`2026-12-13T07:01:03Z`–`21:57:57Z`):

| Metric | Observed Value |
| :--- | :--- |
| Compact / Full Transcript Size | **1,484,072 B** (929 lines, 140 `truncated_fields` rows) / **2,119,408 B** |
| Models Invoked (`PLANNER_RESPONSE` counts) | `gemini-4-neon-high` (233), `gemini-4-neon-medium` (65), `gemini-4-hydrogen-high` (10) — **308** total |
| Initial Context (`step_index: 1`, `07:01:03Z`) | **34,570** `input_tokens` + **0** `cache_read_tokens` = **34,570** tokens |
| Pre-Compaction Peak (Line 671, `15:14:29Z`, turn 231) | **2,766** `input_tokens` + **505,833** `cache_read_tokens` = **508,599** tokens |
| Compaction `CHECKPOINT` (Line 675, `15:14:54Z`) | **5,153** `input_tokens` + **508,600** `cache_read_tokens` -> **5,650** `output_tokens` (**36,550 B** full summary) |
| Post-Compaction Reset (Line 676, `15:15:37Z`) | **51,639** `input_tokens` + **0** `cache_read_tokens` (**89.8% context reduction** from peak) |
| Post-Compaction Peak (Line 912, `21:55:59Z`) | **9,345** `input_tokens` + **224,905** `cache_read_tokens` = **234,250** tokens |
| Coordinator Tool Call Distribution (535 calls) | `run_command` (135), `read_file` (112), `update_focus` (70), `edit_file` (59), `swarm` (42), `update_steps` (28), `manage_task` (23), `write_file` (18), `call_mcp_tool` (18), `read_board` (12), `post_message` (6), `invoke_subagent` (2), `send_message` (2), `exit_plan_mode` (2), `list_plugin_accounts` (2), `search_marketplace` (1), `search_web` (1), `ask_question` (1), `swarm_wait` (1) |

### 3.3 Pocket Chef Swarm Wave & Subagent Inventory (23 Transcripts) `[Verified]`

| Wave / Agent Group | Agents | Compact / Full Bytes | `PLANNER_RESPONSE` | Uncached `input_tokens` | `cache_read_tokens` | `output_tokens` |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Wave 0:** Coordinator (`7b343143`) + 2 Browser Subagents (`c7598c9b`, `4d404897`) | 3 | 1,609,038 / 2,279,400 B | 338 | 3,071,272 | 74,788,532 | 306,979 |
| **Wave 1:** `research-docs`, `domain-core`, `evals-mise`, `web-mobile-sync`, `verifier` | 5 | 1,164,253 / 2,642,227 B | 239 | 1,223,267 | 34,762,522 | 261,995 |
| **Persistent `monitor` (`660621c4`, `13:33:06Z`–`21:58:51Z`)** | 1 | 206,705 / 260,200 B | 77 | 338,881 | 4,234,545 | 7,465 |
| **Wave 2:** `dd-telemetry`, `dd-flows-ui-docs`, `dd-verifier` | 3 | 551,071 / 1,907,779 B | 94 | 783,072 | 15,513,679 | 139,656 |
| **Wave 3:** `research-auditor`, `research-implementer`, `research-verifier` | 3 | 878,214 / 2,556,417 B | 112 | 1,269,929 | 19,020,755 | 138,365 |
| **Wave 4:** `feedback-modal`, `feedback-verifier` | 2 | 259,227 / 821,974 B | 41 | 358,195 | 4,562,110 | 45,215 |
| **Wave 5:** `insight-dropdowns`, `insight-verifier` | 2 | 441,419 / 989,605 B | 90 | 463,596 | 9,772,003 | 76,807 |
| **Wave 6 (active snapshot):** `core-arch`, `ui-evals`, `process-auditor`, `qa-verifier` | 4 | 562,859 / 1,455,518 B | 59 | 595,780 | 5,668,646 | 37,573 |
| **Pocket Chef Total (at snapshot)** | **23** | **5,726,565 / 12,981,562 B** | **1,058** | **8,135,302** | **169,766,242** | **1,030,331** |

> **Note:** Wave totals reflect exact files read before `2026-12-13T22:00:04Z` (`Wave 6` is mid-flight); exact grand totals summed across the 23 files (`1,058` turns) differ slightly from the earlier `1,050`-turn wave sum because active Wave 6/monitor logs grew between consecutive commands.

### 3.4 Execution & Eval Command Fan-Out (22 Historical Pocket Chef Transcripts excl. Self) `[Verified]`

Across **347** `run_command` tool calls in the 22 non-auditor Pocket Chef transcripts:
- **Deterministic evals (`--mode=deterministic` / `eval:deterministic`):** **30** runs
- **Live LLM evals (`--mode=live` / `eval:live` / `eval:pocket-chef:homelab`):** **12** runs (`verifier` ×4, `coordinator` ×3, `dd-verifier` ×2, `insight-verifier` ×2, `research-verifier` ×1)
- **Unit/integration test suites (`run test` / `node --test`):** **40** runs
- **Android Gradle builds (`./gradlew`):** **12** runs
- **Git / Homelab deploy (`git` / `deploy-pocket-chef`):** **39** / **3** runs

---

## 4. Quantitative Inventory: Pocket Chef LLM & Eval Token Spend

### 4.1 Per-Turn Prompt & Schema Overhead ([`llm-provider.ts`](../../apps/pocket-chef-api/src/llm-provider.ts)) `[Verified]`

Measured directly against the compiled `5ab7984` runtime (`buildSystemPromptWithCalibration` and `GEMINI_CHEF_TURN_RESPONSE_SCHEMA`):

| Payload Component | Verified Size | Where Emitted | Cacheability / Notes |
| :--- | :--- | :--- | :--- |
| `buildSystemPromptWithCalibration` (empty memory, `turn_2`) | **11,786 chars** (**11,809 bytes**) | `llm-provider.ts:292-481` | Sent on every turn (`system_instruction` / `system` role) |
| Baseline 6-Persona `systemPrompt` Range | **10,881 – 12,417 chars** (mean **11,749 chars**) | `personas.ts` × `llm-provider.ts` | Lowest on `mid_cook_craft_rescuer` (populated pantry), highest on `exhausted_takeout_rut` (allergen rule) |
| — `pantryGroundingRule` (empty pantry branch) | **2,014 chars** | `llm-provider.ts:357-372` | Mutates once `knownIngredients.length > 0` |
| — Inline JSON output example (`JSON.stringify(...)`) | **1,771 chars** | `llm-provider.ts:421-476` | Duplicates schema enforced by Gemini `responseSchema` |
| — `<eval_loop_calibration revision="0">` | **826 chars** | `policy-calibrator.ts:166-190` | Placed at very end; mutates on policy revision bump |
| — `<relationship_memory>` JSON | **560+ chars** | `llm-provider.ts:300-319, 478` | Grows monotonically with `learnedFacts`, `knownIngredients`, `askedTopics` |
| — `Target surfaceId: "${turnId}"` line | **109 chars** | `llm-provider.ts:419` | Changes every turn (`turn_2`, `turn_3`, ...) *above* 3,157+ chars of suffix |
| `GEMINI_CHEF_TURN_RESPONSE_SCHEMA` (serialized JSON) | **1,775 chars** (**1,775 bytes**) | `llm-provider.ts:187-290, 775` | Transmitted in `generationConfig.responseSchema` on every Gemini call |
| History window (`params.history.slice(-24)`) | Up to **24 messages** (12 turns) | `llm-provider.ts:736` | Each assistant turn stores extracted `ChefBubble` summary text (`server.ts:958-970`) |
| Output token cap (`maxOutputTokens` / `max_tokens`) | **1,800** (Gemini) / **2,048** (Anthropic) | `llm-provider.ts:773, 813` | `thinkingConfig: { thinkingBudget: 0 }` avoids unbounded reasoning bloat on Gemini |

### 4.2 Retry & Repair Amplification Multipliers (`llm-provider.ts`) `[Verified]`

| Mechanism | Source Location | Multiplier | Payload Growth |
| :--- | :--- | :--- | :--- |
| **HTTP `502`/`503`/`504` Inline Retry** | `llm-provider.ts:848-859` | Up to **2×** HTTP fetches per attempt (350 ms delay) | Identical payload |
| **TTFB / Stream Stall Retry (`fetchAndReadWithStallRetry`)** | `llm-provider.ts:822-883` | Up to **2×** attempts (`perAttemptMs = min(14_000, firstByteTimeoutMs)`), total cap **35,000 ms** | Identical payload; up to **4×** HTTP fetches if combined with `502`/`503`/`504` |
| **2-Pass `AllergenFirewall` Rephrase Loop** | `llm-provider.ts:927-969` | `1 primary + 2 repair passes` = up to **3×** sequential LLM calls (`firstByteTimeoutMs >= 2_000`) | Appends `latestRaw.slice(0, 1800)` + **~640-char** `SAFETY WIRE REPHRASE` instruction per pass |
| **Combined Worst-Case Single User Turn** | `llm-provider.ts:822-969` | Up to **3×** full LLM generations (**6×** stall attempts / **12×** HTTP requests) | Exceeds 3× clean turn input tokens before falling back to deterministic coach (`<= 250 ms`) |

### 4.3 Live Evaluation (`eval:live`) Fan-Out & Scaling (`eval-cli.ts`, `personas.ts`) `[Verified + Calculated Estimate]`

- **Baseline Suite (`5ab7984`) `[Verified]`:** [`IDEAL_PERSONAS`](../../apps/pocket-chef-api/src/domain/personas.ts#L62-L484) contains **6** personas across **13** total script turns (`health_morning_commuter`: 3; remaining 5 personas: 2 each). Each [`runLivePersona`](../../apps/pocket-chef-api/src/eval-cli.ts#L874-L1086) executes `N` `POST /api/v1/chef/stream` turns plus 3 verification/telemetry calls (`GET /replay`, `GET /scorecard`, `POST /persona-report`), totaling **13 live LLM turns + 20 non-LLM HTTP calls = 33 HTTP requests** per `--mode=live` sweep.
- **Calculated 4-Turn & 7-Persona Expansion Cost `[Calculated Estimate]`:** Using a conservative **~4 chars/token** heuristic on English/JSON payloads (`11,749` mean system-prompt chars ≈ **2,937 tokens** + `1,775` schema chars ≈ **444 tokens**):
  - **1 clean baseline sweep (6 personas, 13 turns):** ~**3,381** fixed system+schema tokens/turn × 13 = ~**43,950** fixed input tokens + ~**3,500** history/user tokens + ~**5,200** output tokens (est. ~400 output tokens/turn) ≈ **~52,650 est. tokens/sweep** (~**631,800 est. tokens** across the 12 observed live runs today, excluding allergen repair retries).
  - **4-turn expansion (7 personas × 4 turns = 28 turns):** Expanding from 13 to 28 turns increases live LLM calls by **2.15×**. Even before history growth (`turn 3` and `turn 4` carry 2–3 prior user+assistant turns), fixed system+schema overhead alone reaches ~**94,668 est. tokens/sweep**, and total 7×4 sweep volume scales to **~115,000–135,000 est. tokens/sweep** (or **>200,000 est. tokens** if allergen repair passes trigger).

---

## 5. Diagnosed Business-Process & Architectural Gaps

1. **No Prefix Stability or Gemini `cachedContent` Separation (`llm-provider.ts`):**
   - `buildSystemPromptWithCalibration` embeds `turnId` (`turn_2`, `turn_3`, ...) *ahead* of 3,157+ chars of static schema example and trailing XML/memory blocks, and mixes static chef persona rules (~7,500 chars) with per-turn mutable memory/pantry/calibration state. Because the static prefix is not isolated or backed by Gemini explicit context caching (`cachedContents`), every turn and every `eval:live` persona pays full uncached input token cost for the ~11.8 KB system prompt.
2. **Telemetry Blindness on LLM Token Usage (`llm-provider.ts` -> `eval-store.ts`):**
   - `readUpstreamSseText()` discards `usageMetadata` from Gemini SSE responses (and equivalent OpenAI/Anthropic usage objects). Consequently, neither `/health`, `/evals`, nor Datadog APM/Metrics (`@cmp/observability`) tracks `prompt_tokens`, `cached_tokens`, `output_tokens`, or `repair_pass_tokens`, making cost regressions invisible until billing or quota exhaustion.
3. **Un-Tiered Swarm Fan-Out & Persistent Idle Monitor (`7b343143` + `660621c4`):**
   - Six sequential/parallel swarm waves (23 total transcripts) kept a persistent `monitor` agent (`660621c4`) alive for **8.4 hours**, generating **75** `read_board` polls and **4.57M** total processed tokens (`input + cache_read`). Additionally, coordinator `7b343143` accumulated **508,599** context tokens before compaction (`15:14:54Z`) and ran `112` `read_file` + `135` `run_command` calls directly instead of delegating compact summaries earlier.
4. **Live LLM Sweeps Invoked Without Deterministic Pre-Gate or Env Pre-Flight:**
   - Today's logs show **12** `--mode=live` runs (`3` in 21 seconds at `17:28:47Z`–`17:29:08Z` while troubleshooting `HTTP_PROXY` / `NO_PROXY` and Tailscale vs `127.0.0.1`). [`package.json`](../../apps/pocket-chef-api/package.json#L15-L16) defines `eval:live` independently of `eval:deterministic`, allowing expensive live Gemini persona sweeps to run against stale/proxy-broken servers or regressions that `eval:deterministic` catches in <2 seconds at zero LLM cost.
5. **Redundant Output Schema Example in Gemini Prompt (`llm-provider.ts:421-476`):**
   - Gemini requests receive *both* `generationConfig.responseSchema` (1,775 bytes) *and* a 1,771-char inline JSON example inside `system_instruction`. For Gemini (`provider === "gemini"`), the verbose inline JSON template adds ~443 est. input tokens/turn without adding schema enforcement beyond `responseSchema`.
6. **Governance & Metrics Blind Spot ([`AGENTS.md`](../../AGENTS.md), [`weekly-agent-metrics.yml`](../../.github/workflows/weekly-agent-metrics.yml)):**
   - Monorepo governance enforces `docs-check`, `check-toolchain-parity`, `plan:critic`, and DORA PR metrics (`weekly-agent-metrics.yml`), but has zero guardrails or reporting on agent token budgets, swarm worker TTLs, compaction counts, or deterministic-before-live eval ordering.

---

## 6. Prioritized Engineering & Process Guardrails

| Priority | Guardrail | Owner Surface | Measurable Cost / Latency Impact |
| :--- | :--- | :--- | :--- |
| **P0** | **Capture & Export LLM `usageMetadata` to Datadog / `/evals`** — Parse `usageMetadata` in `readUpstreamSseText()` (Gemini) and `usage` chunks (OpenAI/Anthropic); record `pocket_chef.llm.input_tokens`, `cached_tokens`, `output_tokens` in `eval-store.ts` and `@cmp/observability`. | `llm-provider.ts`, `eval-store.ts`, `packages/observability/` | **100% visibility** into per-turn/per-persona token cost & cache hit rate (`<5` ms overhead). |
| **P0** | **Gate `eval:live` on `eval:deterministic` + Proxy/Health Pre-Flight** — Update `eval:live` (and `eval-cli.ts --mode=live`) to run `eval:deterministic` locally first and fail fast on `/health` provider=`local-fallback` or proxy misconfiguration before sending turn 1 to Gemini; support `--persona=<id>` for targeted reruns. | `apps/pocket-chef-api/package.json`, `eval-cli.ts` | Eliminates wasted **~52K–135K est. tokens** per broken-env or deterministic-detectable failed sweep (**~25–40% fewer live runs**). |
| **P1** | **Split Static Prefix vs Dynamic Turn Suffix + Enable Gemini `cachedContent`** — Move static Chef persona, pantry-tier definitions, and insight rules (~7.5 KB) into a strict invariant prefix (or Gemini `cachedContents` TTL resource keyed by prompt hash), relocate `turnId`, `<relationship_memory>`, and `<eval_loop_calibration>` to a short dynamic user/suffix block, and omit the redundant 1,771-char JSON example when Gemini `responseSchema` is active. | `llm-provider.ts` (`buildSystemPromptWithCalibration`) | Cuts uncached per-turn `system_instruction` by **~1,771 chars (~15%)** immediately; enables **~65–75% input-token discount** on static prefix via Gemini implicit/explicit caching. |
| **P1** | **Cap Allergen Repair & Stall Retry Budget** — Reduce `maxRepairPasses` from `2` to `1` deterministic-guided repair (with explicit blocked-term diff + `totalTimeoutMs` budget check before retry) and disallow nested `502`/`503`/`504` retries when `attempt === 1`. | `llm-provider.ts` (`generateLlmTurnFrames`, `fetchAndReadWithStallRetry`) | Cuts worst-case per-turn amplification from **12× HTTP / 3× LLM** down to **3× HTTP / 2× LLM** (**-33% worst-case token spend & tail latency**). |
| **P2** | **Swarm Hygiene: Wave-Scoped Monitors & Transcript Compaction Ceiling** — Kill `monitor` alongside each wave's workers (or disable `monitor` for `<5`-worker waves), enforce `swarm` worker budgets (`<= 40` turns/worker without coordinator approval), and trigger coordinator handoff/compaction at **250K context tokens** instead of **508K**. | `.agents/memory/process/agent-workflow.md`, `AGENTS.md` | Avoids **~300K+ uncached / ~4.2M cache-read tokens** per multi-wave idle monitor; halves peak coordinator context replay cost. |
| **P2** | **Local Transcript Telemetry Check in `weekly-agent-metrics.yml` / `@cmp/factory`** — Add an optional local/CI summary script summarizing `eval:live` token spend and agent rework/compaction rates alongside DORA PR metrics. | `.github/workflows/weekly-agent-metrics.yml`, `mise.toml` | Prevents silent token regressions as personas expand from 6×2–3 turns to 7×4+ turns. |

---

## Changelog

| Version | Date | Author | Summary |
| :--- | :--- | :--- | :--- |
| `v1.0.0` | `2026-12-13` | `process-auditor` | Initial audit across 38 Dec 13 transcripts (23 Pocket Chef cluster), `llm-provider.ts` prompt/schema/retry analysis (`5ab7984`), `eval-cli.ts` fan-out scaling, and prioritized P0–P2 guardrails. |
