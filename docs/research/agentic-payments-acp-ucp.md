# Agentic Payments Research: Stripe/OpenAI ACP & Google/Shopify UCP

> **Snapshot date:** December 23, 2026
> **Scope:** Primary-spec analysis of (a) the **Agentic Commerce Protocol (ACP)** (OpenAI, Stripe, Meta) and Stripe's **Shared Payment Token (SPT)** implementation, and (b) the **Universal Commerce Protocol (UCP)** (Google, Shopify, Stripe, and partners), including spend-guardrail and dispute/audit-logging gaps.
> **Epistemic conventions:** Claims follow the verification tags in Section 6 (`Verified (primary spec/repo)`, `Verified (secondary/blog)`, or `Unverified / Ambiguous`). Spec facts are separated from architectural inference; third-party business outcomes without direct primary telemetry are not stated as proven causes.

---

## Executive Summary

By December 2026, **ACP** and **UCP** have converged on a similar high-level commerce boundary — **the merchant remains the Merchant of Record (MoR)**, checkout state is modeled as an explicit REST/MCP session lifecycle, and post-purchase state syncs via signed `Order` snapshots containing an `adjustments[]` array that records `refund`, `return`, `credit`, and `dispute` events. However, their protocol architectures and ecosystem momentum diverge sharply:

- **ACP** (`agentic-commerce-protocol/agentic-commerce-protocol`, latest dated spec **`2026-04-17`**, last commit pushed `2026-07-18`, Apache-2.0, maintained by OpenAI, Stripe, and Meta) is a lean, checkout-centric specification paired with Stripe's proprietary SPT APIs (`SharedPaymentGrantedToken` in public preview `2026-09-30.preview`; `SharedPaymentIssuedToken` / Agentic Tokens in private preview `2026-12-16.preview`). On OpenAI's consumer surface, developer documentation (`developers.openai.com/commerce`) now emphasizes product feeds for discovery, plugins/cloud browser actions, and **ChatGPT Wallet** with `User-Signals` risk headers rather than the September 2025 native Instant Checkout specs.
- **UCP** (`Universal-Commerce-Protocol/ucp`, latest dated release **`v2026-08-25`**, pushed `2026-12-22`, Apache-2.0, 8 active repositories across SDKs, conformance, schema validation, and governance) is a broader, multi-vertical, transport-agnostic commerce stack covering `shopping`, `common`, `food` (draft Nov 12, 2026), and `lodging` (draft Sep 25, 2026), with native **RFC 9421** HTTP Message Signatures, **OAuth 2.0 Identity Linking**, **AP2 Mandates** (`dev.ucp.common.payment.ap2_mandate`), and an **N-to-N Payment Handler** model (`com.google.pay`, `dev.shopify.shop_pay`, Stripe Payments handler). **Stripe joined the UCP Governing Council on April 28, 2026** alongside founding permanent members Google and Shopify.
- **Neither protocol natively solves cross-merchant spend governance or end-to-end agent-intent dispute auditing.** Both constrain individual transactions (ACP `Allowance` / SPT `usage_limits`, or UCP+AP2 `checkout_mandate` + `payment_mandate` hashes), and neither references **x402** in its checked core spec documents. Neither defines a standardized, tamper-evident chain linking user prompt, agent policy evaluation, tool-call reasoning, cart/SKU confirmation, and chargeback-ready evidence packet.

---

## 1. Agentic Commerce Protocol (ACP) — OpenAI, Stripe, Meta

### 1.1 Repository, Governance, and Release Status

- **Canonical repository:** `https://github.com/agentic-commerce-protocol/agentic-commerce-protocol` (`Apache-2.0`, 1,621 stars, last pushed `2026-07-18T04:51:51Z`, status badge: `Beta`).
- **Lead maintainers & TSC:** `MAINTAINERS.md` lists **OpenAI**, **Stripe**, and **Meta**; `docs/governance.md` assigns TSC Seat 1 (OpenAI), Seat 2 (Stripe), and Seat 3 (Meta, added per `changelog/unreleased/add-meta-tsc-member.md`). OpenAI and Stripe retain Founding Maintainer limited veto authority.
- **Date-based spec snapshots (`spec/<YYYY-MM-DD>/`):**
  - `2025-09-29`: Initial release (checkout, webhook, delegate payment).
  - `2025-12-12`: Fulfillment enhancements.
  - `2026-01-16`: Capability negotiation.
  - `2026-01-30`: Extensions, discounts, payment handlers.
  - **`2026-04-17`** (latest released): Promotes Cart API, Feed API, Enhanced Orders, Delegate Authentication (3DS), MCP/OpenRPC binding, `supported_versions` mismatch error field, and empty `risk_signals` array support (`minItems: 1` removed). `2026-01-30` is marked deprecated in `changelog/2026-04-17.md`.
  - `unreleased/`: Ongoing development (e.g., optional product URL on checkout `Item`, `IntentTrace` examples, `intervention_required` error code docs).
- **Discovery RFC (not yet finalized):** `rfcs/rfc.discovery.md` (`Status: Proposal`, `Version: unreleased`) defines an unauthenticated, cacheable `/.well-known/acp.json` document advertising `protocol.supported_versions`, base URL, `transports` (e.g., `"mcp"`), and seller-level capabilities. It explicitly forbids exposing `merchant_id` on multi-tenant Seller Platforms to prevent merchant enumeration.

### 1.2 Checkout Session REST API Lifecycle (`2026-04-17`)

Defined in `spec/2026-04-17/openapi/openapi.agentic_checkout.yaml` (OpenAPI 3.1.0) and `spec/2026-04-17/json-schema/schema.agentic_checkout.json`:

| Operation | Method & Path | `operationId` | Purpose |
| :--- | :--- | :--- | :--- |
| Create session | `POST /checkout_sessions` | `createCheckoutSession` | Initializes session with items, optional buyer/fulfillment context, and inline `capabilities` negotiation. |
| Retrieve session | `GET /checkout_sessions/{checkout_session_id}` | `getCheckoutSession` | Reads current totals, fulfillment options, messages, links, and status. |
| Update session | `POST /checkout_sessions/{checkout_session_id}` | `updateCheckoutSession` | Mutates items, shipping address, selected fulfillment options, or discounts; recalculates authoritative totals. |
| Complete session | `POST /checkout_sessions/{checkout_session_id}/complete` | `completeCheckoutSession` | Submits `PaymentData` (`handler_id`, `instrument`, optional `billing_address`, `purchase_order_number`, `payment_terms`, `due_date`, `approval_required`) to finalize the order. |
| Cancel session | `POST /checkout_sessions/{checkout_session_id}/cancel` | `cancelCheckoutSession` | Cancels an active session; optionally accepts `intent_trace` (`reason_code`, `trace_summary`, `metadata`) per `rfcs/rfc.intent_traces.md` (`Status: Proposal`). |

- **Session `status` enum (`CheckoutSessionBase`):** `incomplete`, `not_ready_for_payment`, `requires_escalation`, `authentication_required`, `ready_for_payment`, `pending_approval`, `complete_in_progress`, `completed`, `canceled`, `in_progress`, `expired`.
- **Key HTTP headers & security:**
  - `Authorization: Bearer <api_key>` (`bearerAuth`), `API-Version` (date-based, e.g., `2026-04-17`; version mismatch returns `400` with optional `supported_versions[]`), `Content-Type: application/json`, optional `Request-Id`, `Accept-Language`, `User-Agent`, and `Signature` (webhook/request verification).
  - **`Idempotency-Key`:** Required on all `POST` requests (opaque string, 1–255 chars, UUID v4 recommended), scoped to authenticated identity + endpoint; conflicts return `409 Conflict`.
- **Adjacent `2026-04-17` APIs:**
  - **Cart API** (`openapi.cart.yaml`): `POST /carts`, `GET /carts/{id}`, `PUT /carts/{id}`, `POST /carts/{id}/cancel` for pre-checkout basket building.
  - **Delegate Authentication API** (`openapi.delegate_authentication.yaml`): `POST /delegate_authentication`, `POST /delegate_authentication/{authentication_session_id}/authenticate`, `GET /delegate_authentication/{authentication_session_id}` for 3DS fingerprinting and challenge outcomes (cryptogram/ECI), with client callback hooks.
  - **MCP Binding** (`docs/mcp-binding.md`, `openrpc.agentic_checkout.json`): Additive JSON-RPC 2.0 over Streamable HTTP (`/mcp`) mapping the 5 checkout operations to MCP **Tools** (`create_checkout_session`, `get_checkout_session`, `update_checkout_session`, `complete_checkout_session`, `cancel_checkout_session`) with `{ meta, id, payload }` arguments.
  - **Payment Handlers RFC** (`rfcs/rfc.payment_handlers.md`, `Version: 2026-01-22`, `Status: Draft`): Replaces flat `payment_methods` arrays with per-session handler declarations specifying PSP identification, credential schemas, PCI requirements, and whether `delegate_payment` is required, recommended, or optional.

### 1.3 Delegated Payment API & Stripe Shared Payment Token (SPT) Specification

It is critical to separate **three distinct layers** that secondary blogs frequently conflate:

#### A. ACP `delegate_payment` Spec (`spec/2026-04-17/openapi/openapi.delegate_payment.yaml`)
A single endpoint (`POST /agentic_commerce/delegate_payment`) that tokenizes a card credential (`PaymentMethodCard`: `type: "card"`, `card_number_type: "fpan" | "network_token"`, `number`, expiry, optional CVC, `checks_performed`, `display_*`) into a vault token (`vt_...`, HTTP `201 Created`) constrained by an `Allowance` object (`additionalProperties: false`, all 6 fields required):

| `Allowance` Field | Type / Constraint | Semantics |
| :--- | :--- | :--- |
| `reason` | enum `["one_time"]` | Currently only `one_time` is supported in both `2026-04-17` and `unreleased`. |
| `max_amount` | integer (minor units) | Hard cap for the charge (e.g., `100000` for `$1,000.00`). |
| `currency` | `^[a-z]{3}$` | Lowercase ISO-4217 currency code (e.g., `usd`). |
| `checkout_session_id` | string | Binds the token to one checkout session ID. |
| `merchant_id` | string (max 256) | Binds the token to one merchant ID. |
| `expires_at` | RFC 3339 / ISO 8601 `date-time` | Hard expiration timestamp. |

Also carries `risk_signals[]` (currently only `type: "card_testing"`, `score`, `action: "blocked" | "manual_review" | "authorized"`; `minItems: 1` was removed in `2026-04-17`), optional `billing_address`, and required `metadata` (`map<string, string>`). `Idempotency-Key` and `API-Version` are required headers; `Signature` and `Timestamp` are recommended.

#### B. Stripe Seller-Facing `SharedPaymentGrantedToken` (`Stripe-Version: 2026-09-30.preview`, Public Preview)
Documented at `docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens`. Available to agents, customers, and sellers in the US, Canada, and select European countries (EU/EEA/UK/CH/GI).
- **Scoping:** Granted by an agent to a **specific seller's Stripe profile** (`agent_details.network_business_profile`).
- **Usage limits (`usage_limits`):** `currency`, `max_amount` (smallest currency unit), `expires_at` (Unix timestamp), and optional **`recurring_interval`** (e.g., `"month"`).
- **Single-use vs recurring semantics:**
  - Non-recurring SPTs are passed into a single `PaymentIntent` via `payment_method_data[shared_payment_granted_token]`, which clones the customer's underlying `PaymentMethod`.
  - Recurring SPTs (`usage_limits.recurring_interval` set) are **reused directly across each `PaymentIntent`** (including `off_session=true`); Stripe explicitly rejects `setup_future_usage` and `payment_method_options[card][setup_future_usage]` when an SPT is used.
  - Third-party processor flow (`POST /v1/shared_payment/granted_tokens/{id}/resolve`): **can only be resolved one time**; returns `fpan`, `dpan`, or `agentic_token` (with optional cryptogram `CAVV`/`TAVV`/`DCVV` + `eci`). If the seller has not supplied a PCI Attestation of Compliance (AoC), Stripe encrypts credentials with a public key whose private key the seller cannot access (e.g., held by the processor). Sellers subsequently report capture via `POST /v1/payment_records/report_payment`.
- **Revocation & webhooks:** Stripe states it sends webhook events when a granted SPT is used, resolved, or revoked by the agent, and states `"You can't create a payment with a revoked SPT."` The documented webhook event is `shared_payment.granted_token.deactivated` (covering consumed, resolved, expired, or revoked).
- **Live-mode testing:** Stripe ships `npx @stripe/link-cli` (`spend-request create --credential-type shared_payment_token --network-id ... --request-approval`) to mint one-time SPTs from a personal Link account (also installable as an MCP server).

#### C. Stripe Agent-Facing `SharedPaymentIssuedToken` / Agentic Tokens (`Stripe-Version: 2026-12-16.preview`, Private Preview)
Documented at `docs.stripe.com/agentic-commerce/concepts/agentic-tokens`. Integrates **Visa Intelligent Commerce** and **Mastercard Agent Pay** (the SPT overview also references **American Express ACE Kit**).
- **Scoping difference:** Unlike merchant-bound `GrantedToken`s, an **agentic token is bound to the agent platform's Token Requestor ID (TRID)**, not a specific merchant. Callers pass `payment_method` or Stripe Issuing `issuing_card`, plus `seller_details` (`name`, `url`, `line_items[].product_name`), `customer_details` (`email`, `preferred_language`, `address[country]`), `device_details` (`ip_address`, `user_agent`, `device_id`, screen size, app name, device type/brand/model), and `usage_limits` (`currency`, `max_amount`, `expires_at`).
- **Multi-resolve & single-use cryptograms:** Agents call `POST /v1/shared_payment/issued_tokens/{id}/resolve` with `amount_reserved`. **The same SPT can be resolved more than once** across purchases under the same mandate until cumulative reserved amounts reach `max_amount`, returning a **single-use cryptogram** (example shown: `type: "DTVV"`) on each resolve.
- **Lifecycle states:** `active`, `requires_action` (e.g., `redirect_to_url` for card-network identity verification step-up), `deactivated` (terminal, with `deactivated_reason`).
- **Revocation boundary:** Calling `POST /v1/shared_payment/issued_tokens/{id}/revoke` (`Stripe-Version: 2026-12-16.preview`) stops **future** credential resolution only. Stripe's doc states verbatim: *"Revocation doesn’t cancel credentials already returned or revoke the underlying agentic token for the card. Don’t treat a successful revoke as confirmation that outstanding payment credentials are unusable."*

### 1.4 Product Feed Specifications

Two distinct feed mechanisms exist in the ACP/OpenAI ecosystem:

1. **ACP Feed API (`spec/2026-04-17/openapi/openapi.feed.yaml`, `rfcs/rfc.product_feeds.md`):** A **push** model hosted by *Agents* and called by *Merchants* (replacing agent pull scraping):
   - `POST /feeds` (create feed metadata), `GET /feeds/{id}` (read metadata), `GET /feeds/{id}/products` (full snapshot read), `PATCH /feeds/{id}/products` (partial upsert by `Product.id`).
   - File ingestion uses `metadata.json` (`FeedMetadata`) and `products.jsonl` (one `Product` per line) performing **full replacement** of the product set.
   - `schema.feed.json` defines `Product`, `Variant`, `Price`, `UnitPrice`, `Measure`, `Availability`, `Barcode`, `Category`, `Condition`, `Media`, `Seller`, etc.
   - The RFC states explicitly: *"Feeds do not authorize a purchase."* Checkout remains authoritative for price and availability.
2. **OpenAI ChatGPT File-Upload Product Feed (`developers.openai.com/commerce/specs/file-upload/products`):**
   - Separate **Stable** and **Draft** views (Stable is supported for production file uploads).
   - One row per purchasable item or variant; starts with 9 required fields in *Basic product data* plus `target_countries` in *Geo tagging*, with separate additional requirements for **Ads** and **checkout** integrations.

### 1.5 Merchant-of-Record Model & Order Webhooks

- **Merchant of Record (MoR):** Per `agenticcommerce.dev`, businesses remain the MoR and retain customer relationships, merchandising control, and fulfillment; AI agents embed commerce without becoming the MoR. Per `developers.openai.com/commerce/guides/accept-payments`, the business handles *"the order, fulfillment, customer support, and fraud decisions."*
- **Order Webhooks (`spec/2026-04-17/openapi/openapi.agentic_checkout_webhook.yaml`):**
  - Direction: **Merchant → Agent** (`POST /agentic_checkout/webhooks/order_events`).
  - **Authentication & replay protection:** Required `Merchant-Signature` header matching `^t=\d+,v1=[a-fA-F0-9]{64}$`, computed as `HMAC-SHA256(timestamp + "." + raw_body, shared_secret)`. Receivers must return `401` if missing, malformed, out of window (recommended tolerance: **300 seconds**), or invalid. Optional `Request-Id` and `Timestamp` headers.
  - **Payload:** Event `type` (`order_create` or `order_update`) carrying the **full `Order` object** (not incremental deltas), composed via `$ref` from `schema.agentic_checkout.json`: `id`, `checkout_session_id`, `permalink_url`, `status`, `line_items` (3-field `quantity`: immutable `ordered`, mutable `current`, monotonic `fulfilled`), `fulfillments[]` (shipping/pickup/digital + append-only events), `totals[]`, and **`adjustments[]`**.
  - **Migration note in `2026-04-17`:** The legacy `refunds[]` field was **removed** in favor of `adjustments[]`, which uses extensible string types including `refund` (full or partial distinguished by amount), `credit` (replacing `store_credit`), `return`, `exchange`, `price_adjustment`, `cancellation`, and **`dispute`** (*"`'dispute'` covers chargebacks"*).

### 1.6 ChatGPT Instant Checkout Integration & 2026 Evolution

- **Launch (September 29, 2025):** OpenAI announced Instant Checkout in ChatGPT (`openai.com/index/buy-it-in-chatgpt/`, confirmed via `stripe.com/blog/developing-an-open-standard-for-agentic-commerce` dated `2025-09-29`), debuting with US Etsy sellers and announcing Shopify merchant plans on top of ACP.
- **Observed December 2026 state of OpenAI's official developer portal:**
  - `developers.openai.com/commerce` now directs merchants to: (1) submit a retail product feed for discovery, and (2) ensure ChatGPT's cloud browser can reach existing websites or build a plugin for supported purchases/bookings.
  - Former spec URLs (`/commerce/specs/checkout`, `/commerce/specs/payment`, `/commerce/guides/key-concepts`) **redirect to `/commerce/guides/accept-payments`**, which describes **ChatGPT Wallet** working out of the box with merchants' existing web checkout pages and payment forms, plus rolling out the proposed IETF **`User-Signals`** HTTP header (`asn`, `ip-country`, `ip-prefix`, `user-agent`, plus proposed `ip`, `locale`, `tz`) so merchant fraud engines do not falsely block ChatGPT's cloud browser.
- **March 2026 strategy shift (secondary reporting caveat):** Multiple trade outlets surfaced via search (including *TechCrunch*, *The Information*, *Search Engine Land*, and *Digital Commerce 360*) reported in March 2026 that OpenAI retreated from native inline ChatGPT Instant Checkout toward discovery, ChatGPT apps/plugins, and merchant-hosted checkout. Because those press URLs returned HTTP `403` to automated fetching in this session, their specific operational metrics (e.g., exact counts of live Shopify stores or conversion percentages) are tagged `Verified (secondary/blog)` / `Unverified / Ambiguous` and **not** cited as primary fact.

---

## 2. Universal Commerce Protocol (UCP) — Google, Shopify & Ecosystem

### 2.1 Repository Ecosystem, Governance, and Release Cadence

- **Canonical GitHub organization:** `Universal-Commerce-Protocol` (8 public repos, all **Apache-2.0**):
  - `ucp` (spec & docs, 3,572 stars, pushed `2026-12-22T21:16:14Z`)
  - `python-sdk` (90 stars, pushed `2026-12-22`)
  - `js-sdk` (50 stars, pushed `2026-12-22`)
  - `samples` (244 stars, pushed `2026-12-15`)
  - `conformance` (29 stars, pushed `2026-12-21`)
  - `ucp-schema` (13 stars, pushed `2026-12-23`)
  - `meeting-minutes` and `.github` (pushed `2026-12-23`)
- **Governance milestones (`docs/documentation/announcements.md`):**
  - Announced **January 11, 2026** by Google and Shopify (`developers.googleblog.com/under-the-hood-universal-commerce-protocol-ucp/`, `blog.google/...`, `shopify.engineering/ucp`).
  - **April 24, 2026:** Tech Council expanded to 16 seats (adding e.g. Amazon and Meta representatives).
  - **April 28, 2026:** **Stripe joined the UCP Governing Council** alongside permanent members Google and Shopify (with two additional elected open seats added).
  - **Vertical Technical Councils (2026):** Food TC (July 16), Lodging TC (August 11 — Amadeus, Booking.com, Expedia, Google, Hilton, Marriott, Trip.com), Payments TC (September 2), and nominations opened November 13, 2026 for **B2B Procurement TC** and **Local Services TC**.
- **Protocol releases (GitHub tags verified HTTP 200):** `v2026-01-11`, `v2026-01-23`, `v2026-04-08`, and **`v2026-08-25`** (multi-vertical refactoring, 3DS2 payment security improvements, structured request constraints, independent capability versioning, grocery readiness). Draft vertical specs released: Lodging Booking (`2026-09-25`) and Food Checkout (`2026-11-12`).
- **Versioning model (`docs/versioning.md`):** Date-based `YYYY-MM-DD` release branches (`release/YYYY-MM-DD`) and tags; `ucp.dev/latest` tracks the current published snapshot. Strict **exact-version intersection** applies to core capabilities matching `ucp.version`; third-party extensions version independently via `requires`.

### 2.2 Discovery Manifest (`/.well-known/ucp`) & Namespace Governance

- **Unauthenticated Business Profile (`/.well-known/ucp`):** Advertises:
  - `ucp.version`: Target protocol release date (e.g., `2026-08-25`).
  - `ucp.services`: Service endpoints per transport (e.g., `dev.ucp.shopping` with `rest`, `mcp`, `a2a`, or embedded bindings).
  - `ucp.capabilities`: Core capabilities and extensions (with `version`, `spec`, `schema`, optional `extends`, and optional `config`).
  - `ucp.payment_handlers`: Supported payment handlers and configurations.
  - `keys[]`: Public keys in **JWK** format (`RFC 7517` + `RFC 8037` for Ed25519) for verifying detached JWS and HTTP Message Signatures.
- **Reverse-domain naming (`{reverse-domain}.{service}.{capability}`):** Encodes governance authority directly in domain ownership (e.g., `dev.ucp.shopping.checkout`, `dev.ucp.common.identity_linking`, `dev.ucp.lodging.booking`, `com.example.payments.installments`), avoiding a centralized registry.
- **Platform profile:** Platforms pass their profile URI in the `UCP-Agent` header (e.g., `UCP-Agent: profile="https://agent.example/.../shopping-agent.json"`). Businesses fetch it (returning `422` if malformed, `424` if fetch fails) and compute the **Capability Intersection**.

### 2.3 Core Capabilities & Extensions

#### Core Capabilities
| Capability Identifier | Role & Key Semantics |
| :--- | :--- |
| `dev.ucp.shopping.checkout` | Full checkout lifecycle with states `incomplete`, `requires_escalation`, `ready_for_complete`, `complete_in_progress`, `completed`, `canceled`. Merchant remains **MoR** and does not need PCI DSS compliance for card payments via tokenized handlers. |
| `dev.ucp.common.identity_linking` | **OAuth 2.0 (`RFC 6749`)** authorization with **PKCE (`RFC 7636`)**, **OAuth 2.0 Authorization Server Metadata (`RFC 8414`)**, token **revocation**, and optional chaining from trusted external IdPs declared in `config.providers`. Enables loyalty, saved addresses, saved display-safe payment references, and order history; optional for public/agent-authenticated flows. |
| `dev.ucp.shopping.order` | Confirmed transaction record containing **Line Items** (`original`, `total`, `fulfilled` supporting scaled units/increments, e.g., weight), **Fulfillment** (expectations + append-only event log), and **Adjustments** (`refund`, `return`, `credit`, `price_adjustment`, `dispute`, `cancellation`; append-only ledger preferred, in-place mutation permitted if unsupported). Updates delivered via **Order Event Webhooks** (`POST` to platform's configured webhook URL) using **Standard Webhooks** headers (`Webhook-Timestamp`, `Webhook-Id`) signed with **RFC 9421**. |
| Adjacent verticals & utilities | `dev.ucp.shopping.cart`, `dev.ucp.shopping.catalog` (`lookup`/`search`/`feed`), `dev.ucp.common.ask`, `dev.ucp.common.location`, `dev.ucp.food.checkout` (draft), `dev.ucp.lodging.booking` (draft). |

#### Key Extensions
- **Fulfillment** (`dev.ucp.shopping.fulfillment`): Shipping/pickup/local delivery composition (optional so digital goods omit fulfillment).
- **Discount** (`dev.ucp.shopping.discount`): Promo/coupon and discount allocations extending `cart` and `checkout`.
- **Buyer Consent** (`docs/specification/shopping/extensions/buyer-consent.md`): Communicates granular consent preferences under the `dev.ucp.consent.*` namespace (e.g., `dev.ucp.consent.analytics`, `dev.ucp.consent.marketing`, `dev.ucp.consent.marketing.email`, `dev.ucp.consent.marketing.sms`).
- **Loyalty & Terms:** `dev.ucp.common.loyalty`, `return-policy`, `purchase-options` (one-time vs subscriptions, referencing `dev.ucp.common.payment.split_payments` and `dev.ucp.common.payment.terms`).
- **Payment Extensions (`docs/specification/payment/extensions/`):** `ap2-mandates.md` (`dev.ucp.common.payment.ap2_mandate`), `authentication.md`, `split-payments.md`, `terms.md`, `actions/three-ds-challenge.md`, `actions/device-data-collection.md`.

### 2.4 Transport Bindings & Message Signing

UCP decouples business semantics from transport envelopes across **four** documented bindings for `dev.ucp.shopping.checkout`:

| Binding | Spec File | Mechanism & Key Headers / Artifacts |
| :--- | :--- | :--- |
| **REST** | `shopping/checkout/rest.md` | `POST /checkout-sessions`, `GET /checkout-sessions/{id}`, `PUT /checkout-sessions/{id}`, `POST /checkout-sessions/{id}/complete`, `POST /checkout-sessions/{id}/cancel`. Headers: `UCP-Agent`, `Idempotency-Key`, `Signature-Input`, `Signature`, conditional `Content-Digest` (`RFC 9530`). |
| **MCP** | `shopping/checkout/mcp.md` | OpenRPC-defined MCP tools: `create_checkout`, `get_checkout`, `update_checkout`, `complete_checkout`, `cancel_checkout`. Request signing required for `complete_checkout` and `cancel_checkout`; response signing for order confirmation. |
| **A2A** | `shopping/checkout/a2a.md` | Advertises `endpoint` pointing to `/.well-known/agent-card.json`. Uses `UCP-Agent` and `X-A2A-Extensions` headers for structured inter-agent commerce payloads. |
| **Embedded Checkout (ECP / EP)** | `shopping/checkout/embedded.md` | Iframe/webview binding inspired by the **W3C Payment Request API** (`continue_url`, `ec.start` notification), keeping checkout UI business-controlled while optionally delegating address/payment selection back to the host. |

- **Transport-layer Message Signatures (`docs/specification/signatures.md`):** Uses **RFC 9421** (HTTP Message Signatures) + **RFC 9530** (`Content-Digest`, SHA-256 over raw bytes) across HTTP transports. Baseline mandatory verification algorithm is **`ES256`**; additional algorithms are open/counterparty-negotiated using JWK (`RFC 7517` + `RFC 8037`).

### 2.5 Payment Handler Model & Interoperability (AP2, Google Pay, Shop Pay, Stripe)

UCP's `payment/guide.md` defines an **N-to-N Payment Handler** pattern separating *Business*, *Platform/Agent*, and *Tokenizer/Wallet Provider*. Reference patterns include `platform_tokenizer`, `processor_tokenizer`, and `encrypted_credential`.

- **`com.google.pay` (Google Pay handler):** Documented at `developers.google.com/pay/api/universal-commerce-protocol/google-pay-payment-handler`. Declared in `payment_handlers` with `api_version: 2`, `api_version_minor: 0`, `environment`, `merchant_info`, and `allowed_payment_methods` (`CARD`/`EWALLET`). Supports `PAYMENT_GATEWAY` (encrypted payload forwarded to PSP) and PCI DSS Level 1 `DIRECT` processing.
- **`dev.shopify.shop_pay` (Shop Pay handler):** Documented at `shopify.dev/docs/agents/carts-and-checkout/shop-pay-handler`. Acquires a single-use **Shop Token** either via the embedded *Shop Pay Element* or via *identity-linked payment tokens*, keeping raw PANs out of agent scope.
- **Stripe Payments handler for UCP:** Documented at `docs.stripe.com/agentic-commerce/protocols/ucp`. Accepts card and Apple Pay credentials for UCP checkouts processed by Stripe, alongside **Catalog Feed Discovery for UCP** via the Stripe directory.
- **AP2 Mandates Extension (`dev.ucp.common.payment.ap2_mandate`):**
  - Extends `dev.ucp.shopping.checkout` and activates **Security Locking** once negotiated (neither party may fall back to unsigned checkout).
  - **`ap2.merchant_authorization`:** Detached content JWS (`<header>..<signature>`, RFC 7515 Appendix F) signed by the business over the **JCS-canonicalized (`RFC 8785`)** checkout payload with the `ap2` field excluded (covering all other fields, including `ucp` metadata).
  - **`ap2.checkout_mandate`:** **SD-JWT+kb** (Selective Disclosure JWT with Key Binding) submitted by the platform on `complete`, containing the full checkout response **including** `ap2.merchant_authorization` (nested signature binding).
  - **`payment_mandate`:** **SD-JWT+kb** placed in `payment.instruments[*].credential.token`, binding payment authorization to the hashed checkout state.
  - **Known spec inconsistency (`google-agentic-commerce/AP2#268`):** UCP's `ap2-mandates.md` explicitly flags an internal inconsistency in **AP2 v0.2** — `specification.md` mandates non-deterministic ECDSA (`ES256`/`ES384`/`ES512`) while Security & Privacy considerations state an entropy rule satisfied by any algorithm (including `Ed25519`) given unique session IDs, complicating dual-key reuse with Web Bot Auth (WBA).
- **x402 interoperability:** Direct string inspection of ACP (`rfc.agentic_checkout.md`, `rfc.delegate_payment.md`, `rfc.orders.md`) and UCP (`docs/specification/overview/index.md`, `docs/documentation/ucp-and-ap2.md`, `docs/specification/payment/guide.md`, `docs/specification/shopping/checkout/index.md`) returned **0 mentions of `x402`**. *Architectural inference (not in spec):* Because both protocols abstract PSP settlement behind modular Payment Handlers, an implementer could theoretically wrap an x402 stablecoin rail inside a custom handler identifier (e.g., reverse-domain UCP handler), but no official x402 binding exists in either repo today.

---

## 3. Side-by-Side Technical Comparison: ACP vs UCP (and AP2 / x402)

| Dimension | ACP (`2026-04-17`) + Stripe SPT | UCP (`v2026-08-25` / main Dec 2026) | Relationship to AP2 & x402 |
| :--- | :--- | :--- | :--- |
| **Primary Stewards** | OpenAI, Stripe, Meta (`Apache-2.0`, 1 repo) | Google, Shopify, Stripe + 16-seat Tech Council & vertical TCs (`Apache-2.0`, 8 repos) | **AP2** is Google-led trust/mandate layer; **x402** is HTTP 402 crypto/stablecoin payment rail (separate worker reports). |
| **Discovery** | `/.well-known/acp.json` (`Proposal` / unreleased); inline `capabilities` negotiation on session create | `/.well-known/ucp` (normative); reverse-domain namespace; `UCP-Agent` profile URI + exact-version intersection | UCP discovers `dev.ucp.common.payment.ap2_mandate` in `/.well-known/ucp`. Neither discovers x402. |
| **Vertical Scope** | Retail checkout, cart, feed, 3DS auth | `common`, `shopping`, `food` (draft), `lodging` (draft); B2B Procurement & Local Services TCs forming | AP2 applies across commerce flows; x402 targets API/resource micropayments and HTTP endpoints. |
| **Checkout Endpoints** | `POST /checkout_sessions`, `GET`/`POST /checkout_sessions/{id}`, `/complete`, `/cancel` | `POST /checkout-sessions`, `GET`/`PUT /checkout-sessions/{id}`, `/complete`, `/cancel` | AP2 wraps UCP `checkout` responses and `/complete` requests. |
| **Transports** | REST + MCP (`openrpc.agentic_checkout.json`) | REST + MCP + A2A + Embedded Checkout (ECP/EP) | AP2 rides inside UCP payloads; x402 uses HTTP `402 Payment Required` headers/challenge. |
| **Message Security** | Bearer API Key + `Idempotency-Key` + HMAC `Merchant-Signature` (webhooks); optional `Signature`/`Timestamp` on delegate | **RFC 9421** HTTP Message Signatures + **RFC 9530** `Content-Digest` + JWK (`ES256` baseline) | AP2 adds durable **JCS (`RFC 8785`)** detached JWS + **SD-JWT+kb** mandates. |
| **Identity Linking** | `delegate_authentication` (3DS challenge/fingerprint); no OAuth 2.0 capability spec in `2026-04-17` OpenAPI (Stripe doc notes OAuth 2.0 in overview) | Normative `dev.ucp.common.identity_linking` (OAuth 2.0, PKCE, RFC 8414, revocation, external IdP chaining) | AP2 binds user identity/key-binding inside SD-JWT+kb credentials. |
| **Payment Credential** | `vt_...` (`delegate_payment`), Stripe `GrantedToken` (`2026-09-30.preview`), Stripe `IssuedToken`/Agentic Token (`2026-12-16.preview`) | N-to-N Payment Handlers: `com.google.pay`, `dev.shopify.shop_pay`, Stripe Payments handler, custom tokenizers | **UCP natively integrates AP2** (`payment_mandate`); **ACP has 0 AP2 mentions** in checked core RFCs. **0 x402 mentions** in either. |
| **Merchant of Record** | Business (Merchant) | Business (Merchant) | Same under AP2; x402 transfers bearer-like on-chain value without card-network MoR chargeback rails. |
| **Order & Webhook Sync** | Merchant → Agent `POST /agentic_checkout/webhooks/order_events` (`Merchant-Signature` HMAC-SHA256, 300s window), `Order` + `adjustments[]` | Business → Platform configured webhook URL (Standard Webhooks headers + **RFC 9421**), `Order` + `adjustments[]` | Neither standardizes dispute evidence packet exchange back to PSPs/issuers. |
| **Product Feed** | Push API (`POST /feeds`, `PATCH /feeds/{id}/products`, `products.jsonl`) + OpenAI file upload schema | `dev.ucp.shopping.catalog` (`lookup`/`search`/`feed`) + Merchant Center / Stripe Directory feed discovery | Orthogonal to AP2 and x402. |

### Protocol & Payment Layer Diagram

```mermaid
flowchart TB
    User["Buyer / Principal (User Consent)"] --> Agent["AI Agent / Platform"]

    subgraph ACP_Layer["ACP Stack (OpenAI / Stripe / Meta)"]
        ACP_Disc["Discovery RFC: /.well-known/acp.json (Proposal)"]
        ACP_Sess["Checkout API (POST /checkout_sessions, MCP)"]
        ACP_Feed["Push Feed API (/feeds) + OpenAI File Upload"]
        ACP_SPT["Delegate Payment (vt_...) & Stripe SPTs"]
        ACP_Ord["Order Webhook (HMAC-SHA256 Merchant-Signature)"]
    end

    subgraph UCP_Layer["UCP Stack (Google / Shopify / Stripe)"]
        UCP_Disc["Discovery: /.well-known/ucp + JWK keys"]
        UCP_Trans["Transports: REST / MCP / A2A / Embedded (ECP)"]
        UCP_ID["Identity Linking (OAuth 2.0 + PKCE + RFC 8414)"]
        UCP_AP2["AP2 Extension (Detached JWS + SD-JWT+kb Mandates)"]
        UCP_PH["Payment Handlers (com.google.pay, shop_pay, Stripe)"]
        UCP_Ord["Order Webhook (Standard Webhooks + RFC 9421)"]
    end

    subgraph Rails["Settlement & Trust Layers"]
        Card["Card Networks (Visa VIC / Mastercard Agent Pay / Amex ACE)"]
        AP2Core["AP2 Core Spec (VDCs / Mandates)"]
        X402["x402 (HTTP 402 Stablecoin Rail - NOT referenced in ACP/UCP)"]
    end

    Agent --> ACP_Sess
    Agent --> UCP_Trans
    ACP_Feed -. "Catalog context only" .-> Agent
    UCP_Disc -. "Capability intersection" .-> Agent
    UCP_ID -. "Optional auth" .-> UCP_Trans
    ACP_Sess --> ACP_SPT --> Card
    ACP_Ord --> Agent
    UCP_Trans --> UCP_AP2 --> AP2Core
    UCP_Trans --> UCP_PH --> Card
    UCP_Ord --> Agent
    X402 -. "Hypothetical custom handler only (no native spec)" .-> UCP_PH
```

---

## 4. Spend Guardrails Analysis

Both protocols intentionally treat **payment authorization scoping** as a per-checkout or per-token boundary rather than a full enterprise/consumer spend-governance system:

| Guardrail Dimension | ACP + Stripe SPT | UCP (Core & +AP2) | Gap Severity |
| :--- | :--- | :--- | :--- |
| **Per-transaction amount cap** | **Strong:** ACP `Allowance.max_amount` + `currency`; Stripe `usage_limits[max_amount]` + `currency`. | **Strong (with AP2):** `payment_mandate` binds to hashed `checkout` totals (`JCS`). Core UCP without AP2 relies on handler-level tokenization (e.g., Shop Pay / Google Pay). | **Low** (single checkout) |
| **Merchant / seller binding** | **Split:** ACP `Allowance` and Stripe `GrantedToken` bind to **one** `merchant_id` / `network_business_profile`. Stripe `IssuedToken` (Agentic Token) binds to the **agent TRID**, passing `seller_details` for network mandate context rather than hard single-merchant locking. | **Strong (with AP2):** `merchant_authorization` + `checkout_mandate` bind to the specific business's `keys[]` and checkout `id`. | **Medium** (TRID tokens span sellers if re-resolved) |
| **Single-use vs multi-use** | ACP `Allowance.reason` is strictly `one_time`; Stripe `GrantedToken` `/resolve` is **single-use** (unless `recurring_interval` is set for PaymentIntent reuse). Stripe `IssuedToken` allows **multiple resolves** up to `max_amount` using per-resolve single-use cryptograms. | Handler-dependent (`dev.shopify.shop_pay` issues single-use Shop Tokens; AP2 mandates bind to one checkout `id`). | **Medium** (multi-resolve requires stateful reserve tracking) |
| **Cross-merchant aggregate budgets** | **Missing.** No protocol object tracks cumulative spend across merchants, sessions, or payment rails (e.g., "$200/day across Etsy + Target + travel"). | **Missing.** UCP specifies checkout/order primitives, not a cross-business buyer budget ledger. | **Critical** |
| **Rolling velocity controls** | **Missing** in ACP/UCP specs. Stripe `risk_signals` only defines `card_testing` (`score`, `action`); `usage_limits.recurring_interval` handles billing cadence, not agent spend velocity (tx/hour, rolling 24h cap, spike circuit breaker). | **Missing.** `429 Too Many Requests` throttles API calls, not dollar velocity across sessions or handlers. | **Critical** |
| **Multi-agent delegation & attenuation** | **Missing.** No sub-agent delegation chain or monotonic capability attenuation (e.g., Parent Agent budget `$500` → Research Sub-Agent `$0` → Booking Sub-Agent `$150`). | **Missing.** OAuth 2.0 Identity Linking (`dev.ucp.common.identity_linking`) delegates *platform-to-business* access; it does not standardize *agent-to-sub-agent* spend attenuation. | **Critical** |
| **Autonomous / background spend governance** | **Partial.** Stripe `GrantedToken` supports `off_session=true` with `recurring_interval`, rejecting `setup_future_usage`. No standardized user-policy DSL (category MCC allowlists, SKU allowlists, approval thresholds) exists in ACP. | **Partial.** `dev.ucp.shopping.checkout` supports `"with or without human intervention"`, and AP2 enables pre-signed intent/mandates — yet neither spec defines a merchant-neutral policy engine for standing budgets or autonomous category caps. | **High** |
| **Revocation / kill-switch latency** | **Asymmetric:** Stripe states revoked `GrantedToken`s cannot create new `PaymentIntent`s. However, for `IssuedToken` (`POST /v1/shared_payment/issued_tokens/{id}/revoke`), **revocation stops future resolutions only — it does not cancel credentials already returned or revoke the underlying agentic token for the card**. | OAuth 2.0 supports token revocation, and checkout sessions can be canceled prior to completion, but **no global cross-merchant kill switch** invalidates outstanding payment tokens or AP2 mandates across PSPs in real time. | **High** |

*Note:* The gap between Stripe's `SharedPaymentIssuedToken` multi-resolve behavior (bounded by `max_amount` under an agent TRID) and a buyer's cross-rail budget creates a classic **budget-fragmentation exposure**: issuing separate SPTs across Stripe, Google Pay, Shop Pay, and non-card rails gives no single protocol party visibility into total committed spend.

---

## 5. Dispute & Audit Logging Analysis

### 5.1 Order Lifecycle & Post-Order Record Semantics

Both ACP (`2026-04-17`) and UCP (`v2026-08-25`) converged on remarkably similar `Order` schemas:
- **Full-snapshot webhooks** (not deltas) signed for authenticity/replay defense:
  - ACP: `Merchant-Signature` (`HMAC-SHA256`, shared secret, recommended 300s timestamp window).
  - UCP: Standard Webhooks headers (`Webhook-Timestamp`, `Webhook-Id`) + **RFC 9421** asymmetric HTTP Message Signatures (verifiable against published JWK `keys[]`).
- **3-counter line items** (immutable ordered qty, active/total qty, fulfilled qty) plus append-only fulfillment events.
- **`adjustments[]` array** covering `refund`, `return`, `credit`, `price_adjustment`, `cancellation`, and **`dispute`** (ACP explicitly documents that `'dispute'` covers chargebacks; UCP documents `dispute` as a post-order adjustment example and prefers an append-only ledger while permitting in-place updates for simpler merchants).

### 5.2 Chargeback Liability & Merchant-of-Record Evidence Gaps

- **MoR absorbs dispute operations:** In both ACP and UCP, the merchant remains MoR — responsible for fraud decisions, customer support, refunds, and chargeback representment.
- **No standardized chargeback evidence packet:** Neither ACP nor UCP defines an interoperable schema for compiling or transmitting **agentic dispute evidence** (e.g., to card-network representment portals or Stripe Disputes). When a buyer files *"item not authorized"* or *"item not as described"* after an agent purchase:
  - **ACP** provides `checkout_session_id`, `Order` totals/line items, optional 3DS `authentication_result` (via `delegate_authentication`), and `risk_signals` — plus Stripe's `User-Signals` / `device_details` where Stripe is the processor. It **does not** bind the user's conversational prompt or approval UI screenshot/attestation to the payment token via a merchant-verifiable cryptographic signature.
  - **UCP + AP2** closes the **cart-integrity** gap substantially via **JCS-canonicalized `ap2.merchant_authorization`** + **`ap2.checkout_mandate` (SD-JWT+kb)** + **`payment_mandate`**, giving durable mathematical proof (verifiable months later) that the platform signed the exact offered checkout JSON and payment amount. **Without AP2** (standard UCP checkout using Google Pay / Shop Pay / Stripe handler), that detached-JWS + SD-JWT+kb bundle is absent.
- **Non-repudiation asymmetry on webhooks:** ACP's `Merchant-Signature` uses a **symmetric HMAC shared secret**, which prevents tampering in transit but cannot serve as **independently verifiable third-party proof** in a dispute between merchant and platform (either party holds the secret and could forge payloads). UCP's **RFC 9421 asymmetric signatures** against public JWKs provide stronger third-party verifiability (though key-rotation archival rules for long-tail chargeback windows are not mandated as an immutable dispute-evidence archive).

### 5.3 Missing Standardized Intent, Policy & Reasoning Audit Trail

- **ACP `IntentTrace` is NOT an authorization audit log:** `rfcs/rfc.intent_traces.md` (`Status: Proposal`) attaches an optional `intent_trace` (`reason_code` like `price_sensitivity` or `shipping_cost`, plus `trace_summary`) **only to `POST /checkout_sessions/{id}/cancel`** for abandonment analytics and future bidding/reconsideration offers. There is no equivalent mandatory `intent_trace` for *completed* purchases capturing *why* the agent selected an SKU, which policy rules passed, or what alternative offers were shown to the buyer.
- **Upstream prompt-to-action gap in both ecosystems:** Even UCP+AP2 proves *"the platform signed checkout `chk_abc123` for `$54.00`"* — it does **not** prove *"an uncompromised prompt from the user instructed buying that exact SKU/variant rather than a prompt-injected instruction, stale feed description, or hallucinated constraint"*, nor does it standardize an immutable, privacy-preserving (e.g., hash-committed/redacted) link across:
  1. User instruction / standing mandate policy version
  2. Evaluated spend-guardrail verdict (budget remaining, velocity check, allowlist match)
  3. Agent tool-call trace & product snapshot shown at approval time (noting ACP feeds may lag live checkout)
  4. Cryptographic checkout/payment authorization (`SPT` ID / `vt_...` / `ap2.checkout_mandate` / `payment_mandate`)
  5. Settlement / PSP reference (`PaymentIntent` / `DTVV` / `report_payment`) and post-order `adjustments[]`
- **Refund & partial-capture reconciliation gap:** ACP's `adjustments[]` distinguishes full vs partial refunds only by amount, and UCP allows merchants without adjustment history to mutate entries in place — weakening forensic auditability when partial fulfillments, price adjustments (e.g., variable-weight grocery items), and chargebacks overlap.
- **Ephemeral order data tension:** UCP's `order/index.md` states platforms *"SHOULD treat order data as ephemeral and discard it when no longer needed for active commerce flows"* — good for data minimization, yet directly in tension with retaining durable, dispute-window audit evidence (often 120–180+ days on card rails).

---

## 6. Source Verification Table

| # | Claim / Artifact | Epistemic Status | Verified In-Session URL | Notes |
| :---: | :--- | :--- | :--- | :--- |
| 1 | ACP canonical repo (`Apache-2.0`, 1,621 stars, latest push `2026-07-18`, latest dated spec `2026-04-17`, OpenAI/Stripe/Meta lead maintainers) | `Verified (primary spec/repo)` | https://github.com/agentic-commerce-protocol/agentic-commerce-protocol | Verified via GitHub API & `README.md` / `MAINTAINERS.md` / `docs/governance.md`. |
| 2 | ACP official site (MoR model, REST & MCP compatibility, open standard overview) | `Verified (primary spec/repo)` | https://www.agenticcommerce.dev/ | Returned HTTP 200; confirmed MoR text and Apache-2.0 claim. |
| 3 | ACP Checkout Session OpenAPI (`2026-04-17`): 5 `/checkout_sessions` endpoints, `bearerAuth`, `Idempotency-Key`, `API-Version`, `dispute` = chargebacks in `Adjustment` | `Verified (primary spec/repo)` | https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/spec/2026-04-17/openapi/openapi.agentic_checkout.yaml | Verified directly from raw YAML & `schema.agentic_checkout.json` (`CheckoutSessionBase.status` enum). |
| 4 | ACP Delegate Payment OpenAPI (`2026-04-17`): `POST /agentic_commerce/delegate_payment`, `Allowance` (`one_time`, `max_amount`, `currency`, `checkout_session_id`, `merchant_id`, `expires_at`), `card_testing` risk signal | `Verified (primary spec/repo)` | https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/spec/2026-04-17/openapi/openapi.delegate_payment.yaml | Checked both `spec/2026-04-17/` and `spec/unreleased/` `schema.delegate_payment.json`; both limit `reason` to `["one_time"]`. |
| 5 | ACP Order Webhooks OpenAPI (`2026-04-17`): `POST /agentic_checkout/webhooks/order_events`, `Merchant-Signature` HMAC-SHA256 (`300s`), `adjustments[]` replaces `refunds[]` | `Verified (primary spec/repo)` | https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/spec/2026-04-17/openapi/openapi.agentic_checkout_webhook.yaml | Verified directly from raw YAML. |
| 6 | ACP MCP binding (`openrpc.agentic_checkout.json`, Streamable HTTP `/mcp`, 5 checkout tools, `{meta, id, payload}`) | `Verified (primary spec/repo)` | https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/docs/mcp-binding.md | Verified directly from raw Markdown. |
| 7 | ACP Discovery RFC (`/.well-known/acp.json`, `Status: Proposal`, `Version: unreleased`, forbids `merchant_id` enumeration) | `Verified (primary spec/repo)` | https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/rfcs/rfc.discovery.md | Verified directly from raw Markdown. |
| 8 | ACP Enhanced Orders RFC (`line_items`, 3-counter `quantity`, `fulfillments`, `adjustments`) | `Verified (primary spec/repo)` | https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/rfcs/rfc.orders.md | Verified directly from raw Markdown (`Status: Draft`, `Version: 2026-02-05`, promoted in `2026-04-17`). |
| 9 | ACP Intent Traces RFC (`intent_trace` optional on `POST /cancel` only, `Status: Proposal`) | `Verified (primary spec/repo)` | https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/rfcs/rfc.intent_traces.md | Verified directly from raw Markdown (`Version: 2025-12-16`). |
| 10 | ACP `2026-04-17` changelog: Feed API push model, Cart API, 3DS examples, `supported_versions[]`, empty `risk_signals`, `2026-01-30` deprecated | `Verified (primary spec/repo)` | https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/changelog/2026-04-17.md | Also checked `openapi.feed.yaml`, `openapi.cart.yaml`, `openapi.delegate_authentication.yaml`. |
| 11 | Stripe seller-facing SPT (`SharedPaymentGrantedToken`, `Stripe-Version: 2026-09-30.preview`, public preview, `recurring_interval`, one-time `/resolve`, PCI AoC encryption, `shared_payment.granted_token.deactivated`, `link-cli`) | `Verified (primary spec/repo)` | https://docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens | Verified full page text in-session. |
| 12 | Stripe agent-facing SPT / Agentic Tokens (`SharedPaymentIssuedToken`, `Stripe-Version: 2026-12-16.preview`, private preview, TRID-bound, multi-resolve with `amount_reserved`, single-use `DTVV`, VISA VIC / MC Agent Pay, revocation does not cancel already-resolved credentials) | `Verified (primary spec/repo)` | https://docs.stripe.com/agentic-commerce/concepts/agentic-tokens | Verified full page text in-session. |
| 13 | Stripe SPT revoke endpoint (`POST /v1/shared_payment/issued_tokens/{id}/revoke`, `Stripe-Version: 2026-12-16.preview`) & limitation that revocation does not cancel already-returned credentials or revoke the underlying agentic token | `Verified (primary spec/repo)` | https://docs.stripe.com/agentic-commerce/concepts/agentic-tokens | Verified verbatim in the cURL snippet and prose under *"Revoke an SPT"* on `docs.stripe.com/agentic-commerce/concepts/agentic-tokens` (separate legacy `/api/shared_payment/*` URLs return HTTP 404). |
| 14 | Stripe ACP overview (co-created by Stripe, OpenAI, and Meta; OAuth 2.0 mention) | `Verified (primary spec/repo)` | https://docs.stripe.com/agentic-commerce/protocols/acp | Note: ACP `2026-04-17` OpenAPI specs define `delegate_authentication` (3DS), not an OAuth 2.0 capability schema. |
| 15 | Stripe UCP overview (Stripe UCP Tech Council note, Stripe Payments handler for card & Apple Pay, Catalog Feed Discovery) | `Verified (primary spec/repo)` | https://docs.stripe.com/agentic-commerce/protocols/ucp | Returned HTTP 200. (UCP `announcements.md` further records Stripe joining the Governing Council on April 28, 2026.) |
| 16 | Stripe ACP launch post (`2025-09-29`) & OpenAI Instant Checkout launch post (`September 29, 2025`, Etsy & Shopify) | `Verified (secondary/blog)` | https://stripe.com/blog/developing-an-open-standard-for-agentic-commerce and https://openai.com/index/buy-it-in-chatgpt/ | First-party vendor announcements; publication dates verified in-session. |
| 17 | OpenAI Commerce Dec 2026 portal: redirects to `accept-payments` describing ChatGPT Wallet, merchant MoR responsibility, and proposed IETF `User-Signals` header | `Verified (primary spec/repo)` | https://developers.openai.com/commerce and https://developers.openai.com/commerce/guides/accept-payments | `/commerce/specs/checkout`, `/specs/payment`, and `/guides/key-concepts` all redirected to `/guides/accept-payments` in-session. |
| 18 | OpenAI file-upload product feed schema (`Stable` vs `Draft`, 9 basic required fields + `target_countries`, separate Ads/checkout requirements) | `Verified (primary spec/repo)` | https://developers.openai.com/commerce/specs/file-upload/products | Verified directly in-session. |
| 19 | March 2026 OpenAI retreat from native inline ChatGPT Instant Checkout toward discovery/apps/merchant checkout | `Unverified / Ambiguous` | https://developers.openai.com/commerce | Trade press articles returned HTTP `403` to automated fetch in-session (*TechCrunch*, *The Information*, *Search Engine Land*, *Digital Commerce 360*); only search summaries were seen. Official portal shift (row 17) is verified directly, while specific merchant counts/conversion claims remain unverified. |
| 20 | UCP canonical repo & org (8 `Apache-2.0` repos; `ucp` 3,572 stars, pushed `2026-12-22`; `v2026-01-11`, `v2026-01-23`, `v2026-04-08`, `v2026-08-25` releases; Food/Lodging drafts; Stripe joins Governing Council Apr 28, 2026; B2B & Local Services TC nominations Nov 13, 2026) | `Verified (primary spec/repo)` | https://github.com/Universal-Commerce-Protocol/ucp and https://github.com/Universal-Commerce-Protocol/ucp/releases/tag/v2026-08-25 | All 4 release tag URLs verified HTTP 200; governance dates verified in `docs/documentation/announcements.md`. |
| 21 | UCP official launch posts (Google & Shopify, `2026-01-11`) | `Verified (secondary/blog)` | https://developers.googleblog.com/under-the-hood-universal-commerce-protocol-ucp/ , https://blog.google/products/ads-commerce/agentic-commerce-ai-tools-protocol-retailers-platforms/ , and https://shopify.engineering/ucp | First-party vendor announcements; HTTP 200 and `2026-01-11` dates verified. |
| 22 | UCP Overview (`/.well-known/ucp`, reverse-domain naming, exact-version intersection, RFC 2119/8174, minor units, RFC 3339) | `Verified (primary spec/repo)` | https://github.com/Universal-Commerce-Protocol/ucp/blob/main/docs/specification/overview/index.md | Also verified `https://ucp.dev/latest/specification/overview/` returns HTTP 200. |
| 23 | UCP Identity Linking (`dev.ucp.common.identity_linking`, OAuth 2.0, PKCE RFC 7636, RFC 8414, revocation, trusted external IdPs) | `Verified (primary spec/repo)` | https://github.com/Universal-Commerce-Protocol/ucp/blob/main/docs/specification/common/identity-linking/index.md | Verified keyword counts and overview directly from raw Markdown. |
| 24 | UCP Checkout Capability & 4 Transports (REST `/checkout-sessions`, MCP 5 tools, A2A `agent-card.json` + `X-A2A-Extensions`, Embedded Checkout / ECP; MoR; status state machine) | `Verified (primary spec/repo)` | https://github.com/Universal-Commerce-Protocol/ucp/blob/main/docs/specification/shopping/checkout/index.md | Verified across `rest.md`, `mcp.md`, `a2a.md`, `embedded.md` in same directory. |
| 25 | UCP Order Capability (`original`/`total`/`fulfilled`, append-only preferred `adjustments[]` incl. `dispute`, Standard Webhooks + RFC 9421, ephemeral data SHOULD note) | `Verified (primary spec/repo)` | https://github.com/Universal-Commerce-Protocol/ucp/blob/main/docs/specification/shopping/order/index.md | Verified directly from raw Markdown and `order/rest.md`. |
| 26 | UCP Message Signatures (RFC 9421, RFC 9530 `Content-Digest`, `ES256` baseline, JWK RFC 7517 + RFC 8037) | `Verified (primary spec/repo)` | https://github.com/Universal-Commerce-Protocol/ucp/blob/main/docs/specification/signatures.md | Verified directly from raw Markdown. |
| 27 | UCP Payment Handler Guide & AP2 Mandates Extension (`dev.ucp.common.payment.ap2_mandate`, Security Locked, detached JWS, JCS RFC 8785, SD-JWT+kb `checkout_mandate` & `payment_mandate`) | `Verified (primary spec/repo)` | https://ucp.dev/latest/specification/payment/guide/ and https://github.com/Universal-Commerce-Protocol/ucp/blob/main/docs/specification/payment/extensions/ap2-mandates.md | Verified full flow and field names directly from raw Markdown. |
| 28 | AP2 v0.2 Checkout JWT algorithm inconsistency (ECDSA vs entropy/Ed25519 for WBA) | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/issues/268 | Linked directly from UCP `ap2-mandates.md`; GitHub issue verified HTTP 200. |
| 29 | Google Pay handler for UCP (`com.google.pay`, `PAYMENT_GATEWAY` vs PCI-L1 `DIRECT`) | `Verified (primary spec/repo)` | https://developers.google.com/pay/api/universal-commerce-protocol/google-pay-payment-handler | HTTP 200 verified; configuration schema details confirmed via official `developers.google.com` documentation & search summary. |
| 30 | Shop Pay handler for UCP (`dev.shopify.shop_pay`, Shop Token via Shop Pay Element or identity-linked wallet) | `Verified (primary spec/repo)` | https://shopify.dev/docs/agents/carts-and-checkout/shop-pay-handler | HTTP 200 verified directly in-session. |
| 31 | Google UCP Merchant guides (native checkout, identity linking, order lifecycle, AI Mode / Gemini surfaces) | `Verified (primary spec/repo)` | https://developers.google.com/merchant/ucp | Also verified `/guides/overview/native-checkout`, `/identity-linking`, and `/order-lifecycle` return HTTP 200; Shopify marketing page `https://www.shopify.com/ucp` also verified HTTP 200. |
| 32 | Zero native `x402` references in checked ACP and UCP primary spec files; zero `AP2` references in checked ACP RFCs | `Verified (primary spec/repo)` | https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/rfcs/rfc.agentic_checkout.md and https://github.com/Universal-Commerce-Protocol/ucp/blob/main/docs/specification/overview/index.md | Exact substring scan across `rfc.agentic_checkout.md`, `rfc.delegate_payment.md`, `rfc.orders.md` (`x402=0, ap2=0`) and UCP `overview/index.md` (`x402=0, ap2=35`), `ucp-and-ap2.md` (`x402=0, ap2=11`), `payment/guide.md` (`x402=0`). |
