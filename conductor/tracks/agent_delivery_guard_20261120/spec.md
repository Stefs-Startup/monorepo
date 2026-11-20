# Specification — Agent-Native Delivery Guardrails & Agent-Ready Issue Spec (`STE-52` + `STE-51`)

## 1. Overview

Uncontrolled coding-agent runs previously generated 37 duplicate pull requests (daily `"⚡ Bolt"`, `"scaffold"`, and `"roadmap"` duplicates opened under the maintainer's own GitHub account with numeric branch suffixes) that had to be closed by hand. At the same time, Linear issues lacked a standardized machine-checkable specification template and `agent-ready` gate.

This track delivers the foundational control plane for **Linear Epic 1 (`STE-31`)** by building directly on existing `@cmp/factory` (`packages/factory`), `blast-radius.yml` `actions/github-script` sticky-comment patterns, and `docs/guides/` playbook conventions:
1. **`STE-52` — PR Dispatch & Dedupe Guardrails:** A pure, unit-tested TypeScript policy engine in `@cmp/factory` (`packages/factory/src/pr-guard-policy.ts`) and GitHub Actions workflow (`.github/workflows/agent-pr-guard.yml`) that enforces **one Linear issue → one open PR**, caps concurrent open coding-agent PRs at **5**, auto-closes duplicate/over-cap and stale (**>= 7 days** inactive) coding-agent PRs with clear sticky explanatory comments (`<!-- cmp-agent-pr-guard -->`), and documents the scheduled-agent audit (`docs/guides/03-agent-delivery-guardrails-playbook.md`).
2. **`STE-51` — Agent-Ready Issue Spec & Label:** Creates the `agent-ready` label in Linear (`StefsWork` / `STE`), commits the canonical Agent-Ready Issue Spec template (`docs/templates/linear-agent-ready-issue.md`) and pure TypeScript validator extending `packages/factory/src/plan-critic.ts` (`packages/factory/src/agent-ready-spec.ts`, CLI `pnpm spec:validate`), rewrites 3 real open `STE-*` issues (`STE-40`, `STE-34`, `STE-53`) into the verified format, and documents the manual Linear UI template paste.

## 2. Functional Requirements

### FR-1: Automated / Coding-Agent PR Classification (`STE-52`)
- Provide a pure functional TypeScript policy module (`packages/factory/src/pr-guard-policy.ts`, zero external runtime dependencies, Functional Core per `ADR-007`) that classifies any PR into one of three categories:
  - **`dependency-bot`**: Known dependency update bots (`dependabot[bot]`, `app/dependabot`, `renovate[bot]`, `app/renovate`) — excluded from the coding-agent open-PR cap and stale sweeper (already governed by `.github/dependabot.yml`'s `open-pull-requests-limit` and `renovate/config.js`).
  - **`coding-agent`**: Matches ANY of:
    - Non-dependency GitHub bot accounts (`*[bot]` other than Dependabot/Renovate, e.g., `copilot`, `claude`, `google-labs-jules[bot]`)
    - User-authored agent PRs whose branch matches the observed Jules/agent numeric suffix pattern (`-\d{15,20}$`)
    - PRs carrying explicit coding-agent labels (`agent`, `agent-pr`, `jules`, `automated-agent`) or agent `Co-authored-by` / body attribution markers (e.g., `google-labs-jules[bot]`, `noreply@anthropic.com`, `Generated with Claude Code`)
  - **`human`**: Standard human-authored PRs (including manual feature branches and Linear-linked human PRs).

### FR-2: One Linear Issue → One Open PR Deduplication (`STE-52`)
- Extract normalized Linear issue keys (`STE-\d+`, `CMP-\d+`, case-insensitive normalized to uppercase) from PR branch name (`head.ref`), PR title, and PR body.
- Across **all open PRs** (human and coding-agent alike, excluding `dependency-bot` PRs), if an incoming PR references a Linear issue key already claimed by an earlier open PR (lowest PR number is canonical):
  - Fail the `agent-pr-guard` status check on the duplicate PR.
  - Post or update an idempotent sticky explanatory comment (`<!-- cmp-agent-pr-guard -->`) naming the canonical open PR (`#<number>`).
  - If the duplicate PR is classified as `coding-agent`, **auto-close** the duplicate PR automatically (human duplicate PRs fail the check + comment without auto-closing).

### FR-3: Coding-Agent Branch Naming & Open-PR Cap (`STE-52`)
- **Linear Issue & Branch Naming (coding-agent PRs):** Coding-agent PRs must reference a valid Linear issue key (`STE-\d+`) and follow Linear's branch naming convention (e.g., `<user>/ste-<num>-<slug>` or `ste-<num>-<slug>`). Non-conforming coding-agent PRs fail the check and are commented on + auto-closed.
- **Concurrent Coding-Agent PR Cap (`max = 5`):** Count all currently open `coding-agent` PRs (ordered oldest-first). If a newly opened/reopened `coding-agent` PR pushes the count above **5**:
  - Fail the `agent-pr-guard` status check.
  - Post/update the sticky explanatory comment listing the 5 active coding-agent PRs.
  - Auto-close the excess coding-agent PR.
- **Manual Escape Hatch:** Any PR carrying an explicit `guard-exempt` label (applied by the maintainer) bypasses auto-close while still logging its classification in the workflow summary.

### FR-4: Daily Stale Coding-Agent PR Auto-Close (`STE-52`)
- Run a daily scheduled job (`schedule` cron `0 9 * * *` + `workflow_dispatch` with optional `dry_run` input defaulting to `true`) in `.github/workflows/agent-pr-guard.yml`.
- Identify open `coding-agent` PRs (excluding `dependency-bot`, `human`, and `guard-exempt` PRs) whose `updated_at` timestamp is **>= 7 days** old.
- Post a clear explanatory comment (noting the PR can be reopened or re-dispatched from Linear) and close each stale PR (unless `dry_run=true`, which only outputs the audit summary).

### FR-5: Scheduled-Agent Audit Playbook (`STE-52`)
- Commit a concise playbook (`docs/guides/03-agent-delivery-guardrails-playbook.md`, linked in `docs/README.md`) documenting:
  - Every `schedule:` workflow in `.github/workflows/` (`security.yml`, `mutation.yml`, `renovate-self-hosted.yml`) confirming none generated the April `"Bolt"`/`"scaffold"`/`"roadmap"` duplicates.
  - Evidence from PRs #37–#49 showing external scheduled tasks (Jules) opened those PRs under `sheldoncross` with `-\d{15,20}$` branch suffixes.
  - Relationship with `.github/dependabot.yml` and `.github/workflows/claude-code-review.yml`.
  - Explicit human-handoff checklist to disable/re-point external Jules scheduled tasks and to paste the `STE-51` template into Linear UI settings.

### FR-6: Agent-Ready Issue Spec Template, Validator & Linear Setup (`STE-51`)
- Create the **`agent-ready`** issue label in Linear team `StefsWork` (`STE`) via Linear MCP.
- Commit the canonical template file (`docs/templates/linear-agent-ready-issue.md`) containing all four required sections:
  1. **`## Context`** (relevant files, modules, and architectural area)
  2. **`## Constraints`** (hard rules, stack/boundary guardrails, what must not break)
  3. **`## Acceptance criteria`** (checklist items, each verifiable by a concrete test or shell command)
  4. **`## Out of scope`** (explicit non-goals to prevent scope creep)
- Provide a pure, unit-tested TypeScript validator (`packages/factory/src/agent-ready-spec.ts`) extending `packages/factory/src/plan-critic.ts`, exposed via `cmp-factory spec:validate` / `pnpm spec:validate`, that verifies non-empty content in all 4 sections and concrete checkable items in `Acceptance criteria`.
- Rewrite **3 real open Linear issues** in `P-STE-1` (`STE-40`, `STE-34`, `STE-53`) using the canonical template, verify each passes `pnpm spec:validate`, and apply the `agent-ready` label to them in Linear.

## 3. Non-Functional Requirements

- **Functional Core, Imperative Shell (`ADR-007`):** All policy decisions live in strict TypeScript modules inside `@cmp/factory` (`packages/factory/src/`), decoupled from GitHub/Linear HTTP APIs and verified by Turborepo `pnpm test`/`lint`/`typecheck` and `dependency-cruiser`.
- **Reuse Existing Repo CI Conventions:** `.github/workflows/agent-pr-guard.yml` uses the exact 40-char pinned SHAs and `actions/github-script` sticky-comment + fork `403` guard pattern established in `.github/workflows/blast-radius.yml`.
- **Safety & Dry-Run Verification:** `workflow_dispatch` defaults `dry_run: true` so the policy can be audited live against current repo PRs before mutating anything.
- **High Unit Test Coverage (>80%):** Comprehensive `node:test` coverage across `pr-guard-policy.ts` and `agent-ready-spec.ts` covering Dependabot exclusion, Jules numeric-suffix PRs, human duplicate PRs, cap boundary (5 vs 6), stale boundary (6.9d vs 7.0d), `guard-exempt`, and valid/invalid specs.

## 4. Acceptance Criteria

1. `packages/factory/src/pr-guard-policy.ts` and `packages/factory/src/agent-ready-spec.ts` pass `CI=true pnpm --filter @cmp/factory test` with >80% line/branch coverage across all FR-1 through FR-6 edge cases.
2. `.github/workflows/agent-pr-guard.yml` passes `actionlint` (if installed) / YAML syntax validation, pins all third-party actions to the repo's 40-char SHAs, and implements `pull_request`, daily `schedule`, and `workflow_dispatch` (`dry_run`).
3. `pnpm --filter @cmp/factory build`, `pnpm --filter @cmp/factory typecheck`, `pnpm --filter @cmp/factory lint`, `pnpm arch:check`, and `pnpm spec:validate` pass cleanly.
4. Linear team `StefsWork` (`STE`) contains the `agent-ready` label.
5. `docs/templates/linear-agent-ready-issue.md` and `docs/guides/03-agent-delivery-guardrails-playbook.md` exist on disk and are linked from `docs/README.md`.
6. Three real issues in Linear `P-STE-1` (`STE-40`, `STE-34`, `STE-53`) are rewritten to match the 4-section template, pass `pnpm spec:validate`, and carry the `agent-ready` label.

## 5. Out of Scope

- Live Linear API lookup inside GitHub Actions (`LINEAR_API_KEY` secret check per PR) — deferred until a follow-up increment if needed.
- Building an autonomous Linear-to-GitHub agent dispatcher daemon (`STE-53` sandbox & runner).
- Modifying or committing unrelated pre-existing uncommitted WIP files in the workspace.
- Manually clicking inside external Jules web settings or Linear UI Settings to paste the saved UI template (explicitly captured as short human-handoff steps in `docs/guides/03-agent-delivery-guardrails-playbook.md`).
