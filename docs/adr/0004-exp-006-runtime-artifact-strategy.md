# ADR-0004: EXP-006 Runtime-Artifact Strategy (Out-of-SCM Detached Worktrees)

**Status:** Accepted
**Date:** 2026-12-06
**Deciders:** @sheldoncrosss (Company of One)

---

## Context

`EXP-006` introduces an in-app beta refinement loop (`<cmp-feedback>`) where a user submits feedback from inside a running application, an LLM proposes targeted code refinements, and the user or maintainer previews and triages the resulting change before deciding whether to promote it into version control.

A core risk of AI-assisted in-app refinement is **SCM pollution and working-tree corruption**:
- Creating a git branch or commit on every feedback submission floods the repository with speculative branches and unreviewed diffs.
- Mutating the developer's active working tree directly risks clobbering uncommitted work or leaking unverified edits into the main dev server.
- Allowing an LLM to edit arbitrary repository paths risks modifying CI configs, secrets, lockfiles, or unrelated packages.

We need a Stage 1 (M1) execution strategy that produces inspectable, previewable runtime artifacts with **zero SCM side effects** until an explicit human promotion step occurs.

---

## Decision

We will implement Stage 1 runtime artifact generation using **detached temporary `git worktree` checkouts combined with host preview builds materialized into an ignored out-of-SCM directory (`.feedback-artifacts/<id>/`)**:

1. **Out-of-SCM Storage**: All generated artifacts (metadata, unified `patch.diff`, build logs, redaction audit, and static `preview/` bundle) live exclusively under `<repoRoot>/.feedback-artifacts/<artifactId>/`. `.feedback-artifacts/` is gitignored at the monorepo root.
2. **Detached Temporary Worktrees**: For each feedback refinement run, the artifact server checks out `HEAD` (or a configured base ref) into a temporary **detached** worktree (`git worktree add --detach <tmpDir> <baseRef>`). No git branch is created and no commit is recorded during refinement.
3. **Manifest Path Fence**: Every file proposed by the model is validated against a strict `FeatureManifest` fence before any disk write. Path traversal (`..`), absolute paths, symlinks escaping the worktree, `.git/`, `.env*`, and `.feedback-artifacts/` are unconditionally rejected.
4. **Pre-LLM Secret Scrubbing**: All feedback text and contextual snippets pass through a deterministic secret/PII scrubber before being sent to any model provider.
5. **Guaranteed Cleanup**: Temporary worktrees are unconditionally removed (`git worktree remove --force` + directory removal) in a `finally` block regardless of success, fence violation, or build failure.
6. **Explicit Safe Promotion**: Only when a human approves an artifact in the Triage UI and invokes Promote does the system re-verify the patch against the `FeatureManifest` fence, apply `patch.diff` inside a clean temporary worktree on a new branch (`refine/<featureId>/<id>`), commit the fenced files, and remove the temporary worktree—leaving the developer's active checkout untouched.

---

## Rationale

### Alternatives Considered

| Alternative | Why Rejected |
| :--- | :--- |
| **In-place working-tree mutation** | Clobbers uncommitted developer edits, mixes speculative AI output with local work, and cannot safely handle concurrent feedback runs. |
| **Branch-per-feedback in Git** | Pollutes local/remote branch lists with low-signal speculative diffs, triggers unnecessary git hooks/CI runs, and conflates exploration with SCM history. |
| **Container-per-feedback (Docker)** | Adds heavy daemon/image startup overhead and macOS virtualization friction for Stage 1 M1 validation; can be layered later if untrusted multi-tenant execution is needed. |
| **In-memory virtual filesystem only** | Cannot execute real host preview build commands or produce accurate `git diff` patches against the actual repository state. |

Detached temporary `git worktree` + `.feedback-artifacts/<id>/` gives us real `git diff` fidelity, real host build verification, zero SCM pollution, and sub-second isolation on local developer machines.

---

## Consequences

- **Positive**:
  - `git status` and `git branch` remain completely clean during feedback submission, previewing, and rejection.
  - Artifacts are self-contained on disk (`.feedback-artifacts/<id>/`) and trivially inspectable, archivable, or deletable.
  - Promotion is atomic, re-fenced, and never switches or dirties the developer's active branch.
- **Trade-offs & Constraints**:
  - Host preview builds run in the host process environment; Stage 1 assumes trusted local/single-operator execution (multi-tenant sandboxing is out of scope for M1).
  - Requires `git` CLI >= 2.20 on the host machine and a valid git repository root.
  - Temporary worktree cleanup must be tested under failure paths (build errors, fence violations) to prevent stale worktree registrations.
