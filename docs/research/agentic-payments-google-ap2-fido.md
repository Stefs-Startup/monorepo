# Google Agent Payments Protocol (AP2) & FIDO / VDC Mandates

> **Research Snapshot:** December 2026
> **Scope:** Technical analysis of Google's Agent Payments Protocol (AP2 `v0.1.0` and `v0.2.0`), its April 2026 donation to the FIDO Alliance, Verifiable Digital Credential (VDC) / SD-JWT / OpenID4VP / FIDO / WebAuthn / SPC bindings, payment rail coverage (cards, bank/PISP, x402 stablecoins), spend guardrails, and dispute/audit logging gaps.
> **Epistemic Hygiene:** Every factual claim is verified against primary specs, repository source code, or live announcements fetched in-session (see [Section 6: Source Verification Table](#6-source-verification-table)). Protocol-level omissions and ambiguities are called out explicitly rather than inferred.

## Executive Summary

- **Governance shift (2025 → 2026):** Google Cloud announced AP2 `v0.1.0` on September 16, 2025 (`Apache-2.0`, [`google-agentic-commerce/AP2`](https://github.com/google-agentic-commerce/AP2)). On April 28, 2026, Google released **AP2 `v0.2.0`** and donated the protocol to the **FIDO Alliance** alongside Mastercard's **Verifiable Intent** ([`agent-intent/verifiable-intent`](https://github.com/agent-intent/verifiable-intent), `Apache-2.0`). The last commit pushed to `google-agentic-commerce/AP2` observed in-session is `2026-06-17T01:24:46Z` (3,310 stars).
- **Schema overhaul (`v0.1.0` → `v0.2.0`):** `v0.1.0` defined three Pydantic models (`IntentMandate`, `CartMandate`, `PaymentMandate`) anchored to the W3C Payment Request API. `v0.2.0` replaced them with **two mandate types, each with Open and Closed states** — Checkout Mandate (`mandate.checkout.open.1` / `mandate.checkout.1`) and Payment Mandate (`mandate.payment.open.1` / `mandate.payment.1`) — plus signed **Checkout Receipts** and **Payment Receipts**, explicitly aligned with the **Universal Commerce Protocol (UCP)** (`types/item.json`, `2026-04-08`).
- **Actual VDC & FIDO binding status:** AP2 `v0.2.0` normatively uses **RFC 9901 SD-JWT**, **RFC 7800 `cnf` (EC P-256 / ES256)**, **`Delegate SD-JWT`** (`draft-ietf-oauth-delegate-sd-jwt`, adopted by the IETF OAuth WG), and **OpenID4VP 1.0 `transaction_data`** (with the W3C Digital Credentials API and EMVCo DPC example `com.emvco.dpc`). Direct references to **W3C VC Data Model**, **WebAuthn**, and **Secure Payment Confirmation (SPC)** are *not* normative signing bindings in `v0.2.0` spec prose; passkeys appear as an informative future trust model note, and `SPC Credential` appears only in the glossary.
- **Guardrail & dispute reality:** AP2 `v0.2.0` significantly strengthens single-task cryptographic authorization bounds (max-flow line-item matching, `payment.amount_range`, `payment.budget`, `payment.agent_recurrence`, `payment.execution_date`, payee/instrument/PISP allowlists). However, **stateful enforcement is out of protocol** (no distributed counter or anti-double-spend ledger, no protocol-level mandate revocation, no multi-agent delegation), the reference Python SDK's `AgentRecurrenceEvaluator` omits `frequency` enforcement, and **dispute resolution, retention, and automated evidence retrieval are explicitly out of scope**.

---

## 1. Architecture, Roles & Protocol Integration

### 1.1 Roles (`v0.2.0` vs. `v0.1.0`)

AP2 `v0.2.0` defines **five normative roles** in [`docs/ap2/specification.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/specification.md) (plus **Network and Issuer** described in [`docs/overview.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/overview.md) and the verification section). A single entity may play multiple roles or delegate verification responsibilities to a technology provider.

| Role | Abbreviation | `v0.2.0` Primary Responsibility | Agentic Status (`v0.2.0`) | `v0.1.0` Equivalent (`a2a-extension.md`) |
| --- | --- | --- | --- | --- |
| **Shopping Agent** | SA | Product discovery, cart/checkout assembly, selecting payment instrument, constructing Mandate Content, presenting mandates with minimal selective disclosures, storing receipts, avoiding overlapping presentations. | Expected to be **agentic** (non-deterministic LLM treated as a potential attacker). | `shopper` |
| **Credential Provider** | CP | Supplies payment instruments to SA; verifies Payment Mandate (and open constraints); requests scoped network token or initiates push transfer; stores Payment Receipt. | May be agentic or non-agentic (validation MUST be deterministic). | `credentials-provider` |
| **Merchant** | M | Owns catalog/pricing/discounts; emits merchant-signed Checkout JWT (`checkout_jwt`); verifies Checkout Mandate and open constraints; returns signed Checkout Receipt. | May be agentic or non-agentic (validation MUST be deterministic). | `merchant` |
| **Merchant Payment Processor** | MPP | Receives payment token/credential from M; verifies Payment Credential is scoped to the Checkout (e.g., closed Payment Mandate + `checkout_hash`); executes/verifies settlement; issues signed Payment Receipt. | May be agentic or non-agentic (validation MUST be deterministic). | `payment-processor` |
| **Trusted Surface** | TS | UI surface trusted to render Mandate Content, obtain informed user consent (e.g., biometric), and sign Mandates (`user_sk` or Agent Provider key). | **MUST be non-agentic** (no LLM processing). | *Implicit in `v0.1.0` ("trusted user surface")* |
| **Network & Issuer** | — | Issues user payment credentials / network tokens, receives Payment Mandate signals (when shared by CP), receives Payment Receipt, adjudicates disputes. | Outside strict 5-role list in `specification.md`, included in `overview.md` and `Verification`. | Included in `docs/specification.md` |

> **Core threat assumption (`v0.2.0`):** [`docs/ap2/security_and_privacy_considerations.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/security_and_privacy_considerations.md) explicitly states that *"preventing prompt injection attacks is infeasible. Therefore, all LLMs and Agents MUST be considered potential attackers and are explicitly included in the threat model."* Whenever either endpoint is agentic, deterministic code MUST perform all validation.

### 1.2 Mandate Delegation Trust Models

[`docs/ap2/agent_authorization.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/agent_authorization.md) defines a two-phase model — **Mandate Delegation** (User → SA via TS) and **Action Authorization** (SA → Verifier → Receipt) — supported by two trust models:

1. **User Credential model (3-party):** An external **User Credential Issuer** (e.g., bank/network issuing via OpenID4VCI) provisions a VDC (such as `com.emvco.dpc`) to the **Trusted Surface** (Holder). During delegation, the SA sends an **OpenID4VP 1.0** Authorization Request with `transaction_data` containing a `"delegate"` object, ideally over the W3C **Digital Credentials API**. Verifiers trust the Issuer rather than needing per-agent bilateral trust relationships.
2. **Trusted Agent Provider model:** The provider of the Shopping Agent operates a non-agentic Trusted Surface and backend signing key (`kid` in the SD-JWT header). The Agent itself MUST NOT access the provider's signing key. Verifiers must maintain a trust list of Agent Providers.
3. **Informative / future models:** `agent_authorization.md` notes *"a directly trusted user key, rather than a full credential, such as a passkey or hardware-attested key"* could be explored in future revisions.

### 1.3 Integration with A2A, MCP, and UCP

AP2 deliberately separates transport/commerce semantics from payment authorization:

- **Agent2Agent (A2A):** Standardizes agent-to-agent tasks, messages, and `AgentCard` capability discovery.
  - In `v0.1.0`, [`docs/a2a-extension.md`](https://github.com/google-agentic-commerce/AP2/blob/v0.1.0/docs/a2a-extension.md) defined the `v0.1-alpha` A2A Extension URI `https://github.com/google-agentic-commerce/ap2/tree/v0.1` with `AP2ExtensionParameters.roles` and DataPart keys `ap2.mandates.IntentMandate`, `ap2.mandates.CartMandate`, and `ap2.mandates.PaymentMandate` (transported in A2A `Message` / `Artifact` containers).
  - In `v0.2.0`, `docs/ap2/implementation_considerations.md` and `code/samples/python/scenarios/a2a/` continue to use A2A between Shopping Agent, Merchant Agent, and Credential Provider, though the `v0.2.0` normative specification leaves transport APIs outside its scope.
- **Model Context Protocol (MCP):** Standardizes how agents call tools and external APIs. The `v0.2.0` reference repository ships concrete **FastMCP** stdio servers under `code/samples/python/src/roles/`:
  - `credentials_provider_mcp/server.py` (`issue_payment_credential`, `revoke_payment_credential`, `verify_payment_receipt`)
  - `merchant_agent_mcp/server.py` (`search_inventory`, `check_product`, `assemble_cart`, `create_checkout`, `complete_checkout`)
  - `merchant_payment_processor_mcp/server.py` (adds `initiate_payment`)
  - `x402_psp_mcp/server.py` (`settle_payment`)
  - Note: [`docs/faq.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/faq.md) still states *"We are working on an SDK and a MCP server right now"*, lagging the sample MCP servers present in `code/samples/`.
- **Universal Commerce Protocol (UCP):** AP2 `v0.2.0` states it is *"designed explicitly to be compatible with the Universal Commerce Protocol (UCP)"* ([`ucp.dev`](https://ucp.dev)). Its `code/sdk/schemas/ucp/types/` directory imports UCP checkout/item/line_item/total schemas (`2026-04-08`), and [`docs/ap2/checkout_mandate.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/checkout_mandate.md) specifies that when used with UCP, `checkout_jwt` MUST wrap the UCP `Checkout` object.

### 1.4 End-to-End Flow Diagram (AP2 `v0.2.0` Human-Not-Present / Autonomous Flow)

```mermaid
flowchart TD
    U["User"]
    TS["Trusted Surface (Non-Agentic)"]
    SA["Shopping Agent (LLM + Deterministic Tool / Agent Key)"]
    CP["Credential Provider (Wallet / Token Requestor)"]
    NET["Payment Network & Issuer"]
    M["Merchant (Commerce / UCP Endpoint)"]
    MPP["Merchant Payment Processor (PSP / Facilitator)"]

    U -->|"1. Set task & approve constraints"| TS
    SA -.->|"2. Propose Open Checkout & Payment Mandate content"| TS
    TS -->|"3. Sign Open Mandates (user_sk / provider key, cnf: agent_pk)"| SA
    SA -->|"4. Browse & create checkout (A2A / MCP / UCP)"| M
    M -->|"5. Return merchant-signed checkout_jwt (non-deterministic sig)"| SA
    SA -->|"6. Agent signs Closed Mandates (agent_sk, sd_hash + checkout_hash)"| SA
    SA -->|"7. Present Open + Closed Payment Mandate"| CP
    CP -->|"8. Verify chain & constraints; request scoped token"| NET
    NET -->|"9. Issue payment token / credential"| CP
    CP -->|"10. Release payment token (or push ref)"| SA
    SA -->|"11. Present Open + Closed Checkout Mandate + token"| M
    M -->|"12. Verify Checkout Mandate & checkout_hash; submit payment"| MPP
    MPP -->|"13. Verify Payment Mandate inside token & settle"| NET
    MPP -->|"14. Return signed Payment Receipt JWT"| SA
    MPP -->|"14b. Share Payment Receipt JWT"| CP
    M -->|"15. Return signed Checkout Receipt JWT"| SA
```

*(In the **Human-Present / `direct`** flow, Steps 1–3 occur **after** Step 5: the Trusted Surface renders the exact closed Checkout and Payment Mandates and signs them directly with `user_sk`, omitting the Open Mandates and `agent_sk` Key Binding layer.)*

---

## 2. Mandate Taxonomy & Cryptographic Chain

### 2.1 Version Evolution: `v0.1.0` (Sept 2025) → `v0.2.0` (April 2026)

Because secondary blogs frequently mix `v0.1.0` and `v0.2.0` terminology, the table below separates the exact verified artifacts from both Git tags:

| Dimension | AP2 `v0.1.0` (Tag `v0.1.0`, `2025-09-16`) | AP2 `v0.2.0` (Tag `v0.2.0`, `2026-04-28`) |
| --- | --- | --- |
| **Core Mandate Objects** | 3 Pydantic models (`src/ap2/types/mandate.py`): `IntentMandate`, `CartMandate`, `PaymentMandate` | 2 mandate types × 2 states (`code/sdk/schemas/ap2/`): Open/Closed **Checkout Mandate** + Open/Closed **Payment Mandate** |
| **Intent / Pre-Auth Artifact** | `IntentMandate` (free-text `natural_language_description`, `merchants`, `skus`, `requires_refundability`, `intent_expiry`, `user_cart_confirmation_required`) | Open Checkout Mandate (`vct: "mandate.checkout.open.1"`) + Open Payment Mandate (`vct: "mandate.payment.open.1"`) with typed `constraints` array |
| **Cart / Checkout Artifact** | `CartMandate` wrapping `CartContents` (`W3C PaymentRequest`) + `merchant_authorization` JWT | Closed Checkout Mandate (`vct: "mandate.checkout.1"`) wrapping merchant-signed `checkout_jwt` + `checkout_hash` |
| **Payment Artifact** | `PaymentMandate` wrapping `PaymentMandateContents` (`W3C PaymentResponse`) + `user_authorization` | Closed Payment Mandate (`vct: "mandate.payment.1"`) with `transaction_id`, `payee`, `payment_amount`, `payment_instrument`, optional `pisp`, `risk_data` |
| **Receipts** | Not formally schematized in `mandate.py` | Signed JWTs: `checkout_receipt.json` & `payment_receipt.json` (plus generic Mandate Receipt in `agent_authorization.md`) |
| **Human-Not-Present Flow** | Deferred to `V1.x` roadmap (`docs/roadmap.md`) | First-class normative flow (`Autonomous` mode) via Open + Agent-signed Closed chains |
| **Wire / Crypto Standard** | Generic JWT + informative `sd-jwt-vc` comment (`transaction_data` array) | Normative **RFC 9901 SD-JWT**, **RFC 7800 `cnf`**, **`Delegate SD-JWT`**, **OpenID4VP 1.0 `transaction_data`** |
| **Governance** | Google-initiated (`google-agentic-commerce/AP2`) | Donated to **FIDO Alliance** on April 28, 2026 (alongside Mastercard **Verifiable Intent**) |

### 2.2 Verifiable Digital Credential (VDC) & FIDO / WebAuthn / SPC Bindings

- **Normative format in `v0.2.0` — SD-JWT & `Delegate SD-JWT`:**
  - AP2 mandates are serialized as `~`-separated **SD-JWT** credentials per **[RFC 9901](https://datatracker.ietf.org/doc/rfc9901/)** (`_sd_alg` defaulting to `sha-256`, salted disclosures, optional RFC 9901 §4.2.5 decoy digests).
  - Delegation from Open → Closed mandates uses **`Delegate SD-JWT`** (cited in `docs/ap2/agent_authorization.md` under its original draft repo `GarethCOliver/gco-delegate-sd-jwt`, which now redirects to the IETF OAuth Working Group repo [`oauth-wg/oauth-delegate-sd-jwt`](https://github.com/oauth-wg/oauth-delegate-sd-jwt) / [`draft-ietf-oauth-delegate-sd-jwt`](https://datatracker.ietf.org/doc/draft-ietf-oauth-delegate-sd-jwt/)).
  - Top-level JWT payload carries `delegate_payload` (array of selectively disclosable digests). When the SA exercises an Open Mandate autonomously, it creates a **Key Binding JWT** (`typ: "kb+sd-jwt"`) signed by the EC P-256 (`ES256`) private key matching the Open Mandate's **[RFC 7800](https://datatracker.ietf.org/doc/html/rfc7800)** `cnf.jwk` claim, including `iat`, `aud`, `nonce`, `sd_hash` (binding to the Open Mandate SD-JWT), and its own `delegate_payload` containing the Closed Mandate disclosure.
  - Per [`code/sdk/schemas/ap2/types/jwk.json`](https://github.com/google-agentic-commerce/AP2/blob/main/code/sdk/schemas/ap2/types/jwk.json), public keys are restricted to `kty: "EC"`, `crv: "P-256"`, `alg: "ES256"` (`additionalProperties: false`).
  - **Rainbow-table requirement (internal spec conflict, [`AP2#268`](https://github.com/google-agentic-commerce/AP2/issues/268)):** Two normative passages in AP2 `v0.2.0` prescribe inconsistent rules for preventing offline guessing of `checkout_hash`. `docs/ap2/specification.md` (lines 155–157) unconditionally states `checkout_jwt` MUST use a non-deterministic signature scheme (e.g., ECDSA / `ES256`) and NOT a deterministic scheme (e.g., `Ed25519`), whereas `docs/ap2/security_and_privacy_considerations.md` (lines 147–148) permits deterministic schemes like `Ed25519` provided the Checkout includes a salt of sufficient entropy. Open issue `AP2#268` notes this inconsistency forces dual keys when composing with `Ed25519`-based Web Bot Auth.
- **OpenID4VP 1.0 & Digital Credentials API:**
  - User-credential delegation constructs an [`OpenID4VP 1.0`](https://openid.net/specs/openid-4-verifiable-presentations-1_0-final.html) request (`protocol: "openid4vp-v1-unsigned"`, `response_type: "vp_token"`, `response_mode: "dc_api"`) using DCQL (`dcql_query` querying `format: "dc+sd-jwt"`, example `vct_values: ["com.emvco.dpc"]`).
  - Two base64url-encoded `transaction_data` objects are passed: index `0` (`type: "payment_card"`) for Trusted Surface UI display, and index `1` (`type: "delegate"`, `format: "dc+sd-jwt"`) carrying `delegate_payload`.
  - AP2 recommends the W3C **[Digital Credentials API](https://www.w3.org/TR/digital-credentials/)** and ships an Android sample (`code/samples/android/scenarios/digital-payment-credentials/`) using Android Credential Manager.
- **Status of W3C VC, ISO mDocs, FIDO2 / WebAuthn / Passkeys, and SPC:**
  - **W3C Verifiable Credentials Data Model:** AP2 `v0.1.0` referred generically to "VC framework" and `sd-jwt-vc`. `v0.2.0` drops any W3C VC JSON-LD/VC-DM dependency and does not mention `W3C` anywhere in `docs/ap2/*.md` — it standardizes on **SD-JWT VCs** (IETF RFC 9901 / OAuth profile) and lists **ISO mDocs** (`ISO/IEC 18013-5:2021` / `18013-7:2024`) as informative alternatives.
  - **FIDO Alliance / Passkeys / WebAuthn:** As of April 28, 2026, Google donated AP2 to the **FIDO Alliance** (working alongside Mastercard's **Verifiable Intent** inside FIDO's Payments Technical Working Group / Agentic Authentication Technical Working Group; see [Section 6](#6-source-verification-table)). **WebAuthn** ([`w3.org/TR/webauthn-3/`](https://www.w3.org/TR/webauthn-3/)) is **not referenced** inside the `google-agentic-commerce/AP2` `v0.2.0` docs themselves; passkeys are mentioned once as an informative future trust model (*"a passkey or hardware-attested key"* in `docs/ap2/agent_authorization.md`).
  - **Secure Payment Confirmation (SPC):** **[W3C SPC](https://www.w3.org/TR/secure-payment-confirmation/)** is **not normatively specified** for AP2 mandate signing in `v0.2.0`. The string `SPC Credential` appears only once in `docs/glossary.md` (and `v0.1.0` `docs/specification.md`) as an example payment credential type alongside EMVCo DPC and PWA.

> **Relationship to Mastercard Verifiable Intent (`agent-intent/verifiable-intent`):** Verifiable Intent (Draft v0.1, `Apache-2.0`, [`verifiableintent.dev`](https://verifiableintent.dev)) uses the same layered **SD-JWT + RFC 7800 `cnf` + Open/Closed constraint** architecture (L1 credential provider → L2 user → L3 agent). Both Google's AP2 and Mastercard's Verifiable Intent were contributed to the FIDO Alliance in April 2026 to converge into vendor-neutral standards; their exact merged wire profile is **Unverified / Ambiguous** (still in FIDO working-group standardization as of December 2026).

### 2.3 Exact Verified Mandate & Receipt Schemas (`v0.2.0`)

Implementations MUST perform an **exact string match** on `vct`, including the `.1` schema version suffix.

#### Closed Checkout Mandate (`mandate.checkout.1`) — `checkout_mandate.json`

| Field | Type | Required | SD? | Verified Spec Meaning |
| --- | --- | --- | --- | --- |
| `vct` | `string` | Yes | No | Constant `"mandate.checkout.1"` (schema description prose still reads `'mandate.checkout'` — minor doc lag). |
| `checkout_jwt` | `string` | Yes | **Yes** | Base64url-encoded serialized merchant-signed JWT (UCP `Checkout` object when used with UCP). |
| `checkout_hash` | `string` | Yes | No | Base64url-encoded hash of `checkout_jwt` using `_sd_alg` (default `sha-256`). |
| `iat`, `exp` | `integer` | No | No | Unix epoch issued-at / expiry timestamps. |

#### Open Checkout Mandate (`mandate.checkout.open.1`) — `open_checkout_mandate.json`

| Field | Type | Required | Verified Spec Meaning |
| --- | --- | --- | --- |
| `vct` | `string` | Yes | Constant `"mandate.checkout.open.1"`. |
| `constraints` | `array` | Yes | MUST contain at least one `checkout.line_items` object; may include `checkout.allowed_merchants`. |
| `cnf` | `object` | Yes | RFC 7800 confirmation claim holding the Agent's EC P-256 public key (`jwk`). |
| `iat`, `exp` | `integer` | No | Unix epoch timestamps. Spec recommends smallest viable `exp`. |

#### Closed Payment Mandate (`mandate.payment.1`) — `payment_mandate.json`

| Field | Type | Required | Verified Spec Meaning |
| --- | --- | --- | --- |
| `vct` | `string` | Yes | Constant `"mandate.payment.1"` (schema description prose lags as `'mandate.payment'`). |
| `transaction_id` | `string` | Yes | Base64url-encoded hash of `checkout_jwt` (same value as `checkout_hash`). |
| `payee` | `Merchant` | Yes | `{id (req), name (req), website?}`. |
| `payment_amount` | `Amount` | Yes | `{amount: integer (ISO 4217 minor units), currency: string (Alpha-3)}`. |
| `payment_instrument` | `PaymentInstrument` | Yes | `{id (req), type (req), description?}` (e.g., `"card"`, `"dpc"`, `"UPI"`). |
| `pisp` | `Pisp` | No | `{legal_name, brand_name, domain_name}` (domain secured by eIDAS QWAC cert of TPP). |
| `execution_date` | `string` | No | ISO 8601 execution date; absence implies immediate execution. |
| `risk_data` | `object` | No | Map of risk signals collected by the Trusted Surface at mandate creation time. |
| `iat`, `exp` | `integer` | No | Unix epoch timestamps. |

#### Open Payment Mandate (`mandate.payment.open.1`) — `open_payment_mandate.json`

Requires `vct` (`"mandate.payment.open.1"`), `constraints` (MUST contain at least one `payment.reference`), and `cnf` (RFC 7800). May optionally pre-set any Closed Payment Mandate property (which MUST remain identical in the Closed mandate).

#### Receipts (`checkout_receipt.json` & `payment_receipt.json`)

Both receipts are Verifier-signed JWTs sharing `status` (`"Success"` | `"Error"` — note casing differs from `agent_authorization.md`'s generic Mandate Receipt enum `["success", "error"]`!), `iss`, `iat`, `reference` (hash of the received closed Mandate, matching `sd_hash` algorithm), and conditional `error` + `error_description` on `"Error"`:

- **Checkout Receipt (`Success`):** additionally requires `order_id`.
- **Payment Receipt (`Success`):** always requires `payment_id`, and additionally requires `psp_confirmation_id` and `network_confirmation_id`.

### 2.4 Cryptographic Binding Chain

```text
[Merchant ES256 key] ──signs──► checkout_jwt
                                     │
                 SHA-256 (b64url) ───┴──────────────┐
                        │                           │
              checkout_hash                  transaction_id
                        │                           │
[User / Provider key] ──► Open Checkout Mandate     Open Payment Mandate ◄── [User / Provider key]
   (cnf: agent_pk)         │  (hash referenced by     │  (contains payment.reference.
                           │   conditional_tx_id)     │   conditional_transaction_id)
                           │                          │
             sd_hash ◄─────┘                          └─────► sd_hash
[Agent key (agent_sk)] ─► Closed Checkout (kb+sd-jwt) Closed Payment (kb+sd-jwt) ◄─ [agent_sk]
                           │                          │
          reference ◄──────┘                          └──────► reference
[Merchant / MPP key] ───► Checkout Receipt JWT       Payment Receipt JWT
```

### 2.5 Exact `v0.1.0` Field Reference (Legacy / Early Implementations)

For disambiguating older docs and demos (`src/ap2/types/mandate.py` at tag `v0.1.0`):

- **`IntentMandate`:** `user_cart_confirmation_required` (`bool`, default `True`), `natural_language_description` (`str`), `merchants` (`Optional[list[str]]`), `skus` (`Optional[list[str]]`), `requires_refundability` (`Optional[bool]`, default `False`), `intent_expiry` (`str`, ISO 8601).
- **`CartContents` / `CartMandate`:** `contents.{id, user_cart_confirmation_required, payment_request (W3C PaymentRequest), cart_expiry, merchant_name}` + `merchant_authorization` (JWT containing `iss`, `sub`, `aud`, `iat`, `exp`, `jti`, `cart_hash`).
- **`PaymentMandateContents` / `PaymentMandate`:** `payment_mandate_contents.{payment_mandate_id, payment_details_id, payment_details_total (PaymentItem), payment_response (W3C PaymentResponse), merchant_agent, timestamp}` + `user_authorization` (base64url VP containing `sd_hash` and `transaction_data` hashing `CartMandate` and `PaymentMandateContents`).

---

## 3. Payment Rail Coverage

AP2 is explicitly designed as a **payment-method-agnostic** authorization layer; new rails plug in via unique `payment_instrument.type` values (`docs/ap2/specification.md#extension-points`).

| Rail Category | Coverage Status in AP2 `v0.2.0` | Verified Evidence & Limitations |
| --- | --- | --- |
| **Cards & Network Tokens / DPC** | **Primary supported rail (reference samples)** | Python & Go scenarios implement cards (`type: "card"`). OpenID4VP example uses `com.emvco.dpc` (`type: "dpc"`). `docs/ap2/flows.md` describes CP forwarding the Payment Mandate to a network to obtain a scoped purchase credential / token. Note: the literal phrase `"network token"` does not appear in `docs/ap2/*.md`; exact ISO 8583 / EMVCo field mappings are delegated out of AP2. |
| **Open Banking / PISP / Real-Time Bank Rails** | **Partial schema hooks (`v0.2.0`); rail-specific flows out of scope** | `open_payment_mandate.json` defines `payment.allowed_pisps` referencing `types/pisp.json` (`legal_name`, `brand_name`, `domain_name` secured by **eIDAS QWAC** certificate — EU PSD2/open-banking pattern). `docs/ap2/payment_mandate.md` includes a `"type": "UPI"` example in `allowed_payment_instruments`. `v0.1.0` `docs/roadmap.md` placed *"push" payments / real-time bank transfers* in `V1.x`. **Pix, FedNow, SEPA Instant, and ACH are not named** anywhere in the `v0.2.0` `docs/` corpus checked in-session. |
| **Stablecoins / Crypto (`a2a-x402` Extension)** | **Supported via composable extension (`a2a-x402` v0.2)** | Maintained in [`google-agentic-commerce/a2a-x402`](https://github.com/google-agentic-commerce/a2a-x402) (`Apache-2.0`, 575 stars, pushed `2026-12-23T02:27:33Z`). Canonical v0.2 Extension URI: `https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2`. Also ships `x402` HNP/HP Python scenarios inside `google-agentic-commerce/AP2` (Base Sepolia USDC default `0x036CbD53842c5426634e7929541eC2318f3dCF7e` in `x402_constants.py`). |

### How `a2a-x402` (`v0.2`) Composes with AP2

Because x402 is a **push** rail (the `x402PaymentPayload` itself authorizes moving on-chain funds) whereas card mandates assume a **pull** rail, [`a2a-x402/spec/v0.2/spec.md`](https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2/spec.md) defines two modes:

1. **Standalone Flow:** `x402PaymentRequiredResponse` travels in `task.status.message.metadata`; `PaymentPayload` travels in `message.metadata`.
2. **Embedded Flow (Composable with AP2):** `x402PaymentRequiredResponse` is embedded inside an AP2 order object (note: spec v0.2 still uses `v0.1.0` names `CartMandate` in `task.artifacts` and `PaymentMandate` in `message.parts`, indicating minor terminology lag relative to AP2 `v0.2.0`!). Supports:
   - **Atomic Signing (Human-Present):** Wallet displays a single UI prompt, then signs `x402PaymentPayload` first, embeds it in the order authorization, and signs the outer mandate.
   - **Delegated Signing (Human-Not-Present):** User pre-authorizes constraints; SA signs both `x402PaymentPayload` and the outer mandate with its delegated key.

*(For full x402 wire headers, EIP-3009/Permit2, facilitator endpoints, and replay defenses, see the companion report [`agentic-payments-coinbase-x402.md`](./agentic-payments-coinbase-x402.md).)*

---

## 4. Spend Guardrails Analysis

### 4.1 Native Mandate Constraints (`v0.2.0` JSON Schemas)

| Constraint `type` | Mandate | Exact Schema Properties | Spec Evaluation Rule | Reference Python SDK (`constraints.py`) Caveat |
| --- | --- | --- | --- | --- |
| `checkout.allowed_merchants` | Open Checkout | `allowed: Merchant[]` (selectively disclosable array) | Merchant MUST appear in revealed `allowed` elements. | Matches by `id` (preferred) or `name` + `website`. |
| `checkout.line_items` | Open Checkout (REQUIRED) | `items: [{id, acceptable_items: [{id, title}] (SD array), quantity (>0)}]` | Maximal-flow matching: exact total quantity, each SKU matched at most once. **Cannot split across multiple checkouts.** | Implemented via `evaluate_line_items_max_flow`. Matches IDs/SKUs — no semantic validation of item descriptions. |
| `payment.amount_range` | Open Payment | `currency` (ISO 4217), `max` (int minor units), `min?` (int minor units) | `payment_amount` MUST match currency and lie in `[min, max]`. | Enforced. **Doc bug:** `payment_mandate.md` prose example uses floats (`100.50`, `10.00`), contradicting schema integer minor units. |
| `payment.budget` | Open Payment | `max` (`number` — inconsistent with `int` elsewhere), `currency` | Cumulative sum of closed mandates + current `<= max`. | Requires caller-supplied `MandateContext.total_amount`. No protocol-defined shared state store. |
| `payment.agent_recurrence` | Open Payment | `frequency` (`ON_DEMAND`, `DAILY`, `WEEKLY`, `BIWEEKLY`, `MONTHLY`, `QUARTERLY`, `ANNUALLY`), `max_occurrences?` | Sufficient time separation per `frequency` AND count `<= max_occurrences`. | **Verified gap in SDK:** `AgentRecurrenceEvaluator` checks only `total_uses >= limit` and **ignores `frequency` / `last_used_date`**. Helper `calculate_period_start` also omits `BIWEEKLY` and `QUARTERLY`. SDK also requires `amount_range` + `budget` alongside recurrence, which the JSON schema does not enforce. |
| `payment.allowed_payees` | Open Payment | `allowed: Merchant[]` (SD array) | `payee` MUST appear in `allowed`. | Implemented via `merchant_matches`. |
| `payment.allowed_payment_instruments` | Open Payment | `allowed: PaymentInstrument[]` (SD array) | `payment_instrument` MUST appear in `allowed`. | Matches by `id` only. |
| `payment.allowed_pisps` | Open Payment | `allowed: Pisp[]` | PISP facilitating tx MUST appear in `allowed`. | Exact match on `domain_name`, `legal_name`, `brand_name`. |
| `payment.reference` | Open Payment (REQUIRED) | `conditional_transaction_id` (digest of Open Checkout Mandate) | Checkout Mandate chain MUST contain matching Open Checkout Mandate hash. | Compares `open_checkout_hash == conditional_transaction_id`. |
| `payment.execution_date` | Open Payment | `not_before?`, `not_after?` (ISO 8601) | `execution_date` in `[not_before, not_after]`. | Enforced when present (note: check absent `execution_date` semantics in production). |
| Top-level `iat` / `exp` | All Mandates | Unix epoch `integer` (optional in schema) | Standard JWT lifetime; spec recommends smallest viable `exp`. | Optional in JSON schema — verifiers must enforce presence/max-TTL via policy. |

*Legacy `v0.1.0` bounds:* `user_cart_confirmation_required`, `requires_refundability`, `merchants`, `skus`, `intent_expiry`, and `natural_language_description` ("prompt playback" — removed from `v0.2.0` structured schemas; prose in `docs/overview.md` still notes the SA *"must repeat back to the User"* in HNP mode).

*Unknown constraints rule:* `docs/ap2/agent_authorization.md` mandates **fail-closed** behavior — any unknown constraint MUST fail evaluation (returning `unresolved_constraint`, which MAY trigger step-up to a Human-Present closed Mandate).

### 4.2 Guardrails Delegated Out-of-Band or Missing in AP2

| Guardrail Dimension | Status in AP2 `v0.2.0` | Evidence / Consequence |
| --- | --- | --- |
| **Cross-mandate / cross-rail / global user budgets** | **Missing** | `payment.budget` scopes a single Open Payment Mandate only. No aggregation across multiple concurrent mandates, agents, cards, bank accounts, or x402 wallets. |
| **Distributed anti-double-spend / velocity caps** | **Delegated / Weak** | `security_and_privacy_considerations.md` instructs *"The non-deterministic portion of the Shopping Agent MUST avoid signing multiple, overlapping closed Mandates"* without rejection receipts, while CPs/Networks/MPPs only **MAY** reject overlapping mandates. No shared nonce/spend-counter registry exists across CPs or merchants. |
| **Mandate revocation & kill-switch** | **Missing in spec** | Zero occurrences of `revok` / `revocat` across the 10 checked `v0.2.0` docs (7 `docs/ap2/*.md` files + 3 `docs/{overview,faq,glossary}.md`; `docs/index.md` not included in that grep). Although the sample `credentials_provider_mcp/server.py` implements `revoke_payment_credential` (deleting from a local JSON file), there is **no protocol-level Mandate Revocation List, Status List JWT, or push invalidation** for long-lived Open Mandates. |
| **Multi-agent delegation & budget attenuation** | **Explicitly out of scope** | `docs/ap2/specification.md#agent-to-agent-delegation` states delegating Mandates from one SA to another is *"outside the scope of the current specification."* |
| **Semantic / prompt-to-SKU intent verification** | **Out of scope / Missing** | `v0.2.0` binds cryptographic hashes to SKUs and `title` strings, dropping `v0.1.0`'s `natural_language_description` and `requires_refundability`. If an LLM proposes the wrong SKU to the Trusted Surface and the user approves carelessly (or a Trusted Surface summarizes poorly), crypto passes. |
| **Cart splitting / multi-merchant bundles** | **Unsupported** | `checkout_mandate.md` explicitly notes `checkout.line_items` *"does not support splitting the open Checkout Mandate across multiple Checkouts."* |
| **Deterministic Mandate selection & key custody** | **Implementation detail** | `specification.md` and `implementation_considerations.md` leave mandate storage, selection, receipt integrity protection, and `agent_sk` HSM/tool-call isolation entirely to implementers. |
| **Dynamic merchant / MCC / category allowlists** | **Missing** | `checkout.allowed_merchants` and `payment.allowed_payees` enumerate exact `Merchant` objects — no MCC codes, spending categories, or wildcards. |

---

## 5. Dispute & Audit Logging Analysis

### 5.1 Non-Repudiation Chain & Available Dispute Evidence

In a dispute, AP2 `v0.2.0` (`docs/ap2/specification.md#dispute-evidence` & `#dispute`) joins two parallel cryptographic chains via `checkout_hash` == `transaction_id`:

- **Held by SA and Merchant:** Open (if HNP) + Closed **Checkout Mandate** (containing `checkout_jwt`) + Merchant-signed **Checkout Receipt** (`reference` = hash of closed Checkout Mandate, `order_id`).
- **Held by SA, CP, Network, and MPP:** Open (if HNP) + Closed **Payment Mandate** (`payment_amount`, `payee`, `payment_instrument`, `risk_data`) + MPP-signed **Payment Receipt** (`reference` = hash of closed Payment Mandate, `payment_id`, `psp_confirmation_id`, `network_confirmation_id`).
- **Verification procedure:** Independently re-verify both mandate chains, recompute `checkout_hash` from the raw `checkout_jwt`, verify `transaction_id == checkout_hash`, and confirm both receipt `reference` digests match their respective closed Mandates (requiring storage of full **compact-serialized SD-JWTs plus disclosures**, per `implementation_considerations.md`).

### 5.2 AI-Agent Presence Signaling to Networks & Issuers

- **In `v0.1.0`:** [`docs/specification.md`](https://github.com/google-agentic-commerce/AP2/blob/v0.1.0/docs/specification.md) explicitly described appending *"AI Agent presence and transaction modality (Human Present v/s Not Present)"* to authorization messages for networks/issuers.
- **In `v0.2.0`:** [`docs/overview.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/overview.md) retains prose stating *"The transaction packet may be appended with AI agent presence signals"*. **Crucial finding:** `payment_mandate.json` has **no explicit `agent_presence` or `transaction_modality` field**! Instead, networks/issuers infer modality structurally (whether a single user-signed Closed mandate was presented vs. an Open + Agent-signed Closed chain) or rely on out-of-band network/issuer signaling outside AP2's schema.

### 5.3 Missing Operational Dispute, Reconciliation & Audit Capabilities

AP2 `v0.2.0` explicitly notes that *"Specific details of how this is used for dispute resolution, retention, and retrieval requirements are outside the scope of this specification."* Concrete operational gaps include:

1. **No standardized evidence retrieval API:** `specification.md` explicitly marks automated retrieval of the Checkout Mandate via `transaction_id` (e.g., when a card issuer or network only holds the Payment Mandate) as *future work / out of scope*.
2. **No retention SLA, archival format, or tamper-evident log:** No WORM/append-only log spec, no Merkle-tree transparency log, no minimum retention period aligned to card chargeback windows (typically 120+ days), and no requirement for independent third-party escrow of the SD-JWT + disclosure bundle.
3. **No card-network chargeback mapping:** Zero occurrences of `chargeback` in `docs/ap2/*.md`. AP2 does not define liability shifts, reason-code mappings (e.g., "unauthorized" vs. "item not as described" vs. "agent bought wrong variant"), or Visa/Mastercard/Amex representment packet formats.
4. **No prompt/reasoning/UI-rendering transcript binding:** AP2 intentionally omits conversational prompts for privacy (`docs/faq.md`). While protecting PII, it removes evidence of *why* the agent selected an item, what the Trusted Surface actually rendered to the user (beyond the unverified display convention of OpenID4VP `transaction_data[0]`), or whether the user clicked through a misleading summary.
5. **No post-settlement lifecycle artifacts:** No standardized schemas for **partial captures, refunds, chargebacks, reversals, cancellations, price adjustments, or delivery/fulfillment confirmation**. `PaymentReceipt.status` is binary (`"Success"` | `"Error"`), creating reconciliation blind spots between `payment_amount` in the mandate and actual settled/refunded amounts.
6. **No revocation or rejection-attempt audit trail:** While Verifiers MUST return signed error receipts on failed authorization, there is no standardized centralized log capturing rejected/blocked attempts, key compromises, or post-issuance mandate cancellations.
7. **Push-rail finality gap (x402 / real-time bank):** On irreversible rails (x402 stablecoins, instant bank push), cryptographic dispute evidence proves *who* authorized the transfer, but provides **no escrow, reversal, or arbitration hook** if the merchant fails to deliver.

---

## 6. Source Verification Table

Every major claim above maps to an in-session verified URL fetched on `2026-12-23`.

| Claim / Area | Verification Tag | Exact In-Session Source URL |
| --- | --- | --- |
| AP2 repo (`Apache-2.0`, 3,310 stars, `pushed_at: 2026-06-17T01:24:46Z`, releases `v0.1.0` `2025-09-16` & `v0.2.0` `2026-04-28`) | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2 ; https://github.com/google-agentic-commerce/AP2/releases/tag/v0.1.0 ; https://github.com/google-agentic-commerce/AP2/releases/tag/v0.2.0 |
| AP2 `v0.2.0` roles, modes, versioning, dispute evidence, verification rules, extension points | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/specification.md ; https://ap2-protocol.org/ap2/specification/ |
| Checkout Mandate (`mandate.checkout.1`, `mandate.checkout.open.1`), max-flow line items, no split checkout | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/checkout_mandate.md ; https://ap2-protocol.org/ap2/checkout_mandate/ |
| Payment Mandate (`mandate.payment.1`, `mandate.payment.open.1`), 8 constraints, `UPI` & `PISP` examples, float example doc bug | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/payment_mandate.md ; https://ap2-protocol.org/ap2/payment_mandate/ |
| Agent Authorization (OpenID4VP `transaction_data`, `com.emvco.dpc`, User Credential vs Trusted Agent Provider, fail-closed constraints, Mandate Receipt enum) | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/agent_authorization.md ; https://ap2-protocol.org/ap2/agent_authorization/ |
| HP / HNP step-by-step flows & double-spend guidance | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/flows.md ; https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/implementation_considerations.md |
| Threat model ("prompt injection infeasible", non-deterministic SA double-spend caveat, decoy digests, salt-entropy `Ed25519` rule) & conflicting `specification.md` ban tracked in `AP2#268` (`open`) | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/security_and_privacy_considerations.md ; https://github.com/google-agentic-commerce/AP2/issues/268 |
| Exact JSON schemas (`checkout_mandate.json`, `open_checkout_mandate.json`, `payment_mandate.json`, `open_payment_mandate.json`, `checkout_receipt.json`, `payment_receipt.json`, `types/*.json`) | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/tree/main/code/sdk/schemas/ap2 |
| Reference Python SDK `AgentRecurrenceEvaluator` missing `frequency` check & `MandateContext` external counter | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/blob/main/code/sdk/python/ap2/sdk/constraints.py |
| FastMCP sample servers (`credentials_provider_mcp`, `merchant_agent_mcp`, `merchant_payment_processor_mcp`, `x402_psp_mcp`) & local JSON `revoke_payment_credential` | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/tree/main/code/samples/python/src/roles |
| AP2 `v0.1.0` `IntentMandate` / `CartMandate` / `PaymentMandate`, A2A extension URI, `prompt playback`, `transaction modality`, `V1.x` bank-rail roadmap | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/AP2/blob/v0.1.0/src/ap2/types/mandate.py ; https://github.com/google-agentic-commerce/AP2/blob/v0.1.0/docs/a2a-extension.md ; https://github.com/google-agentic-commerce/AP2/blob/v0.1.0/docs/specification.md ; https://github.com/google-agentic-commerce/AP2/blob/v0.1.0/docs/roadmap.md |
| `a2a-x402` Extension v0.2 (`Apache-2.0`, 575 stars, pushed `2026-12-23`, Standalone vs Embedded Flow, Atomic vs Delegated signing) | `Verified (primary spec/repo)` | https://github.com/google-agentic-commerce/a2a-x402 ; https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2/spec.md |
| RFC 9901 (SD-JWT) & RFC 7800 (`cnf` PoP) normative references | `Verified (primary spec/repo)` | https://datatracker.ietf.org/doc/rfc9901/ ; https://datatracker.ietf.org/doc/html/rfc7800 |
| `Delegate SD-JWT` moved from `GarethCOliver/gco-delegate-sd-jwt` to IETF OAuth WG draft | `Verified (primary spec/repo)` | https://github.com/oauth-wg/oauth-delegate-sd-jwt ; https://datatracker.ietf.org/doc/draft-ietf-oauth-delegate-sd-jwt/ |
| OpenID4VP 1.0, W3C Digital Credentials API, W3C SPC, W3C WebAuthn L3, UCP, A2A, MCP landing specs | `Verified (primary spec/repo)` | https://openid.net/specs/openid-4-verifiable-presentations-1_0-final.html ; https://www.w3.org/TR/digital-credentials/ ; https://www.w3.org/TR/secure-payment-confirmation/ ; https://www.w3.org/TR/webauthn-3/ ; https://ucp.dev ; https://a2a-protocol.org/latest/ ; https://modelcontextprotocol.io/docs/2026-07-28/getting-started/intro |
| Google Cloud launch announcement (`2025-09-16`, "Announcing Agent Payments Protocol (AP2)") | `Verified (secondary/blog)` | https://cloud.google.com/blog/products/ai-machine-learning/announcing-agents-to-payments-ap2-protocol |
| Google donation of AP2 to FIDO Alliance (`2026-04-28`) & AP2 `v0.2` HNP release | `Verified (secondary/blog)` | https://blog.google/products-and-platforms/platforms/google-pay/agent-payments-protocol-fido-alliance/ |
| FIDO Alliance agentic standards working groups (HTTP `403` to automated fetch; title & details via search snippets corroborated by Google blog) | `Verified (secondary/blog)` | https://fidoalliance.org/fido-alliance-to-develop-standards-for-trusted-ai-agent-interactions/ |
| Mastercard Verifiable Intent (`agent-intent/verifiable-intent`, Draft v0.1, `Apache-2.0`, layered SD-JWT) | `Verified (primary spec/repo)` | https://github.com/agent-intent/verifiable-intent ; https://verifiableintent.dev/ |
| Convergence timeline & exact merged wire profile between FIDO Alliance AP2 and Mastercard Verifiable Intent as of Dec 2026 (W3C TPAC 2026 PDF reachable, contents not parsed in-session) | `Unverified / Ambiguous` | https://www.w3.org/2026/Talks/TPAC/fido-agentic-payments-tpac2026.pdf |
| Card-network chargeback reason-code mapping, liability shifts, and real-time bank rail (Pix/FedNow/SEPA Instant) bindings for AP2 | `Unverified / Ambiguous` | Out of scope in https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/specification.md |
