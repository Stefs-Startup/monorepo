import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  ARTIFACT_ID_RE,
  buildAnalysisContextPrompt,
  buildSourceContextPrompt,
  DEFAULT_MODEL,
  escapeHtml,
  extractGeminiCandidateText,
  extractPatchedFilesFromDiff,
  extractPreviewArtifactId,
  FEATURE_MANIFESTS,
  isPathAllowedByManifest,
  MAX_BODY_BYTES,
  parseFeatureAnalysisResponse,
  parseModelPatchResponse,
  PREVIEW_COOKIE_NAME,
  scrubFeedbackText,
  scrubHistoryTurns,
  type ArtifactMeta,
  type ChatTurn,
  type FeatureAnalysisResult,
  type FeedbackJobMetrics,
  type FeedbackJobState,
  type FeedbackSubmitResult,
  type GovFeatureManifest,
  type JobProgressStep,
  type ParsedModelPatch,
  type PatchEdit,
  type SubmittedFeedbackReport,
} from './feedback-core.js';
import {
  buildTelemetrySummary,
  recordFeedbackEvent,
} from './feedback-observability.js';
import {
  findRepoRoot,
  promotePatchToBranch,
  readFencedSources,
  runWorktreeBuild,
  type TypecheckBuildRunner,
} from './feedback-worktree.js';

export type { ArtifactMeta, ArtifactStatus, GovFeatureManifest } from './feedback-core.js';
export { scrubFeedbackText } from './feedback-core.js';

interface RawModelConfig {
  mode?: string;
  provider?: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
}

interface RawFeedbackContext {
  featureId?: string;
  route?: string;
  cssSelector?: string;
  domSnippet?: string;
  consoleErrors?: unknown[];
}

interface RawChatTurn {
  role?: string;
  text?: string;
}

interface RawSubmitPayload {
  featureId?: string;
  prompt?: string;
  synthesizedPrompt?: string;
  retentionStrategy?: string;
  baseArtifactId?: string;
  artifactId?: string;
  analysis?: FeatureAnalysisResult;
  consoleErrors?: Array<{ level?: string; message?: string }>;
  history?: RawChatTurn[];
  context?: RawFeedbackContext;
  modelConfig?: RawModelConfig;
}

export interface ModelCallParams {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  timeoutMs?: number;
  thinkingBudget?: number;
  maxOutputTokens?: number;
  responseSchema?: Record<string, unknown>;
}

export interface ModelCallMetadata {
  text: string;
  finishReason?: string;
  promptTokens?: number;
  thoughtsTokens?: number;
  outputTokens?: number;
}

export type ModelCaller = (params: ModelCallParams) => Promise<string | ModelCallMetadata>;

export interface FeedbackHandlerDeps {
  repoRoot?: string;
  modelCaller?: ModelCaller;
  buildRunner?: TypecheckBuildRunner;
  llmTimeoutMs?: number;
}

const DEFAULT_GEMINI_TIMEOUT_MS = 120_000;
const GEMINI_THINKING_BUDGET = 2048;

function resolveLlmTimeoutMs(overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs > 0) {
    return overrideMs;
  }
  const envVal = Number(process.env.FEEDBACK_LLM_TIMEOUT_MS);
  if (Number.isFinite(envVal) && envVal > 0) {
    return envVal;
  }
  return DEFAULT_GEMINI_TIMEOUT_MS;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

const jobsStore = new Map<string, FeedbackJobState>();
const MAX_JOBS = 100;

export function resolveArtifactsRoot(): string {
  return path.resolve(
    process.env.FEEDBACK_ARTIFACTS_DIR ?? '/tmp/gov-data/feedback-artifacts'
  );
}

/**
 * Returns the verified `.feedback-artifacts/<id>/preview` directory if the request carries
 * a valid `cmp_preview_artifact` cookie, or `null` to serve the standard built app.
 */
export function resolveActivePreviewStaticRoot(
  req: http.IncomingMessage
): { artifactId: string; staticRoot: string } | null {
  const artifactId = extractPreviewArtifactId(req.headers.cookie);
  if (!artifactId) {
    return null;
  }
  const root = resolveArtifactsRoot();
  if (!fs.existsSync(root)) {
    return null;
  }
  const realRoot = fs.realpathSync(root);
  const previewDir = path.join(realRoot, artifactId, 'preview');
  const indexHtml = path.join(previewDir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    return null;
  }
  const realPreview = fs.realpathSync(previewDir);
  if (!realPreview.startsWith(realRoot + path.sep)) {
    return null;
  }
  return { artifactId, staticRoot: realPreview };
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendHtml(
  res: http.ServerResponse,
  statusCode: number,
  html: string,
  extraHeaders?: Record<string, string>
): void {
  const buf = Buffer.from(html, 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': String(buf.byteLength),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(buf);
}

async function readJsonBody(
  req: http.IncomingMessage
): Promise<{ ok: true; data: RawSubmitPayload } | { ok: false; status: number; error: string }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: 'Payload too large (max 64KB)' };
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return { ok: false, status: 400, error: 'Empty request body' };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Request body must be a JSON object' };
    }
    return { ok: true, data: parsed as RawSubmitPayload };
  } catch {
    return { ok: false, status: 400, error: 'Malformed JSON body' };
  }
}

const PATCH_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  required: ['reasoning', 'reply', 'edits'],
  properties: {
    reasoning: { type: 'STRING' },
    reply: { type: 'STRING' },
    edits: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['file', 'replace'],
        properties: {
          file: { type: 'STRING' },
          search: { type: 'STRING' },
          replace: { type: 'STRING' },
          append: { type: 'BOOLEAN' },
        },
      },
    },
  },
};

const ANALYSIS_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  required: ['sentiment', 'category', 'severity', 'retentionInsight', 'reply', 'synthesizedPrompt', 'bugReportDraft'],
  properties: {
    sentiment: {
      type: 'OBJECT',
      required: ['polarity', 'score', 'summary'],
      properties: {
        polarity: { type: 'STRING' },
        score: { type: 'NUMBER' },
        summary: { type: 'STRING' },
        signals: { type: 'ARRAY', items: { type: 'STRING' } },
      },
    },
    category: { type: 'STRING' },
    severity: { type: 'STRING' },
    retentionInsight: {
      type: 'OBJECT',
      required: ['problem', 'stickinessStrategy', 'expectedImpact'],
      properties: {
        problem: { type: 'STRING' },
        stickinessStrategy: { type: 'STRING' },
        expectedImpact: { type: 'STRING' },
      },
    },
    reply: { type: 'STRING' },
    synthesizedPrompt: { type: 'STRING' },
    bugReportDraft: {
      type: 'OBJECT',
      required: ['title', 'summary', 'stepsOrContext', 'recommendedFix'],
      properties: {
        title: { type: 'STRING' },
        summary: { type: 'STRING' },
        stepsOrContext: { type: 'STRING' },
        recommendedFix: { type: 'STRING' },
      },
    },
  },
};

async function callGeminiModel(params: ModelCallParams): Promise<ModelCallMetadata> {
  const timeoutMs = params.timeoutMs ?? resolveLlmTimeoutMs();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const apiBase = (
    process.env.GEMINI_API_BASE_URL || 'https://generativelanguage.googleapis.com'
  ).replace(/\/+$/, '');
  try {
    const res = await fetch(
      `${apiBase}/v1beta/models/${encodeURIComponent(params.model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': params.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: params.systemInstruction }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: params.userPrompt }],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: params.maxOutputTokens ?? 8192,
            responseMimeType: 'application/json',
            ...(params.responseSchema ? { responseSchema: params.responseSchema } : {}),
            thinkingConfig: {
              thinkingBudget: params.thinkingBudget ?? GEMINI_THINKING_BUDGET,
            },
          },
        }),
        signal: controller.signal,
      }
    );
    const text = await res.text();
    if (!res.ok) {
      throw new PipelineError(
        res.status >= 400 && res.status < 600 ? res.status : 502,
        `gemini_http_${res.status}`,
        `Gemini HTTP ${res.status}: ${scrubFeedbackText(text.slice(0, 240))}`
      );
    }
    const json = JSON.parse(text) as unknown;
    const extracted = extractGeminiCandidateText(json);
    if (!extracted.text) {
      const reason = extracted.finishReason || 'EMPTY_RESPONSE';
      throw new PipelineError(
        502,
        `gemini_${reason.toLowerCase()}`,
        `Gemini returned an empty completion (finishReason=${reason}, thoughtsTokens=${extracted.thoughtsTokens ?? 0}).`
      );
    }
    return extracted;
  } catch (err) {
    if (err instanceof PipelineError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new PipelineError(
        504,
        'llm_timeout',
        `Gemini request timed out after ${Math.round(timeoutMs / 1000)}s (model=${params.model}, promptChars=${params.userPrompt.length}).`
      );
    }
    const msg = err instanceof Error ? scrubFeedbackText(err.message) : 'Gemini transport error';
    throw new PipelineError(502, 'llm_transport_error', msg);
  } finally {
    clearTimeout(timer);
  }
}

function buildPatchSystemInstruction(manifest: GovFeatureManifest): string {
  return [
    `You are a creative Product Prototyper and React 19 + strict TypeScript engineer building quick, delight-first working features in the Canadian Government Org Chart application.`,
    `You are scoped strictly to feature "${manifest.featureId}" (${manifest.label}).`,
    `Allowed paths (ONLY edit files matching these paths): ${manifest.allowedGlobs.join(', ')}.`,
    `Creative Prototyping & Data Rules:`,
    `- Do NOT limit yourself to cosmetic CSS tweaks! Feel free to add working interactive calculators, simulators, polls, comparisons, saved watchlists, inline charts, or mini-workflows using local React state (useState, useMemo, localStorage) right inside the fenced feature.`,
    `- Always wire real piped app data (nodes, bills, news, events, changes) whenever available.`,
    `- Whenever a delightful capability requires data that is NOT piped from a backend API yet, build a realistic, clearly badged client-side Demo / Simulated dataset or local estimator right inside the fenced TSX file so the user gets an immediate, fun, demoable experience!`,
    `- Keep TypeScript strictly valid (never use "any" casts or ts-ignore comments; never specify duplicate keys in object spreads—always put {...prev} BEFORE overridden keys; preserve all existing component prop interfaces and exports).`,
    `- Use valid React 19 TSX syntax and accessible WCAG 2.2 AA contrast.`,
    `- Keep changes impactful yet surgical (1-4 concise edits total) rather than rewriting huge files.`,
    `- When editing TSX files, provide exact verbatim "search" strings that exist in the file and clean "replace" strings.`,
    `- When adding CSS rules to "apps/gov-org-chart/src/styles.css", prefer { "file": "apps/gov-org-chart/src/styles.css", "append": true, "replace": "..." } so your new rules cleanly override earlier styles without search mismatches.`,
    `Return ONLY valid JSON with exact keys:`,
    `{`,
    `  "reasoning": "2-4 sentences explaining how your prototype delights the user and what real vs. simulated demo data it uses.",`,
    `  "reply": "1-2 sentence concise chat summary telling the user what working capability you added to try right now.",`,
    `  "edits": [`,
    `    { "file": "apps/gov-org-chart/src/...", "search": "exact substring (omit if append=true)", "replace": "replacement code", "append": false }`,
    `  ]`,
    `}`,
  ].join('\n');
}

function buildAnalysisSystemInstruction(manifest: GovFeatureManifest): string {
  return [
    `You are a Principal Product Researcher & Creative UX Prototyper evaluating user feedback on the Canadian Government Org Chart app.`,
    `The feedback is scoped strictly to feature "${manifest.featureId}" (${manifest.label}).`,
    `Your goals:`,
    `1. Capture the user's true sentiment (polarity: "frustrated" | "confused" | "neutral" | "positive", numeric score -1..1, brief signals & summary).`,
    `2. Categorize the issue ("bug" | "ux_friction" | "retention_opportunity" | "feature_request") and severity ("low" | "medium" | "high").`,
    `3. Research and propose a creative, high-delight retention / stickiness feature or interactive prototype for THIS specific area — don't stop at styling; think of interactive tools, simulators, polls, comparisons, progress trackers, or habit loops that make users genuinely happy and want to come back.`,
    `4. Data pragmatism: leverage real piped app data (nodes, bills, news, events, changes) where present; when the best experience needs data not piped from the backend yet, specify a realistic client-side Demo/Simulated dataset (clearly labeled Demo) so we can show a compelling working prototype immediately.`,
    `5. Craft two artifacts grounded in the fenced files (${manifest.allowedGlobs.join(', ')}):`,
    `   - "synthesizedPrompt": A crystal-clear, actionable prototype engineering instruction describing the interactive capability, client-side state, and any Demo/simulated data needed inside ${manifest.allowedGlobs.join(', ')}.`,
    `   - "bugReportDraft": { "title", "summary", "stepsOrContext", "recommendedFix" } in case the user prefers filing a detailed report instead of generating a prototype.`,
    `   - "reply": 1-2 conversational sentences acknowledging their feeling and pitching the interactive prototype idea before letting them choose Build Live Prototype or Submit Bug Report.`,
    `Return ONLY valid JSON with exact shape:`,
    `{`,
    `  "sentiment": { "polarity": "frustrated|confused|neutral|positive", "score": -0.5, "summary": "...", "signals": ["..."] },`,
    `  "category": "bug|ux_friction|retention_opportunity|feature_request",`,
    `  "severity": "low|medium|high",`,
    `  "retentionInsight": { "problem": "...", "stickinessStrategy": "...", "expectedImpact": "..." },`,
    `  "reply": "...",`,
    `  "synthesizedPrompt": "...",`,
    `  "bugReportDraft": { "title": "...", "summary": "...", "stepsOrContext": "...", "recommendedFix": "..." }`,
    `}`,
  ].join('\n');
}

function listArtifactMetas(root: string): ArtifactMeta[] {
  if (!fs.existsSync(root)) {
    return [];
  }
  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  const metas: ArtifactMeta[] = [];
  for (const dir of dirs) {
    if (!ARTIFACT_ID_RE.test(dir.name)) continue;
    const metaPath = path.join(root, dir.name, 'meta.json');
    if (!fs.existsSync(metaPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ArtifactMeta;
      metas.push(parsed);
    } catch {
      // Skip malformed entry
    }
  }
  metas.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return metas;
}

class PipelineError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface ExecutePipelineParams {
  jobId: string;
  manifest: GovFeatureManifest;
  cleanPrompt: string;
  cleanRoute: string;
  cleanSelector: string;
  cleanHistory: ChatTurn[];
  synthesizedPrompt?: string;
  retentionStrategy?: string;
  baseArtifactId?: string;
  modelConfig?: RawModelConfig;
  deps?: FeedbackHandlerDeps;
  onStepUpdate?: (phase: string, steps: JobProgressStep[], metrics?: FeedbackJobMetrics) => void;
}

async function executeRefinementPipeline(params: ExecutePipelineParams): Promise<FeedbackSubmitResult> {
  const { jobId, manifest, cleanPrompt, cleanRoute, cleanSelector, cleanHistory, deps } = params;
  const root = resolveArtifactsRoot();
  const repoRoot = deps?.repoRoot ?? findRepoRoot();
  const modelCaller = deps?.modelCaller ?? callGeminiModel;
  const usingCustomModelCaller = Boolean(deps?.modelCaller);
  const pipelineStart = Date.now();

  const byokKey =
    params.modelConfig?.mode === 'byok' && typeof params.modelConfig.apiKey === 'string'
      ? params.modelConfig.apiKey.trim()
      : '';
  const envKey = process.env.GEMINI_API_KEY?.trim() || '';
  const activeApiKey = byokKey || envKey;

  if (!usingCustomModelCaller && !activeApiKey) {
    throw new PipelineError(
      422,
      'missing_api_key',
      'No GEMINI_API_KEY configured. Set GEMINI_API_KEY or paste a Gemini API key in ⚙ Settings.'
    );
  }

  const metrics: FeedbackJobMetrics = {
    promptChars: 0,
    fileCount: 0,
    attemptCount: 0,
    llmDurationMs: 0,
    buildDurationMs: 0,
    totalDurationMs: 0,
  };

  const steps: JobProgressStep[] = [
    { label: 'Inspecting fenced source files', status: 'running' },
    { label: `Reasoning & planning patch (${DEFAULT_MODEL})`, status: 'pending' },
    { label: 'Compiling & verifying in isolated git worktree', status: 'pending' },
    { label: 'Packaging live in-place preview', status: 'pending' },
  ];
  const emit = (phase: string) => {
    metrics.totalDurationMs = Date.now() - pipelineStart;
    params.onStepUpdate?.(phase, steps.map((s) => ({ ...s })), { ...metrics });
  };

  recordFeedbackEvent(root, {
    jobId,
    event: 'job.started',
    data: {
      featureId: manifest.featureId,
      model: DEFAULT_MODEL,
      promptLen: cleanPrompt.length,
      hasBaseArtifact: Boolean(params.baseArtifactId),
    },
  });

  // Step 1: Read actual source files (plus optional baseArtifactId diff for multi-turn chaining)
  const s1Start = Date.now();
  emit(steps[0].label);

  let basePatchDiff: string | undefined;
  if (params.baseArtifactId) {
    const baseBundle = resolveArtifactBundleSafe(root, params.baseArtifactId);
    if (baseBundle && baseBundle.diff.trim()) {
      basePatchDiff = baseBundle.diff;
    }
  }

  const sourceFiles = await readFencedSources(repoRoot, manifest, basePatchDiff);
  metrics.fileCount = sourceFiles.length;
  steps[0].status = 'done';
  steps[0].durationMs = Date.now() - s1Start;

  const id = `art-${crypto.randomBytes(5).toString('hex')}`;
  const artifactDir = path.join(root, id);
  const previewDir = path.join(artifactDir, 'preview');
  const systemInstruction = buildPatchSystemInstruction(manifest);

  let lastCompilerError: string | undefined;
  let lastFailedEdits: PatchEdit[] | undefined;
  let finalParsed: ParsedModelPatch | null = null;
  let finalBuild: { changedFiles: string[]; patchDiff: string } | null = null;
  let healed = false;
  const timeoutMs = resolveLlmTimeoutMs(deps?.llmTimeoutMs);

  try {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      metrics.attemptCount = attempt;
      const s2Start = Date.now();
      if (attempt === 2) {
        steps[1].label = `Self-healing build error (${DEFAULT_MODEL})`;
        steps[1].status = 'running';
        steps[2].status = 'pending';
        emit(steps[1].label);
      } else {
        steps[1].status = 'running';
        emit(steps[1].label);
      }

      const userPrompt = buildSourceContextPrompt({
        manifest,
        files: sourceFiles,
        prompt: cleanPrompt,
        route: cleanRoute,
        cssSelector: cleanSelector,
        history: cleanHistory,
        synthesizedPrompt: params.synthesizedPrompt,
        retentionStrategy: params.retentionStrategy,
        compilerError: lastCompilerError,
        previousEdits: lastFailedEdits,
      });
      metrics.promptChars = userPrompt.length;

      recordFeedbackEvent(root, {
        jobId,
        event: 'llm.request',
        data: {
          attempt,
          model: DEFAULT_MODEL,
          promptChars: userPrompt.length,
          fileCount: sourceFiles.length,
          timeoutMs,
        },
      });

      let rawResponse: string | ModelCallMetadata;
      try {
        rawResponse = await modelCaller({
          apiKey: activeApiKey || 'test-key',
          model: DEFAULT_MODEL,
          systemInstruction,
          userPrompt,
          timeoutMs,
          responseSchema: PATCH_RESPONSE_SCHEMA,
        });
      } catch (llmErr) {
        const llmMs = Date.now() - s2Start;
        metrics.llmDurationMs += llmMs;
        steps[1].status = 'failed';
        steps[1].durationMs = llmMs;
        if (llmErr instanceof PipelineError) {
          metrics.errorCode = llmErr.code;
        } else if (llmErr instanceof Error && llmErr.name === 'AbortError') {
          metrics.errorCode = 'llm_timeout';
          emit('LLM request timed out');
          throw new PipelineError(
            504,
            'llm_timeout',
            `Gemini request timed out after ${Math.round(timeoutMs / 1000)}s (model=${DEFAULT_MODEL}, promptChars=${userPrompt.length}).`
          );
        } else {
          metrics.errorCode = 'llm_error';
        }
        emit('LLM reasoning failed');
        throw llmErr;
      }

      const llmMs = Date.now() - s2Start;
      metrics.llmDurationMs += llmMs;

      const rawCompletion = typeof rawResponse === 'string' ? rawResponse : rawResponse.text;
      if (typeof rawResponse !== 'string') {
        metrics.finishReason = rawResponse.finishReason;
        metrics.promptTokens = rawResponse.promptTokens;
        metrics.thoughtsTokens = rawResponse.thoughtsTokens;
        metrics.outputTokens = rawResponse.outputTokens;
      }

      const parsed = parseModelPatchResponse(rawCompletion);
      let parseErrMsg: string | null = null;
      if (!parsed) {
        try {
          JSON.parse(rawCompletion.trim());
          parseErrMsg = 'Missing reply or edits array';
        } catch (jsonErr) {
          parseErrMsg = jsonErr instanceof Error ? jsonErr.message.slice(0, 120) : 'JSON parse failure';
        }
      }

      recordFeedbackEvent(root, {
        jobId,
        event: 'llm.response',
        data: {
          attempt,
          llmDurationMs: llmMs,
          responseChars: rawCompletion.length,
          finishReason: metrics.finishReason ?? null,
          promptTokens: metrics.promptTokens ?? null,
          thoughtsTokens: metrics.thoughtsTokens ?? null,
          outputTokens: metrics.outputTokens ?? null,
          parsedOk: Boolean(parsed),
          editCount: parsed?.edits.length ?? 0,
          ...(parseErrMsg ? { parseError: parseErrMsg } : {}),
        },
      });

      if (!parsed || parsed.edits.length === 0) {
        steps[1].status = 'failed';
        steps[1].durationMs = llmMs;
        lastCompilerError =
          'Your previous JSON output did not contain any valid { file, search, replace } or { file, append: true, replace } edits. Return ONLY valid JSON matching the exact schema with at least 1 concrete source edit.';
        if (attempt === 2) {
          metrics.errorCode = 'empty_patch';
          emit('Model did not produce structured code edits');
          throw new PipelineError(
            422,
            'empty_patch',
            `The model (${DEFAULT_MODEL}, finishReason=${metrics.finishReason ?? 'UNKNOWN'}) did not produce structured source edits after retry.`
          );
        }
        continue;
      }

      for (const edit of parsed.edits) {
        if (!isPathAllowedByManifest(edit.file, manifest)) {
          steps[1].status = 'failed';
          steps[1].durationMs = llmMs;
          metrics.errorCode = 'fence_violation';
          emit('Blocked out-of-fence path');
          throw new PipelineError(
            422,
            'fence_violation',
            `Rejected out-of-fence edit path "${scrubFeedbackText(edit.file)}" for feature ${manifest.featureId}`
          );
        }
      }

      steps[1].status = 'done';
      steps[1].durationMs = llmMs;

      const s3Start = Date.now();
      steps[2].status = 'running';
      emit(steps[2].label);

      fs.mkdirSync(previewDir, { recursive: true });
      const buildOutcome = await runWorktreeBuild({
        repoRoot,
        manifest,
        edits: parsed.edits,
        previewDir,
        basePatchDiff,
        buildRunner: deps?.buildRunner,
      });

      const buildMs = Date.now() - s3Start;
      metrics.buildDurationMs += buildMs;

      recordFeedbackEvent(root, {
        jobId,
        event: 'worktree.build',
        level: buildOutcome.ok ? 'info' : 'warn',
        data: {
          attempt,
          ok: buildOutcome.ok,
          stage: buildOutcome.stage,
          buildDurationMs: buildMs,
          fileCount: buildOutcome.changedFiles.length,
          error: buildOutcome.ok ? null : (buildOutcome.error?.slice(0, 180) ?? null),
        },
      });

      if (buildOutcome.ok) {
        steps[2].status = 'done';
        steps[2].durationMs = buildMs;
        finalParsed = parsed;
        finalBuild = {
          changedFiles: buildOutcome.changedFiles,
          patchDiff: buildOutcome.patchDiff,
        };
        if (attempt === 2) {
          healed = true;
        }
        break;
      }

      steps[2].status = 'failed';
      steps[2].durationMs = buildMs;

      if (buildOutcome.stage === 'fence') {
        fs.rmSync(artifactDir, { recursive: true, force: true });
        metrics.errorCode = 'fence_violation';
        emit('Feature fence violation');
        throw new PipelineError(422, 'fence_violation', buildOutcome.error || 'Fence violation');
      }

      lastFailedEdits = parsed.edits;
      lastCompilerError = scrubFeedbackText(buildOutcome.error || 'Build failed');
      if (attempt === 2) {
        fs.rmSync(artifactDir, { recursive: true, force: true });
        metrics.errorCode = 'build_failed';
        emit('Build verification failed after self-heal retry');
        throw new PipelineError(
          422,
          'build_failed',
          `Candidate patch failed TypeScript/Vite build after retry: ${lastCompilerError.slice(0, 320)}`
        );
      }
    }

    if (!finalParsed || !finalBuild) {
      fs.rmSync(artifactDir, { recursive: true, force: true });
      metrics.errorCode = 'pipeline_incomplete';
      throw new PipelineError(500, 'pipeline_incomplete', 'Refinement pipeline did not complete.');
    }

    const s4Start = Date.now();
    steps[3].status = 'running';
    emit(steps[3].label);

    const now = new Date().toISOString();
    const providerLabel = byokKey ? `byok:${DEFAULT_MODEL}` : `pool:${DEFAULT_MODEL}`;
    const meta: ArtifactMeta = {
      id,
      featureId: manifest.featureId,
      featureLabel: manifest.label,
      targetFile: finalBuild.changedFiles[0] ?? manifest.targetFile,
      changedFiles: finalBuild.changedFiles,
      prompt: cleanPrompt,
      route: cleanRoute,
      cssSelector: cleanSelector,
      reasoning: finalParsed.reasoning,
      modelSummary: `${providerLabel}: ${finalParsed.reply}`,
      model: DEFAULT_MODEL,
      liveModelUsed: true,
      healed,
      ...(params.baseArtifactId ? { baseArtifactId: params.baseArtifactId } : {}),
      status: 'pending_review',
      createdAt: now,
      updatedAt: now,
      previewUrl: `/__feedback/artifacts/${id}/preview/index.html`,
      reviewUrl: `/__feedback/review?id=${id}`,
    };

    fs.mkdirSync(artifactDir, { recursive: true });
    fs.writeFileSync(path.join(artifactDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
    fs.writeFileSync(path.join(artifactDir, 'patch.diff'), finalBuild.patchDiff, 'utf8');

    steps[3].status = 'done';
    steps[3].durationMs = Date.now() - s4Start;
    metrics.totalDurationMs = Date.now() - pipelineStart;
    emit('Ready for live in-place preview');

    recordFeedbackEvent(root, {
      jobId,
      event: 'job.completed',
      data: {
        artifactId: id,
        featureId: manifest.featureId,
        healed,
        attemptCount: metrics.attemptCount,
        llmDurationMs: metrics.llmDurationMs,
        buildDurationMs: metrics.buildDurationMs,
        totalDurationMs: metrics.totalDurationMs,
      },
    });

    return {
      jobId,
      id,
      artifactId: id,
      reply: finalParsed.reply,
      reasoning: finalParsed.reasoning,
      changedFiles: meta.changedFiles,
      model: DEFAULT_MODEL,
      liveModelUsed: true,
      healed,
      status: meta.status,
      featureId: meta.featureId,
      previewUrl: meta.previewUrl,
      reviewUrl: meta.reviewUrl,
      diff: finalBuild.patchDiff,
      metrics: { ...metrics },
    };
  } catch (err) {
    const code = err instanceof PipelineError ? err.code : metrics.errorCode ?? 'internal_error';
    const msg = err instanceof Error ? scrubFeedbackText(err.message) : 'Refinement failed';
    metrics.errorCode = code;
    metrics.totalDurationMs = Date.now() - pipelineStart;
    for (const s of steps) {
      if (s.status === 'running') {
        s.status = 'failed';
      }
    }
    emit(`Failed (${code})`);
    recordFeedbackEvent(root, {
      jobId,
      event: 'job.failed',
      level: 'error',
      data: {
        errorCode: code,
        message: msg.slice(0, 260),
        llmDurationMs: metrics.llmDurationMs,
        buildDurationMs: metrics.buildDurationMs,
        totalDurationMs: metrics.totalDurationMs,
      },
    });
    throw err;
  }
}

function resolveArtifactBundleSafe(root: string, id: string): { meta: ArtifactMeta; diff: string; dir: string } | null {
  if (!ARTIFACT_ID_RE.test(id)) return null;
  if (!fs.existsSync(root)) return null;
  const realRoot = fs.realpathSync(root);
  const dir = path.join(realRoot, id);
  if (!dir.startsWith(realRoot + path.sep) || !fs.existsSync(dir)) return null;
  const realDir = fs.realpathSync(dir);
  if (!realDir.startsWith(realRoot + path.sep)) return null;
  const metaPath = path.join(realDir, 'meta.json');
  if (!fs.existsSync(metaPath)) return null;
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ArtifactMeta;
  const diffPath = path.join(realDir, 'patch.diff');
  const diff = fs.existsSync(diffPath) ? fs.readFileSync(diffPath, 'utf8') : '';
  return { meta, diff, dir: realDir };
}

function listReports(root: string): SubmittedFeedbackReport[] {
  const reportsDir = path.join(root, 'reports');
  if (!fs.existsSync(reportsDir)) return [];
  const entries = fs.readdirSync(reportsDir).filter((f) => f.endsWith('.json'));
  const items: SubmittedFeedbackReport[] = [];
  for (const file of entries) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(reportsDir, file), 'utf8')) as SubmittedFeedbackReport;
      items.push(parsed);
    } catch {
      // Skip malformed entry
    }
  }
  items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return items.slice(0, 50);
}

function scrubConsoleErrorsList(raw: unknown): Array<{ level: string; message: string }> {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-10)
    .map((entry) => {
      const obj = entry && typeof entry === 'object' ? (entry as { level?: unknown; message?: unknown }) : {};
      const msg = typeof obj.message === 'string' ? scrubFeedbackText(obj.message.trim()) : '';
      if (!msg) return null;
      return {
        level: obj.level === 'warn' ? 'warn' : 'error',
        message: msg.slice(0, 400),
      };
    })
    .filter((x): x is { level: string; message: string } => x !== null);
}

function validateAndNormalizePayload(payload: RawSubmitPayload): {
  manifest: GovFeatureManifest;
  cleanPrompt: string;
  cleanRoute: string;
  cleanSelector: string;
  cleanHistory: ChatTurn[];
  synthesizedPrompt?: string;
  retentionStrategy?: string;
  baseArtifactId?: string;
} {
  const rawPrompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
  const cleanPrompt = scrubFeedbackText(rawPrompt);
  if (!cleanPrompt) {
    throw new PipelineError(400, 'invalid_request', 'prompt is required');
  }

  const rawFeatureId = payload.context?.featureId ?? payload.featureId ?? 'gov-org-view';
  const manifest = FEATURE_MANIFESTS[rawFeatureId];
  if (!manifest) {
    throw new PipelineError(
      422,
      'fence_violation',
      `Unknown or un-fenced featureId: ${scrubFeedbackText(String(rawFeatureId))}`
    );
  }

  const rawBaseId = typeof payload.baseArtifactId === 'string' ? payload.baseArtifactId.trim() : '';
  const baseArtifactId = rawBaseId && ARTIFACT_ID_RE.test(rawBaseId) ? rawBaseId : undefined;
  const synthesizedPrompt =
    typeof payload.synthesizedPrompt === 'string' && payload.synthesizedPrompt.trim()
      ? scrubFeedbackText(payload.synthesizedPrompt.trim()).slice(0, 3000)
      : undefined;
  const retentionStrategy =
    typeof payload.retentionStrategy === 'string' && payload.retentionStrategy.trim()
      ? scrubFeedbackText(payload.retentionStrategy.trim()).slice(0, 1500)
      : undefined;

  return {
    manifest,
    cleanPrompt,
    cleanRoute: scrubFeedbackText(payload.context?.route ?? '/'),
    cleanSelector: scrubFeedbackText(payload.context?.cssSelector ?? ''),
    cleanHistory: scrubHistoryTurns(payload.history),
    synthesizedPrompt,
    retentionStrategy,
    baseArtifactId,
  };
}

function pruneJobsIfNeeded(): void {
  if (jobsStore.size <= MAX_JOBS) return;
  const oldestKey = jobsStore.keys().next().value;
  if (oldestKey) {
    jobsStore.delete(oldestKey);
  }
}

function renderFallbackTriageHtml(metas: ArtifactMeta[], selectedId: string | null, root: string): string {
  const selected = (selectedId && metas.find((m) => m.id === selectedId)) || metas[0] || null;
  const bundle = selected ? resolveArtifactBundleSafe(root, selected.id) : null;
  const detail = !bundle
    ? '<p>No refinement artifacts yet. Open <a href="/">Canadian Gov Org Chart</a> and click <strong>Refine UI</strong>.</p>'
    : `<h2>${escapeHtml(bundle.meta.featureLabel)} (<code>${escapeHtml(bundle.meta.id)}</code>)</h2>
       <p><strong>Prompt:</strong> ${escapeHtml(bundle.meta.prompt)}</p>
       <p><strong>Reasoning:</strong> ${escapeHtml(bundle.meta.reasoning || '')}</p>
       <p><strong>Changed files:</strong> ${escapeHtml((bundle.meta.changedFiles || [bundle.meta.targetFile]).join(', '))}</p>
       <pre style="background:#0f172a;color:#e2e8f0;padding:14px;border-radius:8px;overflow:auto;">${escapeHtml(bundle.diff)}</pre>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>EXP-006 Artifact Inspector</title></head><body style="font-family:system-ui,sans-serif;max-width:960px;margin:24px auto;padding:0 16px;"><h1>EXP-006 Runtime Artifacts (${metas.length})</h1><p><a href="/">← Back to Live App</a></p>${detail}</body></html>`;
}

export function createFeedbackRequestHandler(deps: FeedbackHandlerDeps = {}) {
  return async function handleFeedbackWithDeps(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    searchParams: URLSearchParams
  ): Promise<boolean> {
    if (pathname !== '/__feedback' && !pathname.startsWith('/__feedback/')) {
      return false;
    }

    const method = req.method ?? 'GET';
    const root = resolveArtifactsRoot();

    if (method === 'GET' && pathname === '/__feedback/features') {
      sendJson(res, 200, { features: Object.values(FEATURE_MANIFESTS) });
      return true;
    }

    // 0. Sentiment & Retention Analysis endpoint (research before generate-vs-report choice)
    if (method === 'POST' && pathname === '/__feedback/analyze') {
      const bodyResult = await readJsonBody(req);
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.status, { error: bodyResult.error });
        return true;
      }

      let validated: ReturnType<typeof validateAndNormalizePayload>;
      try {
        validated = validateAndNormalizePayload(bodyResult.data);
      } catch (err) {
        if (err instanceof PipelineError) {
          sendJson(res, err.status, {
            error: err.code,
            message: err.message,
            ...(err.code === 'fence_violation' ? { allowedFeatures: Object.keys(FEATURE_MANIFESTS) } : {}),
          });
          return true;
        }
        throw err;
      }

      const byokKey =
        bodyResult.data.modelConfig?.mode === 'byok' && typeof bodyResult.data.modelConfig.apiKey === 'string'
          ? bodyResult.data.modelConfig.apiKey.trim()
          : '';
      const activeApiKey = byokKey || process.env.GEMINI_API_KEY?.trim() || '';
      const modelCaller = deps.modelCaller ?? callGeminiModel;
      if (!deps.modelCaller && !activeApiKey) {
        sendJson(res, 422, {
          error: 'missing_api_key',
          message: 'No GEMINI_API_KEY configured. Set GEMINI_API_KEY or paste your Gemini key in ⚙ Settings.',
        });
        return true;
      }

      const analysisId = `anl-${crypto.randomBytes(4).toString('hex')}`;
      const repoRoot = deps.repoRoot ?? findRepoRoot();
      const t0 = Date.now();
      recordFeedbackEvent(root, {
        jobId: analysisId,
        event: 'analysis.started',
        data: { featureId: validated.manifest.featureId, promptLen: validated.cleanPrompt.length },
      });

      try {
        let basePatchDiff: string | undefined;
        if (validated.baseArtifactId) {
          const baseBundle = resolveArtifactBundleSafe(root, validated.baseArtifactId);
          if (baseBundle && baseBundle.diff.trim()) basePatchDiff = baseBundle.diff;
        }
        const sourceFiles = await readFencedSources(repoRoot, validated.manifest, basePatchDiff);
        const consoleErrors = scrubConsoleErrorsList(
          bodyResult.data.context?.consoleErrors ?? bodyResult.data.consoleErrors
        );
        const userPrompt = buildAnalysisContextPrompt({
          manifest: validated.manifest,
          files: sourceFiles,
          prompt: validated.cleanPrompt,
          route: validated.cleanRoute,
          cssSelector: validated.cleanSelector,
          consoleErrors,
          history: validated.cleanHistory,
        });
        const timeoutMs = resolveLlmTimeoutMs(deps.llmTimeoutMs);
        const rawResp = await modelCaller({
          apiKey: activeApiKey || 'test-key',
          model: DEFAULT_MODEL,
          systemInstruction: buildAnalysisSystemInstruction(validated.manifest),
          userPrompt,
          timeoutMs,
          thinkingBudget: 1024,
          maxOutputTokens: 4096,
          responseSchema: ANALYSIS_RESPONSE_SCHEMA,
        });
        const rawText = typeof rawResp === 'string' ? rawResp : rawResp.text;
        const parsed = parseFeatureAnalysisResponse(
          rawText,
          validated.manifest,
          validated.cleanPrompt,
          analysisId,
          DEFAULT_MODEL
        );
        if (!parsed) {
          throw new PipelineError(422, 'analysis_parse_failed', 'Unable to parse structured sentiment & retention analysis.');
        }
        const durationMs = Date.now() - t0;
        if (typeof rawResp !== 'string') {
          parsed.metrics = {
            llmDurationMs: durationMs,
            promptTokens: rawResp.promptTokens,
            thoughtsTokens: rawResp.thoughtsTokens,
            outputTokens: rawResp.outputTokens,
            finishReason: rawResp.finishReason,
          };
        } else {
          parsed.metrics = { llmDurationMs: durationMs };
        }
        recordFeedbackEvent(root, {
          jobId: analysisId,
          event: 'analysis.completed',
          data: {
            featureId: validated.manifest.featureId,
            polarity: parsed.sentiment.polarity,
            category: parsed.category,
            llmDurationMs: durationMs,
          },
        });
        sendJson(res, 200, parsed);
      } catch (err) {
        const msg = err instanceof Error ? scrubFeedbackText(err.message) : 'Analysis failed';
        const code = err instanceof PipelineError ? err.code : 'analysis_failed';
        recordFeedbackEvent(root, {
          jobId: analysisId,
          event: 'analysis.failed',
          level: 'error',
          data: { errorCode: code, message: msg.slice(0, 220) },
        });
        sendJson(res, err instanceof PipelineError ? err.status : 500, { error: code, message: msg });
      }
      return true;
    }

    if (method === 'GET' && pathname === '/__feedback/reports') {
      sendJson(res, 200, { reports: listReports(root) });
      return true;
    }

    if (method === 'POST' && pathname === '/__feedback/reports') {
      const bodyResult = await readJsonBody(req);
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.status, { error: bodyResult.error });
        return true;
      }

      let validated: ReturnType<typeof validateAndNormalizePayload>;
      try {
        validated = validateAndNormalizePayload(bodyResult.data);
      } catch (err) {
        if (err instanceof PipelineError) {
          sendJson(res, err.status, { error: err.code, message: err.message });
          return true;
        }
        throw err;
      }

      const id = `rep-${crypto.randomBytes(5).toString('hex')}`;
      const rawAnalysis = bodyResult.data.analysis;
      const analysis: FeatureAnalysisResult = rawAnalysis
        ? parseFeatureAnalysisResponse(
            JSON.stringify(rawAnalysis),
            validated.manifest,
            validated.cleanPrompt,
            scrubFeedbackText(rawAnalysis.analysisId || id),
            scrubFeedbackText(rawAnalysis.model || DEFAULT_MODEL)
          ) ?? {
            analysisId: id,
            featureId: validated.manifest.featureId,
            featureLabel: validated.manifest.label,
            sentiment: { polarity: 'neutral', score: 0, summary: validated.cleanPrompt, signals: [] },
            category: 'bug',
            severity: 'medium',
            retentionInsight: {
              problem: validated.cleanPrompt,
              stickinessStrategy: validated.retentionStrategy || 'Improve usability and clarity.',
              expectedImpact: 'Reduced user friction.',
            },
            reply: validated.cleanPrompt,
            synthesizedPrompt: validated.synthesizedPrompt || validated.cleanPrompt,
            bugReportDraft: {
              title: `[${validated.manifest.featureId}] ${validated.cleanPrompt.slice(0, 64)}`,
              summary: validated.cleanPrompt,
              stepsOrContext: `Route: ${validated.cleanRoute}`,
              recommendedFix: validated.retentionStrategy || 'Investigate and refine fenced UI.',
            },
            model: DEFAULT_MODEL,
          }
        : {
            analysisId: id,
            featureId: validated.manifest.featureId,
            featureLabel: validated.manifest.label,
            sentiment: { polarity: 'neutral', score: 0, summary: validated.cleanPrompt, signals: [] },
            category: 'bug',
            severity: 'medium',
            retentionInsight: {
              problem: validated.cleanPrompt,
              stickinessStrategy: validated.retentionStrategy || 'Improve usability and clarity.',
              expectedImpact: 'Reduced user friction.',
            },
            reply: validated.cleanPrompt,
            synthesizedPrompt: validated.synthesizedPrompt || validated.cleanPrompt,
            bugReportDraft: {
              title: `[${validated.manifest.featureId}] ${validated.cleanPrompt.slice(0, 64)}`,
              summary: validated.cleanPrompt,
              stepsOrContext: `Route: ${validated.cleanRoute}`,
              recommendedFix: validated.retentionStrategy || 'Investigate and refine fenced UI.',
            },
            model: DEFAULT_MODEL,
          };

      const report: SubmittedFeedbackReport = {
        id,
        featureId: validated.manifest.featureId,
        featureLabel: validated.manifest.label,
        userPrompt: validated.cleanPrompt,
        route: validated.cleanRoute,
        cssSelector: validated.cleanSelector,
        consoleErrors: scrubConsoleErrorsList(
          bodyResult.data.context?.consoleErrors ?? bodyResult.data.consoleErrors
        ),
        analysis,
        status: 'submitted',
        createdAt: new Date().toISOString(),
      };

      const reportsDir = path.join(root, 'reports');
      fs.mkdirSync(reportsDir, { recursive: true });
      fs.writeFileSync(path.join(reportsDir, `${id}.json`), JSON.stringify(report, null, 2), 'utf8');
      recordFeedbackEvent(root, {
        jobId: id,
        event: 'report.submitted',
        data: { featureId: report.featureId, polarity: report.analysis.sentiment.polarity, category: report.analysis.category },
      });
      sendJson(res, 201, { id, status: report.status, report });
      return true;
    }

    // 1. Synchronous submission endpoint
    if (method === 'POST' && (pathname === '/__feedback/submit' || pathname === '/__feedback/submissions')) {
      const bodyResult = await readJsonBody(req);
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.status, { error: bodyResult.error });
        return true;
      }

      try {
        const validated = validateAndNormalizePayload(bodyResult.data);
        const syncJobId = `sync-${crypto.randomBytes(4).toString('hex')}`;
        const result = await executeRefinementPipeline({
          jobId: syncJobId,
          ...validated,
          modelConfig: bodyResult.data.modelConfig,
          deps,
        });
        sendJson(res, 201, result);
      } catch (err) {
        if (err instanceof PipelineError) {
          sendJson(res, err.status, {
            error: err.code,
            message: err.message,
            ...(err.code === 'fence_violation' ? { allowedFeatures: Object.keys(FEATURE_MANIFESTS) } : {}),
          });
        } else {
          const msg = err instanceof Error ? scrubFeedbackText(err.message) : 'Refinement failed';
          sendJson(res, 500, { error: 'internal_error', message: msg });
        }
      }
      return true;
    }

    // 2. Async job endpoint + observability listings
    if (method === 'GET' && pathname === '/__feedback/telemetry') {
      const jobsList = Array.from(jobsStore.values()).reverse();
      sendJson(res, 200, buildTelemetrySummary(root, jobsList));
      return true;
    }

    if (method === 'GET' && pathname === '/__feedback/jobs') {
      const jobs = Array.from(jobsStore.values()).slice(-50).reverse();
      sendJson(res, 200, { jobs });
      return true;
    }

    if (method === 'POST' && pathname === '/__feedback/jobs') {
      const bodyResult = await readJsonBody(req);
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.status, { error: bodyResult.error });
        return true;
      }

      let validated: ReturnType<typeof validateAndNormalizePayload>;
      try {
        validated = validateAndNormalizePayload(bodyResult.data);
      } catch (err) {
        if (err instanceof PipelineError) {
          sendJson(res, err.status, { error: err.code, message: err.message });
          return true;
        }
        throw err;
      }

      const jobId = `job-${crypto.randomBytes(5).toString('hex')}`;
      const now = new Date().toISOString();
      const job: FeedbackJobState = {
        jobId,
        featureId: validated.manifest.featureId,
        prompt: validated.cleanPrompt,
        status: 'running',
        phase: 'Inspecting fenced source files',
        steps: [
          { label: 'Inspecting fenced source files', status: 'running' },
          { label: `Reasoning & planning patch (${DEFAULT_MODEL})`, status: 'pending' },
          { label: 'Compiling & verifying in isolated git worktree', status: 'pending' },
          { label: 'Packaging live in-place preview', status: 'pending' },
        ],
        createdAt: now,
        updatedAt: now,
      };
      pruneJobsIfNeeded();
      jobsStore.set(jobId, job);

      void (async () => {
        try {
          const result = await executeRefinementPipeline({
            jobId,
            ...validated,
            modelConfig: bodyResult.data.modelConfig,
            deps,
            onStepUpdate: (phase, steps, metrics) => {
              job.phase = phase;
              job.steps = steps;
              if (metrics) job.metrics = metrics;
              job.updatedAt = new Date().toISOString();
            },
          });
          job.status = 'completed';
          job.result = result;
          job.metrics = result.metrics;
          job.updatedAt = new Date().toISOString();
        } catch (err) {
          job.status = 'failed';
          job.errorCode = err instanceof PipelineError ? err.code : job.metrics?.errorCode ?? 'internal_error';
          job.error = err instanceof Error ? scrubFeedbackText(err.message) : 'Refinement job failed';
          job.phase = `Failed (${job.errorCode})`;
          for (const s of job.steps) {
            if (s.status === 'running') s.status = 'failed';
          }
          job.updatedAt = new Date().toISOString();
        }
      })();

      sendJson(res, 202, job);
      return true;
    }

    const jobGetMatch = /^\/__feedback\/jobs\/([^/]+)$/.exec(pathname);
    if (method === 'GET' && jobGetMatch) {
      let jobId: string;
      try {
        jobId = decodeURIComponent(jobGetMatch[1]);
      } catch {
        sendJson(res, 400, { error: 'Malformed jobId' });
        return true;
      }
      const job = jobsStore.get(jobId);
      if (!job) {
        sendJson(res, 404, { error: 'Job not found' });
        return true;
      }
      sendJson(res, 200, job);
      return true;
    }

    // 3. In-place live preview session cookie routes
    if (method === 'POST' && pathname === '/__feedback/preview/activate') {
      const bodyResult = await readJsonBody(req);
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.status, { error: bodyResult.error });
        return true;
      }
      const rawId = typeof bodyResult.data.artifactId === 'string' ? bodyResult.data.artifactId.trim() : '';
      if (!ARTIFACT_ID_RE.test(rawId)) {
        sendJson(res, 400, { error: 'Invalid artifactId' });
        return true;
      }
      const bundle = resolveArtifactBundleSafe(root, rawId);
      if (!bundle || !fs.existsSync(path.join(bundle.dir, 'preview', 'index.html'))) {
        sendJson(res, 404, { error: 'Compiled preview not found for artifactId' });
        return true;
      }
      sendJson(
        res,
        200,
        { ok: true, activeArtifactId: bundle.meta.id, meta: bundle.meta },
        {
          'Set-Cookie': `${PREVIEW_COOKIE_NAME}=${encodeURIComponent(bundle.meta.id)}; Path=/; SameSite=Lax; HttpOnly`,
        }
      );
      return true;
    }

    if (method === 'POST' && pathname === '/__feedback/preview/clear') {
      sendJson(
        res,
        200,
        { ok: true, activeArtifactId: null },
        {
          'Set-Cookie': `${PREVIEW_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly`,
        }
      );
      return true;
    }

    if (method === 'GET' && pathname === '/__feedback/preview/active') {
      const activeId = extractPreviewArtifactId(req.headers.cookie);
      if (!activeId) {
        sendJson(res, 200, { activeArtifactId: null, meta: null, diff: '' });
        return true;
      }
      const bundle = resolveArtifactBundleSafe(root, activeId);
      if (!bundle || !fs.existsSync(path.join(bundle.dir, 'preview', 'index.html'))) {
        sendJson(res, 200, { activeArtifactId: null, meta: null, diff: '' });
        return true;
      }
      sendJson(res, 200, {
        activeArtifactId: bundle.meta.id,
        meta: bundle.meta,
        diff: bundle.diff,
      });
      return true;
    }

    if (method === 'GET' && (pathname === '/__feedback/review' || pathname === '/__feedback')) {
      const metas = listArtifactMetas(root);
      const selectedId = searchParams.get('id');
      sendHtml(res, 200, renderFallbackTriageHtml(metas, selectedId, root));
      return true;
    }

    if (method === 'GET' && pathname === '/__feedback/artifacts') {
      const metas = listArtifactMetas(root);
      sendJson(res, 200, { artifacts: metas });
      return true;
    }

    const previewMatch = /^\/__feedback\/artifacts\/([^/]+)\/preview\/(.+)$/.exec(pathname);
    if (method === 'GET' && previewMatch) {
      let artifactId: string;
      let relAsset: string;
      try {
        artifactId = decodeURIComponent(previewMatch[1]);
        relAsset = decodeURIComponent(previewMatch[2]);
      } catch {
        sendJson(res, 400, { error: 'Malformed artifact URI' });
        return true;
      }

      if (!ARTIFACT_ID_RE.test(artifactId)) {
        sendJson(res, 400, { error: 'Invalid artifact ID' });
        return true;
      }
      if (relAsset.includes('\0') || relAsset.split(/[\\/]/).some((s) => s === '..')) {
        sendJson(res, 403, { error: 'Forbidden' });
        return true;
      }

      const previewRoot = path.join(root, artifactId, 'preview');
      if (!fs.existsSync(previewRoot)) {
        sendJson(res, 404, { error: 'Artifact preview not found' });
        return true;
      }
      const realPreviewRoot = fs.realpathSync(previewRoot);
      const targetPath = path.resolve(realPreviewRoot, relAsset);
      if (targetPath !== realPreviewRoot && !targetPath.startsWith(realPreviewRoot + path.sep)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return true;
      }
      if (!fs.existsSync(targetPath)) {
        sendJson(res, 404, { error: 'Asset not found' });
        return true;
      }
      const realTarget = fs.realpathSync(targetPath);
      if (realTarget !== realPreviewRoot && !realTarget.startsWith(realPreviewRoot + path.sep)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return true;
      }

      const body = fs.readFileSync(realTarget);
      const ext = path.extname(realTarget).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Content-Length': String(body.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(body);
      return true;
    }

    const actionMatch = /^\/__feedback\/artifacts\/([^/]+)\/(accept|reject)$/.exec(pathname);
    if (method === 'POST' && actionMatch) {
      let artifactId: string;
      try {
        artifactId = decodeURIComponent(actionMatch[1]);
      } catch {
        sendJson(res, 400, { error: 'Malformed artifact ID' });
        return true;
      }
      if (!ARTIFACT_ID_RE.test(artifactId)) {
        sendJson(res, 400, { error: 'Invalid artifact ID' });
        return true;
      }
      const action = actionMatch[2];
      const bundle = resolveArtifactBundleSafe(root, artifactId);
      if (!bundle) {
        sendJson(res, 404, { error: 'Artifact not found' });
        return true;
      }
      const { meta, diff, dir } = bundle;
      const metaPath = path.join(dir, 'meta.json');

      if (action === 'accept' && meta.status === 'rejected') {
        sendJson(res, 409, { error: 'Cannot accept an already rejected artifact' });
        return true;
      }
      if (action === 'reject' && meta.status === 'accepted') {
        sendJson(res, 409, { error: 'Cannot reject an already accepted artifact' });
        return true;
      }
      if (action === 'accept' && meta.status === 'accepted') {
        sendJson(res, 409, { error: 'Artifact has already been accepted' });
        return true;
      }

      if (action === 'accept') {
        const manifest = FEATURE_MANIFESTS[meta.featureId];
        if (!manifest) {
          sendJson(res, 422, { error: 'Unknown feature manifest for artifact' });
          return true;
        }
        const diffFiles = extractPatchedFilesFromDiff(diff);
        for (const df of diffFiles) {
          if (!isPathAllowedByManifest(df, manifest)) {
            sendJson(res, 422, { error: `Patch touches path outside feature fence: ${df}` });
            return true;
          }
        }
        const repoRoot = deps.repoRoot ?? findRepoRoot();
        const branchName = `refine/${meta.featureId}/${meta.id}`;
        const safeScope = meta.featureId.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
        const promoted = await promotePatchToBranch({
          repoRoot,
          branchName,
          patchDiff: diff,
          commitMessage: `feat(${safeScope}): apply runtime refinement ${meta.id.toLowerCase()}\n\nPrompt: ${meta.prompt.slice(0, 160)}`,
        });
        if (!promoted.ok) {
          sendJson(res, promoted.status, { error: promoted.error });
          return true;
        }
        meta.status = 'accepted';
        meta.branchName = promoted.branchName;
        meta.updatedAt = new Date().toISOString();
        fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
        sendJson(res, 200, {
          ok: true,
          id: meta.id,
          status: meta.status,
          branchName: promoted.branchName,
          commitSha: promoted.commitSha,
        });
        return true;
      }

      meta.status = 'rejected';
      meta.updatedAt = new Date().toISOString();
      fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
      sendJson(res, 200, { ok: true, id: meta.id, status: meta.status });
      return true;
    }

    const getMatch = /^\/__feedback\/artifacts\/([^/]+)$/.exec(pathname);
    if (method === 'GET' && getMatch) {
      let artifactId: string;
      try {
        artifactId = decodeURIComponent(getMatch[1]);
      } catch {
        sendJson(res, 400, { error: 'Malformed artifact ID' });
        return true;
      }
      if (!ARTIFACT_ID_RE.test(artifactId)) {
        sendJson(res, 400, { error: 'Invalid artifact ID' });
        return true;
      }
      const bundle = resolveArtifactBundleSafe(root, artifactId);
      if (!bundle) {
        sendJson(res, 404, { error: 'Artifact not found' });
        return true;
      }
      sendJson(res, 200, { meta: bundle.meta, diff: bundle.diff });
      return true;
    }

    sendJson(res, 404, { error: 'Feedback route not found' });
    return true;
  };
}

export const handleFeedbackRequest = createFeedbackRequestHandler();
