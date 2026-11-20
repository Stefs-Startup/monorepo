# Implementation Plan — Agent-Native Delivery Guardrails & Agent-Ready Issue Spec (`STE-52` + `STE-51`)

> Follows [`conductor/workflow.md`](../../workflow.md): strict TDD (Red → Green → Refactor), >80% coverage on new modules, atomic commits with `git notes`, and Phase Verification Checkpoints. Built directly on `@cmp/factory` (`packages/factory`), existing `blast-radius.yml` `actions/github-script` patterns, and `docs/guides/03-*` conventions.

## Phase 1: Pure Functional PR Guard Policy Engine in `@cmp/factory` (`STE-52`) [checkpoint: 576a289]

- [x] Task: Write failing unit tests for PR classification, Linear issue dedupe, branch check, cap, and stale policy 576a289
    - [x] Add `packages/factory/src/pr-guard-policy.test.ts` (wired into `packages/factory/package.json` `test` script alongside `factory.test.js`) using `node:test` and `node:assert/strict`
    - [x] Cover PR classification (`dependency-bot` for Dependabot/Renovate matching `.github/dependabot.yml`, `coding-agent` for `[bot]` accounts, Jules numeric branch suffix `-\d{15,20}$`, agent labels, and `Co-authored-by` trailers, plus `human`)
    - [x] Cover Linear issue key extraction (`STE-\d+`, `CMP-\d+`) across branch name, title, and body, and 1-PR-per-issue deduplication (canonical = lowest open PR number)
    - [x] Cover coding-agent Linear branch-naming validation, concurrent cap boundary (`5` allowed vs `6` rejected), stale boundary (`6.9` days kept vs `>= 7.0` days closed), `guard-exempt` bypass, and sticky comment formatting (`<!-- cmp-agent-pr-guard -->`)
    - [x] Run `CI=true pnpm --filter @cmp/factory test` and confirm expected Red-phase failure
- [x] Task: Implement pure PR guard policy module in `@cmp/factory` 576a289
    - [x] Create `packages/factory/src/pr-guard-policy.ts` (`classifyPullRequest`, `extractLinearIssueKeys`, `evaluatePullRequestGuard`, `evaluateStaleAgentPrs`, `formatGuardComment`) with strict TypeScript and zero external runtime dependencies
    - [x] Export public API from `packages/factory/src/index.ts` and expose `pr:guard` CLI entry (`packages/factory/src/pr-guard-cli.ts`, leaving dirty `cli.ts` untouched) evaluating JSON PR snapshots for local & CI parity
    - [x] Run build, typecheck, lint, test, and `--experimental-test-coverage` (`98.94%` line / `89.41%` branch on `pr-guard-policy.js`, `94.16%` line / `87.04%` branch on `pr-guard-cli.js`)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) 576a289

## Phase 2: GitHub Actions Enforcement Workflow & Scheduled-Agent Audit (`STE-52`) [checkpoint: 02fee6f]

- [x] Task: Write failing integration/adapter tests for `pr:guard` CLI & workflow evaluation modes 02fee6f
    - [x] Add tests in `packages/factory/src/pr-guard-policy.test.ts` covering `toPullRequestSnapshot` and `runGitHubPrGuard` (`mode: "pr"` and `mode: "stale"`, live + dry-run) returning deterministic decisions
    - [x] Verify human duplicate PRs fail/comment without closing, while `coding-agent` duplicates/over-cap fail/comment/close, and `guard-exempt` bypasses close
    - [x] Run tests and confirm expected Red-phase failure before adapter implementation
- [x] Task: Implement `.github/workflows/agent-pr-guard.yml` reusing repo's `blast-radius.yml` patterns 02fee6f
    - [x] Implement GitHub REST adapter (`packages/factory/src/pr-guard-github.ts`, leaving dirty `cli.ts` untouched) and export from `packages/factory/src/index.ts`
    - [x] Create `.github/workflows/agent-pr-guard.yml` reusing the repo's exact pinned SHAs (`actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1`, `pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115`, `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1`, `actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3`)
    - [x] Configure least-privilege permissions (`contents: read`, `pull-requests: write`), triggers for `pull_request` (`opened`, `reopened`, `synchronize`, `edited`, `labeled`, `unlabeled`), daily `schedule` (`0 9 * * *`), and `workflow_dispatch` (`dry_run` boolean defaulting to `true`)
    - [x] Use `actions/github-script` (matching `blast-radius.yml`'s sticky marker comment + fork `403` guard pattern) to fetch open PRs, run `pr-guard-github.js`, post/update sticky `<!-- cmp-agent-pr-guard -->` comments, close violating/stale `coding-agent` PRs (unless `dry_run=true`), and fail the check when `shouldFail` is true
    - [x] Validate workflow YAML + embedded JS syntax (`YAML OK`, `SCRIPT JS SYNTAX OK`), typecheck, lint, and unit/adapter tests (`100.00%` line / `86.67%` branch on `pr-guard-github.js`)
- [x] Task: Document scheduled-agent audit & operator playbook 02fee6f
    - [x] Create `docs/guides/03-agent-delivery-guardrails-playbook.md` (following `01-*` and `02-*` guide style) documenting the `.github/workflows/` schedule audit (`security.yml`, `mutation.yml`, `renovate-self-hosted.yml`), PR #37–#49 external Jules evidence, `.github/dependabot.yml` exclusion, `guard-exempt` escape hatch, and explicit human-handoff checklist (disable external Jules schedules + paste Linear UI template)
    - [x] Document `docs/README.md` link step in playbook handoff (left `docs/README.md` untouched due to pre-existing WIP)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) 02fee6f

## Phase 3: Agent-Ready Issue Spec Validator (Extending `plan-critic.ts`) & Linear Setup (`STE-51`) [checkpoint: 12ac9da]

- [x] Task: Write failing unit tests for the 4-section Agent-Ready Issue Spec validator 12ac9da
    - [x] Add `packages/factory/src/agent-ready-spec.test.ts` using `node:test`
    - [x] Cover valid 4-section Linear specs (`## Context`, `## Constraints`, `## Acceptance criteria`, `## Out of scope`), missing/empty sections, placeholder-only sections (`TBD`/`TODO`), acceptance criteria lacking concrete test/command verification, and integration with existing `auditPlan` diagnostics from `plan-critic.ts`
    - [x] Run `CI=true npm run test` and confirm expected Red-phase failure
- [x] Task: Implement `agent-ready-spec.ts`, CLI subcommand, canonical template, and root scripts 12ac9da
    - [x] Create `packages/factory/src/agent-ready-spec.ts` building on `packages/factory/src/plan-critic.ts`
    - [x] Expose `spec:validate` CLI (`packages/factory/src/agent-ready-spec-cli.ts`, leaving dirty `cli.ts` untouched) and export from `packages/factory/src/index.ts`
    - [x] Create `docs/templates/linear-agent-ready-issue.md` (copy-pasteable template for Linear UI settings)
    - [x] Leave pre-existing dirty root `package.json` untouched (run via `node packages/factory/dist/src/agent-ready-spec-cli.js`)
    - [x] Run build, typecheck, lint, test, and coverage (`98.75%` line / `91.49%` branch on `agent-ready-spec.js`, `87.50%` line / `85.71%` branch on `agent-ready-spec-cli.js`)
- [x] Task: Create Linear `agent-ready` label and rewrite 3 real `STE-*` issues 12ac9da
    - [x] Create the `agent-ready` label in Linear team `StefsWork` (`STE`) via Linear MCP (`save_issue_label`)
    - [x] Draft agent-ready descriptions for `STE-40` (Affected-only CI), `STE-34` (Shared TS config packages), and `STE-53` (Reproducible sandbox per task) and verify all 3 pass `agent-ready-spec-cli.js`
    - [x] Update `STE-40`, `STE-34`, and `STE-53` in Linear with the validated descriptions and apply the `agent-ready` label
    - [x] Post progress/handoff comments on `STE-51` and `STE-52` in Linear noting the PR guard rollout and external UI handoff steps
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) 12ac9da
