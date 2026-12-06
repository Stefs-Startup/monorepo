# Spring Boot 4 + Java 17 Best Practices

A concise, scannable engineering reference extracted from the `main` baseline in this repository (**Spring Boot 4.1.2**, **Java 17**, **Maven Wrapper**).

---

## 1. Constructor Injection Only

Inject all mandatory dependencies through a single constructor on `private final` fields—never use `@Autowired` field injection.

- **Example:** [`TaskService.java`](../src/main/java/com/example/demo/task/TaskService.java), [`TaskController.java`](../src/main/java/com/example/demo/task/TaskController.java), [`InfoController.java`](../src/main/java/com/example/demo/info/InfoController.java), [`TasksHealthIndicator.java`](../src/main/java/com/example/demo/observability/TasksHealthIndicator.java).
- **Why:**
  - Dependencies are immutable (`final`) and guaranteed non-null at construction time.
  - Spring automatically wires single-constructor beans without `@Autowired`.
  - Unit tests can instantiate classes directly with mocks (`new TaskService(taskRepository)` or `@InjectMocks`) with zero Spring container startup.

---

## 2. Typed Configuration with `@ConfigurationProperties` Records + `@Validated`

Group related properties into immutable Java `record` types validated at startup instead of scattering `@Value("${...}")` strings across beans.

- **Example:** [`AppProperties.java`](../src/main/java/com/example/demo/config/AppProperties.java) + `@ConfigurationPropertiesScan` in [`FeatureFlagsDemoApplication.java`](../src/main/java/com/example/demo/FeatureFlagsDemoApplication.java).

```java
@Validated
@ConfigurationProperties(prefix = "app")
public record AppProperties(
        @NotBlank String name,
        @NotBlank String environment,
        @NotBlank String greeting
) {}
```

- **Why:**
  - Startup fails fast with clear binding/validation errors if required properties (`app.name`, `app.environment`, `app.greeting`) are missing or blank.
  - Records enforce immutability and provide clean IDE autocomplete via `spring-boot-configuration-processor` or standard property binding.

---

## 3. DTO-vs-Entity Separation & Disable Open-in-View

Keep persistence models (`@Entity`) strictly inside the repository/service layer and expose Java `record` DTOs at the HTTP boundary.

- **Inbound DTO:** [`CreateTaskRequest.java`](../src/main/java/com/example/demo/task/CreateTaskRequest.java) applies Bean Validation (`@NotBlank`, `@Size`, `@NotNull`) on `title`, `description`, and `priority`.
- **Outbound DTOs:** [`TaskResponse.java`](../src/main/java/com/example/demo/task/TaskResponse.java) (`TaskResponse.from(Task)`) and `InfoController.InfoResponse`.
- **JPA Entity:** [`Task.java`](../src/main/java/com/example/demo/task/Task.java) encapsulates persistence invariants (`protected Task()` for JPA, required-argument constructor, `markCompleted()` domain method instead of raw setters).
- **Open Session in View disabled:** [`application.yml`](../src/main/resources/application.yml) sets `spring.jpa.open-in-view: false`.
  - Prevents database connections from remaining held open while Jackson serializes HTTP responses.
  - Forces all required data fetching and DTO mapping to happen inside explicit `@Transactional` service boundaries.

---

## 4. Explicit `@Transactional` Boundaries (`readOnly = true` Default)

Define transactions at the **service layer**, never in controllers or repositories.

- **Example:** [`TaskService.java`](../src/main/java/com/example/demo/task/TaskService.java):
  - Class level: `@Transactional(readOnly = true)` covers `listTasks(...)` and `getTask(...)`.
  - Write methods: `@Transactional` overrides only on `createTask(...)`, `completeTask(...)`, and `deleteTask(...)`.
- **Why:**
  - Read-only transactions skip unnecessary dirty-checking overhead and can route to read replicas in production databases.
  - Managed entities inside write transactions automatically flush changes via JPA dirty checking (e.g., `completeTask` calls `task.markCompleted()` without needing a redundant `save()`).

---

## 5. RFC 7807 `ProblemDetail` Error Handling

Centralize HTTP error mapping in a single `@RestControllerAdvice` returning Spring's standard `ProblemDetail` (`application/problem+json`).

- **Example:** [`GlobalExceptionHandler.java`](../src/main/java/com/example/demo/common/GlobalExceptionHandler.java) maps:
  - `TaskNotFoundException` -> `404 Not Found` (`title: "Task Not Found"`, custom property `taskId`).
  - `MethodArgumentNotValidException` -> `400 Bad Request` (`title: "Validation Failed"`, custom `errors` map of field -> validation message).
  - `HttpMessageNotReadableException` -> `400 Bad Request` (`title: "Malformed Request"` for invalid JSON or unknown `TaskPriority` enum values).
- **Why:** Clients receive a consistent, machine-readable RFC 7807 JSON schema instead of ad-hoc error payloads or leaked stack traces.

---

## 6. Profiles & Maven Wrapper (`./mvnw`)

Always build and run using the committed Maven Wrapper rather than relying on a globally installed `mvn` binary.

- **Commands:**
  - Run test suite: `./mvnw test` (or `./mvnw clean test`)
  - Run default profile: `./mvnw spring-boot:run`
  - Run with `dev` or `prod` profile: `./mvnw spring-boot:run -Dspring-boot.run.profiles=dev`
- **Profile layering in `src/main/resources/`:**
  - [`application.yml`](../src/main/resources/application.yml): Shared baseline config (H2 in-memory DB, `open-in-view: false`, Actuator `health,info`, default `app.*` values).
  - [`application-dev.yml`](../src/main/resources/application-dev.yml): Local ergonomics (`h2.console.enabled: true` at `/h2-console`, `jpa.show-sql: true` with `format_sql: true`, `app.environment: dev`).
  - [`application-prod.yml`](../src/main/resources/application-prod.yml): Locked-down defaults (`h2.console.enabled: false`, `jpa.show-sql: false`, `management.endpoint.health.show-details: never`, `app.environment: prod`).

---

## 7. Actuator & Custom Health Indicators

Expose only what operations need, hide sensitive health details in production, and attach domain health checks where appropriate.

- **Configuration:** [`application.yml`](../src/main/resources/application.yml) exposes `health,info` and sets `management.info.env.enabled: true` for `info.app.*`. [`application-prod.yml`](../src/main/resources/application-prod.yml) sets `management.endpoint.health.show-details: never`.
- **Custom Indicator:** [`TasksHealthIndicator.java`](../src/main/java/com/example/demo/observability/TasksHealthIndicator.java) implements `HealthIndicator` and contributes `components.tasks.details.taskCount` to `GET /actuator/health`.

---

## 8. The Spring Boot 4 + Java 17 Testing Pyramid

Keep tests fast and layered so most behavior is verified without booting a full application context:

| Layer | Scope & Speed | Tools in This Repo | Test Class |
| :--- | :--- | :--- | :--- |
| **1. Unit Tests** | Pure Java + business logic (milliseconds, no Spring) | `@ExtendWith(MockitoExtension.class)`, `@Mock`, `@InjectMocks`, AssertJ | [`TaskServiceTest.java`](../src/test/java/com/example/demo/task/TaskServiceTest.java) |
| **2. Web Slice Tests** | HTTP routing, `@Valid` DTO validation, status codes, `ProblemDetail`, JSON serialization (no DB/JPA) | `@WebMvcTest(TaskController.class)`, `MockMvc`, `@MockitoBean`, Jackson `ObjectMapper` | [`TaskControllerTest.java`](../src/test/java/com/example/demo/task/TaskControllerTest.java) |
| **3. Integration Tests** | Full Spring context, H2 persistence, HTTP stack, `/api/info`, `/actuator/health` | `@SpringBootTest`, `@AutoConfigureMockMvc`, `MockMvc`, real `TaskRepository` | [`TaskApiIntegrationTest.java`](../src/test/java/com/example/demo/TaskApiIntegrationTest.java), [`FeatureFlagsDemoApplicationTests.java`](../src/test/java/com/example/demo/FeatureFlagsDemoApplicationTests.java) |

### Spring Boot 4 Package & API Highlights

Spring Boot 4 modularized several packages compared to Spring Boot 3.x—use these exact imports when adding tests or health indicators:

- **Web slice & MockMvc auto-configuration:** `org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest` and `org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc`
- **Mocking Spring beans in slices:** `org.springframework.test.context.bean.override.mockito.MockitoBean` (replaces `@MockBean`)
- **Actuator health contributors:** `org.springframework.boot.health.contributor.Health` and `org.springframework.boot.health.contributor.HealthIndicator`
- **Jackson 3:** `tools.jackson.databind.ObjectMapper`
