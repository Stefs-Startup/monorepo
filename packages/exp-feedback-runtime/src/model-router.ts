import fs from "node:fs";
import path from "node:path";

import {
  scrubFeedbackContext,
  scrubSecrets,
  validatePathAgainstManifest,
  type FeatureManifest,
  type FeedbackChatTurn,
  type FeedbackContext,
  type FeedbackSubmission,
  type ModelConfig,
  type ModelProvider,
  type PatchFileChange,
} from "@cmp/exp-feedback-core";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface SourceContextFile {
  readonly path: string;
  readonly content: string;
  readonly truncated: boolean;
}

export interface ModelRouterOptions {
  readonly fetchImpl?: FetchLike;
  readonly poolCredentials?: Partial<Record<ModelProvider, string>>;
  readonly defaultTimeoutMs?: number;
  readonly repoRoot?: string;
  readonly maxFileBytes?: number;
  readonly maxTotalBytes?: number;
}

export interface GeneratedFeatureTest {
  readonly name: string;
  readonly targetFile: string;
  readonly contains?: string;
  readonly notContains?: string;
}

export interface ModelPatchPlan {
  readonly changes: readonly PatchFileChange[];
  readonly summary?: string;
  readonly tests?: readonly GeneratedFeatureTest[];
}

export class ModelRouterError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(scrubSecrets(message));
    this.name = "ModelRouterError";
    this.statusCode = statusCode;
  }
}

export const DEFAULT_MAX_FILE_BYTES = 16 * 1024;
export const DEFAULT_MAX_TOTAL_BYTES = 32 * 1024;
export const DEFAULT_SLICE_THRESHOLD_BYTES = 10_000;
export const OLLAMA_MAX_FILE_BYTES = 2 * 1024;
export const OLLAMA_MAX_TOTAL_BYTES = 4 * 1024;
export const OLLAMA_SLICE_THRESHOLD_BYTES = 2_000;
export const DEFAULT_MODEL_TIMEOUT_MS = 90_000;

export interface CollectFencedSourceOptions {
  readonly prompt?: string;
  readonly context?: FeedbackContext;
  readonly maxFileBytes?: number;
  readonly maxTotalBytes?: number;
  readonly sliceThresholdBytes?: number;
}

const SKIP_WALK_DIRS = new Set([".git", "node_modules", ".feedback-artifacts", "dist"]);
const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "this",
  "that",
  "into",
  "have",
  "will",
  "would",
  "could",
  "should",
  "there",
  "their",
  "about",
  "which",
  "where",
  "when",
  "what",
  "your",
  "just",
  "more",
  "some",
  "only",
  "also",
  "then",
  "than",
  "make",
  "please",
  "const",
  "return",
  "export",
  "import",
  "function",
  "async",
  "await",
  "string",
  "number",
  "boolean",
  "readonly",
  "true",
  "false",
  "null",
  "undefined",
]);

const DEFAULT_BASE_URLS: Record<ModelProvider, string> = {
  ollama: "http://127.0.0.1:11434/v1/chat/completions",
  openai: "https://api.openai.com/v1/chat/completions",
  anthropic: "https://api.anthropic.com/v1/messages",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
};

function resolveApiKey(
  config: ModelConfig,
  poolCredentials?: Partial<Record<ModelProvider, string>>,
): string | undefined {
  if (config.mode === "byok") {
    return config.apiKey?.trim() || undefined;
  }
  const fromPool = poolCredentials?.[config.provider];
  if (fromPool) {
    return fromPool;
  }
  switch (config.provider) {
    case "openai":
      return process.env.OPENAI_API_KEY;
    case "anthropic":
      return process.env.ANTHROPIC_API_KEY;
    case "gemini":
      return process.env.GEMINI_API_KEY;
    case "ollama":
      return undefined;
  }
}

function staticGlobPrefix(glob: string): string {
  const segments = glob.split("/");
  const prefix: string[] = [];
  for (const seg of segments) {
    if (seg.includes("*") || seg.includes("?")) {
      break;
    }
    prefix.push(seg);
  }
  return prefix.join("/");
}

function isSafeNonSymlinkSubpath(realRoot: string, relPosix: string): string | null {
  const resolved = path.resolve(realRoot, relPosix);
  if (resolved !== realRoot && !resolved.startsWith(`${realRoot}${path.sep}`)) {
    return null;
  }

  const segments = relPosix.split("/").filter(Boolean);
  let cursor = realRoot;
  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(cursor);
    } catch {
      return null;
    }
    if (stat.isSymbolicLink()) {
      return null;
    }
  }

  try {
    const realTarget = fs.realpathSync(resolved);
    if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${path.sep}`)) {
      return null;
    }
    return realTarget;
  } catch {
    return null;
  }
}

function walkMatchingFiles(
  realRoot: string,
  dirAbs: string,
  manifest: FeatureManifest,
  matched: Set<string>,
): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      continue;
    }
    const entryAbs = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_WALK_DIRS.has(entry.name)) {
        continue;
      }
      walkMatchingFiles(realRoot, entryAbs, manifest, matched);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }
    const relPosix = path.relative(realRoot, entryAbs).split(path.sep).join("/");
    const check = validatePathAgainstManifest(relPosix, manifest);
    if (check.allowed && check.normalizedPath) {
      matched.add(check.normalizedPath);
    }
  }
}

function isTestOrSpecFile(relPath: string): boolean {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(relPath);
}

function promptMentionsTests(prompt?: string): boolean {
  return Boolean(prompt && /\b(?:test(?:s|ing)?|spec(?:s)?)\b/i.test(prompt));
}

function splitIdentifierTokens(text: string): string[] {
  const tokens: string[] = [];
  const rawParts = text.split(/[^A-Za-z0-9_]+/).filter(Boolean);
  for (const part of rawParts) {
    const lowerFull = part.toLowerCase();
    if (lowerFull.length >= 3 && !STOP_WORDS.has(lowerFull)) {
      tokens.push(lowerFull);
    }
    const camelSplit = part
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .split(/[\s_]+/);
    for (const sub of camelSplit) {
      const lowerSub = sub.toLowerCase();
      if (lowerSub.length >= 3 && !STOP_WORDS.has(lowerSub)) {
        tokens.push(lowerSub);
      }
    }
  }
  return tokens;
}

function extractQueryTokens(prompt?: string, context?: FeedbackContext): Set<string> {
  const parts = [
    prompt ?? "",
    context?.route ?? "",
    context?.selector ?? "",
    context?.domSnippet ?? "",
    context?.featureId ?? "",
  ];
  const unique = new Set<string>();
  for (const part of parts) {
    for (const tok of splitIdentifierTokens(part)) {
      unique.add(tok);
    }
  }
  return unique;
}

function scoreCandidateFile(
  relPath: string,
  prompt: string | undefined,
  context: FeedbackContext | undefined,
  queryTokens: ReadonlySet<string>,
): number {
  const combinedText = [
    prompt ?? "",
    context?.route ?? "",
    context?.selector ?? "",
    context?.domSnippet ?? "",
  ]
    .join(" ")
    .toLowerCase();

  if (!combinedText.trim() && queryTokens.size === 0) {
    return 0;
  }

  const lowerPath = relPath.toLowerCase();
  const basename = path.posix.basename(lowerPath);
  const stem = basename.replace(/\.[^.]+$/, "");
  const pathTokens = new Set(splitIdentifierTokens(lowerPath));

  let score = 0;
  if (combinedText.includes(lowerPath) || combinedText.includes(basename)) {
    score += 100;
  }
  if (stem.length >= 3 && (combinedText.includes(stem) || queryTokens.has(stem))) {
    score += 40;
  }

  for (const token of queryTokens) {
    if (pathTokens.has(token) || (token.length >= 4 && lowerPath.includes(token))) {
      score += 5;
    }
  }

  return score;
}

interface LineWindow {
  start: number;
  end: number;
}

function mergeWindows(windows: readonly LineWindow[]): LineWindow[] {
  if (windows.length === 0) {
    return [];
  }
  const sorted = [...windows].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: LineWindow[] = [{ start: sorted[0].start, end: sorted[0].end }];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const prev = merged[merged.length - 1];
    if (cur.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, cur.end);
    } else {
      merged.push({ start: cur.start, end: cur.end });
    }
  }
  return merged;
}

function boundSingleLine(line: string, maxLineBytes: number): string {
  if (Buffer.byteLength(line, "utf8") <= maxLineBytes) {
    return line;
  }
  const suffix = " /* ... truncated long line ... */";
  const targetBytes = Math.max(32, maxLineBytes - Buffer.byteLength(suffix, "utf8"));
  const buf = Buffer.from(line, "utf8");
  const head = buf.subarray(0, targetBytes).toString("utf8");
  return `${head}${suffix}`;
}

function renderLineWindows(
  lines: readonly string[],
  windows: readonly LineWindow[],
  maxLineBytes: number,
): string {
  const merged = mergeWindows(windows);
  const out: string[] = [];
  let lastIncluded = -1;

  for (const win of merged) {
    if (win.start > lastIncluded + 1) {
      const omitStart = lastIncluded + 2;
      const omitEnd = win.start;
      out.push(`// ... lines ${omitStart}-${omitEnd} omitted ...`);
    }
    for (let i = win.start; i <= win.end && i < lines.length; i++) {
      out.push(boundSingleLine(lines[i], maxLineBytes));
    }
    lastIncluded = win.end;
  }

  if (lastIncluded < lines.length - 1) {
    out.push(`// ... lines ${lastIncluded + 2}-${lines.length} omitted ...`);
  }

  return out.join("\n");
}

function truncateUtf8HeadTail(text: string, capBytes: number): string {
  const totalBytes = Buffer.byteLength(text, "utf8");
  if (totalBytes <= capBytes) {
    return text;
  }
  const marker = "\n// ... middle omitted ...\n";
  const markerBytes = Buffer.byteLength(marker, "utf8");
  if (capBytes <= markerBytes + 32) {
    return Buffer.from(text, "utf8").subarray(0, capBytes).toString("utf8");
  }
  const budget = capBytes - markerBytes;
  const headBytes = Math.floor(budget / 2);
  const tailBytes = budget - headBytes;
  const buf = Buffer.from(text, "utf8");
  const head = buf.subarray(0, headBytes).toString("utf8");
  const tail = buf.subarray(buf.byteLength - tailBytes).toString("utf8");
  return `${head}${marker}${tail}`;
}

function sliceLargeSourceFile(
  fullText: string,
  capBytes: number,
  queryTokens: ReadonlySet<string>,
): { content: string; truncated: boolean } {
  const lines = fullText.split(/\r?\n/);
  const maxLineBytes = Math.max(128, Math.min(1024, Math.floor(capBytes / 4)));
  const topEnd = Math.min(lines.length - 1, 19);

  // Filter out overly noisy keywords that match > 50% of lines in large files.
  const activeKeywords: string[] = [];
  for (const token of queryTokens) {
    let hitCount = 0;
    for (const line of lines) {
      if (line.toLowerCase().includes(token)) {
        hitCount += 1;
      }
    }
    if (hitCount > 0 && (lines.length <= 40 || hitCount <= Math.ceil(lines.length * 0.5))) {
      activeKeywords.push(token);
    }
  }

  const scoredHits: Array<{ lineIdx: number; score: number }> = [];
  if (activeKeywords.length > 0) {
    for (let i = 0; i < lines.length; i++) {
      const lower = lines[i].toLowerCase();
      let score = 0;
      for (const kw of activeKeywords) {
        if (lower.includes(kw)) {
          score += 1;
        }
      }
      if (score > 0) {
        scoredHits.push({ lineIdx: i, score });
      }
    }
  }

  if (scoredHits.length > 0) {
    // Try full ±45 window first, then shrink radius / prioritize top hits if over capBytes.
    for (const radius of [45, 25, 12, 5]) {
      const windows: LineWindow[] = [{ start: 0, end: topEnd }];
      for (const hit of scoredHits) {
        windows.push({
          start: Math.max(0, hit.lineIdx - radius),
          end: Math.min(lines.length - 1, hit.lineIdx + radius),
        });
      }
      const rendered = renderLineWindows(lines, windows, maxLineBytes);
      if (Buffer.byteLength(rendered, "utf8") <= capBytes) {
        return { content: rendered, truncated: rendered !== fullText };
      }
    }

    // Still over cap: greedily add highest-scoring hit windows (radius ±15) around imports.
    const rankedHits = [...scoredHits].sort(
      (a, b) => b.score - a.score || b.lineIdx - a.lineIdx,
    );
    const chosen: LineWindow[] = [{ start: 0, end: Math.min(topEnd, 9) }];
    for (const hit of rankedHits) {
      const candidate: LineWindow[] = [
        ...chosen,
        {
          start: Math.max(0, hit.lineIdx - 15),
          end: Math.min(lines.length - 1, hit.lineIdx + 15),
        },
      ];
      const rendered = renderLineWindows(lines, candidate, maxLineBytes);
      if (Buffer.byteLength(rendered, "utf8") <= capBytes) {
        chosen.push({
          start: Math.max(0, hit.lineIdx - 15),
          end: Math.min(lines.length - 1, hit.lineIdx + 15),
        });
      }
    }
    const finalRendered = renderLineWindows(lines, chosen, maxLineBytes);
    const bounded =
      Buffer.byteLength(finalRendered, "utf8") <= capBytes
        ? finalRendered
        : truncateUtf8HeadTail(finalRendered, capBytes);
    return { content: bounded, truncated: true };
  }

  // No keyword hits: include head + tail halves so top exports and bottom renderers are visible.
  if (lines.length >= 6) {
    const marker = "\n// ... lines omitted ...\n";
    const halfBudget = Math.max(64, Math.floor((capBytes - Buffer.byteLength(marker, "utf8")) / 2));

    let headEnd = -1;
    let headBytes = 0;
    for (let i = 0; i < lines.length; i++) {
      const boundedLine = boundSingleLine(lines[i], maxLineBytes);
      const lineBytes = Buffer.byteLength(boundedLine, "utf8") + 1;
      if (headBytes + lineBytes > halfBudget && headEnd >= 0) {
        break;
      }
      headBytes += lineBytes;
      headEnd = i;
    }

    let tailStart = lines.length;
    let tailBytes = 0;
    for (let i = lines.length - 1; i > headEnd; i--) {
      const boundedLine = boundSingleLine(lines[i], maxLineBytes);
      const lineBytes = Buffer.byteLength(boundedLine, "utf8") + 1;
      if (tailBytes + lineBytes > halfBudget && tailStart < lines.length) {
        break;
      }
      tailBytes += lineBytes;
      tailStart = i;
    }

    const windows: LineWindow[] = [];
    if (headEnd >= 0) {
      windows.push({ start: 0, end: headEnd });
    }
    if (tailStart < lines.length) {
      windows.push({ start: tailStart, end: lines.length - 1 });
    }
    const rendered = renderLineWindows(lines, windows, maxLineBytes);
    const bounded =
      Buffer.byteLength(rendered, "utf8") <= capBytes
        ? rendered
        : truncateUtf8HeadTail(rendered, capBytes);
    return { content: bounded, truncated: bounded !== fullText };
  }

  const bounded = truncateUtf8HeadTail(fullText, capBytes);
  return { content: bounded, truncated: bounded !== fullText };
}

/**
 * Reads repository files matching `manifest.allowedGlobs` from `repoRoot`,
 * enforcing zero path traversal / symlink escapes, prompt-aware relevance ranking,
 * targeted line-window slicing for large files, strict per-file and total byte caps,
 * and secret scrubbing before inclusion in an LLM prompt.
 */
export function collectFencedSourceFiles(
  repoRoot: string,
  manifest: FeatureManifest,
  optionsOrMaxFileBytes: CollectFencedSourceOptions | number = {},
  legacyMaxTotalBytes?: number,
): SourceContextFile[] {
  if (!repoRoot || !fs.existsSync(repoRoot)) {
    return [];
  }

  const opts: CollectFencedSourceOptions =
    typeof optionsOrMaxFileBytes === "number"
      ? {
          maxFileBytes: optionsOrMaxFileBytes,
          ...(legacyMaxTotalBytes !== undefined ? { maxTotalBytes: legacyMaxTotalBytes } : {}),
        }
      : optionsOrMaxFileBytes;

  const maxFileBytes = opts.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxTotalBytes = opts.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const sliceThresholdBytes =
    opts.sliceThresholdBytes ??
    (maxFileBytes <= OLLAMA_MAX_FILE_BYTES
      ? OLLAMA_SLICE_THRESHOLD_BYTES
      : DEFAULT_SLICE_THRESHOLD_BYTES);

  let realRoot: string;
  try {
    realRoot = fs.realpathSync(repoRoot);
  } catch {
    return [];
  }

  const matchedRelPaths = new Set<string>();
  for (const glob of manifest.allowedGlobs) {
    if (!glob || glob.includes("..") || glob.startsWith("/") || glob.includes("\\")) {
      continue;
    }
    const hasWildcard = glob.includes("*") || glob.includes("?");
    if (!hasWildcard) {
      const check = validatePathAgainstManifest(glob, manifest);
      if (check.allowed && check.normalizedPath) {
        const safeAbs = isSafeNonSymlinkSubpath(realRoot, check.normalizedPath);
        if (safeAbs) {
          try {
            if (fs.statSync(safeAbs).isFile()) {
              matchedRelPaths.add(check.normalizedPath);
            }
          } catch {
            // Skip unreadable entry.
          }
        }
      }
      continue;
    }

    const prefix = staticGlobPrefix(glob);
    const startAbs = prefix ? isSafeNonSymlinkSubpath(realRoot, prefix) : realRoot;
    if (!startAbs) {
      continue;
    }
    try {
      const stat = fs.statSync(startAbs);
      if (stat.isDirectory()) {
        walkMatchingFiles(realRoot, startAbs, manifest, matchedRelPaths);
      } else if (stat.isFile()) {
        const relPosix = path.relative(realRoot, startAbs).split(path.sep).join("/");
        const check = validatePathAgainstManifest(relPosix, manifest);
        if (check.allowed && check.normalizedPath) {
          matchedRelPaths.add(check.normalizedPath);
        }
      }
    } catch {
      // Skip unreadable prefix.
    }
  }

  const includeTestFiles = promptMentionsTests(opts.prompt);
  const queryTokens = extractQueryTokens(opts.prompt, opts.context);
  const candidatePaths = Array.from(matchedRelPaths).filter(
    (relPath) => includeTestFiles || !isTestOrSpecFile(relPath),
  );

  const scoredPaths = candidatePaths
    .map((relPath) => ({
      relPath,
      score: scoreCandidateFile(relPath, opts.prompt, opts.context, queryTokens),
    }))
    .sort((a, b) => b.score - a.score || a.relPath.localeCompare(b.relPath));

  const files: SourceContextFile[] = [];
  let totalBytes = 0;

  for (const { relPath } of scoredPaths) {
    const remaining = maxTotalBytes - totalBytes;
    if (remaining <= 0) {
      break;
    }
    const check = validatePathAgainstManifest(relPath, manifest);
    if (!check.allowed || !check.normalizedPath) {
      continue;
    }
    const safeAbs = isSafeNonSymlinkSubpath(realRoot, check.normalizedPath);
    if (!safeAbs) {
      continue;
    }

    let rawBuffer: Buffer;
    try {
      rawBuffer = fs.readFileSync(safeAbs);
    } catch {
      continue;
    }

    const cap = Math.min(maxFileBytes, remaining);
    const scrubbedFull = scrubSecrets(rawBuffer.toString("utf8"));
    const fullBytes = Buffer.byteLength(scrubbedFull, "utf8");

    let finalContent: string;
    let truncated: boolean;

    if (fullBytes > sliceThresholdBytes || fullBytes > cap) {
      const sliced = sliceLargeSourceFile(scrubbedFull, cap, queryTokens);
      finalContent = sliced.content;
      truncated = sliced.truncated;
    } else {
      finalContent = scrubbedFull;
      truncated = false;
    }

    const finalBytes = Buffer.byteLength(finalContent, "utf8");
    if (finalBytes > remaining) {
      finalContent = truncateUtf8HeadTail(finalContent, remaining);
      truncated = true;
    }

    totalBytes += Buffer.byteLength(finalContent, "utf8");
    files.push({
      path: check.normalizedPath,
      content: finalContent,
      truncated,
    });
  }

  return files;
}

function buildSystemPrompt(manifest: FeatureManifest): string {
  return [
    "You are a scoped beta UI refinement assistant.",
    `Feature ID: ${manifest.featureId}`,
    `Allowed file globs: ${manifest.allowedGlobs.join(", ")}`,
    'Respond ONLY with a JSON object of the shape {"summary":"...","changes":[...],"tests":[{"name":"short assertion description","targetFile":"relative/path","contains":"expected text","notContains":"removed text"}]}.',
    'For edits to existing files, PREFER targeted search-and-replace entries: {"path":"relative/path","action":"replace","search":"exact existing snippet","replace":"updated snippet"} so you only emit the changed lines instead of rewriting the entire file.',
    'Also supported in changes[]: {"path":"relative/path","action":"modify|create","content":"full file content"} and {"path":"relative/path","action":"delete"}.',
    "Include 1-3 lightweight deterministic assertions in tests[] verifying substantive markup/behavior (e.g. <svg, empty-state guards, ARIA attributes) rather than generic title strings alone.",
    "Keep summary strictly accurate to the actual code emitted: never claim SVG, donut charts, or interactive features unless real <svg> or interactive markup is present in changes[].",
    "When adding visual charts or metrics to HTML dashboards, render genuine accessible inline <svg role=\"img\" aria-label=\"...\"> graphics (e.g. donut/ring + horizontal bar charts) with explicit zero/empty-state handling (never show a 50/50 split when total count is 0), and wrap redundant raw tables underneath in collapsible <details> when charts replace them.",
    "Never propose paths outside allowedGlobs.",
  ].join("\n");
}

const MAX_PROMPT_HISTORY_TURNS = 8;
const MAX_PROMPT_HISTORY_TURN_CHARS = 1_500;

function sanitizeHistoryForPrompt(
  history?: readonly FeedbackChatTurn[],
): FeedbackChatTurn[] {
  if (!history || history.length === 0) {
    return [];
  }
  const cleaned: FeedbackChatTurn[] = [];
  for (const turn of history) {
    if (!turn || (turn.role !== "user" && turn.role !== "assistant")) {
      continue;
    }
    if (typeof turn.text !== "string") {
      continue;
    }
    const scrubbed = scrubSecrets(turn.text).trim();
    if (scrubbed.length === 0) {
      continue;
    }
    cleaned.push({
      role: turn.role,
      text:
        scrubbed.length > MAX_PROMPT_HISTORY_TURN_CHARS
          ? scrubbed.slice(0, MAX_PROMPT_HISTORY_TURN_CHARS)
          : scrubbed,
    });
  }
  return cleaned.slice(-MAX_PROMPT_HISTORY_TURNS);
}

function buildUserPrompt(
  submission: FeedbackSubmission,
  sourceFiles: readonly SourceContextFile[] = [],
): string {
  const payload: Record<string, unknown> = {
    prompt: scrubSecrets(submission.prompt),
    context: scrubFeedbackContext(submission.context),
  };
  if (submission.baseArtifactId) {
    payload.baseArtifactId = submission.baseArtifactId;
  }
  const history = sanitizeHistoryForPrompt(submission.history);
  if (history.length > 0) {
    payload.history = history;
  }
  if (sourceFiles.length > 0) {
    payload.sourceFiles = sourceFiles;
  }
  return JSON.stringify(payload, null, 2);
}

function extractJsonText(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return raw.trim();
}

function parsePatchPlan(rawContent: string): ModelPatchPlan {
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonText(rawContent));
  } catch {
    throw new ModelRouterError("Model response was not valid JSON.", 502);
  }

  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { changes?: unknown }).changes)) {
    throw new ModelRouterError("Model JSON must include a changes[] array.", 502);
  }

  const rawChanges = (parsed as { changes: unknown[]; summary?: unknown }).changes;
  const changes: PatchFileChange[] = [];
  for (const item of rawChanges) {
    if (!item || typeof item !== "object") {
      throw new ModelRouterError("Invalid change entry in model response.", 502);
    }
    const rec = item as Record<string, unknown>;
    const filePath = typeof rec.path === "string" ? rec.path : "";
    const action = rec.action;
    if (
      action !== "modify" &&
      action !== "create" &&
      action !== "delete" &&
      action !== "replace"
    ) {
      throw new ModelRouterError(`Unsupported change action "${String(action)}".`, 502);
    }
    if (action === "replace") {
      if (
        typeof rec.search !== "string" ||
        rec.search.length === 0 ||
        typeof rec.replace !== "string"
      ) {
        throw new ModelRouterError(
          'Change with action "replace" must include a non-empty string "search" and a string "replace".',
          502,
        );
      }
      changes.push({
        path: filePath,
        action,
        search: rec.search,
        replace: rec.replace,
      });
      continue;
    }
    changes.push({
      path: filePath,
      action,
      ...(typeof rec.content === "string" ? { content: rec.content } : {}),
    });
  }

  const summary =
    typeof (parsed as { summary?: unknown }).summary === "string"
      ? scrubSecrets((parsed as { summary: string }).summary)
      : undefined;

  const rawTests = (parsed as { tests?: unknown }).tests;
  const tests: GeneratedFeatureTest[] = [];
  if (Array.isArray(rawTests)) {
    for (const item of rawTests) {
      if (!item || typeof item !== "object") {
        continue;
      }
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === "string" ? scrubSecrets(rec.name.trim()) : "";
      const targetFile = typeof rec.targetFile === "string" ? rec.targetFile.trim() : "";
      const contains = typeof rec.contains === "string" ? rec.contains : undefined;
      const notContains = typeof rec.notContains === "string" ? rec.notContains : undefined;
      if (!name || !targetFile || (contains === undefined && notContains === undefined)) {
        continue;
      }
      tests.push({
        name,
        targetFile,
        ...(contains !== undefined ? { contains } : {}),
        ...(notContains !== undefined ? { notContains } : {}),
      });
    }
  }

  return {
    changes,
    ...(summary ? { summary } : {}),
    ...(tests.length > 0 ? { tests } : {}),
  };
}

function buildRepairSystemPrompt(manifest: FeatureManifest): string {
  return [
    buildSystemPrompt(manifest),
    "IMPORTANT REPAIR INSTRUCTIONS:",
    "Your previous patch attempt failed verification in an isolated git worktree.",
    "Analyze verificationError and previousChanges carefully, then emit a REPAIRED JSON patch plan that fixes the verification error while still satisfying the original user request.",
    'If verificationError reports that a replace search snippet was not found and includes a closest-match snippet, copy the EXACT lines verbatim from that closest-match snippet (or from sourceFiles) into "search".',
    'Strongly prefer targeted {"path":"...","action":"replace","search":"exact existing snippet from sourceFiles","replace":"fixed snippet"} edits.',
  ].join("\n");
}

function scrubPatchChange(change: PatchFileChange): PatchFileChange {
  return {
    path: change.path,
    action: change.action,
    ...(typeof change.content === "string" ? { content: scrubSecrets(change.content) } : {}),
    ...(typeof change.search === "string" ? { search: scrubSecrets(change.search) } : {}),
    ...(typeof change.replace === "string" ? { replace: scrubSecrets(change.replace) } : {}),
  };
}

function buildRepairUserPrompt(
  submission: FeedbackSubmission,
  previousChanges: readonly PatchFileChange[],
  failureError: string,
  sourceFiles: readonly SourceContextFile[] = [],
): string {
  const payload: Record<string, unknown> = {
    prompt: scrubSecrets(submission.prompt),
    context: scrubFeedbackContext(submission.context),
    previousChanges: previousChanges.map(scrubPatchChange),
    verificationError: scrubSecrets(failureError),
  };
  if (submission.baseArtifactId) {
    payload.baseArtifactId = submission.baseArtifactId;
  }
  const history = sanitizeHistoryForPrompt(submission.history);
  if (history.length > 0) {
    payload.history = history;
  }
  if (sourceFiles.length > 0) {
    payload.sourceFiles = sourceFiles;
  }
  return JSON.stringify(payload, null, 2);
}

async function callModelForPatchPlan(
  systemPrompt: string,
  userPrompt: string,
  modelConfig: ModelConfig,
  options: ModelRouterOptions,
): Promise<ModelPatchPlan> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new ModelRouterError("Global fetch() is unavailable in this runtime.", 500);
  }

  const apiKey = resolveApiKey(modelConfig, options.poolCredentials);
  if (modelConfig.provider !== "ollama" && !apiKey) {
    throw new ModelRouterError(
      `Missing credentials for provider "${modelConfig.provider}" in "${modelConfig.mode}" mode.`,
      401,
    );
  }

  const endpoint = modelConfig.baseUrl || DEFAULT_BASE_URLS[modelConfig.provider];
  const timeoutMs = modelConfig.timeoutMs ?? options.defaultTimeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS;

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };

  let body: Record<string, unknown>;
  if (modelConfig.provider === "anthropic") {
    headers["x-api-key"] = apiKey!;
    headers["anthropic-version"] = "2023-06-01";
    body = {
      model: modelConfig.model,
      max_tokens: 4096,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    };
  } else {
    if (apiKey) {
      headers.authorization = `Bearer ${apiKey}`;
    }
    body = {
      model: modelConfig.model,
      temperature: 0.1,
      ...(modelConfig.provider === "gemini" || modelConfig.provider === "openai"
        ? { reasoning_effort: "low" }
        : {}),
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    throw new ModelRouterError(
      isAbort
        ? `Model request timed out after ${timeoutMs}ms.`
        : `Upstream model request failed: ${err instanceof Error ? err.message : String(err)}`,
      isAbort ? 504 : 502,
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new ModelRouterError(
      `Upstream ${modelConfig.provider} returned HTTP ${response.status}: ${scrubSecrets(text.slice(0, 200))}`,
      response.status === 401 || response.status === 403 ? 401 : 502,
    );
  }

  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!data) {
    throw new ModelRouterError("Upstream model returned non-JSON body.", 502);
  }

  let content = "";
  if (modelConfig.provider === "anthropic") {
    const blocks = Array.isArray(data.content) ? data.content : [];
    const firstText = blocks.find(
      (b): b is { type: string; text: string } =>
        Boolean(b && typeof b === "object" && (b as { type?: unknown }).type === "text"),
    );
    content = firstText?.text ?? "";
  } else {
    const choices = Array.isArray(data.choices) ? data.choices : [];
    const first = choices[0] as { message?: { content?: unknown } } | undefined;
    content = typeof first?.message?.content === "string" ? first.message.content : "";
  }

  if (!content) {
    throw new ModelRouterError("Upstream model returned empty completion content.", 502);
  }

  return parsePatchPlan(content);
}

/**
 * Raw OpenAI-compatible fetch() router supporting Ollama, OpenAI, Anthropic, and Gemini.
 * BYOK keys are used strictly in-memory for the single upstream request and never leaked.
 */
export async function generatePatchPlan(
  submission: FeedbackSubmission,
  manifest: FeatureManifest,
  modelConfig: ModelConfig,
  options: ModelRouterOptions = {},
): Promise<ModelPatchPlan> {
  const isLocalOllama = modelConfig.provider === "ollama";
  const maxFileBytes =
    options.maxFileBytes ??
    (isLocalOllama ? OLLAMA_MAX_FILE_BYTES : DEFAULT_MAX_FILE_BYTES);
  const maxTotalBytes =
    options.maxTotalBytes ??
    (isLocalOllama ? OLLAMA_MAX_TOTAL_BYTES : DEFAULT_MAX_TOTAL_BYTES);
  const sliceThresholdBytes = isLocalOllama
    ? OLLAMA_SLICE_THRESHOLD_BYTES
    : DEFAULT_SLICE_THRESHOLD_BYTES;

  const sourceFiles = options.repoRoot
    ? collectFencedSourceFiles(options.repoRoot, manifest, {
        prompt: submission.prompt,
        context: submission.context,
        maxFileBytes,
        maxTotalBytes,
        sliceThresholdBytes,
      })
    : [];
  const systemPrompt = buildSystemPrompt(manifest);
  const userPrompt = buildUserPrompt(submission, sourceFiles);

  return callModelForPatchPlan(systemPrompt, userPrompt, modelConfig, options);
}

/**
 * Feeds a scrubbed VerificationFailedError and previousChanges back to the LLM
 * for a single bounded self-heal repair turn (preferring targeted `action: "replace"`).
 */
export async function generateRepairPatchPlan(
  submission: FeedbackSubmission,
  manifest: FeatureManifest,
  modelConfig: ModelConfig,
  previousChanges: readonly PatchFileChange[],
  failureError: string,
  options: ModelRouterOptions = {},
): Promise<ModelPatchPlan> {
  const isLocalOllama = modelConfig.provider === "ollama";
  const maxFileBytes =
    options.maxFileBytes ??
    (isLocalOllama ? OLLAMA_MAX_FILE_BYTES : DEFAULT_MAX_FILE_BYTES);
  const maxTotalBytes =
    options.maxTotalBytes ??
    (isLocalOllama ? OLLAMA_MAX_TOTAL_BYTES : DEFAULT_MAX_TOTAL_BYTES);
  const sliceThresholdBytes = isLocalOllama
    ? OLLAMA_SLICE_THRESHOLD_BYTES
    : DEFAULT_SLICE_THRESHOLD_BYTES;

  const scrubbedError = scrubSecrets(failureError);
  const sourceFiles = options.repoRoot
    ? collectFencedSourceFiles(options.repoRoot, manifest, {
        prompt: `${submission.prompt}\n${scrubbedError}`,
        context: submission.context,
        maxFileBytes,
        maxTotalBytes,
        sliceThresholdBytes,
      })
    : [];

  const systemPrompt = buildRepairSystemPrompt(manifest);
  const userPrompt = buildRepairUserPrompt(
    submission,
    previousChanges,
    scrubbedError,
    sourceFiles,
  );

  return callModelForPatchPlan(systemPrompt, userPrompt, modelConfig, options);
}
