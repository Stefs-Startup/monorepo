# Experiment Proposal & Log: EXP-006 — In-App Beta Refinement & Runtime-Artifact Review

> **Status:** `ACTIVE`
> **Owner:** @sheldoncrosss
> **Start Date:** 2026-12-06
> **Target End Date:** 2026-12-20
> **Linear Project:** `P-STE-6` (`STE-69`, `STE-70`, `STE-71`, `STE-72`, `STE-73`)
> **Architecture Record:** [ADR-0004: Out-of-SCM Runtime Artifact Strategy](../../adr/0004-exp-006-runtime-artifact-strategy.md)

---

## 1. Executive Summary & Problem Statement

### The Problem
Solo builders and small teams shipping beta web features lose 30 minutes to 4 hours per feedback item translating vague user bug reports into reproducible DOM context, scoped code edits, and verifiable UI previews. Opening Git branches or pull requests for every speculative beta refinement pollutes SCM history and risks mutating the active working tree.

### The Proposed Solution
Build an isolated three-package Stage 1 runtime loop (`@cmp/exp-feedback-core`, `@cmp/exp-feedback-widget`, `@cmp/exp-feedback-runtime`) that:
1. Captures scrubbed DOM, route, selector, `data-feature-id`, and bounded console error context (max 20 items) via a zero-framework Custom Element (`dist/widget.js` <= 25 KB gzipped).
2. Routes refinement prompts through a raw `fetch()` adapter (Ollama, OpenAI, Anthropic, Gemini) using either server-pooled credentials or ephemeral in-memory BYOK keys that expire immediately after the request and are never persisted.
3. Applies candidate patches inside an ephemeral detached `git worktree` guarded by `FeatureManifest.allowedGlobs`, persists out-of-SCM artifacts under `.feedback-artifacts/<id>/` (JSON/JSONL, zero `node:sqlite`), and serves a sandboxed triage UI at `GET /__feedback/review` with zero-git-op Reject and fail-closed local-branch Promote (`refine/<featureId>/<id>`).

---

## 2. Requirements & Acceptance Criteria

### Requirement IDs
- **REQ-EXP006-01 (Worktree & CI Routing — `STE-69`)**: Stage 1 lives on branch `sheldoncrosss/exp-006-in-app-feedback-runtime` off `main`, documents ADR-0004, scores >= 95 on `plan:critic`, and routes `apps/exp-*/*` to `pnpm-turborepo` in `scripts/check.sh`.
- **REQ-EXP006-02 (Core Contracts, Fence & Scrubber — `STE-70`)**: `@cmp/exp-feedback-core` contains 0 `node:*` imports (Node 20 and browser-safe), rejects 100% of >= 10 adversarial path-traversal and out-of-glob test cases against `FeatureManifest.allowedGlobs`, exports `ModelConfig` and `RuntimeArtifact` contracts, and redacts `Bearer`, `ya29.`, `sk-`, `sk-ant-`, `AIza`, `ghp_`, `github_pat_`, `api_key=`, and email addresses.
- **REQ-EXP006-03 (Framework-Free Widget — `STE-71`)**: `@cmp/exp-feedback-widget` builds to `dist/widget.js` <= 25 KB gzipped with 0 framework imports, uses Shadow DOM, supports default floating pill, `<slot name="trigger">`, and `attachFeedbackTrigger(el)` / `trigger="#selector"`, captures `data-feature-id`, route, CSS selector, scrubbed DOM snippet, bounded console error ring (<= 20 items), and BYOK/pool mode, and satisfies WCAG 2.2 AA focus, ARIA, keyboard, and contrast (>= 4.5:1) rules.
- **REQ-EXP006-04 (Out-of-SCM Runtime Engine — `STE-72`)**: `@cmp/exp-feedback-runtime` persists artifacts under `.feedback-artifacts/<id>/` using Node 20 JSON/JSONL + filesystem storage (0 `node:sqlite`, 0 main-worktree or GitHub mutations), routes LLM calls via raw OpenAI-compatible `fetch()` (Ollama/OpenAI/Anthropic/Gemini) with 0 BYOK secret leaks, and runs patch application inside a detached temporary `git worktree` that returns HTTP `422` and removes the temp worktree on any fence violation.
- **REQ-EXP006-05 (Sandboxed Triage UI & Atomic Promote — `STE-73`)**: `GET /__feedback/review` renders `<iframe sandbox="allow-scripts">` live preview, scrubbed prompt, and bounded `patch.diff`; Reject executes 0 git operations; Accept/Promote runs `git apply --check` atomically, creates local branch `refine/<featureId>/<id>` with 0 automatic `git push`, and returns HTTP `409` on patch conflict without mutating the main worktree.

### Acceptance Criteria
- **AC-01**: Given an adversarial file path (`../`, `..\\`, `/etc/passwd`, `%2e%2e`, null byte, prefix collision, or out-of-glob path), when validated by `@cmp/exp-feedback-core`, then 100% of >= 10 cases are rejected with a structured violation reason.
- **AC-02**: Given a DOM snippet or console log containing `Bearer`, `ya29.`, `sk-`, `sk-ant-`, `AIza`, `ghp_`, `github_pat_`, `api_key=`, or an email address, when scrubbed by `@cmp/exp-feedback-core`, then 100% of sensitive tokens are replaced with `[REDACTED]`.
- **AC-03**: Given the compiled `@cmp/exp-feedback-widget` bundle `dist/widget.js`, when measured with gzip level 9, then its size is <= 25 KB and it renders inside Shadow DOM with keyboard Escape dismissal, focus trap, and ARIA dialog semantics.
- **AC-04**: Given a refinement submission whose generated patch violates `FeatureManifest.allowedGlobs`, when processed by `@cmp/exp-feedback-runtime`, then the API returns HTTP `422`, writes 0 mutations to the main worktree, and removes the temporary detached worktree.
- **AC-05**: Given a stored runtime artifact on `GET /__feedback/review`, when rejected, then 0 git commands run and status becomes `rejected`; when accepted without conflicts, then branch `refine/<featureId>/<id>` is created locally with 0 pushes; when accepted against a conflicting base, then HTTP `409` is returned and the main worktree remains unchanged.

---

## 3. Hypothesis & Scoring

### Hypothesis Statement
> **We believe that** providing an in-app Shadow DOM feedback widget coupled to an out-of-SCM detached-worktree runtime artifact engine
> **for** beta testers and solo builders iterating on web features
> **will result in** verified UI patch candidates with sandboxed live previews generated in under 30 seconds without polluting Git history,
> **and we will know this is successful when we observe** 100% pass rate on Stage 1 automated security, path-fence, bundle-size (<= 25 KB), and atomic-promotion tests.

### Value vs. Effort Scoring (RICE)

| Metric | Score | Rationale & Definition |
| :--- | :--- | :--- |
| **Reach** | `80%` | Applies to every web app in the monorepo that opts in via `<exp-feedback-widget>`. |
| **Impact** | `2.5` | Eliminates manual reproduction and branch churn during beta refinement cycles. |
| **Confidence** | `85%` | Architecture verified via ADR-0004 and offline deterministic test harnesses. |
| **Effort** | `3` | 3 dev-days for Stage 1 core, widget, runtime, and triage UI packages. |

> **Calculated RICE Score:** `56.7`

---

## 4. External API Verification & Edge-Case Matrix

### External Provider Verification Note
External LLM APIs (Ollama, OpenAI, Anthropic, Gemini) are verified via ADR-0004 using standard HTTP `fetch()` JSON contracts and deterministic mock `fetch` transports in automated tests. Live network calls are not required in CI; every provider adapter is exercised against contract fixtures covering 200 success, 401 unauthorized, 429 rate-limit, 5xx upstream failure, malformed JSON, and request timeout (`AbortController`, default 30 s).

### Edge Cases, Error Paths & Session/BYOK Persistence Rules
- **Network & LLM Failures**: Upstream timeouts (> 30 s), 4xx/5xx responses, or non-JSON payloads return structured HTTP `502`/`504` errors, write 0 partial artifacts, and remove any temporary detached worktree.
- **BYOK Key Lifecycle & Non-Persistence**: BYOK tokens are held strictly in memory for the single request, never persisted to disk, `localStorage`, `meta.json`, `index.jsonl`, or server logs, and expire immediately upon request completion or page reload.
- **Dirty Main Worktree**: Uncommitted developer edits in the main worktree are never read or overwritten; detached worktrees check out the configured base ref (`HEAD` by default) and `Accept` operates in a separate temporary worktree before updating `refs/heads/refine/<featureId>/<id>`.
- **Conflict & Rollback**: If `git apply --check` fails during promotion, the runtime rolls back the temporary worktree, creates 0 branches, and responds with HTTP `409 Conflict`.
- **Console Ring Overflow**: Console error capture is bounded to 20 items (FIFO eviction) so runaway error loops cannot exhaust browser memory.
- **Large Diffs**: Triage UI bounds inline `patch.diff` rendering to 64 KB (with truncation notice) to keep browser render latency < 100 ms.

---

## 5. Success Gates

### Green Gate (Primary Success Metric)
- **Metric**: Stage 1 automated verification suite (`lint`, `typecheck`, `build`, `test`, bundle-size check <= 25 KB gzipped, >= 10 adversarial path-fence tests, atomic promote/conflict tests).
- **Baseline**: 0 packages implemented.
- **Target**: 100% pass rate across all 3 packages (`@cmp/exp-feedback-core`, `@cmp/exp-feedback-widget`, `@cmp/exp-feedback-runtime`).

### Red Gate (Guardrail Metrics)
- **Bundle Size**: `packages/exp-feedback-widget/dist/widget.js` must remain <= 25 KB gzipped.
- **Runtime Isolation**: 0 `node:*` imports in `@cmp/exp-feedback-core`; 0 `node:sqlite` imports in `@cmp/exp-feedback-runtime`; 0 framework imports in `@cmp/exp-feedback-widget`.
- **Security & Secret Hygiene**: 0 BYOK keys written to `.feedback-artifacts/`; 100% rejection of traversal/out-of-glob paths (`422`).
- **Accessibility**: WCAG 2.2 AA compliance (ARIA roles, keyboard Escape/Tab focus trap, contrast ratio >= 4.5:1).

---

## 6. Technical Scaffolding & Scope

- `packages/exp-feedback-core` (`@cmp/exp-feedback-core`)
- `packages/exp-feedback-widget` (`@cmp/exp-feedback-widget`)
- `packages/exp-feedback-runtime` (`@cmp/exp-feedback-runtime`)
- `docs/adr/0004-exp-006-runtime-artifact-strategy.md`
- `scripts/check.sh` (`apps/exp-*/*` routed to `pnpm-turborepo`)
