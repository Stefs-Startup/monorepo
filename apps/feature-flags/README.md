# Spring Boot Feature Flags Learning Lab (`apps/feature-flags`)

Three standalone **Spring Boot 4.1.2 (Java 17, Maven Wrapper)** reference apps progressing from core framework fundamentals to custom and enterprise open-source feature flagging:

| Directory | Focus | Highlights |
| :--- | :--- | :--- |
| [`baseline/`](./baseline) | Spring Boot 4.1.2 Fundamentals | Tasks REST API, `@ConfigurationProperties` records, constructor DI, `@Transactional`, RFC 7807 `ProblemDetail`, Actuator custom `HealthIndicator`, `dev`/`prod` profiles, best practices & OSS comparison docs. |
| [`custom/`](./custom) | Custom Feature Flag Engine | Built from scratch with JPA `FeatureFlag`, Java 17 `sealed interface RuleNode` AST, deterministic SHA-256 percentage rollouts, `@RequireFeatureFlag` interceptor, and runtime `/api/flags` CRUD/toggle API. |
| [`openfeature-flagd/`](./openfeature-flagd) | OpenFeature + `flagd` (OSS Enterprise) | CNCF OpenFeature Java SDK (`1.23.0`) + `flagd` (`0.15.0`), 100% Apache 2.0 with zero paywalls. Supports zero-infra local `file` hot-reload (`config/flags.flagd.json`) and self-hosted `docker-compose.yml` RPC / in-process sync. |

## Quickstart

Each subdirectory is self-contained and uses its own Maven Wrapper (`./mvnw`):

```bash
# 1. Baseline Spring Boot app
cd apps/feature-flags/baseline && ./mvnw test && ./mvnw spring-boot:run

# 2. Custom feature flag engine
cd apps/feature-flags/custom && ./mvnw test && ./mvnw spring-boot:run

# 3. OpenFeature + flagd (local file mode, zero Docker)
cd apps/feature-flags/openfeature-flagd && ./mvnw test && ./mvnw spring-boot:run

# 4. OpenFeature + flagd (self-hosted flagd daemon via Docker)
cd apps/feature-flags/openfeature-flagd && docker compose up -d && ./mvnw spring-boot:run -Dspring-boot.run.profiles=flagd
```
