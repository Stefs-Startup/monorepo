import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  applyEditToContent,
  isPathAllowedByManifest,
  type GovFeatureManifest,
  type PatchEdit,
} from './feedback-core.js';

const execFileAsync = promisify(execFile);

function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|PREFIX|SUPER_PREFIX|CONFIG_|QUARANTINE_)/.test(key)) {
      delete env[key];
    }
  }
  return env;
}

export function execGitAsync(
  args: string[],
  options: { cwd: string; timeout?: number; maxBuffer?: number }
) {
  return execFileAsync('git', args, { ...options, env: cleanGitEnv() });
}

export const APP_REL_DIR = 'apps/gov-org-chart';

const MANIFEST_CONTEXT_FILES: Record<string, string[]> = {
  'gov-top-bar': [
    'apps/gov-org-chart/src/components/TopBar.tsx',
    'apps/gov-org-chart/src/styles.css',
  ],
  'gov-org-view': [
    'apps/gov-org-chart/src/views/CabinetHubView.tsx',
    'apps/gov-org-chart/src/components/TopBar.tsx',
    'apps/gov-org-chart/src/styles.css',
  ],
  'gov-inspector': [
    'apps/gov-org-chart/src/components/InspectorPanel.tsx',
    'apps/gov-org-chart/src/styles.css',
  ],
};

export interface BuildRunnerInput {
  worktreeRoot: string;
  appDir: string;
  changedFiles: string[];
}

export interface BuildRunnerResult {
  ok: boolean;
  output?: string;
}

export type TypecheckBuildRunner = (input: BuildRunnerInput) => Promise<BuildRunnerResult>;

export interface WorktreeBuildRequest {
  repoRoot: string;
  manifest: GovFeatureManifest;
  edits: PatchEdit[];
  previewDir: string;
  basePatchDiff?: string;
  buildRunner?: TypecheckBuildRunner;
}

export interface WorktreeBuildOutcome {
  ok: boolean;
  stage: 'fence' | 'edit' | 'build' | 'done';
  changedFiles: string[];
  patchDiff: string;
  error?: string;
}

export function findRepoRoot(startDir: string = process.cwd()): string {
  let cur = path.resolve(startDir);
  for (let i = 0; i < 10; i += 1) {
    if (fs.existsSync(path.join(cur, '.git'))) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  throw new Error(`Unable to locate repository root (.git) from ${startDir}`);
}

export function getManifestSourcePaths(manifest: GovFeatureManifest): string[] {
  const configured = MANIFEST_CONTEXT_FILES[manifest.featureId];
  if (configured && configured.length > 0) {
    return configured;
  }
  return [manifest.targetFile];
}

/**
 * Reads fenced source files from the repo (optionally applying a basePatchDiff inside a temp worktree)
 * so Gemini reasons against real current code (or cumulative multi-turn code).
 */
export async function readFencedSources(
  repoRoot: string,
  manifest: GovFeatureManifest,
  basePatchDiff?: string
): Promise<Array<{ relPath: string; content: string }>> {
  const pathsToRead = getManifestSourcePaths(manifest);
  if (!basePatchDiff || !basePatchDiff.trim()) {
    return pathsToRead
      .map((relPath) => {
        const abs = path.resolve(repoRoot, relPath);
        if (!fs.existsSync(abs)) return null;
        return { relPath, content: fs.readFileSync(abs, 'utf8') };
      })
      .filter((x): x is { relPath: string; content: string } => x !== null);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-read-wt-'));
  try {
    await execGitAsync(['worktree', 'add', '--detach', tmpDir, 'HEAD'], { cwd: repoRoot });
    await applyPatchString(tmpDir, basePatchDiff);
    return pathsToRead
      .map((relPath) => {
        const abs = path.resolve(tmpDir, relPath);
        if (!fs.existsSync(abs)) return null;
        return { relPath, content: fs.readFileSync(abs, 'utf8') };
      })
      .filter((x): x is { relPath: string; content: string } => x !== null);
  } finally {
    await cleanupTempWorktree(repoRoot, tmpDir);
  }
}

async function applyPatchString(worktreeDir: string, patchDiff: string): Promise<void> {
  if (!patchDiff.trim()) return;
  const patchFile = path.join(os.tmpdir(), `gov-patch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.diff`);
  fs.writeFileSync(patchFile, patchDiff, 'utf8');
  try {
    await execGitAsync(['apply', '--check', patchFile], { cwd: worktreeDir });
    await execGitAsync(['apply', patchFile], { cwd: worktreeDir });
  } finally {
    fs.rmSync(patchFile, { force: true });
  }
}

async function cleanupTempWorktree(repoRoot: string, tmpDir: string): Promise<void> {
  try {
    await execGitAsync(['worktree', 'remove', '--force', tmpDir], { cwd: repoRoot });
  } catch {
    // Fallback removal below
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  try {
    await execGitAsync(['worktree', 'prune'], { cwd: repoRoot });
  } catch {
    // Non-fatal
  }
}

export async function defaultTypecheckAndBuildRunner(input: BuildRunnerInput): Promise<BuildRunnerResult> {
  const tscBin = path.join(input.appDir, 'node_modules', '.bin', 'tsc');
  const viteBin = path.join(input.appDir, 'node_modules', '.bin', 'vite');
  try {
    await execFileAsync(tscBin, ['--noEmit'], {
      cwd: input.appDir,
      timeout: 30_000,
    });
    await execFileAsync(viteBin, ['build'], {
      cwd: input.appDir,
      timeout: 30_000,
    });
    return { ok: true };
  } catch (err) {
    const execErr = err as { stdout?: string; stderr?: string; message?: string };
    const combined = [execErr.stdout, execErr.stderr, execErr.message]
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .join('\n')
      .trim();
    return {
      ok: false,
      output: combined || 'Typecheck or Vite build failed',
    };
  }
}

function linkNodeModulesIfPresent(repoRoot: string, worktreeRoot: string): void {
  const srcModules = path.join(repoRoot, APP_REL_DIR, 'node_modules');
  const dstModules = path.join(worktreeRoot, APP_REL_DIR, 'node_modules');
  if (fs.existsSync(srcModules) && !fs.existsSync(dstModules)) {
    fs.symlinkSync(srcModules, dstModules, 'dir');
  }
  const rootModules = path.join(repoRoot, 'node_modules');
  const wtRootModules = path.join(worktreeRoot, 'node_modules');
  if (fs.existsSync(rootModules) && !fs.existsSync(wtRootModules)) {
    fs.symlinkSync(rootModules, wtRootModules, 'dir');
  }
}

/**
 * Resolves and writes an edit strictly inside realWorktreeRoot + FeatureManifest fence.
 */
function resolveSafeWorktreeTarget(realWorktreeRoot: string, relPath: string): string {
  const absCandidate = path.resolve(realWorktreeRoot, relPath);
  if (!absCandidate.startsWith(realWorktreeRoot + path.sep)) {
    throw new Error(`Fence containment violation for path: ${relPath}`);
  }
  const parentDir = path.dirname(absCandidate);
  if (!fs.existsSync(parentDir)) {
    throw new Error(`Target directory does not exist inside worktree: ${relPath}`);
  }
  const realParent = fs.realpathSync(parentDir);
  if (realParent !== realWorktreeRoot && !realParent.startsWith(realWorktreeRoot + path.sep)) {
    throw new Error(`Symlink parent escape blocked for: ${relPath}`);
  }
  if (fs.existsSync(absCandidate)) {
    const stat = fs.lstatSync(absCandidate);
    if (stat.isSymbolicLink()) {
      throw new Error(`Symlink target file blocked: ${relPath}`);
    }
    const realTarget = fs.realpathSync(absCandidate);
    if (!realTarget.startsWith(realWorktreeRoot + path.sep)) {
      throw new Error(`Symlink escape blocked for: ${relPath}`);
    }
  }
  return absCandidate;
}

/**
 * Executes structured source edits inside an isolated detached temp git worktree,
 * runs `tsc --noEmit` + `vite build`, captures real `git diff`, and copies compiled `dist/client` into `previewDir`.
 * Leaves the main working tree 100% untouched.
 */
export async function runWorktreeBuild(req: WorktreeBuildRequest): Promise<WorktreeBuildOutcome> {
  if (!req.edits || req.edits.length === 0) {
    return {
      ok: false,
      stage: 'edit',
      changedFiles: [],
      patchDiff: '',
      error: 'No source edits were produced for this request.',
    };
  }

  for (const edit of req.edits) {
    if (!isPathAllowedByManifest(edit.file, req.manifest)) {
      return {
        ok: false,
        stage: 'fence',
        changedFiles: [],
        patchDiff: '',
        error: `Fence violation: "${edit.file}" is outside ${req.manifest.featureId} allowedGlobs (${req.manifest.allowedGlobs.join(', ')})`,
      };
    }
  }

  const tmpWorktree = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-refine-wt-'));
  try {
    await execGitAsync(['worktree', 'add', '--detach', tmpWorktree, 'HEAD'], {
      cwd: req.repoRoot,
      timeout: 15_000,
    });
    const realWorktreeRoot = fs.realpathSync(tmpWorktree);
    linkNodeModulesIfPresent(req.repoRoot, realWorktreeRoot);

    if (req.basePatchDiff && req.basePatchDiff.trim()) {
      await applyPatchString(realWorktreeRoot, req.basePatchDiff);
    }

    const touchedSet = new Set<string>();
    for (const edit of req.edits) {
      let targetAbs: string;
      try {
        targetAbs = resolveSafeWorktreeTarget(realWorktreeRoot, edit.file);
      } catch (fenceErr) {
        return {
          ok: false,
          stage: 'fence',
          changedFiles: [],
          patchDiff: '',
          error: fenceErr instanceof Error ? fenceErr.message : 'Path containment check failed',
        };
      }
      if (!fs.existsSync(targetAbs)) {
        return {
          ok: false,
          stage: 'edit',
          changedFiles: [],
          patchDiff: '',
          error: `Target file not found in worktree: ${edit.file}`,
        };
      }
      const before = fs.readFileSync(targetAbs, 'utf8');
      const applied = applyEditToContent(before, edit);
      if (!applied.ok) {
        return {
          ok: false,
          stage: 'edit',
          changedFiles: [],
          patchDiff: '',
          error: applied.error,
        };
      }
      fs.writeFileSync(targetAbs, applied.nextContent, 'utf8');
      touchedSet.add(edit.file);
    }

    const changedFiles = Array.from(touchedSet);
    const appDir = path.join(realWorktreeRoot, APP_REL_DIR);
    const runner = req.buildRunner ?? defaultTypecheckAndBuildRunner;
    const buildResult = await runner({
      worktreeRoot: realWorktreeRoot,
      appDir,
      changedFiles,
    });

    if (!buildResult.ok) {
      return {
        ok: false,
        stage: 'build',
        changedFiles,
        patchDiff: '',
        error: buildResult.output || 'Typecheck or build failed',
      };
    }

    const diffRes = await execGitAsync(['diff', '--', `${APP_REL_DIR}/src`], {
      cwd: realWorktreeRoot,
      maxBuffer: 2 * 1024 * 1024,
    });
    const patchDiff = diffRes.stdout || '';

    const builtClientDir = path.join(appDir, 'dist', 'client');
    if (fs.existsSync(builtClientDir)) {
      fs.rmSync(req.previewDir, { recursive: true, force: true });
      fs.mkdirSync(req.previewDir, { recursive: true });
      fs.cpSync(builtClientDir, req.previewDir, { recursive: true });
    }

    return {
      ok: true,
      stage: 'done',
      changedFiles,
      patchDiff,
    };
  } finally {
    await cleanupTempWorktree(req.repoRoot, tmpWorktree);
  }
}

/**
 * Promotes a verified patch.diff onto a fresh local git branch in a detached temp worktree,
 * returning 409 semantics if the branch already exists or git apply fails.
 */
export async function promotePatchToBranch(params: {
  repoRoot: string;
  branchName: string;
  patchDiff: string;
  commitMessage: string;
}): Promise<{ ok: true; branchName: string; commitSha: string } | { ok: false; status: number; error: string }> {
  if (!params.patchDiff.trim()) {
    return { ok: false, status: 422, error: 'Artifact has an empty patch.diff; nothing to promote.' };
  }

  try {
    await execGitAsync(['show-ref', '--verify', '--quiet', `refs/heads/${params.branchName}`], {
      cwd: params.repoRoot,
    });
    // Exit code 0 means branch already exists!
    return {
      ok: false,
      status: 409,
      error: `Branch ${params.branchName} already exists`,
    };
  } catch {
    // Expected when branch does not exist yet
  }

  const tmpWorktree = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-promote-wt-'));
  try {
    await execGitAsync(['worktree', 'add', '-b', params.branchName, tmpWorktree, 'HEAD'], {
      cwd: params.repoRoot,
      timeout: 15_000,
    });
    const realTmpWorktree = fs.realpathSync(tmpWorktree);
    linkNodeModulesIfPresent(params.repoRoot, realTmpWorktree);
    try {
      await applyPatchString(realTmpWorktree, params.patchDiff);
    } catch (applyErr) {
      try {
        await cleanupTempWorktree(params.repoRoot, tmpWorktree);
        await execGitAsync(['branch', '-D', params.branchName], { cwd: params.repoRoot });
      } catch {
        // Best-effort cleanup
      }
      const msg = applyErr instanceof Error ? applyErr.message : 'Patch apply failed';
      return { ok: false, status: 409, error: `Patch conflict while promoting: ${msg}` };
    }

    await execGitAsync(['add', '--', `${APP_REL_DIR}/src`], { cwd: realTmpWorktree });
    try {
      await execGitAsync(
        [
          '-c',
          'user.name=EXP-006 Runtime',
          '-c',
          'user.email=exp006@local.invalid',
          'commit',
          '-m',
          params.commitMessage,
        ],
        { cwd: realTmpWorktree, timeout: 60_000 }
      );
    } catch (commitErr) {
      try {
        await cleanupTempWorktree(params.repoRoot, tmpWorktree);
        await execGitAsync(['branch', '-D', params.branchName], { cwd: params.repoRoot });
      } catch {
        // Best-effort cleanup
      }
      const execErr = commitErr as { stderr?: string; stdout?: string; message?: string };
      const msg = [execErr.stderr, execErr.stdout, execErr.message]
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .join('\n')
        .slice(0, 400);
      return { ok: false, status: 422, error: `Branch promotion commit check failed: ${msg || 'git commit failed'}` };
    }
    const shaRes = await execGitAsync(['rev-parse', '--short', 'HEAD'], { cwd: realTmpWorktree });
    return {
      ok: true,
      branchName: params.branchName,
      commitSha: shaRes.stdout.trim(),
    };
  } finally {
    await cleanupTempWorktree(reqRepoRoot(params.repoRoot), tmpWorktree);
  }
}

function reqRepoRoot(repoRoot: string): string {
  return path.resolve(repoRoot);
}
