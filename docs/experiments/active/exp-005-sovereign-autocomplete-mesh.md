# 🔬 Experiment Proposal & Log: EXP-005 — Sovereign Autocomplete Mesh

> **Status:** `ACTIVE`  
> **Owner:** @sheldoncrosss  
> **Linear:** [`STE-68`](https://linear.app/stefswork/issue/STE-68/exp-005-sovereign-cross-platform-autocomplete-mesh-macos-mlp)  
> **Start Date:** 2026-12-02  
> **Target End Date:** 2026-12-16  

---

## 📋 1. Executive Summary & Problem Statement

### The Problem
Cloud-hosted inline autocomplete tools introduce three measurable engineering barriers for sovereign developer workflows:
1. **Network Round-Trip Latency**: Cloud inference calls routinely incur 150ms–450ms P95 latency, exceeding the 60ms perceptual threshold for inline ghost-text responsiveness.
2. **Credential & PII Leakage**: Sending raw editor/terminal/browser buffers to third-party APIs risks exfiltrating `Bearer` tokens, `ya29.` OAuth tokens, `sk-*` API keys, and email addresses.
3. **Single-Device Adaptation**: Local-only models lack sub-second P2P synchronization of fine-tuned LoRA adapters across a developer's personal workstation fleet (e.g., MacBook Pro ↔ Linux GPU node).

### The Proposed Solution
Build **Sovereign Autocomplete Mesh (`apps/exp-autocomplete-mesh/`)**, a local-first, peer-to-peer autocomplete system split cleanly into:
- **Go Daemon (`apps/exp-autocomplete-mesh/daemon/`)**: Manages Unix domain socket IPC, in-memory/local inference routing, atomic LoRA adapter hot-swap, Zero-PII redaction, SQLite/file-backed Write-Ahead Log (WAL) delta queueing, and Tailscale P2P chunked adapter sync on port `9098`.
- **macOS Swift Overlay (`apps/exp-autocomplete-mesh/macos/`)**: Captures focused text context via `AXUIElement` and renders inline ghost-text completions via a non-activating `NSWindow` overlay, communicating with the Go daemon over a local Unix domain socket.

---

## 🧪 2. Hypothesis & Scoring

### Hypothesis Statement
> **We believe that** combining a macOS `AXUIElement` + non-activating `NSWindow` ghost-text overlay with a local Go daemon that performs Zero-PII-redacted WAL logging, atomic LoRA hot-swapping, and Tailscale P2P chunked adapter sync  
> **for** sovereign multi-device developer workstations on a private tailnet  
> **will result in** sub-60ms inline autocomplete with zero PII persistence and zero dropped requests during adapter updates,  
> **and we will know this is successful when we observe** P95 end-to-end IPC + inference latency < 60ms, 20MB adapter sync < 500ms over local P2P, and 0 dropped completion requests across 1,000 concurrent requests during an atomic LoRA hot-swap.

### Value vs. Effort Scoring (RICE)

| Metric | Score | Rationale & Definition |
| :--- | :--- | :--- |
| **Reach** | `100%` | 100% of local coding, terminal, and spec-authoring sessions on macOS workstations. |
| **Impact** | `2.0` | Eliminates cloud autocomplete latency (>150ms -> <60ms) and prevents credential leakage. |
| **Confidence** | `85%` | Go UDS IPC, Tailscale Grants, and `MacOSX26.5.sdk` SwiftPM build flags are verified in this repo. |
| **Effort** | `5 dev-days` | Scaffold Go daemon core/shell, Swift `AXUIElement`/overlay, Tailscale ACLs, and integration tests. |

$$\text{RICE Score} = \frac{100 \times 2.0 \times 0.85}{5} = 34.0$$

> **Calculated RICE Score:** `34.0`

### 🎯 Niche & Stack Alignment
- **Niche Domain Knowledge:** Sovereign on-device/mesh AI inference, macOS Accessibility (`AXUIElement`) & non-activating `NSWindow` rendering, Zero-PII telemetry redaction, and Tailscale identity-scoped P2P mesh networking (`Grants` + `tag:autocomplete-mesh`).
- **Career-Focused Stack:** Go (`go test -race ./...`), Swift 6 / AppKit (`SwiftPM` with `MacOSX26.5.sdk`), Unix Domain Sockets, Write-Ahead Logging (WAL), and Tailscale ACLs/Grants.
- **Dogfooding Component:** Used directly on the author's macOS development workstation for inline completion across editors and terminals without external cloud inference calls.

---

## 📜 3. Functional & Non-Functional Requirements (`REQ-001` – `REQ-011`)

Every requirement below defines explicit **Acceptance Criteria (`AC-*`)** with numeric thresholds.

### `REQ-001`: End-to-End IPC & Inference Latency Budget
- **AC-1.1**: Given a 512-byte context payload sent over the Unix domain socket, when the Go daemon processes the request and returns a completion, then P95 end-to-end IPC + inference latency shall be **< 60ms** (budget: <= 5ms UDS round-trip + <= 50ms inference + <= 5ms overlay render).
- **AC-1.2**: Requests exceeding **100ms** daemon timeout shall abort cleanly and return a structured timeout error without blocking the macOS UI thread.

### `REQ-002`: Chunked P2P Adapter Sync
- **AC-2.1**: Given a **20MB** LoRA adapter file split into deterministic chunks (e.g., 1MB chunks with SHA-256 checksums), when synced between two peers over local Tailscale P2P (port `9098`), then total transfer + verification time shall be **< 500ms** (throughput >= 40MB/s on local LAN/loopback).
- **AC-2.2**: Corrupted chunks (SHA-256 mismatch) shall trigger bounded per-chunk retries (max **3 retries** with **50ms** backoff) before failing the sync transaction without touching the active adapter.

### `REQ-003`: Zero-Drop Atomic LoRA Hot-Swap
- **AC-3.1**: Given **1,000** in-flight or queued completion requests at 100 req/s, when an atomic LoRA adapter hot-swap executes, then **0** requests shall be dropped (`0%` error rate) and **0** torn/mixed-version adapter reads shall occur.
- **AC-3.2**: Adapter pointer/slot swap completes in **< 1ms** under `sync.RWMutex` or atomic pointer exchange, with old adapter resources released only after active reader count reaches `0`.

### `REQ-004`: Zero-PII Telemetry Redaction Before WAL Persistence
- **AC-4.1**: Given input buffers containing `Bearer <token>`, `ya29.<oauth>`, `sk-<key>`, or RFC-5322 email addresses (`user@domain.tld`), when telemetry events are prepared for persistence, then **100%** of matching secrets/emails shall be replaced with `[REDACTED_<TYPE>]` **before** writing to the WAL.
- **AC-4.2**: A post-write WAL scan across **100%** of persisted test records shall yield **0** raw matches for `Bearer `, `ya29.`, `sk-`, or email regex patterns.

### `REQ-005`: Offline-First WAL Delta Queue & Dirty-State Stale-Socket Recovery
- **AC-5.1**: When peer connectivity is offline (`ECONNREFUSED` / `ETIMEDOUT` / `500ms` dial timeout), telemetry and adapter delta events shall persist to the local WAL queue (`0` lost events across daemon restarts) and replay in FIFO order upon reconnect.
- **AC-5.2**: On daemon startup, if the Unix domain socket path already exists from an unclean crash (dirty state), the daemon shall probe the socket (`100ms` dial timeout); if `ECONNREFUSED`, it shall unlink the stale socket file and bind cleanly within **200ms**. If an active daemon responds, startup shall fail fast with exit code `1` rather than clobbering the live socket.

### `REQ-006`: macOS `AXUIElement` Context Capture & Non-Activating `NSWindow` Ghost-Text Overlay
- **AC-6.1**: Given macOS Accessibility permission (`AXIsProcessTrusted() == true`), the Swift agent shall extract cursor caret bounds (`AXBoundsForRangeParameterizedAttribute`) and prefix text (up to **2,048** bytes) from the focused `AXUIElement` in **< 5ms**.
- **AC-6.2**: The ghost-text overlay shall use a borderless, non-activating `NSWindow` (`canBecomeKey == false`, `ignoresMouseEvents == true`, `level == .popUpMenu`) so focus never leaves the active editor/terminal (`0` focus-steal events).
- **AC-6.3**: If `AXIsProcessTrusted() == false` or the focused element lacks `AXSelectedTextRange`, the Swift agent shall degrade gracefully to idle state without crashing (`0` unhandled exceptions).

### `REQ-007`: Tailscale Grants & `tag:autocomplete-mesh` ACL Isolation
- **AC-7.1**: Peer-to-peer sync traffic shall be restricted via Tailscale ACLs (`apps/exp-autocomplete-mesh/config/tailscale-acl.json`) to nodes tagged `tag:autocomplete-mesh` on TCP port `9098` only.
- **AC-7.2**: Tailscale `grants` shall scope capability `autocomplete.mesh/sync` exclusively to `tag:autocomplete-mesh` sources and destinations, denying all other tailnet tags (`0` unauthorized port exposures).

### `REQ-008`: Functional Core / Imperative Shell Architecture
- **AC-8.1**: In the Go daemon (`apps/exp-autocomplete-mesh/daemon/`), pure domain logic (PII redaction, chunk hashing/planning, WAL serialization, hot-swap state machine) shall reside in pure packages with **0** `net`, `os`, or `syscall` imports; imperative I/O (UDS listener, HTTP/P2P transport, file WAL) shall wrap the core.
- **AC-8.2**: In the Swift overlay (`apps/exp-autocomplete-mesh/macos/`), pure domain logic (cursor/prefix framing, debounce/state transitions, UDS JSON codec) shall be decoupled from `AppKit`/`ApplicationServices` (`AXUIElement`, `NSWindow`) so `swift test` executes **100%** of core unit tests headlessly without GUI/Accessibility permissions.

### `REQ-009`: Completion Quality & Online Learning
- **AC-9.1**: Unmatched gibberish (`"zxqjv999"`, `"qwerty12345"`) shall return `""` (`0` false positives).
- **AC-9.2**: At least **15** everyday English prose, email, chat, and code prefixes shall return non-empty completions with P95 latency **< 10ms**.
- **AC-9.3**: Online learning from `accept` + WAL replay across daemon restart shall reproduce a newly learned phrase on first `complete` in **< 10ms**.

### `REQ-010`: System-Wide GUI Capture, `CGEventTap` Consumption & Overlay Visibility
- **AC-10.1**: Per-PID `AXManualAccessibility = true` for Chromium/Electron apps plus multi-strategy extraction (`axValue` -> `axRange` -> `axMarker` -> `KeystrokeBuffer` fallback) shall execute with `0` crashes.
- **AC-10.2**: `AXSecureTextField` and default sensitive-app blocklist (`com.1password.1password`, `com.apple.keychainaccess`, `com.bitwarden.desktop`, `com.agilebits.onepassword7`) shall suppress capture pre-IPC (`0` IPC calls).
- **AC-10.3**: `CGEventTap` shall consume `Tab`/`Esc` while suggesting (`0` unintended focus jumps); `GhostTextWindow` shall render at `level == .popUpMenu`, `ignoresMouseEvents == true`, and `canBecomeKey == false`.

### `REQ-011`: macOS Onboarding & Signed `.app` Bundle (`RFC-0001` / `RFC-0002`)
- **AC-11.1**: `SovereignAutocomplete.app` shall contain `Contents/Info.plist` (`LSUIElement = true`, `com.cmp.sovereign-autocomplete`), `Contents/MacOS/AutocompleteOverlay`, `Contents/MacOS/mesh-daemon`, and pass `codesign --verify --deep --strict`.
- **AC-11.2**: Bundled `mesh-daemon` shall auto-start, bind the Unix socket, and pass live `health` + `complete` + `accept` + Zero-PII WAL scan within `3s`.
- **AC-11.3**: Cold launch shall NOT invoke `AXIsProcessTrustedWithOptions(prompt: true)` before explicit user action.

---

## 🔄 4. Explicit State Transitions & Edge Cases

| Subsystem | State / Trigger | Expected Transition & Recovery Behavior |
| :--- | :--- | :--- |
| **UDS Listener** | `STARTING` -> stale `.sock` exists | Probe `.sock` with `100ms` timeout. If `ECONNREFUSED`, `unlink` stale file and bind; if live, exit `1`. |
| **UDS Client (Swift)** | `CONNECTED` -> daemon restarts (`EPIPE` / `EOF`) | Transition to `BACKOFF_RECONNECT`; retry with exponential backoff (`50ms`, `100ms`, `200ms`, max `2000ms`), dropping stale in-flight completion UI. |
| **LoRA Hot-Swap** | `ACTIVE(v1)` -> `SWAPPING(v2)` -> `ACTIVE(v2)` | Verify SHA-256 of `v2` before swap; if verification fails, stay on `ACTIVE(v1)` and emit error metric. Active `v1` readers finish before `v1` unload. |
| **P2P Sync & WAL** | `ONLINE` -> `OFFLINE` -> `ONLINE` | On peer dial timeout (`500ms`), buffer deltas in WAL (`fsync` per batch). On reconnect, replay unacknowledged WAL sequence IDs in order; truncate only after peer `ACK`. |
| **Auth / ACL** | Peer lacks `tag:autocomplete-mesh` or `autocomplete.mesh/sync` grant | Tailscale drops packet at WireGuard/ACL layer; daemon rejects unauthenticated/non-tagged peer headers with `403 Forbidden` and logs `0` PII. |
| **macOS Overlay** | `IDLE` -> `DEBOUNCING` -> `RENDERING` -> `DISMISSED` | Keystroke cancels pending UDS request (`cancellationToken`), dismisses ghost text in `< 1ms`, and restarts `35ms` debounce timer. |

---

## 📈 5. Success Gates

### 🟢 The Green Gate (Primary Success Metric)
- **Metric:** End-to-end completion latency (UDS + inference + overlay) and P2P adapter sync speed.
- **Baseline:** Cloud autocomplete P95 latency ~200ms; manual adapter copy ~10,000ms.
- **Target:** P95 end-to-end completion latency **< 60ms**, 20MB P2P chunked adapter sync **< 500ms**, and **0** dropped requests during hot-swap.
- **Measurement Source:** Automated Go benchmark (`go test -race -bench ./...`) and Swift/daemon integration harness.

### 🔴 The Red Gate (Guardrail Metrics)
- **Zero-PII Integrity:** **0** unredacted `Bearer`, `ya29.`, `sk-*`, or email strings in WAL files across **100%** of test runs.
- **Reliability & Concurrency:** **0** data races (`go test -race ./...` exits `0`) and **0** dropped requests during hot-swap.
- **UI Non-Interference:** **0** focus-steal events from the non-activating `NSWindow` overlay.
- **Toolchain Buildability:** SwiftPM builds and passes all tests on CommandLineTools-only macOS (`SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`).

---

## 💻 6. Technical Scaffolding & Scope

### Isolated Directory Scaffolding
- **Experiment Package Name:** `@cmp/exp-autocomplete-mesh`
- **Directory Path:** `apps/exp-autocomplete-mesh/`
  - `apps/exp-autocomplete-mesh/daemon/` — Go daemon (Functional Core + UDS/P2P/WAL Imperative Shell)
  - `apps/exp-autocomplete-mesh/macos/` — SwiftPM package (`AXUIElement` capture + non-activating `NSWindow` overlay)
  - `apps/exp-autocomplete-mesh/config/tailscale-acl.json` — Tailscale ACLs (`tag:autocomplete-mesh`, port `9098`) & `autocomplete.mesh/sync` Grants
  - `apps/exp-autocomplete-mesh/scripts/` — Local run/smoke scripts
  - `apps/exp-autocomplete-mesh/AGENTS.md` & `README.md` — Toolchain, architecture, and security docs

### Verified Toolchain Constraints (from `.agents/memory/gotchas/macos-toolchain.md`)
- `MacOSX27.0.sdk` fails on SwiftUI/Observation macros on CommandLineTools-only macOS (`No Xcode.app`); verified build uses `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk swift build --build-system native` and `swift test --build-system native` with CommandLineTools `Frameworks` search paths.

---

## 🧪 7. Testing & Validation Checklist

- [ ] **Automated Acceptance Harness**: `./apps/exp-autocomplete-mesh/scripts/verify-acceptance.sh` passes `100%` of automated `AC-*` checks and exits `0`.
- [ ] **Go Unit & Race Tests**: `cd apps/exp-autocomplete-mesh/daemon && go test -race ./...` passes with `0` failures and `0` race warnings.
- [ ] **SwiftPM Build & Headless Tests**: `cd apps/exp-autocomplete-mesh/macos && SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk swift test --build-system native -Xswiftc -F -Xswiftc /Library/Developer/CommandLineTools/Library/Developer/Frameworks -Xlinker -F -Xlinker /Library/Developer/CommandLineTools/Library/Developer/Frameworks` passes `100%` of tests.
- [ ] **Latency & Hot-Swap Verification**: Benchmark verifies `< 60ms` P95 IPC+inference, `< 500ms` 20MB P2P sync, and `0` dropped requests during hot-swap.
- [ ] **Zero-PII & Stale-Socket Recovery Tests**: Automated tests verify redaction of `Bearer`, `ya29.`, `sk-*`, and email before WAL write, plus stale `.sock` unlink on `ECONNREFUSED`.
- [ ] **Tailscale ACL JSON Validation**: `apps/exp-autocomplete-mesh/config/tailscale-acl.json` validates cleanly as JSON with `tag:autocomplete-mesh`, port `9098`, and `autocomplete.mesh/sync` grant.
- [ ] **TechDocs Registration**: Registered in `docs/experiments/README.md` and `mkdocs.yml` under `Experiments -> Active Experiments`.

---

## ⚖️ 8. Post-Experiment Evaluation

*To be filled out at the end of the experiment timeline.*

### Observed Metrics
| Metric | Target | Actual | Gate Status |
| :--- | :--- | :--- | :--- |
| **Primary (Green 1): E2E Latency** | `< 60ms` P95 | *Pending* | `PENDING` |
| **Primary (Green 2): 20MB P2P Sync** | `< 500ms` | *Pending* | `PENDING` |
| **Guardrail (Red 1): Hot-Swap Drops** | `0` dropped | *Pending* | `PENDING` |
| **Guardrail (Red 2): Zero-PII WAL** | `0` leaks | *Pending* | `PENDING` |

### The Decision
- [ ] **Option A: Persevere (Integrate & Scale)**
- [ ] **Option B: Pivot (Cleanly Purge)**
- [ ] **Option C: Park (`PARKED`)**
