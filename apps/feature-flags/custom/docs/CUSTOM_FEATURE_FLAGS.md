# Custom Feature Flag Engine Guide (`feat/custom-feature-flags`)

This guide documents the built-from-scratch feature flag engine implemented on the `feat/custom-feature-flags` branch in **Spring Boot 4.1.2 (Java 17)**.

> Looking for the architecture trade-offs vs. CNCF OpenFeature + `flagd`? See [Feature Flags Architecture & OSS Comparison](FEATURE_FLAGS_COMPARISON.md).

---

## Architecture Overview

The custom engine lives under `com.example.demo.flags` and cleanly separates domain modeling, pure rule evaluation, transactional persistence, and Spring MVC enforcement:

| Package | Key Types | Responsibility |
| :--- | :--- | :--- |
| `com.example.demo.flags.model` | `FeatureFlag`, `FeatureFlagRepository`, `EvaluationContext`, `EvaluationResult`, `ComparisonOperator`, `RuleNode` AST (`LiteralRule`, `ComparisonRule`, `RolloutRule`, `AndRule`, `OrRule`, `NotRule`) | JPA entity persistence and immutable Java 17 AST/evaluation models |
| `com.example.demo.flags.engine` | `FeatureFlagEvaluator` | Pure, Spring-free evaluator (only uses Jackson 3 `tools.jackson.databind.ObjectMapper` to parse `ruleJson`) |
| `com.example.demo.flags.service` | `FeatureFlagService`, `FeatureFlagSeeder`, `FeatureFlagConfig`, `FeatureFlagNotFoundException`, DTOs (`CreateOrUpdateFlagRequest`, `FlagResponse`, `EvaluateFlagRequest`) | `@Transactional` flag CRUD, kill-switch toggling, startup seeding, and evaluation orchestration |
| `com.example.demo.flags.web` | `@RequireFeatureFlag`, `FeatureFlagInterceptor`, `FeatureFlagWebConfig`, `EvaluationContextResolver`, `FeatureFlagController` | Request header extraction (`X-User-*`), MVC endpoint gating (`404` RFC 7807 `ProblemDetail`), and `/api/flags` management API |

---

## Evaluation Pipeline (Fail-Closed Order)

Every call to `FeatureFlagEvaluator.evaluate(flagKey, flag, context)` follows a deterministic, fail-closed pipeline:

1. **Missing Flag** (`flag == null`) -> `enabled = false`, reason `FLAG_NOT_FOUND`
2. **Global Kill-Switch** (`!flag.isEnabled()`) -> `enabled = false`, reason `DISABLED_BY_KILL_SWITCH` (short-circuits all rules and rollouts)
3. **Targeting AST** (non-blank `flag.getRuleJson()`):
   - Deserializes `ruleJson` into a `RuleNode` tree using Jackson 3 `ObjectMapper`.
   - If JSON syntax, discriminator `type`, or node invariants are invalid -> fail-closed `enabled = false`, reason `RULE_PARSE_ERROR`.
   - Evaluates the AST recursively with short-circuit `AND`/`OR` semantics -> `RULE_MATCHED` or `RULE_NOT_MATCHED`.
4. **Percentage Rollout** (`flag.getRolloutPercentage() < 100`):
   - Computes `SHA-256(flagKey + ":" + userId)` (first 8 bytes unsigned modulo 100).
   - Fails closed (`ROLLOUT_EXCLUDED`) when `rolloutPercentage <= 0` or `userId` is missing/blank.
   - Otherwise returns `ROLLOUT_INCLUDED` (`bucket < rolloutPercentage`) or `ROLLOUT_EXCLUDED`.
5. **Default Enabled** -> `enabled = true`, reason `ENABLED`.

---

## Targeting AST (`RuleNode`)

`RuleNode` is a Java 17 `sealed interface` annotated with `@JsonTypeInfo` and `@JsonSubTypes` (in `com.fasterxml.jackson.annotation.*`, which Jackson 3 retains for annotations while `ObjectMapper` lives in `tools.jackson.databind.ObjectMapper`):

| Type Discriminator | Record | Fields | Behavior |
| :--- | :--- | :--- | :--- |
| `"literal"` | `LiteralRule` | `boolean value` | Constant `true` / `false` |
| `"comparison"` | `ComparisonRule` | `String attribute`, `ComparisonOperator operator`, `Object value` | Compares context attribute (`EQUALS`, `NOT_EQUALS`, `IN`, `CONTAINS`, `ENDS_WITH`) |
| `"rollout"` | `RolloutRule` | `String attribute`, `int percentage`, `String salt` | Deterministic `SHA-256(salt + ":" + attributeValue) mod 100 < percentage` (fails closed if attribute missing/blank) |
| `"and"` | `AndRule` | `List<RuleNode> rules` | Short-circuit logical `AND` |
| `"or"` | `OrRule` | `List<RuleNode> rules` | Short-circuit logical `OR` |
| `"not"` | `NotRule` | `RuleNode rule` | Logical negation |

### Example Seeded AST (`task-priority-sorting`)

`FeatureFlagSeeder` seeds `task-priority-sorting` on startup if absent with the following rule (`tier == "enterprise" OR (email ends_with "@beta.org" AND rollout 50% on userId)`):

```json
{
  "type": "or",
  "rules": [
    {
      "type": "comparison",
      "attribute": "tier",
      "operator": "EQUALS",
      "value": "enterprise"
    },
    {
      "type": "and",
      "rules": [
        {
          "type": "comparison",
          "attribute": "email",
          "operator": "ENDS_WITH",
          "value": "@beta.org"
        },
        {
          "type": "rollout",
          "attribute": "userId",
          "percentage": 50,
          "salt": "task-priority-sorting"
        }
      ]
    }
  ]
}
```

---

## Seeded Flags & Task API Integration

`FeatureFlagSeeder` (`ApplicationRunner`) initializes three sample flags on startup if they do not already exist in H2:

| Flag Key | Initial State | Rule / Behavior | Integrated Endpoint |
| :--- | :--- | :--- | :--- |
| `task-summary-banner` | `enabled = true`, `rollout = 100` | Global toggle | `GET /api/tasks/summary` gated via `@RequireFeatureFlag("task-summary-banner")`; returns `{total, completed, pending}` |
| `task-priority-sorting` | `enabled = true`, `rollout = 100` | AST rule above | `GET /api/tasks` sorts tasks by `priority` descending (`HIGH` > `MEDIUM` > `LOW`) then `id` ascending when enabled for the request headers; otherwise default order |
| `beta-bulk-complete` | `enabled = false`, `rollout = 100` | Global kill-switch off | `POST /api/tasks/bulk-complete` gated via `@RequireFeatureFlag("beta-bulk-complete")`; marks all pending tasks completed |

### HTTP Header Mapping (`EvaluationContextResolver`)

`FeatureFlagInterceptor` (registered via `FeatureFlagWebConfig` on `/api/**`) and `TaskController` extract an `EvaluationContext` from incoming HTTP headers:

- `X-User-Id` -> `EvaluationContext.userId()` (also resolved when a rule targets attribute `"userId"`)
- `X-User-Tier` -> `attributes["tier"]`
- `X-User-Email` -> `attributes["email"]`
- `X-User-Country` -> `attributes["country"]`

When a `@RequireFeatureFlag` endpoint is disabled for the incoming request, `FeatureFlagInterceptor` short-circuits the request and writes an RFC 7807 `404 Not Found` `application/problem+json` response containing `flagKey` and `reason`.

---

## Interactive `curl` Walkthrough

Start the application:

```bash
./mvnw spring-boot:run
```

### 1. List Seeded Feature Flags

```bash
curl -s http://localhost:8080/api/flags
```

### 2. Exercise `@RequireFeatureFlag` & Runtime Kill-Switch (`GET /api/tasks/summary`)

Create a couple of tasks first:

```bash
curl -s -X POST http://localhost:8080/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"title": "Low priority item", "priority": "LOW"}'

curl -s -X POST http://localhost:8080/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"title": "Urgent incident", "priority": "HIGH"}'
```

Call the enabled summary endpoint (`200 OK`):

```bash
curl -s http://localhost:8080/api/tasks/summary
# {"total":2,"completed":0,"pending":2}
```

Flip the kill-switch off (`PATCH /api/flags/{key}/toggle`) and observe the immediate `404 Not Found` `ProblemDetail`:

```bash
curl -s -X PATCH http://localhost:8080/api/flags/task-summary-banner/toggle

curl -i http://localhost:8080/api/tasks/summary
# HTTP/1.1 404 Not Found
# Content-Type: application/problem+json
# {"detail":"Feature flag 'task-summary-banner' is disabled for this request","instance":"/api/tasks/summary","status":404,"title":"Feature Not Available","flagKey":"task-summary-banner","reason":"DISABLED_BY_KILL_SWITCH"}
```

Toggle it back on:

```bash
curl -s -X PATCH http://localhost:8080/api/flags/task-summary-banner/toggle
```

### 3. Enable Beta Bulk-Complete (`POST /api/tasks/bulk-complete`)

Initially disabled (`404`), then enabled at runtime (`200`):

```bash
curl -i -X POST http://localhost:8080/api/tasks/bulk-complete

curl -s -X PATCH http://localhost:8080/api/flags/beta-bulk-complete/toggle

curl -s -X POST http://localhost:8080/api/tasks/bulk-complete
# {"updatedCount":2,"total":2,"completed":2,"pending":0}
```

### 4. Test Targeting Rules (`GET /api/tasks` Priority Sorting)

```bash
# Default order (no targeting headers -> rule evaluates false)
curl -s http://localhost:8080/api/tasks

# Enterprise user -> rule evaluates true -> sorted HIGH > MEDIUM > LOW, then id asc
curl -s http://localhost:8080/api/tasks \
  -H "X-User-Id: exec-1" \
  -H "X-User-Tier: enterprise"

# @beta.org user -> deterministic 50% SHA-256 bucket on userId
curl -s http://localhost:8080/api/tasks \
  -H "X-User-Id: beta-1" \
  -H "X-User-Email: beta-1@beta.org"
```

### 5. Create, Evaluate, and Delete a Custom Flag

```bash
# Create or update a flag with an AST rule (201 Created on insert, 200 OK on update)
curl -i -X POST http://localhost:8080/api/flags \
  -H "Content-Type: application/json" \
  -d '{
    "flagKey": "eu-only-feature",
    "description": "Enabled only in DE and FR",
    "enabled": true,
    "rolloutPercentage": 100,
    "ruleJson": "{\"type\":\"comparison\",\"attribute\":\"country\",\"operator\":\"IN\",\"value\":[\"DE\",\"FR\"]}"
  }'

# Evaluate with explicit JSON context
curl -s -X POST http://localhost:8080/api/flags/eu-only-feature/evaluate \
  -H "Content-Type: application/json" \
  -d '{"userId": "user-123", "attributes": {"country": "DE"}}'
# {"flagKey":"eu-only-feature","enabled":true,"reason":"RULE_MATCHED"}

# Delete flag (204 No Content)
curl -i -X DELETE http://localhost:8080/api/flags/eu-only-feature
```

---

## Testing & Spring Boot 4 Slice Note

- **Unit tests:** [`FeatureFlagEvaluatorTest`](../src/test/java/com/example/demo/flags/engine/FeatureFlagEvaluatorTest.java) tests kill-switches, every `ComparisonOperator`, nested short-circuit `AND`/`OR`/`NOT` ASTs, SHA-256 rollout determinism/distribution, and fail-closed `RULE_PARSE_ERROR` handling without starting Spring.
- **Web slice tests:** [`TaskControllerTest`](../src/test/java/com/example/demo/task/TaskControllerTest.java) includes `@MockitoBean FeatureFlagService` because `FeatureFlagWebConfig` (`WebMvcConfigurer`) is loaded by `@WebMvcTest`.
- **Integration tests:** [`CustomFeatureFlagIntegrationTest`](../src/test/java/com/example/demo/CustomFeatureFlagIntegrationTest.java) verifies startup seeding, live `/api/flags/{key}/toggle` gating, `X-User-*` header targeting, priority sorting, and full `/api/flags` CRUD/evaluation end-to-end.

---

## Production Considerations

Because this implementation queries JPA directly on each evaluation for educational clarity and zero external dependencies, scaling it across multiple production service instances would require adding an in-memory cache with invalidation (e.g., Caffeine + Redis Pub/Sub or change-data events), an audit log for flag mutations, and stale-flag cleanup tracking—or adopting an OSS evaluation engine such as **OpenFeature + `flagd`** (`feat/oss-openfeature-flagd`).
