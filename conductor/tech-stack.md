# Technology Stack — Company of One Monorepo (CMP)

## 1. Stack Selection Principles (Pragmatic & Unbiased)

- **Best Tool for the Situation:** Choose the stack that best fits each new app's requirements and iteration speed. Past stack choices in this repository reflect specific learning goals or reference explorations and must **not** bias or constrain future selections.
- **Start Lightweight, Graduate When Needed:** Begin new products with minimal infrastructure and bare-bones UI focused on working functionality; graduate to heavier tooling, managed databases, and visual polish only once the concept is validated.
- **Document Deliberate Changes:** Whenever a new app or track introduces a new language, framework, or managed service, record it here (and in an ADR under `docs/adr/` if cross-cutting) before scaling it out.

## 2. Monorepo & Workspace Orchestration

- **Runtime:** Node.js `>=20` LTS (`.nvmrc` / `.node-version`), Node.js `22` for `node:sqlite` BFF containers (`apps/gov-org-chart`)
- **Package Manager & Workspaces:** `pnpm@9.12.3` (`pnpm-workspace.yaml` managing `apps/*` except `apps/pulse/**`, `packages/*`, and `tools/*`)
- **Task Runner:** Turborepo (`^2.11.10`, `turbo.json`)
- **Git Hooks:** Lefthook (`^2.2.2`, `lefthook.yml`) running fast staged checks on `pre-commit` and `scripts/check.sh --changed --gate quality` on `pre-push`

## 3. Active First-Class Stacks

All existing stacks below are treated as equally active first-class citizens in the monorepo:

### TypeScript / React / Node.js (`apps/web`, `apps/gov-org-chart`, `packages/*`, `tools/*`)
- **Language:** TypeScript (`5.6`–`5.7`, strict mode `"strict": true`, ESM `"type": "module"`)
- **Frontend:** React `19` + Vite `6` (`apps/gov-org-chart`), vanilla TypeScript (`apps/web`)
- **Backend / BFF:** Zero-runtime-dependency Node `22` HTTP server + `node:sqlite` (`apps/gov-org-chart`)
- **Shared Packages & Tooling:**
  - `@cmp/factory` — CLI scaffolding, verification, planning critic, and scorecard
  - `@cmp/utils` — Pure functional primitives (scarcity, WCAG contrast, Zero-PII scrubbing)
  - `@cmp/config` — Shared TypeScript/build configurations
  - `@cmp/blast-radius` — AST dependency impact CLI (`ts-morph`, `java-parser`, `yaml`)

### Angular 21 & Spring Boot 4 / Java 21 (`apps/pulse/web`, `apps/pulse/backend`)
- **Web Client:** Angular `21.2.x` (Signals), TypeScript `~5.9.2`, RxJS `~7.8.2`, Vitest `^4.0.8`, npm
- **Backend API:** Java `21`, Spring Boot `4.1.2` (WebMVC, Validation, Actuator), Gradle (Kotlin DSL), ArchUnit `1.3.0`, PITest `1.15.0`, OpenRewrite `7.39.0`

### Android & Kotlin Multiplatform (`apps/pulse/app`, `apps/pulse/kmp`)
- **Android:** Kotlin `2.1.0`, AGP `8.7.3`, Jetpack Compose (BOM `2025.02.00`, Material 3), Room `2.6.1`, DataStore `1.1.2`, WorkManager `2.10.0`, OkHttp `4.12.1`, Firebase BOM `33.9.0` (Crashlytics & Analytics)
- **KMP:** Kotlin `2.1.0` targeting `jvm` and `wasmJs`, `kotlinx-serialization-json`, `kotlinx-datetime`

### Parked / Experimental Surfaces
- **macOS Menu Bar (`apps/ytm-menubar`, `PARKED — EXP-004`):** Swift `5.10` / SwiftPM, SwiftUI & AppKit (`macOS 14+`), Chrome DevTools Protocol bridge

## 4. UI & Styling Progression (Public Design Libraries)

- **Stage 1 (Early Iteration):** Unstyled semantic HTML / bare-bones functional UI (or API/CLI-only) to validate core behavior rapidly.
- **Stage 2 (Styled UI — Primary Default):** **Tailwind CSS + shadcn/ui** (or Radix UI primitives) for clean, composable public UI components without bespoke styling overhead.
- **Stage 2 (Secondary / Learning & Platform Alignment):** **Material Design 3** (MUI, Angular Material, Jetpack Compose Material 3) where chosen for learning or platform idioms.

## 5. Persistence & Database Strategy

- **Choose Per Context, Starting Light:** Start with lightweight local persistence (`node:sqlite`, local JSON/files, or in-memory state) during early iteration.
- **Graduating to Managed Storage:**
  - **Cloud Firestore / Firebase:** Low-friction option with built-in agent tooling and SDK skills already available in the environment.
  - **PostgreSQL (Cloud SQL / Supabase):** Strong relational option when relational queries/migrations are warranted (note: Supabase carries a deliberate learning ramp if adopted).

## 6. Testing, Quality & Architecture Gates

- **Unit & Integration Tests:** Node built-in `node:test`, Vitest, JUnit 4/5 + MockWebServer, `kotlin.test`, Swift Testing
- **Local CI Parity:** `scripts/check.sh` (`pnpm check` / `pnpm check:all`) mirroring `.github/workflows/ci-stack-*.yml`
- **Architecture & Later-Stage QE Gates:** `dependency-cruiser` (JS/TS boundaries), ArchUnit (JVM boundaries), Playwright + `@axe-core/playwright` (later-stage a11y), Stryker & PITest (mutation testing), `gitleaks` & `osv-scanner` (security)

## 7. Infrastructure, Deployment & Collaboration

- **Containers & Local Parity:** Multi-stage Dockerfiles (`node:22-alpine`, distroless JVM, unprivileged Nginx) + `infra/compose.prod-local.yml`
- **Production Hosting (`ADR-0004`):** Google Cloud Run (`us-central1`, scale-to-zero `min-instances=0`), Google Cloud Build / Artifact Registry, declarative contract (`infra/deploy/services.json`), canary-gated `scripts/deploy.sh`, `scripts/smoke-test.sh`, and sub-10s `scripts/rollback.sh`
- **CI/CD & Dependency Governance:** GitHub Actions (stack CI + OIDC Cloud Run deploy), self-hosted Renovate OSS (`renovate/`), OpenRewrite, Dependabot, `@cmp/blast-radius`
- **Collaboration & Tracking:** Linear (Epic Streams & human review checkpoints), Conductor (`conductor/`), and `.agents/memory/`
