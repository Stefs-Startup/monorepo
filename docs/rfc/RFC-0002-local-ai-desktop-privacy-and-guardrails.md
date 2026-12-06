# RFC-0002: Local AI Desktop Privacy & Guardrails

**Status:** Proposed  
**Date:** 2026-12-04  
**Deciders:** Company of One  
**Reference Implementation:** [`apps/exp-autocomplete-mesh/`](../../apps/exp-autocomplete-mesh/README.md) (EXP-005)

---

## Context

Desktop AI assistants that read active application context (`AXUIElement`) and record interaction telemetry face two critical trust risks:
1. **Unintended Credential Capture**: Reading focused text fields while a user is inside a password manager or keychain utility can expose secrets to inference buffers or IPC logs.
2. **Telemetry PII Leakage & Unreliable Updates**: Persisting raw editor prefixes to disk (e.g., Write-Ahead Logs) risks storing `Bearer` tokens, OAuth secrets, API keys, or email addresses, while naive model/adapter updates can drop in-flight user requests.

This RFC defines mandatory privacy, redaction, and resilience guardrails for local-first AI desktop applications in the monorepo.

---

## Decision

All local AI desktop applications MUST enforce the following four guardrails:

### 1. Zero-Cloud Default & Transparent Disclosures
- Inference and context processing MUST default to **100% local execution** (no cloud keystroke logging, no external API calls for inline completions unless explicitly opted in).
- Onboarding MUST explicitly disclose what the application does **not** do:
  - No cloud keystroke logging.
  - No password or credential vault capture.
  - Password managers excluded by default.

### 2. Pre-Capture Sensitive-App Blocklist
- Enforce a default-on blocklist of password managers and credential vaults **before** calling `AXUIElement` context-extraction APIs or transmitting any prefix over IPC:
  - `com.1password.1password` (1Password)
  - `com.apple.keychainaccess` (macOS Keychain Access)
  - `com.bitwarden.desktop` (Bitwarden)
  - `com.agilebits.onepassword7` (1Password 7)
- Expose user-configurable toggles in onboarding/settings (including optional exclusions such as `com.apple.Terminal` unchecked by default), persisted locally.
- Implement the suppression check (`shouldSuppressCapture(bundleId:)`) in the pure Functional Core so it is deterministically unit-tested without GUI dependencies.

### 3. Zero-PII Telemetry Redaction
- Any telemetry or feedback event (e.g., accepted completion deltas) MUST pass through a mandatory `RedactPII` transformation in the pure domain core **before** any local WAL or disk persistence.
- At minimum, redaction MUST strip:
  - `Bearer <token>` authorization headers
  - `ya29.<oauth>` Google OAuth tokens
  - `sk-*` API keys
  - Email addresses (`user@domain.tld`)

### 4. Atomic Hot-Swap & Offline Resilience
- Model/LoRA adapter updates MUST use atomic, lock-free or `RWMutex`-guarded slot swaps so **0** in-flight completion requests are dropped during updates.
- Every synced adapter artifact MUST pass **SHA-256 checksum verification** before activation; failed verification must leave the previous active adapter untouched.
- Telemetry and peer sync MUST operate offline-first via a local Write-Ahead Log (WAL) with clean dirty-state recovery on restart.

---

## Rationale

| Alternative | Why Rejected |
| :--- | :--- |
| Post-capture filtering in daemon only | Still reads sensitive `AXUIElement` text into memory and sends it over IPC. |
| Best-effort regex redaction after disk write | Leaves raw PII on disk between write and compaction. |
| Blocking inference during adapter reload | Drops active user keystrokes and violates the `< 60ms` P95 latency budget. |

---

## Consequences

- `AppDelegate` / AX polling loops must check `shouldSuppressCapture(bundleId:)` prior to any `AXUIElement` attribute reads.
- Daemon storage packages must treat `RedactPII` as an unbypassable pre-condition on `WAL.Append`.
- Any new sensitive-app bundle IDs or PII token patterns should be added to the shared pure core and covered by regression tests.
