# OpenFeature + `flagd` Enterprise Feature Flags Guide

This branch (`feat/oss-openfeature-flagd`) integrates the **CNCF OpenFeature Java SDK** (`dev.openfeature:sdk:1.23.0`) and the **`flagd` provider** (`dev.openfeature.contrib.providers:flagd:0.15.0`) into the Spring Boot 4.1.2 baseline.

Everything in this stack is **100% Apache 2.0**—zero paywalled RBAC, SSO, or enterprise sync gates.

---

## Architecture Summary

| Component | Path | Responsibility |
| :--- | :--- | :--- |
| Flag definitions | [`config/flags.flagd.json`](../config/flags.flagd.json) | Declarative flags & JsonLogic targeting rules validated against `https://flagd.dev/schema/v0/flags.json` |
| Self-hosted daemon | [`docker-compose.yml`](../docker-compose.yml) | Runs `ghcr.io/open-feature/flagd:latest` exposing `8013` (gRPC RPC), `8014` (metrics/health), and `8015` (sync) |
| Typed config | [`OpenFeatureProperties.java`](../src/main/java/com/example/demo/flags/config/OpenFeatureProperties.java) | `@ConfigurationProperties(prefix = "app.feature-flags")` validated record (`resolver`, `offlineFilePath`, `host`, `port`) |
| Provider wiring | [`OpenFeatureConfig.java`](../src/main/java/com/example/demo/flags/config/OpenFeatureConfig.java) | Configures `FlagdOptions` (`file`, `in-process`, `rpc`), registers provider with `setProviderAndWait`, exposes `@Bean Client`, shuts down cleanly on `@PreDestroy` |
| Vendor-neutral facade | [`FeatureFlagService.java`](../src/main/java/com/example/demo/flags/service/FeatureFlagService.java) | Wraps OpenFeature `Client`, builds `MutableContext` (`targetingKey` = `userId`, `tier`, `email`, `country`) |
| Endpoint gating | [`FeatureFlagInterceptor.java`](../src/main/java/com/example/demo/flags/web/FeatureFlagInterceptor.java) | Enforces [`@RequireFeatureFlag`](../src/main/java/com/example/demo/flags/web/RequireFeatureFlag.java) on `/api/**`, throwing [`FeatureFlagDisabledException`](../src/main/java/com/example/demo/flags/web/FeatureFlagDisabledException.java) mapped to RFC 7807 `404` |
| Evaluation API | [`FeatureFlagEvaluationController.java`](../src/main/java/com/example/demo/flags/web/FeatureFlagEvaluationController.java) | Exposes `GET /api/flags/{key}/evaluate` and `GET /api/flags/welcome` |

### Configured Flags (`config/flags.flagd.json`)

| Flag Key | Type | Default Variant | Behavior & Targeting Rule |
| :--- | :--- | :--- | :--- |
| `task-summary-banner` | `boolean` | `"on"` (`true`) | Gates `GET /api/tasks/summary` via `@RequireFeatureFlag` |
| `task-priority-sorting` | `boolean` | `"off"` (`false`) | JsonLogic: returns `"on"` when `tier == "enterprise"`, OR when `email` `ends_with` `"@beta.org"` (with `targetingKey`/`userId`) via a deterministic 50/50 `fractional` split (`"on"` / `"off"`) |
| `beta-bulk-complete` | `boolean` | `"off"` (`false`) | Gates `POST /api/tasks/bulk-complete` via `@RequireFeatureFlag` (returns RFC 7807 `404` when disabled) |
| `welcome-message` | `string` | `"default"` | Multi-variant message (`default`, `enterprise`, `beta`) selected by `tier` |

---

## 1. Local `file` Mode (Zero External Infrastructure)

By default, [`application.yml`](../src/main/resources/application.yml) sets:

```yaml
app:
  feature-flags:
    resolver: file
    offline-file-path: config/flags.flagd.json
    host: localhost
    port: 8013
```

In `file` mode, `FlagdProvider` uses `Config.Resolver.FILE` (`InProcessResolver` + `FileQueueSource`) to evaluate flags directly inside the JVM from `config/flags.flagd.json`.

Start the application:

```bash
./mvnw spring-boot:run
```

Verify evaluations:

```bash
# Static enabled flag -> true
curl -s http://localhost:8080/api/flags/task-summary-banner/evaluate

# Enterprise tier -> welcome-message enterprise variant & priority sorting enabled
curl -s -H "X-User-Tier: enterprise" http://localhost:8080/api/flags/welcome
curl -s -H "X-User-Tier: enterprise" http://localhost:8080/api/flags/task-priority-sorting/evaluate

# Beta fractional 50/50 rollout (deterministic per X-User-Id)
curl -s -H "X-User-Id: beta-0" -H "X-User-Email: beta-0@beta.org" \
  http://localhost:8080/api/flags/task-priority-sorting/evaluate

# Task summary (enabled -> 200) vs bulk-complete (disabled -> 404 ProblemDetail)
curl -s http://localhost:8080/api/tasks/summary
curl -i -X POST http://localhost:8080/api/tasks/bulk-complete
```

---

## 2. Live Hot-Reload Demo (`file` Mode)

`FileQueueSource` polls `config/flags.flagd.json` in the background (default 5-second interval) and pushes updated flag definitions to `FlagdCore` without restarting Spring Boot:

1. Start the app in `file` mode (`./mvnw spring-boot:run`).
2. Confirm `beta-bulk-complete` is disabled (`404 Not Found`):
   ```bash
   curl -i -X POST http://localhost:8080/api/tasks/bulk-complete
   ```
3. Edit `config/flags.flagd.json` and change `"beta-bulk-complete"` -> `"defaultVariant": "on"`.
4. Wait ~5 seconds for `FileQueueSource` to reload, then re-run:
   ```bash
   curl -i -X POST http://localhost:8080/api/tasks/bulk-complete
   ```
   The endpoint immediately transitions from `404 Not Found` to `200 OK` (`{"completedCount":...,"total":...}`).
5. Revert `"defaultVariant": "off"` in `config/flags.flagd.json` when finished.

---

## 3. Self-Hosted `flagd` via Docker Compose (`flagd` Profile)

To run against the standalone Go `flagd` daemon over gRPC:

1. Start `flagd` in the background:
   ```bash
   docker compose up -d
   ```
2. Verify `flagd` is ready on port `8014`:
   ```bash
   curl -sSf http://localhost:8014/readyz
   ```
   Ports exposed by [`docker-compose.yml`](../docker-compose.yml):
   - `8013`: gRPC flag evaluation API (`Config.Resolver.RPC`)
   - `8014`: Health probes (`/readyz`, `/healthz`) and Prometheus `/metrics`
   - `8015`: gRPC flag sync stream (`Config.Resolver.IN_PROCESS`)
3. Start Spring Boot with the [`application-flagd.yml`](../src/main/resources/application-flagd.yml) profile (`app.feature-flags.resolver: rpc`):
   ```bash
   ./mvnw spring-boot:run -Dspring-boot.run.arguments="--spring.profiles.active=flagd"
   ```
4. Test live RPC evaluations and priority sorting:
   ```bash
   # Create sample tasks
   curl -s -X POST http://localhost:8080/api/tasks \
     -H "Content-Type: application/json" \
     -d '{"title":"Low task","priority":"LOW"}'

   curl -s -X POST http://localhost:8080/api/tasks \
     -H "Content-Type: application/json" \
     -d '{"title":"High task","priority":"HIGH"}'

   # Default user -> insertion order (LOW, HIGH)
   curl -s http://localhost:8080/api/tasks

   # Enterprise user -> priority descending (HIGH, LOW)
   curl -s -H "X-User-Tier: enterprise" http://localhost:8080/api/tasks

   # Multi-variant welcome message and summary banner
   curl -s -H "X-User-Tier: enterprise" http://localhost:8080/api/flags/welcome
   curl -s http://localhost:8080/api/flags/task-summary-banner/evaluate
   curl -s http://localhost:8080/api/tasks/summary
   ```
5. Optional **in-process gRPC sync mode** (eliminates per-evaluation gRPC hops by streaming flag definitions once over port `8015` and evaluating in JVM memory):
   ```bash
   ./mvnw spring-boot:run -Dspring-boot.run.arguments="--app.feature-flags.resolver=in-process --app.feature-flags.port=8015"
   ```
6. Tear down the container when done:
   ```bash
   docker compose down
   ```

---

## 4. Enterprise Kubernetes Scaling Architecture

In production Kubernetes clusters, OpenFeature + `flagd` eliminates central database bottlenecks and commercial paywalls using three complementary patterns:

### A. Sidecar vs. In-Process Sync Topologies

1. **Pod Sidecar (`Config.Resolver.RPC` on `localhost:8013`):**
   - Deploy `flagd` as a sidecar container (automatically injected by the CNCF **OpenFeature Operator** via pod annotations) alongside your Spring Boot container.
   - Evaluations stay over loopback `localhost:8013` gRPC, giving sub-millisecond latency and fault isolation per pod—if your central flag store or Git host goes offline, every running pod continues serving cached flag state.
2. **In-Process Sync (`Config.Resolver.IN_PROCESS` on port `8015`):**
   - For ultra-high-throughput services (tens of thousands of evaluations per second per pod), `FlagdProvider` connects to a `flagd` sync service (`FlagSyncService` on port `8015` or `flagd-proxy`) via a single long-lived gRPC stream.
   - Flag rules are evaluated directly in JVM memory in microseconds with zero per-request IPC serialization.
   - Switching between `file`, `rpc`, and `in-process` requires **only configuration** (`app.feature-flags.resolver` and `port`) in [`OpenFeatureConfig.java`](../src/main/java/com/example/demo/flags/config/OpenFeatureConfig.java)—zero business-code changes.

### B. GitOps Governance Without Paywalls

Instead of paying for a proprietary SaaS or Enterprise tier for RBAC, approvals, and audit trails:

- **Single source of truth in Git:** Store flag definitions (`flags.flagd.json` or Kubernetes `FeatureFlag` / `FeatureFlagSource` CRDs) in a versioned Git repository.
- **Enterprise SSO & RBAC:** Inherit GitHub/GitLab SAML/OIDC authentication and branch protection rules.
- **Approvals & Audit:** Enforce `CODEOWNERS` and mandatory peer reviews on flag PRs; Git commit history provides an immutable audit log, and `git revert` provides instant deterministic rollback.
- **CI Validation:** Validate every flag change in CI against `https://flagd.dev/schema/v0/flags.json` before merge, and reconcile to clusters via ArgoCD or Flux.

### C. Observability & OpenTelemetry

- **`flagd` Daemon Telemetry:** Port `8014` exposes Prometheus metrics (`/metrics`) tracking evaluation counts, active reasons (`STATIC`, `TARGETING_MATCH`, `DEFAULT`, `ERROR`), and flag sync latency alongside `/readyz` and `/healthz` probes for Kubernetes `readinessProbe` / `livenessProbe`.
- **OpenFeature Java SDK + OpenTelemetry:** The OpenFeature SDK (`1.23.0`) emits standard semantic attributes and integrates with OpenTelemetry via `FlagdOptions.builder().openTelemetry(...)` or `.withGlobalTelemetry(true)` so flag evaluation spans and reason codes appear directly in distributed traces alongside Spring Boot Actuator metrics.
