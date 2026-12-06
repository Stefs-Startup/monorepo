# RFC-0001: macOS Onboarding & TCC UX Standard

**Status:** Proposed  
**Date:** 2026-12-04  
**Deciders:** Company of One  
**Reference Implementation:** [`apps/exp-autocomplete-mesh/`](../../apps/exp-autocomplete-mesh/README.md) (EXP-005)

---

## Context

macOS desktop utilities that rely on Transparency, Consent, and Control (TCC) entitlements—specifically Accessibility (`AXUIElement` / `CGEvent`)—suffer severe first-run drop-off when they behave like raw developer CLI tools:
1. **Cold System Prompts**: Calling `AXIsProcessTrustedWithOptions(prompt: true)` immediately on launch triggers an uncontextualized macOS modal before the user understands the app's value or privacy guarantees.
2. **Stale TCC Cache on Rebuilds**: Running unsigned or ad-hoc-signed raw binaries from `.build/` causes macOS TCC to bind permissions to an unstable executable path or invalidate grants across rebuilds without notifying the user.
3. **Dead-End Permission Gates**: Blocking the entire app behind an unclosable permission modal prevents users from evaluating the product or understanding how ghost-text/hotkey interactions work.

This RFC codifies 2025–2026 macOS TCC and AI desktop UX standards for all macOS utilities in this monorepo.

---

## Decision

All macOS menu-bar and Accessibility-powered apps MUST implement the following five onboarding and packaging patterns:

### 1. Value-First Pre-Prompting
- **Never** call `AXIsProcessTrustedWithOptions(prompt: true)` cold on application launch.
- Lead with a **Trust-First Welcome** step that states the app's core value proposition, local-first execution guarantees, and live helper/daemon readiness before requesting elevated OS permissions.

### 2. Guided TCC Tollbooth
- Present a dedicated, custom explanation card describing *why* Accessibility access is required (e.g., reading focused caret bounds and inserting accepted completions—never keylogging).
- Provide a primary action button that deep-links directly to System Settings:
  `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility`
- Poll `AXIsProcessTrusted()` every **0.5 seconds** while the step is active; display an instant green checkmark and automatically advance (or enable primary continuation) the moment permission is granted.
- Always provide a non-blocking **"Skip for now"** escape hatch so users can proceed to the sandboxed playground without granting Accessibility upfront.
- Include concise **TCC code-signature cache troubleshooting guidance**: *"If already toggled On after a rebuild, toggle it Off and back On."*

### 3. Interactive "Aha!" Playground (`< 90s` Time-to-Value)
- Embed a sandboxed, in-window text editor (`NSTextView`) pre-populated with a realistic prompt (e.g., `"func handleRequest"` or selectable Code/Email prompts) wired directly to the live inference engine and overlay.
- Teach core muscle memory (`Tab` to accept, `Esc` to dismiss) in **< 90 seconds** without requiring external-app Accessibility permissions.
- Display a live latency badge (e.g., `0.5 ms • <60ms budget`) and a visual completion confirmation once the user accepts at least one suggestion.

### 4. Stable `.app` Bundle Packaging
- Always package macOS menu-bar and Accessibility utilities as a signed `.app` bundle rather than shipping raw SwiftPM CLI binaries:
  - `Contents/Info.plist` with stable `CFBundleIdentifier`, `LSUIElement = true` (menu-bar agent without Dock icon), `LSMinimumSystemVersion`, and `NSAccessibilityUsageDescription`.
  - Bundled helper binaries (e.g., `Contents/MacOS/mesh-daemon`) co-located inside the `.app` bundle and managed cleanly by the app lifecycle.
  - Signed via `codesign --force --deep --sign -` so TCC tracks a consistent bundle identity.

### 5. Non-Blocking Menu Bar Graduation
- Once onboarding finishes (or is skipped), the app graduates to a quiet menu bar status item (`LSUIElement = true`).
- If Accessibility permission was skipped or later revoked, surface the degraded permission state inside the menu bar dropdown with a one-click **"Setup & Onboarding..."** item to re-open onboarding—never an unclosable modal dialog.

---

## Rationale

| Alternative | Why Rejected |
| :--- | :--- |
| Cold `AXIsProcessTrustedWithOptions` on launch | High user rejection rate; no privacy context before OS modal. |
| Raw SwiftPM executable without `.app` bundle | Unstable TCC identity; lacks `LSUIElement` and `NSAccessibilityUsageDescription`. |
| Hard-blocking modal until AX granted | Prevents users from trying the in-app playground and learning keybindings. |

---

## Consequences

- Every macOS Accessibility app must maintain a pure state machine (e.g., `OnboardingState`) decoupled from `AppKit` so onboarding transitions and permission-skip paths are unit-tested headlessly.
- Build scripts (e.g., `apps/exp-autocomplete-mesh/scripts/bundle.sh`) must produce a signed `.app` bundle as the primary developer and user entrypoint.
