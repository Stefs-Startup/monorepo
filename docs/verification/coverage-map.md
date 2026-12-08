# Verification coverage across the SDLC

Open-source verification is lopsided. The middle and back of the lifecycle (code, security,
testing, infrastructure) have mature, deterministic tools. The front (requirements,
architecture, business logic) and cross-service integration do not; the tools emerging there
check structure, not truth.

| Phase | Open-source checks | Maturity | What the check still misses |
|---|---|---|---|
| 1. Requirements and planning | GitHub Spec-Kit, OpenSpec, BMAD, AI-SDLC (declarative gates) | Early | Checks a spec is complete and well-formed, not that the product direction or business logic is right. |
| 2. Architecture and design | ArchUnit, Konsist, dependency-cruiser, OPA / Conftest, diagram linters | Low to medium | Catches boundary violations such as illegal imports, not long-term trade-offs or scaling limits. |
| 3. Code and security (SAST) | Semgrep, CodeQL, SonarQube, compilers, type checkers | High | Stops at the repo boundary. Catches syntax errors and known vulnerabilities, not broken contracts with other services. |
| 4. Testing and evals | Playwright, pytest, JUnit, Vitest, DeepEval, Promptfoo | High | Circular validation when the same agent writes the code and the tests. |
| 5. Infrastructure and deployment | OPA, Trivy, Checkov, hadolint, Terraform plan / dry-run | High | Checks configuration and permissions, not whether a deploy will hurt live traffic or latency. |
| 6. Production and operations | OpenTelemetry, Prometheus, Grafana, MLflow Evaluate | Medium to high | Finds anomalies after release. Automated root-cause analysis and safe self-healing are still fragile. |

## What this means in practice

- Wire up every high-maturity layer (3, 4, 5). They are cheap and deterministic.
- For layer 4, use **locked acceptance tests** and **mutation testing** so tests cannot simply
  mirror the code.
- For the service-boundary gap, use **explicit contracts** (OpenAPI or JSON Schema), breaking-
  change detection, and contract tests.
- Treat layers 1 and 2 as guardrails. Their output still needs human review.

## A note on sources

The figures sometimes quoted alongside this map (for example, a share of AI-generated code with
security flaws, or studies showing generated tests assert existing bugs) were not checked when
this page was written. The qualitative conclusions above do not depend on the exact numbers.
