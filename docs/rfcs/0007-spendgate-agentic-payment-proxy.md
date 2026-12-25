# RFC-0007: SpendGate — Neutral Agentic Payment Spend-Guardrail & Dispute-Logging Proxy

- **Status:** `Exploring`
- **Date:** 2026-12-23
- **Author:** Stefan + Gemini
- **License Target:** `Apache-2.0`
- **Planned Packages:** `packages/spendgate-core` (`@cmp/spendgate-core`), `apps/spendgate` (`@cmp/spendgate`)
- **Related Research:** [Agentic Payments Landscape](../research/README.md), [Cross-Check Verification & Gap Analysis](../research/agentic-payments-verification-and-gaps.md)

---

## 1. What It Is (Mental Model & Architectural Thesis)

**SpendGate** is a local-first, standalone open-source (`Apache-2.0`) spend-guardrail sidecar daemon and MCP/HTTP payment proxy that sits deterministically on the execution path between AI agents and payment rails.

Its core rule is simple: **agents never hold payment credentials, and LLMs never sit inside the Policy Enforcement Point (PEP).** Agents receive only short-lived, attenuated proxy tokens (`sg_tok_...` / `sg_mnd_...`). Every payment challenge or checkout quote is normalized, evaluated against a strict versioned policy in pure deterministic code, reserved atomically in an integer minor-unit ledger, optionally stepped up to a human via WebAuthn/Passkey, executed by a rail adapter holding isolated credentials, and sealed into a tamper-evident, offline-verifiable **JCS (`RFC 8785`) hash-chained dispute bundle**.

Following [`docs/monorepo-conventions.md`](../monorepo-conventions.md), SpendGate separates a **pure zero-I/O functional core** from its **imperative daemon shell** in TypeScript (Node 20+, `"strict": true`):

- **`packages/spendgate-core` (`@cmp/spendgate-core`)** — Zero-I/O pure library: strict policy schema & deterministic evaluator, monotonic `parent → child` sub-mandate attenuation checker (`isStrictSubset`), integer minor-unit ledger state machine, JCS (`RFC 8785`) hash-chain builder, Ed25519 receipt/bundle verifier, and Markdown representment summary formatter.
- **`apps/spendgate` (`@cmp/spendgate`)** — Imperative shell daemon & CLI: local Unix socket / `127.0.0.1` HTTP proxy + MCP stdio bridge, SQLite (`WAL` + `BEGIN IMMEDIATE`) atomic ledger & 180+ day WORM dispute vault behind `StorageAdapter`, OS Keychain / passphrase-encrypted vault behind `KeyCustodyProvider`, localhost WebAuthn/Passkey HITL approval UI + lower-assurance CLI fallback behind `ApprovalChannel`, dual-rail v1 `RailAdapter` implementations (**`x402 v2`** + **`Stripe/ACP`** test mode), pluggable `AnchorProvider`, and CLI commands (`start`, `panic`, `approve`, `reconcile`, `export-bundle`, `verify-bundle`).

```mermaid
flowchart LR
    Agent["AI Agent / Sub-Agents\n(Scoped sg_tok only; no keys/PANs)"] -->|"HTTP 402 / MCP stdio\n+ redacted prompt hash"| Daemon["apps/spendgate Daemon\n(HTTP + MCP Bridge)"]
    Daemon -->|"Pure evaluation\n(zero LLM, zero I/O)"| Core["packages/spendgate-core\n(Policy + Attenuation + State Machine)"]
    Human["Human Approver\n(Touch ID / FIDO2)"] -->|"WebAuthn sig over\nSHA-256(JCS(quote))"| HITL["ApprovalChannel\n(Localhost WebAuthn UI / CLI)"]
    HITL --> Daemon
    Daemon <-->|"BEGIN IMMEDIATE holds,\nvelocity, kill switch"| SQLite["StorageAdapter: SQLite\n(Atomic Ledger + 180d+ Dispute Vault)"]
    Daemon <-->|"OS Keychain / Vault"| Custody["KeyCustodyProvider\n(Keys & Stripe Secrets)"]
    Daemon -->|"Dual-rail v1"| Adapters["RailAdapters\n(x402 v2 + Stripe/ACP Test Mode)"]
    Adapters -->|"Receipts, tx hashes,\nadjustments[], JWK/DID snapshots"| SQLite
    SQLite -->|"Head checkpoints"| Anchor["AnchorProvider\n(Local signed + optional public)"]
    SQLite -->|"Offline export"| Bundle["evidence-bundle.json +\ndispute-summary.md"]
```

**v1 Target Audience & Deployment Model:** Solo developers and power users running local coding/shopping/API agents who want deterministic cross-rail spend control and dispute-grade evidence on a laptop/workstation — architected with clean `StorageAdapter`, `PolicyEngine`, `KeyCustodyProvider`, `ApprovalChannel`, and `AnchorProvider` interfaces so self-hosted team mode (Postgres, Cedar/OPA, Slack/push approvals, KMS/MPC signers) drops in cleanly in v2 without rewriting `@cmp/spendgate-core`.

---

## 2. Problem It Solves (Grounded in December 2026 Research)

Our verified December 2026 landscape audit ([`docs/research/agentic-payments-verification-and-gaps.md`](../research/agentic-payments-verification-and-gaps.md)) identified eight structural spend-guardrail gaps and five dispute-logging gaps that no existing protocol or open-source proxy closes end to end:

1. **Fragmented, single-rail spend limits:**
   - `x402 v2` explicitly places client-side budget management and session handling *out of scope*.
   - Google AP2 `v0.2.0` defines single-mandate bounds (`payment.budget`, `payment.agent_recurrence`) with caller-supplied state, zero `revok`/`revocat` protocol mechanics across the 10 checked spec docs, out-of-scope multi-agent delegation, and a verified bug in its reference Python SDK (`AgentRecurrenceEvaluator` ignores `frequency` and `last_used_date`).
   - Stripe/OpenAI ACP (`2026-04-17`) scopes `Allowance` to one checkout/seller; Stripe's `SharedPaymentIssuedToken` (`2026-12-16.preview`) allows multi-resolve under a single TRID, and its revocation endpoint (`POST /v1/shared_payment/issued_tokens/{id}/revoke`) stops *future* resolves only — it does **not** cancel already-returned credentials or revoke the underlying card agentic token.
   - Google/Shopify UCP (`v2026-08-25`) delegates spend limits to payment handlers and tells platforms order data *SHOULD* be treated as ephemeral, colliding with 120–180+ day card chargeback windows.
2. **Immature open-source baseline & risky defaults:**
   - The four self-hostable cross-rail OSS spend guards surveyed (`Ivan825/Mandate`, `suseendar1414/pursestring`, `finchain-solutions/agent-spend-guard`, `ut181749ut/saifuban`) total **4 GitHub stars combined** as of December 23, 2026.
   - `@x402/mcp` defaults to `autoPayment: true` and `onPaymentRequested: () => true` (bounded only by a `$1` per-call default), and multiple CLI x402 proxies read raw signing keys from env vars or local files.
   - LLM token-budget proxies (`litellm`, `bifrost`, `Portkey`) meter static token price tables, not dynamic commerce quotes or payment dispute artifacts.
3. **Missing tamper-evident, cross-rail dispute logging:**
   - No protocol or OSS proxy links `prompt commitment → policy verdict & budget snapshot → mandate/sub-mandate → WebAuthn human approval → merchant/402 quote & JWK/DID key snapshots → settlement receipt → append-only adjustments[]` into one offline-verifiable artifact.
   - Card rails lack standardized chargeback evidence packets (ACP webhooks rely on symmetric `HMAC-SHA256`, which weakens third-party non-repudiation), while `x402 exact/upfront` settlements are irreversible with no native escrow or buyer-initiated arbitration.

---

## 3. Alternatives & Comparison

| Option | Strengths | Key Limitations vs. SpendGate v1 |
| :--- | :--- | :--- |
| **`@x402/mcp` built-in hooks** | Native `x402 v2` `_meta["x402/payment"]` client library | Permissive defaults (`autoPayment: true`, `$1` per-call), single-rail, no atomic cross-rail budget, no dispute vault |
| **`Ivan825/Mandate`** (`AGPL-3.0`) | Broadest OSS dispute/audit stack (sub-mandates, WebAuthn, Ed25519 receipts, daily `/anchors`) | `AGPL-3.0` copyleft friction; Postgres-heavy; lacks FX conversion; no `x402 v2` + `ACP` dual-rail v1 adapter pairing |
| **`suseendar1414/pursestring`** (`Apache-2.0`) | `SHA256` idempotency, loop breaker, local hash chain | v0.4.0 alpha with stubbed/untested payout & x402 adapters; no WebAuthn HITL or offline dispute bundle export |
| **`finchain-solutions/agent-spend-guard`** (`MIT`) | SQLite `BEGIN IMMEDIATE` holds, split detection, HMAC mandates, hash chain | Single-currency, BYO payment executor, no WebAuthn approval, no external anchoring or card representment summary |
| **Hosted SaaS (`mcp.stripe.com`, Crossmint, Sponge, Locus)** | Turnkey card/wallet onboarding, managed PCI vault | Closed-source enforcement, vendor lock-in, single-ecosystem silos, cannot verify code or export neutral cross-rail bundles |
| **LLM token gateways (`litellm`, `bifrost`, `Portkey`)** | Mature virtual-key org/team/project budgets | Meters static LLM token rates rather than dynamic checkout quotes, irreversible settlements, or chargeback packets |
| **Raw Cedar / OPA sidecar** | Formal policy languages | Authorization primitives only — no atomic spend ledger, FX, split breaker, key custody, rail adapters, or dispute vault |
| **SpendGate (This RFC)** (`Apache-2.0`) | Local-first SQLite daemon, dual-rail v1 (`x402 v2` + `Stripe/ACP`), strict zero-LLM core, monotonic sub-mandates, WebAuthn HITL, offline-verifiable JCS dispute bundles | New codebase; v1 covers solo local-first + static FX (team Postgres, KMS/MPC, live FX, UCP/AP2 merchant flows deferred to v2) |

---

## 4. v1 System Architecture & Core Specifications

### 4.1 Threat Model, Enforcement Boundary & Key Custody

- **Separate local daemon:** `apps/spendgate` runs as an independent local process listening on a restricted Unix domain socket (mode `0600`) or `127.0.0.1` HTTP port, plus a thin MCP stdio bridge forwarding tool calls over that socket.
- **No raw credentials in agent context:** Agents receive only opaque, short-lived, mandate-scoped bearer tokens (`sg_tok_...` tied to a root or child `sg_mnd_...`). Raw EVM private keys, Stripe secret keys, and card PANs are never passed in env vars, MCP responses, or logs.
- **`KeyCustodyProvider` interface (v1):**
  ```ts
  export interface KeyCustodyProvider {
    readonly providerId: string;
    signDigest(keyRef: string, digest: Uint8Array, algorithm: "ed25519" | "secp256k1" | "es256"): Promise<Uint8Array>;
    getPublicKey(keyRef: string): Promise<{ algorithm: string; jwk: Record<string, unknown> }>;
    getSecret(secretRef: string): Promise<string>; // Scoped strictly to RailAdapter execution
  }
  ```
  v1 ships two adapters: **OS Keychain** (macOS Keychain / Linux Secret Service) and a **passphrase-encrypted local vault file** (Argon2id + AES-256-GCM) for headless environments.
- **Explicit local threat-model boundary:** Running the daemon on the same OS UID as an unsandboxed, shell-capable coding agent cannot prevent a rogue agent with arbitrary host exec rights from targeting the daemon's user session. For full process isolation against shell-capable agents, operators run `apps/spendgate` inside a dedicated Docker container or under a separate OS user — supported directly by the Unix socket / HTTP boundary with zero architecture changes. External KMS/MPC/hardware signers (e.g., Turnkey, AWS KMS, HSM) plug into `KeyCustodyProvider` in v2.

### 4.2 Strict Versioned Policy DSL & Monotonic Sub-Mandate Attenuation

Every policy document is parsed with a strict schema (Zod + exported JSON Schema) that **rejects unknown fields (fail-closed)** and computes a canonical `policy_hash = "sha256:" + sha256(JCS(normalized_policy))`. Every ledger hold and dispute event records the exact `policy_hash` that evaluated it. A pluggable `PolicyEngine` interface reserves room for Cedar or OPA/Rego bundles in v2.

**v1 Policy YAML Example (integer minor units only — zero floats):**

```yaml
schema_version: "spendgate.policy/v1"
policy_id: "pol_dev_research_root"
base_currency: "USD"
minor_unit_exponent: 2 # All amounts in integer minor units (USD cents)
static_fx_rates:
  # Integer numerator / denominator scaling to base_currency minor units (v1 config-pinned)
  USDC: { num: 1, den: 10000, source: "static_config", pinned_at: "2026-12-23T00:00:00Z" } # 6 dec -> 2 dec
  EUR:  { num: 108, den: 100, source: "static_config", pinned_at: "2026-12-23T00:00:00Z" }

rails: ["x402_v2", "stripe_acp"]
expires_at: "2027-01-31T23:59:59Z"

limits:
  per_tx_max_minor: 2500          # $25.00
  rolling_windows:
    - window_seconds: 60          # 1 min burst guard
      max_amount_minor: 1000      # $10.00
      max_tx_count: 5             # Includes pending + denied attempts
    - window_seconds: 86400       # 24h rolling cap
      max_amount_minor: 10000     # $100.00
      max_tx_count: 30
  lifetime_max_minor: 50000       # $500.00

split_purchase_guard:
  enabled: true
  window_seconds: 600             # 10 min rolling window per (agent_tree, merchant_key)
  max_cumulative_minor: 2500      # Blocks splitting a $40 purchase into two $20 calls
  count_denied_attempts: true

constraints:
  allow_recurring: false
  require_refundable_when_supported: true
  max_tax_shipping_bps: 1500      # 15% over subtotal; fails closed if exceeded
  allowed_domains: ["api.example.com", "shop.example.com"]
  allowed_pay_to: ["0x000000000000000000000000000000000000dead"]
  allowed_mccs: ["5734", "5815"]
  allowed_assets: ["eip155:84532/erc20:0x036CbD53842c5426634e7929541eC2318f3dCF7e"]
  blocked_sku_patterns: ["gift_card", "crypto_swap"]

hitl_escalation:
  always_require_above_minor: 1000            # >= $10.00 steps up to WebAuthn
  require_on_new_merchant: true
  require_on_irreversible_above_minor: 100    # x402 exact/upfront >= $1.00 warns + requires HITL
  approval_ttl_seconds: 300
  allow_cli_fallback: true                    # Tagged approval_strength: "cli_local"
```

**Deterministic PEP Rules (`packages/spendgate-core` — zero LLM calls):**

1. **Integer minor-unit arithmetic only:** All amounts, FX conversions, and tax/shipping deltas use `BigInt` integer math (ceiling rounding toward conservative budget consumption on FX conversion).
2. **Structured quote checks:** Evaluates canonicalized domain, `merchant_id`, `payTo`, `asset`/`currency`, `mcc`, `tax_shipping_bps`, `is_recurring`, `refundable`, and SKU deny/allow rules. Missing required fields fail closed unless explicitly marked optional by the rail schema.
3. **Rolling velocity & split-purchase breakers:** Windows sum `AUTHORIZED + SUBMITTING + SETTLED + PENDING_RECONCILE` amounts, and `max_tx_count` / `split_purchase_guard` count **denied** attempts so runaway loops or sub-threshold probing trip an automatic mandate cooldown/freeze.
4. **Monotonic N-level sub-mandate attenuation (`isStrictSubset(child, parent)`):**
   - `child.rails ⊆ parent.rails`
   - `child.expires_at <= parent.expires_at`
   - `child.limits.per_tx_max_minor <= parent.limits.per_tx_max_minor` (and likewise `lifetime_max_minor` and every rolling window)
   - `child.constraints` allowlists (`allowed_domains`, `allowed_pay_to`, `allowed_mccs`, `allowed_assets`) are strict subsets of non-empty parent allowlists (and `blocked_sku_patterns` is a superset)
   - `allow_recurring` cannot widen (`false → true` rejected); `require_refundable_when_supported` cannot weaken (`true → false` rejected)
   - `hitl_escalation` thresholds cannot relax (`child <= parent` on dollar thresholds; `false` cannot override parent `true`)
   - **Atomic tree debit & cascading revoke:** Every child reservation atomically debits every ancestor mandate in the same SQLite transaction; revoking a parent immediately revokes all descendant mandates.

### 4.3 Dual-Rail `RailAdapter` Contracts (`x402 v2` + `Stripe/ACP`)

```ts
export type RailId = "x402_v2" | "stripe_acp";

export interface NormalizedQuote {
  readonly rail: RailId;
  readonly merchantKey: string;            // Canonical domain, payTo, or Stripe merchant_id
  readonly currency: string;
  readonly amountMinor: bigint;
  readonly subtotalMinor?: bigint;
  readonly taxAndShippingMinor?: bigint;
  readonly assetId?: string;               // CAIP-2/CAIP-19 for x402
  readonly mcc?: string;
  readonly isRecurring: boolean;
  readonly finality: "reversible_card" | "auth_capture_escrow" | "irreversible_push";
  readonly refundable: boolean | "unknown";
  readonly lineItemSkus: readonly string[];
  readonly quoteExpiresAt: string;         // ISO-8601 UTC
  readonly rawChallengeHash: string;       // sha256:... of exact wire payload
  readonly signerKeyRefs: readonly string[]; // JWK/DID/DNS refs to snapshot at issuedAt
}

export interface RailAdapter {
  readonly railId: RailId;
  parseChallengeOrQuote(rawInput: unknown): NormalizedQuote | null;
  executeAuthorized(ctx: ExecutionContext): Promise<ExecutionOutcome>;
  pollSettlementStatus(txId: string, externalRef: string): Promise<ReconcileOutcome>;
  cancelOrVoidIfSupported(txId: string, externalRef: string): Promise<CancelOutcome>;
  ingestWebhookOrAdjustment(rawWebhook: unknown, headers: Record<string, string>): Promise<NormalizedAdjustment[]>;
}
```

- **`x402 v2` Adapter (HTTP `402` + MCP `_meta["x402/payment"]`):**
  - Requires `x402Version: 2` (`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE` headers and `EXTENSION-RESPONSES`; rejects silent downgrade to v1 unless explicitly configured).
  - Enforces tight `validBefore` TTLs (bounded by `quoteExpiresAt` and policy cap) to shrink offline replay exposure.
  - Prefers `auth-capture` over `exact`/`upfront` whenever the server advertises both in `accepts[]`. Any `exact`/`upfront` quote with `amount >= require_on_irreversible_above_minor` triggers HITL with an explicit irreversibility notice.
  - Tracks `upto` **zero-settlement non-consumption** (recording a warning flag so operators know an unconsumed EIP-3009/Permit2 authorization remains potentially replayable until `validBefore`).
  - Archives `offer-receipt` (when present) and fetches/snapshots referenced `did:web` / DNS TXT `_controllers.<domain>` records into `key_snapshots` at `issuedAt`.
- **`Stripe / ACP` Adapter (Sandbox / Test-Mode Card Rail in v1):**
  - Supports ACP Checkout Sessions (`2026-04-17`) plus Stripe `PaymentIntent` / `SharedPaymentGrantedToken` (`2026-09-30.preview`) / `SharedPaymentIssuedToken` (`2026-12-16.preview`) test-mode flows.
  - Verifies Stripe webhook signatures and ACP `Merchant-Signature` HMAC headers (300s replay window), explicitly recording `non_repudiation_grade: "symmetric_hmac"` vs asymmetric signatures in the dispute bundle.
  - Tracks the Stripe **`IssuedToken` post-revoke nuance**: calling `revoke` flips SpendGate's mandate to `REVOKED` while leaving any previously resolved `DTVV` cryptograms flagged in `pending_exposure` until settled or expired — never falsely marking already-resolved credentials as safe.
  - Ingests `Order` snapshots and normalizes `refund`, `credit`, `return`, and `dispute` into append-only `adjustments[]` rows.
- **Deferred v2 Adapters:** Native AP2 `v0.2.0` merchant flows (SD-JWT `mandate.checkout(.open).1` / `mandate.payment(.open).1`), UCP `v2026-08-25` (`/.well-known/ucp`, RFC 9421 + RFC 9530, `dev.ucp.common.payment.ap2_mandate`), and additional card/issuing rails (Lithic, Privacy.com, Tempo MPP).

### 4.4 Conservative Fail-Closed Ledger State Machine & SQLite Schema

```mermaid
stateDiagram-v2
    [*] --> INIT
    INIT --> DENIED: Policy fail / attenuation fail / panic active
    INIT --> PENDING_APPROVAL: HITL or irreversibility threshold hit
    INIT --> AUTHORIZED: Auto-approved (within policy + hold locked)
    PENDING_APPROVAL --> EXPIRED: Approval TTL elapsed (hold released)
    PENDING_APPROVAL --> REJECTED: Human denied (hold released)
    PENDING_APPROVAL --> AUTHORIZED: WebAuthn / CLI approval verified
    AUTHORIZED --> SUBMITTING: RailAdapter begins sign/send
    SUBMITTING --> FAILED_PRE_SIGN: Error proven before sign/send (hold released)
    SUBMITTING --> SETTLED: Confirmed receipt / tx hash
    SUBMITTING --> PENDING_RECONCILE: Post-sign timeout / 5xx (hold LOCKED)
    PENDING_RECONCILE --> RECONCILED_SETTLED: Verified settled via poll/chain/Stripe
    PENDING_RECONCILE --> RECONCILED_RELEASED: Verified unspent / expired / voided
    SETTLED --> DISPUTED: Adjustment dispute/chargeback ingested
    RECONCILED_SETTLED --> DISPUTED: Adjustment dispute/chargeback ingested
```

**Core Invariant (Fail-Closed):** Once a transaction enters `SUBMITTING` and crosses the sign/dispatch boundary, **any timeout, network drop, or HTTP 5xx transitions to `PENDING_RECONCILE` — never auto-released.** The reserved budget remains locked across all ancestor mandates until `spendgate reconcile` (or background polling) proves settlement or safe expiration/void. Pre-sign `PENDING_APPROVAL` holds auto-expire and release cleanly after `approval_ttl_seconds`.

**SQLite Schema (`WAL` mode, `BEGIN IMMEDIATE` for all reserve/transition writes, behind `StorageAdapter`):**

```sql
CREATE TABLE policy_versions (
  policy_hash TEXT PRIMARY KEY,          -- sha256:<hex> over JCS canonical policy
  schema_version TEXT NOT NULL,
  policy_id TEXT NOT NULL,
  canonical_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE mandates (
  mandate_id TEXT PRIMARY KEY,           -- sg_mnd_...
  parent_mandate_id TEXT REFERENCES mandates(mandate_id),
  depth INTEGER NOT NULL CHECK (depth >= 0),
  policy_hash TEXT NOT NULL REFERENCES policy_versions(policy_hash),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','COOLDOWN','REVOKED','EXPIRED')),
  lifetime_used_minor INTEGER NOT NULL DEFAULT 0, -- Reserved + settled in base currency minor units
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revoke_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE ledger_holds (
  tx_id TEXT PRIMARY KEY,                -- sg_tx_...
  idempotency_key TEXT NOT NULL UNIQUE,  -- sha256(mandate_id + rail + raw_challenge_hash)
  mandate_id TEXT NOT NULL REFERENCES mandates(mandate_id),
  policy_hash TEXT NOT NULL REFERENCES policy_versions(policy_hash),
  rail TEXT NOT NULL,
  merchant_key TEXT NOT NULL,
  state TEXT NOT NULL,                   -- INIT..DISPUTED enum
  currency TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  base_amount_minor INTEGER NOT NULL CHECK (base_amount_minor >= 0),
  fx_meta_json TEXT,
  finality TEXT NOT NULL,                -- reversible_card | auth_capture_escrow | irreversible_push
  external_ref TEXT,                     -- tx hash, PaymentIntent id, IssuedToken id
  approval_strength TEXT,                -- auto | webauthn_fido2 | cli_local
  post_revoke_exposure INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 180+ day WORM dispute vault (triggers reject UPDATE/DELETE in SQLite)
CREATE TABLE dispute_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_id TEXT,                            -- NULL for global events like PANIC_TRIGGERED
  event_type TEXT NOT NULL,
  event_time TEXT NOT NULL,
  payload_json TEXT NOT NULL,            -- RFC 8785 JCS canonical JSON
  prev_event_hash TEXT NOT NULL,         -- GENESIS or sha256 of prior row
  event_hash TEXT NOT NULL UNIQUE,
  proxy_key_id TEXT NOT NULL,
  proxy_sig_ed25519 TEXT NOT NULL
);

CREATE TABLE key_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  ref_uri TEXT NOT NULL,                 -- did:web:..., DNS TXT, JWKS URL
  fetched_at TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  raw_material TEXT NOT NULL
);

CREATE TABLE adjustments (
  adjustment_id TEXT PRIMARY KEY,        -- Append-only (refund, credit, return, dispute, void)
  tx_id TEXT NOT NULL REFERENCES ledger_holds(tx_id),
  kind TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  source_ref TEXT,
  raw_webhook_hash TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);

CREATE TABLE anchor_checkpoints (
  checkpoint_id TEXT PRIMARY KEY,
  through_seq INTEGER NOT NULL,
  root_event_hash TEXT NOT NULL,
  anchor_provider TEXT NOT NULL,         -- local_ed25519 | rekor | git | base_l2 | webhook
  external_proof_json TEXT,
  proxy_sig_ed25519 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

*Operational vs. Vault Separation:* Even if an integration adapter follows UCP's ephemeral order-data guidance for operational caches, `dispute_events`, `key_snapshots`, `adjustments`, and `anchor_checkpoints` retain minimum dispute-grade records for at least **180 days** (configurable up to statutory retention periods), enforced by SQLite `BEFORE UPDATE`/`BEFORE DELETE` abort triggers.

### 4.5 Out-of-Band HITL Step-Up & Instant Kill Switch

- **`ApprovalChannel` interface:** Decouples decision UX from the daemon so Slack/mobile push/webhook channels can plug in during v2.
- **Primary v1 channel — Localhost WebAuthn / Passkey UI:** Opens `http://127.0.0.1:<port>/approve/<challenge_id>` authenticated with a human session token (inaccessible to agent `sg_tok_...` credentials). Renders merchant, currency/amount, FX conversion, line-item SKUs, recurring/refundability flags, and a distinct warning banner for irreversible `x402 exact/upfront` quotes. The WebAuthn assertion signs:
  ```text
  challenge = SHA-256(JCS({ tx_id, policy_hash, raw_challenge_hash, base_amount_minor, finality, expires_at }))
  ```
- **Secondary v1 fallback — Headless CLI (`spendgate approve <tx_id>`):** Available only when `hitl_escalation.allow_cli_fallback: true`. Explicitly stamps `approval_strength: "cli_local"` (vs. `"webauthn_fido2"`) in both `ledger_holds` and the signed dispute bundle so auditors can distinguish hardware/platform-bound approvals from local terminal confirmations.
- **Global Instant Kill Switch (`spendgate panic` CLI + UI button):** Immediately flips all `ACTIVE`/`COOLDOWN` mandates to `REVOKED`, cancels all `PENDING_APPROVAL` challenges, flags any previously resolved Stripe `IssuedToken` cryptograms under `post_revoke_exposure = 1`, triggers `cancelOrVoidIfSupported()` where supported, and appends a signed `PANIC_TRIGGERED` record to `dispute_events`.

### 4.6 Tamper-Evident Dispute Vault, Privacy & Offline Verification

Every completed, denied, reconciled, or disputed transaction can be exported via **`spendgate export-bundle <tx_id>`** into two files:
1. **`evidence-bundle.json`** — Self-contained, offline-verifiable JCS (`RFC 8785`) envelope linking all evidentiary layers:
   ```json
   {
     "schema_version": "spendgate.evidence_bundle/v1",
     "tx_id": "sg_tx_01J...",
     "finality": "irreversible_push",
     "prompt_commitment": {
       "alg": "sha256",
       "digest": "sha256:...",
       "encrypted_blob_ref": null
     },
     "policy_evaluation": {
       "policy_hash": "sha256:...",
       "canonical_policy": { "...": "..." },
       "decision": "ALLOW_WITH_HITL",
       "pre_tx_budget_snapshot": {
         "mandate_id": "sg_mnd_child_01",
         "lifetime_remaining_minor": 4200,
         "rolling_24h_used_minor": 1800
       }
     },
     "mandate_chain": [
       { "mandate_id": "sg_mnd_root", "parent_mandate_id": null, "policy_hash": "sha256:..." },
       { "mandate_id": "sg_mnd_child_01", "parent_mandate_id": "sg_mnd_root", "policy_hash": "sha256:..." }
     ],
     "agent_context": {
       "agent_presence": true,
       "modality": "human_present_step_up",
       "rail_spec_version": "x402/v2"
     },
     "approval_proof": {
       "strength": "webauthn_fido2",
       "challenge_sha256": "sha256:...",
       "authenticator_data": "<base64url>",
       "client_data_json": "<base64url>",
       "signature": "<base64url>",
       "credential_public_key_jwk": { "...": "..." }
     },
     "quote": {
       "normalized": { "...": "..." },
       "raw_challenge_hash": "sha256:...",
       "raw_payload_b64": "<base64>"
     },
     "key_snapshots": [
       { "ref_uri": "did:web:merchant.example", "fetched_at": "2026-12-23T14:00:00Z", "content_sha256": "sha256:...", "raw_material": "..." }
     ],
     "settlement": {
       "rail": "x402_v2",
       "external_ref": "0x...",
       "non_repudiation_grade": "onchain_tx_final",
       "raw_receipt_b64": "<base64>",
       "zero_settlement_warning": false,
       "post_revoke_exposure": false
     },
     "adjustments": [],
     "chain_proof": {
       "seq": 42,
       "prev_event_hash": "sha256:...",
       "event_hash": "sha256:...",
       "proxy_key_id": "sg_proxy_ed25519_01",
       "proxy_sig_ed25519": "<base64url>",
       "anchor_checkpoint": {
         "anchor_provider": "local_ed25519",
         "through_seq": 42,
         "root_event_hash": "sha256:...",
         "external_proof_json": null
       }
     }
   }
   ```
   - **Privacy-first by default:** Stores only `SHA-256` `prompt_commitment` (zero plaintext prompts or PII in the bundle). Users may opt in to storing an encrypted local prompt blob separately for selective disclosure during a real dispute.
   - **Pluggable `AnchorProvider`:** Defends against local DB tail truncation with signed local checkpoints by default, plus optional external anchoring (e.g., Sigstore Rekor, Git commit log, Base L2 calldata, or append-only webhook) in v1/v2.
2. **`dispute-summary.md`** — Human-readable summary mapped to common Stripe/Visa/Mastercard representment checklist fields (transaction IDs, modality/AI-agent presence indicator, authorization proof strength, merchant/SKU quote snapshot, non-repudiation grade warning for symmetric HMAC webhooks, and append-only adjustment timeline).

**Offline CLI Commands:**
- `spendgate verify-bundle <path>` — Zero-network verification of JCS canonicalization, `prev_event_hash → event_hash` chain continuity, `policy_hash`, `isStrictSubset` across `mandate_chain`, WebAuthn assertion over quote hash (or explicit `cli_local` downgrade warning), proxy Ed25519 signatures, and anchor proof (if attached).
- `spendgate reconcile [--tx <id>]` — Queries `RailAdapter.pollSettlementStatus()` for all `PENDING_RECONCILE` rows, appends verification events, and transitions holds safely to `RECONCILED_SETTLED` or `RECONCILED_RELEASED`.

---

## 5. Phased Build Plan & Validation Wedge

| Phase | Scope | Exit Gate / Real-Env Verification |
| :--- | :--- | :--- |
| **Phase 1: Pure Core (`packages/spendgate-core`)** | Zero-I/O TypeScript library (`@cmp/spendgate-core`): strict Zod policy schema, integer minor-unit FX & rolling/split evaluator, `isStrictSubset` attenuation, ledger state machine, JCS (`RFC 8785`) hash-chain + Ed25519 bundle verifier, `dispute-summary.md` formatter | `node:test` + property tests proving no widening in `isStrictSubset`, zero floating-point math, and no auto-release from `PENDING_RECONCILE` |
| **Phase 2: Daemon & Vault (`apps/spendgate`)** | Unix socket / `127.0.0.1` HTTP daemon, SQLite `WAL` + `BEGIN IMMEDIATE` `StorageAdapter` with WORM triggers, OS Keychain / encrypted vault `KeyCustodyProvider`, localhost WebAuthn approval UI + `cli_local` fallback, `panic` switch, `export-bundle` / `verify-bundle` / `reconcile` | End-to-end local CLI + browser Touch ID/WebAuthn mock & real authenticator flow, tail-truncation detection via `AnchorProvider`, concurrent reservation race test |
| **Phase 3: Dual-Rail Adapters & E2E** | `x402 v2` adapter (HTTP `402` + MCP stdio bridge against local facilitator + Base Sepolia testnet) and `Stripe/ACP` adapter (Stripe test mode + mock ACP merchant server) | Real `Given → When → Then` flows passing: cross-rail budget exhaustion, split-purchase breaker, 3-level sub-mandate attenuation + cascading parent revoke, WebAuthn HITL on irreversible `x402`, post-sign timeout → `PENDING_RECONCILE`, Stripe `IssuedToken` post-revoke exposure tracking, and offline `verify-bundle` pass |
| **Phase 4: v2 Horizon (Deferred)** | Postgres team `StorageAdapter` (org → team → agent hierarchy), Cedar/OPA `PolicyEngine`, Slack/mobile push `ApprovalChannel`, KMS/MPC `KeyCustodyProvider`, live FX oracle, AP2 `v0.2.0` & UCP `v2026-08-25` native merchant adapters | Triggered only after v1 solo dual-rail wedge validates in daily dogfooding |

---

## 6. Why It's Not Ready Yet / Cost of Premature Adoption

Building everything the landscape lacks on Day 1 would stall shipping without proving the core local-first wedge. These items are **intentionally deferred**:

- **Postgres & multi-tenant org/team RBAC:** Adds infra setup tax for solo developers before the local SQLite contract and bundle schema prove ergonomic.
- **Cedar / OPA policy engines:** Adds DSL learning curves and external evaluator overhead; a strict YAML/JSON schema makes mathematical `isStrictSubset` attenuation straightforward in v1.
- **Live FX oracles & secondary LLM semantic verifiers:** Introduces network nondeterminism, latency, and prompt-injection surface directly inside the PEP. Static config-pinned integer FX + deterministic structured quote checks keep v1 fast and auditable.
- **Full native AP2 `v0.2.0` / UCP `v2026-08-25` merchant adapters:** Upstream specs are still actively settling (`AP2#268` rainbow-table conflict, UCP vertical drafts). Designing `NormalizedQuote` + `mandate_chain` to mirror their concepts keeps v2 adapter work localized.
- **Mandatory external public anchoring & PDF generators:** Optional `AnchorProvider` + JSON/Markdown export give verifiable integrity and Stripe/card representment clarity without forcing paid RPC/cloud dependencies or headless-browser PDF toolchains into v1.

---

## 7. Triggers to Revisit / Promote to ADR & Code

- [ ] Review and sign off on RFC-0007 v1 policy YAML schema, `StorageAdapter` SQLite DDL, and `evidence-bundle.json` schema.
- [ ] Confirm acceptance of the local single-UID OS threat-model boundary (Docker / separate OS user documented for shell-capable agents).
- [ ] Promote to an ADR + Conductor track to scaffold `packages/spendgate-core` (`@cmp/spendgate-core`) and execute Phase 1 TDD.
- [ ] Complete Phase 3 dual-rail E2E verification (`x402 v2` testnet + `Stripe` test mode) with zero failed-open timeout paths and passing offline `verify-bundle`.

---

## 8. References

- [Agentic Payments Landscape Index](../research/README.md)
- [Cross-Check Verification Ledger & Gap Analysis](../research/agentic-payments-verification-and-gaps.md)
- [Google AP2 (`v0.1.0` → `v0.2.0`) & FIDO / VDC Mandates](../research/agentic-payments-google-ap2-fido.md)
- [Coinbase / x402 Foundation (`x402` v1 vs v2)](../research/agentic-payments-coinbase-x402.md)
- [Stripe/OpenAI ACP (`2026-04-17`) & Google/Shopify UCP (`v2026-08-25`)](../research/agentic-payments-acp-ucp.md)
- [Open-Source MCP & Agent Spend-Limit Proxies (37 Verified Repos)](../research/agentic-payments-mcp-spend-proxies.md)
- [Monorepo Conventions (`@cmp/` naming, Pure Functional Core, strict TypeScript)](../monorepo-conventions.md)
