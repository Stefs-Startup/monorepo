# `@cmp/gov-org-chart`

Country-agnostic Government Org Chart, Tenure Tracker, Legislation & News Explorer built with React 19, Vite, and a zero-runtime-dependency Node 22 + `node:sqlite` backend-for-frontend (BFF).

## Local Development & Verification

```bash
# Run API (port 3001) + Vite dev server (port 5173) together
npm run dev

# Type-check client & server, build production bundles, and run Vitest suite
npm run typecheck
npm run build
npm test
```

## Production Container & Probes (RFC-0002 Milestone 1)

`Dockerfile` packages `dist/client/` and `dist/server/` into `node:22-alpine` as non-root `USER node` with zero `node_modules` copied:

- **Liveness:** `GET /api/health` (`200`)
- **Readiness:** `GET /api/ready` (`200`, or `503` when `GOV_SIMULATE_UNHEALTHY_READINESS=true`)
- **Revision Info:** `GET /api/info` (`K_REVISION` / `APP_REVISION`)

Run locally alongside the other monorepo surfaces via:

```bash
APP_REVISION=local-v1 docker compose -f ../../infra/compose.prod-local.yml up -d --build --wait
/bin/bash ../../scripts/smoke-test.sh --surface gov-org-chart --expect-revision local-v1
```

See the [Single-Command Production Deployment & Rollback Playbook](../../docs/guides/01-single-command-prod-deploy-and-rollback-playbook.md) for architecture diagrams, probe details, and hands-on labs.
