# Agentic Payments Research: Coinbase x402 & HTTP 402 Flows

**Date Context:** December 2026  
**Scope:** Protocol architecture, wire-level evolution (v1 vs v2), payment schemes, cryptographic primitives, governance/ecosystem integrations (x402 Foundation, Cloudflare, Google AP2 / A2A), spend guardrails, and dispute/audit-logging posture.  
**Epistemic Convention:** Every claim is tagged inline or in [Section 5](#5-source-verification-table) as `Verified (primary spec/repo)`, `Verified (secondary/blog)`, or `Unverified / Ambiguous`. All external URLs listed were fetched and verified in-session.

---

## Executive Summary

**x402** is an open, transport-agnostic payment standard originated by Coinbase around the HTTP `402 Payment Required` status code ([RFC 9110 §15.5.3](https://www.rfc-editor.org/rfc/rfc9110#section-15.5.3)) and contributed in 2026 to the Linux Foundation's **x402 Foundation**. As of December 2026:

- **Canonical upstream repository:** Active specification development moved from `coinbase/x402` (now a development fork; `README.md` redirects upstream) to [`x402-foundation/x402`](https://github.com/x402-foundation/x402) (`Apache-2.0`). `Verified (primary spec/repo)`
- **Current protocol version:** **v2** (v2.0 released `2025-12-09`, continuously updated through December 2026), replacing v1's `X-PAYMENT` / `X-PAYMENT-RESPONSE` headers and slug network names with `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE` headers, CAIP-2 network IDs, separated `ResourceInfo`, an `extensions` framework, and explicit `paymentFlow` semantics (`authorization`, `upfront`, `escrow`). `Verified (primary spec/repo)`
- **Expanded scheme surface:** Beyond single-shot `exact` (20 chain-specific network bindings plus `transaction-proof`), v2 specs define `upto` (metered single-request max), `batch-settlement` (credit-backed `cloudflare:402` plus capital-backed EVM/SVM channels), `auth-capture` (EVM escrow with `authorize`/`charge`/`capture`/`void`/`refund`/`reclaim`), and `clearing` (added `2026-12-11` for off-chain netted clearing). There is no standalone `deferred` scheme spec file in `specs/schemes/` as of December 2026. `Verified (primary spec/repo)`
- **Core gaps for autonomous agents:** The core v1 and v2 specifications explicitly declare **client-side budget management** and **session handling mechanisms** *out of scope*. Base `exact`/`upto` settlements are irreversible on-chain transfers without native chargebacks, arbitration, or intent-to-payment binding; optional extensions (`offer-receipt` v0.6, `payment-identifier`) and external wrappers (Google AP2 via `a2a-x402`) only partially close those gaps. `Verified (primary spec/repo)`

---

## Governance & Ecosystem Timeline (Verified Through December 2026)

| Date | Milestone | Source Status |
| :--- | :--- | :--- |
| `2025-08-29` | x402 spec v0.1 initial draft (`x402-specification-v1.md`). | `Verified (primary spec/repo)` |
| `2025-09-23` | Cloudflare and Coinbase announce intent to launch the x402 Foundation and Cloudflare x402 integrations. | `Verified (secondary/blog)` |
| `2025-10-03` | Transport-agnostic redesign (`v0.2` doc revision in v1 spec). | `Verified (primary spec/repo)` |
| `2025-12-09` | **x402 v2.0** specification (`x402-specification-v2.md`): CAIP-2 networks, restructured schemas, `ResourceInfo`, extensions. | `Verified (primary spec/repo)` |
| `2026-01` – `2026-12` | Iterative v2 scheme/extension specs: `offer-receipt` v0.6 (`2026-02-04`), `exact` `erc7710` (`2026-03-13`), `auth-capture` v1.0 (`2026-05-13`) / v1.1 (`2026-08-26`), `exact` `paymentFlow` (`2026-08-25`), `exact` splits (`2026-10-26`), `exact` `transaction-proof` (`2026-12-01`), `clearing` v1.0 (`2026-12-11`). | `Verified (primary spec/repo)` |
| `2026-04-02` | Linux Foundation announces plans to launch the x402 Foundation with Coinbase's protocol contribution (at MCP Dev Summit North America). | `Verified (secondary/blog)` |
| `2026-07-14` | Linux Foundation announces **operational launch** of the x402 Foundation with **40 members** (17 Premier: Adyen, AWS, American Express, Circle, Cloudflare, Coinbase, Fiserv, Google, Mastercard, Monad Foundation, MoonPay, Ripple, Shopify, Solana Foundation, Stellar Development Foundation, Stripe, Visa; 18 General; 5 Associate). | `Verified (secondary/blog)` |
| `2026-10-01` | Linux Foundation appoints Michael Hursta as Executive Director, citing "more than 50 active members." | `Verified (secondary/blog)` |
| `2026-12-08` | [`wg-card-acceptance`](https://github.com/x402-foundation/wg-card-acceptance/blob/main/charter.md) and [`wg-identity`](https://github.com/x402-foundation/wg-identity/blob/main/charter.md) working group charters last updated (defining 0–3 / 3–6 / 6+ month deliverable tracks; no finalized core card or identity specs in `specs/` yet). | `Verified (primary spec/repo)` |

---

## 1. End-to-End HTTP 402 Flow & Roles

### 1.1 Protocol Architecture & Roles

x402 separates three concerns ([`x402-specification-v2.md`](https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md)):
1. **Types:** Transport- and scheme-independent schemas (`PaymentRequired`, `PaymentRequirements`, `PaymentPayload`, `VerifyResponse`, `SettleResponse`).
2. **Logic:** Scheme- and network-specific payload construction, verification, and settlement rules (e.g., `exact`, `upto`, `batch-settlement`, `auth-capture`, `clearing`).
3. **Representation:** Transport bindings (HTTP, MCP, A2A).

| Role | Responsibilities | Trust / Custody Position |
| :--- | :--- | :--- |
| **Client (Buyer Agent)** | Requests protected resource, parses `PaymentRequired`, selects an entry from `accepts[]`, signs payment authorization (or submits on-chain transfer in `transaction-proof`), retries request with `PAYMENT-SIGNATURE`. | Holds signing key / wallet (or delegated authority). Responsible for any spend limits or policy checks outside the wire protocol. |
| **Resource Server (Seller)** | Serves protected API/content/tool, emits `402` + `PAYMENT-REQUIRED` when unpaid, validates payment via facilitator (or itself), executes handler, returns resource + `PAYMENT-RESPONSE`. | Chooses `accepts[]` terms, `payTo`, `amount`, and extensions. Trusted for service delivery and (in `upto`) reporting honest actual consumption. |
| **Facilitator** | Exposes HTTP REST endpoints (`POST /verify`, `POST /settle`, `GET /supported`, optional Bazaar `GET /discovery/resources` and `GET /discovery/search`). Verifies signatures/state, broadcasts transactions or records off-chain commitments, and optionally sponsors network gas / rent. | Cannot alter amount or destination in cryptographic `exact`/`upto` authorizations, but is trusted for liveness, honest `/verify` checks, deduplication on duplicate-indistinguishable methods, and (for `cloudflare:402` / `clearing`) operator accounting. |
| **Settlement Chain / Network** | Finalizes value transfer (EVM chains, Solana, 18+ other `exact` bindings, or off-chain networks like `cloudflare:402` and `clearing`). | Authoritative replay protection and finality ledger for on-chain methods. |

> **Note on Facilitator REST APIs:** Even though core x402 is transport-agnostic, facilitator APIs are currently standardized solely as HTTP endpoints (`POST /verify`, `POST /settle`, `GET /supported`). `Verified (primary spec/repo)`

### 1.2 Payment Flow Models (`extra.paymentFlow`)

Introduced in v2 (`extra.paymentFlow`, reserved key in `PaymentRequirements.extra`):

| Flow | Step Ordering | When Used & Key Risk |
| :--- | :--- | :--- |
| **`authorization`** *(default)* | `verify` → `resource` → `settle` → `respond` | Default for `exact` (EVM/SVM facilitator-submitted) and `upto` (EVM). Failed handler leaves client uncharged; seller bears non-payment risk if client drains balance or cancels nonce between `verify` and `settle`. |
| **`upfront`** | `settle` → `resource` → `respond` | Required for `transaction-proof` and `clearing`, and recommended when handlers exceed blockhash/validity windows (e.g., Solana ~60–90 s). Client commits funds first; handler failure leaves client charged with **no protocol-defined refund**. |
| **`escrow`** | `settle` (lock/deposit) → `resource` → `settle` (finalize) → `respond` | Default for `auth-capture` (EVM) and SVM `upto` (payment-channel deposit). First `/settle` locks ceiling before resource runs; second `/settle` captures actual or voids remainder. |

Core invariant: at least one check (`/verify` or `/settle`) MUST execute before the resource handler runs. If the resolved flow is not `authorization`, servers MUST emit `accepts[].extra.paymentFlow` explicitly. `Verified (primary spec/repo)`

### 1.3 Sequence Diagram (v2 HTTP `authorization` Flow)

```mermaid
sequenceDiagram
    autonumber
    participant C as "Client (Buyer Agent)"
    participant RS as "Resource Server (Seller)"
    participant F as "Facilitator (HTTP API)"
    participant N as "Settlement Network (Chain / Ledger)"

    opt Capability Discovery (optional)
        RS->>F: "GET /supported"
        F-->>RS: "SupportedResponse (kinds, extensions, signers)"
    end

    C->>RS: "GET /premium-data"
    RS-->>C: "402 Payment Required + PAYMENT-REQUIRED (base64 PaymentRequired)"
    Note over C: "Select accepts[] entry; run local policy (out of core spec); sign auth"

    C->>RS: "GET /premium-data + PAYMENT-SIGNATURE (base64 PaymentPayload)"
    RS->>F: "POST /verify (paymentPayload, paymentRequirements)"
    F->>N: "Read state / simulate tx (read-only; no write)"
    N-->>F: "Balance, nonce & simulation result"
    F-->>RS: "VerifyResponse (isValid, payer)"

    alt isValid == false
        RS-->>C: "402 Payment Required (or 400 Invalid Payment)"
    else isValid == true
        Note over RS: "Execute protected resource handler"
        RS->>F: "POST /settle (paymentPayload, paymentRequirements)"
        F->>N: "Broadcast transfer / commit state"
        N-->>F: "Tx confirmation (or pending timeout)"
        F-->>RS: "SettleResponse (success, transaction, network, payer, amount?)"
        Note over F,RS: "Optional EXTENSION-RESPONSES header (never sent to Client)"
        RS-->>C: "200 OK + Resource + PAYMENT-RESPONSE (base64 SettleResponse)"
    end
```

### 1.4 Supported Settlement Chains (as of December 2026)

`x402-foundation/x402/specs/schemes/exact/` contains **22 files**: 1 abstract spec (`scheme_exact.md`), 1 network-agnostic client-submitted method (`scheme_exact_transaction_proof.md`), and **20 network bindings**: Algorand (`algo`), Aptos, Atto, Canton, Cardano, Casper, Concordium, EVM (`evm` — e.g., Base `eip155:8453`, Base Sepolia `eip155:84532`, Avalanche `eip155:43114`, Fuji `eip155:43113`, and any EIP-3009/Permit2/ERC-7710 EVM chain), Hedera, Keeta, Bitcoin Lightning (`lnbtc`), NEAR (`near`), NEAR Intents (`nearintents`), Starknet, Stellar, Sui, Solana/SVM (`svm` — mainnet `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`, devnet `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`), TON, Tron, and XRPL. `Verified (primary spec/repo)`

Additional non-`exact` network bindings verified in `specs/schemes/`:
- **`upto`:** `evm`, `svm`, `casper`, `xrpl`.
- **`auth-capture`:** `evm`.
- **`batch-settlement`:** `cloudflare:402` (fiat USD, credit-backed), `evm` (capital-backed channels), `svm` (capital-backed channels).
- **`clearing`:** `base` (`eip155:8453`, `eip155:84532`).

### 1.5 Google AP2 & A2A Integration (`a2a-x402`)

Google's [`google-agentic-commerce/a2a-x402`](https://github.com/google-agentic-commerce/a2a-x402) (`Apache-2.0`) defines an A2A extension supporting two composable modes ([`spec/v0.2/spec.md`](https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2/spec.md)):

- **Standalone Flow:** `x402PaymentRequiredResponse` rides in `task.status.message.metadata["x402.payment.required"]`, and `PaymentPayload` rides in `message.metadata["x402.payment.payload"]`.
- **Embedded Flow (AP2):** Designed for Google's Agent Payments Protocol (AP2). `x402PaymentRequiredResponse` is embedded inside an AP2 **`CartMandate`** (in `task.artifacts[]`), and `PaymentPayload` is embedded inside an AP2 **`PaymentMandate`** (in `message.parts[]`). Three signing models bridge AP2 "pull" mandates and x402 "push" authorizations:
  1. **Atomic Signing** (human-present): Wallet shows one unified confirmation, signs `x402PaymentPayload`, embeds it in the order authorization, then signs the order authorization.
  2. **Delegated Signing** (human-not-present): User pre-authorizes a Client Agent with constraints; the agent later signs both payloads using its own/delegated key.
  3. **Smart Contract Escrow** (decoupled): User pre-funds an escrow/smart-wallet contract and signs only the order authorization at checkout.

**Observed spec-version skew (`Verified (primary spec/repo)`):**
- `google-agentic-commerce/a2a-x402/spec/v0.2/spec.md` (canonical URI `https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2`) still shows **`"x402Version": 1`** and v1 field names (`maxAmountRequired`, `"network": "base"`) in its JSON examples, rather than x402 v2 schemas.
- Conversely, `x402-foundation/x402/specs/transports-v2/a2a.md` uses **`"x402Version": 2`** payloads (`amount`, CAIP-2 `"eip155:8453"`, `accepted`), yet its Extension Declaration section still cites the legacy v0.1 URI (`https://github.com/google-a2a/a2a-x402/v0.1`).
- Also note the wording shift in Security Considerations: `a2a-x402` v0.1 states private keys "MUST only be handled by trusted entities and never be handled directly by any LLM operating an agent"; v0.2 retains "MUST only be handled by trusted entities" without the explicit LLM clause.

### 1.6 Cloudflare Ecosystem Integration

Cloudflare co-announced the x402 Foundation (`2025-09-23`, [`blog.cloudflare.com/x402/`](https://blog.cloudflare.com/x402/)) and authored the [`cloudflare:402` `batch-settlement` binding](https://github.com/x402-foundation/x402/blob/main/specs/schemes/batch-settlement/scheme_batch_settlement_cloudflare.md) (changelog `1.0.0`, `2026-01`) enabling Pay-Per-Crawl fiat USD billing via RFC 9421 HTTP Message Signatures (`web-bot-auth`, `agent-browser-auth`), plus MCP server support referenced from `transports-v2/mcp.md`. Cloudflare product waitlist/beta launches (Cloudflare Wallets, Monetization Gateway) were surfaced only via secondary search summaries and are tagged accordingly in [Section 5](#5-source-verification-table).

---

## 2. Exact Wire-Level Specification

### 2.1 HTTP v1 vs v2 Comparison

All differences verified directly against [`x402-specification-v1.md`](https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v1.md), [`x402-specification-v2.md`](https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md), [`transports-v1/http.md`](https://github.com/x402-foundation/x402/blob/main/specs/transports-v1/http.md), and [`transports-v2/http.md`](https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/http.md).

| Dimension | x402 v1 (`x402Version: 1`) | x402 v2 (`x402Version: 2`) |
| :--- | :--- | :--- |
| **402 challenge location** | HTTP `402` JSON **response body** (`PaymentRequirementsResponse`) | Base64-encoded **`PAYMENT-REQUIRED`** HTTP response header (`PaymentRequired`; body is implementation-defined, e.g., `{}`) |
| **Client payment header** | **`X-PAYMENT`** (base64 JSON `PaymentPayload`) | **`PAYMENT-SIGNATURE`** (base64 JSON `PaymentPayload`) |
| **Settlement response header** | **`X-PAYMENT-RESPONSE`** (base64 JSON `SettlementResponse`) | **`PAYMENT-RESPONSE`** (base64 JSON `SettleResponse`) |
| **Facilitator sidechannel** | Not defined | **`EXTENSION-RESPONSES`** (base64 JSON keyed by extension name; server↔facilitator only, never forwarded to buyer) |
| **Network identifier** | Slug strings (e.g., `"base-sepolia"`, `"base"`, `"avalanche"`) | **CAIP-2** `namespace:reference` (e.g., `"eip155:84532"`, `"eip155:8453"`, `"solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"`, or non-chain e.g. `"ach:us"`, `"cloudflare:402"`) |
| **Amount field in `accepts[]`** | `maxAmountRequired` (string, atomic units) | `amount` (string, atomic units; phase-dependent in `upto`) |
| **Asset field** | ERC-20 token contract address | Token contract address, mint, or **ISO 4217** currency code for fiat (e.g., `"USD"`) |
| **`payTo` field** | Recipient wallet address | Recipient wallet address or role constant (e.g., `"merchant"` on `cloudflare:402`) |
| **Resource metadata** | Flat inside each `accepts[]` entry (`resource`, `description`, `mimeType`, `outputSchema`) | Hoisted to top-level **`ResourceInfo`** object `resource` (`url`, `description`, `mimeType`, `serviceName` ≤32 chars, `tags` ≤5 entries, `iconUrl`) |
| **`PaymentPayload` shape** | Flat `{ x402Version, scheme, network, payload }` | `{ x402Version, resource?, accepted: PaymentRequirements, payload, extensions? }` |
| **Reserved `extra` keys** | Scheme-specific only | **`assetTransferMethod`**, **`paymentFlow`** (core-reserved) |
| **Extensions framework** | Not in core schema | `extensions: { [key]: { info, schema } }` echoed by client (client may append, MUST NOT delete/overwrite server `info`) |
| **`VerifyResponse` schema** | `{ isValid, invalidReason?, payer? }` | Adds `invalidMessage?`, `extensions?`, `extra?` (plus `extensionResponses` sidechannel) |
| **`SettleResponse` schema** | `{ success, errorReason?, transaction, network, payer }` | Adds `errorMessage?`, `amount?` (actual settled atomic units), `extensions?`; `payer` is optional |
| **`GET /supported` schema** | `{ kinds: [{ x402Version, scheme, network }] }` | Adds `extensions: string[]`, `signers: { "eip155:*": [...] }`, optional `kinds[].extra` |
| **Discovery (`GET /discovery/resources`)** | `lastUpdated` as Unix int; `metadata` object; `type` filter | `lastUpdated` as ISO 8601 string; `extensions` object; adds `payTo`, `scheme`, `network`, `extensions` filters; adds `GET /discovery/search` (via Bazaar) |
| **Notable error codes** | `invalid_exact_evm_payload_authorization_value` | Renamed to `invalid_exact_evm_payload_authorization_value_mismatch`; adds `invalid_exact_evm_facilitator_insufficient_balance` and non-terminal **`settlement_pending`** (MUST carry non-empty `transaction`) |

**HTTP Transport Operational Limits (`transports-v2/http.md`, `Verified (primary spec/repo)`):**
- **Header size:** Servers SHOULD keep base64-encoded `PAYMENT-REQUIRED` ≤ **8,190 bytes** (Python `aiohttp` rejects single header values > 8,190 bytes; Node.js `fetch` / `undici` throws `UND_ERR_HEADERS_OVERFLOW` when *all* response headers combined hit **16,384 bytes**).
- **CORS:** None of the three v2 headers are CORS-safelisted. Browser-reachable servers MUST expose `PAYMENT-REQUIRED` and `PAYMENT-RESPONSE` in `Access-Control-Expose-Headers`, allow `PAYMENT-SIGNATURE` (plus `Content-Type` for JSON bodies) in `Access-Control-Allow-Headers`, and keep `OPTIONS` preflights unpaid. Dual-version servers must also list `X-PAYMENT` (allow) and `X-PAYMENT-RESPONSE` (expose).
- **HTTP status code mapping:** `402` (Payment Required / Payment Failed), `400` (Invalid Payment), `500` (Server Error), `200` (Success). Note: EVM `permit2` missing allowance specifies `412 Precondition Failed` (`PERMIT2_ALLOWANCE_REQUIRED`).

### 2.2 Canonical v2 Wire Payloads (HTTP)

**`PAYMENT-REQUIRED` (decoded JSON):**
```json
{
  "x402Version": 2,
  "error": "PAYMENT-SIGNATURE header is required",
  "resource": {
    "url": "https://api.example.com/premium-data",
    "description": "Access to premium market data",
    "mimeType": "application/json"
  },
  "accepts": [
    {
      "scheme": "exact",
      "network": "eip155:84532",
      "amount": "10000",
      "asset": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      "payTo": "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
      "maxTimeoutSeconds": 60,
      "extra": { "name": "USDC", "version": "2" }
    }
  ]
}
```

**`PAYMENT-SIGNATURE` (decoded JSON — EVM `exact`/`eip3009`):**
```json
{
  "x402Version": 2,
  "resource": { "url": "https://api.example.com/premium-data", "description": "Access to premium market data", "mimeType": "application/json" },
  "accepted": {
    "scheme": "exact",
    "network": "eip155:84532",
    "amount": "10000",
    "asset": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    "payTo": "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
    "maxTimeoutSeconds": 60,
    "extra": { "name": "USDC", "version": "2" }
  },
  "payload": {
    "signature": "0x2d6a7588...48b571c",
    "authorization": {
      "from": "0x857b06519E91e3A54538791bDbb0E22373e36b66",
      "to": "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
      "value": "10000",
      "validAfter": "1740672089",
      "validBefore": "1740672154",
      "nonce": "0xf3746613c2d920b5fdabc0856f2aeb2d4f88ee6037b8cc5d04a71a4462f13480"
    }
  }
}
```

**`PAYMENT-RESPONSE` (decoded JSON):**
```json
{
  "success": true,
  "transaction": "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
  "network": "eip155:84532",
  "payer": "0x857b06519E91e3A54538791bDbb0E22373e36b66"
}
```

**Facilitator REST API (`x402-specification-v2.md` §7):**
- `POST /verify` — Body: `{ x402Version: 2, paymentPayload, paymentRequirements }`. Strictly read-only (no on-chain write). Response: `{ isValid, invalidReason?, invalidMessage?, payer?, extensions?, extra? }`.
- `POST /settle` — Same request body shape (in `upto`, `paymentRequirements.amount` carries actual charge `<=` signed max). Response: `{ success, errorReason?, errorMessage?, payer?, transaction, network, amount?, extensions? }`. May be called multiple times for one payment in `escrow` flows.
- `GET /supported` — Response: `{ kinds: [{ x402Version, scheme, network, extra? }], extensions: string[], signers: Record<string, string[]> }`.

**Non-HTTP v2 Transport Bindings (`Verified (primary spec/repo)`):**
- **MCP ([`transports-v2/mcp.md`](https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/mcp.md)):** Tool returns `isError: true` with `PaymentRequired` duplicated in both `structuredContent` and JSON-stringified `content[0].text`. Client retries `tools/call` with `_meta["x402/payment"]`; server returns settlement in `_meta["x402/payment-response"]`.
- **A2A ([`transports-v2/a2a.md`](https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/a2a.md)):** Uses Task state `input-required` + `metadata["x402.payment.status"]` (`payment-required` → `payment-rejected` / `payment-submitted` → `payment-verified` → `payment-completed` / `payment-failed`), carrying `x402.payment.required`, `x402.payment.payload`, `x402.payment.receipts` (array of `SettlementResponse`), and `x402.payment.error`.

### 2.3 Payment Schemes

| Scheme | Default Flow | Amount Semantics | Settlement Timing & Reversibility | Notes (Verified from `x402-foundation/x402/specs/schemes/`) |
| :--- | :--- | :--- | :--- | :--- |
| **`exact`** | `authorization` (also `upfront`) | Fixed exact amount known upfront | Single settlement per request; **irreversible** | 20 network bindings + `transaction-proof`. Optional **`extra.splits`** (v1.3, `2026-10-26`) distributes absolute base-unit carve-outs atomically to multiple payees (`payTo` gets positive remainder). |
| **`upto`** | `authorization` (EVM); `escrow` (SVM) | Client signs **maximum**; server settles **actual `<=` max** (may be `0`) | Single settlement per authorization; cannot stream/multi-settle or recur | `paymentRequirements.amount` is phase-dependent (max on `/verify`, actual on `/settle`). Facilitator MUST re-verify signature against signed max, never settle-time `amount`. |
| **`batch-settlement`** | Off-chain commit & periodic redeem | Dynamic up to per-request `amount` | Immediate resource access on commitment ID; **deferred/batched** settlement out of band | Two trust models: **credit-backed** (`cloudflare:402`, USD, MoR invoicing) and **capital-backed** (EVM/SVM unidirectional channels with cumulative vouchers). *Note: v1 spec mentions `"deferred"` only as an illustrative word; no standalone `deferred` scheme spec exists in `specs/schemes/`.* |
| **`auth-capture`** | `escrow` (also `authorization`) | Max ceiling authorized; partial `capture` allowed | **Reversible lifecycle:** `authorize` → `capture` (repeatable) / `void` / `refund` (repeatable) / client unilateral `reclaim` after `captureDeadline` | Built on [`base/commerce-payments`](https://github.com/base/commerce-payments) `AuthCaptureEscrow` (v1.1 default / v1.0 legacy). Server-consented lifecycle ops via EIP-712 `captureAuthorizer`; `policy` operator type is **reserved** for future work. |
| **`clearing`** | `upfront` ONLY | Fixed payment + pinned protocol fee | Off-chain operator countersigned preconfirmation; periodic netted ledger close | Drafted `2026-12-11` (`scheme_clearing.md`). `transaction` field holds off-chain payment digest, NOT an on-chain tx hash. |

### 2.4 Cryptographic Primitives & Canonical Contracts

| Scheme / Binding | Primitive | Key On-Chain Contract / Program | Gas / Fee Sponsorship |
| :--- | :--- | :--- | :--- |
| **EVM `exact` — `eip3009`** *(default)* | EIP-712 typed `TransferWithAuthorization(from, to, value, validAfter, validBefore, nonce)` (65-byte sig) | EIP-3009 ERC-20 token contract (e.g., USDC) | Facilitator pays gas |
| **EVM `exact` — `permit2`** | Uniswap Permit2 `permitWitnessTransferFrom` with Witness `(address to, uint256 validAfter)` | Canonical Permit2 + **`x402ExactPermit2Proxy`** (`0x402085c248EeA27D92E8b30b2C58ed07f9E20001`, CREATE2) | One-time `approve(Permit2)` (direct, sponsored batch via `erc20ApprovalGasSponsoring`, or `eip2612GasSponsoring`); facilitator pays settle gas |
| **EVM `exact` — `erc7710`** | [ERC-7710](https://eips.ethereum.org/EIPS/eip-7710) smart-account delegation (`redeemDelegations`; e.g., [ERC-7715](https://eips.ethereum.org/EIPS/eip-7715) permissions, MetaMask Delegation Framework) | Non-canonical per-account `DelegationManager` (verified by simulation) | Facilitator pays gas (vulnerable to revocation race & trap-door gas griefing without explicit gas limit / private mempool) |
| **EVM `exact` — `transaction-proof`** | Client broadcasts ERC-20/native ETH tx; binds request via EIP-191 `personal_sign` (EOA) or ERC-1271 (`0x1626ba7e`, smart accounts) or single-use `payTo` (`instrument` mode) | None (no facilitator broadcast; native ETH sentinel `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE`) | Client pays gas (`upfront` only) |
| **EVM `upto` — `eip3009`** | EIP-3009 **`receiveWithAuthorization`** (NOT `transferWithAuthorization`) + hash-commitment nonce `keccak256(NONCE_TYPEHASH, chainId, token, payTo, settler, salt)` | **`x402UptoERC3009Proxy`** (`0x4020ddd34dA855d0f7C1ab62f92C304015840006`) pulls full max, pays actual, refunds remainder atomically | Facilitator (`settler`) pays gas; EOA 65-byte `r\|\|s\|\|v` or deployed ERC-1271 only (no ERC-6492 / EIP-2098) |
| **EVM `upto` — `permit2`** | Permit2 `permitWitnessTransferFrom` with `witness.facilitator` binding | **`x402UptoPermit2Proxy`** (`0x4020A4f3b7b90ccA423B9fabCc0CE57C6C240002`) transfers only actual amount | Same one-time approval options as `exact` Permit2 |
| **EVM `auth-capture`** | EIP-3009 `receiveWithAuthorization` or Permit2 collector + EIP-712 server-authorizer sigs for `charge`/`capture`/`void`/`refund` | `AuthCaptureEscrow` v1.1 `0xf96815976523E00e65Be8f34cA5e64b4f41EB19c` (default) or v1.0 `0xBdEA0D1bcC5966192B070Fdf62aB4EF5b4420cff` | Facilitator relays; operator refunds via `OPERATOR_REFUND_COLLECTOR_ADDRESS` (`0x7a0344...Fea486` v1.1) |
| **Solana SVM `exact`** | Partially-signed versioned tx (v0 / SIMD-0385 v1; legacy deprecated) containing `spl-token` or `token-2022` `TransferChecked` + SPL Memo | Path 1 static layout (with Lighthouse assertion guards `2..=17`); Path 2 simulation (Squads v4/Smart Account, Swig v1/v2, SPL Governance, Metaplex Core) + **post-settlement CPI TOCTOU check** | Sponsor (`feePayer`) isolated from all instruction accounts (except bounded `CreateIdempotent` ATA rent ≈0.002 SOL if `ataCreationSponsored`) |
| **Solana SVM `upto`** | On-chain payment-channel escrow (`open` → `settle_and_seal` → `distribute` → `reclaim`) + `receiverAuthorizer` voucher | Canonical program [`CHNLxYvVA28MJP9PrFuDXccuoGXAx7jBacfLEkahyGsX`](https://github.com/solana-foundation/payment-channels) | Facilitator is `feePayer`, `rent_payer`, and zero-share `payee` (can seal abandoned channels to recover rent) |
| **`cloudflare:402`** | [RFC 9421](https://www.rfc-editor.org/rfc/rfc9421) HTTP Message Signatures (`Ed25519`), signing `@authority`, `signature-agent`, `payment-signature` | Public keys hosted at `/.well-known/http-message-signatures-directory` | No gas; off-chain fiat billing |

### 2.5 Replay, Nonce, and Validity-Window Protection

| Mechanism | Replay Primitive | Validity Window | Edge Cases / Residual Hazards |
| :--- | :--- | :--- | :--- |
| **EVM `exact` (`eip3009`)** | Random 32-byte `nonce` tracked on-chain by token contract (parallel nonces; no sequential bottleneck) | Exclusive: `validAfter < now < validBefore` (e.g., `signingTime + maxTimeoutSeconds`) | Overly wide `validBefore` widens interception/hold window. Duplicate submission can yield double resource delivery unless `/settle` deduplicates atomically (`scheme_exact.md`). |
| **EVM `upto` (`eip3009`)** | Hash-commitment `nonce` binding `(chainId, token, payTo, settler, salt)` | Exclusive: `validAfter < now < validBefore` | **Zero-settlement non-consumption:** settling `amount = 0` submits no on-chain tx, leaving the authorization **unconsumed and reusable** until `validBefore` unless payer calls `cancelAuthorization`. |
| **EVM `permit2`** | Unordered nonce bitmap in canonical Permit2 contract | Inclusive: `witness.validAfter <= now <= deadline` | Users grant broad one-time `ERC20.approve(Permit2)`; security relies on canonical `x402*Permit2Proxy` witness enforcement and uncompromised proxy/Permit2 contracts. |
| **EVM `erc7710`** | Delegated caveat/manager logic (opaque to facilitator) | Defined by delegation caveats | Delegation revocation between `/verify` simulation and `/settle` causes failed tx and wasted facilitator gas. |
| **Solana SVM `exact`** | Transaction `recentBlockhash` + SPL Memo (random ≥16-byte hex nonce when `extra.memo` absent) + `exact` one-matching-transfer check | Blockhash lifetime (~60–90 s) | When `extra.memo` is seller-defined (reconciliation invoice ID), **seller must deduplicate** repeated references itself. Long handlers risk expiry under `authorization`. |
| **`transaction-proof`** | Single-use canonical consumption key (`CAIP-2` + tx hash) claimed atomically before resource runs | Facilitator `maxTimeoutSeconds` / max proof age | Without `signature` or `commitment`/`instrument` request binding, a proof is valid at any resource sharing `payTo`. `signature` mode hashes `{domain, method, url, headers, bodyHash}` into `extra.requestHash`. |
| **`clearing`** | Canonical payload digest deduped by facilitator; returns `duplicate_settlement` on replay | Operator-enforced expiry | Indeterminate outcomes return `settlement_pending` with digest; retries MUST hit same facilitator/replica sharing dedup state. |
| **Idempotency extension (`payment-identifier`)** | Client-supplied `id` (16–128 chars, e.g., `pay_<uuid>`) bound to normalized request fingerprint | Server/facilitator retention window | Same `id` + different fingerprint MUST return `409 Conflict`. Extension is optional (`required: false` default) and **does not substitute for cryptographic spend authorization**. |

---

## 3. Spend Guardrails Analysis

Both [`x402-specification-v1.md`](https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v1.md) and [`x402-specification-v2.md`](https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md) explicitly state in their preamble:

> **"Out of Scope:** ... Client-side budget management [and] Session handling mechanisms."

### 3.1 What x402 Provides Natively (Per-Request Bounds Only)

| Control | Native Status in x402 v2 | Scope & Limitation |
| :--- | :--- | :--- |
| **Per-request exact amount** | **Yes** (`exact` `value`/`amount`, SVM `TransferChecked` check) | Bounds a single signature only. Does not cap *how many* requests an agent signs. |
| **Per-request ceiling** | **Yes** (`upto` max, `auth-capture` hold ceiling) | Still single-request; explicitly excludes streaming multi-settlement, recurring charges, and open-ended allowances (`scheme_upto.md`). |
| **Recipient binding** | **Yes** (`to` / `witness.to` / SVM ATA / `extra.splits` legs) | Prevents facilitator redirection, NOT a malicious server quoting an attacker's `payTo` in `402`. |
| **Short TTL window** | **Yes** (`validAfter` / `validBefore` / `deadline` / blockhash) | Reduces signature replay lifetime; does not limit spend rate. |
| **Out-of-band pinning** | **Partial** (`clearing` §3 requires pinned deployment + local per-payment cap) | Applies only to `clearing`, not general HTTP `exact`/`upto`. |

### 3.2 Missing Guardrails & Agent Risk Surface

1. **Cross-request session & aggregate budgets (Missing):** An autonomous agent looping on a paid endpoint (or retrying across facilitators/chains via CAIP-2 `accepts[]`) can sign arbitrarily many valid `exact` authorizations up to full wallet balance. No session budget, daily/monthly cap, or cumulative spend counter exists in x402 core.
2. **Velocity caps & loop breakers (Missing):** Per-second/per-minute rate caps, burst detection, and spend-circuit-breakers are absent from the protocol. `payment-identifier` handles accidental retry idempotency, not deliberate or runaway loops issuing fresh `id`s.
3. **Composable policy engines (Reserved / Missing):** `auth-capture` EVM explicitly notes `extra.operatorType: "policy"` is **RESERVED** for future smart-contract operators, and `scheme_auth_capture_evm.md` states no policy address is canonical or audited. Enforcement of category, merchant, chain, or asset rules must live completely outside the protocol.
4. **Merchant / recipient allowlists & untrusted `402` inputs (Missing):** Because the server supplies `PaymentRequired` (including `payTo`, `amount`, `asset`, and `extra.splits`), a compromised or prompt-injected agent consuming untrusted `402` challenges can be tricked into paying inflated prices or unexpected recipients. `scheme_exact.md` merely states applications *"MAY screen recipients, amounts, and labels through their existing before-payment policy hooks"* — it is advisory, not enforced. `offer-receipt` binds a server's `resourceUrl` to a signing key (DID/`did:web`/DNS TXT), but signer authorization is not reputation or allowlisting.
5. **Human-in-the-loop (HITL) escalation thresholds (Missing):** HTTP `402` carries no standard step-up challenge or approval-state schema for crossing dollar thresholds (unlike AP2's human-present `CartMandate`/`PaymentMandate` wrapper). MCP returns `isError: true`, leaving any HITL pause purely to host client UX.
6. **Agent key custody & wallet blast radius (High Risk):**
   - If an agent process holds an EOA private key directly (as in naive hot-wallet SDK setups), prompt injection or RCE yields instant total wallet drain across any EIP-3009/Permit2-approved token.
   - `ERC-7710` smart-account delegation and `a2a-x402`'s Delegated Signing pattern improve key isolation via scoped session keys and caveats, **but** x402 itself specifies neither how delegations are provisioned nor standardized caveat schemas (delegation acquisition is explicitly out of scope in `scheme_exact_evm.md` §3).
   - For `Permit2`, the one-time `ERC20.approve(Permit2)` increases blast radius if a client signs unintended `Permit2` payloads outside x402, though canonical `x402*Permit2Proxy` constrains spender/witness fields inside x402.
   - Note that `a2a-x402` v0.2 dropped v0.1's explicit warning that private keys must "never be handled directly by any LLM operating an agent."

---

## 4. Dispute & Audit Logging Analysis

### 4.1 Settlement Finality & Irreversibility

| Scheme / Flow | Finality & Reversibility | Chargeback / Escrow / Arbitration? |
| :--- | :--- | :--- |
| **`exact` (`authorization`)** | Irreversible upon on-chain confirmation. | **None.** Failed handler before `/settle` avoids charge; post-settlement non-delivery or bad data has no protocol reversal. |
| **`exact` (`upfront`) / `transaction-proof`** | Irreversible **before** resource handler even runs. | **None.** Spec states explicitly: *"a handler failure leaves the client charged with nothing delivered; this specification defines no refund."* |
| **`upto` (EVM / SVM)** | Irreversible after `/settle` (EVM) or `settle_and_seal` + `distribute` (SVM). | **No dispute hook.** SVM `request_close` lets a client exit if a server never settles, but trusts facilitator liveness during `withdrawDelay`. |
| **`auth-capture` (EVM)** | **Reversible within deadlines** (`void` before capture, `refund` before `refundDeadline`, client unilateral `reclaim` after `captureDeadline`). | **Merchant/operator-controlled only — NOT buyer-initiated arbitration.** `capture`, `void`, and `refund` require `captureAuthorizer` (server) consent; there is no neutral dispute arbiter or chargeback window once captured and server refuses refund. |
| **`batch-settlement` (`cloudflare:402`)** | Off-chain credit commitment settled periodically by Cloudflare as MoR. | **Off-spec Terms of Service.** Spec explicitly defers *"Dispute resolution"* to network registration terms. |
| **`clearing`** | Off-chain operator preconfirmation; ledger finality only at periodic posted close. | **No chargeback.** Protects only against operator omission via network-binding omission proofs; `upfront` handler failure is unreversed. |
| **External third-party escrow (`x402r`)** | Ecosystem add-on (`x402r.org`, separate from `x402-foundation/x402` core specs). | Secondary summaries describe freeze/arbiter escrow flows; **not independently audited or verified against deployed contract source in this session** (`Unverified / Ambiguous` for production guarantees). |

### 4.2 Audit & Receipt Artifacts

x402 offers two distinct receipt/evidence layers:

1. **Core `SettleResponse` (`PAYMENT-RESPONSE`):** Contains `{ success, errorReason?, errorMessage?, payer?, transaction, network, amount?, extensions? }`.
   - **Unsigned by default** (transport-level JSON header protected only by TLS in flight). Once stripped from HTTP logs, it is **not non-repudiable** on its own without cross-checking the blockchain tx hash (`transaction`), and in `cloudflare:402` `transaction` is `""` (empty string) while in `clearing` it is an off-chain digest (not on any block explorer).
   - No linkage to the HTTP request body, response payload hash, prompt, or user identity.
2. **Optional `offer-receipt` Extension ([v0.6, `2026-02-04`](https://github.com/x402-foundation/x402/blob/main/specs/extensions/extension-offer-and-receipt.md)):** Adds server-signed **Offers** (`extensions["offer-receipt"].info.offers[]`) and **Receipts** (`extensions["offer-receipt"].info.receipt`) in either **EIP-712** (hardcoded `chainId: 1`, domain `"x402 offer"` / `"x402 receipt"`, `version: "1"`) or **JWS** (`ES256K`/`EdDSA`, `kid` DID URL).
   - **Explicitly marked unstable wire placement** (§2: *"Wire shape and field placement are not considered stable"*).
   - **Privacy-minimal omission of `transaction`:** Receipt payload is `{ version, network, resourceUrl, payer, issuedAt, transaction? }`. By default, `transaction` is omitted (`""` in EIP-712), **and `amount`, `asset`, `scheme`, `payTo`, and delivered payload hash are NOT fields in the Receipt schema** — third-party auditors can only verify the payment amount if `transaction` is included *and* dereferenced on-chain.
   - **Historical key-authorization gap:** Mutable sources (`did:web`, DNS TXT `_controllers.<domain>`) show current keys only; spec advises relying parties to preserve temporally immutable evidence (on-chain attestations / transparency logs) to prove a key was authorized at `issuedAt`.
   - **Proof of payment ≠ proof of satisfactory delivery:** A server signs the receipt *when* it considers service delivered; there is no bilateral client countersignature or response-content hash proving *what* the client actually received.
3. **Working group status:** [`wg-identity`](https://github.com/x402-foundation/wg-identity/blob/main/charter.md) (charter updated `2026-12-08`) explicitly sets as its goal defining *"the minimum contents of a record (Evidence) that lets a relying party who was not part of the transaction re-check an identity, authority or payment claim after the fact"* — confirming that standardized, interoperable third-party audit/identity evidence remains an open work item as of December 2026.

### 4.3 Missing Intent-to-Payment Binding

- **Raw HTTP / MCP x402** binds a payment signature to cryptographic settlement terms (`from`, `to`, `value`, `asset`, `network`, `nonce`, validity window) — and in `transaction-proof` `signature` mode, to an HTTP request hash (`method`, `url`, `headers`, `bodyHash`). It does **not** bind the payment to:
  - the originating user prompt or instruction,
  - a human approval event or policy-engine decision,
  - a semantic cart/line-item list or SKU quote (beyond `resource.url` / `description`, which are unsigned in `PaymentPayload` unless `offer-receipt` is used, and even then contain no line items), or
  - a correlation/session/parent-agent delegation chain.
- **Wrapping with AP2 (`a2a-x402` Embedded Flow)** adds **`CartMandate`** → **`PaymentMandate`** signatures outside x402 (`a2a-x402` [`spec/v0.2/spec.md`](https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2/spec.md) embeds only those two AP2 `v0.1.0` objects and does not reference `IntentMandate`, which appears only in the repo's earlier `python/examples/ap2-demo/README.md`). AP2 [`v0.2.0`](https://github.com/google-agentic-commerce/AP2/blob/v0.2.0/docs/ap2/specification.md) replaced the three `v0.1.0` mandates with Open/Closed **Checkout Mandates** (`mandate.checkout.open.1` / `mandate.checkout.1`) and **Payment Mandates** (`mandate.payment.open.1` / `mandate.payment.1`). Thus, intent-to-payment binding exists *only* when both sides implement an AP2 wrapper and reconcile the `a2a-x402` v0.2 vs AP2 v0.2.0 / x402 v2 schema skew noted in §1.5.

---

## 5. Source Verification Table

All `200`-verified URLs below were fetched directly in this session (`2026-12-23`).

| Claim / Area | Status | In-Session Verified Source URL |
| :--- | :--- | :--- |
| Upstream repo moved from `coinbase/x402` (dev fork) to `x402-foundation/x402` (`Apache-2.0`) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402 and https://github.com/coinbase/x402 |
| x402 v1 core spec, `X-PAYMENT`, `maxAmountRequired`, slug networks, out-of-scope budget/session | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v1.md and https://github.com/x402-foundation/x402/blob/main/specs/transports-v1/http.md |
| x402 v2 core spec (`v2.0`, `2025-12-09`), `PaymentRequired`/`PaymentPayload`/`VerifyResponse`/`SettleResponse`, CAIP-2, `paymentFlow`, `/verify`/`/settle`/`/supported`, Bazaar, `settlement_pending` | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md |
| v2 HTTP headers (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`), 8,190B/16KB limits, CORS rules | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/http.md |
| v2 MCP transport (`_meta["x402/payment"]`, `isError: true`, `structuredContent`) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/mcp.md |
| v2 A2A transport (`input-required`, `x402.payment.*`, legacy v0.1 URI skew) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/a2a.md |
| `exact` base scheme (flows, facilitator- vs client-submitted, `extra.splits` v1.3) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact.md |
| `exact` EVM (`eip3009`, `permit2` + `x402ExactPermit2Proxy` `0x402085...20001`, `erc7710`, `transaction-proof`) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_evm.md and https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_transaction_proof.md |
| `exact` SVM (`TransferChecked`, Path 1 Lighthouse / Path 2 smart wallet, v0/v1 tx, TOCTOU check) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_svm.md |
| `upto` base, EVM (`receiveWithAuthorization` proxy `0x4020dd...40006`, Permit2 proxy `0x4020A4...40002`, zero-settlement reuse), SVM (`CHNLxYvV...yGsX`) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/schemes/upto/scheme_upto.md , https://github.com/x402-foundation/x402/blob/main/specs/schemes/upto/scheme_upto_evm.md , https://github.com/x402-foundation/x402/blob/main/specs/schemes/upto/scheme_upto_svm.md |
| `auth-capture` base & EVM (`base/commerce-payments` `AuthCaptureEscrow` v1.1/v1.0, `policy` reserved) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/schemes/auth-capture/scheme_auth_capture.md , https://github.com/x402-foundation/x402/blob/main/specs/schemes/auth-capture/scheme_auth_capture_evm.md , https://github.com/base/commerce-payments |
| `batch-settlement` base & `cloudflare:402` (RFC 9421, credit-backed USD, ToS dispute deferral) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/schemes/batch-settlement/scheme_batch_settlement.md , https://github.com/x402-foundation/x402/blob/main/specs/schemes/batch-settlement/scheme_batch_settlement_cloudflare.md |
| `clearing` base scheme (`v1.0`, `2026-12-11`, `upfront`-only, preconfirmation vs finality) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/schemes/clearing/scheme_clearing.md |
| `offer-receipt` extension v0.6 (`2026-02-04`, EIP-712 `chainId: 1`/JWS, unstable wire shape, privacy-minimal receipt) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/extensions/extension-offer-and-receipt.md |
| `payment-identifier` idempotency extension (`409 Conflict`, request fingerprint) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/extensions/payment_identifier.md |
| `http-message-signatures` & `sign-in-with-x` extensions | `Verified (primary spec/repo)` | https://github.com/x402-foundation/x402/blob/main/specs/extensions/http-message-signatures.md and https://github.com/x402-foundation/x402/blob/main/specs/extensions/sign-in-with-x.md |
| `a2a-x402` v0.1 & v0.2 specs + AP2 demo (Embedded `CartMandate`/`PaymentMandate`, v1 payload skew, zero `IntentMandate` refs in v0.2, LLM key-warning wording change) | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.1/spec.md , https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2/spec.md , https://github.com/google-agentic-commerce/a2a-x402/blob/main/python/examples/ap2-demo/README.md |
| AP2 `v0.2.0` mandate replacement (`mandate.checkout(.open).1`, `mandate.payment(.open).1`) | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/blob/v0.2.0/docs/ap2/specification.md |
| Card Acceptance & Identity WG charters (`2026-12-08`) | `Verified (primary spec/repo)` | https://github.com/x402-foundation/wg-card-acceptance/blob/main/charter.md and https://github.com/x402-foundation/wg-identity/blob/main/charter.md |
| Referenced external standards (HTTP 402, RFC 9421, EIP-3009, ERC-7710, ERC-7715, Permit2 deployments, Solana payment-channels) | `Verified (primary spec/repo)` | https://www.rfc-editor.org/rfc/rfc9110#section-15.5.3 , https://www.rfc-editor.org/rfc/rfc9421 , https://eips.ethereum.org/EIPS/eip-3009 , https://eips.ethereum.org/EIPS/eip-7710 , https://eips.ethereum.org/EIPS/eip-7715 , https://developers.uniswap.org/docs/protocols/v4/deployments , https://github.com/solana-foundation/payment-channels |
| Cloudflare + Coinbase x402 Foundation intent (`2025-09-23`) | `Verified (secondary/blog)` | https://blog.cloudflare.com/x402/ |
| Linux Foundation announcements (`2026-04-02` launch plan, `2026-07-14` operational launch & 40 members, `2026-10-01` ED Michael Hursta & >50 members) | `Verified (secondary/blog)` | https://www.linuxfoundation.org/press/linux-foundation-is-launching-the-x402-foundation-and-welcoming-the-contribution-of-the-x402-protocol , https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications , https://www.linuxfoundation.org/press/linux-foundation-appoints-michael-hursta-as-executive-director-of-the-x402-foundation |
| Cloudflare Wallets / Monetization Gateway beta availability & Coinbase CDP launch blog text | `Unverified / Ambiguous` | `coinbase.com` launch URL returned `403` to automated `curl`; Cloudflare product beta details appeared only in secondary search summaries, not fetched from primary product docs. |
| `x402r` third-party escrow/refund protocol contract audits, mainnet deployment addresses, and production dispute guarantees | `Unverified / Ambiguous` | https://x402r.org (`200` landing page fetched; `https://github.com/x402r` returned `404`; contracts/audits not reviewed in-session). |
| `cloudflare/agents` exact file path for MCP x402 adapter | `Unverified / Ambiguous` | Link referenced in `transports-v2/mcp.md` (`https://github.com/cloudflare/agents/blob/main/packages/agents/src/mcp/x402.ts`) returned `404` when checked in-session; cause not isolated. |
| Full wire internals of `batch-settlement` EVM/SVM (`scheme_batch_settlement_evm.md`, `scheme_batch_settlement_svm.md`) & 18 other `exact` non-EVM/non-SVM chain bindings | `Unverified / Ambiguous` | Existence confirmed in `x402-foundation/x402` tree and opening summaries read for EVM/SVM batch-settlement; full cryptographic/replay specs not audited in-session. |
| x402 ecosystem transaction volume / live adoption metrics | `Unverified / Ambiguous` | Not cited in this report because primary on-chain telemetry was not queried in-session. |
