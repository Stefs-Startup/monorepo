# `@cmp/gov-org-chart` Engineering Constitution

## 1. Zero-Dependency Node 22 Server Runtime
- `apps/gov-org-chart/server/` must rely strictly on Node 22 standard library built-ins (`node:http`, `node:sqlite`, `node:fs`, `node:path`, `node:url`) with **zero** runtime `node_modules` required in the production container image.
- Keep shared domain logic in `src/shared/` and `src/utils/` pure and stateless so it remains directly testable under Vitest without HTTP or SQLite side effects.
- **Standalone Build & Config (Docker Context)**: `tsconfig.json` and `tsconfig.server.json` are intentionally standalone (do not extend `../../packages/config/tsconfig.base.json`), and `package.json` intentionally avoids `workspace:*` dependencies, so `apps/gov-org-chart/Dockerfile` Stage 1 can build cleanly with build context `apps/gov-org-chart` via `npm install`.

## 2. Production Probes, Static Serving & Graceful Shutdown
- Preserve the operational probe contract in `server/index.ts`:
  - `GET /api/health`: liveness check returning HTTP `200`.
  - `GET /api/ready`: readiness check executing SQLite `SELECT 1 AS ok` (`200` when ready, `503` when `GOV_SIMULATE_UNHEALTHY_READINESS=true` or DB unavailable).
  - `GET /api/info`: non-PII deployment metadata (`version`, `K_REVISION`/`APP_REVISION`, `environment`).
- Serve built SPA assets (`dist/client/`) with strict `..` / `%2F` path-traversal rejection (`403`) while keeping unknown `/api/*` routes returning JSON `404`.
- Handle `SIGTERM` and `SIGINT` by draining HTTP connections and calling `closeDb()` cleanly.

## 3. Verification Gate
Before shipping changes to `@cmp/gov-org-chart`, run:
- `npm run typecheck`
- `npm run build`
- `npm test`
- Container smoke verification: `/bin/bash ../../scripts/smoke-test.sh --surface gov-org-chart`
