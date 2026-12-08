import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  scrubFeedbackContext,
  scrubSecrets,
  validatePathsAgainstManifest,
  type FeatureManifest,
  type FeedbackSubmission,
  type ModelConfig,
  type PatchFileChange,
  type PathFenceResult,
  type RuntimeArtifact,
} from "@cmp/exp-feedback-core";
import { FilesystemArtifactStore } from "./artifact-store.js";

export class FenceViolationError extends Error {
  readonly statusCode = 422;
  readonly violations: readonly PathFenceResult[];

  constructor(violations: readonly PathFenceResult[]) {
    super(
      `Path-fence violation (${violations.length}): ${violations.map((v) => `${v.rawPath} (${v.reason})`).join("; ")}`,
    );
    this.name = "FenceViolationError";
    this.violations = violations;
  }
}

export class PromoteConflictError extends Error {
  readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = "PromoteConflictError";
  }
}

export interface PreviewBuildContext {
  readonly artifactId: string;
  readonly worktreeDir: string;
  readonly previewDir: string;
  readonly manifest: FeatureManifest;
  readonly touchedFiles: readonly string[];
  readonly patchDiff: string;
  readonly prompt: string;
}

export type PreviewBuilder = (ctx: PreviewBuildContext) => Promise<void> | void;

export interface ExecuteRefinementOptions {
  readonly repoRoot: string;
  readonly store: FilesystemArtifactStore;
  readonly manifest: FeatureManifest;
  readonly submission: FeedbackSubmission;
  readonly modelConfig: ModelConfig;
  readonly changes: readonly PatchFileChange[];
  readonly baseRef?: string;
  readonly artifactId?: string;
  readonly previewBuilder?: PreviewBuilder;
}

export function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      /^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|PREFIX|SUPER_PREFIX|CONFIG_|QUARANTINE_)/.test(
        key,
      )
    ) {
      delete env[key];
    }
  }
  return env;
}

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: cleanGitEnv(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function defaultPreviewHtml(ctx: PreviewBuildContext): string {
  const fileItems = ctx.touchedFiles.map((f) => `<li><code>${escapeHtml(f)}</code></li>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Preview ${escapeHtml(ctx.artifactId)}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 16px; color: #0f172a; background: #f8fafc; }
    .card { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 16px; }
    h1 { margin: 0 0 8px; font-size: 18px; }
    pre { background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Sandboxed Preview: ${escapeHtml(ctx.manifest.featureId)} (${escapeHtml(ctx.artifactId)})</h1>
    <p><strong>Prompt:</strong> ${escapeHtml(ctx.prompt)}</p>
    <p><strong>Touched Files:</strong></p>
    <ul>${fileItems}</ul>
    <pre>${escapeHtml(ctx.patchDiff.slice(0, 8192))}</pre>
  </div>
</body>
</html>
`;
}

function removeWorktreeQuietly(repoRoot: string, tempWorktreeDir: string): void {
  try {
    runGit(repoRoot, ["worktree", "remove", "--force", tempWorktreeDir]);
  } catch {
    // Fallback to direct rm + prune below.
  }
  try {
    fs.rmSync(tempWorktreeDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup.
  }
  try {
    runGit(repoRoot, ["worktree", "prune"]);
  } catch {
    // Best-effort prune.
  }
}

function sanitizeBranchSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "feature";
}

/**
 * Verifies that `relPath` resolves strictly inside `worktreeRoot` and does not
 * traverse or target any symbolic link (preventing symlink escapes outside the worktree).
 */
function assertSafeWorktreeTarget(worktreeRoot: string, relPath: string): string {
  const realRoot = fs.realpathSync(worktreeRoot);
  const resolved = path.resolve(realRoot, relPath);
  if (!resolved.startsWith(`${realRoot}${path.sep}`)) {
    throw new FenceViolationError([
      {
        allowed: false,
        rawPath: relPath,
        reason: "Resolved path escaped detached worktree root.",
      },
    ]);
  }

  const segments = relPath.split("/").filter(Boolean);
  let cursor = realRoot;
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    if (fs.existsSync(cursor)) {
      const stat = fs.lstatSync(cursor);
      if (stat.isSymbolicLink()) {
        throw new FenceViolationError([
          {
            allowed: false,
            rawPath: relPath,
            reason: `Path traverses or targets symbolic link "${segment}".`,
          },
        ]);
      }
    } else {
      // Check dangling symlink too (existsSync returns false for broken symlinks, lstatSync succeeds).
      try {
        const stat = fs.lstatSync(cursor);
        if (stat.isSymbolicLink()) {
          throw new FenceViolationError([
            {
              allowed: false,
              rawPath: relPath,
              reason: `Path targets symbolic link "${segment}".`,
            },
          ]);
        }
      } catch (err) {
        if (err instanceof FenceViolationError) {
          throw err;
        }
        // Path does not exist yet — safe to create.
        break;
      }
    }
  }

  return resolved;
}

function parseNumstatPaths(numstatOutput: string): string[] {
  const paths = new Set<string>();
  for (const line of numstatOutput.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    if (parts.length >= 3) {
      const p = parts.slice(2).join("\t").trim();
      if (p) paths.add(p);
    }
  }
  return Array.from(paths);
}

/**
 * Executes a candidate patch plan inside an ephemeral detached git worktree,
 * enforces FeatureManifest.allowedGlobs (throwing 422 FenceViolationError on breach),
 * persists out-of-SCM artifacts under `.feedback-artifacts/<id>/`, and always cleans up.
 */
export async function executeRefinementInDetachedWorktree(
  options: ExecuteRefinementOptions,
): Promise<RuntimeArtifact> {
  const { repoRoot, store, manifest, submission, modelConfig, changes } = options;
  const baseRef = options.baseRef ?? "HEAD";
  const artifactId =
    options.artifactId ?? `art-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;

  // Always enforce FeatureManifest path fence BEFORE touching git or filesystem.
  const fence = validatePathsAgainstManifest(
    changes.map((c) => c.path),
    manifest,
  );

  const tempWorktreeDir = path.join(os.tmpdir(), `exp-feedback-wt-${artifactId}`);

  // Create detached worktree only after verifying inputs; if fence fails, still guarantee zero residue.
  if (!fence.allowed) {
    removeWorktreeQuietly(repoRoot, tempWorktreeDir);
    throw new FenceViolationError(fence.violations);
  }

  runGit(repoRoot, ["worktree", "add", "--detach", tempWorktreeDir, baseRef]);

  try {
    const touchedFiles: string[] = [];
    const intentToAddFiles: string[] = [];
    for (const change of changes) {
      const targetAbs = assertSafeWorktreeTarget(tempWorktreeDir, change.path);

      if (change.action === "delete") {
        if (fs.existsSync(targetAbs)) {
          fs.unlinkSync(targetAbs);
        }
      } else {
        fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
        fs.writeFileSync(targetAbs, change.content ?? "", "utf8");
        intentToAddFiles.push(change.path);
      }
      touchedFiles.push(change.path);
    }

    // Track newly created files with intent-to-add so `git diff HEAD` captures them cleanly.
    if (intentToAddFiles.length > 0) {
      runGit(tempWorktreeDir, ["add", "-N", "--", ...intentToAddFiles]);
    }
    const patchDiff = runGit(tempWorktreeDir, ["diff", "HEAD", "--", ...touchedFiles]);

    const now = new Date().toISOString();
    const previewDir = store.previewDir(artifactId);
    fs.mkdirSync(previewDir, { recursive: true });

    const scrubbedPrompt = scrubSecrets(submission.prompt);
    const previewCtx: PreviewBuildContext = {
      artifactId,
      worktreeDir: tempWorktreeDir,
      previewDir,
      manifest,
      touchedFiles,
      patchDiff,
      prompt: scrubbedPrompt,
    };

    if (options.previewBuilder) {
      await options.previewBuilder(previewCtx);
    } else if (manifest.previewDir) {
      const realWorktree = fs.realpathSync(tempWorktreeDir);
      const srcPreview = path.resolve(realWorktree, manifest.previewDir);
      if (
        fs.existsSync(srcPreview) &&
        !fs.lstatSync(srcPreview).isSymbolicLink() &&
        fs.realpathSync(srcPreview).startsWith(`${realWorktree}${path.sep}`)
      ) {
        fs.cpSync(srcPreview, previewDir, {
          recursive: true,
          filter: (src) => !fs.lstatSync(src).isSymbolicLink(),
        });
      }
    }

    if (!fs.existsSync(path.join(previewDir, "index.html"))) {
      fs.writeFileSync(path.join(previewDir, "index.html"), defaultPreviewHtml(previewCtx), "utf8");
    }

    const artifact: RuntimeArtifact = {
      id: artifactId,
      featureId: manifest.featureId,
      status: "pending_review",
      createdAt: now,
      updatedAt: now,
      baseRef,
      prompt: scrubbedPrompt,
      context: scrubFeedbackContext(submission.context),
      provider: modelConfig.provider,
      model: modelConfig.model,
      mode: modelConfig.mode,
      touchedFiles,
      patchPath: store.patchPath(artifactId),
      previewPath: previewDir,
    };

    return store.saveArtifact(artifact, patchDiff);
  } finally {
    removeWorktreeQuietly(repoRoot, tempWorktreeDir);
  }
}

export interface PromoteArtifactOptions {
  readonly repoRoot: string;
  readonly store: FilesystemArtifactStore;
  readonly artifactId: string;
  readonly manifest?: FeatureManifest;
  readonly targetRef?: string;
}

/**
 * Atomic, fail-closed promotion:
 * 1. Creates an isolated detached temp worktree at `targetRef` (main worktree is NEVER mutated).
 * 2. Re-verifies every file touched by `patch.diff` against `FeatureManifest` (422 on fence breach).
 * 3. Runs `git apply --check` — throws 409 PromoteConflictError on conflict with zero branch creation.
 * 4. Applies patch and commits onto local branch `refine/<featureId>/<id>` with ZERO `git push`.
 */
export function promoteArtifactToLocalBranch(options: PromoteArtifactOptions): RuntimeArtifact {
  const { repoRoot, store, artifactId, manifest } = options;
  const targetRef = options.targetRef ?? "HEAD";
  const artifact = store.getArtifact(artifactId);
  if (!artifact) {
    throw new Error(`Artifact "${artifactId}" not found.`);
  }
  if (artifact.status === "promoted" && artifact.promotedBranch) {
    return artifact;
  }
  if (artifact.status === "rejected") {
    throw new PromoteConflictError(`Artifact "${artifactId}" was rejected and cannot be promoted.`);
  }

  const patchFile = store.patchPath(artifactId);
  if (!fs.existsSync(patchFile)) {
    throw new PromoteConflictError(`Patch file missing for artifact "${artifactId}".`);
  }
  const patchContents = fs.readFileSync(patchFile, "utf8");
  if (patchContents.trim().length === 0) {
    throw new PromoteConflictError(`Patch diff for artifact "${artifactId}" is empty.`);
  }

  const branchName = `refine/${sanitizeBranchSegment(artifact.featureId)}/${sanitizeBranchSegment(artifact.id)}`;
  try {
    runGit(repoRoot, ["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`]);
    throw new PromoteConflictError(
      `Local branch "${branchName}" already exists; refusing to overwrite.`,
    );
  } catch (err) {
    if (err instanceof PromoteConflictError) {
      throw err;
    }
    // Branch does not exist yet — safe to create.
  }
  const tempWorktreeDir = path.join(
    os.tmpdir(),
    `exp-feedback-promote-${artifactId}-${crypto.randomBytes(3).toString("hex")}`,
  );

  runGit(repoRoot, ["worktree", "add", "--detach", tempWorktreeDir, targetRef]);
  try {
    // Re-verify touched paths against FeatureManifest fence BEFORE applying or creating any branch.
    let touchedPaths: string[];
    try {
      const numstat = runGit(tempWorktreeDir, ["apply", "--numstat", patchFile]);
      touchedPaths = parseNumstatPaths(numstat);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new PromoteConflictError(`Invalid patch for artifact "${artifactId}": ${msg}`);
    }

    if (manifest) {
      const fence = validatePathsAgainstManifest(touchedPaths, manifest);
      if (!fence.allowed) {
        throw new FenceViolationError(fence.violations);
      }
    }
    for (const p of touchedPaths) {
      assertSafeWorktreeTarget(tempWorktreeDir, p);
    }

    // Fail-closed check before mutating or creating any branch.
    try {
      runGit(tempWorktreeDir, ["apply", "--check", patchFile]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new PromoteConflictError(
        `Patch for artifact "${artifactId}" conflicts with ${targetRef}: ${msg}`,
      );
    }

    runGit(tempWorktreeDir, ["checkout", "-b", branchName]);
    runGit(tempWorktreeDir, ["apply", patchFile]);
    runGit(tempWorktreeDir, ["add", "-A"]);
    runGit(tempWorktreeDir, [
      "-c",
      "user.name=EXP-006 Feedback Runtime",
      "-c",
      "user.email=exp-006-runtime@local",
      "commit",
      "--no-verify",
      "-m",
      `refine(${artifact.featureId}): promote runtime artifact ${artifact.id}`,
    ]);

    return store.updateStatus(artifactId, "promoted", { promotedBranch: branchName });
  } finally {
    removeWorktreeQuietly(repoRoot, tempWorktreeDir);
  }
}
