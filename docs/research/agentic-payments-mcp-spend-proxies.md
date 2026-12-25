# Open-Source MCP & Agent Spend-Limit Proxies (December 2026 Landscape)

> **Verification snapshot**: All repository URLs, licenses, activity timestamps, and capability claims below were verified in-session on **2026-12-23** via the GitHub REST API (first 26 repositories before unauthenticated rate limit), GitHub HTML/Atom feeds, raw `LICENSE` / `package.json` files, and raw `README.md` files (plus official documentation retrieved via web search). Repositories without direct verification were excluded.

## Executive Summary

As of December 2026, open-source tooling for agentic payments and Model Context Protocol (MCP) spend enforcement is **sharply split into four immature silos**:

1. **Payment-rail wrappers & HTTP 402 proxies** (`x402-foundation/x402`, `cascade-protocol/x402-proxy`, `microchipgnu/MCPay`, `tempoxyz/mpp-specs`) focus on *enabling* autonomous payment execution, with minimal native spend governance (typically a per-call cap, e.g., `@x402/mcp`'s default `$1` per-payment ceiling, and no cross-merchant aggregate budget or dispute ledger).
2. **Closed-source SaaS wallets/checkouts with thin OSS SDKs or MCP plugins** (`Crossmint/menta`, `paysponge/paysponge-sdk`, `locus-technologies/locus-pro-plugin`, `skyfire-xyz/*`, `goodmeta/agent-verifier-mcp`, `nevermined-io/payments`, plus deprecated `stripe/ai` packages replaced by hosted `https://mcp.stripe.com`) enforce limits inside vendor-operated control planes rather than self-hostable open-source proxies.
3. **Self-hosted spend-guard MCP servers & proxies** (`suseendar1414/pursestring`, `finchain-solutions/agent-spend-guard`, `Ivan825/Mandate`, `ut181749ut/saifuban`) implement the strongest cross-rail guardrails—atomic reservations, idempotency keys, human-in-the-loop (HITL) approvals, and SHA-256 hash-chained audit logs—but **every verified repo in this category is early-stage (`0–3` GitHub stars)** as of December 2026.
4. **General MCP security/policy gateways & LLM token-budget proxies** (`agentgateway/agentgateway`, `stacklok/toolhive`, `Yoosuf01/mcpguard`, `aws-samples/sample-cedar-agentic-ai-authorization`, `BerriAI/litellm`, `maximhq/bifrost`, `Portkey-AI/gateway`) have mature adoption and strong auth/RBAC/token-rate-limit primitives, yet lack payment-credential isolation, multi-rail merchant settlement verification, and chargeback/dispute evidence pipelines.

**Bottom line**: No widely adopted, production-hardened, Apache-2.0/MIT open-source proxy yet combines (a) credential-isolating multi-rail payment enforcement (x402, MPP, virtual cards, bank payouts, ACP/UCP), (b) atomic cross-merchant aggregate budgets with attenuated multi-agent delegation, and (c) externally anchored, dispute-ready receipt/evidence export.

```mermaid
flowchart TB
  subgraph AgentTier["Agent / MCP Client Tier"]
    A["LLM Agent (Claude / Cursor / Codex / LangGraph)"]
  end

  subgraph Enforcement["Enforcement Boundary Patterns (Dec 2026 OSS)"]
    direction LR
    P1["1. Client-Side / Advisory\n(@x402/mcp hooks, dingdawg,\nagent-verifier-mcp, voluntary MCP)"]
    P2["2. Credential-Isolating Proxy\n(Mandate, PurseString, spendguard,\nSaifuban API proxy, MCPGuard)"]
    P3["3. Hosted SaaS Control Plane\n(Stripe MCP, Crossmint Menta,\nSponge, Locus, Skyfire)"]
  end

  subgraph Rails["Settlement & Downstream Rails"]
    R1["HTTP 402 Stablecoins\n(x402 / MPP / Lightning)"]
    R2["Virtual Cards & Payouts\n(Lithic / Stripe Issuing / PayPal)"]
    R3["LLM Provider APIs\n(OpenAI / Anthropic / Gemini)"]
  end

  A -->|"untrusted prompts + tool args"| P1
  A -->|"scoped token / OAuth only"| P2
  A -->|"OAuth / vendor API key"| P3
  P1 -.->|"agent holds key or self-reports"| R1
  P2 -->|"server-side creds + JIT / mandate"| R2
  P2 -->|"reserve-then-settle proxy key"| R3
  P3 -->|"vendor-enforced limits"| R1
  P3 -->|"vendor-enforced limits"| R2
```

---

## 1. Categorized Landscape

*Activity labels below reflect repository push/commit timestamps verified on 2026-12-23 (`Active`: commit within 90 days; `Moderate`: 3–9 months; `Stale`: >9 months). Star counts are reported only for the 26 repos retrieved via the GitHub REST API before rate exhaustion; the remaining 11 were verified via GitHub HTML, raw `LICENSE` files, and Atom commit feeds.*

### 1.1 Open-Source MCP Payment, x402, & MPP Proxies and Servers

These repositories implement payment challenges, tool monetization, or auto-paying client proxies over MCP and HTTP `402 Payment Required` (`x402`, Machine Payments Protocol / MPP, and Bitcoin Lightning).

| Repository | License | Activity (Last Push) | Stars | Role & Verified Capabilities |
| :--- | :--- | :--- | ---: | :--- |
| [`x402-foundation/x402`](https://github.com/x402-foundation/x402) (`@x402/mcp`) | `Apache-2.0` | Active (`2026-12-23`) | 6,882 | Canonical x402 repo (transferred from Coinbase). Ships [`typescript/packages/mcp`](https://github.com/x402-foundation/x402/blob/main/typescript/packages/mcp/README.md) (`@x402/mcp`) supporting x402 v2 (`"x402Version": 2`, `_meta["x402/payment"]`, `_meta["x402/payment-response"]`), `exact`/`upto`/`batch-settlement` schemes, `createPaymentWrapper` server hooks (`onBeforeExecution`, `onAfterExecution`, `onAfterSettlement`), and `createx402MCPClient` with `autoPayment: true` default, `onPaymentRequested` HITL hook, and default `$1` per-payment ceiling unless `spendControls` is configured. |
| [`coinbase/x402`](https://github.com/coinbase/x402) | `Apache-2.0` | Active (`2026-12-03`) | 190 | Explicit development fork created `2026-04-02`. README line 1 states issues and PRs moved to `x402-foundation/x402`. Do not treat as the canonical upstream spec. |
| [`cascade-protocol/x402-proxy`](https://github.com/cascade-protocol/x402-proxy) | `Apache-2.0` | Active (`2026-11-25`) | 10 | CLI + MCP stdio proxy (`npx x402-proxy mcp <url>`) that auto-pays HTTP 402 endpoints across **x402** and **MPP** (charge + streaming sessions) on Base, Monad, Solana, and Tempo. Derives EVM + Solana keys from a local BIP-39 mnemonic stored in `~/.config/x402-proxy/wallet.json` (includes `wallet export-key`). Exposes `appendHistory`/`readHistory`/`calcSpend` in library API; no per-tx cap, HITL approval, or tamper-evident audit log documented in README. |
| [`microchipgnu/MCPay`](https://github.com/microchipgnu/MCPay) | `Apache-2.0`* | Stale (`2026-01-21`) | 90 | Edge/stdio proxy + Hono SDK (`createMcpPaidHandler`, `withX402Client`) for monetizing MCP servers with x402 v1 (`x402/types`) on EVM (Base, Avalanche, IoTeX, Sei) and Solana. Client SDK exposes per-call `maxPaymentValue` (base units). CLI accepts raw private keys (`--evm 0x...`, `--svm ...`) or hosted `mcpay_...` API key. Registry/analytics hosted at `mcpay.tech`. |
| [`civicteam/x402-mcp`](https://github.com/civicteam/x402-mcp) | None on GitHub† | Stale (`2026-02-04`) | 4 | TypeScript wrapper plus `client-proxy` and `server-proxy` (injects upstream API key after accepting x402 payment). Uses **x402 v1** headers (`X-PAYMENT`, `X-PAYMENT-RESPONSE`); explicitly **disables SSE streaming** (`enableJsonResponse: true`) because HTTP headers cannot be appended retroactively after tool execution and settlement. Takes raw `PRIVATE_KEY` env var. |
| [`getAlby/paidmcp`](https://github.com/getAlby/paidmcp) | `Apache-2.0` | Stale (`2025-08-11`) | 18 | Server-side wrapper (`PaidMcpServer`, `registerPaidTool`) charging Bitcoin Lightning sats per MCP tool call via Nostr Wallet Connect (`nostr+walletconnect://...`). Returns `payment_request` (BOLT11) and `payment_hash`; client retries with `payment_hash`. No built-in buyer-side spend guardrail or dispute mechanism. |
| [`coinbase/agentkit`](https://github.com/coinbase/agentkit) | `Apache-2.0`* | Active (`2026-12-07`) | 1,377 | Coinbase Developer Platform toolkit (TS + Python) giving agents wallets (CDP, Privy, Viem) and action providers (incl. MCP smart-wallet server example). README explicitly warns under `Managing Risk` that LLMs cannot reliably distinguish instructions from data, so default `walletActionProvider` + prompt injection can cause unauthorized on-chain transfers; delegates guardrails to external framework middleware. |
| [`stripe/ai`](https://github.com/stripe/ai) | `MIT` | Active (`2026-12-22`) | 2,156 | **Deprecated legacy packages**: `@stripe/agent-toolkit`, `stripe-agent-toolkit`, `@stripe/mcp`, `@stripe/ai-sdk`, and `@stripe/token-meter` are officially deprecated with no further security fixes (final source archived at branch `ai-packages-final`). Replaced by **closed-source hosted** remote MCP server `https://mcp.stripe.com` (OAuth, 14-day refresh-token ceiling) plus agent plugins/skills. Card spend guardrails live in Stripe Issuing's API (`spending_controls`), not in an OSS proxy. |
| [`tempoxyz/mpp-specs`](https://github.com/tempoxyz/mpp-specs) | `CC0-1.0` (specs) / `Apache-2.0` or `MIT` (tooling)* | Active (`2026-12-14`) | 98 | Open specification for the **Machine Payments Protocol (MPP)** co-authored by Tempo Labs and Stripe (IETF Draft [`draft-ryan-httpauth-payment`](https://datatracker.ietf.org/doc/draft-ryan-httpauth-payment/)). Defines `402 Payment Required` + `WWW-Authenticate: Payment` challenge / `Authorization: Payment` credential across `charge`, `session`, and `subscription` intents and methods (Tempo, Stripe, Lightning, Solana). Spec only—not a spend-limit proxy. |
| [`stripe-samples/machine-payments`](https://github.com/stripe-samples/machine-payments) | `MIT` | Active (`2026-12-17`) | 59 | Reference samples for MPP (Shared Payment Tokens + crypto), a monetized TypeScript MCP server charging agents via MPP SPTs, and x402 samples (TS/Python). Demo code, not a deployable spend proxy. |
| [`xpaysh/paid-mcp-starter`](https://github.com/xpaysh/paid-mcp-starter) | `MIT` | Stale (`2026-02-21`) | 0 | Starter templates comparing `xpay.sh` (hosted no-code), DIY x402, and Stripe metered billing for MCP server *sellers*. No buyer-side spend policy proxy. |

*\*GitHub REST API reported `NOASSERTION` for `microchipgnu/MCPay`, `coinbase/agentkit`, and `tempoxyz/mpp-specs`; exact licenses were confirmed by fetching raw `LICENSE` / `LICENSE-APACHE` / `LICENSE-MIT` and README text directly in-session.*
*†`civicteam/x402-mcp` README declares MIT, but GitHub API returned `license: null` and `package.json` contains no `license` field (no `LICENSE` file found).*

---

### 1.2 Open-Source Agent Spend-Control, Virtual-Card, & Wallet Policy Proxies

It is critical to separate **(A) genuinely self-hostable open-source spend-control proxies/evaluators** from **(B) closed-source SaaS payment/checkout platforms that publish OSS SDKs, MCP connectors, or demos**.

#### A. Genuinely Open-Source Self-Hostable Spend Proxies & Evaluators

| Repository | License | Activity (Last Push) | Stars | Architecture & Verified Spend Controls |
| :--- | :--- | :--- | ---: | :--- |
| [`suseendar1414/pursestring`](https://github.com/suseendar1414/pursestring) | `Apache-2.0` | Active (`2026-12-04`) | 0 | **Self-hosted MCP proxy/server** (v0.4.0 alpha, TS, stdio/HTTP/OAuth, Docker). Enforces `policies.yaml` before issuing cards or calling payouts: per-agent daily budgets, velocity limits, vendor allow/blocklists, MCC card controls, mandatory HITL for recurring (`is_recurring`) or vague/untrusted-content-tainted spend via Slack/Discord buttons or one-time CLI approval codes, kill switch, and loop detection. Deterministic idempotency key `SHA256(agent_id, task_id, vendor, amount)` (30-min replay returns same card). Hash-chained JSONL decision log (`pursestring verify-log`) recording goal, alternatives, and rule verdicts. **Rail maturity caveat**: README explicitly marks Lithic virtual cards as tested end-to-end in sandbox (incl. <3 ms JIT ASA), whereas Privacy.com/Airwallex cards, Stripe Connect/RazorpayX/Modern Treasury/Airwallex payouts, and x402 are new/untested against live accounts or stubbed/testnet only. Also proxies `@paypal/mcp` with guardrails. Open-core roadmap plans hosted PurseString Cloud. |
| [`finchain-solutions/agent-spend-guard`](https://github.com/finchain-solutions/agent-spend-guard) | `MIT` | Active (`2026-12-23`) | 0 | **Self-hosted MCP server + HTTP API** (Python stdlib, SQLite). Separates policy engine (`spendguard`) from credential-holding `executor` (`POST /v1/redeem`). Atomic `BEGIN IMMEDIATE` reservation across **org/team/agent** daily & monthly budgets (holds count against caps), per-tx limit, `approval_above`, category/domain allow/blocklists, `new_merchant_approval`, **split detection** (`split_window_seconds`), velocity limit counting **denied** attempts, `allowed_hours_utc`, and agent kill switch revoking open mandates. Issues single-use, TTL-bound, **HMAC-signed mandate** (`SPENDGUARD_MANDATE_SECRET`). Hash-chained audit log (`/v1/audit/verify`). **Caveat**: Single currency per deployment; ships no built-in live PSP/card/x402 rail adapters (caller builds executor); SQLite single-node unless ported to Postgres; README notes tail truncation requires external anchoring of `head` hash. |
| [`Ivan825/Mandate`](https://github.com/Ivan825/Mandate) | `AGPL-3.0` | Active (`2026-11-08`) | 3 | **Full-stack self-hostable spend-authority server** (v0.7.1, Node 22 + Postgres 16). Most feature-complete OSS spend/dispute system verified: MCP + OAuth 2.1, LLM API proxy (OpenAI/Anthropic/Gemini), generic HTTP API target proxy, REST tokens (`mnd_...`), offline-verifiable signed **vouchers**, and opt-in Stripe Issuing virtual cards (complete in code; requires operator Stripe Issuing approval). Per-tx, daily, lifetime caps; merchant allowlist; blocked categories; active hours; **3-level attenuated sub-mandates**; veto windows, plans, **co-signing (up to 5)**, approval routing, and **WebAuthn passkey-signed approvals**. Panic button freezes all rails. **Disputes & audit**: built-in contest/refund/uphold/withdraw workflow, Ed25519-signed receipts, append-only SHA-256 ledger per workspace, and **daily public anchoring** (`/anchors`). README honestly discloses limitations (operator holds encryption key, manual LLM price table, fail-open rate limiter if Postgres down, governs only traffic routed through it). |
| [`ut181749ut/saifuban`](https://github.com/ut181749ut/saifuban) | `MIT` | Active (`2026-12-15`) | 1 | **Self-hostable spending guard** (Supabase + Cloudflare Workers; JPY/USD). Two paths: (1) **Hard-enforced LLM API proxy** (`sbk_...` proxy keys) with worst-case **reserve-then-settle** before upstream calls (covers `max_tokens`, parallel calls, tool fees, cuts off non-meterable endpoints like images/batches/realtime, emits `429 billing_error` + `x-should-retry: false`). (2) **MCP phone approval** (push notifications for amounts above threshold or any recurring charge, daily/weekly/monthly caps, kill switch). **Caveat**: Calling MCP `request_payment` is *voluntary*—hard enforcement applies only via HTTP API single-use `sbt_...` payment tokens redeemed by a separate executor. |
| [`dingdawg/dingdawg-agent-spend-policy-mcp`](https://github.com/dingdawg/dingdawg-agent-spend-policy-mcp) | `MIT` | Active (`2026-10-28`) | 0 | **Pure local deterministic evaluator** (stdio MCP, single tool `evaluate_spend_policy`, integer micro-unit strings). Returns `ELIGIBLE`, `DENY`, or `STEP_UP` with stable reason codes. **Explicitly NOT a proxy or authorization**: zero network, zero credentials, zero custody, zero ledger; caller supplies `evaluationTime` and `alreadySpentMicros`. Useful strictly as a dry-run library/sidecar. |
| [`nyx-builds/agent-budget`](https://github.com/nyx-builds/agent-budget) | `MIT` | Moderate (`2026-08-15`) | 0 | Python MCP server + CLI + REST API for **LLM cost guardrails**: multi-scope caps (global/agent/model/budget/task), kill switch, progressive throttling, reserve-and-settle protocol, Jaccard-similarity loop detection, anomaly alerts, FX conversion, and statistical forecasting. **Caveat**: Designed for LLM cost/budget tracking rather than external merchant payment rails or credential-isolated card/crypto execution. |

#### B. Closed-Source / Hosted SaaS Platforms with OSS SDKs, MCP Plugins, or Protocol Specs

| Repository | License | Activity (Last Push) | Stars | OSS Scope vs Closed SaaS Boundary |
| :--- | :--- | :--- | ---: | :--- |
| [`goodmeta/agent-verifier-mcp`](https://github.com/goodmeta/agent-verifier-mcp) | `Apache-2.0` | Active (`2026-12-12`) | 0 | OSS MCP adapter implementing Goodmeta's Budget Authority Protocol (`create_budget`, `check_budget`, `settle`, `release`, `refund`, `query_reservation`) backed by **hosted service `https://verifier.goodmeta.co/mcp`** requiring an operator-issued `gm_...` API key. **Advisory/self-reported**: agent calls `check_budget`, executes payment independently over x402/card/MPP, then reports `settle`; does not proxy funds or isolate payment credentials. |
| [`nevermined-io/payments`](https://github.com/nevermined-io/payments) | `Apache-2.0` | Active (`2026-12-21`) | 16 | OSS TypeScript SDK for the Nevermined Payments Protocol (seller-side credit/time plans, `getX402AccessToken` incl. single-use v3 tokens preventing double-settlement with `BCK.X402.0059`, MCP `Bearer` auth paywall, crypto or Stripe credit top-ups). Coordinates authorization/credit burning through Nevermined's protocol backend. |
| [`Crossmint/menta`](https://github.com/Crossmint/menta) | `Apache-2.0` | Active (`2026-11-11`) | 17 | OSS Next.js web app + MCP server + plugin (`menta.crossmint.com`) wrapping **closed-source Crossmint Agent Checkouts & Agent Cards** (requires Crossmint production account + Stytch OAuth + Neon Postgres). Explicitly lists *"Our own order ledger, spending rules, checkout state machine"* as **non-goals**. Strong HITL invariant: model cannot create/approve/pick spending limits (`orderIntentId`); user approves inside Crossmint UI components. |
| [`Crossmint/mcp-crossmint-checkout`](https://github.com/Crossmint/mcp-crossmint-checkout) | `ISC` (`package.json`)‡ | Stale (`2026-02-09`) | 1 | Older OSS MCP server wrapper over Crossmint's Amazon US / Shopify checkout API using Crossmint credits or USDC treasury wallets. Email receipt generated; spending controls depend on Crossmint platform configuration. |
| [`skyfire-xyz/kyapay`](https://github.com/skyfire-xyz/kyapay) | `MIT` (code) / Community Spec v1.0 (specs) | Active (`2026-12-16`) | 13 | Open protocol draft (JWT data model & example API) for identity-linked agent payments (`KYAPay`). Not a deployable proxy; v1.0 spec marked pending. |
| [`skyfire-xyz/skyfire-solutions-demo`](https://github.com/skyfire-xyz/skyfire-solutions-demo) | `MIT` | Active (`2026-12-23`) | 6 | Reference e-commerce demo connecting buyer agents to Skyfire's **hosted Identity & Payment MCP server** (`https://mcp.skyfire.xyz/mcp`) using `create-kya-token` and `create-payment-token` plus Ory OAuth. |
| [`paysponge/paysponge-sdk`](https://github.com/paysponge/paysponge-sdk) | None on GitHub† | Active (`2026-10-27`) | 2 | Thin TS SDK/CLI (`@paysponge/sdk`, `npx spongewallet`) over **hosted Sponge platform** (multi-chain wallets on Ethereum/Base/Tempo/Solana, virtual/vaulted cards, bank transfers, x402/MPP, spending limits & allowlists configured on Sponge). Ships `SpongeWallet.mcp()` for Claude Agent SDK. CLI emits anonymous PostHog telemetry. |
| [`locus-technologies/locus-pro-plugin`](https://github.com/locus-technologies/locus-pro-plugin) | `MIT` | Active (`2026-11-30`) | 0 | Thin plugin/skills connecting coding agents via OAuth to **hosted Locus MCP server** (`https://api.paywithlocus.com/api/credits/mcp`) for prepaid workspace credits across metered APIs. Monthly budget cap configured during Locus OAuth/dashboard flow (per vendor docs; not self-hosted). |
| [`hrishi0102/payman_mcp`](https://github.com/hrishi0102/payman_mcp) | `ISC` (`package.json`)‡ | Stale (`2025-05-05`) | 3 | **Unofficial community MCP wrapper** (not under `PaymanAI` org) exposing Payman AI SaaS APIs (`TEST_RAILS`, `US_ACH`, `CRYPTO_ADDRESS`). Passes raw Payman API key via `set-api-key` MCP tool at runtime with no local spend limits or approval gate. *No official open-source Payman spend proxy repository was identified in this session.* |

*†`paysponge/paysponge-sdk` README declares MIT, but GitHub API returned `license: null` and `package.json` contains no `license` field.*
*‡`Crossmint/mcp-crossmint-checkout` and `hrishi0102/payman_mcp` returned `license: null` on GitHub API (no `LICENSE` file), while `package.json` declares `ISC`.*

---

### 1.3 Open-Source MCP Security, Policy, & HITL Approval Gateways

These mature-to-emerging gateways sit between agents and MCP tool servers to enforce **identity, authorization, rate limits, PII/injection filtering, or HITL gates**. None natively execute card/crypto settlements, though several provide strong building blocks for a spend-enforcement PEP (Policy Enforcement Point).

| Repository | License | Activity (Latest Commit) | Policy / HITL Engine | Spend-Enforcement Applicability |
| :--- | :--- | :--- | :--- | :--- |
| [`agentgateway/agentgateway`](https://github.com/agentgateway/agentgateway) | `Apache-2.0` | Active (`2026-12-22`) | Rust AI-native proxy unifying LLM, MCP, & A2A gateways. JWT/OAuth, **CEL policy engine** exposing `mcp.methodName`, `mcp.tool.name`, `mcp.tool.arguments`, `mcp.sessionId`; local/remote rate limits returning MCP-aware JSON-RPC errors; OpenTelemetry. | Strong PEP foundation for tool allowlists and per-user/tool rate/budget throttling; lacks payment-rail settlement, HITL pause/approve, and tamper-evident dispute ledgers. |
| [`theagentrouter/agent-router`](https://github.com/theagentrouter/agent-router) *(formerly `envoyproxy/ai-gateway`)* | `Apache-2.0` | Active (`2026-12-22`) | Agentic AI Foundation project powered by Envoy Gateway (`envoyproxy/ai-gateway` now redirects here). Manages LLM & MCP routes via Kubernetes CRDs (`AIGatewayRoute`, `BackendSecurityPolicy`), auth, and global rate limiting. | Enterprise L7 traffic/auth/rate-limit plane; no native per-transaction monetary ledger, payment mandates, or HITL approval workflows. |
| [`stacklok/toolhive`](https://github.com/stacklok/toolhive) | `Apache-2.0` | Active (`2026-12-23`) | Runs MCP servers in isolated Docker/Podman/K8s containers with minimal permissions, centralized gateway/registry, OIDC/OAuth SSO, token exchange, and OTel/Prometheus audit logs. | Strong runtime isolation and credential hygiene for MCP servers; README does not document monetary spend caps, HITL transaction approval, or payment-rail adapters. |
| [`docker/mcp-gateway`](https://github.com/docker/mcp-gateway) | `MIT` | Active (`2026-11-19`) | Official Docker CLI plugin running cataloged MCP servers in isolated containers with Desktop secrets management, OAuth flows, per-profile **tool allowlists**, and call logging/tracing. | Good local container boundary + tool allowlisting; lacks monetary policies, budget state, HITL approval, and cryptographic audit chaining. |
| [`lasso-security/mcp-gateway`](https://github.com/lasso-security/mcp-gateway) | `MIT` | Stale (`2026-01-22`) | Python plugin-based proxy with `basic` secret masking, `presidio` PII masking, `lasso` API prompt-injection guardrail, and `xetrack` logging (loguru/DuckDB/SQLite). | Defends input/output payloads against leakage and injection; no spend limits, idempotency, HITL, or payment execution. |
| [`Yoosuf01/mcpguard`](https://github.com/Yoosuf01/mcpguard) | `Apache-2.0` | Active (`2026-12-01`) | Single-binary Go runtime security gateway with embedded **OPA/Rego** policy engine (~12.3 µs policy eval benchmarked), per-session step limits, sliding-window rate limits, RFC 8693 identity, SSRF DNS-pinning, hash-pinned tool registry (anti-rug-pull), **HITL `require_approval: true`** workflow, and append-only JSON audit log + `X-Request-ID`. | One of the closest security-gateway matches for wrapping high-risk payment tools (e.g., `payments/charge` shown in README), yet has no monetary ledger, rolling dollar budgets, idempotency-key locking, or dispute receipts. |
| [`jcorrego/mcp-policy-gateway`](https://github.com/jcorrego/mcp-policy-gateway) | `MIT` | Active (`2026-11-24`) | Reference **policy-first MCP server** (Python, synthetic domain data). Operator-pinned RS256 JWT identity, server-side tenant boundary, deterministic versioned policy (`policy-v2.json`), mandatory reason + idempotency key for mutations, **operator-CLI-only HITL approval** (no MCP approve tool; prevents self-approval), 30s durable execution leases preventing duplicate upstream calls, and SQLite append-only audit table. | Gold-standard reference pattern for durable HITL + idempotency + separation-of-duties; **explicitly non-production** (synthetic table, no hash chain against DB-file tampering, no payment rails). |
| [`aws-samples/sample-cedar-agentic-ai-authorization`](https://github.com/aws-samples/sample-cedar-agentic-ai-authorization) | `MIT-0` | Active (`2026-12-23`) | AWS reference architecture using **Cedar** (Amazon Verified Permissions) across 3 layers: L1 agent-to-tool, L2 **agent-to-agent delegation** (max 5 hops, capability subsets), and L3 **originating-user authorization** (HMAC-SHA256 signed context envelope + RFC 8693 OBO token exchange). Emits OCSF 99001 audit events to CloudWatch (+ SQS DLQ). | Strongest verified open reference for multi-agent delegation attenuation and originating-user context integrity; README notes production must validate agent attributes/chain depth authoritatively; no monetary budget reservation or payment rails. |

---

### 1.4 Contrast with LLM Token / API-Budget Proxies

| Repository | License | Activity (Latest Commit) | Primary Budget Model | OSS / Enterprise Split |
| :--- | :--- | :--- | :--- | :--- |
| [`BerriAI/litellm`](https://github.com/BerriAI/litellm) | `MIT` (core) / Enterprise (`litellm/enterprise/`) | Active (`2026-12-23`) | `max_budget` USD caps, RPM/TPM rate limits per proxy/team/user/virtual key using internal model pricing JSON. Also exposes an MCP gateway bridge. | Core proxy MIT; enterprise tiers/features under `litellm/enterprise/LICENSE`. |
| [`maximhq/bifrost`](https://github.com/maximhq/bifrost) | `Apache-2.0` (core) | Active (`2026-12-23`) | Hierarchical virtual-key, team, and customer budgets, per-provider/per-model limits with periodic UTC resets; MCP integration. | Core Apache-2.0; OIDC provisioning, clustering, and custom enterprise governance separate. |
| [`Portkey-AI/gateway`](https://github.com/Portkey-AI/gateway) | `MIT` (core) | Moderate (`2026-05-25`) | Cost-based and token-based key/workspace limits with alerts/resets, 40+ input/output guardrails, open-source pricing DB, MCP Gateway docs. | Core MIT (Gateway 2.0 pre-release merging enterprise features); certain fine-grained caps remain hosted/enterprise. |

**Why LLM token-budget enforcement does NOT solve payment spend guardrails or dispute logging**:

1. **Known price-table estimation vs. dynamic commerce quotes**: LLM gateways price calls from a static token price table (`model_prices_and_context_window.json` / Portkey Models DB). Third-party merchant purchases carry variable quotes, taxes, shipping, tips, FX conversion, and recurring renewals unknown until checkout—static lookup cannot authorize them.
2. **Post-call metering vs. atomic pre-commit reservation**: Standard token-budget proxies often count usage *after* a streaming completion ends, permitting parallel bursts or retries to overshoot caps (contrast `saifuban` and `agent-spend-guard`, which reserve worst-case cost atomically *before* dispatch).
3. **Single-vendor API key vs. multi-rail payment authority**: Replacing an `OPENAI_API_KEY` with a virtual key isolates LLM billing, but gives zero control over an agent's virtual card, USDC wallet, PayPal account, or bank transfer credentials—nor does it bind authorization to a single merchant, SKU, currency, or expiry.
4. **No intent/recurrence/HITL semantics**: Token proxies enforce throughput/USD ceilings (`429`), not human approval routing, co-signing, WebAuthn device proof, untrusted-content taint escalation, or auto-renewal subscription blocking.
5. **No settlement receipt, reconciliation, or dispute evidence**: LLM gateway logs track token counts and estimated USD spend for observability/chargeback-internal cost allocation; they do not link user intent -> policy verdict -> mandate/token -> payment network authorization/on-chain tx hash -> refund/dispute resolution in a tamper-evident, externally verifiable packet.

---

## 2. Side-by-Side Comparison Matrix

**Legend**: `✅` Native / documented in README & primary source · `⚠️` Partial / limited / advisory / beta / stubbed / external-service-dependent · `❌` Not implemented or not documented in README · `N/A` Out of scope (spec/sample/evaluator only)

| Repository | Per-Tx Cap | Rolling / Aggregate Budget | Merchant / Tool / SKU Allowlist | HITL Approval | Idempotency / Replay Defense | Tamper-Evident Audit Log | Dispute / Receipt Linkage | Supported Rails | License & OSS Completeness |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| `x402-foundation/x402` (`@x402/mcp`) | ⚠️ (`$1` default) | ❌ | ⚠️ (hook) | ⚠️ (callback hook) | ⚠️ (scheme nonces) | ❌ | ⚠️ (`settlement.transaction` hook) | MCP, x402 v2 | `Apache-2.0` · Full OSS SDK |
| `cascade-protocol/x402-proxy` | ❌ | ❌ | ❌ | ❌ | ⚠️ (protocol-level) | ❌ | ⚠️ (local `history`) | MCP, x402, MPP (Base/Monad/Solana/Tempo) | `Apache-2.0` · Full OSS proxy |
| `microchipgnu/MCPay` | ⚠️ (`maxPaymentValue`) | ❌ | ❌ | ❌ | ⚠️ (x402 v1) | ❌ | ⚠️ (dashboard analytics) | MCP, x402 v1 (EVM/Solana) | `Apache-2.0` · OSS SDK/CLI + hosted registry |
| `civicteam/x402-mcp` | ❌ | ❌ | ❌ | ❌ | ⚠️ (x402 v1) | ❌ | ❌ | MCP (no SSE), x402 v1 (EVM) | Unclear (README MIT; no LICENSE) · Full OSS |
| `getAlby/paidmcp` | ❌ | ❌ | ❌ | ❌ | ⚠️ (`payment_hash`) | ❌ | ❌ | MCP, Lightning (NWC) | `Apache-2.0` · Full OSS seller wrapper |
| `coinbase/agentkit` | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | Crypto wallets, x402, MCP example | `Apache-2.0` · Full OSS toolkit |
| `stripe/ai` *(deprecated)* | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | Deprecated -> hosted `mcp.stripe.com` | `MIT` · Deprecated; replacement closed SaaS |
| `tempoxyz/mpp-specs` | N/A | N/A | N/A | N/A | ✅ (spec principle) | N/A | ⚠️ (receipt in spec) | Spec: HTTP 402 (Tempo/Stripe/LN/Solana) | `CC0-1.0` / `Apache-2.0` or `MIT` · Spec only |
| `suseendar1414/pursestring` | ✅ | ✅ (daily + velocity) | ✅ (vendor + MCC; no SKU) | ✅ (Slack/Discord + OTP code) | ✅ (`SHA256` 30-min lock) | ✅ (SHA-256 JSONL + `verify-log`) | ⚠️ (goal/reasoning log; no network dispute export) | MCP, Lithic*, PayPal/Venmo, x402* (*untested/new*) | `Apache-2.0` · Full OSS (alpha; planned cloud) |
| `finchain-solutions/agent-spend-guard` | ✅ | ✅ (org/team/agent daily/mo + split) | ✅ (domain + category; no SKU) | ✅ (admin API queue) | ✅ (idempotency + single-use HMAC) | ✅ (SQLite hash chain; external head needed) | ⚠️ (audit verify; no PSP dispute export) | MCP, HTTP API (BYO executor) | `MIT` · Full OSS core, no rail adapters |
| `Ivan825/Mandate` | ✅ | ✅ (daily/lifetime + sub-mandates) | ✅ (merchant + category; no SKU) | ✅ (veto, co-sign, WebAuthn) | ✅ (concurrent-safe + holds) | ✅ (SHA-256 + Ed25519 + `/anchors`) | ✅ (contest/refund workflow + signed public receipts) | MCP/OAuth 2.1, LLM, HTTP API, vouchers, Stripe Issuing (opt-in) | `AGPL-3.0` · Full OSS self-hostable |
| `ut181749ut/saifuban` | ✅ | ✅ (daily/wk/mo reserve-settle) | ✅ (merchant list; no SKU) | ✅ (push approve; recurring) | ✅ (`idempotency_key` + `sbt_` token) | ❌ (usage/history log only) | ❌ | LLM proxy (hard), MCP (voluntary) / HTTP (`sbt_`) | `MIT` · Full OSS self-hostable |
| `dingdawg/agent-spend-policy-mcp` | ✅ (dry run) | ⚠️ (caller-supplied) | ⚠️ (policy arg) | ⚠️ (`STEP_UP` signal) | ❌ | ❌ | ❌ | Local stdio MCP (no rails) | `MIT` · OSS pure evaluator only |
| `nyx-builds/agent-budget` | ✅ | ✅ (hr/day/mo + forecast) | ⚠️ (model/scope) | ❌ | ⚠️ (reserve/settle) | ❌ | ❌ | MCP, REST (LLM cost focus) | `MIT` · Full OSS |
| `goodmeta/agent-verifier-mcp` | ⚠️ (advisory) | ✅ (hosted budget) | ❌ | ❌ | ⚠️ (hold/settle) | ❌ | ❌ | MCP -> hosted API (rail-agnostic self-report) | `Apache-2.0` · OSS client; closed backend |
| `nevermined-io/payments` | ⚠️ (per-plan) | ✅ (credit/time plan) | ⚠️ (agent/resource) | ❌ | ✅ (v3 single-use x402 token) | ❌ | ⚠️ (protocol credit log) | MCP, A2A, x402, Stripe/crypto | `Apache-2.0` · OSS SDK + protocol backend |
| `Crossmint/menta` | ⚠️ (UI-bound) | ⚠️ (order intents) | ⚠️ (optional store) | ✅ (Crossmint UI only) | ⚠️ (Crossmint-side) | ❌ | ⚠️ (purchase history in Crossmint) | MCP, Crossmint Agent Checkouts/Cards | `Apache-2.0` · OSS UI/MCP; closed backend |
| `skyfire-xyz/kyapay` | N/A | N/A | N/A | N/A | ⚠️ (JWT spec draft) | N/A | N/A | Spec: JWT identity + pay | `MIT` / CSL v1.0 · Draft spec |
| `paysponge/paysponge-sdk` | ⚠️ (hosted) | ⚠️ (hosted) | ⚠️ (hosted) | ❌ | ❌ | ❌ | ❌ | MCP, cards, bank, x402, MPP (hosted) | Unclear (README MIT; no LICENSE) · Closed SaaS + OSS SDK |
| `locus-technologies/locus-pro-plugin` | ❌ | ⚠️ (hosted mo. cap) | ❌ | ❌ | ⚠️ (idempotent billing) | ❌ | ❌ | Hosted Locus MCP API credits | `MIT` · Closed SaaS + OSS plugin |
| `hrishi0102/payman_mcp` | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | Payman SaaS (ACH/crypto/test) | `ISC` (`package.json`) · Unofficial wrapper |
| `agentgateway/agentgateway` | ❌ | ⚠️ (token/rate limit) | ✅ (CEL `mcp.tool.*`) | ❌ | ❌ | ❌ (OTel logs) | ❌ | MCP, A2A, LLM | `Apache-2.0` · Full OSS proxy |
| `theagentrouter/agent-router` | ❌ | ⚠️ (global rate limit) | ⚠️ (route/auth policy) | ❌ | ❌ | ❌ (OTel/Envoy logs) | ❌ | MCP, LLM | `Apache-2.0` · Full OSS proxy |
| `stacklok/toolhive` | ❌ | ❌ | ✅ (gateway/registry) | ❌ | ❌ | ❌ (OTel logs) | ❌ | MCP | `Apache-2.0` · Full OSS platform |
| `docker/mcp-gateway` | ❌ | ❌ | ✅ (profile tool allowlist) | ❌ | ❌ | ❌ (call logs) | ❌ | MCP | `MIT` · Full OSS plugin |
| `lasso-security/mcp-gateway` | ❌ | ❌ | ⚠️ (regex/PII/Lasso) | ❌ | ❌ | ❌ (xetrack SQLite/DuckDB) | ❌ | MCP | `MIT` · Full OSS proxy |
| `Yoosuf01/mcpguard` | ❌ | ⚠️ (step + rate limit) | ✅ (OPA/Rego + hash-pin) | ✅ (`require_approval`) | ❌ | ⚠️ (append-only JSON stdout) | ❌ | MCP | `Apache-2.0` · Full OSS binary |
| `jcorrego/mcp-policy-gateway` | ❌ | ❌ | ✅ (versioned policy) | ✅ (CLI-only; no self-approve) | ✅ (key + 30s lease) | ⚠️ (SQLite append trigger) | ❌ | MCP (synthetic demo) | `MIT` · Reference impl only |
| `aws-samples/sample-cedar-agentic-ai-authorization` | ❌ | ❌ | ✅ (Cedar L1–L3) | ❌ | ❌ | ⚠️ (OCSF 99001 CloudWatch) | ❌ | MCP + AWS/Cognito/AVP | `MIT-0` · Reference arch |
| `BerriAI/litellm` | ❌ | ✅ (LLM USD/TPM/RPM) | ⚠️ (model/key) | ❌ | ❌ | ❌ (DB/observability) | ❌ | LLM APIs, MCP bridge | `MIT` + Enterprise dir |
| `maximhq/bifrost` | ❌ | ✅ (LLM hierarchical) | ⚠️ (model/provider) | ❌ | ❌ | ❌ (logs/metrics) | ❌ | LLM APIs, MCP | `Apache-2.0` core + Enterprise |
| `Portkey-AI/gateway` | ❌ | ✅ (LLM USD/token) | ⚠️ (guardrails/model) | ❌ | ❌ | ❌ (logs/analytics) | ❌ | LLM APIs, MCP gateway | `MIT` core + Enterprise |

*Note: Forks, starter templates, and demos already detailed in §1.1–§1.2 (`coinbase/x402` dev fork, `xpaysh/paid-mcp-starter`, `stripe-samples/machine-payments`, `Crossmint/mcp-crossmint-checkout`, `skyfire-xyz/skyfire-solutions-demo`) are omitted from the capability matrix to avoid double-counting.*

---

## 3. Spend Guardrails & Dispute Logging Gap Analysis (OSS Ecosystem)

### 3.1 Maturity & Adoption Cliff
The single clearest finding across December 2026 GitHub data is an **inversion between adoption and guardrail depth**:
- Repos with thousands of stars (`x402-foundation/x402`, `coinbase/agentkit`, `stripe/ai`, plus mature AI gateways) either **move money with minimal spend enforcement** or **meter LLM tokens only**.
- The four genuinely self-hostable spend-control proxies (`Mandate`, `PurseString`, `agent-spend-guard`, `Saifuban`) total **4 stars combined** as of 2026-12-23, and several rail adapters in `PurseString` remain untested against live accounts or stubbed. Production teams face a stark choice: **trust closed-source SaaS** (Stripe/Crossmint/Sponge/Locus/Goodmeta) or **adopt nascent, low-adoption solo/small-team OSS repos**.

### 3.2 Enforcement Bypass Surfaces (Client-Side-Only vs. Proxy-Enforced)
1. **Voluntary tool-call guards fail under prompt injection**: Any architecture where the agent *voluntarily* calls `check_budget` / `request_payment` (`goodmeta/agent-verifier-mcp`, `saifuban` MCP mode, `dingdawg/agent-spend-policy-mcp`) while still holding a card, API key, or wallet private key is bypassable—a prompt-injected model can simply skip the check.
2. **Raw key custody inside CLI/stdio proxies**: `civicteam/x402-mcp` (`PRIVATE_KEY` env var), `microchipgnu/MCPay` (`--evm 0x...`), and `cascade-protocol/x402-proxy` (`~/.config/x402-proxy/wallet.json` + `wallet export-key`) place raw signing keys on the agent host. Even when hidden from LLM context, a shell-capable coding agent can often read those files or invoke `export-key`.
3. **Permissive defaults in payment SDKs**: `@x402/mcp` sets `autoPayment: true` and `onPaymentRequested: () => true` by default (bounded only by a `$1` default per-call limit unless `spendControls` is configured), meaning a tool loop can repeatedly drain `$0.99` calls without human intervention or aggregate daily limits.
4. **Split-purchase & retry-storm bypasses**: Only `agent-spend-guard` (`split_window_seconds` + velocity counting denials) and `pursestring` (`SHA256` idempotency + loop-detection kill switch) explicitly defend against splitting a large purchase into sub-threshold requests or retrying across hung checkouts. General gateways (`agentgateway`, `mcpguard`) do not key rate limits by `(agent_id, merchant, rolling_usd)`.
5. **Streaming & transport friction**: As `civicteam/x402-mcp` documents, HTTP-header-based x402 v1 forces `enableJsonResponse: true` (breaking SSE streaming); `@x402/mcp` v2 mitigates this by moving payloads into MCP `_meta`, creating fragmentation between v1 and v2 MCP servers.

### 3.3 Missing Cross-Rail Ledgers & Atomic Budget Semantics
- **Siloed balances**: No OSS repo aggregates spend across **cards + bank ACH + x402 + MPP + ACP/UCP + LLM tokens** using a single atomic ledger with live settlement feeds. `goodmeta/agent-verifier-mcp` attempts rail-agnostic aggregation, but relies on **self-reported** `settle` calls to a closed backend rather than verified rail settlement.
- **Currency/FX gaps**: `agent-spend-guard` enforces one currency per deployment; `Mandate` tracks 38 currencies with **no FX conversion**; cross-currency aggregate caps remain largely unsolved in OSS.
- **Check-then-act races**: Outside `agent-spend-guard` (`BEGIN IMMEDIATE` SQLite), `Mandate` (Postgres holds), and `saifuban` (worst-case LLM reserve-settle), most MCP payment wrappers evaluate spend *per call* with no atomic pre-commit reservation across concurrent tool invocations.

### 3.4 Missing Semantic Verification (Cart / SKU / Intent / Delegation)
- **Merchant + amount is not SKU verification**: Even the strongest OSS proxies enforce `vendor_domain` + `amount` + `category`/`MCC`. None verify signed merchant carts, individual SKUs, tax/shipping deltas, or contract renewal terms against the user's original intent.
- **Multi-agent delegation attenuation**: Only `Mandate` (3-level sub-mandates within parent caps/merchants/expiry) and `aws-samples/sample-cedar-agentic-ai-authorization` (Cedar L2/L3 + RFC 8693 OBO + depth cap) implement delegation attenuation. Neither integrates with x402 EIP-3009 offline signatures or MPP credentials—once an offline crypto authorization is signed, revocation cannot recall it before facilitator settlement/expiry.

### 3.5 Missing Dispute Logging, Evidence Export, & Reconciliation
- **No standardized dispute evidence bundle**: No verified OSS repo exports **card-network-ready chargeback evidence** (e.g., mapping user prompt hash, policy snapshot hash, WebAuthn human approval, merchant quote, and order confirmation into a dispute/representment packet).
- **Tamper-evidence stops at local disk in most tools**: `pursestring` writes a local SHA-256 JSONL chain; `agent-spend-guard` writes a SQLite hash chain (explicitly warning that DB owners can truncate the tail without external anchoring); `jcorrego/mcp-policy-gateway` uses SQLite triggers only; `Yoosuf01/mcpguard` emits JSON lines to stdout. **Only `Mandate`** combines Ed25519-signed public receipts, WebAuthn-signed human approvals, and a daily public anchor chain (`/anchors`).
- **Irreversible crypto settlement & failed-after-redeem limbo**: For x402, MPP crypto methods, and Lightning (`paidmcp`), there is no native escrow, reversal, or arbitration hook. Even on card/PSP rails, `agent-spend-guard` explicitly documents that if a charge fails after mandate redemption, it stays counted conservatively until manual reconciliation.
- **No standardized cross-protocol receipt schema**: `x402` (`settlement.transaction`), `paidmcp` (`payment_hash`), `pursestring` (decision JSONL), and `Mandate` (public receipt JSON) each invent incompatible audit schemas, making independent third-party audits and automated finance reconciliation impractical across rails.

---

## 4. Source Verification Table

Every major claim and repository listed in this report is tied to an in-session verified URL retrieved on **2026-12-23**.

| Subject / Claim | Epistemic Tag | Verified Primary / Secondary URL |
| :--- | :--- | :--- |
| `x402-foundation/x402` canonical repo, Apache-2.0, 6,882 stars, active `2026-12-23`, `exact`/`upto`/`batch-settlement` | Verified (primary spec/repo) | https://github.com/x402-foundation/x402 |
| `@x402/mcp` v2 `_meta` transport, `autoPayment: true`, default `$1` cap, hooks | Verified (primary spec/repo) | https://github.com/x402-foundation/x402/blob/main/typescript/packages/mcp/README.md |
| `coinbase/x402` is a development fork after transfer to `x402-foundation/x402` | Verified (primary spec/repo) | https://github.com/coinbase/x402 |
| `cascade-protocol/x402-proxy` CLI + MCP proxy, x402 + MPP, BIP-39 `wallet.json`, `export-key`, Apache-2.0 | Verified (primary spec/repo) | https://github.com/cascade-protocol/x402-proxy/blob/main/packages/x402-proxy/README.md |
| `microchipgnu/MCPay` Apache-2.0 `LICENSE`, `maxPaymentValue`, raw key CLI flags, x402 v1 | Verified (primary spec/repo) | https://github.com/microchipgnu/MCPay |
| `civicteam/x402-mcp` x402 v1 headers, `enableJsonResponse: true` SSE limitation, missing `LICENSE` file | Verified (primary spec/repo) | https://github.com/civicteam/x402-mcp |
| `getAlby/paidmcp` Apache-2.0, NWC Lightning `payment_hash` retry flow | Verified (primary spec/repo) | https://github.com/getAlby/paidmcp |
| `coinbase/agentkit` Apache-2.0, 1,377 stars, prompt-injection risk warning in README | Verified (primary spec/repo) | https://github.com/coinbase/agentkit |
| `stripe/ai` deprecation of `@stripe/agent-toolkit`, `@stripe/mcp`, `@stripe/ai-sdk`, `@stripe/token-meter` | Verified (primary spec/repo) | https://github.com/stripe/ai |
| Hosted `mcp.stripe.com` OAuth (14-day refresh limit) & Issuing `spending_controls` docs | Verified (secondary/blog) | https://docs.stripe.com/mcp |
| `tempoxyz/mpp-specs` CC0-1.0 specs / Apache-2.0 or MIT tooling, `WWW-Authenticate: Payment` | Verified (primary spec/repo) | https://github.com/tempoxyz/mpp-specs |
| MPP IETF Draft `draft-ryan-httpauth-payment` (linked from `mpp-specs` README) | Verified (primary spec/repo) | https://datatracker.ietf.org/doc/draft-ryan-httpauth-payment/ |
| `stripe-samples/machine-payments` MIT samples for MPP SPT + monetized MCP + x402 | Verified (primary spec/repo) | https://github.com/stripe-samples/machine-payments |
| `xpaysh/paid-mcp-starter` MIT seller monetization starter templates | Verified (primary spec/repo) | https://github.com/xpaysh/paid-mcp-starter |
| `suseendar1414/pursestring` Apache-2.0, v0.4.0 alpha, Lithic/PayPal/x402 maturity, `SHA256` lock, hash chain | Verified (primary spec/repo) | https://github.com/suseendar1414/pursestring |
| `finchain-solutions/agent-spend-guard` MIT, `BEGIN IMMEDIATE`, split detection, HMAC mandates, hash chain | Verified (primary spec/repo) | https://github.com/finchain-solutions/agent-spend-guard |
| `Ivan825/Mandate` AGPL-3.0, sub-mandates, co-sign, WebAuthn, disputes, Ed25519 receipts, `/anchors` | Verified (primary spec/repo) | https://github.com/Ivan825/Mandate |
| `ut181749ut/saifuban` MIT, worst-case reserve-settle LLM proxy, voluntary MCP + `sbt_` token | Verified (primary spec/repo) | https://github.com/ut181749ut/saifuban |
| `dingdawg/dingdawg-agent-spend-policy-mcp` MIT, local dry-run only (`ELIGIBLE`/`DENY`/`STEP_UP`) | Verified (primary spec/repo) | https://github.com/dingdawg/dingdawg-agent-spend-policy-mcp |
| `nyx-builds/agent-budget` MIT, LLM cost guardrails/forecasting/reserve-settle | Verified (primary spec/repo) | https://github.com/nyx-builds/agent-budget |
| `goodmeta/agent-verifier-mcp` Apache-2.0, hosted `verifier.goodmeta.co/mcp`, self-reported `settle` | Verified (primary spec/repo) | https://github.com/goodmeta/agent-verifier-mcp |
| `nevermined-io/payments` Apache-2.0, credit/time plans, single-use x402 v3 tokens (`BCK.X402.0059`) | Verified (primary spec/repo) | https://github.com/nevermined-io/payments |
| `Crossmint/menta` Apache-2.0, non-goal own ledger/rules, UI-only `orderIntentId` approval | Verified (primary spec/repo) | https://github.com/Crossmint/menta |
| `Crossmint/mcp-crossmint-checkout` `ISC` in `package.json`, Amazon/Shopify credits or USDC | Verified (primary spec/repo) | https://github.com/Crossmint/mcp-crossmint-checkout |
| `skyfire-xyz/kyapay` MIT code / CSL v1.0 draft spec, JWT identity-linked payments | Verified (primary spec/repo) | https://github.com/skyfire-xyz/kyapay |
| `skyfire-xyz/skyfire-solutions-demo` MIT demo targeting hosted `mcp.skyfire.xyz/mcp` | Verified (primary spec/repo) | https://github.com/skyfire-xyz/skyfire-solutions-demo |
| `paysponge/paysponge-sdk` closed SaaS SDK/CLI, PostHog telemetry, missing `LICENSE` file (README says MIT) | Verified (primary spec/repo) | https://github.com/paysponge/paysponge-sdk |
| `locus-technologies/locus-pro-plugin` MIT plugin targeting hosted `api.paywithlocus.com/api/credits/mcp` | Verified (primary spec/repo) | https://github.com/locus-technologies/locus-pro-plugin |
| Locus monthly budget cap behavior on OAuth/dashboard flow | Verified (secondary/blog) | https://paywithlocus.com |
| `hrishi0102/payman_mcp` unofficial wrapper (`ISC` in `package.json`), runtime `set-api-key` tool | Verified (primary spec/repo) | https://github.com/hrishi0102/payman_mcp |
| Absence of an official open-source Payman spend-control proxy repository | Unverified / Ambiguous | https://github.com/PaymanAI (org HTML did not yield public repos in-session; absence not exhaustively proven) |
| `agentgateway/agentgateway` Apache-2.0, Rust, MCP/A2A/LLM, CEL `mcp.*` policies & rate limiting | Verified (primary spec/repo) | https://github.com/agentgateway/agentgateway |
| `agentgateway` CEL `mcp.methodName` / `mcp.tool.name` & JSON-RPC rate-limit errors | Verified (secondary/blog) | https://agentgateway.dev |
| `theagentrouter/agent-router` Apache-2.0 (confirmed redirect from `envoyproxy/ai-gateway`) | Verified (primary spec/repo) | https://github.com/theagentrouter/agent-router |
| `stacklok/toolhive` Apache-2.0, container isolation, OIDC/OAuth, OTel audit logs | Verified (primary spec/repo) | https://github.com/stacklok/toolhive |
| `docker/mcp-gateway` MIT, Desktop secrets, OAuth, profile tool allowlists | Verified (primary spec/repo) | https://github.com/docker/mcp-gateway |
| `lasso-security/mcp-gateway` MIT, `basic`/`presidio`/`lasso`/`xetrack` plugins | Verified (primary spec/repo) | https://github.com/lasso-security/mcp-gateway |
| `Yoosuf01/mcpguard` Apache-2.0, Go + embedded OPA/Rego, HITL `require_approval`, hash-pinned registry | Verified (primary spec/repo) | https://github.com/Yoosuf01/mcpguard |
| `jcorrego/mcp-policy-gateway` MIT, CLI-only HITL, 30s lease, SQLite append trigger (synthetic demo) | Verified (primary spec/repo) | https://github.com/jcorrego/mcp-policy-gateway |
| `aws-samples/sample-cedar-agentic-ai-authorization` MIT-0, Cedar L1–L3, RFC 8693 OBO, OCSF 99001 | Verified (primary spec/repo) | https://github.com/aws-samples/sample-cedar-agentic-ai-authorization |
| `BerriAI/litellm` dual license (MIT + `litellm/enterprise/`), virtual keys, `max_budget`, MCP bridge | Verified (primary spec/repo) | https://github.com/BerriAI/litellm |
| `maximhq/bifrost` Apache-2.0 core, hierarchical virtual-key/team/customer budgets, MCP | Verified (primary spec/repo) | https://github.com/maximhq/bifrost |
| `Portkey-AI/gateway` MIT core (2.0 pre-release), cost/token limits, MCP gateway, 40+ guardrails | Verified (primary spec/repo) | https://github.com/Portkey-AI/gateway |
