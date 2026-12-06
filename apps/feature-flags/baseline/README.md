# Spring Boot 4 Feature Flags Lab

A clean, production-minded **Spring Boot 4.1.2 (Java 17)** learning baseline and architecture comparison repository exploring feature flag implementations—from first-principles custom engines to CNCF open-source standards.

---

## Branch Roadmap

| Branch | Focus | Key Concepts & Tech |
| :--- | :--- | :--- |
| **`main`** *(this branch)* | **Spring Boot 4.1.2 Baseline** | Type-safe `@ConfigurationProperties` records, JPA + DTO separation, `@Transactional` boundaries, RFC 7807 `ProblemDetail`, Actuator health indicators, and layered Unit/Slice/Integration tests |
| **`feat/custom-feature-flags`** | **Custom In-House Engine** | Built-from-scratch feature flag engine using JPA persistence, a custom targeting AST evaluator, and Spring AOP `@RequireFeatureFlag` |
| **`feat/oss-openfeature-flagd`** | **Open-Source Enterprise Scale** | **CNCF OpenFeature** standard SDK + **`flagd`** evaluation daemon (Apache 2.0, zero paywall, sidecar/in-process GitOps evaluation) |

Deep-dive documentation:
- [Spring Boot 4 + Java 17 Best Practices](docs/SPRING_BOOT_BEST_PRACTICES.md)
- [Feature Flags Architecture & OSS Comparison](docs/FEATURE_FLAGS_COMPARISON.md)

---

## Quickstart

**Prerequisites:** Java 17+ installed (`./mvnw` bundles Maven—no global `mvn` required).

### 1. Run the test suite

```bash
./mvnw test
```

### 2. Run the application

Default profile (`application.yml`, in-memory H2 database, Actuator details visible):

```bash
./mvnw spring-boot:run
```

Run with the **`dev`** profile (enables H2 console at `/h2-console` and formatted SQL logs):

```bash
./mvnw spring-boot:run -Dspring-boot.run.profiles=dev
```

Run with the **`prod`** profile (disables H2 console and SQL logs, sets `management.endpoint.health.show-details: never`):

```bash
./mvnw spring-boot:run -Dspring-boot.run.profiles=prod
```

*(You can also set `SPRING_PROFILES_ACTIVE=dev` or `SPRING_PROFILES_ACTIVE=prod` in the environment.)*

---

## Framework Feature Tour (`com.example.demo`)

Each package maps cleanly to a core Spring Boot 4 building block:

| Package / Path | Classes / Files | Spring Boot Concept Demonstrated |
| :--- | :--- | :--- |
| `com.example.demo` | `FeatureFlagsDemoApplication` | `@SpringBootApplication` entry point + `@ConfigurationPropertiesScan` |
| `com.example.demo.config` | `AppProperties` | Immutable Java `record` bound via `@ConfigurationProperties(prefix = "app")` and validated at startup with `@Validated` + `@NotBlank` |
| `com.example.demo.info` | `InfoController` | Constructor-injected `@RestController` exposing `GET /api/info` mapped to `InfoResponse(name, environment, greeting)` |
| `com.example.demo.task` | `Task`, `TaskPriority`, `TaskRepository` | JPA `@Entity` (`tasks` table), enum mapping (`LOW`, `MEDIUM`, `HIGH`), and Spring Data `JpaRepository` (`findByCompleted`) |
| `com.example.demo.task` | `CreateTaskRequest`, `TaskResponse`, `TaskNotFoundException` | Inbound/outbound `record` DTOs with Jakarta Bean Validation (`@NotBlank`, `@Size`, `@NotNull`) and domain exception |
| `com.example.demo.task` | `TaskService`, `TaskController` | `@Transactional(readOnly = true)` class default with `@Transactional` write overrides; RESTful endpoints with `201 Created` (`Location` header) and `204 No Content` |
| `com.example.demo.common` | `GlobalExceptionHandler` | `@RestControllerAdvice` returning RFC 7807 `ProblemDetail` (`404` missing task, `400` validation field map, `400` malformed JSON/enum) |
| `com.example.demo.observability` | `TasksHealthIndicator` | Custom Spring Boot 4 `org.springframework.boot.health.contributor.HealthIndicator` reporting `taskCount` in `/actuator/health` |
| `src/main/resources` | `application.yml`, `application-dev.yml`, `application-prod.yml` | Profile-layered config, `spring.jpa.open-in-view: false`, Actuator `health,info` exposure |
| `src/test/java/com/example/demo` | `TaskServiceTest`, `TaskControllerTest`, `TaskApiIntegrationTest`, `FeatureFlagsDemoApplicationTests` | 3-layer testing pyramid: Mockito unit test, `@WebMvcTest` + `@MockitoBean` slice test, and `@SpringBootTest` + `@AutoConfigureMockMvc` end-to-end test |

---

## API Endpoints & `curl` Examples

Once the app is running on `http://localhost:8080`:

### App Info (`GET /api/info`)

```bash
curl -s http://localhost:8080/api/info
```

### Create a Task (`POST /api/tasks` -> `201 Created`)

Required fields: `title` (non-blank, max 120 chars), `priority` (`LOW`, `MEDIUM`, or `HIGH`). Optional: `description` (max 500 chars).

```bash
curl -i -X POST http://localhost:8080/api/tasks \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Evaluate OpenFeature",
    "description": "Compare flagd sidecar vs custom engine",
    "priority": "HIGH"
  }'
```

### List & Filter Tasks (`GET /api/tasks`)

```bash
# All tasks
curl -s http://localhost:8080/api/tasks

# Filter by completion status (?completed=true|false)
curl -s "http://localhost:8080/api/tasks?completed=false"
```

### Get a Single Task (`GET /api/tasks/{id}`)

```bash
curl -s http://localhost:8080/api/tasks/1
```

### Mark a Task Completed (`PATCH /api/tasks/{id}/complete`)

```bash
curl -s -X PATCH http://localhost:8080/api/tasks/1/complete
```

### Delete a Task (`DELETE /api/tasks/{id}` -> `204 No Content`)

```bash
curl -i -X DELETE http://localhost:8080/api/tasks/1
```

### RFC 7807 `ProblemDetail` Error Responses

```bash
# 400 Bad Request — Bean Validation errors map
curl -i -X POST http://localhost:8080/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"title": "", "priority": null}'

# 404 Not Found — missing task ID
curl -i http://localhost:8080/api/tasks/999
```

### Actuator Health & Info

```bash
# Includes components.tasks.details.taskCount (when not in prod profile)
curl -s http://localhost:8080/actuator/health

# App metadata configured under info.app
curl -s http://localhost:8080/actuator/info
```
