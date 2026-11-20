# Product Definition — Company of One Monorepo (CMP)

## Vision & Overview

The **Company of One Monorepo (CMP)** is a unified, polyglot **Agentic Software Factory** and product monorepo built for a solo builder ("One person. One repo. All the things."). It provides a single source of truth for applications, shared libraries, developer tooling, infrastructure, and living documentation so new products and vertical slices can be conceived, scaffolded, verified, and deployed with minimal operational drag.

## Target Users

1. **Solo Builder / Human Maintainer** — Designs, develops, audits, and ships multiple web, mobile, backend, and desktop products while keeping cognitive load and ops overhead near zero.
2. **AI Engineering Agents** — Autonomous and collaborative coding agents that rely on structured specifications, `AGENTS.md` constitutions, ADRs, deterministic verification loops, and `.agents/memory/` to execute changes safely with minimal ambiguity.
3. **End Users of Portfolio Products** — Everyday users of deployed CMP applications (e.g., Pulse accountability dashboard users, Government Org Chart & Legislation explorers).

## Core Portfolio & Capabilities

### Deployable Applications (`apps/`)
- **`apps/pulse`:** A calm, visual accountability partner for Google Tasks featuring a Top-3 Scarcity Strip, 3 descending analytical Horizon windows, and 1-tap visual triage. Spans Android (Kotlin / Jetpack Compose), Kotlin Multiplatform (`commonMain` / `wasmJs`), Spring Boot 4 / Java 21 backend, and Angular 21 Signals web UI.
- **`apps/web` (`@cmp/web`):** TypeScript web product slice consuming `@cmp/utils` primitives with automated Playwright + axe-core WCAG 2.2 AA accessibility verification.
- **`apps/gov-org-chart` (`@cmp/gov-org-chart`):** Country-agnostic Government Org Chart, Tenure Tracker, Legislation & News Explorer built with React 19, Vite, and a zero-dependency Node 22 + `node:sqlite` BFF.
- **`apps/ytm-menubar` (`PARKED — EXP-004`):** Experimental macOS SwiftPM/SwiftUI menu bar YouTube Music player with CDP control and MediaPlayer sync.

### Agentic Software Factory & Shared Primitives (`packages/`, `tools/`)
- **`@cmp/factory` (`packages/factory`):** Deterministic CLI for app/slice scaffolding (`gen:app`, `gen:slice`), slice verification (`verify:slice`), adversarial plan review (`plan:critic`), and release readiness scoring (`scorecard`).
- **`@cmp/utils` (`packages/utils`):** Pure, side-effect-free functional primitives for WCAG 2.2 AA contrast auditing, Zero-PII telemetry scrubbing & pseudonymization, and focus/scarcity ranking guards.
- **`@cmp/config` (`packages/config`):** Shared TypeScript and build configuration presets.
- **`@cmp/blast-radius` (`tools/blast-radius`):** Deterministic dependency-delta and AST critical-path analyzer (`java-parser`, `ts-morph`) for safe automated dependency upgrades alongside self-hosted Renovate OSS and OpenRewrite.

### Delivery & Operational Platform (`infra/`, `scripts/`)
- **CI-Parity Local Validation (`scripts/check.sh` & Lefthook):** Identical multi-stack quality, build, test, security, architecture, accessibility, and mutation gates run locally and in GitHub Actions.
- **Single-Command Cloud Run Deploy & Instant Rollback (`ADR-0004`):** Declarative service contract (`infra/deploy/services.json`), canary-first zero-downtime rollout (`scripts/deploy.sh`), automated smoke verification (`scripts/smoke-test.sh`), and sub-10-second rollback (`scripts/rollback.sh`).

## Engineering Principles & Staged Guardrails

1. **Fast Iteration First, Harden Later:** Validate core functionality early with lightweight, bare-bones vertical slices and minimal styling overhead. Layer in comprehensive accessibility (WCAG 2.2 AA audits) and privacy/Zero-PII observability hardening at later stabilization and release stages.
2. **Functional Core, Imperative Shell (`ADR-007`):** Keep domain rules, state transitions, and diagnostics as pure, testable functions decoupled from UI frameworks and platform SDKs.
3. **Linear-Driven Epic Streams:** Coordinate multi-step initiatives via Epic Streams in Linear so the maintainer has clear human review checkpoints whenever steering or pivoting direction.
4. **Docs-as-Code & Auditable Decisions:** Record settled architectural decisions in append-only ADRs (`docs/adr/`), permanent harness knowledge in `.agents/memory/`, and active specifications/plans in `conductor/`.
5. **Scale-to-Zero Simplicity:** Prioritize stateless, single-command deployability and instant rollback (`ADR-0004`) before introducing heavier infrastructure.
