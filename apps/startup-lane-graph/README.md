# `@cmp/startup-lane-graph`

Startup Lane Atlas & 3D Frontier Layer Observatory combining an interactive WebGL cartographic map (`Y = 0`) with an elevated TRL-stratified 3D Frontier Layer (`Y = +18..+46`), deterministic bottleneck scoring, and live multi-source Node.js ingestion backed by SQLite caching.

## Requirements

- **REQ-SLG-01**: Startup Lane Taxonomy & Graph Model (8 Continents, 24 Countries, 72 Cities, >=60 Roads, Traffic metrics & time series, Bottlenecks, 24 Frontier Layer nodes TRL 1-9 + bridge edges)
- **REQ-SLG-02**: Deterministic Cartographic + 3D Frontier Layout (collision-free Continent/Country polygons on Y=0, clustered Cities, Bezier Road splines, TRL-stratified Frontier nodes Y=+18..+46, zero NaN, 100% deterministic)
- **REQ-SLG-03**: Multi-Source Signal Fusion, TRL & Bottleneck Scoring (normalize [0,100], exclude incomplete current calendar month from Wikimedia pageviews before MoM/YoY, TRL 1-9 estimate, bottleneckScore = 35% Demand Pressure + 30% Solution Deficit + 20% Frontier Catalyst + 15% Capital Friction, deterministic numeric thesis)
- **REQ-SLG-04**: Efficient Live Multi-Source Node.js Ingestion + SQLite Cache (World Bank v2 + OpenAlex, SEC EDGAR EFTS Form D + HN Algolia + TechCrunch Venture RSS, GitHub Search <=8 req/min unauth + ETag + npm Downloads, Wikimedia Pageviews + Google Trends RSS, arXiv Atom + Google Patents XHR + Crossref + HF Daily Papers + MIT News RSS; rate limiting, 8000ms timeouts, retry/backoff, WAL snapshot, single-flight dedupe, SSE progress, <100ms cold /api/graph)
- **REQ-SLG-05**: Production Server Probes, Security & Graceful Shutdown (/api/health, /api/ready, /api/info, /api/graph, /api/graph/node/:id, /api/graph/bottlenecks, /api/graph/path, /api/sources/status, POST /api/ingest/refresh, GET /api/ingest/stream; path traversal 403, unknown /api/* JSON 404, Cache-Control: no-cache, SIGTERM/SIGINT drain)
- **REQ-SLG-06**: Interactive 60 FPS WebGL Atlas & 3D Frontier Renderer (Three.js, glowing territory plates, instanced hubs, curved Road ribbons, GPU-animated Traffic particles, pulsing Bottleneck beacons, elevated 3D Frontier lattice + bridge beams, 4 camera presets atlas/frontier3d/bottlenecks/topdown, semantic-LOD labels, context-loss recovery, window.__SLG_DEBUG__)
- **REQ-SLG-07**: Observatory Exploration HUD, Dossier Inspector & Live Provenance (Omnibox fuzzy search Cmd+K//, camera presets, SSE refresh trigger, collapsible left filter/layer rail + leaderboard + source health, slide-over right dossier with sparkline/SEC filings/GitHub repos/arXiv+patents+TRL bar/provenance/single-node refresh/path tracer, hover tooltip, WCAG 2.2 AA >=4.5:1)
- **REQ-SLG-08**: Real-Environment E2E & Browser WebGL Verification
- **REQ-SLG-09**: Monorepo Governance & Boundary Compliance

## Local Development

```bash
# Install workspace deps from monorepo root
pnpm install

# Run API (port 3040) + Vite client (port 5174)
pnpm --filter @cmp/startup-lane-graph run dev

# Validate lint, typecheck, build, and tests
pnpm --filter @cmp/startup-lane-graph run lint
pnpm --filter @cmp/startup-lane-graph run typecheck
pnpm --filter @cmp/startup-lane-graph run build
pnpm --filter @cmp/startup-lane-graph run test
```

## Architecture

- `src/shared/` — Pure TypeScript contracts, 8/24/72/72/24 taxonomy, scoring engine, deterministic 2.5D/3D layout engine, and graph query/pathfinding utilities.
- `src/webgl/` — Three.js renderer implementing `createStartupLaneScene` (Wave 2).
- `src/` — React 19 Observatory HUD and Dossier inspector (Wave 2).
- `server/` — Zero-runtime-dependency Node.js HTTP + SQLite BFF and live multi-source ingestion pipeline (Wave 2).
