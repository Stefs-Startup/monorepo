/**
 * HTTP + SSE server for `@cmp/pocket-chef-api` (`REQ-PC-10`, `REQ-PC-13`, `REQ-PC-16`).
 * Implements `/api/v1/chef/stream` (primary), `/api/v1/sessions/*`, `/api/v1/evals/*`, `/evals`, and `/health`.
 */

import { randomUUID } from "node:crypto";
import * as http from "node:http";
import { pathToFileURL } from "node:url";
import type {
  BackgroundTestRunner,
  ModelRouterOptions,
  PreviewBuilder,
  WorktreeVerifier,
} from "@cmp/exp-feedback-runtime";
import {
  createTraceContext,
  parseTraceparent,
  type TraceContext,
} from "@cmp/observability";
import {
  A2UI_VERSION,
  POCKET_CHEF_CATALOG_ID,
  normalizeClientActionEnvelope,
  type A2UiServerEnvelope,
} from "./domain/a2ui.js";
import {
  createDefaultBehaviorPolicy,
  isMemoryEmpty,
  normalizeRelationshipMemory,
  type AgentMode,
  type RelationshipMemory,
} from "./domain/models.js";
import {
  OpenEndedCoachEngine,
  createInitialEngineState,
  type ChefEngineState,
  type ChefEngineStepResult,
} from "./domain/open-ended-coach-engine.js";
import {
  EvalStore,
  EvalValidationError,
  scrubEvalText,
} from "./eval-store.js";
import {
  createPocketChefFeedbackController,
  getFeedbackCredentialsContext,
  tryServeFeedbackWidget,
} from "./feedback.js";
import {
  generateLlmTurnFrames,
  resolveActiveProvider,
  resolveLlmConfigFromEnv,
  type ConversationTurnEntry,
  type LlmRuntimeConfig,
} from "./llm-provider.js";

const MAX_BODY_BYTES = 65_536; // 64 KB
const MAX_MESSAGE_CHARS = 2_000;
const DEFAULT_MAX_CONCURRENT_STREAMS = 100;
const DEFAULT_RATE_LIMIT_PER_MIN = 30;
const DEFAULT_KEEPALIVE_MS = 15_000;

interface SessionRecord {
  sessionId: string;
  engineState: ChefEngineState;
  history: ConversationTurnEntry[];
  turnCount: number;
}

export interface PocketChefServerOptions {
  readonly port?: number;
  readonly host?: string;
  readonly dataDir?: string | null;
  readonly llmConfig?: Partial<LlmRuntimeConfig>;
  readonly maxConcurrentStreams?: number;
  readonly rateLimitPerMinute?: number;
  readonly keepaliveIntervalMs?: number;
  readonly feedbackRepoRoot?: string;
  readonly feedbackArtifactsDir?: string;
  readonly feedbackModelRouterOptions?: ModelRouterOptions;
  readonly feedbackPreviewBuilder?: PreviewBuilder;
  readonly feedbackVerifyWorktree?: WorktreeVerifier;
  readonly feedbackBackgroundTestRunner?: BackgroundTestRunner;
}

class BodyTooLargeError extends Error {
  constructor() {
    super("Request payload exceeds 64 KB limit");
    this.name = "BodyTooLargeError";
  }
}

class BadJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BadJsonError";
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      throw new BodyTooLargeError();
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new BadJsonError("Malformed JSON request body");
  }
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function resolveTrace(req: http.IncomingMessage): TraceContext {
  const rawHeader = req.headers.traceparent;
  const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  return parseTraceparent(headerVal) ?? createTraceContext();
}

function extractBubbleSummaryFromFrames(frames: readonly A2UiServerEnvelope[]): string {
  for (const frame of frames) {
    if ("createSurface" in frame) {
      const bubble = (frame.createSurface.components ?? []).find(
        (c) => c.component === "ChefBubble" && typeof c.text === "string",
      );
      if (bubble && typeof bubble.text === "string") return bubble.text;
    }
  }
  return "";
}

function mapJobErrorCodeToHttpStatus(errorCode?: string): number {
  switch (errorCode) {
    case "missing_credentials":
      return 401;
    case "model_timeout":
      return 504;
    case "fence_violation":
    case "verification_failed":
      return 422;
    case "model_error":
      return 502;
    default:
      return 500;
  }
}

export function createPocketChefApiServer(options?: PocketChefServerOptions): {
  server: http.Server;
  store: EvalStore;
  listen: (port?: number, host?: string) => Promise<{ port: number; baseUrl: string }>;
  close: () => Promise<void>;
  getActiveStreamCount: () => number;
} {
  const startTime = Date.now();
  const dataDir =
    options?.dataDir !== undefined
      ? options.dataDir
      : process.env.POCKET_CHEF_DATA_DIR ?? ".pocket-chef-data";

  const store = new EvalStore({
    dataDir,
    getFeedbackCredentialsContext: () =>
      getFeedbackCredentialsContext(options?.feedbackModelRouterOptions?.poolCredentials),
  });
  const feedbackRepoRoot =
    options?.feedbackRepoRoot ??
    (process.env.POCKET_CHEF_FEEDBACK_REPO_ROOT?.trim() || undefined);
  const feedbackArtifactsDir =
    options?.feedbackArtifactsDir ??
    (process.env.POCKET_CHEF_FEEDBACK_ARTIFACTS_DIR?.trim() || undefined);
  const feedbackController = createPocketChefFeedbackController({
    repoRoot: feedbackRepoRoot,
    artifactsDir: feedbackArtifactsDir,
    modelRouterOptions: options?.feedbackModelRouterOptions,
    previewBuilder: options?.feedbackPreviewBuilder,
    verifyWorktree: options?.feedbackVerifyWorktree,
    backgroundTestRunner: options?.feedbackBackgroundTestRunner,
    getFeedbackLoopSummary: () => store.getFeedbackLoopSummary(),
  });
  const feedbackHandler = feedbackController.handleRequest;
  const recordedTerminalFeedbackJobs = new Set<string>();
  const llmConfig = resolveLlmConfigFromEnv(options?.llmConfig);
  const maxConcurrentStreams =
    options?.maxConcurrentStreams ?? DEFAULT_MAX_CONCURRENT_STREAMS;
  const rateLimitPerMinute =
    options?.rateLimitPerMinute ?? DEFAULT_RATE_LIMIT_PER_MIN;
  const keepaliveIntervalMs =
    options?.keepaliveIntervalMs ?? DEFAULT_KEEPALIVE_MS;

  const sessions = new Map<string, SessionRecord>();
  const rateWindowMap = new Map<string, number[]>();
  let activeStreams = 0;

  function checkSessionRateLimit(sessionId: string): {
    allowed: boolean;
    retryAfterSeconds: number;
  } {
    const now = Date.now();
    const cutoff = now - 60_000;
    const recent = (rateWindowMap.get(sessionId) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= rateLimitPerMinute) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
      rateWindowMap.set(sessionId, recent);
      return { allowed: false, retryAfterSeconds };
    }
    recent.push(now);
    rateWindowMap.set(sessionId, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  function hydrateOrGetSession(
    sessionId: string,
    suppliedMemory?: unknown,
  ): { session: SessionRecord; existed: boolean } {
    const existing = sessions.get(sessionId);
    if (existing) {
      if (suppliedMemory !== undefined && suppliedMemory !== null) {
        const normalized = normalizeRelationshipMemory(suppliedMemory);
        existing.engineState = {
          ...existing.engineState,
          memory: normalized,
          nextTurnNumber: Math.max(
            existing.engineState.nextTurnNumber,
            normalized.userTurnCount + 2,
          ),
        };
      }
      return { session: existing, existed: true };
    }

    const memory =
      suppliedMemory !== undefined && suppliedMemory !== null
        ? normalizeRelationshipMemory(suppliedMemory)
        : undefined;
    const engineState = createInitialEngineState(memory);
    const created: SessionRecord = {
      sessionId,
      engineState: memory && !isMemoryEmpty(memory)
        ? {
            ...engineState,
            nextTurnNumber: Math.max(2, memory.userTurnCount + 2),
          }
        : engineState,
      history: [],
      turnCount: memory?.userTurnCount ?? 0,
    };
    sessions.set(sessionId, created);
    return { session: created, existed: false };
  }

  async function executeTurn(params: {
    session: SessionRecord;
    inputType: "start" | "message" | "action" | "forget_fact" | "reset";
    text?: string;
    actionRaw?: unknown;
    factId?: string;
    traceId: string;
  }): Promise<{
    step: ChefEngineStepResult;
    agentMode: AgentMode;
    fallbackUsed: boolean;
    turnId: string;
  }> {
    const policy = store.getActivePolicy();
    const { session, inputType } = params;

    if (inputType === "start") {
      const step = OpenEndedCoachEngine.startSession(session.engineState.memory, policy);
      session.engineState = step.nextState;
      session.turnCount = step.nextState.memory.userTurnCount;
      const turnId =
        step.nextState.createdTurnSurfaces[
          step.nextState.createdTurnSurfaces.length - 1
        ] ?? "turn_1";
      return {
        step,
        agentMode: "local-fallback",
        fallbackUsed: false,
        turnId,
      };
    }

    if (inputType === "reset") {
      const step = OpenEndedCoachEngine.resetToDayOne(session.engineState, policy);
      session.engineState = step.nextState;
      session.history = [];
      session.turnCount = 0;
      const turnId =
        step.nextState.createdTurnSurfaces[
          step.nextState.createdTurnSurfaces.length - 1
        ] ?? "turn_1";
      return {
        step,
        agentMode: "local-fallback",
        fallbackUsed: false,
        turnId,
      };
    }

    if (inputType === "forget_fact") {
      const factId = params.factId?.trim() ?? "";
      const step = OpenEndedCoachEngine.forgetFact(session.engineState, factId);
      session.engineState = step.nextState;
      return {
        step,
        agentMode: "local-fallback",
        fallbackUsed: false,
        turnId: `forget_${session.engineState.nextTurnNumber}`,
      };
    }

    if (inputType === "action") {
      const envelope = normalizeClientActionEnvelope(params.actionRaw);
      if (!envelope) {
        throw new EvalValidationError("Invalid A2UI client action envelope");
      }
      const step = OpenEndedCoachEngine.handleAction(
        session.engineState,
        envelope,
        policy,
      );
      session.engineState = step.nextState;
      session.turnCount = step.nextState.memory.userTurnCount;
      const turnId =
        step.nextState.createdTurnSurfaces[
          step.nextState.createdTurnSurfaces.length - 1
        ] ?? `action_${session.engineState.nextTurnNumber}`;
      return {
        step,
        agentMode: "local-fallback",
        fallbackUsed: false,
        turnId,
      };
    }

    // inputType === "message"
    const text = params.text ?? "";
    const configuredProvider = resolveActiveProvider(llmConfig);
    const turnId = `turn_${session.engineState.nextTurnNumber}`;

    if (configuredProvider !== "local-fallback") {
      // Absorb explicit facts locally first so memory + allergens stay 100% accurate before LLM prompt + firewall
      const preFallback = OpenEndedCoachEngine.handleUserMessage(
        session.engineState,
        text,
        policy,
      );

      const llmRes = await generateLlmTurnFrames({
        config: llmConfig,
        history: session.history,
        userPrompt: text,
        memory: preFallback.nextState.memory,
        policy,
        turnId,
      });

      if (llmRes.ok && llmRes.frames.length > 0) {
        session.engineState = preFallback.nextState;
        session.turnCount = preFallback.nextState.memory.userTurnCount;
        session.history.push(
          { role: "user", content: text },
          {
            role: "assistant",
            content: extractBubbleSummaryFromFrames(llmRes.frames) || "(A2UI turn)",
          },
        );
        if (session.history.length > 24) {
          session.history = session.history.slice(-24);
        }
        return {
          step: {
            nextState: preFallback.nextState,
            frames: llmRes.frames,
            allergenBlocks: 0,
          },
          agentMode: llmRes.provider,
          fallbackUsed: false,
          turnId,
        };
      }

      // Upstream failed, timed out, or failed AllergenFirewall -> graceful fallback <= 250ms
      if (llmRes.allergenBlocks > 0) {
        for (const allergen of llmRes.blockedAllergens) {
          store.recordAllergenBlock({
            traceId: params.traceId,
            sessionId: session.sessionId,
            provider: llmRes.provider,
            allergen,
          });
        }
      } else {
        store.log(
          "warn",
          "llm_fallback",
          `Provider ${llmRes.provider} fell back to local coach (${llmRes.failureReason ?? "unknown"})`,
          {
            traceId: params.traceId,
            userId: session.sessionId,
            attributes: {
              provider: llmRes.provider,
              reason: llmRes.failureReason ?? "unknown",
              fallbackUsed: true,
            },
          },
        );
      }

      session.engineState = preFallback.nextState;
      session.turnCount = preFallback.nextState.memory.userTurnCount;
      session.history.push(
        { role: "user", content: text },
        {
          role: "assistant",
          content: extractBubbleSummaryFromFrames(preFallback.frames) || "(A2UI turn)",
        },
      );
      if (session.history.length > 24) {
        session.history = session.history.slice(-24);
      }
      return {
        step: {
          ...preFallback,
          allergenBlocks: preFallback.allergenBlocks + llmRes.allergenBlocks,
        },
        agentMode: "local-fallback",
        fallbackUsed: true,
        turnId,
      };
    }

    const step = OpenEndedCoachEngine.handleUserMessage(
      session.engineState,
      text,
      policy,
    );
    session.engineState = step.nextState;
    session.turnCount = step.nextState.memory.userTurnCount;
    session.history.push(
      { role: "user", content: text },
      {
        role: "assistant",
        content: extractBubbleSummaryFromFrames(step.frames) || "(A2UI turn)",
      },
    );
    if (session.history.length > 24) {
      session.history = session.history.slice(-24);
    }
    return {
      step,
      agentMode: "local-fallback",
      fallbackUsed: false,
      turnId,
    };
  }

  async function handleSseTurnRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    route: string,
    trace: TraceContext,
    explicitSessionId?: string,
  ): Promise<void> {
    const reqStart = Date.now();
    const rawBody = (await readJsonBody(req)) as Record<string, unknown>;
    if (typeof rawBody !== "object" || rawBody === null || Array.isArray(rawBody)) {
      sendJson(
        res,
        400,
        { error: "Body must be a JSON object", traceId: trace.traceId },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 400,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    const sessionId =
      explicitSessionId ??
      (typeof rawBody.sessionId === "string" && rawBody.sessionId.trim()
        ? rawBody.sessionId.trim()
        : randomUUID());

    if (explicitSessionId && !sessions.has(explicitSessionId) && !rawBody.memory) {
      sendJson(
        res,
        404,
        { error: "Session not found", traceId: trace.traceId },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 404,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    const rawInputType =
      typeof rawBody.inputType === "string"
        ? rawBody.inputType
        : typeof rawBody.kind === "string"
          ? rawBody.kind
          : "";
    if (
      rawInputType !== "start" &&
      rawInputType !== "message" &&
      rawInputType !== "action" &&
      rawInputType !== "forget_fact" &&
      rawInputType !== "reset"
    ) {
      sendJson(
        res,
        400,
        {
          error: "inputType/kind must be one of start|message|action|forget_fact|reset",
          traceId: trace.traceId,
        },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 400,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    let text: string | undefined;
    if (rawInputType === "message") {
      text = typeof rawBody.text === "string" ? rawBody.text : "";
      if (text.trim().length === 0 || text.length > MAX_MESSAGE_CHARS) {
        sendJson(
          res,
          400,
          {
            error: `message text must be between 1 and ${MAX_MESSAGE_CHARS} characters`,
            traceId: trace.traceId,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route,
          method: "POST",
          statusCode: 400,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }
    }

    if (rawInputType === "action" && !normalizeClientActionEnvelope(rawBody.action)) {
      sendJson(
        res,
        400,
        { error: "action envelope requires non-empty action.name", traceId: trace.traceId },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 400,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    if (activeStreams >= maxConcurrentStreams) {
      sendJson(
        res,
        503,
        { error: "Server SSE stream capacity saturated", traceId: trace.traceId },
        { "Retry-After": "5", traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 503,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    const rate = checkSessionRateLimit(sessionId);
    if (!rate.allowed) {
      sendJson(
        res,
        429,
        { error: "Per-session rate limit exceeded", traceId: trace.traceId },
        {
          "Retry-After": String(rate.retryAfterSeconds),
          traceparent: trace.traceparent,
        },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 429,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    const { session } = hydrateOrGetSession(sessionId, rawBody.memory);

    activeStreams += 1;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      traceparent: trace.traceparent,
    });
    res.flushHeaders();

    let seq = 1;
    const writeSse = (event: string, data: unknown): void => {
      if (res.writableEnded) return;
      const payload = `id: ${seq++}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      res.write(payload);
    };

    const keepaliveTimer = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": keepalive\n\n");
      }
    }, keepaliveIntervalMs);

    try {
      const result = await executeTurn({
        session,
        inputType: rawInputType,
        text,
        actionRaw: rawBody.action,
        factId: typeof rawBody.factId === "string" ? rawBody.factId : undefined,
        traceId: trace.traceId,
      });

      const currentPolicy = store.getActivePolicy();

      writeSse("meta", {
        traceId: trace.traceId,
        turnId: result.turnId,
        sessionId,
        agentMode: result.agentMode,
        calibrationVersion: currentPolicy.revision,
        policyRevision: currentPolicy.revision,
        activeDirectives: currentPolicy.activeDirectives,
        fallbackUsed: result.fallbackUsed,
      });

      for (const frame of result.step.frames) {
        writeSse("a2ui", frame);
      }

      const memorySnapshot: RelationshipMemory = result.step.nextState.memory;
      writeSse("memory", memorySnapshot);

      const latencyMs = Date.now() - reqStart;

      store.recordTrace({
        traceId: trace.traceId,
        turnId: result.turnId,
        sessionId,
        inputType: rawInputType,
        agentMode: result.agentMode,
        fallbackUsed: result.fallbackUsed,
        allergenBlocks: result.step.allergenBlocks,
        frameCount: result.step.frames.length,
        policyRevision: currentPolicy.revision,
        latencyMs,
      });

      writeSse("done", {
        traceId: trace.traceId,
        turnId: result.turnId,
        sessionId,
        provider: result.agentMode,
        agentMode: result.agentMode,
        frameCount: result.step.frames.length,
        latencyMs,
        elapsedMs: latencyMs,
        policyRevision: currentPolicy.revision,
        calibrationVersion: currentPolicy.revision,
        fallbackUsed: result.fallbackUsed,
        memory: memorySnapshot,
      });

      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 200,
        durationMs: latencyMs,
        traceId: trace.traceId,
      });
    } catch (err) {
      const scrubbed = scrubEvalText(
        err instanceof Error ? err.message : "Turn execution failed",
      );
      store.captureError(err, { traceId: trace.traceId, userId: sessionId });
      writeSse("error", {
        code: "STREAM_EXECUTION_ERROR",
        message: scrubbed,
        traceId: trace.traceId,
      });
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 500,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
    } finally {
      clearInterval(keepaliveTimer);
      activeStreams = Math.max(0, activeStreams - 1);
      if (!res.writableEnded) {
        res.end();
      }
    }
  }

  const server = http.createServer(async (req, res) => {
    const reqStart = Date.now();
    const trace = resolveTrace(req);
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    // Scrub headers immediately at telemetry boundary (Zero-PII)
    store.scrubRequestHeaders(req.headers);

    try {
      if (tryServeFeedbackWidget(method, pathname, res)) {
        store.recordRequestMetric({
          route: "/cmp-feedback-widget.js",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (pathname === "/__feedback" || pathname.startsWith("/__feedback/")) {
        const isSyncSubmitRoute = method === "POST" && pathname === "/__feedback/submit";
        const isAsyncJobsRoute = method === "POST" && pathname === "/__feedback/jobs";
        const jobPollMatch =
          method === "GET" ? /^\/__feedback\/jobs\/([^/]+)$/.exec(pathname) : null;
        const acceptMatch =
          method === "POST"
            ? /^\/__feedback\/artifacts\/([^/]+)\/accept$/.exec(pathname)
            : null;
        const rejectMatch =
          method === "POST"
            ? /^\/__feedback\/artifacts\/([^/]+)\/reject$/.exec(pathname)
            : null;

        let capturedBody = "";
        let capturedError: string | undefined;
        if (isSyncSubmitRoute || isAsyncJobsRoute || jobPollMatch) {
          const origEnd = res.end.bind(res);
          res.end = ((chunk?: unknown, ...rest: unknown[]) => {
            if (chunk !== undefined && chunk !== null) {
              const raw =
                typeof chunk === "string"
                  ? chunk
                  : Buffer.isBuffer(chunk)
                    ? chunk.toString("utf8")
                    : "";
              if (raw) {
                capturedBody = raw;
                if (res.statusCode >= 400) {
                  try {
                    const parsed = JSON.parse(raw) as { error?: unknown };
                    if (typeof parsed.error === "string") {
                      capturedError = parsed.error;
                    }
                  } catch {
                    capturedError = raw.slice(0, 300);
                  }
                }
              }
            }
            return (origEnd as (...args: unknown[]) => http.ServerResponse)(chunk, ...rest);
          }) as typeof res.end;
        }

        try {
          await feedbackHandler(req, res);
        } catch (err) {
          if (isSyncSubmitRoute || isAsyncJobsRoute) {
            store.recordFeedbackLoopEvent({
              kind: "submit_failure",
              statusCode: 500,
              errorMessage: err instanceof Error ? err.message : String(err),
              route: pathname,
            });
          }
          throw err;
        }

        if (isSyncSubmitRoute) {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            store.recordFeedbackLoopEvent({
              kind: "submit_success",
              statusCode: res.statusCode,
              route: pathname,
            });
          } else {
            store.recordFeedbackLoopEvent({
              kind: "submit_failure",
              statusCode: res.statusCode,
              errorMessage: capturedError ?? `HTTP ${res.statusCode}`,
              route: pathname,
            });
          }
        } else if (isAsyncJobsRoute) {
          if (res.statusCode === 202) {
            // Async job queued; terminal success/failure is recorded on GET /__feedback/jobs/:id
          } else if (res.statusCode >= 200 && res.statusCode < 300) {
            store.recordFeedbackLoopEvent({
              kind: "submit_success",
              statusCode: res.statusCode,
              route: pathname,
            });
          } else {
            store.recordFeedbackLoopEvent({
              kind: "submit_failure",
              statusCode: res.statusCode,
              errorMessage: capturedError ?? `HTTP ${res.statusCode}`,
              route: pathname,
            });
          }
        } else if (jobPollMatch && res.statusCode === 200 && capturedBody) {
          try {
            const parsed = JSON.parse(capturedBody) as {
              jobId?: unknown;
              status?: unknown;
              id?: unknown;
              error?: unknown;
              errorCode?: unknown;
            };
            const jobId =
              typeof parsed.jobId === "string" && parsed.jobId.length > 0
                ? parsed.jobId
                : jobPollMatch[1]!;
            if (
              (parsed.status === "completed" || parsed.status === "failed") &&
              !recordedTerminalFeedbackJobs.has(jobId)
            ) {
              recordedTerminalFeedbackJobs.add(jobId);
              if (recordedTerminalFeedbackJobs.size > 200) {
                const oldest = recordedTerminalFeedbackJobs.values().next().value;
                if (oldest !== undefined) {
                  recordedTerminalFeedbackJobs.delete(oldest);
                }
              }
              if (parsed.status === "completed") {
                store.recordFeedbackLoopEvent({
                  kind: "submit_success",
                  statusCode: 201,
                  route: "/__feedback/jobs",
                  ...(typeof parsed.id === "string" ? { artifactId: parsed.id } : {}),
                });
              } else {
                const mappedStatus = mapJobErrorCodeToHttpStatus(
                  typeof parsed.errorCode === "string" ? parsed.errorCode : undefined,
                );
                store.recordFeedbackLoopEvent({
                  kind: "submit_failure",
                  statusCode: mappedStatus,
                  errorMessage:
                    typeof parsed.error === "string"
                      ? parsed.error
                      : `Feedback job failed (${String(parsed.errorCode ?? "unknown")})`,
                  route: "/__feedback/jobs",
                });
              }
            }
          } catch {
            // Ignore malformed poll payload
          }
        } else if (acceptMatch && res.statusCode >= 200 && res.statusCode < 300) {
          let artifactId = acceptMatch[1]!;
          try {
            artifactId = decodeURIComponent(artifactId);
          } catch {
            // Keep raw segment if malformed
          }
          store.recordFeedbackLoopEvent({
            kind: "artifact_accepted",
            statusCode: res.statusCode,
            route: pathname,
            artifactId,
          });
        } else if (rejectMatch && res.statusCode >= 200 && res.statusCode < 300) {
          let artifactId = rejectMatch[1]!;
          try {
            artifactId = decodeURIComponent(artifactId);
          } catch {
            // Keep raw segment if malformed
          }
          store.recordFeedbackLoopEvent({
            kind: "artifact_rejected",
            statusCode: res.statusCode,
            route: pathname,
            artifactId,
          });
        }

        store.recordRequestMetric({
          route: pathname,
          method,
          statusCode: res.statusCode,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/health") {
        const summary = store.getSummary();
        const provider = resolveActiveProvider(llmConfig);
        const body = {
          status: "ok",
          service: "@cmp/pocket-chef-api",
          version: "0.3.0",
          protocolVersion: A2UI_VERSION,
          catalogId: POCKET_CHEF_CATALOG_ID,
          provider,
          activeProvider: provider,
          policyRevision: summary.policyRevision,
          activePolicy: summary.activePolicy,
          activeDirectives: summary.activeDirectives,
          totals: {
            sessions: sessions.size,
            traces: summary.totalTraces,
            feedback: summary.totalFeedback,
            signals: Object.values(summary.signalCounts).reduce((a, b) => a + b, 0),
            allergenBlocks: summary.allergenBlocks,
          },
          feedbackLoop: summary.feedbackLoop,
          uptimeMs: Date.now() - startTime,
        };
        sendJson(res, 200, body, { traceparent: trace.traceparent });
        store.recordRequestMetric({
          route: "/health",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/chef/stream") {
        await handleSseTurnRequest(req, res, "/api/v1/chef/stream", trace);
        return;
      }

      if (method === "POST" && pathname === "/api/v1/sessions") {
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        if (typeof body !== "object" || body === null || Array.isArray(body)) {
          sendJson(
            res,
            400,
            { error: "Request body must be a JSON object", traceId: trace.traceId },
            { traceparent: trace.traceparent },
          );
          return;
        }
        const sessionId =
          typeof body.sessionId === "string" && body.sessionId.trim()
            ? body.sessionId.trim()
            : randomUUID();
        const { session, existed } = hydrateOrGetSession(
          sessionId,
          body.initialMemory,
        );
        const step = OpenEndedCoachEngine.startSession(
          session.engineState.memory,
          store.getActivePolicy(),
        );
        session.engineState = step.nextState;
        session.turnCount = step.nextState.memory.userTurnCount;
        const statusCode = existed ? 200 : 201;
        sendJson(
          res,
          statusCode,
          {
            sessionId,
            traceId: trace.traceId,
            frames: step.frames,
            memory: step.nextState.memory,
            policyRevision: store.getActivePolicy().revision,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/sessions",
          method,
          statusCode,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      const sessionMatch = /^\/api\/v1\/sessions\/([^/]+)$/.exec(pathname);
      if (method === "GET" && sessionMatch) {
        const sessionId = decodeURIComponent(sessionMatch[1]!);
        const session = sessions.get(sessionId);
        if (!session) {
          sendJson(
            res,
            404,
            { error: "Session not found", traceId: trace.traceId },
            { traceparent: trace.traceparent },
          );
          store.recordRequestMetric({
            route: "/api/v1/sessions/:sessionId",
            method,
            statusCode: 404,
            durationMs: Date.now() - reqStart,
            traceId: trace.traceId,
          });
          return;
        }
        sendJson(
          res,
          200,
          {
            sessionId,
            memory: session.engineState.memory,
            policyRevision: store.getActivePolicy().revision,
            turnCount: session.turnCount,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/sessions/:sessionId",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      const sessionStreamMatch = /^\/api\/v1\/sessions\/([^/]+)\/stream$/.exec(
        pathname,
      );
      if (method === "POST" && sessionStreamMatch) {
        const sessionId = decodeURIComponent(sessionStreamMatch[1]!);
        await handleSseTurnRequest(
          req,
          res,
          "/api/v1/sessions/:sessionId/stream",
          trace,
          sessionId,
        );
        return;
      }

      if (method === "POST" && pathname === "/api/v1/evals/feedback") {
        const body = await readJsonBody(req);
        const result = store.ingestFeedback(body);
        sendJson(
          res,
          202,
          {
            ...result,
            traceId: trace.traceId,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/evals/feedback",
          method,
          statusCode: 202,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/evals/signal") {
        const body = await readJsonBody(req);
        const result = store.ingestSignals(body);
        sendJson(
          res,
          202,
          {
            ...result,
            traceId: trace.traceId,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/evals/signal",
          method,
          statusCode: 202,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/evals/summary") {
        const summary = store.getSummary();
        sendJson(res, 200, summary, { traceparent: trace.traceparent });
        store.recordRequestMetric({
          route: "/api/v1/evals/summary",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/evals/export") {
        const format = url.searchParams.get("format") ?? "";
        const exported = store.exportRecords(format);
        if (!exported) {
          sendJson(
            res,
            400,
            { error: "Query parameter format must be 'jsonl' or 'dataset'", traceId: trace.traceId },
            { traceparent: trace.traceparent },
          );
          store.recordRequestMetric({
            route: "/api/v1/evals/export",
            method,
            statusCode: 400,
            durationMs: Date.now() - reqStart,
            traceId: trace.traceId,
          });
          return;
        }
        res.writeHead(200, {
          "Content-Type": exported.contentType,
          "Cache-Control": "no-store",
          traceparent: trace.traceparent,
        });
        res.end(exported.body);
        store.recordRequestMetric({
          route: "/api/v1/evals/export",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/") {
        const defaultGuestId =
          process.env.POCKET_CHEF_GUEST_MODE === "1"
            ? feedbackController.getDefaultGuestArtifactId()
            : null;
        const redirectParams = new URLSearchParams(url.searchParams);
        if (
          defaultGuestId &&
          !redirectParams.has("guest_preview") &&
          redirectParams.get("guest_mode") !== "original"
        ) {
          redirectParams.set("guest_preview", defaultGuestId);
        }
        const qs = redirectParams.toString();
        const location = qs ? `/evals?${qs}` : "/evals";
        res.writeHead(302, {
          Location: location,
          "Cache-Control": "no-store",
          traceparent: trace.traceparent,
        });
        res.end();
        store.recordRequestMetric({
          route: "/",
          method,
          statusCode: 302,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/evals") {
        const activePreview = feedbackController.resolveActivePreviewHtml(req);
        if (activePreview) {
          const headers: http.OutgoingHttpHeaders = {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Pocket-Chef-Preview-Artifact": activePreview.artifactId,
            traceparent: trace.traceparent,
          };
          if (activePreview.setCookieHeader) {
            headers["Set-Cookie"] = activePreview.setCookieHeader;
          }
          res.writeHead(200, headers);
          res.end(activePreview.html);
        } else {
          const html = store.renderDashboardHtml();
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            traceparent: trace.traceparent,
          });
          res.end(html);
        }
        store.recordRequestMetric({
          route: "/evals",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      sendJson(
        res,
        404,
        { error: "Not Found", traceId: trace.traceId },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route: pathname,
        method,
        statusCode: 404,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        sendJson(
          res,
          413,
          { error: err.message, code: "PAYLOAD_TOO_LARGE", traceId: trace.traceId },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: pathname,
          method,
          statusCode: 413,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }
      if (err instanceof BadJsonError || err instanceof EvalValidationError) {
        const statusCode =
          err instanceof EvalValidationError ? err.statusCode : 400;
        sendJson(
          res,
          statusCode,
          { error: scrubEvalText(err.message), traceId: trace.traceId },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: pathname,
          method,
          statusCode,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      store.captureError(err, { traceId: trace.traceId });
      sendJson(
        res,
        500,
        { error: "Internal Server Error", traceId: trace.traceId },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route: pathname,
        method,
        statusCode: 500,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
    }
  });

  return {
    server,
    store,
    getActiveStreamCount: () => activeStreams,
    listen(port = options?.port ?? 8787, host = options?.host ?? "0.0.0.0") {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.removeListener("error", reject);
          const addr = server.address();
          const boundPort =
            typeof addr === "object" && addr !== null ? addr.port : port;
          const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
          resolve({
            port: boundPort,
            baseUrl: `http://${displayHost}:${boundPort}`,
          });
        });
      });
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    },
  };
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const port = Number.parseInt(process.env.PORT ?? "8787", 10) || 8787;
  const host = process.env.HOST ?? "0.0.0.0";
  const instance = createPocketChefApiServer({ port, host });
  void instance.listen(port, host).then(({ port: boundPort, baseUrl }) => {
    console.log(`@cmp/pocket-chef-api listening on ${baseUrl} (port ${boundPort})`);
  });
}
