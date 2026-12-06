# Sovereign Autocomplete Mesh (`apps/exp-autocomplete-mesh/`)

> **Experiment:** [EXP-005](../../docs/experiments/active/exp-005-sovereign-autocomplete-mesh.md)  
> **Status:** `ACTIVE`

Local-first, peer-to-peer inline autocomplete system combining a Go inference/sync daemon with a macOS `AXUIElement` + non-activating `NSWindow` ghost-text overlay.

---

## Architecture

```text
+-----------------------------------+        Unix Domain Socket         +-----------------------------------+
| macOS Swift Overlay (macos/)      | <-------------------------------> | Go Daemon (daemon/)               |
| - AXUIElement context/caret       |     JSON frames (< 5ms RTT)       | - UDS server + stale-sock unlink  |
| - Non-activating NSWindow overlay |                                   | - Atomic LoRA hot-swap (0 drops)  |
| - Pure debounce/codec core        |                                   | - Zero-PII redaction + WAL queue  |
+-----------------------------------+                                   +-----------------+-----------------+
                                                                                          |
                                                                            Tailscale P2P :9098
                                                                         (tag:autocomplete-mesh)
                                                                                          |
                                                                                          v
                                                                        +-----------------------------------+
                                                                        | Peer Mesh Node                    |
                                                                        | - Chunked 20MB LoRA sync (<500ms) |
                                                                        | - Grant: autocomplete.mesh/sync   |
                                                                        +-----------------------------------+
```

## Latency Budget (`< 60ms` P95 End-to-End)

| Stage | Budget | Mechanism |
| :--- | :---: | :--- |
| `AXUIElement` context + caret bounds | `<= 5ms` | Bounded 2,048-byte prefix read |
| Unix Domain Socket IPC round-trip | `<= 5ms` | Local UDS stream without TCP overhead |
| Local inference + LoRA slot lookup | `<= 45ms` | Lock-free / `RWMutex` active adapter slot |
| Non-activating `NSWindow` render | `<= 5ms` | Borderless floating overlay (`canBecomeKey == false`) |
| **Total P95 Target** | **`< 60ms`** | **Hard timeout abort at `100ms`** |

## Security & Privacy Posture

1. **Zero-PII WAL Redaction**: `Bearer` tokens, `ya29.` OAuth tokens, `sk-*` API keys, and email addresses are redacted (`[REDACTED_*]`) in the pure Go core before any WAL write ([RFC-0002](../../docs/rfc/RFC-0002-local-ai-desktop-privacy-and-guardrails.md)).
2. **Pre-Capture Sensitive-App Blocklist**: Password managers and credential vaults (`com.1password.1password`, `com.apple.keychainaccess`, `com.bitwarden.desktop`, `com.agilebits.onepassword7`) are excluded *before* `AXUIElement` context capture or IPC transmission, with user toggles in onboarding.
3. **Tailscale Mesh Isolation**: [`config/tailscale-acl.json`](config/tailscale-acl.json) restricts P2P sync traffic to `tag:autocomplete-mesh` on TCP port `9098` with explicit `autocomplete.mesh/sync` Grants.
4. **Offline-First & Dirty-State Recovery**: Unreachable peers queue deltas in the local WAL; unclean daemon exits recover automatically by probing and unlinking stale `.sock` files on `ECONNREFUSED`.

## macOS `.app` Bundle & 5-Step Onboarding ([RFC-0001](../../docs/rfc/RFC-0001-macos-onboarding-and-tcc-ux.md))

`SovereignAutocomplete.app` packages both `AutocompleteOverlay` and the bundled `mesh-daemon` binary inside `Contents/MacOS/` with `LSUIElement = true` and ad-hoc code signing (`codesign --force --deep --sign -`). On launch, if `/tmp/sovereign-autocomplete.sock` is not already listening, the app auto-starts its bundled `mesh-daemon` and cleanly terminates it on exit.

### 5-Step Onboarding Flow
1. **Welcome & Privacy**: Local-first disclosures ("100% local on Apple Silicon", "Zero cloud keystrokes", "Password managers excluded by default") and live daemon readiness badge.
2. **Accessibility Permission (TCC Tollbooth)**: Deep-links to `Privacy_Accessibility`, polls `AXIsProcessTrusted()` every `0.5s` for automatic transition, provides a non-blocking **"Skip for now"** escape hatch, and surfaces TCC cache toggle-off/on guidance after rebuilds.
3. **Interactive "Aha!" Playground**: Embedded `NSTextView` wired to the live `mesh-daemon` + `GhostTextWindow` with latency badge and `Tab` (accept) / `Esc` (dismiss) practice.
4. **Privacy Guardrails & Hotkeys**: User toggles for excluded apps (1Password, Keychain Access, Bitwarden, Terminal) persisted to `UserDefaults`, plus hotkey reference.
5. **All Set (Menu Bar Graduation)**: Confirms `Mesh ●` is running quietly in the menu bar (`hasCompletedOnboarding = true`); re-accessible anytime via **"Setup & Onboarding..."** in the status bar menu.

## Quickstart

### 1. Build & Launch `.app` Bundle (Recommended)
```bash
# Build signed SovereignAutocomplete.app (debug or release)
./apps/exp-autocomplete-mesh/scripts/bundle.sh --debug

# Build and launch directly into the 5-step onboarding flow
./apps/exp-autocomplete-mesh/scripts/bundle.sh --debug --run --onboarding
```

### 2. Run Go Daemon Tests (with race detector)
```bash
cd apps/exp-autocomplete-mesh/daemon
go test -race ./...
```

### 3. Build & Test macOS Overlay
```bash
cd apps/exp-autocomplete-mesh/macos
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk swift build --build-system native
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk swift test --build-system native \
  -Xswiftc -F -Xswiftc /Library/Developer/CommandLineTools/Library/Developer/Frameworks \
  -Xlinker -F -Xlinker /Library/Developer/CommandLineTools/Library/Developer/Frameworks
```
