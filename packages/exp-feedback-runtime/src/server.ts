import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";

import {
  scrubSecrets,
  type FeatureManifest,
  type FeedbackChatTurn,
  type FeedbackSubmission,
  type ModelConfig,
  type RuntimeArtifact,
} from "@cmp/exp-feedback-core";
import {
  assertValidArtifactId,
  FilesystemArtifactStore,
  InvalidArtifactIdError,
  MAX_CONVERSATION_TURN_CHARS,
  MAX_CONVERSATION_TURNS,
  type ArtifactTestReport,
  type StoredRuntimeArtifact,
} from "./artifact-store.js";
import {
  generatePatchPlan,
  generateRepairPatchPlan,
  ModelRouterError,
  type FetchLike,
  type ModelRouterOptions,
} from "./model-router.js";
import { renderTriageHtml } from "./triage-ui.js";
import {
  assertSafeRefineBranchName,
  buildArtifactBranchName,
  buildGhPrCommand,
  buildGitPushCommand,
  buildPrPayload,
  checkArtifactMergeability,
  executeRefinementInDetachedWorktree,
  FenceViolationError,
  GithubPrError,
  materializeBasePatchWorktree,
  promoteArtifactToLocalBranch,
  PromoteConflictError,
  pushArtifactBranchToRemote,
  remoteBranchExists,
  removeWorktreeQuietly,
  resolveGithubRepoFromRemote,
  sanitizeGitRemoteName,
  scrubTokenAndSecrets,
  VerificationFailedError,
  type PreviewBuilder,
  type PushBranchFn,
  type WorktreeVerifier,
} from "./worktree-engine.js";

export interface BackgroundTestRunnerContext {
  readonly repoRoot: string;
  readonly artifactId: string;
  readonly manifest: FeatureManifest;
  readonly store: FilesystemArtifactStore;
}

export interface BackgroundTestRunnerResult {
  readonly ok: boolean;
  readonly summary: string;
}

export type BackgroundTestRunner = (
  ctx: BackgroundTestRunnerContext,
) => Promise<BackgroundTestRunnerResult>;

export type RefinementJobStatus = "running" | "completed" | "failed";
export type RefinementJobStepStatus = "pending" | "running" | "done" | "failed";

export interface RefinementJobStep {
  readonly label: string;
  status: RefinementJobStepStatus;
  durationMs?: number;
}

export interface RefinementJobResultPayload {
  readonly id: string;
  readonly reviewUrl: string;
  readonly healed: boolean;
  readonly reply?: string;
  readonly changedFiles: readonly string[];
  readonly diff?: string;
  readonly testReport?: ArtifactTestReport;
}

export interface RefinementJobState {
  readonly jobId: string;
  status: RefinementJobStatus;
  currentStep: string;
  phase: string;
  steps: RefinementJobStep[];
  id?: string;
  reviewUrl?: string;
  healed?: boolean;
  error?: string;
  errorCode?: string;
  testReport?: ArtifactTestReport;
  result?: RefinementJobResultPayload;
}

const STEP_SELECT_FILES = "Selecting fenced files";
const STEP_SYNTHESIZE = "Synthesizing patch";
const STEP_VERIFY = "Compiling & verifying in isolated git worktree";
const STEP_SELF_HEAL = "Self-healing verification failure";
const STEP_PREVIEWS = "Building Before/After previews & queuing background regression tests";
const MAX_STORED_JOBS = 100;

function classifyJobErrorCode(err: unknown): string {
  if (err instanceof ModelRouterError) {
    if (err.statusCode === 401 || err.statusCode === 403) {
      return "missing_credentials";
    }
    if (err.statusCode === 504) {
      return "model_timeout";
    }
    return "model_error";
  }
  if (err instanceof FenceViolationError) {
    return "fence_violation";
  }
  if (err instanceof VerificationFailedError) {
    return "verification_failed";
  }
  return "internal_error";
}

function createInitialJobSteps(): RefinementJobStep[] {
  return [
    { label: STEP_SELECT_FILES, status: "running" },
    { label: STEP_SYNTHESIZE, status: "pending" },
    { label: STEP_VERIFY, status: "pending" },
    { label: STEP_PREVIEWS, status: "pending" },
  ];
}

interface RefinementPipelineResult {
  readonly artifact: RuntimeArtifact;
  readonly healed: boolean;
  readonly testReport: ArtifactTestReport | null;
  readonly reviewUrl: string;
  readonly summary?: string;
}

export interface FeedbackGithubOptions {
  readonly token?: string;
  readonly repo?: string;
  readonly baseBranch?: string;
  readonly fetchImpl?: FetchLike;
  readonly pushBranch?: PushBranchFn;
}

export interface FeedbackRuntimeServerOptions {
  readonly repoRoot: string;
  readonly artifactsDir?: string;
  readonly manifests: readonly FeatureManifest[];
  readonly defaultModelConfig?: ModelConfig;
  readonly modelRouterOptions?: ModelRouterOptions;
  readonly previewBuilder?: PreviewBuilder;
  readonly verifyWorktree?: WorktreeVerifier;
  readonly backgroundTestRunner?: BackgroundTestRunner;
  readonly publicBaseUrl?: string;
  readonly baseRef?: string;
  readonly targetRef?: string;
  readonly github?: FeedbackGithubOptions;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
};

function safeDecodeUri(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new InvalidArtifactIdError(raw);
  }
}

function resolvePublicOrigin(req: IncomingMessage, publicBaseUrl?: string): string {
  if (publicBaseUrl && publicBaseUrl.trim().length > 0) {
    return publicBaseUrl.trim().replace(/\/+$/, "");
  }
  const envOrigin = process.env.FEEDBACK_PUBLIC_ORIGIN?.trim();
  if (envOrigin && envOrigin.length > 0) {
    return envOrigin.replace(/\/+$/, "");
  }
  const host = req.headers.host?.trim();
  if (host) {
    return `http://${host}`;
  }
  return "";
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

function sendHtml(res: ServerResponse, statusCode: number, html: string): void {
  res.writeHead(statusCode, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(html);
}

async function readJsonBody(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("Request body exceeds 1 MB limit.");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    return {};
  }
  return JSON.parse(raw);
}

function serveSandboxedPreviewAsset(
  res: ServerResponse,
  previewRoot: string,
  rawRel: string,
): void {
  const relFile = safeDecodeUri(rawRel);
  if (!fs.existsSync(previewRoot)) {
    sendJson(res, 404, { error: "Preview asset not found." });
    return;
  }
  const realPreviewRoot = fs.realpathSync(previewRoot);
  const resolved = path.resolve(realPreviewRoot, relFile);
  if (
    resolved !== realPreviewRoot &&
    !resolved.startsWith(`${realPreviewRoot}${path.sep}`)
  ) {
    sendJson(res, 403, { error: "Preview path traversal blocked." });
    return;
  }
  if (!fs.existsSync(resolved)) {
    sendJson(res, 404, { error: "Preview asset not found." });
    return;
  }
  const realResolved = fs.realpathSync(resolved);
  if (
    realResolved !== realPreviewRoot &&
    !realResolved.startsWith(`${realPreviewRoot}${path.sep}`)
  ) {
    sendJson(res, 403, { error: "Preview symlink escape blocked." });
    return;
  }
  if (!fs.statSync(realResolved).isFile()) {
    sendJson(res, 404, { error: "Preview asset not found." });
    return;
  }
  const ext = path.extname(realResolved).toLowerCase();
  res.writeHead(200, {
    "content-type": MIME_TYPES[ext] ?? "application/octet-stream",
    "content-security-policy": "sandbox allow-scripts",
    "cache-control": "no-store",
  });
  res.end(fs.readFileSync(realResolved));
}

export function createFeedbackRuntimeHandler(options: FeedbackRuntimeServerOptions) {
  const artifactsDir =
    options.artifactsDir ?? path.join(options.repoRoot, ".feedback-artifacts");
  const store = new FilesystemArtifactStore(artifactsDir);
  const manifestMap = new Map<string, FeatureManifest>(
    options.manifests.map((m) => [m.featureId, m]),
  );

  const defaultModelConfig: ModelConfig = options.defaultModelConfig ?? {
    provider: "ollama",
    model: "qwen2.5-coder:7b",
    mode: "pool",
  };
  const jobs = new Map<string, RefinementJobState>();

  function setStepStatus(
    job: RefinementJobState | undefined,
    label: string,
    status: RefinementJobStepStatus,
    startedAt?: number,
    insertAfterLabel?: string,
  ): void {
    if (!job) {
      return;
    }
    let step = job.steps.find((s) => s.label === label);
    if (!step) {
      step = { label, status };
      if (insertAfterLabel) {
        const idx = job.steps.findIndex((s) => s.label === insertAfterLabel);
        if (idx >= 0) {
          job.steps.splice(idx + 1, 0, step);
        } else {
          job.steps.push(step);
        }
      } else {
        job.steps.push(step);
      }
    } else {
      step.status = status;
    }
    if ((status === "done" || status === "failed") && startedAt !== undefined) {
      step.durationMs = Math.max(0, Date.now() - startedAt);
    }
    if (status === "running") {
      job.currentStep = label;
      job.phase = label;
    }
  }

  async function runRefinementPipeline(
    submission: FeedbackSubmission,
    manifest: FeatureManifest,
    modelConfig: ModelConfig,
    job?: RefinementJobState,
  ): Promise<RefinementPipelineResult> {
    const rawBasePatchDiff = submission.baseArtifactId
      ? store.readPatchDiff(submission.baseArtifactId, Number.MAX_SAFE_INTEGER).diff
      : "";
    const hasBasePatch = rawBasePatchDiff.trim().length > 0;
    const priorConversationTurns: readonly FeedbackChatTurn[] =
      submission.history !== undefined
        ? submission.history
        : submission.baseArtifactId
          ? (store.readConversation(submission.baseArtifactId)?.turns ?? [])
          : [];
    const effectiveSubmission: FeedbackSubmission =
      submission.history === undefined && priorConversationTurns.length > 0
        ? { ...submission, history: priorConversationTurns }
        : submission;

    const selectStarted = Date.now();
    setStepStatus(job, STEP_SELECT_FILES, "running");
    setStepStatus(job, STEP_SELECT_FILES, "done", selectStarted);

    let baseWorktreeDir: string | undefined;
    let artifact: RuntimeArtifact;
    let healed = false;
    let summary: string | undefined;

    try {
      if (hasBasePatch) {
        const materialized = materializeBasePatchWorktree({
          repoRoot: options.repoRoot,
          baseRef: options.baseRef ?? "HEAD",
          basePatchDiff: rawBasePatchDiff,
          manifest,
        });
        baseWorktreeDir = materialized.worktreeDir;
      }

      const routerOpts: ModelRouterOptions = {
        ...options.modelRouterOptions,
        repoRoot: baseWorktreeDir ?? options.modelRouterOptions?.repoRoot ?? options.repoRoot,
      };
      const basePatchDiff = hasBasePatch ? rawBasePatchDiff : undefined;

      const synthStarted = Date.now();
      setStepStatus(job, STEP_SYNTHESIZE, "running");
      let plan;
      try {
        plan = await generatePatchPlan(effectiveSubmission, manifest, modelConfig, routerOpts);
        setStepStatus(job, STEP_SYNTHESIZE, "done", synthStarted);
      } catch (err) {
        setStepStatus(job, STEP_SYNTHESIZE, "failed", synthStarted);
        throw err;
      }

      const verifyStarted = Date.now();
      setStepStatus(job, STEP_VERIFY, "running");
      summary = plan.summary;

      try {
        artifact = await executeRefinementInDetachedWorktree({
          repoRoot: options.repoRoot,
          store,
          manifest,
          submission: effectiveSubmission,
          modelConfig,
          changes: plan.changes,
          summary: plan.summary,
          generatedTests: plan.tests,
          hasBackgroundTestRunner: Boolean(options.backgroundTestRunner),
          baseRef: options.baseRef,
          basePatchDiff,
          previewBuilder: options.previewBuilder,
          verifyWorktree: options.verifyWorktree,
        });
        setStepStatus(job, STEP_VERIFY, "done", verifyStarted);
      } catch (err) {
        if (!(err instanceof VerificationFailedError)) {
          setStepStatus(job, STEP_VERIFY, "failed", verifyStarted);
          throw err;
        }

        // 1 bounded self-heal repair turn on VerificationFailedError
        setStepStatus(job, STEP_VERIFY, "failed", verifyStarted);
        const healStarted = Date.now();
        setStepStatus(job, STEP_SELF_HEAL, "running", undefined, STEP_VERIFY);
        try {
          const repairPlan = await generateRepairPatchPlan(
            effectiveSubmission,
            manifest,
            modelConfig,
            plan.changes,
            err.message,
            routerOpts,
          );
          artifact = await executeRefinementInDetachedWorktree({
            repoRoot: options.repoRoot,
            store,
            manifest,
            submission: effectiveSubmission,
            modelConfig,
            changes: repairPlan.changes,
            summary: repairPlan.summary ?? plan.summary,
            generatedTests: repairPlan.tests ?? plan.tests,
            hasBackgroundTestRunner: Boolean(options.backgroundTestRunner),
            baseRef: options.baseRef,
            basePatchDiff,
            previewBuilder: options.previewBuilder,
            verifyWorktree: options.verifyWorktree,
          });
          healed = true;
          summary = repairPlan.summary ?? plan.summary;
          setStepStatus(job, STEP_SELF_HEAL, "done", healStarted);
        } catch (repairErr) {
          setStepStatus(job, STEP_SELF_HEAL, "failed", healStarted);
          throw repairErr;
        }
      }
    } finally {
      if (baseWorktreeDir) {
        removeWorktreeQuietly(options.repoRoot, baseWorktreeDir);
      }
    }

    const assistantSummary =
      summary?.trim() ||
      `Updated ${artifact.touchedFiles.length > 0 ? artifact.touchedFiles.join(", ") : "prototype"}.`;
    const lastPriorTurn = priorConversationTurns[priorConversationTurns.length - 1];
    const hasTrailingSameUserTurn =
      lastPriorTurn?.role === "user" &&
      scrubSecrets(lastPriorTurn.text).trim() === scrubSecrets(submission.prompt).trim();
    const turns: FeedbackChatTurn[] = hasTrailingSameUserTurn
      ? [
          ...priorConversationTurns,
          { role: "assistant", text: assistantSummary },
        ]
      : [
          ...priorConversationTurns,
          { role: "user", text: submission.prompt },
          { role: "assistant", text: assistantSummary },
        ];
    store.saveConversation(artifact.id, {
      artifactId: artifact.id,
      ...(submission.baseArtifactId ? { baseArtifactId: submission.baseArtifactId } : {}),
      turns,
      updatedAt: artifact.updatedAt,
    });

    const previewStarted = Date.now();
    setStepStatus(job, STEP_PREVIEWS, "running");
    const testReport = store.readTestReport(artifact.id);
    const backgroundRunner = options.backgroundTestRunner;
    if (backgroundRunner) {
      void (async () => {
        try {
          store.updateTestReportBackground(
            artifact.id,
            "running",
            "Running background tests...",
          );
          const result = await backgroundRunner({
            repoRoot: options.repoRoot,
            artifactId: artifact.id,
            manifest,
            store,
          });
          store.updateTestReportBackground(
            artifact.id,
            result.ok ? "passed" : "failed",
            result.summary,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          store.updateTestReportBackground(artifact.id, "failed", scrubSecrets(msg));
        }
      })();
    }
    setStepStatus(job, STEP_PREVIEWS, "done", previewStarted);

    return {
      artifact,
      healed,
      testReport,
      reviewUrl: `/__feedback/review?id=${encodeURIComponent(artifact.id)}`,
      ...(summary ? { summary } : {}),
    };
  }

  function sanitizeSubmissionHistory(
    rawHistory: unknown,
  ): { ok: true; history: FeedbackChatTurn[] } | { ok: false; error: string } {
    if (!Array.isArray(rawHistory)) {
      return {
        ok: false,
        error: "Field history must be an array of { role, text } turns.",
      };
    }
    const cleaned: FeedbackChatTurn[] = [];
    for (const item of rawHistory) {
      if (!item || typeof item !== "object") {
        continue;
      }
      const rec = item as Record<string, unknown>;
      if (rec.role !== "user" && rec.role !== "assistant") {
        continue;
      }
      if (typeof rec.text !== "string") {
        continue;
      }
      const scrubbed = scrubSecrets(rec.text).trim();
      if (scrubbed.length === 0) {
        continue;
      }
      cleaned.push({
        role: rec.role,
        text:
          scrubbed.length > MAX_CONVERSATION_TURN_CHARS
            ? scrubbed.slice(0, MAX_CONVERSATION_TURN_CHARS)
            : scrubbed,
      });
    }
    return {
      ok: true,
      history: cleaned.slice(-MAX_CONVERSATION_TURNS),
    };
  }

  function parseSubmissionRequest(body: unknown):
    | { ok: true; submission: FeedbackSubmission; manifest: FeatureManifest; modelConfig: ModelConfig }
    | { ok: false; statusCode: number; error: string } {
    const raw = body as Partial<FeedbackSubmission> & {
      baseArtifactId?: unknown;
      history?: unknown;
    };
    if (
      !raw ||
      typeof raw.prompt !== "string" ||
      raw.prompt.trim().length === 0 ||
      !raw.context ||
      typeof raw.context.featureId !== "string"
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: "Missing required prompt or context.featureId.",
      };
    }

    const manifest = manifestMap.get(raw.context.featureId);
    if (!manifest) {
      return {
        ok: false,
        statusCode: 404,
        error: `Unknown featureId "${raw.context.featureId}".`,
      };
    }

    let baseArtifactId: string | undefined;
    if (raw.baseArtifactId !== undefined && raw.baseArtifactId !== null && raw.baseArtifactId !== "") {
      if (typeof raw.baseArtifactId !== "string") {
        return {
          ok: false,
          statusCode: 400,
          error: "Field baseArtifactId must be a valid artifact ID string.",
        };
      }
      try {
        assertValidArtifactId(raw.baseArtifactId);
      } catch {
        return {
          ok: false,
          statusCode: 400,
          error: `Invalid baseArtifactId "${scrubSecrets(raw.baseArtifactId)}".`,
        };
      }
      if (!store.getArtifact(raw.baseArtifactId)) {
        return {
          ok: false,
          statusCode: 404,
          error: `Base artifact "${raw.baseArtifactId}" not found.`,
        };
      }
      baseArtifactId = raw.baseArtifactId;
    }

    let history: FeedbackChatTurn[] | undefined;
    if (raw.history !== undefined) {
      const parsedHistory = sanitizeSubmissionHistory(raw.history);
      if (!parsedHistory.ok) {
        return {
          ok: false,
          statusCode: 400,
          error: parsedHistory.error,
        };
      }
      history = parsedHistory.history;
    }

    const modelConfig: ModelConfig = raw.modelConfig
      ? { ...defaultModelConfig, ...raw.modelConfig }
      : defaultModelConfig;

    const submission: FeedbackSubmission = {
      prompt: raw.prompt,
      context: raw.context,
      ...(raw.modelConfig ? { modelConfig: raw.modelConfig } : {}),
      ...(baseArtifactId ? { baseArtifactId } : {}),
      ...(history !== undefined ? { history } : {}),
    };

    return {
      ok: true,
      submission,
      manifest,
      modelConfig,
    };
  }

  return async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    try {
      // 1. Triage UI
      if (method === "GET" && pathname === "/__feedback/review") {
        const selectedId = url.searchParams.get("id");
        const artifacts = store.listArtifacts();
        const active =
          (selectedId ? artifacts.find((a) => a.id === selectedId) : null) ?? artifacts[0] ?? null;
        if (active) {
          const mergeability = checkArtifactMergeability({
            repoRoot: options.repoRoot,
            store,
            artifactId: active.id,
            targetRef: options.targetRef,
          });
          const patch = store.readPatchDiff(active.id);
          const testReport = store.readTestReport(active.id);
          const prPayload = buildPrPayload(
            active,
            mergeability,
            patch.diff,
            manifestMap.get(active.featureId),
            {
              publicOrigin: resolvePublicOrigin(req, options.publicBaseUrl),
              testReport,
            },
          );
          sendHtml(
            res,
            200,
            renderTriageHtml(store, selectedId, { mergeability, prPayload, testReport }),
          );
          return;
        }
        sendHtml(res, 200, renderTriageHtml(store, selectedId));
        return;
      }

      // 2. Submit feedback (synchronous) -> LLM router -> detached worktree (+ 1-turn self-heal) -> artifact
      if (method === "POST" && pathname === "/__feedback/submit") {
        let body: unknown;
        try {
          body = await readJsonBody(req);
        } catch {
          sendJson(res, 400, { error: "Invalid JSON request body." });
          return;
        }
        const parsed = parseSubmissionRequest(body);
        if (!parsed.ok) {
          sendJson(res, parsed.statusCode, { error: parsed.error });
          return;
        }

        const result = await runRefinementPipeline(
          parsed.submission,
          parsed.manifest,
          parsed.modelConfig,
        );

        sendJson(res, 201, {
          ...result.artifact,
          healed: result.healed,
          reviewUrl: result.reviewUrl,
          ...(result.testReport ? { testReport: result.testReport } : {}),
        });
        return;
      }

      // 2b. Submit feedback asynchronously with live progress steps
      if (method === "POST" && pathname === "/__feedback/jobs") {
        let body: unknown;
        try {
          body = await readJsonBody(req);
        } catch {
          sendJson(res, 400, { error: "Invalid JSON request body." });
          return;
        }
        const parsed = parseSubmissionRequest(body);
        if (!parsed.ok) {
          sendJson(res, parsed.statusCode, { error: parsed.error });
          return;
        }

        const jobId = `job-${crypto.randomBytes(6).toString("hex")}`;
        const job: RefinementJobState = {
          jobId,
          status: "running",
          currentStep: STEP_SELECT_FILES,
          phase: STEP_SELECT_FILES,
          steps: createInitialJobSteps(),
        };
        jobs.set(jobId, job);
        if (jobs.size > MAX_STORED_JOBS) {
          const oldestKey = jobs.keys().next().value;
          if (oldestKey) {
            jobs.delete(oldestKey);
          }
        }

        void (async () => {
          try {
            const result = await runRefinementPipeline(
              parsed.submission,
              parsed.manifest,
              parsed.modelConfig,
              job,
            );
            const patch = store.readPatchDiff(result.artifact.id);
            job.status = "completed";
            job.currentStep = "Completed";
            job.phase = "Completed";
            job.id = result.artifact.id;
            job.reviewUrl = result.reviewUrl;
            job.healed = result.healed;
            if (result.testReport) {
              job.testReport = result.testReport;
            }
            job.result = {
              id: result.artifact.id,
              reviewUrl: result.reviewUrl,
              healed: result.healed,
              changedFiles: result.artifact.touchedFiles,
              diff: patch.diff,
              ...(result.summary ? { reply: result.summary } : {}),
              ...(result.testReport ? { testReport: result.testReport } : {}),
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            job.status = "failed";
            job.currentStep = "Failed";
            job.phase = "Failed";
            job.error = scrubSecrets(msg);
            job.errorCode = classifyJobErrorCode(err);
          }
        })();

        sendJson(res, 202, {
          jobId: job.jobId,
          status: job.status,
          currentStep: job.currentStep,
          phase: job.phase,
          steps: job.steps,
        });
        return;
      }

      // 2c. Poll async job status & progress steps
      const jobMatch = pathname.match(/^\/__feedback\/jobs\/([^/]+)$/);
      if (method === "GET" && jobMatch) {
        const jobId = safeDecodeUri(jobMatch[1]);
        const job = jobs.get(jobId);
        if (!job) {
          sendJson(res, 404, { error: `Job "${jobId}" not found.` });
          return;
        }
        if (job.status === "completed" && job.id) {
          const latestReport = store.readTestReport(job.id);
          if (latestReport) {
            job.testReport = latestReport;
            if (job.result) {
              job.result = { ...job.result, testReport: latestReport };
            }
          }
        }
        sendJson(res, 200, job);
        return;
      }

      // 3. List artifacts
      if (method === "GET" && pathname === "/__feedback/artifacts") {
        sendJson(res, 200, { artifacts: store.listArtifacts() });
        return;
      }

      // 4. Artifact-specific routes
      const rejectMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)\/reject$/);
      if (method === "POST" && rejectMatch) {
        const id = safeDecodeUri(rejectMatch[1]);
        assertValidArtifactId(id);
        const body = (await readJsonBody(req).catch(() => ({}))) as { reason?: string };
        const existing = store.getArtifact(id);
        if (!existing) {
          sendJson(res, 404, { error: `Artifact "${id}" not found.` });
          return;
        }
        if (existing.status === "promoted") {
          sendJson(res, 409, {
            error: `Artifact "${id}" is already promoted to "${existing.promotedBranch ?? ""}" and cannot be rejected.`,
          });
          return;
        }
        // Zero git operations on reject!
        const updated = store.updateStatus(id, "rejected", {
          rejectionReason: typeof body.reason === "string" ? body.reason : "Rejected during triage",
        });
        sendJson(res, 200, updated);
        return;
      }

      const acceptMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)\/accept$/);
      if (method === "POST" && acceptMatch) {
        const id = safeDecodeUri(acceptMatch[1]);
        assertValidArtifactId(id);
        const existing = store.getArtifact(id);
        if (!existing) {
          sendJson(res, 404, { error: `Artifact "${id}" not found.` });
          return;
        }
        const manifest = manifestMap.get(existing.featureId);
        if (!manifest) {
          sendJson(res, 404, { error: `Unknown featureId "${existing.featureId}".` });
          return;
        }
        const promoted = promoteArtifactToLocalBranch({
          repoRoot: options.repoRoot,
          store,
          artifactId: id,
          manifest,
          targetRef: options.targetRef,
        });
        sendJson(res, 200, promoted);
        return;
      }

      const baselinePreviewMatch = pathname.match(
        /^\/__feedback\/artifacts\/([^/]+)\/baseline-preview(?:\/(.*))?$/,
      );
      if (method === "GET" && baselinePreviewMatch) {
        const id = safeDecodeUri(baselinePreviewMatch[1]);
        assertValidArtifactId(id);
        const rawRel =
          baselinePreviewMatch[2] && baselinePreviewMatch[2].length > 0
            ? baselinePreviewMatch[2]
            : "index.html";
        serveSandboxedPreviewAsset(res, store.baselinePreviewDir(id), rawRel);
        return;
      }

      const previewMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)\/preview(?:\/(.*))?$/);
      if (method === "GET" && previewMatch) {
        const id = safeDecodeUri(previewMatch[1]);
        assertValidArtifactId(id);
        const rawRel = previewMatch[2] && previewMatch[2].length > 0 ? previewMatch[2] : "index.html";
        serveSandboxedPreviewAsset(res, store.previewDir(id), rawRel);
        return;
      }

      const openPrMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)\/open-pr$/);
      if (method === "POST" && openPrMatch) {
        const id = safeDecodeUri(openPrMatch[1]);
        assertValidArtifactId(id);

        let rawBody: unknown;
        try {
          rawBody = await readJsonBody(req);
        } catch {
          sendJson(res, 400, { error: "Invalid JSON request body." });
          return;
        }
        const body = (rawBody ?? {}) as {
          confirmPush?: unknown;
          dryRun?: unknown;
          remote?: unknown;
        };
        const confirmPush = body.confirmPush === true;
        const dryRun = body.dryRun === true;
        const remote =
          typeof body.remote === "string" ? sanitizeGitRemoteName(body.remote) : "origin";

        const existing = store.getArtifact(id);
        if (!existing) {
          sendJson(res, 404, { error: `Artifact "${id}" not found.` });
          return;
        }
        if (existing.status === "rejected") {
          sendJson(res, 409, {
            error: `Artifact "${id}" was rejected and cannot be sent to a GitHub PR.`,
          });
          return;
        }

        const manifest = manifestMap.get(existing.featureId);
        let activeArtifact: StoredRuntimeArtifact = existing;
        if (activeArtifact.status === "pending_review") {
          if (!manifest) {
            sendJson(res, 404, { error: `Unknown featureId "${existing.featureId}".` });
            return;
          }
          activeArtifact = promoteArtifactToLocalBranch({
            repoRoot: options.repoRoot,
            store,
            artifactId: id,
            manifest,
            targetRef: options.targetRef,
          });
        }

        const branchName =
          activeArtifact.promotedBranch ??
          buildArtifactBranchName(activeArtifact.featureId, activeArtifact.id);
        assertSafeRefineBranchName(branchName);

        const patch = store.readPatchDiff(id);
        const testReport = store.readTestReport(id);
        const token = (options.github?.token ?? process.env.GITHUB_TOKEN ?? "").trim();
        const repo = (
          options.github?.repo !== undefined
            ? options.github.repo
            : (process.env.FEEDBACK_GITHUB_REPO?.trim() ||
              resolveGithubRepoFromRemote(options.repoRoot, remote) ||
              "")
        ).trim();
        const explicitBaseBranch = (
          options.github?.baseBranch !== undefined
            ? options.github.baseBranch
            : (process.env.FEEDBACK_GITHUB_BASE_BRANCH ?? "")
        ).trim();
        const mergeability = checkArtifactMergeability({
          repoRoot: options.repoRoot,
          store,
          artifactId: id,
          targetRef: options.targetRef,
        });
        const initialBaseRef =
          activeArtifact.baseRef === "HEAD" ? mergeability.targetRef : activeArtifact.baseRef;
        const resolvedBaseBranch =
          explicitBaseBranch.length > 0
            ? explicitBaseBranch
            : initialBaseRef === "main" || initialBaseRef === "master"
              ? initialBaseRef
              : remoteBranchExists(options.repoRoot, remote, initialBaseRef)
                ? initialBaseRef
                : "main";
        const effectivePrPayload = buildPrPayload(
          activeArtifact,
          { ...mergeability, branchName },
          patch.diff,
          manifest,
          {
            publicOrigin: resolvePublicOrigin(req, options.publicBaseUrl),
            testReport,
            baseRefOverride: resolvedBaseBranch,
          },
        );
        const gitPushCommand = buildGitPushCommand(branchName, remote);
        const ghPrCommand = buildGhPrCommand(effectivePrPayload, repo || undefined);

        const shouldExecuteLive = confirmPush && !dryRun && token.length > 0 && repo.length > 0;
        if (!shouldExecuteLive) {
          let reason: string;
          if (dryRun) {
            reason = "Dry-run requested; skipped git push and GitHub PR creation.";
          } else if (!confirmPush) {
            reason =
              "Push confirmation required (pass confirmPush: true to push branch and open a GitHub PR).";
          } else if (!token && !repo) {
            reason = "Missing GITHUB_TOKEN and FEEDBACK_GITHUB_REPO; returning copyable CLI commands.";
          } else if (!token) {
            reason = "Missing GITHUB_TOKEN; returning copyable CLI commands.";
          } else {
            reason = "Missing FEEDBACK_GITHUB_REPO (owner/repo); returning copyable CLI commands.";
          }

          sendJson(res, 200, {
            ok: true,
            mode: "dry_run",
            branchName,
            prPayload: effectivePrPayload,
            gitPushCommand,
            ghPrCommand,
            githubConfigured: Boolean(token && repo),
            githubRepo: repo || null,
            reason,
          });
          return;
        }

        if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repo)) {
          sendJson(res, 400, {
            error: 'Invalid GitHub repo format; expected "owner/repo".',
          });
          return;
        }

        const pushBranch = options.github?.pushBranch ?? pushArtifactBranchToRemote;
        try {
          await pushBranch({
            repoRoot: options.repoRoot,
            branchName,
            remote,
          });
        } catch (pushErr) {
          const rawMsg = pushErr instanceof Error ? pushErr.message : String(pushErr);
          throw new GithubPrError(
            `Failed to push branch "${branchName}": ${scrubTokenAndSecrets(rawMsg, token)}`,
            502,
          );
        }

        const fetchImpl: FetchLike = options.github?.fetchImpl ?? globalThis.fetch;
        let ghResponse: Response;
        try {
          ghResponse = await fetchImpl(`https://api.github.com/repos/${repo}/pulls`, {
            method: "POST",
            headers: {
              accept: "application/vnd.github+json",
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
              "x-github-api-version": "2022-11-28",
              "user-agent": "exp-feedback-runtime",
            },
            body: JSON.stringify({
              title: effectivePrPayload.title,
              head: branchName,
              base: resolvedBaseBranch,
              body: effectivePrPayload.body,
            }),
          });
        } catch (fetchErr) {
          const rawMsg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
          throw new GithubPrError(
            `GitHub PR API request failed: ${scrubTokenAndSecrets(rawMsg, token)}`,
            502,
          );
        }

        const rawResponseText = await ghResponse.text();
        if (!ghResponse.ok) {
          const safeDetail = scrubTokenAndSecrets(rawResponseText, token).slice(0, 512);
          const status =
            ghResponse.status >= 400 && ghResponse.status < 600 ? ghResponse.status : 502;
          throw new GithubPrError(
            `GitHub PR API returned HTTP ${ghResponse.status}: ${safeDetail || "Request failed"}`,
            status,
          );
        }

        let parsedGh: { html_url?: unknown; number?: unknown };
        try {
          parsedGh = JSON.parse(rawResponseText) as { html_url?: unknown; number?: unknown };
        } catch {
          throw new GithubPrError("GitHub PR API returned invalid JSON.", 502);
        }

        if (typeof parsedGh.html_url !== "string" || typeof parsedGh.number !== "number") {
          throw new GithubPrError(
            "GitHub PR API response missing html_url or number.",
            502,
          );
        }

        const prUrl = scrubTokenAndSecrets(parsedGh.html_url, token);
        const prNumber = parsedGh.number;
        store.recordPullRequest(id, { prUrl, prNumber });

        sendJson(res, 201, {
          ok: true,
          mode: "github_pr",
          prUrl,
          prNumber,
          branchName,
          prPayload: effectivePrPayload,
        });
        return;
      }

      const conversationMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)\/conversation$/);
      if (method === "GET" && conversationMatch) {
        const id = safeDecodeUri(conversationMatch[1]);
        assertValidArtifactId(id);
        const conversation = store.readConversation(id);
        if (!conversation) {
          sendJson(res, 404, { error: `Conversation for artifact "${id}" not found.` });
          return;
        }
        sendJson(res, 200, conversation);
        return;
      }

      const prMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)\/pr$/);
      if (method === "GET" && prMatch) {
        const id = safeDecodeUri(prMatch[1]);
        assertValidArtifactId(id);
        const artifact = store.getArtifact(id);
        if (!artifact) {
          sendJson(res, 404, { error: `Artifact "${id}" not found.` });
          return;
        }
        const patch = store.readPatchDiff(id);
        const testReport = store.readTestReport(id);
        const mergeability = checkArtifactMergeability({
          repoRoot: options.repoRoot,
          store,
          artifactId: id,
          targetRef: options.targetRef,
        });
        const prPayload = buildPrPayload(
          artifact,
          mergeability,
          patch.diff,
          manifestMap.get(artifact.featureId),
          {
            publicOrigin: resolvePublicOrigin(req, options.publicBaseUrl),
            testReport,
          },
        );
        sendJson(res, 200, {
          id: artifact.id,
          featureId: artifact.featureId,
          status: artifact.status,
          mergeability,
          prPayload,
          testReport,
        });
        return;
      }

      const detailMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)$/);
      if (method === "GET" && detailMatch) {
        const id = safeDecodeUri(detailMatch[1]);
        assertValidArtifactId(id);
        const artifact = store.getArtifact(id);
        if (!artifact) {
          sendJson(res, 404, { error: `Artifact "${id}" not found.` });
          return;
        }
        const patch = store.readPatchDiff(id);
        const testReport = store.readTestReport(id);
        const conversation = store.readConversation(id);
        const mergeability = checkArtifactMergeability({
          repoRoot: options.repoRoot,
          store,
          artifactId: id,
          targetRef: options.targetRef,
        });
        const prPayload = buildPrPayload(
          artifact,
          mergeability,
          patch.diff,
          manifestMap.get(artifact.featureId),
          {
            publicOrigin: resolvePublicOrigin(req, options.publicBaseUrl),
            testReport,
          },
        );
        sendJson(res, 200, {
          ...artifact,
          patchDiff: patch.diff,
          patchTruncated: patch.truncated,
          hasBaselinePreview: store.hasBaselinePreview(id),
          mergeability,
          prPayload,
          testReport,
          conversation,
        });
        return;
      }

      sendJson(res, 404, { error: "Not found." });
    } catch (err) {
      if (err instanceof InvalidArtifactIdError) {
        sendJson(res, err.statusCode, { error: scrubSecrets(err.message) });
        return;
      }
      if (err instanceof FenceViolationError) {
        sendJson(res, 422, {
          error: scrubSecrets(err.message),
          violations: err.violations,
        });
        return;
      }
      if (err instanceof VerificationFailedError) {
        sendJson(res, 422, {
          error: scrubSecrets(err.message),
        });
        return;
      }
      if (err instanceof PromoteConflictError) {
        sendJson(res, 409, { error: scrubSecrets(err.message) });
        return;
      }
      if (err instanceof GithubPrError) {
        sendJson(res, err.statusCode, { error: scrubSecrets(err.message) });
        return;
      }
      if (err instanceof ModelRouterError) {
        sendJson(res, err.statusCode, { error: scrubSecrets(err.message) });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: scrubSecrets(message) });
    }
  };
}

export function createFeedbackRuntimeServer(
  options: FeedbackRuntimeServerOptions,
): http.Server {
  const handler = createFeedbackRuntimeHandler(options);
  return http.createServer((req, res) => {
    void handler(req, res);
  });
}
