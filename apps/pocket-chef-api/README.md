# @cmp/pocket-chef-api

Remote bounded relational food companion SSE API for Pocket Chef v0.4.0 ([RFC-0006](../../docs/rfcs/0006-pocket-chef-bounded-relational-food-companion.md) takeout & dining wedge: `TrustStage`, `TakeoutAxes`, `micro_check_completed` signal, and trust-ramped Habit Mirror) with multi-provider LLM streaming, deterministic open-ended fallback, strict A2UI v1.0 wire validation, 8-allergen output firewall, Zero-PII observability (`@cmp/observability`), and closed-loop `<eval_loop_calibration>`.

## Requirements

- `REQ-PC-10`: Remote Personal Chef SSE Server (`POST /api/v1/chef/stream`, `POST /api/v1/sessions`, `GET /api/v1/sessions/:sessionId`, `POST /api/v1/sessions/:sessionId/stream`, `GET /health`), multi-provider LLM streaming + deterministic fallback, W3C `traceparent`, and latency/byte/rate limits.
- `REQ-PC-11`: Open-ended culinary craft & staged relationship progression (zero prefilled Day-1 records, zero `SpeedDateStage`, `CulinaryNoteCard` single + `CHEF_NOTES` collection, max 1 `?` per turn, non-repeating `askedTopics`, Turn-1 graduation restraint, permanent `declinedOffers`).
- `REQ-PC-12`: Deterministic 8-allergen `AllergenFirewall` across pre-ranking and serialized A2UI wire frames (`PEANUT`, `TREE_NUT`, `DAIRY`, `GLUTEN`, `SHELLFISH`, `EGG`, `SOY`, `SESAME`).
- `REQ-PC-13`: Remote bulk eval collector (`POST /api/v1/evals/feedback`, `POST /api/v1/evals/signal`, `GET /api/v1/evals/summary`, `GET /api/v1/evals/export?format=jsonl|dataset`, `GET /evals`), Zero-PII scrubbing via `@cmp/observability`, and synchronous closed-loop `<eval_loop_calibration>`.
- `REQ-PC-16`: Strict shared A2UI v1.0 catalog (`pocketchef/relationship-ui/v1`, 12 components including `CulinaryNoteCard`) and wire parity with `apps/pocket-chef`.
- `REQ-PC-17`: Monorepo boundary compliance (`AGENTS.md`, `README.md`, zero nested lockfiles, zero `catalog-info.yaml`, `scripts/check.sh --stack pnpm-turborepo`).

## Local Development

```bash
# From monorepo root
pnpm --filter @cmp/observability run build
pnpm install
pnpm --filter @cmp/pocket-chef-api run build
pnpm --filter @cmp/pocket-chef-api run start
```

Default port is `8787` (`PORT=8787`). Copy `.env.example` to `.env` (gitignored) to configure optional upstream LLM keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) or override provider selection (`POCKET_CHEF_LLM_PROVIDER=auto|gemini|openai|anthropic|local`). With no API keys configured, the server runs seamlessly in `local-fallback` mode via `OpenEndedCoachEngine`.

## Verification

```bash
pnpm --filter @cmp/pocket-chef-api run lint
pnpm --filter @cmp/pocket-chef-api run typecheck
pnpm --filter @cmp/pocket-chef-api run build
pnpm --filter @cmp/pocket-chef-api run test
scripts/check.sh --stack pnpm-turborepo
```
