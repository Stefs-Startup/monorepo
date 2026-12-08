# `@cmp/pocket-chef-api` Engineering Constitution

> **Package**: `@cmp/pocket-chef-api` | **Stack**: Node.js 22 / TypeScript ESM (`strict: true`, zero third-party runtime dependencies)

## 1. Pure Functional Core (`ADR-007`)
- Everything under `src/domain/` (`models.ts`, `a2ui.ts`, `allergen-firewall.ts`, `culinary-catalog.ts`, `nl-parser.ts`, `policy-calibrator.ts`, `open-ended-coach-engine.ts`) MUST remain pure and stateless with **zero `node:fs`, `node:http`, or `process.env` imports**.
- All SSE framing, multi-provider LLM HTTP calls (`src/llm-provider.ts`), JSONL persistence (`src/eval-store.ts`), and Node HTTP wiring (`src/server.ts`) stay strictly outside `src/domain/`.

## 2. Deterministic Safety & A2UI v1.0 Wire Gate (`REQ-PC-12`, `REQ-PC-16`)
- Enforce `A2UI_VERSION = "1.0"` and `POCKET_CHEF_CATALOG_ID = "pocketchef/relationship-ui/v1"` across the exact 12-component catalog (`ColumnShell`, `ChefBubble`, `QuickReplies`, `ActionStepCard`, `ChoiceDeckCard`, `GroceryListCard`, `SpendPulseCard`, `PantryNoteCard`, `DiningSpotsCard`, `GraduationOfferCard`, `EmptyKitchenCard`, `CulinaryNoteCard`).
- Validate every candidate frame with `validateA2UiServerEnvelope()` (<= 32 KB per frame, acyclic tree rooted at `"root"`, valid RFC 6901 JSON pointers) and `AllergenFirewall.inspectWireFrames()` across all 8 allergens (`PEANUT`, `TREE_NUT`, `DAIRY`, `GLUTEN`, `SHELLFISH`, `EGG`, `SOY`, `SESAME`) before flushing to SSE.
- Any unsafe, unrepairable, or timed-out upstream LLM turn falls back within `<= 250 ms` to deterministic `OpenEndedCoachEngine`.

## 3. Zero-PII Observability & Closed-Loop Calibration (`REQ-PC-13`)
- Never write raw emails, `Bearer` tokens, `ya29.` OAuth tokens, JWTs, API keys, or sensitive query parameters to logs, `traces.jsonl`, `feedback.jsonl`, `signals.jsonl`, `/api/v1/evals/export`, or `/evals`.
- All telemetry, W3C `traceparent` correlation, RED metrics, SLO window evaluation, and eval ingestion MUST pass through `@cmp/observability` (`scrubSensitiveText`, `scrubAttributes`, `scrubHeaders`, `pseudonymizeIdentifier`, `parseTraceparent`, `createTraceContext`, `createObservabilityClient`, `evaluateSloWindow`).
- Feedback and signals synchronously calibrate `AgentBehaviorPolicy` (`behavior-policy.json`) so the very next turn (`turn_N+1`) reflects updated directives immediately.

## 4. Monorepo Isolation & Verification (`REQ-PC-17`)
- Zero nested lockfiles inside `apps/pocket-chef-api/` and zero `catalog-info.yaml` anywhere in the repo.
- Never use `@ts-ignore` or `any`.
- Before concluding any change, run from the monorepo root:
  - `pnpm --filter @cmp/pocket-chef-api run lint`
  - `pnpm --filter @cmp/pocket-chef-api run typecheck`
  - `pnpm --filter @cmp/pocket-chef-api run build`
  - `pnpm --filter @cmp/pocket-chef-api run test`
  - `scripts/check.sh --stack pnpm-turborepo`
