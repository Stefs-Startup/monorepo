# Spring Boot 4 Feature Flags Lab

A clean, production-minded **Spring Boot 4.1.2 (Java 17)** learning baseline and architecture comparison repository exploring feature flag implementations—from first-principles custom engines to CNCF open-source standards.

---

## Branch Roadmap

| Branch | Focus | Key Concepts & Tech |
| :--- | :--- | :--- |
| **`main`** | **Spring Boot 4.1.2 Baseline** | Type-safe `@ConfigurationProperties` records, JPA + DTO separation, `@Transactional` boundaries, RFC 7807 `ProblemDetail`, Actuator health indicators, and layered Unit/Slice/Integration tests |
| **`feat/custom-feature-flags`** | **Custom In-House Engine** | Built-from-scratch feature flag engine using JPA persistence, a custom targeting AST evaluator, and `@RequireFeatureFlag` |
| **`feat/oss-openfeature-flagd`** *(this branch)* | **Open-Source Enterprise Scale** | **CNCF OpenFeature** standard SDK (`1.23.0`) + **`flagd`** (`0.15.0` provider & self-hosted daemon, Apache 2.0, zero paywall, `file` / `in-process` / `rpc` evaluation, JsonLogic targeting) |

Deep-dive documentation:
- [OpenFeature + `flagd` Enterprise Guide](docs/OPENFEATURE_FLAGD_GUIDE.md)
- [Spring Boot 4 + Java 17 Best Practices](docs/SPRING_BOOT_BEST_PRACTICES.md)
- [Feature Flags Architecture & OSS Comparison](docs/FEATURE_FLAGS_COMPARISON.md)

---

## Quickstart

**Prerequisites:** Java 17+ installed (`./mvnw` bundles Maven—no global `mvn` required). Docker is optional (only required when testing standalone `flagd` via `docker compose`).

### 1. Run the test suite

```bash
./mvnw test
```

### 2. Run locally with `file` mode (zero external infra)

Default profile (`application.yml`) activates `app.feature-flags.resolver: file` reading [`config/flags.flagd.json`](config/flags.flagd.json) with hot-reload:

```bash
./mvnw spring-boot:run
```

### 3. Run against self-hosted `flagd` via Docker (`flagd` profile)

```bash
# 1. Start the Apache 2.0 flagd daemon (ports 8013 RPC, 8014 metrics/health, 8015 sync)
docker compose up -d

# 2. Run Spring Boot with the flagd gRPC RPC profile
./mvnw spring-boot:run -Dspring-boot.run.arguments="--spring.profiles.active=flagd"
```

Stop `flagd` cleanly when done with `docker compose down`.

Other baseline profiles still work as before (`dev` for H2 console/SQL logs, `prod` for locked-down Actuator health):

```bash
./mvnw spring-boot:run -Dspring-boot.run.profiles=dev
./mvnw spring-boot:run -Dspring-boot.run.profiles=prod
```

---

## Framework & OpenFeature Tour (`com.example.demo`)

Each package maps cleanly to a core Spring Boot 4 or OpenFeature building block:

| Package / Path | Classes / Files | Concept Demonstrated |
| :--- | :--- | :--- |
| `com.example.demo` | `FeatureFlagsDemoApplication` | `@SpringBootApplication` entry point + `@ConfigurationPropertiesScan` |
| `com.example.demo.config` | `AppProperties` | Immutable Java `record` bound via `@ConfigurationProperties(prefix = "app")` and validated with `@Validated` + `@NotBlank` |
| `com.example.demo.flags.config` | `OpenFeatureProperties`, `OpenFeatureConfig` | `@ConfigurationProperties(prefix = "app.feature-flags")` + `FlagdProvider` supporting `file`, `in-process`, and `rpc`, exposing `@Bean Client` and `@PreDestroy` shutdown |
| `com.example.demo.flags.service` | `FeatureFlagService`, `FlagUserContext` | Vendor-agnostic OpenFeature `Client` wrapper building `MutableContext` (`targetingKey` = `userId`, `tier`, `email`, `country`) |
| `com.example.demo.flags.web` | `RequireFeatureFlag`, `FeatureFlagInterceptor`, `FeatureFlagWebConfig`, `FeatureFlagDisabledException`, `FlagUserContextResolver`, `FeatureFlagEvaluationController` | `@RequireFeatureFlag` MVC interceptor on `/api/**` returning RFC 7807 `404 Not Found`, plus `/api/flags/{key}/evaluate` and `/api/flags/welcome` diagnostic endpoints |
| `com.example.demo.info` | `InfoController` | Constructor-injected `@RestController` exposing `GET /api/info` mapped to `InfoResponse(name, environment, greeting)` |
| `com.example.demo.task` | `Task`, `TaskPriority`, `TaskRepository`, `CreateTaskRequest`, `TaskResponse`, `TaskSummaryResponse`, `BulkCompleteResponse`, `TaskNotFoundException`, `TaskService`, `TaskController` | JPA `@Entity`, DTO validation, `@Transactional` boundaries, `task-priority-sorting` on `GET /api/tasks`, gated `GET /api/tasks/summary`, and gated `POST /api/tasks/bulk-complete` |
| `com.example.demo.common` | `GlobalExceptionHandler` | `@RestControllerAdvice` returning RFC 7807 `ProblemDetail` (`404` missing task or disabled flag, `400` validation errors / malformed JSON) |
| `com.example.demo.observability` | `TasksHealthIndicator` | Custom Spring Boot 4 `org.springframework.boot.health.contributor.HealthIndicator` reporting `taskCount` in `/actuator/health` |
| `config/` & `docker-compose.yml` | `config/flags.flagd.json`, `docker-compose.yml` | Official `flagd` schema flag definitions (`https://flagd.dev/schema/v0/flags.json`) and self-hosted Docker Compose service |
| `src/main/resources` | `application.yml`, `application-dev.yml`, `application-prod.yml`, `application-flagd.yml` | Profile-layered config (`file` default vs `rpc` in `flagd` profile) |
| `src/test/java/com/example/demo` | `TaskServiceTest`, `TaskControllerTest`, `OpenFeatureConfigTest`, `TaskApiIntegrationTest`, `OpenFeatureFlagIntegrationTest`, `FeatureFlagsDemoApplicationTests` | Layered Unit (`MockitoExtension`), Slice (`@WebMvcTest` + `@MockitoBean`), and Integration (`@SpringBootTest` + `@AutoConfigureMockMvc`) tests |

---

## API Endpoints & `curl` Examples

Once the app is running on `http://localhost:8080`:

### OpenFeature Flag Evaluation (`GET /api/flags/...`)

```bash
# Boolean evaluation details (flagKey, value, variant, reason, errorCode)
curl -s http://localhost:8080/api/flags/task-summary-banner/evaluate

# Enterprise tier targeting (tier == "enterprise" -> true)
curl -s -H "X-User-Tier: enterprise" \
  http://localhost:8080/api/flags/task-priority-sorting/evaluate

# Beta email 50/50 deterministic fractional rollout (ends_with "@beta.org")
curl -s -H "X-User-Id: beta-0" -H "X-User-Email: beta-0@beta.org" \
  http://localhost:8080/api/flags/task-priority-sorting/evaluate

# Multi-variant welcome-message string flag (default | enterprise | beta)
curl -s http://localhost:8080/api/flags/welcome
curl -s -H "X-User-Tier: enterprise" http://localhost:8080/api/flags/welcome
curl -s -H "X-User-Tier: beta" http://localhost:8080/api/flags/welcome
```

### Flag-Gated & Targeted Task Endpoints

```bash
# Create tasks with different priorities
curl -i -X POST http://localhost:8080/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"title": "Low priority task", "priority": "LOW"}'

curl -i -X POST http://localhost:8080/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"title": "Evaluate OpenFeature", "description": "Compare flagd sidecar vs custom engine", "priority": "HIGH"}'

# List tasks (default order vs priority descending when task-priority-sorting is true)
curl -s http://localhost:8080/api/tasks
curl -s -H "X-User-Tier: enterprise" http://localhost:8080/api/tasks

# Gated by @RequireFeatureFlag("task-summary-banner") -> 200 OK {total, completed, pending}
curl -s http://localhost:8080/api/tasks/summary

# Gated by @RequireFeatureFlag("beta-bulk-complete") -> 404 RFC 7807 ProblemDetail while disabled
curl -i -X POST http://localhost:8080/api/tasks/bulk-complete
```

### Baseline Task, Info & Actuator Endpoints

```bash
# App info
curl -s http://localhost:8080/api/info

# Filter tasks, fetch single task, complete, delete
curl -s "http://localhost:8080/api/tasks?completed=false"
curl -s http://localhost:8080/api/tasks/1
curl -s -X PATCH http://localhost:8080/api/tasks/1/complete
curl -i -X DELETE http://localhost:8080/api/tasks/1

# RFC 7807 ProblemDetail errors (400 validation / 404 missing ID)
curl -i -X POST http://localhost:8080/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"title": "", "priority": null}'
curl -i http://localhost:8080/api/tasks/999

# Actuator health & info
curl -s http://localhost:8080/actuator/health
curl -s http://localhost:8080/actuator/info
```
