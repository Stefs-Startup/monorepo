import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  scrubFeedbackContext,
  scrubSecrets,
  validatePathAgainstManifest,
  validatePathsAgainstManifest,
  type FeatureManifest,
  type FeedbackSubmission,
  type ModelConfig,
  type PatchFileChange,
  type PathFenceResult,
  type RuntimeArtifact,
} from "@cmp/exp-feedback-core";
import {
  FilesystemArtifactStore,
  type ArtifactTestReport,
  type EvaluatedFeatureTest,
  type StoredRuntimeArtifact,
} from "./artifact-store.js";
import type { GeneratedFeatureTest } from "./model-router.js";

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

export class VerificationFailedError extends Error {
  readonly statusCode = 422;

  constructor(message: string) {
    super(scrubSecrets(message));
    this.name = "VerificationFailedError";
  }
}

export class GithubPrError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(scrubSecrets(message));
    this.name = "GithubPrError";
    this.statusCode = statusCode;
  }
}

export interface PushBranchContext {
  readonly repoRoot: string;
  readonly branchName: string;
  readonly remote?: string;
}

export type PushBranchFn = (ctx: PushBranchContext) => Promise<void> | void;

export interface VerifyWorktreeContext {
  readonly worktreeDir: string;
  readonly changedFiles: readonly string[];
  readonly manifest: FeatureManifest;
}

export interface VerifyWorktreeResult {
  readonly ok: boolean;
  readonly error?: string;
}

export type WorktreeVerifier = (
  ctx: VerifyWorktreeContext,
) => Promise<VerifyWorktreeResult> | VerifyWorktreeResult;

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

export interface ArtifactMergeability {
  readonly mergeable: boolean;
  readonly targetRef: string;
  readonly branchName: string;
  readonly reason?: string;
}

export interface CheckArtifactMergeabilityOptions {
  readonly repoRoot: string;
  readonly store: FilesystemArtifactStore;
  readonly artifactId: string;
  readonly targetRef?: string;
}

export interface ArtifactPrPayload {
  readonly title: string;
  readonly branchName: string;
  readonly baseRef: string;
  readonly mergeable: boolean;
  readonly body: string;
}

export interface BuildPrPayloadOptions {
  readonly publicOrigin?: string;
  readonly testReport?: ArtifactTestReport | null;
  readonly changeSummary?: string;
  readonly baseRefOverride?: string;
}

export interface GuestCommitMetadata {
  readonly artifactId: string;
  readonly featureId: string;
  readonly baseRef?: string;
  readonly prompt?: string;
  readonly changeSummary?: string;
  readonly model?: string;
  readonly conversationTurns?: readonly { readonly role: "user" | "assistant"; readonly text: string }[];
}

export interface ExecuteRefinementOptions {
  readonly repoRoot: string;
  readonly store: FilesystemArtifactStore;
  readonly manifest: FeatureManifest;
  readonly submission: FeedbackSubmission;
  readonly modelConfig: ModelConfig;
  readonly changes: readonly PatchFileChange[];
  readonly summary?: string;
  readonly generatedTests?: readonly GeneratedFeatureTest[];
  readonly hasBackgroundTestRunner?: boolean;
  readonly baseRef?: string;
  readonly basePatchDiff?: string;
  readonly artifactId?: string;
  readonly previewBuilder?: PreviewBuilder;
  readonly verifyWorktree?: WorktreeVerifier;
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

/**
 * Resolves `"HEAD"` to the active local branch name (e.g. `"main"`),
 * falling back to `"main"` when HEAD is detached or cannot be resolved.
 */
export function resolveDisplayRef(repoRoot: string, ref: string): string {
  if (ref !== "HEAD") {
    return ref;
  }
  try {
    const branch = runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    if (branch && branch !== "HEAD") {
      return branch;
    }
  } catch {
    // Fall back to "main" if git rev-parse fails.
  }
  return "main";
}

function truncateOnWordBoundary(text: string, maxLength = 72): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  const budget = Math.max(1, maxLength - 3);
  const slice = cleaned.slice(0, budget);
  const lastSpace = slice.lastIndexOf(" ");
  const cut =
    lastSpace > Math.floor(budget * 0.4)
      ? slice.slice(0, lastSpace).replace(/[\s,.;:!?-]+$/, "")
      : slice.trimEnd();
  return `${cut || slice.trimEnd()}...`;
}

/**
 * Returns true only for publicly routable `http:` / `https:` origins.
 * Rejects loopback, `.local`, `.localhost`, `0.0.0.0`, IPv6 loopback, and RFC1918 private ranges.
 */
export function isPublicRoutableOrigin(origin?: string): boolean {
  if (!origin || origin.trim().length === 0) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(origin.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.endsWith(".localhost") ||
    host.startsWith("127.")
  ) {
    return false;
  }
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return false;
  }
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return false;
  }
  const match172 = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (match172) {
    const secondOctet = Number(match172[1]);
    if (secondOctet >= 16 && secondOctet <= 31) {
      return false;
    }
  }
  return true;
}

/**
 * Formats a prompt/summary line as a Conventional Commits subject:
 * trims leading punctuation, lowercases sentence-case lead words while preserving
 * acronyms (SVG, API, PR, PII, SLO, URL, etc.), and truncates on a word boundary.
 */
export function formatConventionalPrSubject(rawText: string, maxLength = 72): string {
  const cleaned = rawText
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—:;,.!?'"`]+/, "")
    .trim();
  const base = cleaned.length > 0 ? cleaned : "refinement update";
  const leadWordMatch = /^([A-Za-z]+)(.*)$/.exec(base);
  let normalized = base;
  if (leadWordMatch) {
    const leadWord = leadWordMatch[1];
    const rest = leadWordMatch[2];
    const isAcronym =
      leadWord.length >= 2 &&
      leadWord === leadWord.toUpperCase() &&
      /^[A-Z]+$/.test(leadWord);
    if (!isAcronym && leadWord[0] !== leadWord[0].toLowerCase()) {
      normalized = `${leadWord[0].toLowerCase()}${leadWord.slice(1)}${rest}`;
    }
  }
  return truncateOnWordBoundary(normalized, maxLength);
}

const MAX_TRAILER_TEXT_CHARS = 500;
const MAX_CONVERSATION_TRAILER_BYTES = 8_192;

function toSingleLineTrailer(value: string, maxChars = MAX_TRAILER_TEXT_CHARS): string {
  const single = scrubSecrets(value).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  return truncateOnWordBoundary(single, maxChars);
}

function encodeConversationTrailer(
  turns?: readonly { readonly role: string; readonly text: string }[],
): string | null {
  if (!Array.isArray(turns) || turns.length === 0) {
    return null;
  }
  const sanitized: Array<{ role: "user" | "assistant"; text: string }> = [];
  for (const turn of turns) {
    if ((turn.role !== "user" && turn.role !== "assistant") || typeof turn.text !== "string") {
      continue;
    }
    const text = scrubSecrets(turn.text).trim().slice(0, 1_000);
    if (text.length === 0) {
      continue;
    }
    sanitized.push({ role: turn.role, text });
  }
  if (sanitized.length === 0) {
    return null;
  }
  // Keep newest turns if encoded payload would exceed trailer size cap.
  let slice = sanitized.slice(-12);
  while (slice.length > 0) {
    const encoded = Buffer.from(JSON.stringify(slice), "utf8").toString("base64");
    if (Buffer.byteLength(encoded, "utf8") <= MAX_CONVERSATION_TRAILER_BYTES) {
      return encoded;
    }
    slice = slice.slice(1);
  }
  return null;
}

/**
 * Parses EXP-006 `Feedback-*` commit trailers written by `promoteArtifactToLocalBranch()`.
 * Returns `null` when `Feedback-Artifact-Id` or `Feedback-Feature-Id` is absent.
 */
export function parseFeedbackCommitTrailers(commitMessage: string): GuestCommitMetadata | null {
  const lines = commitMessage.split(/\r?\n/);
  const map = new Map<string, string>();
  for (const line of lines) {
    const match = /^(Feedback-[A-Za-z0-9-]+):\s*(.*)$/.exec(line.trim());
    if (match) {
      map.set(match[1], match[2].trim());
    }
  }
  const artifactId = map.get("Feedback-Artifact-Id") ?? "";
  const featureId = map.get("Feedback-Feature-Id") ?? "";
  if (!artifactId || !featureId) {
    return null;
  }

  let conversationTurns: Array<{ role: "user" | "assistant"; text: string }> | undefined;
  const rawConvB64 = map.get("Feedback-Conversation-B64");
  if (rawConvB64 && Buffer.byteLength(rawConvB64, "utf8") <= MAX_CONVERSATION_TRAILER_BYTES + 256) {
    try {
      const parsed = JSON.parse(Buffer.from(rawConvB64, "base64").toString("utf8")) as unknown;
      if (Array.isArray(parsed)) {
        const cleanTurns: Array<{ role: "user" | "assistant"; text: string }> = [];
        for (const item of parsed) {
          if (
            item &&
            typeof item === "object" &&
            ((item as { role?: unknown }).role === "user" ||
              (item as { role?: unknown }).role === "assistant") &&
            typeof (item as { text?: unknown }).text === "string"
          ) {
            const text = scrubSecrets((item as { text: string }).text).trim().slice(0, 2_000);
            if (text.length > 0) {
              cleanTurns.push({
                role: (item as { role: "user" | "assistant" }).role,
                text,
              });
            }
          }
        }
        if (cleanTurns.length > 0) {
          conversationTurns = cleanTurns;
        }
      }
    } catch {
      // Ignore malformed conversation trailer.
    }
  }

  const baseRef = map.get("Feedback-Base-Ref");
  const prompt = map.get("Feedback-Prompt");
  const changeSummary = map.get("Feedback-Summary");
  const model = map.get("Feedback-Model");

  return {
    artifactId,
    featureId,
    ...(baseRef ? { baseRef: scrubSecrets(baseRef) } : {}),
    ...(prompt ? { prompt: scrubSecrets(prompt) } : {}),
    ...(changeSummary ? { changeSummary: scrubSecrets(changeSummary) } : {}),
    ...(model ? { model: scrubSecrets(model) } : {}),
    ...(conversationTurns ? { conversationTurns } : {}),
  };
}

function deriveFallbackFeatureTests(
  changes: readonly PatchFileChange[],
  patchDiff: string,
): GeneratedFeatureTest[] {
  const addedByFile = new Map<string, string[]>();
  let currentFile: string | null = null;
  for (const line of patchDiff.split(/\r?\n/)) {
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice("+++ b/".length).trim();
      if (!addedByFile.has(currentFile)) {
        addedByFile.set(currentFile, []);
      }
      continue;
    }
    if (line.startsWith("+++ /dev/null")) {
      currentFile = null;
      continue;
    }
    if (currentFile && line.startsWith("+") && !line.startsWith("+++")) {
      const trimmed = line.slice(1).trim();
      if (trimmed.length >= 3) {
        addedByFile.get(currentFile)?.push(trimmed);
      }
    }
  }

  const tests: GeneratedFeatureTest[] = [];
  for (const change of changes) {
    if (tests.length >= 3) {
      break;
    }
    if (change.action === "delete") {
      tests.push({
        name: `Verify ${change.path} was deleted`,
        targetFile: change.path,
        notContains: "",
      });
      continue;
    }
    const diffLines = addedByFile.get(change.path) ?? [];
    let candidate: string | undefined = diffLines[0];
    const fallbackSource = change.action === "replace" ? change.replace : change.content;
    if (!candidate && typeof fallbackSource === "string") {
      candidate = fallbackSource
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length >= 3);
    }
    if (candidate) {
      tests.push({
        name: `Verify patched content in ${change.path}`,
        targetFile: change.path,
        contains: candidate.slice(0, 120),
      });
    }
  }
  return tests;
}

function evaluateGeneratedFeatureTests(
  worktreeDir: string,
  manifest: FeatureManifest,
  tests: readonly GeneratedFeatureTest[],
  source: "model" | "fallback",
): EvaluatedFeatureTest[] {
  const results: EvaluatedFeatureTest[] = [];
  for (const test of tests) {
    const check = validatePathAgainstManifest(test.targetFile, manifest);
    if (!check.allowed || !check.normalizedPath) {
      results.push({
        ...test,
        passed: false,
        source,
        reason: `Test targetFile "${test.targetFile}" is outside FeatureManifest allowedGlobs.`,
      });
      continue;
    }

    let targetAbs: string;
    try {
      targetAbs = assertSafeWorktreeTarget(worktreeDir, check.normalizedPath);
    } catch (err) {
      results.push({
        ...test,
        passed: false,
        source,
        reason: err instanceof Error ? err.message : String(err),
      });
      continue;
    }

    const exists = fs.existsSync(targetAbs);
    if (!exists) {
      if (test.contains !== undefined) {
        results.push({
          ...test,
          passed: false,
          source,
          reason: `Target file "${check.normalizedPath}" does not exist.`,
        });
      } else {
        results.push({
          ...test,
          passed: true,
          source,
        });
      }
      continue;
    }

    const content = fs.readFileSync(targetAbs, "utf8");
    if (test.contains !== undefined && !content.includes(test.contains)) {
      results.push({
        ...test,
        passed: false,
        source,
        reason: `Expected "${scrubSecrets(test.contains)}" to appear in ${check.normalizedPath}.`,
      });
      continue;
    }
    if (test.notContains !== undefined) {
      if (test.notContains.length === 0 && test.contains === undefined) {
        results.push({
          ...test,
          passed: false,
          source,
          reason: `Expected "${check.normalizedPath}" to be deleted, but it still exists.`,
        });
        continue;
      }
      if (test.notContains.length > 0 && content.includes(test.notContains)) {
        results.push({
          ...test,
          passed: false,
          source,
          reason: `Expected "${scrubSecrets(test.notContains)}" NOT to appear in ${check.normalizedPath}.`,
        });
        continue;
      }
    }

    results.push({
      ...test,
      passed: true,
      source,
    });
  }
  return results;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatGitError(err: unknown): string {
  const execErr = err as { stderr?: string | Buffer; stdout?: string | Buffer; message?: string };
  const stderr =
    typeof execErr.stderr === "string"
      ? execErr.stderr
      : Buffer.isBuffer(execErr.stderr)
        ? execErr.stderr.toString("utf8")
        : "";
  const stdout =
    typeof execErr.stdout === "string"
      ? execErr.stdout
      : Buffer.isBuffer(execErr.stdout)
        ? execErr.stdout.toString("utf8")
        : "";
  const combined = [stderr.trim(), stdout.trim()].filter((part) => part.length > 0).join("\n");
  if (combined.length > 0) {
    return scrubSecrets(combined);
  }
  return scrubSecrets(err instanceof Error ? err.message : String(err));
}

function defaultBaselinePreviewHtml(ctx: PreviewBuildContext, baseRef: string): string {
  const fileItems = ctx.touchedFiles.map((f) => `<li><code>${escapeHtml(f)}</code></li>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Baseline Preview ${escapeHtml(ctx.artifactId)}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 16px; color: #0f172a; background: #f8fafc; }
    .card { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 16px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #e2e8f0; color: #334155; font-size: 12px; font-weight: 600; margin-bottom: 8px; }
    h1 { margin: 0 0 8px; font-size: 18px; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Previous Test Deploy (Baseline: ${escapeHtml(baseRef)})</span>
    <h1>Baseline: ${escapeHtml(ctx.manifest.featureId)} (${escapeHtml(ctx.artifactId)})</h1>
    <p>Unmodified baseline state prior to candidate refinement.</p>
    <p><strong>Target Files:</strong></p>
    <ul>${fileItems}</ul>
  </div>
</body>
</html>
`;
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

export function removeWorktreeQuietly(repoRoot: string, tempWorktreeDir: string): void {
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

/**
 * Creates a detached temporary git worktree at `baseRef`, applies `basePatchDiff`
 * (after re-validating paths against `manifest`), and returns the temp worktree path.
 * Callers MUST clean up via `removeWorktreeQuietly(repoRoot, worktreeDir)` in `finally`.
 */
export function materializeBasePatchWorktree(options: {
  readonly repoRoot: string;
  readonly baseRef: string;
  readonly basePatchDiff: string;
  readonly manifest: FeatureManifest;
}): { readonly worktreeDir: string; readonly touchedPaths: readonly string[] } {
  const worktreeDir = path.join(
    os.tmpdir(),
    `exp-feedback-base-${crypto.randomBytes(6).toString("hex")}`,
  );
  runGit(options.repoRoot, ["worktree", "add", "--detach", worktreeDir, options.baseRef]);
  try {
    const touchedPaths = applyBasePatchToWorktree(
      worktreeDir,
      options.basePatchDiff,
      options.manifest,
    );
    return { worktreeDir, touchedPaths };
  } catch (err) {
    removeWorktreeQuietly(options.repoRoot, worktreeDir);
    throw err;
  }
}

/**
 * Validates all paths referenced by `basePatchDiff` against `manifest` (and symlink safety)
 * and applies it cleanly onto `worktreeDir`. Returns the list of touched paths.
 */
export function applyBasePatchToWorktree(
  worktreeDir: string,
  basePatchDiff: string,
  manifest: FeatureManifest,
): string[] {
  if (basePatchDiff.trim().length === 0) {
    return [];
  }
  const tmpPatchFile = path.join(
    os.tmpdir(),
    `exp-feedback-basepatch-${crypto.randomBytes(6).toString("hex")}.diff`,
  );
  fs.writeFileSync(tmpPatchFile, basePatchDiff, "utf8");
  try {
    let touchedPaths: string[];
    try {
      const numstat = runGit(worktreeDir, ["apply", "--numstat", tmpPatchFile]);
      touchedPaths = parseNumstatPaths(numstat);
    } catch (err) {
      throw new VerificationFailedError(
        `Base artifact patch is invalid: ${formatGitError(err)}`,
      );
    }

    const fence = validatePathsAgainstManifest(touchedPaths, manifest);
    if (!fence.allowed) {
      throw new FenceViolationError(fence.violations);
    }
    for (const p of touchedPaths) {
      assertSafeWorktreeTarget(worktreeDir, p);
    }

    try {
      runGit(worktreeDir, ["apply", "--check", tmpPatchFile]);
      runGit(worktreeDir, ["apply", tmpPatchFile]);
    } catch (err) {
      throw new VerificationFailedError(
        `Failed to apply base artifact patch onto detached worktree: ${formatGitError(err)}`,
      );
    }

    return touchedPaths;
  } finally {
    try {
      fs.rmSync(tmpPatchFile, { force: true });
    } catch {
      // Best-effort cleanup.
    }
  }
}

interface IndexedLine {
  readonly text: string;
  readonly trimmed: string;
  readonly start: number;
  readonly end: number;
}

const CLOSEST_MATCH_WINDOW_LINES = 15;
const MAX_CLOSEST_MATCH_CHARS = 2_000;

function indexSourceLines(source: string): IndexedLine[] {
  const lines: IndexedLine[] = [];
  let cursor = 0;
  while (cursor <= source.length) {
    const lfIdx = source.indexOf("\n", cursor);
    if (lfIdx === -1) {
      const text = source.slice(cursor);
      lines.push({ text, trimmed: text.trim(), start: cursor, end: source.length });
      break;
    }
    const hasCr = lfIdx > cursor && source[lfIdx - 1] === "\r";
    const end = hasCr ? lfIdx - 1 : lfIdx;
    const text = source.slice(cursor, end);
    lines.push({ text, trimmed: text.trim(), start: cursor, end });
    cursor = lfIdx + 1;
    if (cursor === source.length) {
      break;
    }
  }
  return lines;
}

const REPLACE_STOP_WORDS = new Set([
  "const",
  "let",
  "var",
  "return",
  "export",
  "import",
  "from",
  "function",
  "async",
  "await",
  "true",
  "false",
  "null",
  "undefined",
  "if",
  "else",
  "for",
  "of",
  "in",
  "new",
  "type",
  "interface",
  "readonly",
  "string",
  "number",
  "boolean",
]);

function extractReplaceTokens(text: string): Set<string> {
  const matches = text.toLowerCase().match(/[a-z0-9_$]{2,}/g) ?? [];
  const filtered = matches.filter((tok) => !REPLACE_STOP_WORDS.has(tok));
  return new Set(filtered.length > 0 ? filtered : matches);
}

function findClosestLineExcerpt(
  lines: readonly IndexedLine[],
  search: string,
  preferredStartIdx?: number,
): { readonly startLine: number; readonly endLine: number; readonly excerpt: string } {
  if (lines.length === 0) {
    return { startLine: 1, endLine: 1, excerpt: "" };
  }

  const windowSize = Math.min(CLOSEST_MATCH_WINDOW_LINES, lines.length);
  let bestStart = 0;

  if (preferredStartIdx !== undefined) {
    bestStart = Math.max(
      0,
      Math.min(lines.length - windowSize, preferredStartIdx - Math.floor(windowSize / 3)),
    );
  } else {
    const searchTokens = extractReplaceTokens(search);
    const trimmedSearchLines = search
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const lineScores = lines.map((line) => {
      let score = 0;
      if (trimmedSearchLines.length > 0 && line.trimmed.length > 0) {
        if (trimmedSearchLines.includes(line.trimmed)) {
          score += 6;
        } else if (
          trimmedSearchLines.some(
            (s) => s.length >= 4 && (line.trimmed.includes(s) || s.includes(line.trimmed)),
          )
        ) {
          score += 3;
        }
      }
      if (searchTokens.size > 0 && line.trimmed.length > 0) {
        const lineTokens = extractReplaceTokens(line.trimmed);
        for (const tok of searchTokens) {
          if (lineTokens.has(tok)) {
            score += 1;
          }
        }
      }
      return score;
    });

    const lineTokenSets =
      searchTokens.size > 0 ? lines.map((l) => extractReplaceTokens(l.trimmed)) : [];

    let bestScore = -1;
    let bestTie = -1;
    for (let s = 0; s <= lines.length - windowSize; s++) {
      let tieScore = 0;
      const coveredTokens = new Set<string>();
      for (let i = s; i < s + windowSize; i++) {
        tieScore += lineScores[i];
        if (searchTokens.size > 0) {
          for (const tok of lineTokenSets[i]) {
            if (searchTokens.has(tok)) {
              coveredTokens.add(tok);
            }
          }
        }
      }
      const primaryScore = searchTokens.size > 0 ? coveredTokens.size * 3 + tieScore : tieScore;
      if (primaryScore > bestScore || (primaryScore === bestScore && tieScore > bestTie)) {
        bestScore = primaryScore;
        bestTie = tieScore;
        bestStart = s;
      }
    }

    let firstHit = -1;
    let lastHit = -1;
    for (let i = bestStart; i < bestStart + windowSize; i++) {
      if (lineScores[i] > 0) {
        if (firstHit === -1) firstHit = i;
        lastHit = i;
      }
    }
    if (firstHit !== -1) {
      const mid = Math.floor((firstHit + lastHit) / 2);
      const centered = mid - Math.floor(windowSize / 2);
      const minStart = Math.max(0, lastHit - windowSize + 1);
      const maxStart = Math.min(lines.length - windowSize, firstHit);
      bestStart = Math.max(minStart, Math.min(maxStart, centered));
    }
  }

  const endIdx = bestStart + windowSize - 1;
  const rawExcerpt = lines
    .slice(bestStart, endIdx + 1)
    .map((l) => l.text)
    .join("\n");
  const scrubbed = scrubSecrets(rawExcerpt);
  const excerpt =
    scrubbed.length > MAX_CLOSEST_MATCH_CHARS
      ? `${scrubbed.slice(0, MAX_CLOSEST_MATCH_CHARS)}\n... [truncated]`
      : scrubbed;
  return {
    startLine: bestStart + 1,
    endLine: endIdx + 1,
    excerpt,
  };
}

export type ResilientReplaceResult =
  | { readonly ok: true; readonly updated: string; readonly mode: "exact" | "whitespace_tolerant" }
  | {
      readonly ok: false;
      readonly reason: "not_found" | "ambiguous";
      readonly matchCount: number;
      readonly startLine: number;
      readonly endLine: number;
      readonly excerpt: string;
    };

/**
 * Applies a targeted search-and-replace against `existing`:
 * 1. Exact `indexOf(search)` match.
 * 2. Normalized `\r\n` -> `\n` line-trimmed whitespace-tolerant line-block match (only if unique).
 * 3. Otherwise returns the closest ~15-line excerpt for 1-turn self-heal repair.
 */
export function applyResilientReplace(
  existing: string,
  search: string,
  replace: string,
): ResilientReplaceResult {
  const exactIdx = existing.indexOf(search);
  if (exactIdx !== -1) {
    return {
      ok: true,
      updated: existing.slice(0, exactIdx) + replace + existing.slice(exactIdx + search.length),
      mode: "exact",
    };
  }

  const lines = indexSourceLines(existing);
  const normSearch = search.replace(/\r\n/g, "\n");
  const normReplace = replace.replace(/\r\n/g, "\n");
  const searchHasTrailingNewline = normSearch.endsWith("\n");
  const rawSearchLines = searchHasTrailingNewline
    ? normSearch.slice(0, -1).split("\n")
    : normSearch.split("\n");
  const trimmedSearchLines = rawSearchLines.map((l) => l.trim());
  const hasNonBlankSearchLine = trimmedSearchLines.some((l) => l.length > 0);

  if (hasNonBlankSearchLine && trimmedSearchLines.length <= lines.length) {
    const matchStarts: number[] = [];
    for (let i = 0; i <= lines.length - trimmedSearchLines.length; i++) {
      let matched = true;
      for (let j = 0; j < trimmedSearchLines.length; j++) {
        if (lines[i + j].trimmed !== trimmedSearchLines[j]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        matchStarts.push(i);
      }
    }

    if (matchStarts.length === 1) {
      const startLineIdx = matchStarts[0];
      const endLineIdx = startLineIdx + trimmedSearchLines.length - 1;
      const replacementText =
        searchHasTrailingNewline && normReplace.endsWith("\n")
          ? normReplace.slice(0, -1)
          : normReplace;
      const updated =
        existing.slice(0, lines[startLineIdx].start) +
        replacementText +
        existing.slice(lines[endLineIdx].end);
      return {
        ok: true,
        updated,
        mode: "whitespace_tolerant",
      };
    }

    if (matchStarts.length > 1) {
      const closest = findClosestLineExcerpt(lines, search, matchStarts[0]);
      return {
        ok: false,
        reason: "ambiguous",
        matchCount: matchStarts.length,
        startLine: closest.startLine,
        endLine: closest.endLine,
        excerpt: closest.excerpt,
      };
    }
  }

  const closest = findClosestLineExcerpt(lines, search);
  return {
    ok: false,
    reason: "not_found",
    matchCount: 0,
    startLine: closest.startLine,
    endLine: closest.endLine,
    excerpt: closest.excerpt,
  };
}

function sanitizeBranchSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "feature";
}

export function buildArtifactBranchName(featureId: string, artifactId: string): string {
  return `refine/${sanitizeBranchSegment(featureId)}/${sanitizeBranchSegment(artifactId)}`;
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
): Promise<StoredRuntimeArtifact> {
  const { repoRoot, store, manifest, submission, modelConfig, changes } = options;
  const rawBaseRef = options.baseRef ?? "HEAD";
  const resolvedBaseRef = resolveDisplayRef(repoRoot, rawBaseRef);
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

  runGit(repoRoot, ["worktree", "add", "--detach", tempWorktreeDir, rawBaseRef]);

  const scrubbedPrompt = scrubSecrets(submission.prompt);
  const baselinePreviewDir = store.baselinePreviewDir(artifactId);
  let createdArtifactDir = false;

  try {
    // 1. Capture Before (Baseline) preview on the unmodified detached baseRef worktree BEFORE applying patches.
    const plannedTouchedFiles = Array.from(new Set(changes.map((c) => c.path)));
    const baselineCtx: PreviewBuildContext = {
      artifactId,
      worktreeDir: tempWorktreeDir,
      previewDir: baselinePreviewDir,
      manifest,
      touchedFiles: plannedTouchedFiles,
      patchDiff: "",
      prompt: scrubbedPrompt,
    };
    if (options.previewBuilder) {
      fs.mkdirSync(baselinePreviewDir, { recursive: true });
      createdArtifactDir = true;
      await options.previewBuilder(baselineCtx);
    } else if (manifest.previewDir) {
      const realWorktree = fs.realpathSync(tempWorktreeDir);
      const srcPreview = path.resolve(realWorktree, manifest.previewDir);
      if (
        fs.existsSync(srcPreview) &&
        !fs.lstatSync(srcPreview).isSymbolicLink() &&
        fs.realpathSync(srcPreview).startsWith(`${realWorktree}${path.sep}`)
      ) {
        fs.mkdirSync(baselinePreviewDir, { recursive: true });
        createdArtifactDir = true;
        fs.cpSync(srcPreview, baselinePreviewDir, {
          recursive: true,
          filter: (src) => !fs.lstatSync(src).isSymbolicLink(),
        });
      }
    }

    // 1b. When iterating on an existing baseArtifactId, apply basePatchDiff onto the detached worktree
    // AFTER capturing baseline-preview so Before vs. After compares clean baseRef vs. cumulative prototype.
    const baseTouchedPaths =
      options.basePatchDiff && options.basePatchDiff.trim().length > 0
        ? applyBasePatchToWorktree(tempWorktreeDir, options.basePatchDiff, manifest)
        : [];

    const touchedFilesSet = new Set<string>(baseTouchedPaths);
    const intentToAddFilesSet = new Set<string>(baseTouchedPaths);
    for (const change of changes) {
      const targetAbs = assertSafeWorktreeTarget(tempWorktreeDir, change.path);

      if (change.action === "delete") {
        if (fs.existsSync(targetAbs)) {
          fs.unlinkSync(targetAbs);
        }
      } else if (change.action === "replace") {
        if (!fs.existsSync(targetAbs)) {
          throw new VerificationFailedError(
            `Cannot apply replace change to "${change.path}": target file does not exist.`,
          );
        }
        if (
          typeof change.search !== "string" ||
          change.search.length === 0 ||
          typeof change.replace !== "string"
        ) {
          throw new VerificationFailedError(
            `Invalid replace change for "${change.path}": non-empty "search" and string "replace" are required.`,
          );
        }
        const existing = fs.readFileSync(targetAbs, "utf8");
        const replaced = applyResilientReplace(existing, change.search, change.replace);
        if (!replaced.ok) {
          const detail =
            replaced.reason === "ambiguous"
              ? `Replace search snippet matched ${replaced.matchCount} locations in "${change.path}" after whitespace normalization; include more surrounding lines for a unique match.\nFirst matching excerpt (lines ${replaced.startLine}-${replaced.endLine} — copy exact lines verbatim into "search"):\n${replaced.excerpt}`
              : `Replace search snippet not found in "${change.path}".\nClosest match (lines ${replaced.startLine}-${replaced.endLine} — copy exact lines verbatim into "search"):\n${replaced.excerpt}`;
          throw new VerificationFailedError(detail);
        }
        fs.writeFileSync(targetAbs, replaced.updated, "utf8");
        intentToAddFilesSet.add(change.path);
      } else {
        fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
        fs.writeFileSync(targetAbs, change.content ?? "", "utf8");
        intentToAddFilesSet.add(change.path);
      }
      touchedFilesSet.add(change.path);
    }

    const touchedFiles = Array.from(touchedFilesSet);
    const intentToAddFiles = Array.from(intentToAddFilesSet).filter((relPath) =>
      fs.existsSync(assertSafeWorktreeTarget(tempWorktreeDir, relPath)),
    );

    // Run optional compile/verify gate BEFORE writing candidate preview or artifact files.
    if (options.verifyWorktree) {
      let verification: VerifyWorktreeResult;
      try {
        verification = await options.verifyWorktree({
          worktreeDir: tempWorktreeDir,
          changedFiles: touchedFiles,
          manifest,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new VerificationFailedError(`Worktree verification error: ${msg}`);
      }
      if (!verification.ok) {
        throw new VerificationFailedError(
          verification.error?.trim() || "Worktree verification failed.",
        );
      }
    }

    // Track newly created files with intent-to-add so `git diff HEAD` captures them cleanly.
    if (intentToAddFiles.length > 0) {
      runGit(tempWorktreeDir, ["add", "-N", "--", ...intentToAddFiles]);
    }
    const patchDiff = runGit(tempWorktreeDir, ["diff", "HEAD", "--", ...touchedFiles]);
    if (patchDiff.trim().length === 0) {
      throw new VerificationFailedError("Patch produced no file changes (no-op diff).");
    }

    // Evaluate generated feature tests synchronously against the patched worktree.
    const hasModelTests = Boolean(options.generatedTests && options.generatedTests.length > 0);
    const featureTestsToRun = hasModelTests
      ? options.generatedTests!
      : deriveFallbackFeatureTests(changes, patchDiff);
    const evaluatedTests = evaluateGeneratedFeatureTests(
      tempWorktreeDir,
      manifest,
      featureTestsToRun,
      hasModelTests ? "model" : "fallback",
    );
    const failedTests = evaluatedTests.filter((t) => !t.passed);
    if (failedTests.length > 0) {
      const details = failedTests
        .map((t) => `${t.name}: ${t.reason ?? "Assertion failed"}`)
        .join("; ");
      throw new VerificationFailedError(
        `Generated feature tests failed (${failedTests.length}/${evaluatedTests.length}): ${details}`,
      );
    }

    const now = new Date().toISOString();
    const previewDir = store.previewDir(artifactId);
    fs.mkdirSync(previewDir, { recursive: true });
    createdArtifactDir = true;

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

    if (!fs.existsSync(path.join(baselinePreviewDir, "index.html"))) {
      fs.mkdirSync(baselinePreviewDir, { recursive: true });
      fs.writeFileSync(
        path.join(baselinePreviewDir, "index.html"),
        defaultBaselinePreviewHtml(baselineCtx, resolvedBaseRef),
        "utf8",
      );
    }

    const artifact: StoredRuntimeArtifact = {
      id: artifactId,
      featureId: manifest.featureId,
      status: "pending_review",
      createdAt: now,
      updatedAt: now,
      baseRef: resolvedBaseRef,
      prompt: scrubbedPrompt,
      context: scrubFeedbackContext(submission.context),
      provider: modelConfig.provider,
      model: modelConfig.model,
      mode: modelConfig.mode,
      touchedFiles,
      patchPath: store.patchPath(artifactId),
      previewPath: previewDir,
      ...(options.summary && options.summary.trim().length > 0
        ? { changeSummary: scrubSecrets(options.summary.trim()) }
        : {}),
    };

    const saved = store.saveArtifact(artifact, patchDiff);
    const testReport: ArtifactTestReport = {
      generatedTests: evaluatedTests,
      inlinePassed: true,
      passedCount: evaluatedTests.length,
      totalCount: evaluatedTests.length,
      backgroundStatus: options.hasBackgroundTestRunner ? "pending" : "skipped",
      backgroundSummary: options.hasBackgroundTestRunner
        ? "Queued for background verification."
        : "No background test runner configured.",
      updatedAt: now,
    };
    store.saveTestReport(artifactId, testReport);
    return saved;
  } catch (err) {
    if (createdArtifactDir) {
      try {
        fs.rmSync(store.artifactDir(artifactId), { recursive: true, force: true });
      } catch {
        // Best-effort cleanup so 0 artifacts remain on failure.
      }
    }
    throw err;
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
export function promoteArtifactToLocalBranch(
  options: PromoteArtifactOptions,
): StoredRuntimeArtifact {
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

  const branchName = buildArtifactBranchName(artifact.featureId, artifact.id);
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

    const scrubbedFirstLine = scrubSecrets(artifact.prompt).split(/\r?\n/)[0]?.trim() || "refinement update";
    const commitSubject = `feat(${artifact.featureId}): ${formatConventionalPrSubject(scrubbedFirstLine, 72)}`;
    const resolvedBaseRef = resolveDisplayRef(repoRoot, targetRef);
    const storedConversation = store.readConversation(artifact.id);
    const encodedConversation = encodeConversationTrailer(storedConversation?.turns);
    const trailerLines = [
      `Feedback-Artifact-Id: ${artifact.id}`,
      `Feedback-Feature-Id: ${artifact.featureId}`,
      `Feedback-Base-Ref: ${resolvedBaseRef}`,
      `Feedback-Prompt: ${toSingleLineTrailer(artifact.prompt)}`,
      ...(artifact.changeSummary
        ? [`Feedback-Summary: ${toSingleLineTrailer(artifact.changeSummary)}`]
        : []),
      `Feedback-Model: ${scrubSecrets(`${artifact.provider}/${artifact.model} (${artifact.mode})`)}`,
      ...(encodedConversation ? [`Feedback-Conversation-B64: ${encodedConversation}`] : []),
      "Co-authored-by: EXP-006 Feedback Runtime <exp-006-runtime@local>",
    ];
    const commitMessage = `${commitSubject}\n\n${trailerLines.join("\n")}`;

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
      commitMessage,
    ]);

    return store.updateStatus(artifactId, "promoted", { promotedBranch: branchName });
  } finally {
    removeWorktreeQuietly(repoRoot, tempWorktreeDir);
  }
}

/**
 * Non-mutating live mergeability check:
 * Runs `git apply --check` in an isolated detached temp worktree at `targetRef`
 * (never mutating the main worktree) and cleans up immediately.
 */
export function checkArtifactMergeability(
  options: CheckArtifactMergeabilityOptions,
): ArtifactMergeability {
  const { repoRoot, store, artifactId } = options;
  const rawTargetRef = options.targetRef ?? "HEAD";
  const targetRef = resolveDisplayRef(repoRoot, rawTargetRef);
  const artifact = store.getArtifact(artifactId);
  if (!artifact) {
    return {
      mergeable: false,
      targetRef,
      branchName: "",
      reason: `Artifact "${artifactId}" not found.`,
    };
  }

  const branchName =
    artifact.promotedBranch ?? buildArtifactBranchName(artifact.featureId, artifact.id);

  if (artifact.status === "rejected") {
    return {
      mergeable: false,
      targetRef,
      branchName,
      reason: `Artifact "${artifactId}" was rejected.`,
    };
  }

  const patchFile = store.patchPath(artifactId);
  if (!fs.existsSync(patchFile)) {
    return {
      mergeable: false,
      targetRef,
      branchName,
      reason: `Patch file missing for artifact "${artifactId}".`,
    };
  }

  const patchContents = fs.readFileSync(patchFile, "utf8");
  if (patchContents.trim().length === 0) {
    return {
      mergeable: false,
      targetRef,
      branchName,
      reason: `Patch diff for artifact "${artifactId}" is empty.`,
    };
  }

  if (artifact.status === "pending_review") {
    try {
      runGit(repoRoot, ["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`]);
      return {
        mergeable: false,
        targetRef,
        branchName,
        reason: `Local branch "${branchName}" already exists; refusing to overwrite.`,
      };
    } catch {
      // Branch does not exist yet — safe to create on promote.
    }
  }

  const tempWorktreeDir = path.join(
    os.tmpdir(),
    `exp-feedback-check-${artifactId}-${crypto.randomBytes(3).toString("hex")}`,
  );

  try {
    runGit(repoRoot, ["worktree", "add", "--detach", tempWorktreeDir, rawTargetRef]);
    runGit(tempWorktreeDir, ["apply", "--check", patchFile]);
    return {
      mergeable: true,
      targetRef,
      branchName,
    };
  } catch (err) {
    return {
      mergeable: false,
      targetRef,
      branchName,
      reason: formatGitError(err),
    };
  } finally {
    removeWorktreeQuietly(repoRoot, tempWorktreeDir);
  }
}

const SAFE_GIT_REMOTE_RE = /^[a-zA-Z0-9._-]+$/;
const GITHUB_HTTPS_REMOTE_RE =
  /^https:\/\/(?:[^/@\s]+@)?github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?\/?$/i;
const GITHUB_SCP_REMOTE_RE =
  /^git@github\.com:([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?\/?$/i;
const GITHUB_SSH_REMOTE_RE =
  /^ssh:\/\/git@github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?\/?$/i;

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function parseGithubRepoUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  const match =
    GITHUB_HTTPS_REMOTE_RE.exec(trimmed) ??
    GITHUB_SCP_REMOTE_RE.exec(trimmed) ??
    GITHUB_SSH_REMOTE_RE.exec(trimmed);
  if (!match) {
    return null;
  }
  const owner = match[1];
  const repo = match[2];
  if (!owner || !repo || owner === "." || owner === ".." || repo === "." || repo === "..") {
    return null;
  }
  return `${owner}/${repo}`;
}

/**
 * Resolves `"owner/repo"` from `git remote get-url <remote>` when the remote points to GitHub
 * (HTTPS, SCP-style SSH, or `ssh://` URLs). Returns `null` when the remote is missing or non-GitHub.
 */
export function resolveGithubRepoFromRemote(repoRoot: string, remote = "origin"): string | null {
  const safeRemote = sanitizeGitRemoteName(remote);
  let remoteUrl: string;
  try {
    remoteUrl = runGit(repoRoot, ["remote", "get-url", safeRemote]).trim();
  } catch {
    return null;
  }
  if (!remoteUrl) {
    return null;
  }
  return parseGithubRepoUrl(remoteUrl);
}

/**
 * Checks whether `refs/remotes/<remote>/<branch>` exists locally.
 */
export function remoteBranchExists(repoRoot: string, remote: string, branch: string): boolean {
  const safeRemote = sanitizeGitRemoteName(remote);
  const candidate = branch.trim();
  if (
    candidate.length === 0 ||
    candidate === "HEAD" ||
    candidate.startsWith("-") ||
    /\s/.test(candidate) ||
    candidate.includes("..")
  ) {
    return false;
  }
  try {
    runGit(repoRoot, ["show-ref", "--verify", "--quiet", `refs/remotes/${safeRemote}/${candidate}`]);
    return true;
  } catch {
    return false;
  }
}

export function scrubTokenAndSecrets(text: string, token?: string): string {
  let output = text;
  if (token && token.trim().length > 0) {
    output = output.split(token.trim()).join("[REDACTED]");
  }
  return scrubSecrets(output);
}

export function assertSafeRefineBranchName(branchName: string): void {
  if (
    !branchName.startsWith("refine/") ||
    branchName === "main" ||
    branchName === "master" ||
    /\s/.test(branchName)
  ) {
    throw new PromoteConflictError(
      `Refusing to push non-refine branch "${branchName}". Only refine/* branches may be pushed.`,
    );
  }
}

export function sanitizeGitRemoteName(remote?: string): string {
  const candidate = (remote ?? "origin").trim() || "origin";
  if (!SAFE_GIT_REMOTE_RE.test(candidate)) {
    throw new PromoteConflictError(`Invalid git remote name "${candidate}".`);
  }
  return candidate;
}

export function buildGitPushCommand(branchName: string, remote = "origin"): string {
  assertSafeRefineBranchName(branchName);
  const safeRemote = sanitizeGitRemoteName(remote);
  return `git push -u ${safeRemote} ${branchName}`;
}

function summarizePrBodyForCli(prPayload: ArtifactPrPayload): string {
  const scrubbedBody = scrubSecrets(prPayload.body);
  const summaryMatch = scrubbedBody.match(/^- \*\*Change Summary:\*\*\s*(.+)$/m);
  const guestMatch = scrubbedBody.match(/^- \*\*Guest Mode Preview Link:\*\*\s*(\S+)$/m);
  const reviewMatch = scrubbedBody.match(/^- \*\*Side-by-Side Triage Review:\*\*\s*(\S+)$/m);

  const parts: string[] = [];
  if (summaryMatch?.[1]) {
    parts.push(summaryMatch[1].replace(/\s+/g, " ").trim());
  } else {
    const collapsed = scrubbedBody.replace(/\s+/g, " ").trim();
    if (collapsed.length > 0) {
      parts.push(truncateOnWordBoundary(collapsed, 200));
    }
  }
  if (guestMatch?.[1]) {
    parts.push(`Guest Mode: ${guestMatch[1].trim()}`);
  } else if (reviewMatch?.[1]) {
    parts.push(`Review: ${reviewMatch[1].trim()}`);
  }

  const combined = parts.join(" | ").replace(/\r?\n/g, " ").trim();
  const fallback = scrubSecrets(prPayload.title).replace(/\s+/g, " ").trim() || "Refinement update";
  return truncateOnWordBoundary(combined || fallback, 280);
}

export function buildGhPrCommand(prPayload: ArtifactPrPayload, repo?: string): string {
  assertSafeRefineBranchName(prPayload.branchName);
  const singleLineTitle = scrubSecrets(prPayload.title).replace(/\s+/g, " ").trim();
  const singleLineBody = summarizePrBodyForCli(prPayload);
  const parts = [
    "gh pr create",
    ...(repo && repo.trim().length > 0 ? [`--repo ${shellQuote(repo.trim())}`] : []),
    `--base ${shellQuote(prPayload.baseRef)}`,
    `--head ${shellQuote(prPayload.branchName)}`,
    `--title ${shellQuote(singleLineTitle)}`,
    `--body ${shellQuote(singleLineBody)}`,
  ];
  return parts.join(" ");
}

/**
 * Safely pushes a local `refine/*` branch to the configured git remote.
 * Never pushes `main`/`master` and never uses `--force`.
 */
export function pushArtifactBranchToRemote(ctx: PushBranchContext): void {
  assertSafeRefineBranchName(ctx.branchName);
  const remote = sanitizeGitRemoteName(ctx.remote);
  try {
    runGit(ctx.repoRoot, ["push", "-u", remote, ctx.branchName]);
  } catch (err) {
    throw new GithubPrError(`Failed to push branch "${ctx.branchName}": ${formatGitError(err)}`, 502);
  }
}

/**
 * Builds a ready-to-open Pull Request payload (title, branch, baseRef, mergeable flag,
 * and scrubbed Markdown body with Chat Explanation, Guest Mode launch link,
 * Before/After preview links, generated tests, and verify-gate status).
 */
export function buildPrPayload(
  artifact: StoredRuntimeArtifact,
  mergeability: ArtifactMergeability,
  patchDiff: string,
  manifest?: FeatureManifest,
  options?: BuildPrPayloadOptions,
): ArtifactPrPayload {
  const scrubbedPrompt = scrubSecrets(artifact.prompt).trim();
  const firstLine = scrubbedPrompt.split(/\r?\n/)[0]?.trim() || "refinement update";
  const shortSummary = formatConventionalPrSubject(firstLine, 72);
  const title = `feat(${artifact.featureId}): ${shortSummary}`;
  const encodedId = encodeURIComponent(artifact.id);
  const diffBytes = Buffer.byteLength(patchDiff, "utf8");
  const uniqueTouchedFiles = Array.from(new Set(artifact.touchedFiles));
  const effectiveBaseRef =
    options?.baseRefOverride?.trim() ||
    (artifact.baseRef === "HEAD" ? mergeability.targetRef : artifact.baseRef);
  const hasPublicOrigin = isPublicRoutableOrigin(options?.publicOrigin);
  const originPrefix =
    hasPublicOrigin && options?.publicOrigin
      ? options.publicOrigin.trim().replace(/\/+$/, "")
      : "";
  const changeSummary = scrubSecrets(options?.changeSummary ?? artifact.changeSummary ?? "").trim();
  const effectiveChangeSummary =
    changeSummary.length > 0
      ? changeSummary
      : `Applied candidate refinement patch across ${uniqueTouchedFiles.length} file${uniqueTouchedFiles.length === 1 ? "" : "s"} (${diffBytes} bytes) for \`${artifact.featureId}\`.`;
  const changedFilesSection =
    uniqueTouchedFiles.length > 0
      ? uniqueTouchedFiles.map((filePath) => `- \`${filePath}\``).join("\n")
      : "- _(none)_";
  const manifestScopeLines = [
    `- **Feature ID:** \`${artifact.featureId}\``,
    ...(manifest?.name ? [`- **Feature Name:** ${manifest.name}`] : []),
    ...(manifest?.allowedGlobs && manifest.allowedGlobs.length > 0
      ? [`- **Allowed Globs:** ${manifest.allowedGlobs.map((g) => `\`${g}\``).join(", ")}`]
      : []),
  ];
  const mergeStatusLine = mergeability.mergeable
    ? `- **Mergeability:** Mergeable ✓ against \`${effectiveBaseRef}\``
    : `- **Mergeability:** Merge Conflict ✗ against \`${effectiveBaseRef}\`${mergeability.reason ? ` (${scrubSecrets(mergeability.reason)})` : ""}`;

  const guestModeSection = hasPublicOrigin
    ? [
        `## Launch in Guest Mode (Straight to Change)`,
        `- **Guest Mode Preview Link:** ${originPrefix}/evals?guest_preview=${encodedId}`,
        `- **Start Guest Container Locally:**`,
        "```bash",
        `gh pr checkout ${mergeability.branchName}`,
        `./apps/pocket-chef-api/scripts/guest-pr-preview.sh`,
        "```",
      ]
    : [
        `## Launch in Guest Mode (Containerized Review — Straight to Change)`,
        `- **Hosted CI Preview (Company Deployment):** \`PR Preview · Pocket Chef Guest\` deploys a zero-traffic Cloud Run \`pr-<number>\` preview container and posts the live HTTPS Guest Mode URL + \`/__feedback/review\` link in a sticky PR comment when WIF secrets are configured.`,
        `- **Self-Contained Local Container (Before/After + PR Chat Included):**`,
        "```bash",
        `gh pr checkout ${mergeability.branchName}`,
        `./apps/pocket-chef-api/scripts/guest-pr-preview.sh`,
        `# Open http://localhost:8787/ — auto-loads this PR's live change, Refine chat explanation, and /__feedback/review Before/After diff`,
        "```",
      ];

  const previewLinksSection = hasPublicOrigin
    ? [
        `## Before / After Test Deploy Previews`,
        `- **Previous Test Deploy (Baseline):** ${originPrefix}/__feedback/artifacts/${encodedId}/baseline-preview/index.html`,
        `- **Updated Test Deploy (Candidate):** ${originPrefix}/__feedback/artifacts/${encodedId}/preview/index.html`,
        `- **Side-by-Side Triage Review:** ${originPrefix}/__feedback/review?id=${encodedId}`,
      ]
    : [
        `## Before / After Test Deploy Previews`,
        `- Local loopback URLs (\`127.0.0.1\` / \`localhost\`) are omitted because contributor machines are unreachable from GitHub. Reviewers inspect live Before (\`base\`) vs After (\`head\`) inside the containerized Guest Mode preview above (\`/__feedback/review\`).`,
      ];

  const testReport = options?.testReport ?? null;
  const testReportSection = testReport
    ? [
        ``,
        `## Generated Feature Tests`,
        `- **Inline Assertions:** ${testReport.passedCount}/${testReport.totalCount} ${testReport.inlinePassed ? "passed ✓" : "failed ✗"}`,
        ...testReport.generatedTests.map(
          (t) =>
            `  - ${t.passed ? "✓" : "✗"} ${scrubSecrets(t.name)} (\`${t.targetFile}\`, ${t.source})`,
        ),
        `- **Background Test Status:** \`${testReport.backgroundStatus}\`${testReport.backgroundSummary ? ` — ${scrubSecrets(testReport.backgroundSummary)}` : ""}`,
      ]
    : [];

  const body = [
    `## Chat Explanation`,
    ``,
    `- **User Prompt:** ${scrubbedPrompt}`,
    `- **Change Summary:** ${effectiveChangeSummary}`,
    `- **Changed Files (${uniqueTouchedFiles.length} file${uniqueTouchedFiles.length === 1 ? "" : "s"}, ${diffBytes} bytes):**`,
    ...uniqueTouchedFiles.map((filePath) => `  - \`${filePath}\``),
    ``,
    ...guestModeSection,
    ``,
    `## FeatureManifest Scope`,
    ...manifestScopeLines,
    ``,
    `## Changed Files (${uniqueTouchedFiles.length} file${uniqueTouchedFiles.length === 1 ? "" : "s"}, ${diffBytes} bytes)`,
    changedFilesSection,
    ``,
    ...previewLinksSection,
    ...testReportSection,
    ``,
    `## Verification & Merge Gate`,
    `- **Compile / Fence Gate:** Verified ✓ (FeatureManifest path fence & worktree verification passed)`,
    mergeStatusLine,
    `- **Candidate Branch:** \`${mergeability.branchName}\``,
    `- **Base Ref:** \`${effectiveBaseRef}\``,
    `- **Model:** \`${artifact.provider}/${artifact.model}\` (${artifact.mode})`,
    ``,
    `Co-authored-by: EXP-006 Feedback Runtime <exp-006-runtime@local>`,
  ].join("\n");

  return {
    title,
    branchName: mergeability.branchName,
    baseRef: effectiveBaseRef,
    mergeable: mergeability.mergeable,
    body,
  };
}
