# Feature Flags Architecture & OSS Comparison

This guide provides an honest technical and licensing comparison between building a custom in-house feature flag engine and adopting self-hosted open-source solutions at enterprise scale.

In this repository, the `main` branch establishes a clean Spring Boot 4.1.2 (Java 17) baseline, while two feature branches demonstrate contrasting flag architectures:

- `feat/custom-feature-flags` — Built-from-scratch engine (JPA persistence + targeting AST + Spring AOP `@RequireFeatureFlag`)
- `feat/oss-openfeature-flagd` — **CNCF OpenFeature** standard Java SDK + **`flagd`** evaluation engine (Apache 2.0, zero paywall)

---

## Executive Summary

| Dimension | Custom Engine (`feat/custom-feature-flags`) | OpenFeature + `flagd` (`feat/oss-openfeature-flagd`) | GO Feature Flag | Flipt | Unleash |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **License** | Internal / Proprietary | **Apache 2.0** (CNCF) | **MIT** | **Fair Core License (FCL)** | **AGPL-3.0** (Server) / Apache 2.0 (SDKs) |
| **Paywall / Open-Core Risk** | None (you maintain it) | **Zero paywall** | **Zero paywall** | **Flipt Pro** gates Vault integration, SCM PR workflows & enterprise features | **Unleash Enterprise** gates SSO (SAML/OIDC), RBAC, audit/approvals & Edge clustering |
| **OpenFeature Support** | Optional (custom wrapper) | **Native reference implementation** | **First-class official provider** | **Official provider** | **Official provider** |
| **Evaluation Model** | In-process (JVM + JPA/cache) | Sidecar (`flagd` gRPC/REST) or in-process sync | Relay proxy (REST/gRPC) or in-process Go/OpenFeature provider | Central server (gRPC/REST) or client-side evaluation | Central server + client SDK polling / Unleash Edge proxy |
| **Config & Governance** | Custom REST API / DB rows | Declarative JSON (`flagd` schema) via GitOps, HTTP, S3/GCS, or K8s CRD | YAML/JSON files via Git, S3, GCS, HTTP, K8s ConfigMaps | Built-in Web UI + Git/SQL storage | Mature Web UI + PostgreSQL |
| **Targeting & Rollouts** | Custom AST (depends on what you build) | JsonLogic rules, deterministic fractional rollouts, progressive variants | Built-in rule expressions, percentage rollouts, scheduled rollouts | Segments, boolean/variant rules, percentage rollouts | Activation strategies, segments, gradual rollouts, constraints |
| **Enterprise SSO / RBAC / Audit** | Must build yourself | Delegated to **Git/CI/CD** (GitHub/GitLab SSO, `CODEOWNERS`, PR approvals, Git log) | Delegated to **Git/CI/CD** (PR reviews, Git history) | Basic auth/OIDC in OSS; advanced SCM/enterprise workflows in Pro | Gated behind **paid Enterprise tier** |
| **Operational Overhead** | Low initially; grows sharply with multi-service scale | Low–Moderate (stateless sidecar or sync provider; no flag DB required) | Low (single Go binary / relay proxy) | Low–Moderate (single Go binary + storage backend) | Moderate–High (Node.js server + PostgreSQL + optional Edge proxy) |

---

## Deep Dive by Option

### 1. Custom Built-From-Scratch Engine (`feat/custom-feature-flags`)

Building your own engine means storing flag definitions in your application database (e.g., JPA/PostgreSQL), parsing targeting rules in code, and exposing Spring annotations (`@RequireFeatureFlag`) or helper services.

**Strengths**
- **Zero external infrastructure:** No sidecar, relay proxy, or separate control plane to deploy or monitor.
- **Tight domain integration:** Flags can live alongside domain records, participate in local database transactions, and share existing Spring Security contexts.
- **Educational clarity:** Ideal for understanding targeting AST evaluation, deterministic bucketing, caching, and AOP interception from first principles.

**Trade-offs & Hidden Costs**
- **You own all edge cases:** Consistent hashing across rollouts, cache invalidation races across multiple pods, schema evolution, and malformed rule handling become your engineering team's responsibility.
- **Multi-language drift:** The moment a Python, Go, or TypeScript service needs the same flags, you either duplicate evaluation logic across languages or end up building an internal flag service anyway.
- **Missing governance UX:** Without substantial investment, you lack dry-run previews, stale-flag detection, change approvals, and audit trails.

**Verdict:** Great for learning internals or domain-specific runtime toggles inside a single monolith; a poor long-term investment for multi-team or polyglot enterprise platforms.

---

### 2. OpenFeature + `flagd` (Chosen for `feat/oss-openfeature-flagd`)

[OpenFeature](https://openfeature.dev/) is a vendor-neutral CNCF specification and SDK ecosystem for feature flagging. [`flagd`](https://flagd.dev/) is the CNCF reference flag evaluation daemon written in Go.

**Strengths**
- **Permissive Apache 2.0 license with zero paywall:** Everything—spec, Java SDK, `flagd` daemon, Kubernetes operator (`open-feature-operator`), and in-process/RPC providers—is Apache 2.0. There is no Enterprise tier holding back security, scale, or audit features.
- **Vendor neutrality by design:** Application code programs strictly to the OpenFeature `Client` API (`getBooleanValue`, `getStringValue`, `getObjectValue`, `EvaluationContext`). Swapping `flagd` for another backend later requires changing only provider initialization, not business code.
- **Enterprise scale without a central DB bottleneck:** `flagd` runs either as a **Kubernetes sidecar** (sub-millisecond `localhost` gRPC calls) or **in-process** within the JVM by syncing flag definitions from Git/HTTP/S3/Kubernetes CRDs. Throughput scales linearly with application pods.
- **Expressive targeting:** Supports rich [JsonLogic](https://jsonlogic.com/) targeting rules, deterministic fractional rollouts (`fractional` operator), contextual metadata, and event streaming when flags change.
- **GitOps-native enterprise governance:** Instead of paying for proprietary RBAC/audit UIs, teams manage flag JSON definitions in Git—inheriting enterprise SSO, `CODEOWNERS`, mandatory PR approvals, CI schema linting, automated rollbacks, and immutable Git audit trails.

**Trade-offs**
- **No polished SaaS-style admin UI out of the box:** Engineers edit declarative JSON (with IDE schema validation) and ship changes through Git/PRs or Kubernetes CRDs. Non-technical stakeholders will need PR templates, GitHub web editor workflows, or a lightweight custom UI over Git.
- **JsonLogic learning curve:** Powerful and standardized, though slightly more verbose to hand-author than a point-and-click form.

---

### 3. GO Feature Flag

[GO Feature Flag](https://gofeatureflag.org/) is a lightweight, 100% open-source feature flag solution designed around declarative configuration files and a Go relay proxy.

**Strengths**
- **MIT license & zero paywall:** Permissive licensing with all features (targeting, percentage rollouts, scheduled rollouts, progressive rollouts, data exporters) unlocked.
- **First-class OpenFeature support:** Provides official OpenFeature providers alongside its relay proxy so Java/Spring Boot apps can use the same OpenFeature SDK.
- **Simple GitOps + Telemetry:** Reads YAML/JSON flag files from GitHub, GitLab, S3, GCS, HTTP, or Kubernetes ConfigMaps, and ships built-in evaluation exporters (S3, Kafka, Webhook, Prometheus).

**Trade-offs**
- **Smaller governance ecosystem than CNCF `flagd`:** Fewer native Kubernetes operator primitives compared to OpenFeature Operator + `flagd`.
- **UI is minimal/optional:** Like `flagd`, governance relies primarily on Git/CI/CD workflows rather than a full enterprise control-plane UI.

---

### 4. Flipt

[Flipt](https://www.flipt.io/) is a self-hosted Go feature flag platform featuring a modern built-in web UI, namespaces, segments, and gRPC/REST APIs.

**Strengths**
- **Best-in-class self-hosted UI:** Very clean web console for engineers and product managers to inspect segments, toggle flags, and test evaluations.
- **Simple deployment:** Single Go binary with embedded or external storage (SQLite, PostgreSQL, or declarative Git/filesystem sync) and official OpenFeature provider support.

**Trade-offs**
- **Fair Core License (FCL):** Not an OSI-approved open-source license; restricts competitive commercial usage (source-available, delayed conversion to MIT after 2 years).
- **Paid Pro tier paywall:** While core self-hosted flagging is strong, **Flipt Pro** gates enterprise conveniences such as HashiCorp Vault secret integration, automated SCM pull-request creation from the UI, and commercial support/features.

---

### 5. Unleash

[Unleash](https://www.getunleash.io/) is one of the most widely adopted open-source feature management platforms, backed by Node.js, PostgreSQL, official multi-language SDKs, and an Edge proxy.

**Strengths**
- **Mature control plane & UX:** Rich web UI, built-in activation strategies, environments, metrics dashboard, and a large community.
- **High-performance SDK architecture:** SDKs fetch rulesets and evaluate locally in memory for low latency; official OpenFeature provider is available.

**Trade-offs**
- **AGPL-3.0 server license:** Copyleft requirements can trigger legal review in enterprise environments if customized or exposed across org boundaries.
- **Key enterprise requirements are paywalled:** The OSS edition lacks **SSO (SAML/OIDC)**, granular **RBAC**, formal **change-request approval workflows**, full compliance **audit logs**, and clustered **Unleash Edge** capabilities—all reserved for paid **Unleash Enterprise** licenses.

---

## Why `feat/oss-openfeature-flagd` Chose OpenFeature + `flagd`

For a Spring Boot enterprise reference architecture, **OpenFeature + `flagd`** hits the strongest engineering balance:

1. **Zero legal or licensing friction:** Apache 2.0 from top to bottom—no AGPL copyleft and no Fair Core source-available restrictions.
2. **Zero paywall surprises:** Enterprise SSO, RBAC, dual-approval workflows, and auditability are already solved by your existing Git platform (GitHub/GitLab/Bitbucket + CI checks) and Kubernetes RBAC.
3. **Resilient runtime topology:** Flags are evaluated locally via sidecar (`localhost`) or in-process sync. Even if your Git host or CI pipeline goes down, running services continue evaluating flags at sub-millisecond latency.
4. **Future-proof application code:** Because Java services depend only on the vendor-neutral OpenFeature API (`dev.openfeature:sdk`), moving later to Flipt, GO Feature Flag, Unleash, or a managed vendor requires swapping only the `FeatureProvider` bean—zero changes to controllers, services, or business logic.

---

## Architecture Decision Guidance

Use the decision guide below when choosing an approach for a real production system:

### 1. Do you even need feature flags?
- **Use Spring `@ConfigurationProperties` + Profiles (`dev`, `staging`, `prod`)** when behavior changes only at deployment/environment boundaries (e.g., DB URLs, log verbosity, static integrations). Do not over-engineer static environment config into runtime feature flags.

### 2. Choose **OpenFeature + `flagd`** if:
- You run on **Kubernetes or containerized infrastructure** and want Apache 2.0 licensing with zero vendor lock-in.
- You need **high-throughput, low-latency evaluation** (sidecar or in-process sync) with no central database bottleneck on request paths.
- Your team already practices **GitOps / PR-based governance** and prefers audit logs, `CODEOWNERS`, and schema checks in Git over maintaining another stateful admin database.

### 3. Choose **GO Feature Flag** if:
- You want a **minimalist, MIT-licensed** relay proxy driven purely by Git/S3 YAML/JSON files and built-in evaluation telemetry exporters, consumed through the OpenFeature SDK.

### 4. Choose **Flipt** if:
- Non-developers need a **polished self-hosted web UI** right away, your legal team approves the **Fair Core License**, and you are comfortable either living without Pro features or paying for **Flipt Pro** when you need SCM PR workflows/Vault integration.

### 5. Choose **Unleash** if:
- You want a **turnkey enterprise product-management UI** with built-in environments, formal change requests, SAML/OIDC SSO, and dedicated vendor support—and you have the budget for **Unleash Enterprise**.

### 6. Choose a **Custom Engine** only if:
- Flags are **domain-coupled runtime business rules** (e.g., per-tenant configuration stored inside the same ACID database transaction as domain entities) and will only ever be consumed by one codebase/stack—or you are studying how targeting ASTs and AOP gates work internally (as in `feat/custom-feature-flags`).

---

## Non-Negotiable Best Practices (Regardless of Engine)

1. **Always wrap flags behind OpenFeature (or a clean domain interface):** Never scatter third-party vendor SDK calls across controllers and services.
2. **Treat release toggles as ephemeral:** Assign an owner and target removal date to every rollout flag; remove dead branches once a feature reaches 100% in production.
3. **Always provide safe defaults:** Flag evaluation failures (daemon unreachable, malformed context, timeout) must fail gracefully to a safe, deterministic default value without throwing HTTP 500s.
4. **Separate operational kill-switches from release/experiment flags:** Keep circuit-breaker/kill-switch flags simple (boolean, zero complex targeting) so they never fail when you need them most during an incident.
