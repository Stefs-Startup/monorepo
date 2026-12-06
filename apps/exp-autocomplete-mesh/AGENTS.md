# Agent Guidelines — `apps/exp-autocomplete-mesh/` (EXP-005)

## Scope & Architecture
This experiment implements **Sovereign Autocomplete Mesh** ([EXP-005 Spec](../../docs/experiments/active/exp-005-sovereign-autocomplete-mesh.md)) using strict **Functional Core / Imperative Shell** separation:

- `daemon/` (Go):
  - **Functional Core**: Pure domain logic (Zero-PII redaction, SHA-256 chunk planning, WAL record framing, atomic LoRA hot-swap state transitions) with zero `net`/`os`/`syscall` I/O.
  - **Imperative Shell**: Unix domain socket listener (with stale-socket `ECONNREFUSED` recovery), Tailscale P2P HTTP/chunk sync on port `9098`, and file-backed WAL persistence.
- `macos/` (SwiftPM):
  - **Functional Core**: Pure context framing, debounce state machine, and UDS JSON protocol types (tested headlessly without GUI permissions).
  - **Imperative Shell**: `AXUIElement` caret/context capture and non-activating `NSWindow` ghost-text overlay.
- `config/tailscale-acl.json`: Tailscale `tag:autocomplete-mesh` ACL (port `9098`) and `autocomplete.mesh/sync` Grants.

## Verified Local Build & Test Commands

### Full Automated Acceptance Harness
```bash
./apps/exp-autocomplete-mesh/scripts/verify-acceptance.sh
```

### Go Daemon
```bash
cd apps/exp-autocomplete-mesh/daemon
go test -race ./...
```

### macOS Swift Overlay (CommandLineTools-only macOS)
Per [`.agents/memory/gotchas/macos-toolchain.md`](../../.agents/memory/gotchas/macos-toolchain.md), `Xcode.app` is not installed and `MacOSX27.0.sdk` fails on SwiftUI/Observation macros. Always use `MacOSX26.5.sdk` with `--build-system native`:

```bash
cd apps/exp-autocomplete-mesh/macos
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk swift build --build-system native
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk swift test --build-system native \
  -Xswiftc -F -Xswiftc /Library/Developer/CommandLineTools/Library/Developer/Frameworks \
  -Xlinker -F -Xlinker /Library/Developer/CommandLineTools/Library/Developer/Frameworks
```

## Guardrails
- Never persist raw `Bearer`, `ya29.`, `sk-*`, or email strings to the telemetry WAL.
- Never drop in-flight completion requests during LoRA hot-swap.
- Keep `apps/exp-autocomplete-mesh/` isolated per `docs/experiments/protocol.md` until EXP-005 passes its Green/Red gates.
