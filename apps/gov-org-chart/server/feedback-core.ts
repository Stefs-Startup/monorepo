export type FeatureCustomizabilityLevel = 'full_prototype' | 'layout_and_style' | 'copy_only';

export interface GovFeatureCustomizability {
  level: FeatureCustomizabilityLevel;
  allowSimulatedData: boolean;
  guardrails: string[];
  suggestedPrompts: string[];
}

export interface GovFeatureManifest {
  featureId: string;
  label: string;
  description: string;
  selector: string;
  targetFile: string;
  allowedGlobs: string[];
  customizability: GovFeatureCustomizability;
}

export type ArtifactStatus = 'pending_review' | 'accepted' | 'rejected';

export interface ArtifactMeta {
  id: string;
  featureId: string;
  featureLabel: string;
  targetFile: string;
  changedFiles: string[];
  prompt: string;
  route: string;
  cssSelector: string;
  reasoning: string;
  modelSummary: string;
  model: string;
  liveModelUsed: boolean;
  healed: boolean;
  baseArtifactId?: string;
  branchName?: string;
  status: ArtifactStatus;
  createdAt: string;
  updatedAt: string;
  previewUrl: string;
  reviewUrl: string;
}

export interface PatchEdit {
  file: string;
  search?: string;
  replace: string;
  append?: boolean;
}

export interface ParsedModelPatch {
  reasoning: string;
  reply: string;
  edits: PatchEdit[];
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export type JobStepStatus = 'pending' | 'running' | 'done' | 'failed';

export interface JobProgressStep {
  label: string;
  status: JobStepStatus;
  durationMs?: number;
}

export interface FeedbackJobMetrics {
  promptChars: number;
  fileCount: number;
  attemptCount: number;
  llmDurationMs: number;
  buildDurationMs: number;
  totalDurationMs: number;
  promptTokens?: number;
  thoughtsTokens?: number;
  outputTokens?: number;
  finishReason?: string;
  errorCode?: string;
}

export interface FeedbackJobState {
  jobId: string;
  featureId: string;
  prompt: string;
  status: 'running' | 'completed' | 'failed';
  phase: string;
  steps: JobProgressStep[];
  result?: FeedbackSubmitResult;
  error?: string;
  errorCode?: string;
  metrics?: FeedbackJobMetrics;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackSubmitResult {
  jobId?: string;
  id: string;
  artifactId: string;
  reply: string;
  reasoning: string;
  changedFiles: string[];
  model: string;
  liveModelUsed: boolean;
  healed: boolean;
  status: ArtifactStatus;
  featureId: string;
  previewUrl: string;
  reviewUrl: string;
  diff: string;
  metrics?: FeedbackJobMetrics;
}

export type SentimentPolarity = 'frustrated' | 'confused' | 'neutral' | 'positive';
export type ReportCategory = 'bug' | 'ux_friction' | 'retention_opportunity' | 'feature_request';
export type ReportSeverity = 'low' | 'medium' | 'high';

export interface FeatureAnalysisResult {
  analysisId: string;
  featureId: string;
  featureLabel: string;
  sentiment: {
    polarity: SentimentPolarity;
    score: number;
    summary: string;
    signals: string[];
  };
  category: ReportCategory;
  severity: ReportSeverity;
  retentionInsight: {
    problem: string;
    stickinessStrategy: string;
    expectedImpact: string;
  };
  reply: string;
  synthesizedPrompt: string;
  bugReportDraft: {
    title: string;
    summary: string;
    stepsOrContext: string;
    recommendedFix: string;
  };
  model: string;
  metrics?: {
    llmDurationMs: number;
    promptTokens?: number;
    thoughtsTokens?: number;
    outputTokens?: number;
    finishReason?: string;
  };
}

export interface SubmittedFeedbackReport {
  id: string;
  featureId: string;
  featureLabel: string;
  userPrompt: string;
  route: string;
  cssSelector: string;
  consoleErrors: Array<{ level: string; message: string }>;
  analysis: FeatureAnalysisResult;
  status: 'submitted';
  createdAt: string;
}

export const DEFAULT_MODEL = 'gemini-3.8-flash';
export const PREVIEW_COOKIE_NAME = 'cmp_preview_artifact';
export const ARTIFACT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{3,63}$/;
export const MAX_BODY_BYTES = 64 * 1024;

export const FEATURE_MANIFESTS: Record<string, GovFeatureManifest> = {
  'gov-top-bar': {
    featureId: 'gov-top-bar',
    label: 'Top Bar & Filters',
    description: 'Header branding, country switcher, view-mode tabs, search bar, and responsibility/branch filters.',
    selector: '[data-feature-id="gov-top-bar"]',
    targetFile: 'apps/gov-org-chart/src/components/TopBar.tsx',
    allowedGlobs: [
      'apps/gov-org-chart/src/components/TopBar.tsx',
      'apps/gov-org-chart/src/styles.css',
    ],
    customizability: {
      level: 'full_prototype',
      allowSimulatedData: true,
      guardrails: [
        'Preserve TopBarProps signature and all existing search/branch/topic/viewMode callbacks.',
        'Keep header controls responsive and WCAG 2.2 AA contrast compliant.',
      ],
      suggestedPrompts: [
        'Add quick preset filter chips like "Cabinet Priorities" or "Close Votes"',
        'Highlight active filters with live match counts & Canadian crimson styling',
      ],
    },
  },
  'gov-org-view': {
    featureId: 'gov-org-view',
    label: 'Org Chart Workspace',
    description: 'Main Cabinet Hub feed, interactive Visual Map, Legislative Radar, and Branch hierarchy columns.',
    selector: '[data-feature-id="gov-org-view"]',
    targetFile: 'apps/gov-org-chart/src/views/CabinetHubView.tsx',
    allowedGlobs: [
      'apps/gov-org-chart/src/views/**',
      'apps/gov-org-chart/src/components/TopBar.tsx',
      'apps/gov-org-chart/src/styles.css',
    ],
    customizability: {
      level: 'full_prototype',
      allowSimulatedData: true,
      guardrails: [
        'Preserve GovViewProps interface compatibility across CabinetHubView, VisualMapView, and BranchColumnsView.',
        'Clearly badge any client-side simulated/demo metrics or estimators as Demo.',
      ],
      suggestedPrompts: [
        'Add a "How Does This Bill Affect Me?" province impact simulator on feed cards',
        'Turn the live feed into a high-energy Civic Momentum Pulse with polls & streaks',
      ],
    },
  },
  'gov-inspector': {
    featureId: 'gov-inspector',
    label: 'Detail Inspector Panel',
    description: 'Right-hand slide-out panel showing selected MP/Senator career history, sponsored bills, updates, and news.',
    selector: '[data-feature-id="gov-inspector"]',
    targetFile: 'apps/gov-org-chart/src/components/InspectorPanel.tsx',
    allowedGlobs: [
      'apps/gov-org-chart/src/components/InspectorPanel.tsx',
      'apps/gov-org-chart/src/styles.css',
    ],
    customizability: {
      level: 'full_prototype',
      allowSimulatedData: true,
      guardrails: [
        'Preserve InspectorPanel prop contract and accessible tab navigation.',
        'Do not fabricate official factual claims without marking simulated extras as Demo.',
      ],
      suggestedPrompts: [
        'Add an interactive "Key Voting Alignment" scorecard for each member',
        'Add one-click bill comparison & plain-language explainer summary in the inspector',
      ],
    },
  },
};

export function scrubFeedbackText(input: string): string {
  if (!input) {
    return '';
  }
  return input
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/ya29\.[A-Za-z0-9._\-+/=]+/g, '[REDACTED_OAUTH]')
    .replace(/sk-ant-[A-Za-z0-9_-]{6,}/g, '[REDACTED_ANTHROPIC_KEY]')
    .replace(/sk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{6,}/g, '[REDACTED_API_KEY]')
    .replace(/AIza[0-9A-Za-z_-]{12,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/AQ\.[A-Za-z0-9._-]{12,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{10,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/github_pat_[A-Za-z0-9_]{10,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/(api[_-]?key\s*[:=]\s*["']?)[A-Za-z0-9._-]{6,}/gi, '$1[REDACTED_KEY]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function globMatches(pattern: string, candidate: string): boolean {
  const normalizedPattern = pattern.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  let regexStr = '^';
  let i = 0;
  while (i < normalizedPattern.length) {
    if (normalizedPattern[i] === '*' && normalizedPattern[i + 1] === '*') {
      if (normalizedPattern[i + 2] === '/') {
        regexStr += '(?:.+/)?';
        i += 3;
      } else {
        regexStr += '.*';
        i += 2;
      }
    } else if (normalizedPattern[i] === '*') {
      regexStr += '[^/]*';
      i += 1;
    } else if (normalizedPattern[i] === '?') {
      regexStr += '[^/]';
      i += 1;
    } else {
      regexStr += normalizedPattern[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  regexStr += '$';
  return new RegExp(regexStr).test(candidate);
}

/**
 * Validates that a repo-relative file path is well-formed, non-traversing,
 * not targeting reserved paths (.git, .env*, .feedback-artifacts), and within manifest allowedGlobs.
 */
export function isPathAllowedByManifest(relPath: string, manifest: GovFeatureManifest): boolean {
  if (typeof relPath !== 'string' || !relPath || relPath.trim() !== relPath) {
    return false;
  }
  if (relPath.includes('\0') || relPath.includes('\\') || relPath.startsWith('/')) {
    return false;
  }
  let decoded = relPath;
  try {
    decoded = decodeURIComponent(relPath);
  } catch {
    return false;
  }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.startsWith('/')) {
    return false;
  }
  const normalized = relPath.replace(/\/+/g, '/');
  if (normalized !== relPath || normalized.startsWith('~/') || /^[a-zA-Z]:/.test(normalized)) {
    return false;
  }
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return false;
    }
    if (seg === '.git' || seg === '.feedback-artifacts' || seg.startsWith('.env')) {
      return false;
    }
  }
  return manifest.allowedGlobs.some((glob) => globMatches(glob, normalized));
}

export function scrubHistoryTurns(
  rawHistory: Array<{ role?: string; text?: string }> | undefined
): ChatTurn[] {
  if (!Array.isArray(rawHistory)) {
    return [];
  }
  return rawHistory
    .slice(-8)
    .map((turn): ChatTurn | null => {
      const text = typeof turn?.text === 'string' ? scrubFeedbackText(turn.text.trim()) : '';
      if (!text) return null;
      const role = turn.role === 'assistant' ? 'assistant' : 'user';
      return { role, text: text.slice(0, 600) };
    })
    .filter((t): t is ChatTurn => t !== null);
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) {
    return result;
  }
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function extractPreviewArtifactId(cookieHeader: string | undefined): string | null {
  const cookies = parseCookieHeader(cookieHeader);
  const raw = cookies[PREVIEW_COOKIE_NAME]?.trim();
  if (!raw || !ARTIFACT_ID_RE.test(raw)) {
    return null;
  }
  return raw;
}

/**
 * Extracts and validates structured `{ reasoning, reply, edits }` from Gemini's JSON output.
 */
export function parseModelPatchResponse(rawText: string): ParsedModelPatch | null {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return null;
  }
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  let candidateJson = fenceMatch ? fenceMatch[1].trim() : trimmed;

  if (!candidateJson.startsWith('{')) {
    const firstBrace = candidateJson.indexOf('{');
    const lastBrace = candidateJson.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      candidateJson = candidateJson.slice(firstBrace, lastBrace + 1);
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidateJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as {
    reasoning?: unknown;
    reply?: unknown;
    edits?: unknown;
    changes?: unknown;
  };

  const reasoning = scrubFeedbackText(typeof obj.reasoning === 'string' ? obj.reasoning.trim() : '');
  const reply = scrubFeedbackText(typeof obj.reply === 'string' ? obj.reply.trim() : '');
  const rawEdits = Array.isArray(obj.edits)
    ? obj.edits
    : Array.isArray(obj.changes)
      ? obj.changes
      : [];
  const edits: PatchEdit[] = [];

  for (const entry of rawEdits) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as {
      file?: unknown;
      path?: unknown;
      search?: unknown;
      old?: unknown;
      replace?: unknown;
      new?: unknown;
      append?: unknown;
    };
    const file =
      typeof item.file === 'string'
        ? item.file.trim()
        : typeof item.path === 'string'
          ? item.path.trim()
          : '';
    const replaceRaw = typeof item.replace === 'string' ? item.replace : typeof item.new === 'string' ? item.new : '';
    const replace = scrubFeedbackText(replaceRaw);
    const append = item.append === true;
    const search =
      typeof item.search === 'string'
        ? item.search
        : typeof item.old === 'string'
          ? item.old
          : undefined;
    if (!file || (!append && typeof search !== 'string')) continue;
    if (!append && !search) continue;
    edits.push({
      file,
      replace,
      ...(search !== undefined ? { search } : {}),
      ...(append ? { append: true } : {}),
    });
  }

  if (!reply && edits.length === 0) {
    return null;
  }
  return {
    reasoning: reasoning || 'Analyzed the fenced UI component and prepared a targeted source patch.',
    reply: reply || 'Prepared UI refinement patch.',
    edits,
  };
}

/**
 * Applies a single search/replace or append edit to source text deterministically.
 */
export function applyEditToContent(
  content: string,
  edit: PatchEdit
): { ok: true; nextContent: string } | { ok: false; error: string } {
  if (edit.append) {
    const separator = content.endsWith('\n') ? '' : '\n';
    return {
      ok: true,
      nextContent: `${content}${separator}\n/* EXP-006 Refinement */\n${edit.replace}\n`,
    };
  }
  const search = edit.search ?? '';
  if (!search) {
    return { ok: false, error: `Missing non-empty search block for ${edit.file}` };
  }
  const firstIdx = content.indexOf(search);
  if (firstIdx !== -1) {
    const nextContent =
      content.slice(0, firstIdx) + edit.replace + content.slice(firstIdx + search.length);
    return { ok: true, nextContent };
  }

  // Fallback: normalize CRLF -> LF just in case
  const normContent = content.replace(/\r\n/g, '\n');
  const normSearch = search.replace(/\r\n/g, '\n');
  const normIdx = normContent.indexOf(normSearch);
  if (normIdx !== -1) {
    const nextContent =
      normContent.slice(0, normIdx) + edit.replace + normContent.slice(normIdx + normSearch.length);
    return { ok: true, nextContent };
  }

  return {
    ok: false,
    error: `Could not locate exact search snippet in ${edit.file}: ${JSON.stringify(search.slice(0, 80))}`,
  };
}

/**
 * Trims large stylesheets so Gemini sees exact tokens and relevant classes without overflowing prompt budget.
 */
export function compactStylesheetForPrompt(cssContent: string): string {
  const lines = cssContent.split('\n');
  if (lines.length <= 260) {
    return cssContent;
  }
  const head = lines.slice(0, 180).join('\n');
  const tail = lines.slice(-60).join('\n');
  return `${head}\n/* ... (${lines.length - 240} middle lines omitted; use append: true on styles.css for new rules or match exact :root / topbar selectors above) ... */\n${tail}`;
}

export function buildSourceContextPrompt(params: {
  manifest: GovFeatureManifest;
  files: Array<{ relPath: string; content: string }>;
  prompt: string;
  route: string;
  cssSelector: string;
  history: ChatTurn[];
  synthesizedPrompt?: string;
  retentionStrategy?: string;
  compilerError?: string;
  previousEdits?: PatchEdit[];
}): string {
  const fileBlocks = params.files
    .map((f) => {
      const displayContent = f.relPath.endsWith('styles.css')
        ? compactStylesheetForPrompt(f.content)
        : f.content;
      return `=== FILE: ${f.relPath} ===\n${displayContent}`;
    })
    .join('\n\n');

  const strategyLines: string[] = [];
  if (params.retentionStrategy) {
    strategyLines.push(`Researched retention & stickiness strategy:\n${scrubFeedbackText(params.retentionStrategy)}`);
  }
  if (params.synthesizedPrompt) {
    strategyLines.push(`Synthesized generation brief:\n${scrubFeedbackText(params.synthesizedPrompt)}`);
  }
  const strategySection = strategyLines.length > 0 ? `\n${strategyLines.join('\n\n')}\n` : '';

  const prevEditsText =
    params.previousEdits && params.previousEdits.length > 0
      ? `\nYour previous edits that caused the error (against line numbers of the patched file):\n${JSON.stringify(params.previousEdits, null, 2).slice(0, 6000)}\n`
      : '';

  const errorSection = params.compilerError
    ? `\n\nPREVIOUS PATCH FAILED COMPILATION/VALIDATION. FIX THIS ERROR CAREFULLY AND RETURN COMPLETE CORRECTED EDITS AGAINST THE ORIGINAL SOURCE FILES ABOVE:\n${scrubFeedbackText(params.compilerError).slice(0, 2000)}${prevEditsText}\n`
    : '';

  return [
    `Active route: ${params.route || '/'}`,
    `Triggered selector: ${params.cssSelector || params.manifest.selector}`,
    `Feature fence (${params.manifest.featureId} - ${params.manifest.label}): ${params.manifest.description}`,
    `Developer customizability contract: level=${params.manifest.customizability.level}, allowSimulatedData=${params.manifest.customizability.allowSimulatedData}`,
    `Developer guardrails:\n${params.manifest.customizability.guardrails.map((g) => `- ${g}`).join('\n')}`,
    `Allowed paths: ${params.manifest.allowedGlobs.join(', ')}`,
    `Recent turns: ${params.history.length > 0 ? params.history.map((h) => `${h.role}: ${h.text}`).join(' | ') : '(first turn)'}`,
    strategySection,
    'Current source files:',
    fileBlocks,
    errorSection,
    `User refinement request: ${params.prompt}`,
  ].join('\n');
}

function compactFileForAnalysis(relPath: string, content: string): string {
  const lines = content.split('\n');
  if (lines.length <= 140) {
    return content;
  }
  const head = lines.slice(0, 100).join('\n');
  const tail = lines.slice(-30).join('\n');
  return `${head}\n/* ... (${lines.length - 130} lines omitted in overview for ${relPath}) ... */\n${tail}`;
}

export function buildAnalysisContextPrompt(params: {
  manifest: GovFeatureManifest;
  files: Array<{ relPath: string; content: string }>;
  prompt: string;
  route: string;
  cssSelector: string;
  consoleErrors: Array<{ level: string; message: string }>;
  history: ChatTurn[];
}): string {
  const fileOverviews = params.files
    .map((f) => `=== FILE: ${f.relPath} ===\n${compactFileForAnalysis(f.relPath, f.content)}`)
    .join('\n\n');

  const errorsText =
    params.consoleErrors.length > 0
      ? params.consoleErrors.slice(-5).map((e) => `[${e.level}] ${scrubFeedbackText(e.message)}`).join('\n')
      : '(none captured)';

  return [
    `Active route: ${params.route || '/'}`,
    `Triggered selector: ${params.cssSelector || params.manifest.selector}`,
    `Fenced feature: ${params.manifest.featureId} (${params.manifest.label}) — ${params.manifest.description}`,
    `Developer customizability contract: level=${params.manifest.customizability.level}, allowSimulatedData=${params.manifest.customizability.allowSimulatedData}`,
    `Developer guardrails:\n${params.manifest.customizability.guardrails.map((g) => `- ${g}`).join('\n')}`,
    `Editable files in fence: ${params.files.map((f) => f.relPath).join(', ')}`,
    `Recent chat turns: ${params.history.length > 0 ? params.history.map((h) => `${h.role}: ${h.text}`).join(' | ') : '(first turn)'}`,
    `Recent console errors:\n${errorsText}`,
    '',
    'Fenced source structure (summary):',
    fileOverviews,
    '',
    `User feedback / prompt: ${params.prompt}`,
  ].join('\n');
}

function parseJsonObjectFromLlm(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  let candidateJson = fenceMatch ? fenceMatch[1].trim() : trimmed;
  if (!candidateJson.startsWith('{')) {
    const first = candidateJson.indexOf('{');
    const last = candidateJson.lastIndexOf('}');
    if (first >= 0 && last > first) {
      candidateJson = candidateJson.slice(first, last + 1);
    }
  }
  try {
    const parsed: unknown = JSON.parse(candidateJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function parseFeatureAnalysisResponse(
  rawText: string,
  manifest: GovFeatureManifest,
  cleanPrompt: string,
  analysisId: string,
  model: string
): FeatureAnalysisResult | null {
  const obj = parseJsonObjectFromLlm(rawText);
  if (!obj) return null;

  const sentRaw = (obj.sentiment && typeof obj.sentiment === 'object' ? obj.sentiment : {}) as Record<string, unknown>;
  const rawPolarity = typeof sentRaw.polarity === 'string' ? sentRaw.polarity.toLowerCase() : '';
  const polarity: SentimentPolarity =
    rawPolarity === 'frustrated' || rawPolarity === 'confused' || rawPolarity === 'positive'
      ? rawPolarity
      : 'neutral';
  const rawScore = typeof sentRaw.score === 'number' && Number.isFinite(sentRaw.score) ? sentRaw.score : 0;
  const score = Math.max(-1, Math.min(1, rawScore));
  const signals = Array.isArray(sentRaw.signals)
    ? sentRaw.signals.filter((s): s is string => typeof s === 'string').map((s) => scrubFeedbackText(s.trim())).filter(Boolean).slice(0, 5)
    : [];
  const sentimentSummary = scrubFeedbackText(
    typeof sentRaw.summary === 'string' && sentRaw.summary.trim()
      ? sentRaw.summary.trim()
      : `User expressed ${polarity} sentiment regarding ${manifest.label}.`
  );

  const rawCat = typeof obj.category === 'string' ? obj.category.toLowerCase() : '';
  const category: ReportCategory =
    rawCat === 'bug' || rawCat === 'ux_friction' || rawCat === 'feature_request'
      ? rawCat
      : 'retention_opportunity';

  const rawSev = typeof obj.severity === 'string' ? obj.severity.toLowerCase() : '';
  const severity: ReportSeverity = rawSev === 'high' || rawSev === 'low' ? rawSev : 'medium';

  const retRaw = (obj.retentionInsight && typeof obj.retentionInsight === 'object' ? obj.retentionInsight : {}) as Record<string, unknown>;
  const problem = scrubFeedbackText(
    typeof retRaw.problem === 'string' && retRaw.problem.trim()
      ? retRaw.problem.trim()
      : `Friction or low engagement around ${manifest.label}.`
  );
  const stickinessStrategy = scrubFeedbackText(
    typeof retRaw.stickinessStrategy === 'string' && retRaw.stickinessStrategy.trim()
      ? retRaw.stickinessStrategy.trim()
      : `Increase visual scannability, immediate feedback, and clear next-step affordances inside ${manifest.label}.`
  );
  const expectedImpact = scrubFeedbackText(
    typeof retRaw.expectedImpact === 'string' && retRaw.expectedImpact.trim()
      ? retRaw.expectedImpact.trim()
      : 'Higher session engagement and repeat return usage.'
  );

  const bugRaw = (obj.bugReportDraft && typeof obj.bugReportDraft === 'object' ? obj.bugReportDraft : {}) as Record<string, unknown>;
  const title = scrubFeedbackText(
    typeof bugRaw.title === 'string' && bugRaw.title.trim()
      ? bugRaw.title.trim()
      : `[${manifest.featureId}] ${cleanPrompt.slice(0, 64)}`
  );
  const bugSummary = scrubFeedbackText(
    typeof bugRaw.summary === 'string' && bugRaw.summary.trim() ? bugRaw.summary.trim() : problem
  );
  const stepsOrContext = scrubFeedbackText(
    typeof bugRaw.stepsOrContext === 'string' && bugRaw.stepsOrContext.trim()
      ? bugRaw.stepsOrContext.trim()
      : `Feature: ${manifest.featureId}; User input: ${cleanPrompt}`
  );
  const recommendedFix = scrubFeedbackText(
    typeof bugRaw.recommendedFix === 'string' && bugRaw.recommendedFix.trim()
      ? bugRaw.recommendedFix.trim()
      : stickinessStrategy
  );

  const synthesizedPrompt = scrubFeedbackText(
    typeof obj.synthesizedPrompt === 'string' && obj.synthesizedPrompt.trim()
      ? obj.synthesizedPrompt.trim()
      : `${cleanPrompt}\nApproach: ${stickinessStrategy}`
  );
  const reply = scrubFeedbackText(
    typeof obj.reply === 'string' && obj.reply.trim()
      ? obj.reply.trim()
      : `${sentimentSummary} ${stickinessStrategy}`
  );

  return {
    analysisId,
    featureId: manifest.featureId,
    featureLabel: manifest.label,
    sentiment: {
      polarity,
      score,
      summary: sentimentSummary,
      signals,
    },
    category,
    severity,
    retentionInsight: {
      problem,
      stickinessStrategy,
      expectedImpact,
    },
    reply,
    synthesizedPrompt,
    bugReportDraft: {
      title,
      summary: bugSummary,
      stepsOrContext,
      recommendedFix,
    },
    model,
  };
}

/**
 * Extracts normalized file paths touched in a unified git diff header (`diff --git a/... b/...`).
 */
export function extractPatchedFilesFromDiff(patchDiff: string): string[] {
  const files = new Set<string>();
  const re = /^diff --git a\/(\S+)\s+b\/(\S+)$/gm;
  let match: RegExpExecArray | null = re.exec(patchDiff);
  while (match) {
    if (match[1]) files.add(match[1]);
    if (match[2]) files.add(match[2]);
    match = re.exec(patchDiff);
  }
  return Array.from(files);
}

export interface ExtractedGeminiCandidate {
  text: string;
  finishReason?: string;
  promptTokens?: number;
  thoughtsTokens?: number;
  outputTokens?: number;
}

interface RawGeminiPart {
  text?: unknown;
  thought?: unknown;
}

interface RawGeminiResponse {
  candidates?: Array<{
    finishReason?: unknown;
    content?: {
      parts?: RawGeminiPart[];
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: unknown;
    thoughtsTokenCount?: unknown;
    candidatesTokenCount?: unknown;
  };
}

/**
 * Extracts non-thought JSON text and token/finish metadata from a Gemini generateContent payload.
 */
export function extractGeminiCandidateText(rawJson: unknown): ExtractedGeminiCandidate {
  if (!rawJson || typeof rawJson !== 'object') {
    return { text: '' };
  }
  const parsed = rawJson as RawGeminiResponse;
  const candidate = parsed.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const textParts: string[] = [];

  for (const part of parts) {
    if (part && part.thought === true) {
      continue;
    }
    if (part && typeof part.text === 'string' && part.text.trim().length > 0) {
      textParts.push(part.text);
    }
  }

  const usage = parsed.usageMetadata;
  return {
    text: textParts.join('\n').trim(),
    finishReason: typeof candidate?.finishReason === 'string' ? candidate.finishReason : undefined,
    promptTokens: typeof usage?.promptTokenCount === 'number' ? usage.promptTokenCount : undefined,
    thoughtsTokens: typeof usage?.thoughtsTokenCount === 'number' ? usage.thoughtsTokenCount : undefined,
    outputTokens: typeof usage?.candidatesTokenCount === 'number' ? usage.candidatesTokenCount : undefined,
  };
}


