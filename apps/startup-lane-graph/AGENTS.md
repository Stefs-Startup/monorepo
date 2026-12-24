# `@cmp/startup-lane-graph` Engineering Constitution

## 1. Architecture & Module Boundaries
- **Pure Shared Core (`src/shared/`)**: Taxonomy, types, API/WebGL contracts, scoring, deterministic layout, and graph-query logic must remain 100% pure TypeScript with zero Node built-ins, zero DOM/window runtime references, zero Three.js imports, and zero circular dependencies.
- **Relative Import Extensions**: Use explicit `.js` extensions on relative imports inside `src/shared/` and `server/` so both `vite build` (bundler resolution) and `tsc -p tsconfig.server.json` (`NodeNext` -> `dist/server/server/index.js`) compile cleanly.
- **Zero-Runtime-Dependency Server (`server/`)**: Rely strictly on Node 22+ built-ins (`node:http`, `node:sqlite` via `createRequire` when needed, `node:fs`, `node:path`, `node:url`, `node:crypto`). Never add runtime npm dependencies for the backend.
- **Strict TypeScript**: Zero `@ts-ignore`, zero `: any`, and zero `as any` anywhere under `src/` or `server/`. Enforced by `pnpm --filter @cmp/startup-lane-graph run lint`.
- **Workspace Membership**: Never run `npm install` inside `apps/startup-lane-graph/`. Add dependencies via root `pnpm install` so there is no nested lockfile.

## 2. Server Runtime, Port & Operational Probes
- Default API port is **`3040`** (`PORT` env override, bound to `127.0.0.1` by default). Vite dev server runs on `5174` and proxies `/api` to `http://127.0.0.1:3040`.
- Preserve operational endpoints:
  - `GET /api/health` (`200` liveness)
  - `GET /api/ready` (`200` when SQLite and graph snapshot are ready, `503` otherwise or when `SLG_SIMULATE_UNHEALTHY_READINESS=true`)
  - `GET /api/info` (non-PII service metadata)
  - `GET /api/graph`, `GET /api/graph/node/:id`, `GET /api/graph/bottlenecks`, `GET /api/graph/path`
  - `GET /api/sources/status`, `POST /api/ingest/refresh`, `GET /api/ingest/stream` (SSE)
- Enforce strict path-traversal rejection (`403` on `..` or encoded `%2f`/`%5c`), JSON `404` on unknown `/api/*` routes, `Cache-Control: no-cache` on dynamic API responses, and clean `SIGTERM`/`SIGINT` connection draining.

## 3. Shared Contracts (Frozen in Wave 1)
- Domain/graph/layout types: `src/shared/types.ts`
- HTTP & SSE API contracts: `src/shared/api-contract.ts`
- WebGL scene & `window.__SLG_DEBUG__` contracts: `src/shared/webgl-contract.ts`
- Pure dataset & engines: `taxonomy.ts`, `scoring.ts`, `layout.ts`, `graph-query.ts`

## 4. Verification Commands
Run from the monorepo root:
```bash
pnpm --filter @cmp/startup-lane-graph run lint
pnpm --filter @cmp/startup-lane-graph run typecheck
pnpm --filter @cmp/startup-lane-graph run build
pnpm --filter @cmp/startup-lane-graph run test
pnpm --filter @cmp/startup-lane-graph run test:e2e
```
