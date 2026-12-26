# Company of One — Monorepo

> One person. One repo. All the things.

This is the root of the **CMP monorepo** — the single source of truth for all
apps, shared packages, infrastructure, and documentation in this Company of One.

---

## Repository Map

```
/
├── apps/                  Deployable units & reference applications
│   ├── geotimer/          Location-based countdown timers with Google Tasks sync (Android; Gradle)
│   ├── gov-org-chart/     Government org chart & tenure tracker (React 19, Vite, Node 22 BFF; parked)
│   ├── pocket-chef/       Open-ended culinary companion (Android Jetpack Compose; Gradle)
│   ├── pocket-chef-api/   Pocket Chef remote SSE personal culinary coach API (@cmp/pocket-chef-api)
│   ├── pulse/             Polyglot reference architecture (Kotlin/KMP, Spring Boot 4, Angular 21; Gradle/npm)
│   ├── startup-lane-graph/ Startup Lane Model Node.js & WebGL atlas (@cmp/startup-lane-graph)
│   ├── web/               Product showcase web app (@cmp/web)
│   └── ytm-menubar/       macOS menu bar YouTube Music player (SwiftPM; parked EXP-004)
├── packages/              Shared libraries & tooling consumed across apps
│   ├── config/            Shared TypeScript, ESLint, and Prettier presets (@cmp/config)
│   ├── exp-feedback-core/ Core contracts, path fence & secret scrubber (@cmp/exp-feedback-core; EXP-006)
│   ├── exp-feedback-runtime/ Out-of-SCM runtime artifact engine & worktree runner (@cmp/exp-feedback-runtime; EXP-006)
│   ├── exp-feedback-widget/ Zero-framework Custom Element feedback widget (@cmp/exp-feedback-widget; EXP-006)
│   ├── factory/           Agentic Software Factory CLI & generators (@cmp/factory)
│   ├── flags/             Zero-PII feature flags & experimentation engine (@cmp/flags)
│   ├── google-auth/       Reusable Google OAuth, Tasks client & fakes (@cmp/google-auth)
│   ├── observability/     Zero-PII structured logging, RED metrics & SLOs (@cmp/observability)
│   └── utils/             Shared functional primitives: WCAG 2.2 AA, Zero-PII, scarcity (@cmp/utils)
├── tools/                 Internal developer & CI tooling (pnpm workspace)
│   └── blast-radius/      Deterministic dependency blast-radius & AST CLI (@cmp/blast-radius)
├── renovate/              Self-hosted Renovate OSS config & OpenRewrite migration setup
├── infra/                 Infrastructure as code — Docker, Compose, IaC (CMP-12)
└── docs/                  Human + agent documentation
    ├── adr/               Architecture Decision Records (CMP-13)
    ├── stack-best-practices/  Multi-stack best practices (Kotlin, KMP, Compose, Firebase, Spring Boot 4, Angular 21)
    └── knowledge-base/    Enterprise knowledge base (Spring, Angular, Node, React, Web)
```

---

## Projects & Current State

| Project | Package / Build | Stack | State | Notes |
| :--- | :--- | :--- | :--- | :--- |
| [`apps/geotimer`](./apps/geotimer/README.md) | Gradle (`build.gradle.kts`, `:app`; excluded from `pnpm-workspace.yaml`) | Kotlin / Jetpack Compose / Material 3 (Android SDK 35) | **Active** | Location-only countdown timers with native Google Play Services geofencing, AlarmManager alerts, and two-way Google Tasks sync. |
| [`apps/gov-org-chart`](./apps/gov-org-chart/README.md) | `@cmp/gov-org-chart` (Vite, Dockerfile) | React 19, Vite, Node 22 BFF (`node:http`, `node:sqlite`) | **Parked** | Country-agnostic government org chart, tenure tracker, and legislation explorer with zero-runtime-dependency Node 22 BFF; actively reused as host proof for `EXP-006`. |
| [`apps/pocket-chef`](./apps/pocket-chef/README.md) | Gradle (`:app`; excluded from `pnpm-workspace.yaml`) | Kotlin / Jetpack Compose / Material 3 (Android SDK 35) | **Active** | Personal culinary coach Android app with Day-1 zero-prefill relationship UI, OkHttp A2UI v1.0 SSE streaming, local fallback, and 8-allergen firewall. |
| [`apps/pocket-chef-api`](./apps/pocket-chef-api/README.md) | `@cmp/pocket-chef-api` | TypeScript / Node.js | **Active** | Remote personal culinary coach SSE API with multi-provider LLM streaming, deterministic fallback, strict A2UI v1.0 wire validation, 8-allergen firewall, and Zero-PII eval collector. |
| [`apps/pulse`](./apps/pulse/README.md) | Gradle / npm (excluded from `pnpm-workspace.yaml`) | KMP + Compose Multiplatform (`app/`, `kmp/`), Angular 21 (`web/`), Spring Boot 4 / Java 21 (`backend/`) | **Active (Reference Architecture)** | Primary KMP/Compose architecture (`app/`, `kmp/`); Angular 21 + Spring Boot 4 preserved as experimental reference with OpenAPI 3.1 contract bridge (`contracts/`) and reusable `google-auth/` module. |
| [`apps/startup-lane-graph`](./apps/startup-lane-graph/README.md) | `@cmp/startup-lane-graph` (Vite, `pnpm`) | React 19, Three.js (WebGL), Vite, TypeScript, Node 22 BFF (`node:sqlite`) | **Active** | Startup Lane Atlas & 3D Frontier Layer Observatory with WebGL cartography, live multi-source signal fusion, and bottleneck scoring. |
| [`apps/web`](./apps/web/README.md) | `@cmp/web` | TypeScript | **Template / Baseline** | Minimal TypeScript web slice consuming `@cmp/utils` (health check and WCAG 2.2 AA contrast checks). |
| [`apps/ytm-menubar`](./apps/ytm-menubar/README.md) | SwiftPM (`Package.swift`) | Swift (macOS `MenuBarExtra`, Chrome CDP) | **Parked (`EXP-004`)** | Builds and passes tests; parked due to observed Google sign-in persistence issues. |
| [`packages/config`](./packages/config/README.md) | `@cmp/config` | TypeScript / ESLint / Prettier presets (`tsconfig.*.json`, `eslint.config.mjs`, `prettier.config.mjs`) | **Active (Shared Config)** | Shared TypeScript, ESLint, and Prettier presets adopted across workspace packages and `apps/pulse/web`. |
| [`packages/exp-feedback-core`](./packages/exp-feedback-core/) | `@cmp/exp-feedback-core` | TypeScript | **Active (`EXP-006`)** | Browser- and Node-safe core contracts, path-fence validator (`allowedGlobs`), and secret scrubber for `EXP-006`. |
| [`packages/exp-feedback-runtime`](./packages/exp-feedback-runtime/) | `@cmp/exp-feedback-runtime` | TypeScript / Node.js | **Active (`EXP-006`)** | Node 20 out-of-SCM runtime artifact engine, raw fetch model router, detached git worktree runner, and sandboxed triage UI for `EXP-006`. |
| [`packages/exp-feedback-widget`](./packages/exp-feedback-widget/) | `@cmp/exp-feedback-widget` | TypeScript | **Active (`EXP-006`)** | Zero-framework Custom Element + Shadow DOM in-app feedback widget (<= 25 KB gzipped) capturing scrubbed DOM and console context for `EXP-006`. |
| [`packages/factory`](./packages/factory/README.md) | `@cmp/factory` | TypeScript / Node.js | **Active (Internal Tooling)** | Agentic Software Factory CLI (`gen:app`, `gen:slice`, `verify:slice`, `scorecard`, `plan:critic`, `pr-guard`, `agent-ready-spec`, `codemod:loop`). |
| [`packages/flags`](./packages/flags/README.md) | `@cmp/flags` | TypeScript | **Active (Shared Library)** | Zero-PII feature flags and deterministic experimentation engine with kill switches, percentage rollouts, and `@cmp/observability` hooks. |
| [`packages/google-auth`](./packages/google-auth/README.md) | `@cmp/google-auth` | TypeScript | **Active (Shared Library)** | Reusable Google OAuth session, Zero-PII diagnostics, Google Tasks REST API client, and deterministic fake providers. |
| [`packages/observability`](./packages/observability/README.md) | `@cmp/observability` | TypeScript | **Active (Shared Library)** | Zero-PII structured logging, W3C `traceparent` propagation, RED metrics, and SLO error-budget primitives (`RFC-0004`). |
| [`packages/utils`](./packages/utils/README.md) | `@cmp/utils` | TypeScript | **Active (Shared Library)** | Pure functional primitives for WCAG 2.2 AA contrast, Zero-PII telemetry scrubbing, and scarcity guards. |
| [`tools/blast-radius`](./tools/blast-radius/README.md) | `@cmp/blast-radius` | TypeScript (`java-parser`, `ts-morph`) | **Active (Internal CI Tooling)** | Deterministic dependency blast-radius and critical-path AST CLI across Gradle, Maven, npm, and pnpm. |

---

## Agentic Software Factory Workflow

This monorepo operates as an **Agentic Software Factory**, pairing `@cmp/factory` generators and verification gates with `@cmp/utils` pure functional primitives and `apps/pulse` as the canonical reference architecture:

```bash
# Scaffold a new app (with AGENTS.md constitution, domain engine, and tests)
pnpm gen:app <name> [--stack=web-ts|angular-spring|kmp]

# Scaffold a vertical product slice inside an existing app
pnpm gen:slice <app> <slice>

# Run the deterministic verification loop (AGENTS.md audit, WCAG 2.2 AA, Zero-PII, typecheck, tests)
pnpm verify:slice [--target=<pkg>] [--json]
```

- **`@cmp/factory` (`packages/factory`)**: Provides `gen:app`, `gen:slice`, and `verify` (`pnpm verify:slice`) to scaffold apps/slices and enforce architectural guardrails.
- **`@cmp/utils` (`packages/utils`)**: Provides pure functional primitives shared across TypeScript apps — WCAG 2.2 AA contrast auditing, Zero-PII telemetry scrubbing & pseudonymization, and focus/scarcity guards.
- **`apps/pulse` (Reference Architecture)**: Demonstrates Pure Functional Core (`ADR-007`), KMP/Compose Multiplatform (`ADR-008`), Modern Desktop Web UX (`ADR-009`), and Zero-PII observability across Kotlin, Spring Boot 4 / Java 21, and Angular 21. Managed via Gradle/npm and excluded from `pnpm-workspace.yaml`.

---

## Getting Started

**Prerequisites:** Node 20 LTS · pnpm 9+

```bash
# Install the correct Node version (if using nvm or fnm)
nvm use        # reads .nvmrc → Node 20

# Install pnpm if you don't have it
corepack enable

# Install all workspace dependencies from the repo root
pnpm install

# Run all dev servers in parallel
pnpm dev

# Run all tests
pnpm test

# Run all linters
pnpm lint

# Type-check everything
pnpm typecheck
```

---

## Workspace Commands

pnpm workspaces let you run commands scoped to one package or all packages:

```bash
# Run a command in a specific workspace
pnpm --filter <package-name> <command>

# Example: run dev only for the web app
pnpm --filter web dev

# Run a command recursively across ALL workspaces
pnpm -r build

# Add a dependency to a specific workspace
pnpm --filter web add react

# Add a shared package as a workspace dependency
pnpm --filter web add @cmp/ui --workspace
```

---

## Adding a New App or Package

Use the Agentic Software Factory CLI (`@cmp/factory`) for new apps and slices, or add a package manually:

1. Run `pnpm gen:app <name>` (or create a directory under `apps/` or `packages/` with a `@cmp/` `package.json`)
2. Use `pnpm gen:slice <app> <slice>` to add vertical slices backed by `@cmp/utils` primitives
3. Run `pnpm install` from the repo root if adding packages manually
4. Run `pnpm verify:slice` to confirm `AGENTS.md`, WCAG 2.2 AA, Zero-PII, typecheck, and test gates pass
5. See `docs/monorepo-conventions.md` for naming and structure conventions

---

## Dependency Governance & Blast-Radius Analysis

Dependency upgrades combine **self-hosted Renovate OSS** (with automated OpenRewrite / `ng update` migrations) and **deterministic AST blast-radius gating**:

- **Renovate OSS (`renovate/`)**: Side-by-side self-hosted config defaulting to `dryRun: "full"` ([`renovate/README.md`](./renovate/README.md), [`docs/renovate-vs-dependabot.md`](./docs/renovate-vs-dependabot.md), [`.github/workflows/renovate-self-hosted.yml`](./.github/workflows/renovate-self-hosted.yml)) alongside [`.github/dependabot.yml`](./.github/dependabot.yml).
- **Blast-Radius CLI (`@cmp/blast-radius`)**: Computes dependency deltas across Gradle, Maven, npm, pnpm, and optional SBOMs, then maps affected Java (`java-parser`) and Angular/TypeScript (`ts-morph`) critical-path symbols:
  ```bash
  pnpm blast-radius -- --base main --out blast-radius-report.json --md-out blast-radius-report.md
  pnpm blast-radius -- --base main --gate   # 0=AUTO-MERGE, 10=MODERATE, 20=CRITICAL PATH
  ```
- **Local Graph Viewer (`@cmp/blast-radius-ui`)**: Visualizes `blast-radius-report.json` locally using React Flow with zero external SaaS calls:
  ```bash
  pnpm blast-ui -- --report blast-radius-report.json
  ```
- **CI PR Integration**: [`.github/workflows/blast-radius.yml`](./.github/workflows/blast-radius.yml) uploads `blast-radius-report.json`, posts/updates a sticky PR comment (`<!-- cmp-blast-radius-report -->`), and blocks auto-merge when `--gate` exits non-zero.

---

## Documentation

- [`docs/`](./docs/) — Architecture docs, conventions, runbooks
- [`docs/adr/`](./docs/adr/) — Architecture Decision Records
- [`docs/monorepo-conventions.md`](./docs/monorepo-conventions.md) — Naming, structure, patterns

- [`docs/verification/`](./docs/verification/README.md) — Verification coverage map, current state, and roadmap
- [`agents/`](./agents/README.md) — Instructions for coding agents. Entry point: [`AGENTS.md`](./AGENTS.md)
