# Verification roadmap

In priority order. Mark an item done here, and update [current state](current-state.md),
when it lands.

## Tier 1: cheap, deterministic checks (do now)

1. **CI pipeline (GitHub Actions).**
   - `backends/web-api`: `tsc --noEmit`, ESLint, `next build`.
   - `packages/shared`: `./gradlew :packages:shared:check` for Android and common targets.
     iOS targets need a macOS runner.
   - Docker image build.
   - Remove the `|| echo` fallbacks in the `Makefile` so failures fail.
2. **Test runners.** Vitest for `backends/web-api`, jest-expo for `apps/frontend`, and a first
   `commonTest` for `packages/shared` written from intended behavior (it should catch the
   Greeting bug).
3. **Security scanning.** CodeQL (covers JS/TS and Kotlin) or Semgrep; gitleaks for secrets;
   osv-scanner or Dependabot for `pnpm-lock.yaml` and Gradle dependencies.
4. **Infrastructure scanning.** hadolint and Trivy for the Dockerfile and image; Checkov for
   `docker-compose.yml`.

## Tier 2: close the gaps the coverage map describes

5. **Locked acceptance tests.** Tests derived from specs live in `acceptance/` and are
   protected by:
   - CODEOWNERS on `acceptance/` (and on `specs/` once it exists), so a human must approve
     changes;
   - an agent hook (Claude Code `PreToolUse`) that blocks edits under `acceptance/`;
   - a CI check that fails when one pull request changes both implementation code and
     `acceptance/`.

   Add **mutation testing** (Stryker for TypeScript) so tests that do not catch injected bugs
   fail the build.
6. **Contracts between services.** A `packages/contracts` package (OpenAPI or JSON Schema)
   that generates TypeScript and Kotlin types. oasdiff blocks breaking changes; Schemathesis
   fuzzes `backends/web-api` against the spec.
7. **Architecture rules.** dependency-cruiser for TypeScript (for example, `apps/` must not
   import from `backends/`); Konsist for Kotlin (`commonMain` must not use platform APIs).
   Remove `apps` and `backends` from `settings.gradle.kts`.

## Tier 3: defer until there is a need

- **Spec-Kit or OpenSpec**, once there are real features. Their main value here is as the
  source acceptance tests are written from; they do not verify intent.
- **OpenTelemetry and Prometheus**, once there is a deployment target. Next.js
  `instrumentation.ts` is the place to start.
- **DeepEval / Promptfoo**: only if LLM features are added.
- **OPA / Conftest / Terraform checks**: only if infrastructure-as-code is added.

## What no tool closes

Whether a feature is the right thing to build. The control for that is human approval of
specs and acceptance tests (item 5), not another scanner.
