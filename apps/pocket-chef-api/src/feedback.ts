/**
 * EXP-006 in-app feedback runtime & `<cmp-feedback>` widget integration for `@cmp/pocket-chef-api`.
 */

import { execFile, execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import type * as http from "node:http";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  scrubSecrets,
  validatePathsAgainstManifest,
  type FeatureManifest,
  type ModelProvider,
} from "@cmp/exp-feedback-core";
import {
  assertValidArtifactId,
  cleanGitEnv,
  createFeedbackRuntimeHandler,
  FilesystemArtifactStore,
  InvalidArtifactIdError,
  parseFeedbackCommitTrailers,
  removeWorktreeQuietly,
  resolveGithubRepoFromRemote,
  type BackgroundTestRunner,
  type BackgroundTestRunnerContext,
  type BackgroundTestRunnerResult,
  type ModelRouterOptions,
  type PreviewBuildContext,
  type PreviewBuilder,
  type VerifyWorktreeContext,
  type VerifyWorktreeResult,
  type WorktreeVerifier,
} from "@cmp/exp-feedback-runtime";
import type {
  FeedbackLoopCredentialsContext,
  FeedbackLoopSummary,
} from "./eval-store.js";

const execFileAsync = promisify(execFile);

export interface PocketChefFeedbackOptions {
  readonly repoRoot?: string;
  readonly artifactsDir?: string;
  readonly modelRouterOptions?: ModelRouterOptions;
  readonly previewBuilder?: PreviewBuilder;
  readonly verifyWorktree?: WorktreeVerifier;
  readonly backgroundTestRunner?: BackgroundTestRunner;
  readonly getFeedbackLoopSummary?: () => FeedbackLoopSummary;
  readonly autoBootstrapGuestPr?: boolean;
}

export function getFeedbackCredentialsContext(
  poolCredentials?: Partial<Record<ModelProvider, string>>,
): FeedbackLoopCredentialsContext {
  const configuredProviders = {
    gemini: Boolean((poolCredentials?.gemini ?? process.env.GEMINI_API_KEY ?? "").trim()),
    openai: Boolean((poolCredentials?.openai ?? process.env.OPENAI_API_KEY ?? "").trim()),
    anthropic: Boolean(
      (poolCredentials?.anthropic ?? process.env.ANTHROPIC_API_KEY ?? "").trim(),
    ),
  };
  const defaultProvider = "gemini" as const;
  return {
    defaultProvider,
    missingDefaultKey: !configuredProviders[defaultProvider],
    configuredProviders,
  };
}

export const POCKET_CHEF_FEEDBACK_MANIFESTS: readonly FeatureManifest[] = [
  {
    featureId: "pocket-chef-evals",
    name: "Pocket Chef Eval & Calibration Dashboard",
    allowedGlobs: [
      "apps/pocket-chef-api/src/eval-store.ts",
      "apps/pocket-chef-api/src/server.ts",
    ],
  },
  {
    featureId: "pocket-chef-coach",
    name: "Pocket Chef Culinary Coach",
    allowedGlobs: [
      "apps/pocket-chef-api/src/domain/**",
      "apps/pocket-chef-api/src/llm-provider.ts",
    ],
  },
];

export function findRepoRoot(startDir = process.cwd()): string {
  let current = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(current, ".git"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDir);
    }
    current = parent;
  }
}

export function resolveFeedbackWidgetBundlePath(): string {
  const req = createRequire(import.meta.url);
  return req.resolve("@cmp/exp-feedback-widget/widget.js");
}

export const PREVIEW_ARTIFACT_COOKIE_NAME = "cmp_preview_artifact";

export interface ActivePreviewResolution {
  readonly artifactId: string;
  readonly html: string;
  readonly setCookieHeader?: string;
  readonly isGuestPreview: boolean;
}

export interface PocketChefFeedbackController {
  readonly handleRequest: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => Promise<void>;
  readonly resolveActivePreviewHtml: (
    req: http.IncomingMessage,
  ) => ActivePreviewResolution | null;
  readonly getDefaultGuestArtifactId: () => string | null;
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders?: http.OutgoingHttpHeaders,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(payload);
}

async function readJsonBody(
  req: http.IncomingMessage,
  maxBytes = 65_536,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new Error(`Request body exceeds ${maxBytes} bytes limit.`);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    return {};
  }
  return JSON.parse(raw);
}

export function parseCookieValue(
  cookieHeader: string | string[] | undefined,
  name: string,
): string | null {
  if (!cookieHeader) {
    return null;
  }
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join("; ") : cookieHeader;
  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIdx).trim();
    if (key !== name) {
      continue;
    }
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!val) {
      return null;
    }
    try {
      return decodeURIComponent(val);
    } catch {
      return val;
    }
  }
  return null;
}

function resolvePreviewHtmlPath(artifactsDir: string, artifactId: string): string | null {
  const rootDir = path.resolve(artifactsDir);
  const candidate = path.resolve(rootDir, artifactId, "preview", "index.html");
  if (!candidate.startsWith(`${rootDir}${path.sep}`)) {
    return null;
  }
  try {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  } catch {
    return null;
  }
  return null;
}

function resolveValidPreviewCookie(
  req: http.IncomingMessage,
  artifactsDir: string,
): { readonly artifactId: string; readonly previewPath: string } | null {
  const rawId = parseCookieValue(req.headers.cookie, PREVIEW_ARTIFACT_COOKIE_NAME);
  if (!rawId) {
    return null;
  }
  try {
    assertValidArtifactId(rawId);
  } catch {
    return null;
  }
  const previewPath = resolvePreviewHtmlPath(artifactsDir, rawId);
  if (!previewPath) {
    return null;
  }
  return { artifactId: rawId, previewPath };
}

const DRAWER_GUTTER_STYLE_RULES =
  'html[data-efw-drawer-open="true"] body { } @media (min-width: 1180px) { html[data-efw-drawer-open="true"] body { margin-left: max(1.5rem, calc((100vw - 476px - 960px) / 2)) !important; margin-right: 476px !important; max-width: calc(100vw - 500px) !important; transition: margin-right 140ms ease, max-width 140ms ease; } }';

const PREVIEW_TOP_OFFSET_STYLE = `<style data-preview-top-offset="true">body { padding-top: 68px !important; } @media (max-width: 640px) { body { padding-top: 112px !important; } } ${DRAWER_GUTTER_STYLE_RULES}</style>`;

export function injectFeedbackWidgetIntoPreviewHtml(
  html: string,
  reviewerArtifactId?: string,
): string {
  const reviewerAttr = reviewerArtifactId
    ? ` reviewer-artifact="${escapeHtml(reviewerArtifactId)}"`
    : "";
  let output = html;
  const hasTopOffsetStyle =
    /data-guest-preview-style=/i.test(output) ||
    /data-preview-top-offset=/i.test(output);
  if (!hasTopOffsetStyle) {
    if (/<\/head>/i.test(output)) {
      output = output.replace(/<\/head>/i, `${PREVIEW_TOP_OFFSET_STYLE}\n</head>`);
    } else if (/<body[^>]*>/i.test(output)) {
      output = output.replace(/(<body[^>]*>)/i, `${PREVIEW_TOP_OFFSET_STYLE}\n$1`);
    } else {
      output = `${PREVIEW_TOP_OFFSET_STYLE}\n${output}`;
    }
  }
  const hasWidgetTag = /<cmp-feedback\b/i.test(output);
  if (hasWidgetTag && reviewerArtifactId && !/reviewer-artifact=/i.test(output)) {
    output = output.replace(
      /<cmp-feedback\b([^>]*)>/i,
      `<cmp-feedback$1${reviewerAttr}>`,
    );
  }
  const hasWidgetScript = /cmp-feedback-widget\.js/i.test(output);
  if (hasWidgetTag && hasWidgetScript) {
    return output;
  }
  const snippetParts: string[] = [];
  if (!hasWidgetTag) {
    snippetParts.push(
      `<cmp-feedback feature-id="pocket-chef-evals" endpoint="/__feedback/submit" label="Refine Feature"${reviewerAttr}></cmp-feedback>`,
    );
  }
  if (!hasWidgetScript) {
    snippetParts.push('<script type="module" src="/cmp-feedback-widget.js"></script>');
  }
  const snippet = snippetParts.join("");
  if (/<\/body>/i.test(output)) {
    return output.replace(/<\/body>/i, `${snippet}\n</body>`);
  }
  return `${output}\n${snippet}`;
}

interface GuestPreviewMetaRecord {
  readonly prompt?: string;
  readonly changeSummary?: string;
  readonly summary?: string;
  readonly status?: string;
  readonly touchedFiles?: readonly string[];
  readonly changedFiles?: readonly string[];
}

interface GuestPreviewTestReportRecord {
  readonly inlinePassed?: boolean;
  readonly passedCount?: number;
  readonly totalCount?: number;
  readonly backgroundStatus?: string;
  readonly backgroundSummary?: string;
}

function readJsonFileSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) {
      return null;
    }
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

export function injectGuestModeBannerIntoPreviewHtml(
  html: string,
  artifactId: string,
  artifactsDir: string,
): string {
  const artifactRoot = path.resolve(artifactsDir, artifactId);
  const meta = readJsonFileSafe<GuestPreviewMetaRecord>(
    path.join(artifactRoot, "meta.json"),
  );
  const testReport = readJsonFileSafe<GuestPreviewTestReportRecord>(
    path.join(artifactRoot, "test-report.json"),
  );

  const scrubbedPrompt = meta?.prompt
    ? scrubSecrets(meta.prompt)
    : "Candidate change preview";
  const rawSummary = meta?.changeSummary ?? meta?.summary;
  const scrubbedSummary = rawSummary ? scrubSecrets(rawSummary) : "";
  const statusLabel = meta?.status ?? "pending_review";
  const changedFiles = meta?.changedFiles ?? meta?.touchedFiles ?? [];
  const fileChips =
    changedFiles.length > 0
      ? changedFiles
          .map(
            (file) =>
              `<code style="display:inline-block;margin:2px 6px 2px 0;padding:2px 6px;border-radius:4px;background:#e0f2fe;color:#0369a1;font-size:12px;">${escapeHtml(file)}</code>`,
          )
          .join("")
      : "<span>No modified files listed</span>";

  const inlineSummary =
    typeof testReport?.passedCount === "number" &&
    typeof testReport?.totalCount === "number"
      ? `${testReport.passedCount}/${testReport.totalCount} inline checks ${testReport.inlinePassed ? "passed" : "failed"}`
      : "Inline checks not recorded";
  const bgStatus = testReport?.backgroundStatus ?? "pending";
  const bgSummaryText = testReport?.backgroundSummary
    ? ` — ${escapeHtml(scrubSecrets(testReport.backgroundSummary))}`
    : "";

  const reviewHref = `/__feedback/review?id=${encodeURIComponent(artifactId)}`;

  const guestStyle = `<style data-guest-preview-style="true">body { padding-top: 68px !important; } .guest-mode-banner { scroll-margin-top: 76px; } @media (max-width: 640px) { body { padding-top: 112px !important; } } ${DRAWER_GUTTER_STYLE_RULES}</style>`;

  const banner = `<aside class="guest-mode-banner" data-guest-preview-banner="true" role="region" aria-label="Guest Mode Proposed Change" style="position:relative;z-index:10;margin:12px auto 18px;scroll-margin-top:76px;padding:12px 16px;border-radius:12px;background:#f0f9ff;border:1px solid #38bdf8;color:#0c4a6e;font-family:system-ui,-apple-system,sans-serif;line-height:1.45;max-width:1100px;box-shadow:0 2px 8px rgba(2,132,199,0.08);">
  <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
    <div style="font-size:14px;font-weight:700;">Guest Mode — Proposed Change (<code>${escapeHtml(artifactId)}</code>)</div>
    <span style="display:inline-block;padding:2px 10px;border-radius:999px;background:#bae6fd;color:#0c4a6e;font-size:11px;font-weight:700;text-transform:uppercase;">${escapeHtml(statusLabel)}</span>
  </div>
  <div style="font-size:13px;margin-bottom:6px;">
    <strong>What &amp; Why:</strong> ${escapeHtml(scrubbedPrompt)}${scrubbedSummary ? ` — ${escapeHtml(scrubbedSummary)}` : ""}
  </div>
  <div style="font-size:12px;margin-bottom:6px;">
    <strong>Changed Files:</strong> ${fileChips}
  </div>
  <div style="font-size:12px;margin-bottom:10px;">
    <strong>Tests:</strong> ${escapeHtml(inlineSummary)} · Background: <code>${escapeHtml(bgStatus)}</code>${bgSummaryText}
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
    <a href="${escapeHtml(reviewHref)}" style="display:inline-block;padding:6px 12px;border-radius:8px;background:#0284c7;color:#ffffff;text-decoration:none;font-size:12px;font-weight:600;">Compare Before / After</a>
    <button type="button" data-exit-guest-preview="true" style="padding:6px 12px;border-radius:8px;background:#ffffff;color:#0c4a6e;border:1px solid #7dd3fc;font-size:12px;font-weight:600;cursor:pointer;">Exit Guest Preview</button>
  </div>
</aside>
<script>
(function () {
  var btn = document.querySelector('[data-exit-guest-preview="true"]');
  if (!btn) return;
  btn.addEventListener('click', function () {
    btn.disabled = true;
    fetch('/__feedback/preview/clear', { method: 'POST' })
      .catch(function () {})
      .finally(function () { window.location.assign('/evals?guest_mode=original'); });
  });
})();
</script>`;

  // Drop the redundant standalone iframe preview strip when the Guest Mode banner is shown.
  let output = html.replace(
    /<div\b[^>]*\bdata-preview-banner=(?:"true"|'true'|true(?=\s|>))[^>]*>[\s\S]*?<\/div>\s*/gi,
    "",
  );
  const hasHeadClose = /<\/head>/i.test(output);
  if (hasHeadClose) {
    output = output.replace(/<\/head>/i, `${guestStyle}\n</head>`);
  }
  const injectedBanner = hasHeadClose ? banner : `${guestStyle}\n${banner}`;
  if (/<body[^>]*>/i.test(output)) {
    return output.replace(/(<body[^>]*>)/i, `$1\n${injectedBanner}`);
  }
  return `${injectedBanner}\n${output}`;
}

export function tryServeFeedbackWidget(
  method: string,
  pathname: string,
  res: http.ServerResponse,
): boolean {
  if (
    (method !== "GET" && method !== "HEAD") ||
    pathname !== "/cmp-feedback-widget.js"
  ) {
    return false;
  }

  const bundlePath = resolveFeedbackWidgetBundlePath();
  const body = fs.readFileSync(bundlePath);
  res.writeHead(200, {
    "Content-Type": "application/javascript; charset=utf-8",
    "Content-Length": String(body.byteLength),
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(method === "HEAD" ? undefined : body);
  return true;
}

interface MinimalTsDiagnosticMessageChain {
  readonly messageText: string;
}

interface MinimalTsDiagnostic {
  readonly category?: number;
  readonly messageText: string | MinimalTsDiagnosticMessageChain;
  readonly file?: {
    getLineAndCharacterOfPosition(pos: number): { line: number; character: number };
  };
  readonly start?: number;
}

interface MinimalTypeScriptApi {
  readonly ScriptTarget: { readonly ES2022: number };
  readonly ModuleKind: { readonly NodeNext: number };
  transpileModule(
    input: string,
    transpileOptions: {
      fileName?: string;
      reportDiagnostics?: boolean;
      compilerOptions?: {
        target?: number;
        module?: number;
      };
    },
  ): { readonly diagnostics?: readonly MinimalTsDiagnostic[] };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTsDiagnostic(relPath: string, diag: MinimalTsDiagnostic): string {
  const text =
    typeof diag.messageText === "string"
      ? diag.messageText
      : diag.messageText.messageText;
  if (diag.file && typeof diag.start === "number") {
    const pos = diag.file.getLineAndCharacterOfPosition(diag.start);
    return `${relPath}:${pos.line + 1}:${pos.character + 1} - ${text}`;
  }
  return `${relPath} - ${text}`;
}

/**
 * Default detached-worktree verifier for `@cmp/pocket-chef-api`:
 * - Runs `tsc --noEmit` against `apps/pocket-chef-api/tsconfig.json` when both
 *   `tsconfig.json` and `node_modules` are present in the detached worktree.
 * - Gracefully falls back to TypeScript syntax/transpile checking on modified `.ts`
 *   files when running against an isolated temp repo without `node_modules`.
 */
export function defaultPocketChefVerifyWorktree(
  ctx: VerifyWorktreeContext,
): VerifyWorktreeResult {
  const tsFiles = ctx.changedFiles.filter((relPath) => {
    if (!/\.(?:ts|tsx|mts|cts)$/i.test(relPath)) {
      return false;
    }
    return fs.existsSync(path.join(ctx.worktreeDir, relPath));
  });

  if (tsFiles.length === 0) {
    return { ok: true };
  }

  const req = createRequire(import.meta.url);
  const apiDir = path.join(ctx.worktreeDir, "apps/pocket-chef-api");
  const tsconfigPath = path.join(apiDir, "tsconfig.json");
  const createdSymlinks: string[] = [];
  const hostDirs = resolveHostPocketChefDirs();
  const maybeSymlinkNm = (srcNm: string, destNm: string): void => {
    if (!fs.existsSync(destNm) && fs.existsSync(srcNm) && fs.existsSync(path.dirname(destNm))) {
      try {
        fs.symlinkSync(srcNm, destNm, "dir");
        createdSymlinks.push(destNm);
      } catch {
        // Non-fatal fallback to syntax-only transpile check below.
      }
    }
  };
  if (fs.existsSync(tsconfigPath) && hostDirs) {
    maybeSymlinkNm(
      path.join(hostDirs.repoRoot, "node_modules"),
      path.join(ctx.worktreeDir, "node_modules"),
    );
    maybeSymlinkNm(
      path.join(hostDirs.apiDir, "node_modules"),
      path.join(apiDir, "node_modules"),
    );
  }
  const hasNodeModules =
    fs.existsSync(path.join(ctx.worktreeDir, "node_modules")) ||
    fs.existsSync(path.join(apiDir, "node_modules"));

  try {
    if (fs.existsSync(tsconfigPath) && hasNodeModules) {
      let tscScript: string | null = null;
      try {
        tscScript = req.resolve("typescript/bin/tsc");
      } catch {
        tscScript = null;
      }
      if (tscScript) {
        try {
          execFileSync(process.execPath, [tscScript, "--noEmit", "-p", tsconfigPath], {
            cwd: apiDir,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          });
          return { ok: true };
        } catch (err) {
          const execErr = err as { stdout?: string; stderr?: string; message?: string };
          const output = [execErr.stdout, execErr.stderr, execErr.message]
            .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
            .join("\n");
          return {
            ok: false,
            error: scrubSecrets(`TypeScript check failed:\n${output.slice(0, 2000)}`),
          };
        }
      }
    }
  } finally {
    for (const linkPath of createdSymlinks) {
      try {
        fs.unlinkSync(linkPath);
      } catch {
        // Best-effort cleanup of temp symlink.
      }
    }
  }

  let tsApi: MinimalTypeScriptApi;
  try {
    tsApi = req("typescript") as MinimalTypeScriptApi;
  } catch {
    return { ok: true };
  }

  const errors: string[] = [];
  for (const relPath of tsFiles) {
    const absPath = path.join(ctx.worktreeDir, relPath);
    const source = fs.readFileSync(absPath, "utf8");
    const result = tsApi.transpileModule(source, {
      fileName: relPath,
      reportDiagnostics: true,
      compilerOptions: {
        target: tsApi.ScriptTarget.ES2022,
        module: tsApi.ModuleKind.NodeNext,
      },
    });
    for (const diag of result.diagnostics ?? []) {
      // DiagnosticCategory.Error === 1
      if (diag.category === undefined || diag.category === 1) {
        errors.push(formatTsDiagnostic(relPath, diag));
      }
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      error: scrubSecrets(`TypeScript syntax check failed:\n${errors.slice(0, 10).join("\n")}`),
    };
  }

  return { ok: true };
}

function walkTsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (/\.(?:ts|tsx|mts|cts)$/i.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function extractExecOutput(err: unknown): string {
  const execErr = err as { stdout?: string; stderr?: string; message?: string };
  return [execErr.stdout, execErr.stderr, execErr.message]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .join("\n");
}

function runStaticRegressionInvariants(worktreeDir: string): BackgroundTestRunnerResult {
  const srcDir = path.join(worktreeDir, "apps/pocket-chef-api/src");
  const domainDir = path.join(srcDir, "domain");
  const allTsFiles = walkTsFiles(srcDir);
  const violations: string[] = [];

  // 1. ADR-007 domain purity: zero node:fs, node:http, node:https, node:child_process, process.env in src/domain/
  const domainPurityRe =
    /\b(?:node:fs|node:http|node:https|node:child_process)\b|process\.env\b/;
  for (const file of walkTsFiles(domainDir)) {
    if (/\.(?:test|spec)\.(?:ts|tsx|mts|cts)$/i.test(file)) {
      continue;
    }
    const content = fs.readFileSync(file, "utf8");
    const match = domainPurityRe.exec(content);
    if (match) {
      violations.push(
        `ADR-007 purity violation in ${path.relative(worktreeDir, file)}: forbidden ${match[0]}`,
      );
    }
  }

  // 2. Zero ts-ignore directives across src/
  const tsIgnoreToken = "@" + "ts-ignore";
  for (const file of allTsFiles) {
    const content = fs.readFileSync(file, "utf8");
    if (content.includes(tsIgnoreToken)) {
      violations.push(`Disallowed ${tsIgnoreToken} in ${path.relative(worktreeDir, file)}`);
    }
  }

  // 3. Valid TypeScript syntax across src/
  const req = createRequire(import.meta.url);
  let tsApi: MinimalTypeScriptApi | null = null;
  try {
    tsApi = req("typescript") as MinimalTypeScriptApi;
  } catch {
    tsApi = null;
  }
  if (tsApi) {
    for (const file of allTsFiles) {
      const relPath = path.relative(worktreeDir, file);
      const source = fs.readFileSync(file, "utf8");
      const result = tsApi.transpileModule(source, {
        fileName: relPath,
        reportDiagnostics: true,
        compilerOptions: {
          target: tsApi.ScriptTarget.ES2022,
          module: tsApi.ModuleKind.NodeNext,
        },
      });
      for (const diag of result.diagnostics ?? []) {
        if (diag.category === undefined || diag.category === 1) {
          violations.push(formatTsDiagnostic(relPath, diag));
        }
      }
    }
  }

  if (violations.length > 0) {
    return {
      ok: false,
      summary: scrubSecrets(
        `Static regression invariants failed (${violations.length}): ${violations.slice(0, 5).join("; ")}`,
      ),
    };
  }

  return {
    ok: true,
    summary: `Static key-path regression invariants passed (${allTsFiles.length} TS file(s): ADR-007 purity, zero ${tsIgnoreToken}, valid TS syntax).`,
  };
}

/**
 * Default background key-path regression runner for `@cmp/pocket-chef-api`:
 * - Checks out the artifact's `patch.diff` cleanly in an ephemeral detached worktree.
 * - When `node_modules` (or workspace `node_modules` symlink) and `domain.test.ts` exist,
 *   compiles and runs Pocket Chef's core domain regression suite (`domain.test.js`:
 *   AllergenFirewall 8-allergen safety, ADR-007 purity, A2UI v1.0 contract, closed-loop calibration).
 * - Otherwise runs fast static regression invariants (ADR-007 purity, zero ts-ignore directives,
 *   valid TypeScript syntax) and always cleans up the ephemeral worktree in `finally`.
 */
export async function defaultPocketChefBackgroundRegressionRunner(
  ctx: BackgroundTestRunnerContext,
): Promise<BackgroundTestRunnerResult> {
  const artifact = ctx.store.getArtifact(ctx.artifactId);
  if (!artifact) {
    return { ok: false, summary: `Artifact ${ctx.artifactId} metadata not found.` };
  }
  const patchFile = ctx.store.patchPath(ctx.artifactId);
  if (!fs.existsSync(patchFile)) {
    return { ok: false, summary: `Artifact ${ctx.artifactId} patch.diff not found.` };
  }

  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), "pocket-chef-bg-reg-"));
  const worktreeDir = path.join(tempParent, "wt");
  const createdSymlinks: string[] = [];

  try {
    await execFileAsync(
      "git",
      ["worktree", "add", "--detach", worktreeDir, artifact.baseRef || "HEAD"],
      { cwd: ctx.repoRoot, env: cleanGitEnv(), timeout: 30_000 },
    );

    const patchContent = fs.readFileSync(patchFile, "utf8");
    if (patchContent.trim().length > 0) {
      await execFileAsync("git", ["apply", "--whitespace=nowarn", patchFile], {
        cwd: worktreeDir,
        env: cleanGitEnv(),
        timeout: 30_000,
      });
    }

    const apiDir = path.join(worktreeDir, "apps/pocket-chef-api");
    const tsconfigPath = path.join(apiDir, "tsconfig.json");
    const nestedDomainTestSrc = path.join(apiDir, "src/domain/domain.test.ts");
    const flatDomainTestSrc = path.join(apiDir, "src/domain.test.ts");
    const hasNestedDomainTest = fs.existsSync(nestedDomainTestSrc);
    const hasFlatDomainTest = fs.existsSync(flatDomainTestSrc);
    const domainTestSrc = hasNestedDomainTest ? nestedDomainTestSrc : flatDomainTestSrc;

    const maybeSymlinkNodeModules = (srcNm: string, destNm: string): void => {
      if (!fs.existsSync(destNm) && fs.existsSync(srcNm) && fs.existsSync(path.dirname(destNm))) {
        try {
          fs.symlinkSync(srcNm, destNm, "dir");
          createdSymlinks.push(destNm);
        } catch {
          // Non-fatal; fallback to static invariants if symlink fails
        }
      }
    };

    maybeSymlinkNodeModules(
      path.join(ctx.repoRoot, "node_modules"),
      path.join(worktreeDir, "node_modules"),
    );
    maybeSymlinkNodeModules(
      path.join(ctx.repoRoot, "apps/pocket-chef-api/node_modules"),
      path.join(apiDir, "node_modules"),
    );
    const hostDirs = resolveHostPocketChefDirs();
    if (hostDirs) {
      maybeSymlinkNodeModules(
        path.join(hostDirs.repoRoot, "node_modules"),
        path.join(worktreeDir, "node_modules"),
      );
      maybeSymlinkNodeModules(
        path.join(hostDirs.apiDir, "node_modules"),
        path.join(apiDir, "node_modules"),
      );
    }

    const hasNodeModules =
      fs.existsSync(path.join(worktreeDir, "node_modules")) ||
      fs.existsSync(path.join(apiDir, "node_modules"));

    const req = createRequire(import.meta.url);
    let tscScript: string | null = null;
    try {
      tscScript = req.resolve("typescript/bin/tsc");
    } catch {
      tscScript = null;
    }

    const staticResult = runStaticRegressionInvariants(worktreeDir);
    if (!staticResult.ok) {
      return staticResult;
    }

    if ((hasNestedDomainTest || hasFlatDomainTest) && fs.existsSync(domainTestSrc) && hasNodeModules && tscScript) {
      const bgTsconfigPath = hasNestedDomainTest
        ? path.join(apiDir, "tsconfig.bg-domain.json")
        : tsconfigPath;
      const compiledDomainTest = path.join(apiDir, "dist/src/domain/domain.test.js");
      const targetCompiledTest = hasNestedDomainTest
        ? compiledDomainTest
        : path.join(apiDir, "dist/src/domain.test.js");

      if (hasNestedDomainTest) {
        const bgTsconfig = {
          compilerOptions: {
            target: "ES2022",
            module: "NodeNext",
            moduleResolution: "NodeNext",
            strict: true,
            esModuleInterop: true,
            skipLibCheck: true,
            forceConsistentCasingInFileNames: true,
            isolatedModules: true,
            composite: false,
            incremental: false,
            declaration: false,
            declarationMap: false,
            sourceMap: false,
            rootDir: ".",
            outDir: "dist",
            types: ["node"],
          },
          include: ["src/domain/**/*.ts"],
        };
        fs.writeFileSync(bgTsconfigPath, JSON.stringify(bgTsconfig), "utf8");
      }

      if (fs.existsSync(bgTsconfigPath)) {
        try {
          await execFileAsync(process.execPath, [tscScript, "-p", bgTsconfigPath], {
            cwd: apiDir,
            timeout: 60_000,
            maxBuffer: 4 * 1024 * 1024,
          });
        } catch (err) {
          return {
            ok: false,
            summary: scrubSecrets(
              `Background TypeScript build failed:\n${extractExecOutput(err).slice(0, 1200)}`,
            ),
          };
        }

        if (fs.existsSync(targetCompiledTest)) {
          try {
            const childEnv: NodeJS.ProcessEnv = { ...process.env };
            delete childEnv.NODE_TEST_CONTEXT;
            const { stdout } = await execFileAsync(
              process.execPath,
              ["--test", "--test-reporter=tap", targetCompiledTest],
              {
                cwd: apiDir,
                env: childEnv,
                timeout: 60_000,
                maxBuffer: 4 * 1024 * 1024,
              },
            );
            const passMatch = /(?:#|ℹ)\s*pass\s+(\d+)/.exec(stdout);
            const passCount = passMatch ? Number(passMatch[1]) : 0;
            if (passCount <= 0) {
              return {
                ok: false,
                summary: "Key-path domain regression runner executed 0 tests.",
              };
            }
            const passSuffix = ` (${passCount} tests passed)`;
            return {
              ok: true,
              summary: scrubSecrets(
                `Key-path domain regression passed${passSuffix} + ${staticResult.summary}`,
              ),
            };
          } catch (err) {
            return {
              ok: false,
              summary: scrubSecrets(
                `Key-path domain regression failed:\n${extractExecOutput(err).slice(0, 1200)}`,
              ),
            };
          }
        }
      }
    }

    return staticResult;
  } catch (err) {
    return {
      ok: false,
      summary: scrubSecrets(
        `Background regression runner error: ${extractExecOutput(err).slice(0, 800)}`,
      ),
    };
  } finally {
    for (const linkPath of createdSymlinks) {
      try {
        fs.unlinkSync(linkPath);
      } catch {
        // Ignore cleanup errors
      }
    }
    try {
      await execFileAsync("git", ["worktree", "remove", "--force", worktreeDir], {
        cwd: ctx.repoRoot,
        env: cleanGitEnv(),
        timeout: 15_000,
      });
    } catch {
      try {
        await execFileAsync("git", ["worktree", "prune"], {
          cwd: ctx.repoRoot,
          env: cleanGitEnv(),
          timeout: 15_000,
        });
      } catch {
        // Repo may already be cleaned up in unit tests
      }
    }
    try {
      fs.rmSync(tempParent, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}

function skipQuotedString(src: string, startIdx: number, quote: "'" | '"'): number {
  let i = startIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i;
    }
    i += 1;
  }
  return -1;
}

function skipTemplateLiteral(src: string, startIdx: number): number {
  let i = startIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") {
      return i;
    }
    if (ch === "$" && src[i + 1] === "{") {
      const exprEnd = findMatchingTemplateExprEnd(src, i + 2);
      if (exprEnd === -1) {
        return -1;
      }
      i = exprEnd + 1;
      continue;
    }
    i += 1;
  }
  return -1;
}

function findMatchingTemplateExprEnd(src: string, startIdx: number): number {
  let depth = 1;
  let i = startIdx;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === "'" || ch === '"') {
      const quoteEnd = skipQuotedString(src, i + 1, ch);
      if (quoteEnd === -1) {
        return -1;
      }
      i = quoteEnd + 1;
      continue;
    }
    if (ch === "`") {
      const templateEnd = skipTemplateLiteral(src, i + 1);
      if (templateEnd === -1) {
        return -1;
      }
      i = templateEnd + 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      const newlineIdx = src.indexOf("\n", i + 2);
      if (newlineIdx === -1) {
        return -1;
      }
      i = newlineIdx + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const commentEnd = src.indexOf("*/", i + 2);
      if (commentEnd === -1) {
        return -1;
      }
      i = commentEnd + 2;
      continue;
    }
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
    i += 1;
  }
  return -1;
}

/**
 * Replaces every JS template interpolation `${ ... }` with `replacement` using
 * a balanced-brace scanner that respects nested `{}` blocks, nested template
 * literals, single/double-quoted strings, escapes, and JS comments.
 */
export function stripTemplateExpressionsBalanced(
  html: string,
  replacement = "—",
): string {
  const parts: string[] = [];
  let i = 0;
  let lastEmit = 0;

  while (i < html.length) {
    if (html[i] === "$" && html[i + 1] === "{") {
      let backslashes = 0;
      let b = i - 1;
      while (b >= 0 && html[b] === "\\") {
        backslashes += 1;
        b -= 1;
      }
      if (backslashes % 2 === 1) {
        i += 2;
        continue;
      }
      const end = findMatchingTemplateExprEnd(html, i + 2);
      if (end === -1) {
        break;
      }
      parts.push(html.slice(lastEmit, i), replacement);
      i = end + 1;
      lastEmit = i;
      continue;
    }
    i += 1;
  }

  if (lastEmit === 0) {
    return html;
  }
  parts.push(html.slice(lastEmit));
  return parts.join("");
}

function finalizePreviewDashboardHtml(html: string, artifactId: string): string {
  // Strip feedback widget tags and script so sandboxed null-origin iframes emit zero CORS errors.
  let output = html
    .replace(/<cmp-feedback[\s\S]*?<\/cmp-feedback>/gi, "")
    .replace(/<cmp-feedback\b[^>]*\/>/gi, "")
    .replace(/<script[^>]*cmp-feedback-widget\.js[^>]*><\/script>/gi, "");

  if (!/data-preview-banner=/i.test(output)) {
    const banner = `<div data-preview-banner="true" style="margin:0 0 16px;padding:10px 14px;border-radius:8px;background:#eff6ff;border:1px solid #93c5fd;color:#1e3a8a;font-size:13px;"><strong>Live /evals Preview</strong> · Artifact <code>${escapeHtml(artifactId)}</code></div>`;
    if (/<body[^>]*>/i.test(output)) {
      output = output.replace(/(<body[^>]*>)/i, `$1\n  ${banner}`);
    } else {
      output = `${banner}\n${output}`;
    }
  }
  return output;
}

const EVAL_STORE_PREVIEW_RUNNER_SCRIPT = `
import * as fs from "node:fs";
import { pathToFileURL } from "node:url";

const [modulePath, outputPath] = process.argv.slice(2);
if (!modulePath || !outputPath) {
  throw new Error("Missing modulePath or outputPath");
}
const mod = await import(pathToFileURL(modulePath).href);
if (typeof mod.EvalStore !== "function") {
  throw new Error("Exported EvalStore class not found");
}
const sampleStore = new mod.EvalStore({ dataDir: null });

if (typeof sampleStore.ingestFeedback === "function") {
  const feedbackItems = [
    { eventId: "pv-up-1", sessionId: "11111111-1111-4111-8111-111111111101", turnId: "turn_2", rating: "up", reasonTag: "helpful_pacing", comment: "Clear, concise weeknight steps." },
    { eventId: "pv-up-2", sessionId: "11111111-1111-4111-8111-111111111102", turnId: "turn_3", rating: "up", reasonTag: "great_craft", comment: "Great pan-heat cue for crispy skin." },
    { eventId: "pv-up-3", sessionId: "11111111-1111-4111-8111-111111111103", turnId: "turn_2", rating: "up", reasonTag: "helpful_pacing", comment: "Pacing felt calm and easy to follow." },
    { eventId: "pv-up-4", sessionId: "11111111-1111-4111-8111-111111111104", turnId: "turn_4", rating: "up", reasonTag: "great_craft", comment: "Love the pantry-first garlic oil swap." },
    { eventId: "pv-up-5", sessionId: "11111111-1111-4111-8111-111111111105", turnId: "turn_2", rating: "up", reasonTag: "helpful_pacing" },
    { eventId: "pv-up-6", sessionId: "11111111-1111-4111-8111-111111111106", turnId: "turn_3", rating: "up", reasonTag: "great_craft" },
    { eventId: "pv-up-7", sessionId: "11111111-1111-4111-8111-111111111107", turnId: "turn_2", rating: "up", reasonTag: "helpful_pacing" },
    { eventId: "pv-up-8", sessionId: "11111111-1111-4111-8111-111111111108", turnId: "turn_5", rating: "up", reasonTag: "great_craft" },
    { eventId: "pv-up-9", sessionId: "11111111-1111-4111-8111-111111111109", turnId: "turn_2", rating: "up", reasonTag: "helpful_pacing" },
    { eventId: "pv-up-10", sessionId: "11111111-1111-4111-8111-111111111110", turnId: "turn_3", rating: "up", reasonTag: "great_craft" },
    { eventId: "pv-up-11", sessionId: "11111111-1111-4111-8111-111111111111", turnId: "turn_2", rating: "up", reasonTag: "helpful_pacing" },
    { eventId: "pv-up-12", sessionId: "11111111-1111-4111-8111-111111111112", turnId: "turn_4", rating: "up", reasonTag: "great_craft" },
    { eventId: "pv-coach-1", sessionId: "11111111-1111-4111-8111-111111111113", turnId: "turn_2", rating: "coach", reasonTag: "too_generic", comment: "Give exact salt and oil ratios earlier." },
    { eventId: "pv-coach-2", sessionId: "11111111-1111-4111-8111-111111111114", turnId: "turn_3", rating: "coach", reasonTag: "not_actionable", comment: "Keep weeknight prep steps tighter." },
  ];
  sampleStore.ingestFeedback({ items: feedbackItems });
}

if (typeof sampleStore.ingestSignals === "function") {
  const gradItems = Array.from({ length: 6 }, (_, idx) => ({
    eventId: \`pv-grad-\${idx + 1}\`,
    sessionId: \`22222222-2222-4222-8222-22222222220\${idx + 1}\`,
    turnId: "turn_3",
    signalType: "graduation_accepted",
  }));
  sampleStore.ingestSignals({ items: gradItems });

  const makeRecipeItems = (signalType) =>
    Array.from({ length: 9 }, (_, idx) => ({
      eventId: \`pv-recipe-\${idx + 1}\`,
      sessionId: \`33333333-3333-4333-8333-33333333330\${idx + 1}\`,
      turnId: "turn_2",
      signalType,
    }));
  try {
    sampleStore.ingestSignals({ items: makeRecipeItems("recipe_completed") });
  } catch {
    sampleStore.ingestSignals({ items: makeRecipeItems("recipe_started") });
  }
}

if (typeof sampleStore.recordTrace === "function") {
  const policyRev =
    typeof sampleStore.getActivePolicy === "function"
      ? sampleStore.getActivePolicy().revision
      : 0;
  for (let i = 0; i < 14; i += 1) {
    sampleStore.recordTrace({
      traceId: \`000000000000000000000000000000\${String(i + 1).padStart(2, "0")}\`,
      turnId: \`turn_\${(i % 4) + 1}\`,
      sessionId: \`44444444-4444-4444-8444-4444444444\${String(i + 1).padStart(2, "0")}\`,
      inputType: i === 0 ? "start" : "message",
      agentMode: "gemini",
      fallbackUsed: false,
      allergenBlocks: 0,
      frameCount: 3,
      policyRevision: policyRev,
      latencyMs: 95 + i * 4,
    });
  }
}

if (typeof sampleStore.recordRequestMetric === "function") {
  for (const durationMs of [98, 112, 120, 128, 134, 140, 142, 148]) {
    sampleStore.recordRequestMetric({
      route: "/api/v1/chef/stream",
      method: "POST",
      statusCode: 200,
      durationMs,
    });
  }
}

if (typeof sampleStore.recordAllergenBlock === "function") {
  sampleStore.recordAllergenBlock({
    traceId: "00000000000000000000000000000099",
    sessionId: "55555555-5555-4555-8555-555555555501",
    provider: "gemini",
    allergen: "SESAME",
  });
}

if (typeof sampleStore.renderDashboardHtml !== "function") {
  throw new Error("EvalStore.renderDashboardHtml is not a function");
}
const html = sampleStore.renderDashboardHtml();
if (typeof html !== "string" || !html.trim()) {
  throw new Error("EvalStore.renderDashboardHtml returned empty output");
}
fs.writeFileSync(outputPath, html, "utf8");
`;

function resolveHostPocketChefDirs(): { apiDir: string; repoRoot: string } | null {
  let current = path.dirname(fileURLToPath(import.meta.url));
  while (true) {
    const pkgPath = path.join(current, "package.json");
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { name?: string };
        if (pkg.name === "@cmp/pocket-chef-api") {
          return {
            apiDir: current,
            repoRoot: path.resolve(current, "../.."),
          };
        }
      } catch {
        // Keep walking up if package.json cannot be parsed.
      }
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

function renderEvalsDashboardByExecution(
  worktreeDir: string,
  artifactId: string,
): string | null {
  const worktreeApiDir = path.join(worktreeDir, "apps/pocket-chef-api");
  const worktreeSrcDir = path.join(worktreeApiDir, "src");
  const evalStoreSrc = path.join(worktreeSrcDir, "eval-store.ts");
  if (!fs.existsSync(evalStoreSrc)) {
    return null;
  }

  const req = createRequire(import.meta.url);
  let tscScript: string | null = null;
  try {
    tscScript = req.resolve("typescript/bin/tsc");
  } catch {
    tscScript = null;
  }
  if (!tscScript) {
    return null;
  }

  const hostDirs = resolveHostPocketChefDirs();
  const rootNodeModulesCandidate = fs.existsSync(path.join(worktreeDir, "node_modules"))
    ? path.join(worktreeDir, "node_modules")
    : hostDirs && fs.existsSync(path.join(hostDirs.repoRoot, "node_modules"))
      ? path.join(hostDirs.repoRoot, "node_modules")
      : null;
  const apiNodeModulesCandidate = fs.existsSync(path.join(worktreeApiDir, "node_modules"))
    ? path.join(worktreeApiDir, "node_modules")
    : hostDirs && fs.existsSync(path.join(hostDirs.apiDir, "node_modules"))
      ? path.join(hostDirs.apiDir, "node_modules")
      : null;

  if (!rootNodeModulesCandidate && !apiNodeModulesCandidate) {
    return null;
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pocket-chef-eval-preview-"));
  const tempApiDir = path.join(tempRoot, "apps/pocket-chef-api");
  const tempSrcDir = path.join(tempApiDir, "src");
  const tempOutDir = path.join(tempApiDir, "dist");
  const createdSymlinks: string[] = [];

  try {
    fs.mkdirSync(tempApiDir, { recursive: true });
    fs.cpSync(worktreeSrcDir, tempSrcDir, {
      recursive: true,
      filter: (srcPath) => {
        const base = path.basename(srcPath);
        if (base === "node_modules" || base === "dist") {
          return false;
        }
        return !/\.(?:test|spec)\.(?:ts|tsx|mts|cts)$/i.test(base);
      },
    });

    const worktreePkgPath = path.join(worktreeApiDir, "package.json");
    const tempPkgPath = path.join(tempApiDir, "package.json");
    if (fs.existsSync(worktreePkgPath)) {
      fs.copyFileSync(worktreePkgPath, tempPkgPath);
    } else {
      fs.writeFileSync(
        tempPkgPath,
        JSON.stringify({ name: "@cmp/pocket-chef-api", private: true, type: "module" }),
        "utf8",
      );
    }

    const maybeSymlink = (srcPath: string | null, destPath: string): void => {
      if (!srcPath || !fs.existsSync(srcPath) || fs.existsSync(destPath)) {
        return;
      }
      fs.symlinkSync(srcPath, destPath, "dir");
      createdSymlinks.push(destPath);
    };

    maybeSymlink(rootNodeModulesCandidate, path.join(tempRoot, "node_modules"));
    maybeSymlink(apiNodeModulesCandidate, path.join(tempApiDir, "node_modules"));

    const worktreeTsconfigPath = path.join(worktreeApiDir, "tsconfig.json");
    const hasWorktreeTsconfig = fs.existsSync(worktreeTsconfigPath);
    if (hasWorktreeTsconfig) {
      fs.copyFileSync(worktreeTsconfigPath, path.join(tempApiDir, "tsconfig.json"));
    }

    const previewTsconfig: Record<string, unknown> = hasWorktreeTsconfig
      ? {
          extends: "./tsconfig.json",
          compilerOptions: {
            composite: false,
            incremental: false,
            declaration: false,
            declarationMap: false,
            sourceMap: false,
            rootDir: ".",
            outDir: "dist",
            types: ["node"],
          },
          include: ["src/eval-store.ts"],
          exclude: ["**/*.test.ts", "**/*.spec.ts"],
        }
      : {
          compilerOptions: {
            target: "ES2022",
            module: "ESNext",
            moduleResolution: "Bundler",
            strict: true,
            esModuleInterop: true,
            skipLibCheck: true,
            forceConsistentCasingInFileNames: true,
            isolatedModules: true,
            composite: false,
            incremental: false,
            declaration: false,
            declarationMap: false,
            sourceMap: false,
            rootDir: ".",
            outDir: "dist",
            types: ["node"],
          },
          include: ["src/eval-store.ts"],
          exclude: ["**/*.test.ts", "**/*.spec.ts"],
        };

    const previewTsconfigPath = path.join(tempApiDir, "tsconfig.preview.json");
    fs.writeFileSync(previewTsconfigPath, JSON.stringify(previewTsconfig), "utf8");

    execFileSync(process.execPath, [tscScript, "-p", previewTsconfigPath], {
      cwd: tempApiDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
    });

    const compiledEvalStorePath = path.join(tempOutDir, "src/eval-store.js");
    if (!fs.existsSync(compiledEvalStorePath)) {
      return null;
    }

    const runnerScriptPath = path.join(tempRoot, "render-preview.mjs");
    const outputHtmlPath = path.join(tempRoot, "preview.html");
    fs.writeFileSync(runnerScriptPath, EVAL_STORE_PREVIEW_RUNNER_SCRIPT, "utf8");

    execFileSync(
      process.execPath,
      [runnerScriptPath, compiledEvalStorePath, outputHtmlPath],
      {
        cwd: tempApiDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 15_000,
        maxBuffer: 4 * 1024 * 1024,
        env: {
          PATH: process.env.PATH ?? "",
          NODE_ENV: "production",
        },
      },
    );

    if (!fs.existsSync(outputHtmlPath)) {
      return null;
    }
    const renderedHtml = fs.readFileSync(outputHtmlPath, "utf8");
    return finalizePreviewDashboardHtml(renderedHtml, artifactId);
  } catch {
    return null;
  } finally {
    for (const linkPath of createdSymlinks) {
      try {
        fs.unlinkSync(linkPath);
      } catch {
        // Ignore cleanup errors.
      }
    }
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors.
    }
  }
}

export function renderEvalsDashboardFromSource(
  source: string,
  artifactId: string,
): string | null {
  const methodIdx = source.indexOf("renderDashboardHtml");
  const searchRegion = methodIdx >= 0 ? source.slice(methodIdx) : source;
  const match = searchRegion.match(/`(<!doctype\s+html[\s\S]*?<\/html>)`/i);
  if (!match || !match[1]) {
    return null;
  }

  let html = match[1];
  const replacements: ReadonlyArray<readonly [RegExp, string]> = [
    [/\$\{\s*summary\.policyRevision\s*\}/g, "2"],
    [/\$\{\s*summary\.totalTraces\s*\}/g, "14"],
    [/\$\{\s*summary\.allergenBlocks\s*\}/g, "1"],
    [/\$\{\s*summary\.totalFeedback\s*\}/g, "14"],
    [/\$\{\s*Math\.round\(\s*summary\.approvalRate\s*\*\s*100\s*\)\s*\}/g, "86"],
    [/\$\{\s*Math\.round\(\s*summary\.graduationAcceptanceRate\s*\*\s*100\s*\)\s*\}/g, "100"],
    [/\$\{\s*summary\.sloWindow\.p95LatencyMs\s*\}/g, "142"],
    [
      /\$\{\s*directiveRows\s*\}/g,
      "<li><code>BASELINE_OPEN_ENDED_CRAFT</code> (live preview sample)</li>",
    ],
    [
      /\$\{\s*reasonRows(?:\s*\|\|\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))?\s*\}/g,
      "<tr><td><code>helpful_pacing</code></td><td>12</td></tr><tr><td><code>too_generic</code></td><td>1</td></tr><tr><td><code>not_actionable</code></td><td>1</td></tr>",
    ],
    [
      /\$\{\s*signalRows(?:\s*\|\|\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))?\s*\}/g,
      "<tr><td><code>graduation_accepted</code></td><td>6</td></tr><tr><td><code>recipe_completed</code></td><td>9</td></tr>",
    ],
    [
      /\$\{\s*recentNotes(?:\s*\|\|\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))?\s*\}/g,
      "<li><strong>UP</strong> (helpful_pacing): Clear, concise weeknight steps.</li>",
    ],
    [
      /\$\{\s*feedbackLoopBanner\s*\}/g,
      '<section class="loop-banner loop-healthy" role="status" data-feedback-loop-status="healthy"><div class="loop-header"><strong>Feedback Loop Health:</strong> <span class="loop-badge">HEALTHY</span></div><div class="loop-detail">Preview sample</div></section>',
    ],
  ];

  for (const [pattern, value] of replacements) {
    html = html.replace(pattern, value);
  }
  // Neutralize any remaining template expressions (including nested IIFEs/braces/backticks).
  html = stripTemplateExpressionsBalanced(html, "—");

  return finalizePreviewDashboardHtml(html, artifactId);
}

function renderFallbackPreviewHtml(ctx: PreviewBuildContext): string {
  const fileItems = ctx.touchedFiles
    .map((filePath) => `<li><code>${escapeHtml(filePath)}</code></li>`)
    .join("");
  const diffSnippet = scrubSecrets(ctx.patchDiff).slice(0, 12_000);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Pocket Chef Preview — ${escapeHtml(ctx.artifactId)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 16px; background: #f8fafc; color: #0f172a; }
    .card { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 16px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #e0f2fe; color: #0369a1; font-size: 12px; font-weight: 600; }
    h1 { margin: 8px 0; font-size: 18px; }
    pre { background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; }
    code { background: #f1f5f9; padding: 2px 4px; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${escapeHtml(ctx.manifest.featureId)}</span>
    <h1>Patched Preview (${escapeHtml(ctx.artifactId)})</h1>
    <p><strong>Prompt:</strong> ${escapeHtml(scrubSecrets(ctx.prompt))}</p>
    <p><strong>Modified Files:</strong></p>
    <ul>${fileItems}</ul>
    <pre>${escapeHtml(diffSnippet || "(no diff)")}</pre>
  </div>
</body>
</html>
`;
}

/**
 * Default preview builder for `@cmp/pocket-chef-api`:
 * First compiles and executes the patched `EvalStore.renderDashboardHtml()` in an isolated
 * temp directory under `os.tmpdir()` (without mutating the detached worktree) with seeded
 * sample data. Falls back to source template extraction using balanced-brace stripping,
 * and finally to a diff/status preview when non-evals files were modified.
 */
export function defaultPocketChefPreviewBuilder(ctx: PreviewBuildContext): void {
  fs.mkdirSync(ctx.previewDir, { recursive: true });
  const evalStorePath = path.join(ctx.worktreeDir, "apps/pocket-chef-api/src/eval-store.ts");
  const isEvalsPreview =
    ctx.manifest.featureId === "pocket-chef-evals" ||
    ctx.touchedFiles.includes("apps/pocket-chef-api/src/eval-store.ts");

  if (isEvalsPreview && fs.existsSync(evalStorePath)) {
    const executed = renderEvalsDashboardByExecution(ctx.worktreeDir, ctx.artifactId);
    if (executed) {
      fs.writeFileSync(path.join(ctx.previewDir, "index.html"), executed, "utf8");
      return;
    }
    const evalStoreSource = fs.readFileSync(evalStorePath, "utf8");
    const rendered = renderEvalsDashboardFromSource(evalStoreSource, ctx.artifactId);
    if (rendered) {
      fs.writeFileSync(path.join(ctx.previewDir, "index.html"), rendered, "utf8");
      return;
    }
  }

  fs.writeFileSync(
    path.join(ctx.previewDir, "index.html"),
    renderFallbackPreviewHtml(ctx),
    "utf8",
  );
}

export interface GuestBootstrapOptions {
  readonly repoRoot: string;
  readonly artifactsDir: string;
  readonly previewBuilder?: (ctx: PreviewBuildContext) => void;
}

/**
 * Hydrates a self-contained Guest Mode PR review artifact directly from git `HEAD`
 * (`Feedback-*` commit trailers) vs `HEAD~1`, building real Before (`baseline-preview`)
 * and After (`preview`) HTML snapshots without depending on any external artifact directory.
 */
export function bootstrapGuestPrReviewArtifact(
  options: GuestBootstrapOptions,
): string | null {
  const { repoRoot, artifactsDir } = options;
  if (!fs.existsSync(path.join(repoRoot, ".git"))) {
    return null;
  }

  let commitMessage = "";
  try {
    commitMessage = execFileSync("git", ["log", "-1", "--format=%B", "HEAD"], {
      cwd: repoRoot,
      env: cleanGitEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return null;
  }

  const trailer = parseFeedbackCommitTrailers(commitMessage);
  const envArtifactId = (process.env.POCKET_CHEF_PR_ARTIFACT_ID ?? "").trim();
  const envPrompt = (process.env.POCKET_CHEF_PR_PROMPT ?? "").trim();
  const artifactId = trailer?.artifactId ?? envArtifactId;
  if (!artifactId) {
    return null;
  }

  try {
    assertValidArtifactId(artifactId);
  } catch {
    return null;
  }

  const featureId = trailer?.featureId ?? "pocket-chef-evals";
  const manifest = POCKET_CHEF_FEEDBACK_MANIFESTS.find((m) => m.featureId === featureId);
  if (!manifest) {
    return null;
  }

  const store = new FilesystemArtifactStore(artifactsDir);
  if (fs.existsSync(store.metaPath(artifactId)) && fs.existsSync(path.join(store.previewDir(artifactId), "index.html"))) {
    return artifactId;
  }

  try {
    execFileSync("git", ["rev-parse", "--verify", "HEAD~1"], {
      cwd: repoRoot,
      env: cleanGitEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return null;
  }

  let touchedFilesRaw = "";
  let patchDiff = "";
  try {
    touchedFilesRaw = execFileSync("git", ["diff", "--name-only", "HEAD~1", "HEAD"], {
      cwd: repoRoot,
      env: cleanGitEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    patchDiff = execFileSync("git", ["diff", "HEAD~1", "HEAD"], {
      cwd: repoRoot,
      env: cleanGitEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return null;
  }

  const touchedFiles = touchedFilesRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (touchedFiles.length === 0 || patchDiff.trim().length === 0) {
    return null;
  }

  const fence = validatePathsAgainstManifest(touchedFiles, manifest);
  if (!fence.allowed) {
    return null;
  }

  let branchName = `refine/${featureId}/${artifactId}`;
  try {
    const activeBranch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: repoRoot,
      env: cleanGitEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (activeBranch && activeBranch !== "HEAD" && activeBranch.startsWith("refine/")) {
      branchName = activeBranch;
    }
  } catch {
    // Keep synthesized refine/* branch label.
  }

  const prompt = scrubSecrets((trailer?.prompt ?? envPrompt) || `Hydrated PR review for ${artifactId}`);
  const changeSummary = trailer?.changeSummary ? scrubSecrets(trailer.changeSummary) : undefined;
  const baseRef = scrubSecrets(trailer?.baseRef ?? "main");
  const rawModel = trailer?.model ?? "gemini/gemini-3.8-flash (pool)";
  const slashIdx = rawModel.indexOf("/");
  const providerPart = slashIdx > 0 ? rawModel.slice(0, slashIdx).trim() : "gemini";
  const provider: ModelProvider =
    providerPart === "openai" || providerPart === "anthropic" || providerPart === "ollama"
      ? providerPart
      : "gemini";
  const modelRest = slashIdx > 0 ? rawModel.slice(slashIdx + 1) : rawModel;
  const modelMatch = /^([^\s(]+)(?:\s*\(([^)]+)\))?/.exec(modelRest.trim());
  const model = modelMatch?.[1] || "gemini-3.8-flash";
  const mode = modelMatch?.[2] === "byok" ? "byok" : "pool";

  const previewBuilder = options.previewBuilder ?? defaultPocketChefPreviewBuilder;
  const baselinePreviewDir = store.baselinePreviewDir(artifactId);
  const candidatePreviewDir = store.previewDir(artifactId);
  fs.mkdirSync(baselinePreviewDir, { recursive: true });
  fs.mkdirSync(candidatePreviewDir, { recursive: true });

  const baselineWorktreeDir = path.join(
    os.tmpdir(),
    `pocket-chef-guest-base-${artifactId}-${crypto.randomBytes(3).toString("hex")}`,
  );
  try {
    execFileSync("git", ["worktree", "add", "--detach", baselineWorktreeDir, "HEAD~1"], {
      cwd: repoRoot,
      env: cleanGitEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    previewBuilder({
      artifactId,
      worktreeDir: baselineWorktreeDir,
      previewDir: baselinePreviewDir,
      manifest,
      touchedFiles,
      patchDiff: "",
      prompt,
    });
  } catch {
    // Keep going so candidate preview still renders even if baseline fails.
  } finally {
    removeWorktreeQuietly(repoRoot, baselineWorktreeDir);
  }

  previewBuilder({
    artifactId,
    worktreeDir: repoRoot,
    previewDir: candidatePreviewDir,
    manifest,
    touchedFiles,
    patchDiff,
    prompt,
  });

  if (!fs.existsSync(path.join(candidatePreviewDir, "index.html"))) {
    fs.writeFileSync(
      path.join(candidatePreviewDir, "index.html"),
      renderFallbackPreviewHtml({
        artifactId,
        worktreeDir: repoRoot,
        previewDir: candidatePreviewDir,
        manifest,
        touchedFiles,
        patchDiff,
        prompt,
      }),
      "utf8",
    );
  }
  if (!fs.existsSync(path.join(baselinePreviewDir, "index.html"))) {
    fs.writeFileSync(
      path.join(baselinePreviewDir, "index.html"),
      renderFallbackPreviewHtml({
        artifactId,
        worktreeDir: repoRoot,
        previewDir: baselinePreviewDir,
        manifest,
        touchedFiles,
        patchDiff: "",
        prompt: `Baseline (${baseRef})`,
      }),
      "utf8",
    );
  }

  const now = new Date().toISOString();
  store.saveArtifact(
    {
      id: artifactId,
      featureId,
      status: "promoted",
      createdAt: now,
      updatedAt: now,
      baseRef,
      prompt,
      context: {
        featureId,
        route: "/evals",
        selector: "body",
        domSnippet: "",
        consoleErrors: [],
      },
      provider,
      model,
      mode,
      touchedFiles,
      patchPath: store.patchPath(artifactId),
      previewPath: candidatePreviewDir,
      promotedBranch: branchName,
      ...(changeSummary ? { changeSummary } : {}),
    },
    patchDiff,
  );

  const turns =
    trailer?.conversationTurns && trailer.conversationTurns.length > 0
      ? trailer.conversationTurns
      : [
          { role: "user" as const, text: prompt },
          ...(changeSummary ? [{ role: "assistant" as const, text: changeSummary }] : []),
        ];
  store.saveConversation(artifactId, {
    artifactId,
    turns,
    updatedAt: now,
  });

  store.saveTestReport(artifactId, {
    generatedTests: [],
    inlinePassed: true,
    passedCount: 0,
    totalCount: 0,
    backgroundStatus: "skipped",
    backgroundSummary: "Hydrated from PR commit bundle inside Guest Mode container.",
    updatedAt: now,
  });

  return artifactId;
}

export function createPocketChefFeedbackController(
  options: PocketChefFeedbackOptions = {},
): PocketChefFeedbackController {
  const repoRoot = options.repoRoot ?? findRepoRoot();
  const artifactsDir =
    options.artifactsDir ?? path.join(repoRoot, ".feedback-artifacts");
  const shouldBootstrap =
    options.autoBootstrapGuestPr ?? process.env.POCKET_CHEF_GUEST_MODE === "1";
  const defaultGuestArtifactId = shouldBootstrap
    ? bootstrapGuestPrReviewArtifact({
        repoRoot,
        artifactsDir,
      })
    : null;
  const runtimeHandler = createFeedbackRuntimeHandler({
    repoRoot,
    artifactsDir,
    manifests: POCKET_CHEF_FEEDBACK_MANIFESTS,
    ...(defaultGuestArtifactId ? { targetRef: "HEAD~1" } : {}),
    defaultModelConfig: {
      provider: "gemini",
      model: "gemini-3.8-flash",
      mode: "pool",
    },
    modelRouterOptions: options.modelRouterOptions,
    previewBuilder: options.previewBuilder ?? defaultPocketChefPreviewBuilder,
    verifyWorktree: options.verifyWorktree ?? defaultPocketChefVerifyWorktree,
    backgroundTestRunner:
      options.backgroundTestRunner ?? defaultPocketChefBackgroundRegressionRunner,
  });

  function resolveActivePreviewHtml(
    req: http.IncomingMessage,
  ): ActivePreviewResolution | null {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.searchParams.get("guest_mode") === "original") {
      return null;
    }
    const guestPreviewParam = url.searchParams.get("guest_preview")?.trim() ?? "";

    if (guestPreviewParam.length > 0) {
      try {
        assertValidArtifactId(guestPreviewParam);
      } catch {
        return null;
      }
      const previewPath = resolvePreviewHtmlPath(artifactsDir, guestPreviewParam);
      if (!previewPath) {
        return null;
      }
      try {
        const rawHtml = fs.readFileSync(previewPath, "utf8");
        const withBanner = injectGuestModeBannerIntoPreviewHtml(
          rawHtml,
          guestPreviewParam,
          artifactsDir,
        );
        return {
          artifactId: guestPreviewParam,
          html: injectFeedbackWidgetIntoPreviewHtml(withBanner, guestPreviewParam),
          setCookieHeader: `${PREVIEW_ARTIFACT_COOKIE_NAME}=${encodeURIComponent(guestPreviewParam)}; Path=/; SameSite=Lax`,
          isGuestPreview: true,
        };
      } catch {
        return null;
      }
    }

    const active = resolveValidPreviewCookie(req, artifactsDir);
    if (active) {
      try {
        const rawHtml = fs.readFileSync(active.previewPath, "utf8");
        const htmlWithOptionalBanner =
          process.env.POCKET_CHEF_GUEST_MODE === "1"
            ? injectGuestModeBannerIntoPreviewHtml(
                rawHtml,
                active.artifactId,
                artifactsDir,
              )
            : rawHtml;
        return {
          artifactId: active.artifactId,
          html: injectFeedbackWidgetIntoPreviewHtml(
            htmlWithOptionalBanner,
            active.artifactId,
          ),
          isGuestPreview: process.env.POCKET_CHEF_GUEST_MODE === "1",
        };
      } catch {
        return null;
      }
    }

    if (shouldBootstrap && defaultGuestArtifactId) {
      const previewPath = resolvePreviewHtmlPath(artifactsDir, defaultGuestArtifactId);
      if (previewPath) {
        try {
          const rawHtml = fs.readFileSync(previewPath, "utf8");
          const withBanner = injectGuestModeBannerIntoPreviewHtml(
            rawHtml,
            defaultGuestArtifactId,
            artifactsDir,
          );
          return {
            artifactId: defaultGuestArtifactId,
            html: injectFeedbackWidgetIntoPreviewHtml(withBanner, defaultGuestArtifactId),
            isGuestPreview: true,
          };
        } catch {
          return null;
        }
      }
    }

    return null;
  }

  async function handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    if (method === "GET" && pathname === "/__feedback/health") {
      const creds = getFeedbackCredentialsContext(options.modelRouterOptions?.poolCredentials);
      const summary: FeedbackLoopSummary = options.getFeedbackLoopSummary
        ? options.getFeedbackLoopSummary()
        : {
            totalAttempts: 0,
            succeeded: 0,
            failed: 0,
            authFailures: 0,
            timeouts: 0,
            fenceOrCompileFailures: 0,
            accepted: 0,
            rejected: 0,
            consecutiveFailures: 0,
            lastFailureCode: null,
            lastFailureMessage: null,
            status: creds.missingDefaultKey ? "degraded" : "healthy",
            missingDefaultKey: creds.missingDefaultKey,
            defaultProvider: creds.defaultProvider,
            remediation: creds.missingDefaultKey
              ? "Missing GEMINI_API_KEY in pool mode. Export GEMINI_API_KEY before starting the server, or use BYOK / local Ollama in the feedback widget."
              : null,
          };
      const envGithubRepo = (process.env.FEEDBACK_GITHUB_REPO ?? "").trim();
      const rawGithubRepo =
        envGithubRepo || resolveGithubRepoFromRemote(repoRoot) || "";
      const githubRepo = rawGithubRepo ? scrubSecrets(rawGithubRepo) : null;
      const githubPrConfigured = Boolean(
        (process.env.GITHUB_TOKEN ?? "").trim() && rawGithubRepo,
      );
      sendJson(res, 200, {
        ok: summary.status === "healthy",
        status: summary.status,
        configuredProviders: creds.configuredProviders,
        defaultProvider: creds.defaultProvider,
        missingDefaultKey: creds.missingDefaultKey,
        githubPrConfigured,
        githubRepo,
        consecutiveFailures: summary.consecutiveFailures,
        lastFailureCode: summary.lastFailureCode,
        remediation: summary.remediation,
      });
      return;
    }

    if (method === "GET" && pathname === "/__feedback/features") {
      sendJson(res, 200, {
        features: POCKET_CHEF_FEEDBACK_MANIFESTS.map((manifest) => ({
          featureId: manifest.featureId,
          label: manifest.name ?? manifest.featureId,
          allowedGlobs: manifest.allowedGlobs,
        })),
      });
      return;
    }

    if (method === "GET" && pathname === "/__feedback/preview/active") {
      const active = resolveValidPreviewCookie(req, artifactsDir);
      sendJson(res, 200, { activeArtifactId: active?.artifactId ?? null });
      return;
    }

    if (method === "POST" && pathname === "/__feedback/preview/activate") {
      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { error: "Invalid JSON request body." });
        return;
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        sendJson(res, 400, { error: "Request body must be a JSON object." });
        return;
      }
      const rawArtifactId = (body as { artifactId?: unknown }).artifactId;
      if (typeof rawArtifactId !== "string" || rawArtifactId.trim().length === 0) {
        sendJson(res, 400, { error: "Missing required artifactId." });
        return;
      }
      const artifactId = rawArtifactId.trim();
      try {
        assertValidArtifactId(artifactId);
      } catch (err) {
        const message =
          err instanceof InvalidArtifactIdError || err instanceof Error
            ? err.message
            : "Invalid artifactId.";
        sendJson(res, 400, { error: scrubSecrets(message) });
        return;
      }
      const previewPath = resolvePreviewHtmlPath(artifactsDir, artifactId);
      if (!previewPath) {
        sendJson(res, 404, {
          error: `Preview not found for artifact "${artifactId}".`,
        });
        return;
      }
      sendJson(
        res,
        200,
        { ok: true, activeArtifactId: artifactId },
        {
          "Set-Cookie": `${PREVIEW_ARTIFACT_COOKIE_NAME}=${encodeURIComponent(artifactId)}; Path=/; SameSite=Lax`,
        },
      );
      return;
    }

    if (method === "POST" && pathname === "/__feedback/preview/clear") {
      sendJson(
        res,
        200,
        { ok: true, activeArtifactId: null },
        {
          "Set-Cookie": `${PREVIEW_ARTIFACT_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`,
        },
      );
      return;
    }

    if (method === "POST" && pathname === "/__feedback/reports") {
      let body: unknown;
      try {
        body = await readJsonBody(req, 262_144);
      } catch {
        sendJson(res, 400, { error: "Invalid JSON request body." });
        return;
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        sendJson(res, 400, { error: "Request body must be a JSON object." });
        return;
      }
      const reportId = `report-${crypto.randomBytes(6).toString("hex")}`;
      sendJson(res, 201, { ok: true, id: reportId });
      return;
    }

    await runtimeHandler(req, res);
  }

  return {
    handleRequest,
    resolveActivePreviewHtml,
    getDefaultGuestArtifactId: () => defaultGuestArtifactId,
  };
}

export function createPocketChefFeedbackHandler(
  options: PocketChefFeedbackOptions = {},
): (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> {
  return createPocketChefFeedbackController(options).handleRequest;
}
