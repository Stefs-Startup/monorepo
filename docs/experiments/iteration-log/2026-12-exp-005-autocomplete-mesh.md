# Iteration Log: EXP-005 — Sovereign Autocomplete Mesh

> **Dates:** 2026-12-02  
> **Outcome:** `ACTIVE` / `MLP READY` (awaiting human Accessibility/UI verification; code at [`apps/exp-autocomplete-mesh/`](../../../apps/exp-autocomplete-mesh/README.md))  
> **Proposal & Spec:** [`exp-005-sovereign-autocomplete-mesh.md`](../active/exp-005-sovereign-autocomplete-mesh.md)

---

## 1. Timeline (Observed Facts)

| Time (EST) | Event | Source |
| :--- | :--- | :--- |
| **18:42** | Swarm dispatched across `spec-docs`, `mesh-daemon`, `macos-overlay`, and `verifier`. | Board #1–#5 |
| **18:42** | `macos-overlay` and `mesh-daemon` locked the NDJSON Unix domain socket contract on `/tmp/sovereign-autocomplete.sock` (`complete`, `accept`, `health`, `status`, `swap_adapter`). | Board #6–#8 |
| **18:43** | `spec-docs` authored EXP-005 proposal (`REQ-001`–`REQ-008`), `tailscale-acl.json`, `AGENTS.md`, `README.md`, and registered EXP-005 in `docs/experiments/README.md` and `mkdocs.yml`; `plan:critic` scored `100` (`AUTO_PROCEED`). | Board #9 |
| **~18:46** | `macos-overlay` and `mesh-daemon` completed SwiftPM and Go daemon implementations with Functional Core / Imperative Shell separation. | Board #10–#12 |
| **18:49** | `verifier` ran independent Go `-race` tests, SwiftPM build/tests (`MacOSX26.5.sdk`), `plan:critic`, and live E2E daemon checks against `/tmp/mesh-daemon-verify`. All automated gates passed; 3 human-only checks remain. | Board #13 |

---

## 2. Verified Metrics (Independent Verification — Board #13)

| Check / Metric | Target | Measured | Status |
| :--- | :--- | :--- | :--- |
| `plan:critic` (`exp-005-sovereign-autocomplete-mesh.md`) | `AUTO_PROCEED` (`>= 80`) | `score=100`, `passed=true`, `AUTO_PROCEED` | `PASS` |
| Go `go test -race -v ./...` | All packages pass | 5/5 packages PASS (`internal/core` 1.477s, `internal/inference` 1.678s, `internal/ipc` 1.646s, `internal/store` 1.446s, `internal/sync` 2.260s) | `PASS` |
| Go binary build (`./cmd/mesh-daemon`) | Exit `0` | Exit `0` | `PASS` |
| SwiftPM build (`MacOSX26.5.sdk`, `--build-system native`) | Exit `0` | `Build complete! (1.05s)` | `PASS` |
| SwiftPM headless tests (`swift test`) | All tests pass | 13/13 tests in 3 suites (`0.001s`) | `PASS` |
| Live UDS `health` | Responds `ok=true` | `1.83ms` (`status=ok, adapter=v1.0.0-base`) | `PASS` |
| Live UDS `complete` RTT | `< 60ms` | `0.48ms` IPC RTT (`0.005ms` engine) | `PASS` |
| 20MB P2P adapter sync + SHA-256 + hot-swap | `< 500ms` | `221.55ms` (unit sync test: `258.702ms`) | `PASS` |
| Concurrent hot-swap request drops | `0` drops | `0` drops across `1,778` completions | `PASS` |
| Zero-PII WAL redaction (`Bearer`, email) | `0` raw PII | `3.99ms` `accept`; `deltas.wal.jsonl` recorded `[REDACTED]` | `PASS` |
| Stale socket dirty-state recovery (`ECONNREFUSED`) | Unlink + rebind | PASS | `PASS` |

### Human-Only Checks Required (Before `PERSEVERE` Promotion)
1. **macOS Accessibility Permission**: Grant `System Settings -> Privacy & Security -> Accessibility` to `AutocompleteOverlay` (or Terminal) for live `AXUIElement` context capture and `CGEvent` Tab-accept insertion in external apps (Notes, Xcode, VS Code, Terminal).
2. **Visual Overlay & Scratchpad Demo Inspection**: Visually inspect the non-activating `GhostTextWindow` overlay alignment and Interactive Scratchpad Demo Mode via `./scripts/run-mlp.sh`.
3. **Multi-Node Tailscale Mesh Verification**: Verify P2P sync across two physical tailnet devices with `apps/exp-autocomplete-mesh/config/tailscale-acl.json` applied on TCP port `9098`.

---

## 3. Two-Way Judgment

### A. Thesis & Outcome Lens
- **Did it get us what we wanted?** Yes for the software MLP and automated gates (`< 60ms` completion budget, `< 500ms` 20MB P2P sync, `0` hot-swap drops, `0` raw PII in WAL, `100%` headless Swift + Go `-race` pass). Live macOS Accessibility UI and multi-node Tailscale remain unverified until human testing.
- **What we learned (facts):**
  - Locking the NDJSON UDS schema early on `/tmp/sovereign-autocomplete.sock` (#6–#8) prevented integration drift between Go and Swift workers.
  - Separating pure Functional Core packages (`internal/core`, `AutocompleteCore`) enabled `13/13` Swift tests and `5/5` Go `-race` test suites to run headlessly without GUI entitlements.
  - Reusing the verified `MacOSX26.5.sdk` + `--build-system native` + CommandLineTools `Frameworks` flags avoided the `MacOSX27.0.sdk` SwiftUI/Observation macro failure on first build.
- **Open questions (unknown, not causes):**
  - How `AXUIElement` caret bounds (`AXBoundsForRangeParameterizedAttribute`) behave across Electron/Chromium apps (VS Code) vs. native AppKit apps (Notes, Xcode, Terminal) under live Accessibility permissions.
  - Real-world Tailscale DERP vs. direct WireGuard P2P throughput for 20MB adapter sync across two separate hosts.

### B. Builder & Process Lens
- **Velocity:**
  - **Wall-clock:** ~7 minutes (`18:42` → `18:49`) from swarm launch to independent verification of all automated gates.
  - **Build → user-test cycles:** `0` user-test cycles completed yet (ready for first human Accessibility/UI test).
- **Verification quality:**
  - `verifier` ran independent checks against the real compiled `/tmp/mesh-daemon-verify` binary, real UDS socket, real 20MB `--role=hub` P2P sync, and real `deltas.wal.jsonl` output rather than relying on author self-reports.
  - `plan:critic` (`score=100`, `AUTO_PROCEED`) ran before implementation sign-off.

---

## 4. Investor-Style Memo

- **Would we back the next cycle?** **Yes.**
- **On what terms?** Complete the 3 human-only checks (`AXUIElement` live app testing, `./scripts/run-mlp.sh` visual overlay check, and two-node Tailscale `:9098` sync) before promoting EXP-005 from `ACTIVE` to `PERSEVERE`.
- **What is the cheapest next proof?** Run `apps/exp-autocomplete-mesh/scripts/run-mlp.sh` with Accessibility enabled and verify ghost-text positioning and Tab-accept in Terminal and VS Code.
