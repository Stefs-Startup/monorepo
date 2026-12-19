# @cmp/pocket-chef-api

Remote personal culinary companion SSE API for Pocket Chef v0.3.0 with multi-provider LLM streaming, deterministic open-ended fallback, strict A2UI v1.0 wire validation, 8-allergen output firewall, Zero-PII observability (`@cmp/observability`), and closed-loop `<eval_loop_calibration>`.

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

## In-App Feedback, Guest Mode & GitHub PR (v1)

- **Feedback widget on `/evals`**: The `/evals` dashboard mounts `<cmp-feedback>` (served from `/cmp-feedback-widget.js`) to submit fenced UI/code refinements against registered feature manifests.
- **Runtime API (`/__feedback/*`)**: Handles health & feature metadata (`GET /__feedback/health`, `GET /__feedback/features`), sync/async refinement runs (`POST /__feedback/submit`, `POST /__feedback/jobs`, `GET /__feedback/jobs/:jobId`), artifact review and conversation history (`GET /__feedback/review?id=<id>`, `GET /__feedback/artifacts/:id`, `GET /__feedback/artifacts/:id/conversation`), preview cookie activation/clearing (`GET /__feedback/preview/active`, `POST /__feedback/preview/activate`, `POST /__feedback/preview/clear`), and promotion/PR actions (`POST /__feedback/artifacts/:id/accept`, `POST /__feedback/artifacts/:id/reject`, `POST /__feedback/artifacts/:id/open-pr`).
- **Guest Preview (`?guest_preview=<id>`)**: Append `?guest_preview=<id>` to `/evals` to view a proposed artifact with the Guest Mode banner (summary, changed files, test status, review link, and exit button) backed by the `cmp_preview_artifact` cookie.
- **Sandboxed Guest Mode container**: Run the isolated, read-only container with a seeded local git bundle using:

  ```bash
  docker compose -f apps/pocket-chef-api/docker-compose.guest.yml up --build
  ```

- **Environment variables**:
  - `GEMINI_API_KEY`: Default pool-mode LLM key for refinement runs (optional when using BYOK or local Ollama).
  - `GITHUB_TOKEN`: Token used by `POST /__feedback/artifacts/:id/open-pr` to push branches and open GitHub PRs.
  - `FEEDBACK_GITHUB_REPO`: Target `owner/repo` slug for PR creation (optional; falls back to auto-detecting from git `origin`).
  - `FEEDBACK_GITHUB_BASE_BRANCH`: Base branch override for PR creation (optional; defaults to the pushed remote branch or `main`).

## Verification

```bash
pnpm --filter @cmp/pocket-chef-api run lint
pnpm --filter @cmp/pocket-chef-api run typecheck
pnpm --filter @cmp/pocket-chef-api run build
pnpm --filter @cmp/pocket-chef-api run test
scripts/check.sh --stack pnpm-turborepo
```
