import {
  scrubSecrets,
  type FeedbackContext,
  type FeedbackSubmission,
  type ModelAuthMode,
  type ModelConfig,
  type ModelProvider,
} from "@cmp/exp-feedback-core";
import { captureFeedbackContext, ConsoleErrorRing } from "./context.js";

export const WIDGET_TAG_NAME = "exp-feedback-widget";
export const CMP_WIDGET_TAG_NAME = "cmp-feedback";
export const DEFAULT_MODEL_PROVIDER: ModelProvider = "gemini";
export const DEFAULT_MODEL_NAME = "gemini-3.8-flash";
export const LOCAL_OLLAMA_PROVIDER: ModelProvider = "ollama";
export const LOCAL_OLLAMA_MODEL = "qwen2.5:0.5b";
const CHAT_STORAGE_KEY = "cmp_feedback_chat_v1";
const OPEN_STORAGE_KEY = "cmp_feedback_open_v1";
const DEV_MODE_STORAGE_KEY = "cmp_feedback_dev_mode_v1";

interface FeatureManifestMeta {
  featureId: string;
  label: string;
  description?: string;
  selector?: string;
  customizability?: {
    level?: string;
    allowSimulatedData?: boolean;
    guardrails?: string[];
    suggestedPrompts?: string[];
  };
}

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
}

interface JobMetrics {
  llmDurationMs?: number;
  buildDurationMs?: number;
  totalDurationMs?: number;
  promptTokens?: number;
  thoughtsTokens?: number;
  outputTokens?: number;
}

interface ArtifactBubbleData {
  id: string;
  jobId?: string;
  reasoning?: string;
  changedFiles?: string[];
  healed?: boolean;
  diff?: string;
  metrics?: JobMetrics;
  status?: string;
  branchName?: string;
  prUrl?: string;
  prNumber?: number;
}

interface ArtifactPrControl {
  btnEl: HTMLButtonElement;
  statusEl: HTMLElement;
  artifact: ArtifactBubbleData;
}

interface OpenPrResponse {
  ok?: boolean;
  mode?: string;
  prUrl?: string;
  prNumber?: number;
  branchName?: string;
  gitPushCommand?: string;
  ghPrCommand?: string;
  reason?: string;
  error?: string;
  message?: string;
}

interface AnalysisBubbleData {
  analysisId: string;
  featureId: string;
  featureLabel?: string;
  userPrompt: string;
  sentiment: { polarity: string; score?: number; summary: string; signals?: string[] };
  category: string;
  severity: string;
  retentionInsight: { problem: string; stickinessStrategy: string; expectedImpact?: string };
  reply: string;
  synthesizedPrompt: string;
  bugReportDraft: { title: string; summary: string; stepsOrContext?: string; recommendedFix?: string };
  reportedId?: string;
}

interface StoredTurn extends ChatMessage {
  isError?: boolean;
  isAuthError?: boolean;
  retryPrompt?: string;
  failedSteps?: JobStep[];
  artifact?: ArtifactBubbleData;
  analysis?: AnalysisBubbleData;
}

interface JobStep {
  label: string;
  status: "pending" | "running" | "done" | "failed";
  durationMs?: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const AUTH_ERROR_CODES = new Set([
  "missing_credentials",
  "missing_api_key",
  "unauthorized",
  "auth_error",
  "invalid_api_key",
]);

const AUTH_ERROR_PATTERN =
  /missing\s+(api[\s_-]*key|credentials)|unauthorized|no\s+api[\s_-]*key|api[\s_-]*key\s+(is\s+)?(required|missing|not\s+configured|invalid)|byok/i;

export function parseErrorResponseBody(rawBody: string, fallback = ""): string {
  const trimmed = rawBody.trim();
  if (!trimmed) {
    return fallback ? scrubSecrets(fallback) : "";
  }

  let extracted = "";
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (typeof parsed === "string") {
      extracted = parsed.trim();
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.message === "string" && obj.message.trim()) {
        extracted = obj.message.trim();
      } else if (typeof obj.error === "string" && obj.error.trim()) {
        extracted = obj.error.trim();
      } else if (obj.error && typeof obj.error === "object") {
        const nested = obj.error as Record<string, unknown>;
        if (typeof nested.message === "string" && nested.message.trim()) {
          extracted = nested.message.trim();
        }
      } else if (typeof obj.detail === "string" && obj.detail.trim()) {
        extracted = obj.detail.trim();
      }
    }
  } catch {
    // Non-JSON response body; fall back to plain text below.
  }

  if (!extracted) {
    extracted = trimmed.slice(0, 240);
  }
  return scrubSecrets(extracted);
}

export function sanitizeSafeHttpUrl(rawUrl?: string): string | null {
  if (typeof rawUrl !== "string") {
    return null;
  }
  const cleaned = scrubSecrets(rawUrl.trim());
  if (!cleaned || !/^https?:\/\//i.test(cleaned)) {
    return null;
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const DRY_RUN_BTN_LABEL = "Local Only (Not on GitHub)";
const DRY_RUN_BAR_TEXT = "Not on GitHub (local branch)";

function formatPrOpenedLabel(prNumber?: number): string {
  return typeof prNumber === "number" ? `PR #${prNumber} Opened ✓` : "PR Opened ✓";
}

function formatOpenPrLinkLabel(prNumber?: number): string {
  return typeof prNumber === "number"
    ? `Open PR #${prNumber} on GitHub ↗`
    : "Open PR on GitHub ↗";
}

export function formatPrDryRunCommand(gitPushCommand?: string, ghPrCommand?: string): string {
  return [gitPushCommand, ghPrCommand]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .map((part) => scrubSecrets(part.trim()))
    .join(" && ");
}

export interface FeedbackHealthResponse {
  status?: string;
  defaultProvider?: string;
  provider?: string;
  missingDefaultKey?: boolean;
  message?: string;
  warning?: string;
  error?: string;
}

export function formatPreflightWarning(
  health: FeedbackHealthResponse,
  activeProvider: string = DEFAULT_MODEL_PROVIDER,
): string | null {
  const status = typeof health.status === "string" ? health.status.toLowerCase() : "";
  const isUnhealthy =
    Boolean(health.missingDefaultKey) || status === "broken" || status === "degraded";
  if (!isUnhealthy) {
    return null;
  }
  const provider = health.defaultProvider || health.provider || activeProvider || DEFAULT_MODEL_PROVIDER;
  if (health.missingDefaultKey) {
    return `Loop warning: No server API key configured for ${provider}. Add a BYOK key or switch to Local Ollama.`;
  }
  const detail = (health.message || health.warning || health.error || "").trim();
  if (detail) {
    return `Loop warning: ${scrubSecrets(detail)}`;
  }
  return `Loop warning: Feedback backend is ${status} for ${provider}. Add a BYOK key or switch to Local Ollama.`;
}

export interface ReviewerArtifactDetail {
  id?: string;
  featureId?: string;
  status?: string;
  prompt?: string;
  baseRef?: string;
  promotedBranch?: string;
  branchName?: string;
  prUrl?: string;
  prNumber?: number;
  touchedFiles?: string[];
  changedFiles?: string[];
  patchDiff?: string;
  diff?: string;
  mergeability?: {
    mergeable?: boolean;
    targetRef?: string;
    branchName?: string;
    reason?: string;
  };
  prPayload?: {
    title?: string;
    branchName?: string;
    baseRef?: string;
    mergeable?: boolean;
    body?: string;
  };
  testReport?: {
    inlinePassed?: boolean;
    passedCount?: number;
    totalCount?: number;
    backgroundStatus?: string;
    backgroundSummary?: string;
  };
  conversation?: {
    turns?: Array<{ role?: string; text?: string }>;
  };
}

export function normalizeConversationTurns(
  turns?: ReadonlyArray<{ role?: string; text?: string }>,
  existingTurns: ReadonlyArray<ChatMessage> = [],
): ChatMessage[] {
  if (!Array.isArray(turns)) {
    return [];
  }
  const seen = new Set<string>();
  for (const existing of existingTurns) {
    if (existing.role === "user" || existing.role === "assistant") {
      seen.add(`${existing.role}\0${scrubSecrets(existing.text).trim()}`);
    }
  }
  const normalized: ChatMessage[] = [];
  for (const raw of turns) {
    if (!raw || (raw.role !== "user" && raw.role !== "assistant") || typeof raw.text !== "string") {
      continue;
    }
    const cleaned = scrubSecrets(raw.text).trim();
    if (!cleaned) {
      continue;
    }
    const key = `${raw.role}\0${cleaned}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    normalized.push({ role: raw.role, text: cleaned });
  }
  return normalized;
}

export function formatReviewerPrExplanation(
  detail: ReviewerArtifactDetail,
  artifactId: string,
): { userMessage: string; assistantMessage: string; artifact: ArtifactBubbleData } {
  const id = detail.id || artifactId;
  const promptText = detail.prompt?.trim() || `Review artifact ${id}`;
  const userMessage = `PR Request: ${scrubSecrets(promptText)}`;

  const changedFiles =
    Array.isArray(detail.touchedFiles) && detail.touchedFiles.length > 0
      ? detail.touchedFiles
      : Array.isArray(detail.changedFiles)
        ? detail.changedFiles
        : [];
  const baseRef = detail.baseRef || detail.prPayload?.baseRef || detail.mergeability?.targetRef || "main";
  const branchName =
    detail.promotedBranch ||
    detail.branchName ||
    detail.prPayload?.branchName ||
    detail.mergeability?.branchName ||
    `refine/${detail.featureId || "feature"}/${id}`;

  const mergeable =
    typeof detail.mergeability?.mergeable === "boolean"
      ? detail.mergeability.mergeable
      : typeof detail.prPayload?.mergeable === "boolean"
        ? detail.prPayload.mergeable
        : null;

  const parts: string[] = [`PR Explanation (${id}): ${baseRef} -> ${branchName}`];
  if (mergeable !== null) {
    parts.push(
      mergeable
        ? "Mergeable ✓"
        : detail.mergeability?.reason
          ? `Mergeable ✗ (${scrubSecrets(detail.mergeability.reason)})`
          : "Mergeable ✗",
    );
  }
  if (changedFiles.length > 0) {
    parts.push(`Changed files (${changedFiles.length}): ${changedFiles.join(", ")}`);
  }
  if (detail.testReport) {
    const tr = detail.testReport;
    const testParts: string[] = [];
    if (typeof tr.passedCount === "number" && typeof tr.totalCount === "number") {
      const inlineMark = typeof tr.inlinePassed === "boolean" ? (tr.inlinePassed ? " ✓" : " ✗") : "";
      testParts.push(`Inline tests: ${tr.passedCount}/${tr.totalCount}${inlineMark}`);
    }
    if (tr.backgroundStatus) {
      const bgDetail = tr.backgroundSummary ? ` (${scrubSecrets(tr.backgroundSummary)})` : "";
      testParts.push(`Background tests: ${tr.backgroundStatus}${bgDetail}`);
    }
    if (testParts.length > 0) {
      parts.push(testParts.join(" | "));
    }
  }

  const rawDiff = detail.patchDiff ?? detail.diff;
  const safePrUrl = sanitizeSafeHttpUrl(detail.prUrl);
  const artifact: ArtifactBubbleData = {
    id,
    changedFiles,
    diff: rawDiff ? scrubSecrets(rawDiff) : undefined,
    status: detail.status,
    branchName,
    ...(safePrUrl ? { prUrl: safePrUrl } : {}),
    ...(safePrUrl && typeof detail.prNumber === "number" ? { prNumber: detail.prNumber } : {}),
  };

  return {
    userMessage,
    assistantMessage: scrubSecrets(parts.join(" · ")),
    artifact,
  };
}

export function isAuthFailure(status?: number, message?: string, errorCode?: string): boolean {
  if (status === 401) {
    return true;
  }
  if (errorCode && AUTH_ERROR_CODES.has(errorCode.toLowerCase())) {
    return true;
  }
  if (message && AUTH_ERROR_PATTERN.test(message)) {
    return true;
  }
  return false;
}

const WIDGET_STYLES = `
:host {
  all: initial;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  color: #0f172a;
}
.preview-bar {
  position: fixed;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147482999;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: center;
  gap: 6px 8px;
  padding: 6px 12px;
  border-radius: 20px;
  background: rgba(15, 23, 42, 0.94);
  backdrop-filter: blur(8px);
  color: #ffffff;
  font-size: 12px;
  white-space: nowrap;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.34);
  border: 1px solid rgba(148, 163, 184, 0.35);
  max-width: calc(100vw - 24px);
}
@media (max-width: 900px) {
  .preview-bar {
    flex-wrap: wrap;
    white-space: normal;
  }
}
.preview-bar[hidden] { display: none; }
.preview-bar strong { color: #93c5fd; }
.bar-btn {
  min-height: 28px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid #475569;
  background: #1e293b;
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.bar-btn:hover:not(:disabled) { background: #334155; }
.bar-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.bar-btn-pr { background: #15803d; border-color: #22c55e; color: #ffffff; }
.bar-btn-pr:hover:not(:disabled) { background: #166534; }
.bar-btn-warn { background: #b45309; border-color: #d97706; color: #ffffff; }
.bar-btn-warn:hover:not(:disabled) { background: #92400e; }
.bar-btn-accept { background: #1d4ed8; border-color: #3b82f6; }
.bar-btn-accept:hover:not(:disabled) { background: #1e40af; }
.bar-status { font-size: 11px; color: #cbd5e1; display: inline-flex; align-items: center; gap: 6px; }
.bar-status[hidden] { display: none; }
.bar-status a { color: #86efac; font-weight: 700; text-decoration: underline; }
.bar-status-warn { color: #fcd34d; }
.bar-status-warn a { color: #fde68a; }
.bar-status-error { color: #fca5a5; }
.pill-wrap {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 2147483000;
}
.pill {
  min-width: 44px;
  min-height: 44px;
  padding: 10px 18px;
  border: 2px solid transparent;
  border-radius: 999px;
  background: #1d4ed8;
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.22);
}
.pill:hover { background: #1e40af; }
.pill:focus-visible, .btn:focus-visible, .mini-btn:focus-visible, .bar-btn:focus-visible, .pr-link:focus-visible, .bar-status a:focus-visible, input:focus-visible, textarea:focus-visible {
  outline: 3px solid #1d4ed8;
  outline-offset: 2px;
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483001;
  background: transparent;
  pointer-events: none;
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  padding: 20px;
}
.backdrop[hidden] { display: none; }
.dialog {
  pointer-events: auto;
  width: 100%;
  max-width: 440px;
  height: min(640px, 86vh);
  display: flex;
  flex-direction: column;
  background: #ffffff;
  color: #0f172a;
  border-radius: 14px;
  border: 1px solid #cbd5e1;
  box-shadow: 0 20px 48px rgba(15, 23, 42, 0.22);
  overflow: hidden;
  box-sizing: border-box;
}
.dev-only { display: none; }
.dialog[data-dev-mode="true"] .dev-only,
.preview-bar[data-dev-mode="true"] .dev-only { display: inline-flex; }
.dialog[data-dev-mode="true"] .dev-only-block { display: block; }
.dev-only-block { display: none; }
.fence-select {
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  color: #1e293b;
  background: #e2e8f0;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 4px 6px;
  flex: 1 1 140px;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fence-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  width: 100%;
}
.pick-btn {
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  color: #1d4ed8;
  background: #eff6ff;
  border: 1px solid #93c5fd;
  border-radius: 6px;
  padding: 4px 8px;
  cursor: pointer;
  flex-shrink: 0;
  white-space: nowrap;
}
.pick-btn.is-picking { background: #1d4ed8; color: #ffffff; border-color: #1d4ed8; }
.fence-desc { font-size: 11px; color: #475569; padding: 6px 14px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
.chips-row { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 14px; background: #f8fafc; border-top: 1px solid #e2e8f0; }
.chips-row[hidden] { display: none; }
.chip {
  font: inherit;
  font-size: 11px;
  color: #1e293b;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 999px;
  padding: 4px 10px;
  cursor: pointer;
  text-align: left;
}
.chip:hover { border-color: #1d4ed8; background: #eff6ff; }
.highlight-box {
  position: fixed;
  z-index: 2147482998;
  pointer-events: none;
  border: 2px solid #2563eb;
  background: rgba(37, 99, 235, 0.1);
  border-radius: 8px;
  transition: all 80ms ease-out;
}
.highlight-box[hidden] { display: none; }
.highlight-tag {
  position: absolute;
  top: -22px;
  left: 0;
  padding: 2px 8px;
  border-radius: 6px;
  background: #1d4ed8;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}
.header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 14px;
  background: #f8fafc;
  border-bottom: 1px solid #e2e8f0;
  box-sizing: border-box;
}
.header-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}
.title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: #0f172a;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1 1 auto;
}
.subtitle { font-size: 11px; color: #475569; margin-top: 2px; }
.header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  flex-wrap: wrap;
}
.header-actions .btn {
  min-width: 38px;
  min-height: 36px;
  padding: 6px 10px;
  font-size: 12px;
}
.preflight-banner {
  padding: 10px 14px;
  background: #fffbeb;
  color: #92400e;
  border-bottom: 1px solid #fcd34d;
  font-size: 12px;
  line-height: 1.4;
}
.preflight-banner[hidden] { display: none; }
.preflight-text { font-weight: 600; }
.settings {
  padding: 12px 16px;
  background: #f1f5f9;
  border-bottom: 1px solid #cbd5e1;
  font-size: 13px;
}
.settings[hidden] { display: none; }
.settings-meta { font-size: 12px; color: #334155; margin-bottom: 8px; }
.checkbox-row { display: flex; align-items: center; gap: 8px; font-weight: 600; cursor: pointer; min-height: 32px; }
.field { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.field[hidden] { display: none; }
.field label { font-size: 12px; font-weight: 600; color: #0f172a; }
input[type="password"], textarea {
  font: inherit;
  font-size: 14px;
  color: #0f172a;
  background: #ffffff;
  border: 1px solid #64748b;
  border-radius: 8px;
  padding: 8px 10px;
}
.messages {
  flex: 1;
  overflow-y: auto;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: #ffffff;
}
.msg {
  max-width: 92%;
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 13px;
  line-height: 1.45;
  word-break: break-word;
}
.msg-user {
  align-self: flex-end;
  background: #1d4ed8;
  color: #ffffff;
  border-bottom-right-radius: 4px;
}
.msg-assistant {
  align-self: flex-start;
  background: #f1f5f9;
  color: #0f172a;
  border: 1px solid #cbd5e1;
  border-bottom-left-radius: 4px;
}
.msg-error {
  background: #fef2f2;
  color: #991b1b;
  border-color: #fecaca;
}
.steps { margin: 6px 0 0; padding: 0; list-style: none; font-size: 12px; color: #334155; }
.steps li { display: flex; justify-content: space-between; gap: 8px; padding: 2px 0; }
.step-done { color: #166534; font-weight: 600; }
.step-running { color: #1d4ed8; font-weight: 600; }
.step-failed { color: #991b1b; font-weight: 600; }
.reasoning { margin-top: 8px; font-size: 12px; color: #334155; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px 8px; }
.reasoning summary { cursor: pointer; font-weight: 600; color: #0f172a; }
.sent-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 6px; }
.sent-badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
.sent-frustrated { background: #fee2e2; color: #991b1b; }
.sent-confused { background: #fef3c7; color: #92400e; }
.sent-positive { background: #dcfce7; color: #166534; }
.sent-neutral { background: #e2e8f0; color: #1e293b; }
.retention-card { margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: #ffffff; border: 1px solid #bfdbfe; border-left: 3px solid #1d4ed8; font-size: 12px; color: #1e293b; }
.files-line { margin-top: 6px; font-size: 11px; color: #475569; }
.actions-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.mini-btn {
  min-height: 32px;
  padding: 5px 10px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid #64748b;
  background: #ffffff;
  color: #0f172a;
}
.mini-btn-primary { background: #1d4ed8; color: #ffffff; border-color: #1d4ed8; }
.mini-btn-primary:hover { background: #1e40af; }
.mini-btn-pr { background: #166534; color: #ffffff; border-color: #166534; }
.mini-btn-pr:hover:not(:disabled) { background: #14532d; }
.mini-btn-warn { background: #b45309; color: #ffffff; border-color: #d97706; }
.mini-btn-warn:hover:not(:disabled) { background: #92400e; }
.mini-btn-accept { background: #166534; color: #ffffff; border-color: #166534; }
.mini-btn-danger { color: #991b1b; border-color: #ef4444; }
.mini-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.diff-box {
  margin: 8px 0 0;
  padding: 8px;
  border-radius: 8px;
  background: #0f172a;
  color: #e2e8f0;
  font-size: 11px;
  line-height: 1.4;
  max-height: 200px;
  overflow: auto;
  white-space: pre;
}
.status-note { margin-top: 6px; font-size: 12px; font-weight: 600; color: #166534; }
.status-note-error { color: #991b1b; }
.pr-link { color: #1d4ed8; font-weight: 700; text-decoration: underline; }
.pr-link:hover { color: #1e40af; }
.pr-dry-run { color: #0f172a; font-weight: 500; }
.pr-dry-run-msg { margin-bottom: 6px; font-weight: 600; color: #92400e; }
.pr-cli-details { margin-top: 6px; font-size: 11px; color: #334155; }
.pr-cli-details summary { cursor: pointer; font-weight: 600; color: #92400e; }
.pr-cmd-code {
  display: block;
  margin: 4px 0 6px;
  padding: 6px 8px;
  border-radius: 6px;
  background: #0f172a;
  color: #e2e8f0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.4;
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-all;
}
.composer {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 12px 14px;
  background: #f8fafc;
  border-top: 1px solid #e2e8f0;
}
.composer textarea {
  flex: 1;
  min-height: 44px;
  max-height: 120px;
  resize: none;
}
.btn {
  min-width: 44px;
  min-height: 44px;
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.btn-secondary { background: #ffffff; color: #0f172a; border: 1px solid #64748b; }
.btn-primary { background: #1d4ed8; color: #ffffff; border: 1px solid #1d4ed8; }
.btn-primary:hover { background: #1e40af; }
.btn-primary:disabled { opacity: 0.6; cursor: not-allowed; }
`;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined"
    ? HTMLElement
    : (class {} as unknown as typeof HTMLElement);

export class ExpFeedbackWidget extends BaseHTMLElement {
  static get observedAttributes(): string[] {
    return [
      "endpoint",
      "feature-id",
      "trigger",
      "mode",
      "provider",
      "model",
      "label",
      "reviewer-artifact",
    ];
  }

  private readonly shadow: ShadowRoot | null = null;
  private readonly errorRing = new ConsoleErrorRing();
  private readonly externalTriggerCleanups: Array<() => void> = [];
  private selectorTriggerCleanups: Array<() => void> = [];
  private readonly history: StoredTurn[] = [];
  private readonly artifactPrControls = new Map<string, ArtifactPrControl[]>();
  private readonly submittingPrIds = new Set<string>();
  private restoreConsole: (() => void) | null = null;
  private isOpen = false;
  private lastFocused: HTMLElement | null = null;
  private activeContext: FeedbackContext | null = null;
  private activeArtifactId: string | null = null;
  private selectedFeatureId: string | null = null;
  private devMode = false;
  private features: FeatureManifestMeta[] = [];
  private pickCleanup: (() => void) | null = null;
  private highlightTimer: ReturnType<typeof setTimeout> | null = null;
  private overrideProvider: ModelProvider | null = null;
  private overrideModel: string | null = null;
  private overrideMode: ModelAuthMode | null = null;
  private preloadingReviewerArtifactId: string | null = null;

  constructor() {
    super();
    if (typeof this.attachShadow === "function") {
      this.shadow = this.attachShadow({ mode: "open" });
      this.render();
    }
  }

  connectedCallback(): void {
    this.installConsoleCapture();
    this.bindSelectorTriggers();
    this.syncAttributesToForm();
    this.restoreDevMode();
    this.restoreSessionHistory();
    void this.syncFeatures();
    void this.syncActivePreviewBar();
    void this.preloadReviewerArtifactContext();
    try {
      if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(OPEN_STORAGE_KEY) === "1") {
        this.open();
      }
    } catch {
      // Ignore storage access errors
    }
  }

  disconnectedCallback(): void {
    this.stopPickMode();
    if (typeof document !== "undefined" && document.documentElement?.dataset) {
      delete document.documentElement.dataset.efwDrawerOpen;
    }
    if (this.highlightTimer) {
      clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
    this.restoreConsole?.();
    this.restoreConsole = null;
    this.clearSelectorTriggers();
    for (const cleanup of this.externalTriggerCleanups.splice(0)) {
      cleanup();
    }
  }

  attributeChangedCallback(name: string): void {
    if (name === "trigger") {
      this.bindSelectorTriggers();
    } else if (name === "reviewer-artifact") {
      void this.preloadReviewerArtifactContext();
    } else {
      this.syncAttributesToForm();
    }
  }

  get endpoint(): string {
    return this.getAttribute?.("endpoint") || "/__feedback/submit";
  }

  get jobsEndpoint(): string {
    return this.endpoint.endsWith("/submit")
      ? `${this.endpoint.slice(0, -"/submit".length)}/jobs`
      : "/__feedback/jobs";
  }

  get feedbackBasePath(): string {
    const idx = this.endpoint.indexOf("/__feedback");
    if (idx >= 0) {
      return `${this.endpoint.slice(0, idx)}/__feedback`;
    }
    return "/__feedback";
  }

  get featureId(): string {
    return this.getAttribute?.("feature-id") || "default";
  }

  get reviewerArtifactId(): string | null {
    const attr = this.getAttribute?.("reviewer-artifact")?.trim();
    if (attr) {
      return attr;
    }
    try {
      if (typeof window !== "undefined" && window.location?.search) {
        const param = new URLSearchParams(window.location.search).get("guest_preview")?.trim();
        if (param) {
          return param;
        }
      }
    } catch {
      // Ignore malformed search params
    }
    return null;
  }

  get consoleErrors() {
    return this.errorRing.entries();
  }

  attachTrigger(el: HTMLElement): () => void {
    const handler = (ev: Event) => {
      ev.preventDefault();
      this.open(el);
    };
    el.addEventListener("click", handler);
    const cleanup = () => el.removeEventListener("click", handler);
    this.externalTriggerCleanups.push(cleanup);
    return cleanup;
  }

  open(triggerTarget?: HTMLElement | null): void {
    if (!this.shadow) {
      return;
    }
    this.lastFocused =
      triggerTarget ||
      (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);

    const route =
      typeof window !== "undefined" && window.location
        ? `${window.location.pathname}${window.location.search}${window.location.hash}`
        : "/";
    const viewport =
      typeof window !== "undefined"
        ? { width: window.innerWidth, height: window.innerHeight }
        : undefined;

    this.activeContext = captureFeedbackContext({
      target: triggerTarget || this.lastFocused || this,
      fallbackFeatureId: this.featureId,
      route,
      consoleErrors: this.errorRing.entries(),
      viewport,
    });

    this.isOpen = true;
    if (typeof document !== "undefined" && document.documentElement?.dataset) {
      document.documentElement.dataset.efwDrawerOpen = "true";
    }
    const backdrop = this.shadow.getElementById("efw-backdrop");
    if (backdrop) {
      backdrop.hidden = false;
    }
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(OPEN_STORAGE_KEY, "1");
      }
    } catch {
      // Ignore storage errors
    }
    this.updateContextSummary();
    void this.checkPreflightHealth();
    const promptEl = this.shadow.getElementById("efw-prompt") as HTMLTextAreaElement | null;
    promptEl?.focus();
  }

  close(): void {
    if (!this.shadow) {
      return;
    }
    this.isOpen = false;
    if (typeof document !== "undefined" && document.documentElement?.dataset) {
      delete document.documentElement.dataset.efwDrawerOpen;
    }
    const backdrop = this.shadow.getElementById("efw-backdrop");
    if (backdrop) {
      backdrop.hidden = true;
    }
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem(OPEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
    const apiKeyInput = this.shadow.getElementById("efw-apikey") as HTMLInputElement | null;
    if (apiKeyInput) {
      apiKeyInput.value = "";
    }
    this.lastFocused?.focus?.();
  }

  private render(): void {
    if (!this.shadow) {
      return;
    }
    const label = escapeHtml(this.getAttribute?.("label") || "Refine Feature");
    const activeModel = escapeHtml(this.getAttribute?.("model") || DEFAULT_MODEL_NAME);

    this.shadow.innerHTML = `
      <style>${WIDGET_STYLES}</style>
      <div id="efw-highlight-box" class="highlight-box" hidden>
        <span id="efw-highlight-tag" class="highlight-tag"></span>
      </div>
      <div id="efw-preview-bar" class="preview-bar" hidden>
        <span id="efw-preview-bar-label">Showing Live Prototype</span>
        <button id="efw-bar-chat" type="button" class="bar-btn">Keep Iterating</button>
        <button id="efw-bar-submit-pr" type="button" class="bar-btn bar-btn-pr">Submit PR</button>
        <button id="efw-bar-accept" type="button" class="bar-btn bar-btn-accept dev-only">Accept to Branch</button>
        <button id="efw-bar-revert" type="button" class="bar-btn">Reset to Original</button>
        <span id="efw-bar-pr-status" class="bar-status" hidden></span>
      </div>
      <div class="pill-wrap">
        <slot name="trigger">
          <button id="efw-default-trigger" part="trigger-pill" type="button" class="pill" aria-haspopup="dialog">
            ${label}
          </button>
        </slot>
      </div>
      <div id="efw-backdrop" class="backdrop" hidden>
        <div id="efw-dialog" class="dialog" role="dialog" aria-modal="false" aria-labelledby="efw-title">
          <div class="header">
            <div class="header-top">
              <h2 id="efw-title" class="title">${label}</h2>
              <div class="header-actions">
                <button id="efw-clear-chat" type="button" class="btn btn-secondary" aria-label="Clear chat history">Clear</button>
                <button id="efw-settings-toggle" type="button" class="btn btn-secondary" aria-expanded="false" aria-controls="efw-settings" aria-label="Settings">&#9881;</button>
                <button id="efw-close" type="button" class="btn btn-secondary" aria-label="Close refinement chat">Close</button>
              </div>
            </div>
            <div id="efw-meta" class="fence-row">
              <select id="efw-feature-select" class="fence-select" aria-label="Fenced feature area">
                <option value="${escapeHtml(this.featureId)}">${escapeHtml(this.featureId)}</option>
              </select>
              <button id="efw-pick-fence" type="button" class="pick-btn" title="Click a region on the page to target it">&#127919; Pick Area</button>
            </div>
          </div>

          <div id="efw-fence-desc" class="fence-desc" hidden></div>

          <div id="efw-preflight" class="preflight-banner" role="alert" hidden></div>

          <div id="efw-settings" class="settings" hidden>
            <div id="efw-model-badge" class="settings-meta">Pre-configured model: <strong>${activeModel}</strong></div>
            <label class="checkbox-row" for="efw-dev-mode-toggle">
              <input id="efw-dev-mode-toggle" type="checkbox" />
              <span>Developer mode (diffs &amp; git branches)</span>
            </label>
            <label class="checkbox-row" for="efw-byok-toggle">
              <input id="efw-byok-toggle" type="checkbox" />
              <span>Use my own Gemini API key (BYOK)</span>
            </label>
            <div id="efw-apikey-wrap" class="field" hidden>
              <label for="efw-apikey">Gemini API Key (in-memory only)</label>
              <input id="efw-apikey" name="apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="AIza..." />
            </div>
          </div>

          <div id="efw-messages" class="messages" role="log" aria-live="polite" aria-label="Refinement conversation">
            <div class="msg msg-assistant">
              Tell me what feels frustrating, missing, or could make this feature awesome. I'll research the approach and let you build a live interactive prototype right here or file a detailed report.
            </div>
          </div>

          <div id="efw-chips" class="chips-row" hidden></div>

          <form id="efw-form" class="composer">
            <textarea id="efw-prompt" name="prompt" required placeholder="Describe an idea, friction, or new capability (Enter to send)..."></textarea>
            <button id="efw-submit" type="submit" class="btn btn-primary">Send</button>
          </form>
        </div>
      </div>
    `;

    const slot = this.shadow.querySelector('slot[name="trigger"]') as HTMLSlotElement | null;
    slot?.addEventListener("click", (ev) => {
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      this.open(target);
    });

    const settingsBtn = this.shadow.getElementById("efw-settings-toggle");
    const settingsPanel = this.shadow.getElementById("efw-settings");
    const devModeToggle = this.shadow.getElementById("efw-dev-mode-toggle") as HTMLInputElement | null;
    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const featureSelect = this.shadow.getElementById("efw-feature-select") as HTMLSelectElement | null;
    const clearBtn = this.shadow.getElementById("efw-clear-chat");
    const closeBtn = this.shadow.getElementById("efw-close");
    const dialog = this.shadow.getElementById("efw-dialog");
    const form = this.shadow.getElementById("efw-form") as HTMLFormElement | null;
    const promptEl = this.shadow.getElementById("efw-prompt") as HTMLTextAreaElement | null;

    this.shadow.getElementById("efw-bar-chat")?.addEventListener("click", () => this.open());
    this.shadow.getElementById("efw-bar-submit-pr")?.addEventListener("click", () => {
      void this.handlePreviewBarSubmitPr();
    });
    this.shadow.getElementById("efw-bar-revert")?.addEventListener("click", () => void this.revertPreviewInPlace());
    this.shadow.getElementById("efw-bar-accept")?.addEventListener("click", () => {
      if (this.activeArtifactId) {
        void this.mutateArtifactStatus(this.activeArtifactId, "accept");
      }
    });

    featureSelect?.addEventListener("change", () => {
      this.selectedFeatureId = featureSelect.value || this.featureId;
      this.renderSelectedFeatureMeta();
      this.flashFeatureHighlight(this.selectedFeatureId);
    });

    this.shadow.getElementById("efw-pick-fence")?.addEventListener("click", () => {
      if (this.pickCleanup) {
        this.stopPickMode();
      } else {
        this.startPickMode();
      }
    });

    devModeToggle?.addEventListener("change", () => {
      this.setDevMode(Boolean(devModeToggle.checked));
    });

    clearBtn?.addEventListener("click", () => this.clearChatHistory());
    settingsBtn?.addEventListener("click", () => {
      if (!settingsPanel) return;
      const nextHidden = !settingsPanel.hidden;
      settingsPanel.hidden = nextHidden;
      settingsBtn.setAttribute("aria-expanded", String(!nextHidden));
    });

    byokToggle?.addEventListener("change", () => {
      this.overrideMode = null;
      this.toggleByokVisibility();
      this.syncPreflightBannerForAuth();
    });
    const apiKeyInput = this.shadow.getElementById("efw-apikey") as HTMLInputElement | null;
    apiKeyInput?.addEventListener("input", () => {
      this.syncPreflightBannerForAuth();
    });
    closeBtn?.addEventListener("click", () => this.close());

    dialog?.addEventListener("keydown", (ev) => this.handleDialogKeydown(ev));
    promptEl?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        void this.handleSubmit();
      }
    });
    form?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      void this.handleSubmit();
    });
  }

  private handleDialogKeydown(ev: KeyboardEvent): void {
    if (!this.isOpen || !this.shadow) {
      return;
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      this.close();
      return;
    }
    if (ev.key === "Tab") {
      const dialog = this.shadow.getElementById("efw-dialog");
      if (!dialog) {
        return;
      }
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => !el.closest("[hidden]"));
      if (focusables.length === 0) {
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = this.shadow.activeElement as HTMLElement | null;
      if (ev.shiftKey && active === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && active === last) {
        ev.preventDefault();
        first.focus();
      }
    }
  }

  private toggleByokVisibility(): void {
    if (!this.shadow) {
      return;
    }
    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const wrap = this.shadow.getElementById("efw-apikey-wrap");
    const apiKeyInput = this.shadow.getElementById("efw-apikey") as HTMLInputElement | null;
    const enabled = Boolean(byokToggle?.checked);
    if (wrap) {
      wrap.hidden = !enabled;
    }
    if (!enabled && apiKeyInput) {
      apiKeyInput.value = "";
    }
  }

  private syncAttributesToForm(): void {
    if (!this.shadow) {
      return;
    }
    const mode = this.overrideMode || this.getAttribute?.("mode");
    const provider = this.overrideProvider || this.getAttribute?.("provider") || DEFAULT_MODEL_PROVIDER;
    const model = this.overrideModel || this.getAttribute?.("model") || DEFAULT_MODEL_NAME;
    const label = this.getAttribute?.("label");

    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const badgeEl = this.shadow.getElementById("efw-model-badge");
    const triggerEl = this.shadow.getElementById("efw-default-trigger");
    const titleEl = this.shadow.getElementById("efw-title");

    if (byokToggle && mode) {
      byokToggle.checked = mode === "byok";
    }
    if (badgeEl) {
      const providerSuffix = provider !== DEFAULT_MODEL_PROVIDER ? ` (${escapeHtml(provider)})` : "";
      badgeEl.innerHTML = `Pre-configured model: <strong>${escapeHtml(model)}</strong>${providerSuffix}`;
    }
    if (label && triggerEl) {
      triggerEl.textContent = label;
    }
    if (label && titleEl) {
      titleEl.textContent = label;
    }
    this.toggleByokVisibility();
  }

  private openByokSettings(): void {
    if (!this.shadow) {
      return;
    }
    const settingsPanel = this.shadow.getElementById("efw-settings");
    const settingsBtn = this.shadow.getElementById("efw-settings-toggle");
    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const apiKeyInput = this.shadow.getElementById("efw-apikey") as HTMLInputElement | null;
    if (settingsPanel) {
      settingsPanel.hidden = false;
    }
    settingsBtn?.setAttribute("aria-expanded", "true");
    if (byokToggle) {
      byokToggle.checked = true;
    }
    this.overrideMode = null;
    this.toggleByokVisibility();
    apiKeyInput?.focus();
  }

  private switchToLocalOllama(): void {
    this.overrideProvider = LOCAL_OLLAMA_PROVIDER;
    this.overrideModel = LOCAL_OLLAMA_MODEL;
    this.overrideMode = "pool";
    if (typeof this.setAttribute === "function") {
      this.setAttribute("provider", LOCAL_OLLAMA_PROVIDER);
      this.setAttribute("model", LOCAL_OLLAMA_MODEL);
      this.setAttribute("mode", "pool");
    }
    if (!this.shadow) {
      return;
    }
    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    if (byokToggle) {
      byokToggle.checked = false;
    }
    this.toggleByokVisibility();
    const badgeEl = this.shadow.getElementById("efw-model-badge");
    if (badgeEl) {
      badgeEl.innerHTML = `Pre-configured model: <strong>${escapeHtml(LOCAL_OLLAMA_MODEL)}</strong> (${escapeHtml(LOCAL_OLLAMA_PROVIDER)})`;
    }
    this.hidePreflightBanner();
  }

  private hasClientAuthBypass(): boolean {
    const provider = this.overrideProvider || this.getAttribute?.("provider") || DEFAULT_MODEL_PROVIDER;
    if (provider === LOCAL_OLLAMA_PROVIDER) {
      return true;
    }
    const byokToggle = this.shadow?.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const apiKeyEl = this.shadow?.getElementById("efw-apikey") as HTMLInputElement | null;
    if (byokToggle?.checked && apiKeyEl && apiKeyEl.value.trim().length > 0) {
      return true;
    }
    return false;
  }

  private syncPreflightBannerForAuth(): void {
    if (this.hasClientAuthBypass()) {
      this.hidePreflightBanner();
    }
  }

  private hidePreflightBanner(): void {
    const banner = this.shadow?.getElementById("efw-preflight");
    if (banner) {
      banner.hidden = true;
      banner.innerHTML = "";
    }
  }

  private showPreflightBanner(message: string): void {
    if (!this.shadow || typeof document === "undefined") {
      return;
    }
    const banner = this.shadow.getElementById("efw-preflight");
    if (!banner) {
      return;
    }
    banner.innerHTML = "";

    const textEl = document.createElement("div");
    textEl.className = "preflight-text";
    textEl.textContent = message;
    banner.appendChild(textEl);

    const actionRow = document.createElement("div");
    actionRow.className = "actions-row";

    const byokBtn = document.createElement("button");
    byokBtn.type = "button";
    byokBtn.className = "mini-btn";
    byokBtn.setAttribute("data-action", "open-byok");
    byokBtn.textContent = "Open Settings (BYOK)";
    byokBtn.addEventListener("click", () => {
      this.openByokSettings();
    });
    actionRow.appendChild(byokBtn);

    const ollamaBtn = document.createElement("button");
    ollamaBtn.type = "button";
    ollamaBtn.className = "mini-btn";
    ollamaBtn.setAttribute("data-action", "switch-ollama");
    ollamaBtn.textContent = "Switch to Local Ollama";
    ollamaBtn.addEventListener("click", () => {
      this.switchToLocalOllama();
    });
    actionRow.appendChild(ollamaBtn);

    banner.appendChild(actionRow);
    banner.hidden = false;
  }

  private async checkPreflightHealth(): Promise<void> {
    if (!this.shadow || typeof fetch !== "function") {
      return;
    }
    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    if (this.hasClientAuthBypass() || Boolean(byokToggle?.checked && this.getAttribute?.("mode") === "byok")) {
      this.hidePreflightBanner();
      return;
    }
    try {
      const res = await fetch(`${this.feedbackBasePath}/health`);
      if (!res.ok) {
        return;
      }
      const data = (await res.json().catch(() => null)) as FeedbackHealthResponse | null;
      if (!data || typeof data !== "object") {
        return;
      }
      if (this.hasClientAuthBypass()) {
        this.hidePreflightBanner();
        return;
      }
      const activeProvider = this.overrideProvider || this.getAttribute?.("provider") || DEFAULT_MODEL_PROVIDER;
      const warning = formatPreflightWarning(data, activeProvider);
      if (warning) {
        this.showPreflightBanner(warning);
      } else {
        this.hidePreflightBanner();
      }
    } catch {
      // Silently ignore 404/network errors for backends that do not expose /health
    }
  }

  private restoreDraftPrompt(prompt: string): void {
    const promptEl = this.shadow?.getElementById("efw-prompt") as HTMLTextAreaElement | null;
    if (promptEl && promptEl.value.trim() === "" && prompt.trim() !== "") {
      promptEl.value = prompt;
    }
  }

  private setDevMode(enabled: boolean): void {
    this.devMode = enabled;
    const dialog = this.shadow?.getElementById("efw-dialog");
    const bar = this.shadow?.getElementById("efw-preview-bar");
    const toggle = this.shadow?.getElementById("efw-dev-mode-toggle") as HTMLInputElement | null;
    if (dialog) dialog.setAttribute("data-dev-mode", String(enabled));
    if (bar) bar.setAttribute("data-dev-mode", String(enabled));
    if (toggle) toggle.checked = enabled;
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(DEV_MODE_STORAGE_KEY, enabled ? "1" : "0");
      }
    } catch {
      // Ignore storage errors
    }
  }

  private restoreDevMode(): void {
    try {
      const saved = typeof localStorage !== "undefined" ? localStorage.getItem(DEV_MODE_STORAGE_KEY) : null;
      this.setDevMode(saved === "1");
    } catch {
      this.setDevMode(false);
    }
  }

  private updateContextSummary(): void {
    if (!this.shadow || !this.activeContext) {
      return;
    }
    const select = this.shadow.getElementById("efw-feature-select") as HTMLSelectElement | null;
    const targetFeature = this.selectedFeatureId || this.activeContext.featureId || this.featureId;
    if (select && Array.from(select.options).some((o) => o.value === targetFeature)) {
      select.value = targetFeature;
    }
    this.renderSelectedFeatureMeta();
  }

  private getEffectiveElementRect(el: Element): DOMRect | null {
    const direct = el.getBoundingClientRect();
    if (direct.width > 0 && direct.height > 0) {
      return direct;
    }
    // Support wrapper elements with `display: contents`
    const first = el.firstElementChild;
    return first ? first.getBoundingClientRect() : null;
  }

  private highlightFeatureElement(featureId: string, el?: Element | null): void {
    if (!this.shadow || typeof document === "undefined") return;
    const box = this.shadow.getElementById("efw-highlight-box");
    const tag = this.shadow.getElementById("efw-highlight-tag");
    if (!box || !tag) return;
    const target = el || document.querySelector(`[data-feature-id="${featureId}"]`);
    if (!target) {
      box.hidden = true;
      return;
    }
    const rect = this.getEffectiveElementRect(target);
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      box.hidden = true;
      return;
    }
    const meta = this.features.find((f) => f.featureId === featureId);
    box.style.left = `${Math.max(2, rect.left)}px`;
    box.style.top = `${Math.max(2, rect.top)}px`;
    box.style.width = `${Math.max(20, rect.width)}px`;
    box.style.height = `${Math.max(20, rect.height)}px`;
    tag.textContent = meta ? `${meta.label} (${featureId})` : featureId;
    box.hidden = false;
  }

  private flashFeatureHighlight(featureId: string): void {
    this.highlightFeatureElement(featureId);
    if (this.highlightTimer) clearTimeout(this.highlightTimer);
    this.highlightTimer = setTimeout(() => {
      if (!this.pickCleanup && this.shadow) {
        const box = this.shadow.getElementById("efw-highlight-box");
        if (box) box.hidden = true;
      }
    }, 1200);
  }

  private resolveFeatureAtPoint(clientX: number, clientY: number, rawTarget: EventTarget | null): { featureId: string; el: Element } | null {
    if (rawTarget instanceof Element) {
      const closest = rawTarget.closest("[data-feature-id]");
      const fid = closest?.getAttribute("data-feature-id");
      if (closest && fid) {
        return { featureId: fid, el: closest };
      }
    }
    if (typeof document !== "undefined") {
      const candidates = Array.from(document.querySelectorAll("[data-feature-id]"));
      for (let i = candidates.length - 1; i >= 0; i -= 1) {
        const el = candidates[i];
        const fid = el.getAttribute("data-feature-id");
        if (!fid) continue;
        const rect = this.getEffectiveElementRect(el);
        if (rect && clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
          return { featureId: fid, el };
        }
      }
    }
    return null;
  }

  private startPickMode(): void {
    if (!this.shadow || typeof document === "undefined") return;
    this.stopPickMode();
    const pickBtn = this.shadow.getElementById("efw-pick-fence");
    if (pickBtn) {
      pickBtn.classList.add("is-picking");
      pickBtn.textContent = "Click a page area...";
    }

    const onMove = (ev: MouseEvent) => {
      const path = ev.composedPath?.() ?? [];
      if (path.includes(this)) return;
      const match = this.resolveFeatureAtPoint(ev.clientX, ev.clientY, ev.target);
      if (match) {
        this.highlightFeatureElement(match.featureId, match.el);
      }
    };

    const onClick = (ev: MouseEvent) => {
      const path = ev.composedPath?.() ?? [];
      if (path.includes(this)) return;
      const match = this.resolveFeatureAtPoint(ev.clientX, ev.clientY, ev.target);
      ev.preventDefault();
      ev.stopPropagation();
      this.stopPickMode();
      if (match) {
        this.selectedFeatureId = match.featureId;
        const select = this.shadow?.getElementById("efw-feature-select") as HTMLSelectElement | null;
        if (select) {
          if (!Array.from(select.options).some((o) => o.value === match.featureId)) {
            const opt = document.createElement("option");
            opt.value = match.featureId;
            opt.textContent = match.featureId;
            select.appendChild(opt);
          }
          select.value = match.featureId;
        }
        this.activeContext = captureFeedbackContext({
          target: ev.target instanceof HTMLElement ? ev.target : (match.el as HTMLElement),
          fallbackFeatureId: match.featureId,
          route: typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/",
          consoleErrors: this.errorRing.entries(),
        });
        this.renderSelectedFeatureMeta();
        this.flashFeatureHighlight(match.featureId);
      }
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        this.stopPickMode();
      }
    };

    document.addEventListener("mousemove", onMove, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    this.pickCleanup = () => {
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }

  private stopPickMode(): void {
    this.pickCleanup?.();
    this.pickCleanup = null;
    if (!this.shadow) return;
    const pickBtn = this.shadow.getElementById("efw-pick-fence");
    if (pickBtn) {
      pickBtn.classList.remove("is-picking");
      pickBtn.innerHTML = "&#127919; Pick Area";
    }
    const box = this.shadow.getElementById("efw-highlight-box");
    if (box) box.hidden = true;
  }

  private renderSelectedFeatureMeta(): void {
    if (!this.shadow) return;
    const activeId = this.selectedFeatureId || this.activeContext?.featureId || this.featureId;
    const meta = this.features.find((f) => f.featureId === activeId);
    const descEl = this.shadow.getElementById("efw-fence-desc");
    const chipsEl = this.shadow.getElementById("efw-chips");
    if (descEl) {
      if (meta?.description) {
        const level = meta.customizability?.level === "full_prototype" ? "Full Prototype + Demo Data" : (meta.customizability?.level || "Scoped");
        descEl.textContent = `${meta.description} (${level})`;
        descEl.hidden = false;
      } else {
        descEl.hidden = true;
      }
    }
    if (chipsEl) {
      chipsEl.innerHTML = "";
      const prompts = meta?.customizability?.suggestedPrompts ?? [];
      for (const p of prompts.slice(0, 2)) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip";
        btn.textContent = p;
        btn.addEventListener("click", () => {
          const promptInput = this.shadow?.getElementById("efw-prompt") as HTMLTextAreaElement | null;
          if (promptInput) {
            promptInput.value = p;
            promptInput.focus();
          }
        });
        chipsEl.appendChild(btn);
      }
      chipsEl.hidden = prompts.length === 0;
    }
  }

  private async syncFeatures(): Promise<void> {
    if (!this.shadow || typeof fetch !== "function") return;
    const found: FeatureManifestMeta[] = [];
    try {
      const res = await fetch(`${this.feedbackBasePath}/features`);
      if (res.ok) {
        const data = (await res.json()) as { features?: FeatureManifestMeta[] };
        if (Array.isArray(data.features)) {
          found.push(...data.features);
        }
      }
    } catch {
      // Fall back to DOM discovery below
    }
    if (found.length === 0 && typeof document !== "undefined") {
      const seen = new Set<string>();
      for (const el of Array.from(document.querySelectorAll("[data-feature-id]"))) {
        const fid = el.getAttribute("data-feature-id");
        if (fid && !seen.has(fid)) {
          seen.add(fid);
          found.push({ featureId: fid, label: fid });
        }
      }
    }
    if (found.length > 0) {
      this.features = found;
      const select = this.shadow.getElementById("efw-feature-select") as HTMLSelectElement | null;
      if (select) {
        const current = this.selectedFeatureId || this.activeContext?.featureId || this.featureId;
        select.innerHTML = "";
        for (const f of found) {
          const opt = document.createElement("option");
          opt.value = f.featureId;
          opt.textContent = f.label;
          select.appendChild(opt);
        }
        if (Array.from(select.options).some((o) => o.value === current)) {
          select.value = current;
        }
      }
      this.renderSelectedFeatureMeta();
    }
  }

  private saveSessionHistory(): void {
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(this.history.slice(-12)));
      }
    } catch {
      // Ignore storage errors
    }
  }

  private restoreSessionHistory(): void {
    try {
      if (typeof sessionStorage === "undefined") return;
      const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as StoredTurn[];
      if (!Array.isArray(parsed)) return;
      for (const turn of parsed) {
        if (!turn || typeof turn.text !== "string") continue;
        const cleanArtifact: ArtifactBubbleData | undefined = turn.artifact
          ? (() => {
              const safePrUrl = sanitizeSafeHttpUrl(turn.artifact.prUrl);
              return {
                ...turn.artifact,
                ...(turn.artifact.branchName ? { branchName: scrubSecrets(turn.artifact.branchName) } : {}),
                ...(safePrUrl ? { prUrl: safePrUrl } : { prUrl: undefined }),
                ...(safePrUrl && typeof turn.artifact.prNumber === "number"
                  ? { prNumber: turn.artifact.prNumber }
                  : { prNumber: undefined }),
              };
            })()
          : undefined;
        const cleanTurn: StoredTurn = {
          role: turn.role === "assistant" ? "assistant" : "user",
          text: scrubSecrets(turn.text),
          ...(turn.isError ? { isError: true } : {}),
          ...(turn.isAuthError ? { isAuthError: true } : {}),
          ...(turn.retryPrompt ? { retryPrompt: scrubSecrets(turn.retryPrompt) } : {}),
          ...(turn.failedSteps ? { failedSteps: turn.failedSteps } : {}),
          ...(cleanArtifact ? { artifact: cleanArtifact } : {}),
          ...(turn.analysis ? { analysis: turn.analysis } : {}),
        };
        this.history.push(cleanTurn);
        this.appendMessage(cleanTurn.role, cleanTurn.text, {
          isError: cleanTurn.isError,
          isAuthError: cleanTurn.isAuthError,
          retryPrompt: cleanTurn.retryPrompt,
          failedSteps: cleanTurn.failedSteps,
          artifact: cleanTurn.artifact,
          analysis: cleanTurn.analysis,
        });
      }
    } catch {
      // Ignore malformed storage
    }
  }

  private clearChatHistory(): void {
    this.history.length = 0;
    this.artifactPrControls.clear();
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem(CHAT_STORAGE_KEY);
      }
    } catch {
      // Ignore
    }
    const log = this.shadow?.getElementById("efw-messages");
    if (log) {
      log.innerHTML =
        '<div class="msg msg-assistant">Tell me what feels frustrating, missing, or could make this feature awesome. I\'ll research the approach and let you build a live interactive prototype right here or file a detailed report.</div>';
    }
  }

  private async syncActivePreviewBar(): Promise<void> {
    if (!this.shadow || typeof fetch !== "function") return;
    try {
      const res = await fetch(`${this.feedbackBasePath}/preview/active`);
      if (!res.ok) return;
      const data = (await res.json()) as { activeArtifactId?: string | null };
      const bar = this.shadow.getElementById("efw-preview-bar");
      const label = this.shadow.getElementById("efw-preview-bar-label");
      if (data.activeArtifactId) {
        this.activeArtifactId = data.activeArtifactId;
        if (label) {
          label.innerHTML = `Showing Live Prototype <strong>(${escapeHtml(data.activeArtifactId)})</strong>`;
        }
        if (bar) bar.hidden = false;
        this.syncPreviewBarForActiveArtifact(data.activeArtifactId);
      } else if (!this.reviewerArtifactId) {
        this.activeArtifactId = null;
        if (bar) bar.hidden = true;
        const barStatus = this.shadow.getElementById("efw-bar-pr-status");
        if (barStatus) {
          this.clearElement(barStatus);
          barStatus.hidden = true;
        }
      }
      this.updateContextSummary();
    } catch {
      // Ignore offline/unit test mode
    }
  }

  private async preloadReviewerArtifactContext(): Promise<void> {
    if (!this.shadow || typeof fetch !== "function") {
      return;
    }
    const artifactId = this.reviewerArtifactId;
    if (!artifactId || this.preloadingReviewerArtifactId === artifactId) {
      return;
    }
    this.preloadingReviewerArtifactId = artifactId;
    try {
      const res = await fetch(`${this.feedbackBasePath}/artifacts/${encodeURIComponent(artifactId)}`);
      if (!res.ok) {
        return;
      }
      const detail = (await res.json().catch(() => null)) as ReviewerArtifactDetail | null;
      if (!detail || typeof detail !== "object") {
        return;
      }

      this.activeArtifactId = artifactId;
      if (detail.featureId && !this.selectedFeatureId) {
        this.selectedFeatureId = detail.featureId;
      }

      const hydratedTurns = normalizeConversationTurns(detail.conversation?.turns, this.history);
      const alreadySeeded = this.history.some((turn) => turn.artifact?.id === artifactId);
      if (!alreadySeeded) {
        for (const turn of hydratedTurns) {
          this.appendMessage(turn.role, turn.text);
          this.history.push(turn);
        }
        const { userMessage, assistantMessage, artifact } = formatReviewerPrExplanation(detail, artifactId);
        const promptNormalized = detail.prompt ? scrubSecrets(detail.prompt).trim() : "";
        const hasEquivalentUserTurn =
          hydratedTurns.length > 0 ||
          this.history.some((t) => {
            if (t.role !== "user") {
              return false;
            }
            const existing = scrubSecrets(t.text).trim();
            return (
              existing === userMessage.trim() ||
              (promptNormalized.length > 0 && existing === promptNormalized)
            );
          });
        if (!hasEquivalentUserTurn) {
          this.appendMessage("user", userMessage);
          this.history.push({ role: "user", text: userMessage });
        }
        this.appendMessage("assistant", assistantMessage, { artifact });
        this.history.push({ role: "assistant", text: assistantMessage, artifact });
        this.saveSessionHistory();
      } else if (hydratedTurns.length > 0) {
        const artifactIdx = this.history.findIndex((turn) => turn.artifact?.id === artifactId);
        const insertIdx =
          artifactIdx > 0 &&
          this.history[artifactIdx - 1].role === "user" &&
          this.history[artifactIdx - 1].text.startsWith("PR Request: ")
            ? artifactIdx - 1
            : artifactIdx;
        this.history.splice(insertIdx, 0, ...hydratedTurns);
        const log = this.shadow.getElementById("efw-messages");
        if (log) {
          this.clearElement(log);
          this.artifactPrControls.clear();
          for (const turn of this.history) {
            this.appendMessage(turn.role, turn.text, {
              isError: turn.isError,
              isAuthError: turn.isAuthError,
              retryPrompt: turn.retryPrompt,
              failedSteps: turn.failedSteps,
              artifact: turn.artifact,
              analysis: turn.analysis,
            });
          }
        }
        this.saveSessionHistory();
      }

      this.open();
    } catch {
      // Silently ignore offline/404/network errors
    } finally {
      if (this.preloadingReviewerArtifactId === artifactId) {
        this.preloadingReviewerArtifactId = null;
      }
    }
  }

  private async activatePreviewInPlace(artifactId: string): Promise<void> {
    const res = await fetch(`${this.feedbackBasePath}/preview/activate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ artifactId }),
    });
    if (res.ok && typeof window !== "undefined") {
      this.saveSessionHistory();
      window.location.reload();
    }
  }

  private async revertPreviewInPlace(): Promise<void> {
    const res = await fetch(`${this.feedbackBasePath}/preview/clear`, {
      method: "POST",
    });
    if (res.ok && typeof window !== "undefined") {
      this.saveSessionHistory();
      window.location.reload();
    }
  }

  private async mutateArtifactStatus(
    artifactId: string,
    action: "accept" | "reject",
    statusEl?: HTMLElement,
  ): Promise<void> {
    const res = await fetch(`${this.feedbackBasePath}/artifacts/${encodeURIComponent(artifactId)}/${action}`, {
      method: "POST",
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: string;
      promotedBranch?: string;
      branchName?: string;
      error?: string;
    };
    const promotedBranch = body.promotedBranch ?? body.branchName;
    const msgText = res.ok
      ? promotedBranch
        ? `Accepted -> promoted to branch ${promotedBranch}`
        : `Artifact ${action}ed (${body.status || action})`
      : `Error (${res.status}): ${body.error || "Action failed"}`;
    if (statusEl) {
      statusEl.textContent = msgText;
      statusEl.hidden = false;
    } else {
      this.appendMessage("assistant", msgText, { isError: !res.ok });
    }
  }

  private clearElement(el: HTMLElement): void {
    el.textContent = "";
    while (el.children && el.children.length > 0) {
      el.children[0].remove();
    }
  }

  private async copyTextToClipboard(text: string, btn: HTMLButtonElement): Promise<void> {
    try {
      if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === "function"
      ) {
        await navigator.clipboard.writeText(text);
        btn.textContent = "Copied ✓";
        return;
      }
      btn.textContent = "Copy unavailable";
    } catch {
      btn.textContent = "Copy failed";
    }
  }

  private findLatestArtifactPrControl(artifactId: string): ArtifactPrControl | null {
    const controls = this.artifactPrControls.get(artifactId);
    if (!controls || controls.length === 0) {
      return null;
    }
    return controls[controls.length - 1];
  }

  private renderPrSubmittedStatus(statusEl: HTMLElement, rawPrUrl: string, prNumber?: number): void {
    const safeUrl = sanitizeSafeHttpUrl(rawPrUrl);
    if (!safeUrl) {
      return;
    }
    this.clearElement(statusEl);
    statusEl.className = "status-note";
    statusEl.hidden = false;
    const linkLabel = formatOpenPrLinkLabel(prNumber);
    if (typeof document === "undefined") {
      statusEl.textContent = `${linkLabel} ${safeUrl}`;
      return;
    }
    const link = document.createElement("a");
    link.className = "pr-link";
    link.setAttribute("href", safeUrl);
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
    link.textContent = linkLabel;
    statusEl.appendChild(link);
  }

  private renderPrDryRunStatus(
    statusEl: HTMLElement,
    artifactId: string,
    branchName: string,
    combinedCmd: string,
  ): void {
    this.clearElement(statusEl);
    statusEl.className = "status-note pr-dry-run";
    statusEl.hidden = false;
    const safeBranch = scrubSecrets(branchName);
    const message = `Not submitted to GitHub — saved on local branch ${safeBranch}. Connect GitHub (GITHUB_TOKEN + repo remote) for 1-click PR creation.`;
    if (typeof document === "undefined") {
      statusEl.textContent = combinedCmd ? `${message} ${combinedCmd}` : message;
      return;
    }

    const msgEl = document.createElement("div");
    msgEl.className = "pr-dry-run-msg";
    msgEl.textContent = message;
    statusEl.appendChild(msgEl);

    const actionRow = document.createElement("div");
    actionRow.className = "actions-row";

    const reviewLink = document.createElement("a");
    reviewLink.className = "pr-link";
    reviewLink.setAttribute(
      "href",
      `${this.feedbackBasePath}/review?id=${encodeURIComponent(artifactId)}`,
    );
    reviewLink.setAttribute("target", "_blank");
    reviewLink.setAttribute("rel", "noopener noreferrer");
    reviewLink.textContent = "Open Triage Review ↗";
    actionRow.appendChild(reviewLink);

    statusEl.appendChild(actionRow);

    if (combinedCmd) {
      const detailsEl = document.createElement("details");
      detailsEl.className = "pr-cli-details";
      const summaryEl = document.createElement("summary");
      summaryEl.textContent = "Manual CLI commands";
      detailsEl.appendChild(summaryEl);

      const codeEl = document.createElement("code");
      codeEl.className = "pr-cmd-code";
      codeEl.textContent = combinedCmd;
      detailsEl.appendChild(codeEl);

      const copyRow = document.createElement("div");
      copyRow.className = "actions-row";
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "mini-btn";
      copyBtn.setAttribute("data-action", "copy-pr-command");
      copyBtn.textContent = "Copy PR Command";
      copyBtn.addEventListener("click", () => {
        void this.copyTextToClipboard(combinedCmd, copyBtn);
      });
      copyRow.appendChild(copyBtn);
      detailsEl.appendChild(copyRow);

      statusEl.appendChild(detailsEl);
    }
  }

  private renderPrErrorStatus(statusEl: HTMLElement, message: string): void {
    this.clearElement(statusEl);
    statusEl.className = "status-note status-note-error";
    statusEl.textContent = scrubSecrets(message);
    statusEl.hidden = false;
  }

  private syncPreviewBarForActiveArtifact(artifactId: string): void {
    if (!this.shadow || this.activeArtifactId !== artifactId) {
      return;
    }
    const barBtn = this.shadow.getElementById("efw-bar-submit-pr") as HTMLButtonElement | null;
    const barStatus = this.shadow.getElementById("efw-bar-pr-status");
    const matching = [...this.history].reverse().find((t) => t.artifact?.id === artifactId)?.artifact;
    const safePrUrl = sanitizeSafeHttpUrl(matching?.prUrl);
    if (safePrUrl) {
      if (barBtn) {
        barBtn.textContent = formatPrOpenedLabel(matching?.prNumber);
        barBtn.disabled = true;
        this.applyPrButtonVariant(barBtn, "pr");
      }
      if (barStatus) {
        this.renderBarPrLink(barStatus, safePrUrl, matching?.prNumber);
      }
    } else {
      if (barBtn) {
        barBtn.textContent = "Submit PR";
        barBtn.disabled = false;
        this.applyPrButtonVariant(barBtn, "pr");
      }
      if (barStatus) {
        this.clearElement(barStatus);
        barStatus.hidden = true;
      }
    }
  }

  private renderBarPrLink(barStatus: HTMLElement, prUrl: string, prNumber?: number): void {
    const safeUrl = sanitizeSafeHttpUrl(prUrl);
    if (!safeUrl) {
      return;
    }
    this.clearElement(barStatus);
    barStatus.className = "bar-status";
    barStatus.hidden = false;
    const label = formatOpenPrLinkLabel(prNumber);
    if (typeof document === "undefined") {
      barStatus.textContent = label;
      return;
    }
    const link = document.createElement("a");
    link.setAttribute("href", safeUrl);
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
    link.textContent = label;
    barStatus.appendChild(link);
  }

  private applyPrButtonVariant(btn: HTMLButtonElement, variant: "pr" | "warn"): void {
    const isBar = btn.id === "efw-bar-submit-pr" || btn.className.split(/\s+/).includes("bar-btn");
    btn.className = isBar
      ? variant === "warn"
        ? "bar-btn bar-btn-warn"
        : "bar-btn bar-btn-pr"
      : variant === "warn"
        ? "mini-btn mini-btn-warn"
        : "mini-btn mini-btn-pr";
  }

  private updatePrButtonsForArtifact(
    artifactId: string,
    label: string,
    disabled: boolean,
    extraBtn?: HTMLButtonElement | null,
    variant?: "pr" | "warn",
  ): void {
    const seen = new Set<HTMLButtonElement>();
    const apply = (btn: HTMLButtonElement): void => {
      btn.textContent = label;
      btn.disabled = disabled;
      if (variant) {
        this.applyPrButtonVariant(btn, variant);
      }
      seen.add(btn);
    };
    if (extraBtn) {
      apply(extraBtn);
    }
    for (const ctrl of this.artifactPrControls.get(artifactId) ?? []) {
      if (!seen.has(ctrl.btnEl)) {
        apply(ctrl.btnEl);
      }
    }
    if (this.activeArtifactId === artifactId && this.shadow) {
      const barBtn = this.shadow.getElementById("efw-bar-submit-pr") as HTMLButtonElement | null;
      if (barBtn && !seen.has(barBtn)) {
        apply(barBtn);
      }
    }
  }

  private async handlePreviewBarSubmitPr(): Promise<void> {
    if (!this.activeArtifactId || !this.shadow) {
      return;
    }
    const artifactId = this.activeArtifactId;
    this.open();

    const cardControl = this.findLatestArtifactPrControl(artifactId);
    if (cardControl) {
      await this.submitArtifactPr(
        artifactId,
        cardControl.btnEl,
        cardControl.statusEl,
        cardControl.artifact,
      );
      return;
    }

    const barBtn = this.shadow.getElementById("efw-bar-submit-pr") as HTMLButtonElement | null;
    const bubble = this.appendMessage("assistant", `PR submission for prototype (${artifactId}):`);
    let statusEl: HTMLElement | null = null;
    if (bubble && typeof document !== "undefined") {
      statusEl = document.createElement("div");
      statusEl.className = "status-note";
      statusEl.hidden = true;
      bubble.appendChild(statusEl);
    }
    await this.submitArtifactPr(artifactId, barBtn, statusEl);
  }

  async submitArtifactPr(
    artifactId: string,
    btnEl?: HTMLButtonElement | null,
    statusEl?: HTMLElement | null,
    artifactRef?: ArtifactBubbleData | null,
  ): Promise<void> {
    if (!artifactId || this.submittingPrIds.has(artifactId)) {
      return;
    }
    this.submittingPrIds.add(artifactId);

    const prevLabel =
      btnEl?.textContent && btnEl.textContent !== "Submitting PR..."
        ? btnEl.textContent
        : "Submit PR";
    const prevVariant: "pr" | "warn" = btnEl?.className.includes("-warn") ? "warn" : "pr";
    const barStatus =
      this.activeArtifactId === artifactId && this.shadow
        ? this.shadow.getElementById("efw-bar-pr-status")
        : null;

    this.updatePrButtonsForArtifact(artifactId, "Submitting PR...", true, btnEl, prevVariant);
    if (statusEl) {
      this.clearElement(statusEl);
      statusEl.className = "status-note";
      statusEl.textContent = "Submitting PR...";
      statusEl.hidden = false;
    }
    if (barStatus) {
      this.clearElement(barStatus);
      barStatus.className = "bar-status";
      barStatus.textContent = "Submitting PR...";
      barStatus.hidden = false;
    }

    const updateArtifactRecords = (patch: Partial<ArtifactBubbleData>): void => {
      if (artifactRef) {
        Object.assign(artifactRef, patch);
      }
      let matched = false;
      for (const turn of this.history) {
        if (turn.artifact && turn.artifact.id === artifactId) {
          Object.assign(turn.artifact, patch);
          matched = true;
        }
      }
      if (!matched && !artifactRef && patch.prUrl) {
        this.history.push({
          role: "assistant",
          text: `PR submitted for prototype (${artifactId}).`,
          artifact: { id: artifactId, ...patch },
        });
      }
      this.saveSessionHistory();
    };

    const reportFailure = (errMsg: string, barMsg?: string): void => {
      const cleanErr = scrubSecrets(errMsg);
      if (statusEl) {
        this.renderPrErrorStatus(statusEl, cleanErr);
      } else {
        this.appendMessage("assistant", cleanErr, { isError: true });
      }
      if (barStatus) {
        this.clearElement(barStatus);
        barStatus.className = "bar-status bar-status-error";
        barStatus.textContent = scrubSecrets(barMsg ?? cleanErr);
        barStatus.hidden = false;
      }
      this.updatePrButtonsForArtifact(artifactId, prevLabel, false, btnEl, prevVariant);
    };

    try {
      const res = await fetch(
        `${this.feedbackBasePath}/artifacts/${encodeURIComponent(artifactId)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true }),
        },
      );

      const rawBody = await res.text().catch(() => "");

      if (!res.ok) {
        const detail = parseErrorResponseBody(rawBody, "Failed to submit PR");
        reportFailure(`PR submission failed (HTTP ${res.status}): ${detail}`, detail);
        return;
      }

      let data: OpenPrResponse;
      try {
        data = (rawBody.trim() ? JSON.parse(rawBody) : {}) as OpenPrResponse;
      } catch {
        reportFailure("PR submission failed: invalid JSON response from server.");
        return;
      }

      if (data.mode === "github_pr" && typeof data.prUrl === "string") {
        const safePrUrl = sanitizeSafeHttpUrl(data.prUrl);
        if (!safePrUrl) {
          reportFailure("PR submission failed: server returned an unsafe PR URL.");
          return;
        }
        const prNumber = typeof data.prNumber === "number" ? data.prNumber : undefined;
        const safeBranch =
          typeof data.branchName === "string" && data.branchName.trim()
            ? scrubSecrets(data.branchName.trim())
            : undefined;
        updateArtifactRecords({
          prUrl: safePrUrl,
          ...(prNumber !== undefined ? { prNumber } : {}),
          status: "promoted",
          ...(safeBranch ? { branchName: safeBranch } : {}),
        });
        this.updatePrButtonsForArtifact(artifactId, formatPrOpenedLabel(prNumber), true, btnEl, "pr");
        if (statusEl) {
          this.renderPrSubmittedStatus(statusEl, safePrUrl, prNumber);
        }
        for (const ctrl of this.artifactPrControls.get(artifactId) ?? []) {
          if (ctrl.statusEl !== statusEl) {
            this.renderPrSubmittedStatus(ctrl.statusEl, safePrUrl, prNumber);
          }
        }
        if (barStatus) {
          this.renderBarPrLink(barStatus, safePrUrl, prNumber);
        }
      } else if (data.mode === "dry_run") {
        const safeBranch =
          typeof data.branchName === "string" && data.branchName.trim()
            ? scrubSecrets(data.branchName.trim())
            : `refine/feature/${artifactId}`;
        const combinedCmd = formatPrDryRunCommand(data.gitPushCommand, data.ghPrCommand);
        updateArtifactRecords({
          status: "promoted",
          branchName: safeBranch,
        });
        this.updatePrButtonsForArtifact(artifactId, DRY_RUN_BTN_LABEL, false, btnEl, "warn");
        if (statusEl) {
          this.renderPrDryRunStatus(statusEl, artifactId, safeBranch, combinedCmd);
        }
        for (const ctrl of this.artifactPrControls.get(artifactId) ?? []) {
          if (ctrl.statusEl !== statusEl) {
            this.renderPrDryRunStatus(ctrl.statusEl, artifactId, safeBranch, combinedCmd);
          }
        }
        if (barStatus) {
          this.clearElement(barStatus);
          barStatus.className = "bar-status bar-status-warn";
          barStatus.hidden = false;
          if (typeof document !== "undefined") {
            const note = document.createElement("span");
            note.textContent = DRY_RUN_BAR_TEXT;
            barStatus.appendChild(note);
            const link = document.createElement("a");
            link.setAttribute(
              "href",
              `${this.feedbackBasePath}/review?id=${encodeURIComponent(artifactId)}`,
            );
            link.setAttribute("target", "_blank");
            link.setAttribute("rel", "noopener noreferrer");
            link.textContent = "Review ↗";
            barStatus.appendChild(link);
          } else {
            barStatus.textContent = DRY_RUN_BAR_TEXT;
          }
        }
      } else {
        const fallback = parseErrorResponseBody(rawBody, "Unexpected PR response from server");
        reportFailure(`PR submission failed: ${fallback}`, fallback);
      }

      const log = this.shadow?.getElementById("efw-messages");
      if (log) {
        log.scrollTop = log.scrollHeight;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      reportFailure(`PR submission failed: ${msg}`);
    } finally {
      this.submittingPrIds.delete(artifactId);
    }
  }

  private renderStepsHtml(steps: JobStep[]): string {
    const items = steps
      .map((s) => {
        const icon = s.status === "done" ? "&#10003;" : s.status === "running" ? "&#8635;" : s.status === "failed" ? "&#10007;" : "&bull;";
        const cls = `step-${s.status}`;
        const ms = typeof s.durationMs === "number" ? `${(s.durationMs / 1000).toFixed(1)}s` : "";
        return `<li><span class="${cls}">${icon} ${escapeHtml(s.label)}</span><span>${ms}</span></li>`;
      })
      .join("");
    return `<ul class="steps">${items}</ul>`;
  }

  private renderProgressBubble(
    bubble: HTMLElement,
    phase: string,
    steps: JobStep[],
    meta?: { jobId?: string; elapsedMs?: number },
  ): void {
    const elapsedText =
      meta && typeof meta.elapsedMs === "number" ? ` (${(meta.elapsedMs / 1000).toFixed(1)}s)` : "";
    const jobTag = meta?.jobId ? ` <span class="files-line">[${escapeHtml(meta.jobId)}]</span>` : "";
    bubble.innerHTML = `<div><strong>${escapeHtml(phase)}${elapsedText}</strong>${jobTag}</div>${this.renderStepsHtml(steps)}`;
  }

  private appendMessage(
    role: "user" | "assistant",
    text: string,
    opts: {
      isError?: boolean;
      isAuthError?: boolean;
      retryPrompt?: string;
      failedSteps?: JobStep[];
      artifact?: ArtifactBubbleData;
      analysis?: AnalysisBubbleData;
    } = {},
  ): HTMLElement | null {
    if (!this.shadow) return null;
    const log = this.shadow.getElementById("efw-messages");
    if (!log) return null;

    const bubble = document.createElement("div");
    bubble.className = `msg msg-${role}${opts.isError ? " msg-error" : ""}`;

    if (opts.analysis) {
      const an = opts.analysis;
      const badgeRow = document.createElement("div");
      badgeRow.className = "sent-row";
      const sentClass =
        an.sentiment.polarity === "frustrated" ||
        an.sentiment.polarity === "confused" ||
        an.sentiment.polarity === "positive"
          ? `sent-${an.sentiment.polarity}`
          : "sent-neutral";
      badgeRow.innerHTML = `<span class="sent-badge ${sentClass}">${escapeHtml(an.sentiment.polarity)}</span><span class="files-line" style="margin:0">${escapeHtml(an.category)} &middot; ${escapeHtml(an.severity)} priority</span>`;
      bubble.appendChild(badgeRow);
    }

    const textNode = document.createElement("div");
    textNode.textContent = text;
    bubble.appendChild(textNode);

    if (opts.analysis) {
      const an = opts.analysis;
      const retentionBox = document.createElement("div");
      retentionBox.className = "retention-card";
      retentionBox.innerHTML = `<strong>Retention &amp; Stickiness Approach</strong><div style="margin-top:4px">${escapeHtml(an.retentionInsight.stickinessStrategy)}</div><div class="files-line">Expected impact: ${escapeHtml(an.retentionInsight.expectedImpact || "Improved repeat engagement")}</div>`;
      bubble.appendChild(retentionBox);

      const devDetails = document.createElement("details");
      devDetails.className = "reasoning dev-only-block";
      devDetails.innerHTML = `<summary>Synthesized Prompt &amp; Report Draft</summary><div style="margin-top:6px"><strong>Build Prompt:</strong> ${escapeHtml(an.synthesizedPrompt)}</div><div class="files-line"><strong>Report:</strong> ${escapeHtml(an.bugReportDraft.title)} — ${escapeHtml(an.bugReportDraft.summary)}</div>`;
      bubble.appendChild(devDetails);

      const statusEl = document.createElement("div");
      statusEl.className = "status-note";
      statusEl.hidden = !an.reportedId;
      if (an.reportedId) {
        statusEl.textContent = `Report submitted (${an.reportedId})`;
      }

      const choiceRow = document.createElement("div");
      choiceRow.className = "actions-row";
      const createBtn = document.createElement("button");
      createBtn.type = "button";
      createBtn.className = "mini-btn mini-btn-primary";
      createBtn.textContent = "Build Live Prototype";
      createBtn.addEventListener("click", () => {
        createBtn.disabled = true;
        reportBtn.disabled = true;
        void this.startGeneration(an.userPrompt, {
          synthesizedPrompt: an.synthesizedPrompt,
          retentionStrategy: an.retentionInsight.stickinessStrategy,
          featureId: an.featureId,
        });
      });

      const reportBtn = document.createElement("button");
      reportBtn.type = "button";
      reportBtn.className = "mini-btn";
      reportBtn.textContent = an.reportedId ? "Submitted ✓" : "Submit Bug Report";
      reportBtn.disabled = Boolean(an.reportedId);
      reportBtn.addEventListener("click", () => {
        reportBtn.disabled = true;
        void this.submitBugReport(an, statusEl, reportBtn);
      });

      choiceRow.appendChild(createBtn);
      choiceRow.appendChild(reportBtn);
      bubble.appendChild(choiceRow);
      bubble.appendChild(statusEl);
    }

    if (opts.isError && opts.failedSteps && opts.failedSteps.length > 0) {
      const stepsWrap = document.createElement("div");
      stepsWrap.innerHTML = this.renderStepsHtml(opts.failedSteps);
      bubble.appendChild(stepsWrap);
    }

    if (opts.isError && (opts.retryPrompt || opts.isAuthError)) {
      const actionRow = document.createElement("div");
      actionRow.className = "actions-row";

      let authStatusEl: HTMLElement | null = null;

      if (opts.isAuthError) {
        const byokBtn = document.createElement("button");
        byokBtn.type = "button";
        byokBtn.className = "mini-btn";
        byokBtn.setAttribute("data-action", "open-byok");
        byokBtn.textContent = "Open Settings (BYOK)";
        byokBtn.addEventListener("click", () => {
          this.openByokSettings();
        });
        actionRow.appendChild(byokBtn);

        const ollamaBtn = document.createElement("button");
        ollamaBtn.type = "button";
        ollamaBtn.className = "mini-btn";
        ollamaBtn.setAttribute("data-action", "switch-ollama");
        ollamaBtn.textContent = "Switch to Local Ollama";
        ollamaBtn.addEventListener("click", () => {
          this.switchToLocalOllama();
          ollamaBtn.textContent = "Switched to Local Ollama ✓";
          ollamaBtn.disabled = true;
          if (opts.retryPrompt) {
            this.restoreDraftPrompt(opts.retryPrompt);
          }
          if (authStatusEl) {
            authStatusEl.textContent = `Switched to local Ollama (${LOCAL_OLLAMA_MODEL}). Click Retry to run now.`;
            authStatusEl.hidden = false;
          }
        });
        actionRow.appendChild(ollamaBtn);

        authStatusEl = document.createElement("div");
        authStatusEl.className = "status-note";
        authStatusEl.hidden = true;
      }

      if (opts.retryPrompt) {
        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "mini-btn mini-btn-primary";
        retryBtn.setAttribute("data-action", "retry");
        retryBtn.textContent = "Retry";
        retryBtn.addEventListener("click", () => {
          const promptEl = this.shadow?.getElementById("efw-prompt") as HTMLTextAreaElement | null;
          if (promptEl) {
            promptEl.value = opts.retryPrompt ?? "";
            void this.handleSubmit();
          }
        });
        actionRow.appendChild(retryBtn);
      }

      bubble.appendChild(actionRow);
      if (authStatusEl) {
        bubble.appendChild(authStatusEl);
      }
    }

    if (opts.artifact) {
      const art = opts.artifact;
      if (art.reasoning || (art.changedFiles && art.changedFiles.length > 0) || art.metrics) {
        const details = document.createElement("details");
        details.className = "reasoning";
        const summary = document.createElement("summary");
        summary.textContent = `What changed${art.healed ? " · self-fixed" : ""}`;
        details.appendChild(summary);
        if (art.reasoning) {
          const p = document.createElement("div");
          p.style.marginTop = "6px";
          p.textContent = art.reasoning;
          details.appendChild(p);
        }
        if (art.changedFiles && art.changedFiles.length > 0) {
          const filesEl = document.createElement("div");
          filesEl.className = "files-line dev-only-block";
          filesEl.textContent = `Files: ${art.changedFiles.join(", ")}`;
          details.appendChild(filesEl);
        }
        if (art.metrics || art.jobId) {
          const diagParts: string[] = [];
          if (art.jobId) diagParts.push(`Job: ${art.jobId}`);
          if (typeof art.metrics?.llmDurationMs === "number") {
            diagParts.push(`LLM: ${(art.metrics.llmDurationMs / 1000).toFixed(1)}s`);
          }
          if (typeof art.metrics?.buildDurationMs === "number") {
            diagParts.push(`Build: ${(art.metrics.buildDurationMs / 1000).toFixed(1)}s`);
          }
          if (typeof art.metrics?.outputTokens === "number") {
            const thoughtPart =
              typeof art.metrics.thoughtsTokens === "number" ? `+${art.metrics.thoughtsTokens}th` : "";
            diagParts.push(`Tokens: ${art.metrics.promptTokens ?? 0}in / ${art.metrics.outputTokens}out${thoughtPart}`);
          }
          if (diagParts.length > 0) {
            const diagEl = document.createElement("div");
            diagEl.className = "files-line dev-only-block";
            diagEl.textContent = diagParts.join(" · ");
            details.appendChild(diagEl);
          }
        }
        bubble.appendChild(details);
      }

      const actionsRow = document.createElement("div");
      actionsRow.className = "actions-row";

      const previewBtn = document.createElement("button");
      previewBtn.type = "button";
      previewBtn.className = "mini-btn mini-btn-primary";
      previewBtn.textContent = this.activeArtifactId === art.id ? "Live Now ✓" : "Switch to This Version";
      previewBtn.addEventListener("click", () => void this.activatePreviewInPlace(art.id));
      actionsRow.appendChild(previewBtn);

      const diffEl = document.createElement("pre");
      diffEl.className = "diff-box dev-only-block";
      diffEl.hidden = true;
      diffEl.textContent = art.diff || "";

      const statusNote = document.createElement("div");
      statusNote.className = "status-note";
      statusNote.hidden = true;

      const existingPrUrl = sanitizeSafeHttpUrl(art.prUrl);
      const submitPrBtn = document.createElement("button");
      submitPrBtn.type = "button";
      submitPrBtn.className = "mini-btn mini-btn-pr";
      submitPrBtn.setAttribute("data-action", "submit-pr");
      submitPrBtn.setAttribute("data-artifact-id", art.id);
      if (existingPrUrl) {
        submitPrBtn.textContent = formatPrOpenedLabel(art.prNumber);
        submitPrBtn.disabled = true;
        this.renderPrSubmittedStatus(statusNote, existingPrUrl, art.prNumber);
      } else {
        submitPrBtn.textContent = "Submit PR";
      }
      submitPrBtn.addEventListener("click", () => {
        void this.submitArtifactPr(art.id, submitPrBtn, statusNote, art);
      });
      actionsRow.appendChild(submitPrBtn);

      const controls = this.artifactPrControls.get(art.id) ?? [];
      controls.push({ btnEl: submitPrBtn, statusEl: statusNote, artifact: art });
      this.artifactPrControls.set(art.id, controls);

      const diffBtn = document.createElement("button");
      diffBtn.type = "button";
      diffBtn.className = "mini-btn dev-only";
      diffBtn.textContent = "View Diff";
      diffBtn.addEventListener("click", async () => {
        if (!diffEl.textContent) {
          const res = await fetch(`${this.feedbackBasePath}/artifacts/${encodeURIComponent(art.id)}`);
          if (res.ok) {
            const detail = (await res.json()) as { patchDiff?: string; diff?: string };
            diffEl.textContent = (detail.patchDiff ?? detail.diff) || "(empty diff)";
            art.diff = diffEl.textContent;
          }
        }
        diffEl.hidden = !diffEl.hidden;
        diffBtn.textContent = diffEl.hidden ? "View Diff" : "Hide Diff";
      });
      actionsRow.appendChild(diffBtn);

      const acceptBtn = document.createElement("button");
      acceptBtn.type = "button";
      acceptBtn.className = "mini-btn mini-btn-accept dev-only";
      acceptBtn.textContent = "Accept to Branch";
      acceptBtn.addEventListener("click", () => void this.mutateArtifactStatus(art.id, "accept", statusNote));
      actionsRow.appendChild(acceptBtn);

      const rejectBtn = document.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "mini-btn mini-btn-danger dev-only";
      rejectBtn.textContent = "Reject";
      rejectBtn.addEventListener("click", () => void this.mutateArtifactStatus(art.id, "reject", statusNote));
      actionsRow.appendChild(rejectBtn);

      bubble.appendChild(actionsRow);
      bubble.appendChild(diffEl);
      bubble.appendChild(statusNote);
    }

    log.appendChild(bubble);
    log.scrollTop = log.scrollHeight;
    return bubble;
  }

  private async pollJobUntilDone(
    jobId: string,
    pendingBubble: HTMLElement | null,
  ): Promise<{
    jobId?: string;
    id?: string;
    reply?: string;
    reasoning?: string;
    changedFiles?: string[];
    healed?: boolean;
    diff?: string;
    metrics?: JobMetrics;
    failedSteps?: JobStep[];
    errorCode?: string;
    error?: string;
  }> {
    const start = Date.now();
    while (Date.now() - start < 150_000) {
      await new Promise((r) => setTimeout(r, 350));
      const res = await fetch(`${this.feedbackBasePath}/jobs/${encodeURIComponent(jobId)}`);
      if (!res.ok) {
        return { jobId, error: `Job status HTTP ${res.status}` };
      }
      const state = (await res.json()) as {
        status?: string;
        phase?: string;
        steps?: JobStep[];
        metrics?: JobMetrics;
        errorCode?: string;
        result?: {
          jobId?: string;
          id?: string;
          reply?: string;
          reasoning?: string;
          changedFiles?: string[];
          healed?: boolean;
          diff?: string;
          metrics?: JobMetrics;
        };
        error?: string;
      };
      if (pendingBubble && state.phase && Array.isArray(state.steps)) {
        this.renderProgressBubble(pendingBubble, state.phase, state.steps, {
          jobId,
          elapsedMs: Date.now() - start,
        });
      }
      if (state.status === "completed" && state.result) {
        return { ...state.result, jobId };
      }
      if (state.status === "failed") {
        return {
          jobId,
          errorCode: state.errorCode,
          failedSteps: state.steps,
          error: state.error || "Refinement job failed",
        };
      }
    }
    return { jobId, errorCode: "poll_timeout", error: `Timed out polling job ${jobId} after 150s.` };
  }

  private buildModelConfigAndContext(overrideFeatureId?: string): {
    model: string;
    modelConfig: ModelConfig;
    fencedContext: FeedbackContext;
  } {
    const byokToggle = this.shadow?.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const apiKeyEl = this.shadow?.getElementById("efw-apikey") as HTMLInputElement | null;
    const byokEnabled = Boolean(byokToggle?.checked);
    const mode: ModelAuthMode = byokEnabled ? "byok" : (this.overrideMode || "pool");
    const provider = (this.overrideProvider || this.getAttribute?.("provider") || DEFAULT_MODEL_PROVIDER) as ModelProvider;
    const model = this.overrideModel || this.getAttribute?.("model") || DEFAULT_MODEL_NAME;
    const apiKey = byokEnabled ? apiKeyEl?.value.trim() || undefined : undefined;

    const baseContext =
      this.activeContext ||
      captureFeedbackContext({
        fallbackFeatureId: this.featureId,
        consoleErrors: this.errorRing.entries(),
      });
    const fencedContext: FeedbackContext = {
      ...baseContext,
      featureId: overrideFeatureId || this.selectedFeatureId || baseContext.featureId || this.featureId,
    };

    return {
      model,
      modelConfig: {
        provider,
        model,
        mode,
        ...(apiKey ? { apiKey } : {}),
      },
      fencedContext,
    };
  }

  private async submitBugReport(
    analysis: AnalysisBubbleData,
    statusEl: HTMLElement,
    reportBtn: HTMLButtonElement,
  ): Promise<void> {
    const { modelConfig, fencedContext } = this.buildModelConfigAndContext(analysis.featureId);
    try {
      const res = await fetch(`${this.feedbackBasePath}/reports`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: analysis.userPrompt,
          context: fencedContext,
          analysis,
          modelConfig,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string; message?: string };
      if (!res.ok) {
        statusEl.textContent = `Report failed (${res.status}): ${body.message || body.error || "Error"}`;
        statusEl.hidden = false;
        reportBtn.disabled = false;
        return;
      }
      analysis.reportedId = body.id || "submitted";
      reportBtn.textContent = "Submitted ✓";
      statusEl.textContent = `Detailed bug report submitted (${analysis.reportedId})`;
      statusEl.hidden = false;
      this.saveSessionHistory();
    } catch (err) {
      statusEl.textContent = `Report failed: ${err instanceof Error ? err.message : String(err)}`;
      statusEl.hidden = false;
      reportBtn.disabled = false;
    }
  }

  private async startGeneration(
    prompt: string,
    extras: { synthesizedPrompt?: string; retentionStrategy?: string; featureId?: string } = {},
  ): Promise<void> {
    if (!this.shadow) return;
    const submitBtn = this.shadow.getElementById("efw-submit") as HTMLButtonElement | null;
    const { model, modelConfig, fencedContext } = this.buildModelConfigAndContext(extras.featureId);

    const payload: FeedbackSubmission & {
      history?: ChatMessage[];
      baseArtifactId?: string;
      synthesizedPrompt?: string;
      retentionStrategy?: string;
    } = {
      prompt,
      history: this.history.slice(-8).map((t) => ({ role: t.role, text: t.text })),
      ...(this.activeArtifactId ? { baseArtifactId: this.activeArtifactId } : {}),
      ...(extras.synthesizedPrompt ? { synthesizedPrompt: extras.synthesizedPrompt } : {}),
      ...(extras.retentionStrategy ? { retentionStrategy: extras.retentionStrategy } : {}),
      context: fencedContext,
      modelConfig,
    };

    const pendingBubble = this.appendMessage("assistant", "Building refinement...");
    if (pendingBubble) {
      this.renderProgressBubble(pendingBubble, "Inspecting fenced source files", [
        { label: "Inspecting fenced source files", status: "running" },
        { label: `Reasoning & planning patch (${model})`, status: "pending" },
        { label: "Compiling & verifying in isolated git worktree", status: "pending" },
        { label: "Packaging live in-place preview", status: "pending" },
      ]);
    }
    if (submitBtn) submitBtn.disabled = true;

    try {
      const response = await fetch(this.jobsEndpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        pendingBubble?.remove();
        const detail = parseErrorResponseBody(errBody);
        const errMsg = `Request failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}`;
        const authErr = isAuthFailure(response.status, detail);
        this.restoreDraftPrompt(prompt);
        this.appendMessage("assistant", errMsg, {
          isError: true,
          isAuthError: authErr,
          retryPrompt: prompt,
        });
        this.history.push({
          role: "assistant",
          text: errMsg,
          isError: true,
          ...(authErr ? { isAuthError: true } : {}),
          retryPrompt: prompt,
        });
        this.saveSessionHistory();
        return;
      }

      const startJson = (await response.json().catch(() => ({}))) as {
        jobId?: string;
        id?: string;
        reply?: string;
        reasoning?: string;
        changedFiles?: string[];
        healed?: boolean;
        diff?: string;
        metrics?: JobMetrics;
        failedSteps?: JobStep[];
        errorCode?: string;
        error?: string;
      };

      const data = startJson.jobId
        ? await this.pollJobUntilDone(startJson.jobId, pendingBubble)
        : startJson;

      pendingBubble?.remove();
      if ("error" in data && data.error) {
        const prefix = data.errorCode ? `[${data.errorCode}] ` : "";
        const jobSuffix = data.jobId ? ` (job ${data.jobId})` : "";
        const cleanDetail = parseErrorResponseBody(data.error, data.error);
        const cleanErr = scrubSecrets(`${prefix}${cleanDetail}${jobSuffix}`);
        const authErr = isAuthFailure(undefined, cleanDetail, data.errorCode);
        this.restoreDraftPrompt(prompt);
        this.appendMessage("assistant", cleanErr, {
          isError: true,
          isAuthError: authErr,
          retryPrompt: prompt,
          failedSteps: data.failedSteps,
        });
        this.history.push({
          role: "assistant",
          text: cleanErr,
          isError: true,
          ...(authErr ? { isAuthError: true } : {}),
          retryPrompt: prompt,
          failedSteps: data.failedSteps,
        });
        this.saveSessionHistory();
        return;
      }

      const replyText = scrubSecrets(
        data.reply?.trim() || `Compiled refinement ready${data.id ? ` (${data.id})` : ""}.`,
      );
      const artifactData: ArtifactBubbleData | undefined = data.id
        ? {
            id: data.id,
            jobId: data.jobId,
            reasoning: data.reasoning ? scrubSecrets(data.reasoning) : undefined,
            changedFiles: data.changedFiles,
            healed: data.healed,
            diff: data.diff ? scrubSecrets(data.diff) : undefined,
            metrics: data.metrics,
          }
        : undefined;

      this.appendMessage("assistant", replyText, { artifact: artifactData });
      this.history.push({ role: "assistant", text: replyText, artifact: artifactData });
      this.saveSessionHistory();

      this.dispatchEvent?.(
        new CustomEvent("exp-feedback-submitted", {
          detail: { id: data.id },
          bubbles: true,
          composed: true,
        }),
      );

      if (data.id) {
        try {
          if (typeof sessionStorage !== "undefined") {
            sessionStorage.setItem(OPEN_STORAGE_KEY, "1");
          }
        } catch {
          // Ignore storage errors
        }
        await this.activatePreviewInPlace(data.id);
      }
    } catch (err) {
      pendingBubble?.remove();
      const msg = err instanceof Error ? err.message : String(err);
      const cleanErr = `Network error: ${scrubSecrets(msg)}`;
      this.restoreDraftPrompt(prompt);
      this.appendMessage("assistant", cleanErr, { isError: true, retryPrompt: prompt });
      this.history.push({ role: "assistant", text: cleanErr, isError: true, retryPrompt: prompt });
      this.saveSessionHistory();
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  private async handleSubmit(): Promise<void> {
    if (!this.shadow) {
      return;
    }
    const promptEl = this.shadow.getElementById("efw-prompt") as HTMLTextAreaElement | null;
    const submitBtn = this.shadow.getElementById("efw-submit") as HTMLButtonElement | null;

    const prompt = scrubSecrets(promptEl?.value.trim() || "");
    if (!prompt) {
      promptEl?.focus();
      return;
    }

    const { modelConfig, fencedContext } = this.buildModelConfigAndContext();

    this.appendMessage("user", prompt);
    this.history.push({ role: "user", text: prompt });
    this.saveSessionHistory();
    if (promptEl) promptEl.value = "";

    const analyzingBubble = this.appendMessage("assistant", "Understanding sentiment & researching retention approach...");
    if (submitBtn) submitBtn.disabled = true;

    try {
      const res = await fetch(`${this.feedbackBasePath}/analyze`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt,
          history: this.history.slice(-8).map((t) => ({ role: t.role, text: t.text })),
          ...(this.activeArtifactId ? { baseArtifactId: this.activeArtifactId } : {}),
          context: fencedContext,
          modelConfig,
        }),
      });

      analyzingBubble?.remove();

      if (res.status === 404) {
        await this.startGeneration(prompt);
        return;
      }

      if (!res.ok) {
        const rawBody = await res.text().catch(() => "");
        const detail = parseErrorResponseBody(rawBody, "Unknown error");
        const errMsg = `Analysis failed (HTTP ${res.status}): ${detail}`;
        const authErr = isAuthFailure(res.status, detail);
        this.restoreDraftPrompt(prompt);
        this.appendMessage("assistant", errMsg, {
          isError: true,
          isAuthError: authErr,
          retryPrompt: prompt,
        });
        this.history.push({
          role: "assistant",
          text: errMsg,
          isError: true,
          ...(authErr ? { isAuthError: true } : {}),
          retryPrompt: prompt,
        });
        this.saveSessionHistory();
        return;
      }

      const rawAnalysis = (await res.json()) as AnalysisBubbleData;
      const analysis: AnalysisBubbleData = {
        ...rawAnalysis,
        userPrompt: prompt,
      };
      const cleanReply = scrubSecrets(analysis.reply || analysis.retentionInsight.stickinessStrategy);
      this.appendMessage("assistant", cleanReply, { analysis });
      this.history.push({ role: "assistant", text: cleanReply, analysis });
      this.saveSessionHistory();
    } catch (err) {
      analyzingBubble?.remove();
      const msg = err instanceof Error ? err.message : String(err);
      const cleanErr = `Network error: ${scrubSecrets(msg)}`;
      this.restoreDraftPrompt(prompt);
      this.appendMessage("assistant", cleanErr, { isError: true, retryPrompt: prompt });
      this.history.push({ role: "assistant", text: cleanErr, isError: true, retryPrompt: prompt });
      this.saveSessionHistory();
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  private bindSelectorTriggers(): void {
    this.clearSelectorTriggers();
    const selector = this.getAttribute?.("trigger");
    if (!selector || typeof document === "undefined") {
      return;
    }
    try {
      const elements = document.querySelectorAll<HTMLElement>(selector);
      elements.forEach((el) => {
        const handler = (ev: Event) => {
          ev.preventDefault();
          this.open(el);
        };
        el.addEventListener("click", handler);
        this.selectorTriggerCleanups.push(() => el.removeEventListener("click", handler));
      });
    } catch {
      // Ignore invalid CSS selector gracefully.
    }
  }

  private clearSelectorTriggers(): void {
    for (const cleanup of this.selectorTriggerCleanups.splice(0)) {
      cleanup();
    }
  }

  private installConsoleCapture(): void {
    if (this.restoreConsole || typeof console === "undefined") {
      return;
    }
    const origError = console.error;
    const origWarn = console.warn;
    const safeToString = (val: unknown): string => {
      try {
        return String(val);
      } catch {
        return "[Unserializable]";
      }
    };

    console.error = (...args: unknown[]) => {
      this.errorRing.push("error", args.map(safeToString).join(" "));
      origError.apply(console, args);
    };
    console.warn = (...args: unknown[]) => {
      this.errorRing.push("warn", args.map(safeToString).join(" "));
      origWarn.apply(console, args);
    };

    const onError = (ev: ErrorEvent) => {
      this.errorRing.push("error", ev.message || "Unhandled window error");
    };
    const onRejection = (ev: PromiseRejectionEvent) => {
      this.errorRing.push("error", safeToString(ev.reason ?? "Unhandled promise rejection"));
    };

    if (typeof window !== "undefined") {
      window.addEventListener("error", onError);
      window.addEventListener("unhandledrejection", onRejection);
    }

    this.restoreConsole = () => {
      console.error = origError;
      console.warn = origWarn;
      if (typeof window !== "undefined") {
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
      }
    };
  }
}

export class CmpFeedbackElement extends ExpFeedbackWidget {}

export function registerFeedbackWidget(tagName = WIDGET_TAG_NAME): void {
  if (typeof customElements !== "undefined") {
    if (!customElements.get(tagName)) {
      customElements.define(tagName, ExpFeedbackWidget);
    }
    if (tagName === WIDGET_TAG_NAME && !customElements.get(CMP_WIDGET_TAG_NAME)) {
      customElements.define(CMP_WIDGET_TAG_NAME, CmpFeedbackElement);
    }
  }
}

export function attachFeedbackTrigger(
  el: HTMLElement,
  widgetOrSelector?: ExpFeedbackWidget | string,
): () => void {
  let widget: ExpFeedbackWidget | null = null;
  if (typeof widgetOrSelector === "string") {
    widget =
      typeof document !== "undefined"
        ? (document.querySelector(widgetOrSelector) as ExpFeedbackWidget | null)
        : null;
  } else if (widgetOrSelector) {
    widget = widgetOrSelector;
  } else if (typeof document !== "undefined") {
    widget = document.querySelector(
      `${WIDGET_TAG_NAME}, ${CMP_WIDGET_TAG_NAME}`,
    ) as ExpFeedbackWidget | null;
  }

  if (!widget || typeof widget.attachTrigger !== "function") {
    throw new Error(
      `Unable to locate <${WIDGET_TAG_NAME}> or <${CMP_WIDGET_TAG_NAME}> instance to attach trigger.`,
    );
  }
  return widget.attachTrigger(el);
}
