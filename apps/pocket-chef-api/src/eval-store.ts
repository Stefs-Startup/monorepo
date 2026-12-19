/**
 * Zero-PII JSONL persistence, `@cmp/observability` telemetry client,
 * synchronous closed-loop `<eval_loop_calibration>`, and self-contained `/evals` dashboard
 * (`REQ-PC-13`).
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  createObservabilityClient,
  evaluateSloWindow,
  pseudonymizeIdentifier,
  scrubAttributes,
  scrubHeaders,
  scrubSensitiveText,
  type ErrorReportEntry,
  type LogLevel,
  type ObservabilityAttributes,
  type RedMetricSample,
  type SloWindowEvaluation,
  type StructuredLogEntry,
  type ZeroPiiObservabilityClient,
} from "@cmp/observability";
import {
  VALID_FEEDBACK_TAGS,
  VALID_SIGNAL_TYPES,
  createDefaultBehaviorPolicy,
  type AgentBehaviorPolicy,
  type AgentMode,
  type FeedbackEventInput,
  type FeedbackRating,
  type FeedbackTag,
  type SignalEventInput,
  type SignalType,
} from "./domain/models.js";
import {
  calibrateBehaviorPolicy,
  extractFeedbackTags,
} from "./domain/policy-calibrator.js";

const VALID_TAG_SET: ReadonlySet<string> = new Set(VALID_FEEDBACK_TAGS);
const VALID_SIGNAL_SET: ReadonlySet<string> = new Set(VALID_SIGNAL_TYPES);
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXTRA_API_KEY_REGEX =
  /\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{16,})\b/g;

export interface TraceRecord {
  readonly recordType: "trace";
  readonly traceId: string;
  readonly turnId: string;
  readonly sessionId: string;
  readonly sessionPseudonym: string;
  readonly inputType: string;
  readonly agentMode: AgentMode;
  readonly fallbackUsed: boolean;
  readonly allergenBlocks: number;
  readonly frameCount: number;
  readonly policyRevision: number;
  readonly latencyMs: number;
  readonly timestampIso: string;
}

export interface StoredFeedbackRecord {
  readonly recordType: "feedback";
  readonly eventId: string;
  readonly sessionId: string;
  readonly sessionPseudonym: string;
  readonly turnId: string;
  readonly rating: FeedbackRating;
  readonly reasonTag: FeedbackTag;
  readonly tags: readonly FeedbackTag[];
  readonly comment?: string;
  readonly provider?: string;
  readonly userTurnNumber?: number;
  readonly timestampIso: string;
}

export interface StoredSignalRecord {
  readonly recordType: "signal";
  readonly eventId: string;
  readonly sessionId: string;
  readonly sessionPseudonym: string;
  readonly turnId: string;
  readonly signalType: SignalType;
  readonly value?: string | number | boolean;
  readonly attributes: ObservabilityAttributes;
  readonly timestampIso: string;
}

export type ExportableEvalRecord =
  | StoredFeedbackRecord
  | StoredSignalRecord
  | TraceRecord;

export interface EvalIngestResult {
  readonly accepted: number;
  readonly deduplicated: number;
  readonly policyRevision: number;
  readonly activePolicy: AgentBehaviorPolicy;
}

export type FeedbackLoopHealthStatus = "healthy" | "degraded" | "broken";

export type FeedbackLoopEventKind =
  | "submit_success"
  | "submit_failure"
  | "artifact_accepted"
  | "artifact_rejected";

export interface FeedbackLoopEventInput {
  readonly kind: FeedbackLoopEventKind;
  readonly statusCode?: number;
  readonly errorMessage?: string;
  readonly route?: string;
  readonly artifactId?: string;
  readonly timestampIso?: string;
}

export interface StoredFeedbackLoopEvent {
  readonly recordType: "feedback_loop";
  readonly kind: FeedbackLoopEventKind;
  readonly signalName: string;
  readonly statusCode?: number;
  readonly errorMessage?: string;
  readonly route?: string;
  readonly artifactId?: string;
  readonly timestampIso: string;
}

export interface FeedbackLoopCredentialsContext {
  readonly defaultProvider: "gemini" | "openai" | "anthropic" | "ollama";
  readonly missingDefaultKey: boolean;
  readonly configuredProviders: {
    readonly gemini: boolean;
    readonly openai: boolean;
    readonly anthropic: boolean;
  };
}

export interface FeedbackLoopSummary {
  readonly totalAttempts: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly authFailures: number;
  readonly timeouts: number;
  readonly fenceOrCompileFailures: number;
  readonly accepted: number;
  readonly rejected: number;
  readonly consecutiveFailures: number;
  readonly lastFailureCode: number | null;
  readonly lastFailureMessage: string | null;
  readonly status: FeedbackLoopHealthStatus;
  readonly missingDefaultKey: boolean;
  readonly defaultProvider: "gemini" | "openai" | "anthropic" | "ollama";
  readonly remediation: string | null;
}

export interface EvalSummarySnapshot {
  readonly totalFeedback: number;
  readonly thumbsUp: number;
  readonly thumbsDown: number;
  readonly approvalRate: number;
  readonly reasonTagCounts: Readonly<Record<string, number>>;
  readonly signalCounts: Readonly<Record<string, number>>;
  readonly graduationAcceptanceRate: number;
  readonly allergenBlocks: number;
  readonly totalTraces: number;
  readonly policyRevision: number;
  readonly activeDirectives: readonly string[];
  readonly activePolicy: AgentBehaviorPolicy;
  readonly sloWindow: SloWindowEvaluation;
  readonly feedbackLoop: FeedbackLoopSummary;
}

export class EvalValidationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "EvalValidationError";
    this.statusCode = statusCode;
  }
}

export function scrubEvalText(raw: string): string {
  return scrubSensitiveText(raw).replace(EXTRA_API_KEY_REGEX, "[REDACTED_API_KEY]");
}

function sanitizeSessionRef(rawSessionId: string): {
  sessionId: string;
  sessionPseudonym: string;
} {
  const trimmed = rawSessionId.trim();
  const pseudo = pseudonymizeIdentifier(trimmed);
  const safeId = UUID_REGEX.test(trimmed) ? trimmed.toLowerCase() : pseudo;
  return { sessionId: safeId, sessionPseudonym: pseudo };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeRating(raw: unknown): FeedbackRating | null {
  if (typeof raw !== "string") return null;
  const lower = raw.trim().toLowerCase();
  if (lower === "up" || lower === "helpful") return "up";
  if (lower === "down" || lower === "coach") return "down";
  return null;
}

function normalizeTag(raw: unknown): FeedbackTag | null {
  if (typeof raw !== "string") return null;
  const lower = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return VALID_TAG_SET.has(lower) ? (lower as FeedbackTag) : null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function readJsonlFile<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  const out: T[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as T);
    } catch {
      // Recover safely if an interrupted partial line exists
    }
  }
  return out;
}

function classifyFeedbackLoopSignal(
  kind: FeedbackLoopEventKind,
  statusCode?: number,
): string {
  if (kind === "submit_success") return "FEEDBACK_ARTIFACT_CREATED";
  if (kind === "artifact_accepted") return "FEEDBACK_ARTIFACT_ACCEPTED";
  if (kind === "artifact_rejected") return "FEEDBACK_ARTIFACT_REJECTED";
  if (statusCode === 401 || statusCode === 403) return "FEEDBACK_AUTH_MISSING";
  if (statusCode === 504) return "FEEDBACK_TIMEOUT";
  if (statusCode === 422) return "FEEDBACK_VERIFY_FAILED";
  return "FEEDBACK_SUBMIT_FAILED";
}

function deriveFeedbackLoopStatus(
  consecutiveFailures: number,
  lastFailureCode: number | null,
  missingDefaultKey: boolean,
): FeedbackLoopHealthStatus {
  if (
    consecutiveFailures >= 2 ||
    (consecutiveFailures >= 1 &&
      (lastFailureCode === 401 ||
        lastFailureCode === 403 ||
        lastFailureCode === 504 ||
        (lastFailureCode !== null && lastFailureCode >= 500)))
  ) {
    return "broken";
  }
  if (consecutiveFailures >= 1 || missingDefaultKey) {
    return "degraded";
  }
  return "healthy";
}

function buildFeedbackLoopRemediation(params: {
  status: FeedbackLoopHealthStatus;
  defaultProvider: "gemini" | "openai" | "anthropic" | "ollama";
  missingDefaultKey: boolean;
  consecutiveFailures: number;
  lastFailureCode: number | null;
}): string | null {
  if (params.status === "healthy") {
    return null;
  }
  const envKeyName =
    params.defaultProvider === "gemini"
      ? "GEMINI_API_KEY"
      : params.defaultProvider === "openai"
        ? "OPENAI_API_KEY"
        : params.defaultProvider === "anthropic"
          ? "ANTHROPIC_API_KEY"
          : null;

  if (params.missingDefaultKey && envKeyName) {
    const suffix =
      params.consecutiveFailures > 0 && params.lastFailureCode !== null
        ? ` Recent failure: HTTP ${params.lastFailureCode}.`
        : "";
    return `Missing ${envKeyName} in pool mode. Export ${envKeyName} before starting the server, or use BYOK / local Ollama in the feedback widget.${suffix}`;
  }
  if (params.lastFailureCode === 504) {
    return "Upstream model request timed out (HTTP 504). Verify local Ollama is running with a fast model or switch to a cloud provider.";
  }
  if (params.lastFailureCode === 401 || params.lastFailureCode === 403) {
    return `Upstream provider rejected credentials (HTTP ${params.lastFailureCode}). Check server pool API keys or your BYOK key.`;
  }
  if (params.lastFailureCode === 422) {
    return "Generated patch failed fence or TypeScript verification (HTTP 422). Narrow the request to allowed files and valid TypeScript.";
  }
  return `Feedback loop recorded ${params.consecutiveFailures} consecutive failure(s) (last HTTP ${params.lastFailureCode ?? "unknown"}). Check server logs and model provider health.`;
}

export class EvalStore {
  private readonly dataDir: string | null;
  private readonly obs: ZeroPiiObservabilityClient;
  private readonly getFeedbackCredentialsContext?: () => FeedbackLoopCredentialsContext;
  private readonly logs: StructuredLogEntry[] = [];
  private readonly errors: ErrorReportEntry[] = [];
  private readonly metrics: RedMetricSample[] = [];
  private readonly feedback: StoredFeedbackRecord[] = [];
  private readonly signals: StoredSignalRecord[] = [];
  private readonly traces: TraceRecord[] = [];
  private readonly feedbackLoopEvents: StoredFeedbackLoopEvent[] = [];
  private readonly feedbackLoopSignalCounts: Record<string, number> = {};
  private readonly seenFeedbackIds = new Set<string>();
  private readonly seenSignalIds = new Set<string>();
  private activePolicy: AgentBehaviorPolicy = createDefaultBehaviorPolicy();
  private allergenBlocks = 0;
  private feedbackLoopStats = {
    totalAttempts: 0,
    succeeded: 0,
    failed: 0,
    authFailures: 0,
    timeouts: 0,
    fenceOrCompileFailures: 0,
    accepted: 0,
    rejected: 0,
    consecutiveFailures: 0,
    lastFailureCode: null as number | null,
    lastFailureMessage: null as string | null,
  };

  constructor(options?: {
    dataDir?: string | null;
    serviceName?: string;
    getFeedbackCredentialsContext?: () => FeedbackLoopCredentialsContext;
  }) {
    this.dataDir = options?.dataDir === undefined ? ".pocket-chef-data" : options.dataDir;
    this.getFeedbackCredentialsContext = options?.getFeedbackCredentialsContext;
    this.obs = createObservabilityClient({
      service: options?.serviceName ?? "@cmp/pocket-chef-api",
      sink: {
        onLog: (entry) => {
          this.logs.push(entry);
          if (this.logs.length > 500) this.logs.shift();
        },
        onMetric: (sample) => {
          this.metrics.push(sample);
          if (this.metrics.length > 2000) this.metrics.shift();
        },
        onError: (report) => {
          this.errors.push(report);
          if (this.errors.length > 500) this.errors.shift();
        },
      },
    });

    if (this.dataDir) {
      fs.mkdirSync(this.dataDir, { recursive: true });
      this.hydrateFromDisk();
    }
  }

  private filePath(name: string): string | null {
    return this.dataDir ? path.join(this.dataDir, name) : null;
  }

  private hydrateFromDisk(): void {
    const policyPath = this.filePath("behavior-policy.json");
    if (policyPath && fs.existsSync(policyPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(policyPath, "utf8")) as Partial<AgentBehaviorPolicy>;
        if (typeof raw === "object" && raw !== null && typeof raw.revision === "number") {
          this.activePolicy = {
            ...createDefaultBehaviorPolicy(),
            ...raw,
            activeDirectives: Array.isArray(raw.activeDirectives)
              ? raw.activeDirectives.filter((d): d is string => typeof d === "string")
              : [],
          };
        }
      } catch {
        // Recover cleanly to default policy on corrupt disk JSON
      }
    }

    const fbPath = this.filePath("feedback.jsonl");
    if (fbPath) {
      for (const rec of readJsonlFile<StoredFeedbackRecord>(fbPath)) {
        if (rec?.eventId && !this.seenFeedbackIds.has(rec.eventId)) {
          this.seenFeedbackIds.add(rec.eventId);
          this.feedback.push(rec);
        }
      }
    }

    const sigPath = this.filePath("signals.jsonl");
    if (sigPath) {
      for (const rec of readJsonlFile<StoredSignalRecord>(sigPath)) {
        if (rec?.eventId && !this.seenSignalIds.has(rec.eventId)) {
          this.seenSignalIds.add(rec.eventId);
          this.signals.push(rec);
        }
      }
    }

    const tracePath = this.filePath("traces.jsonl");
    if (tracePath) {
      for (const rec of readJsonlFile<TraceRecord>(tracePath)) {
        if (rec?.traceId) {
          this.traces.push(rec);
          this.allergenBlocks += rec.allergenBlocks ?? 0;
        }
      }
    }

    const fbLoopPath = this.filePath("feedback-loop.jsonl");
    if (fbLoopPath) {
      for (const rec of readJsonlFile<StoredFeedbackLoopEvent>(fbLoopPath)) {
        if (rec?.kind) {
          this.applyFeedbackLoopEvent(rec);
        }
      }
    }

    if (this.feedback.length > 0 || this.signals.length > 0) {
      const calibrated = calibrateBehaviorPolicy(
        this.activePolicy,
        this.feedback,
        this.signals,
      );
      if (calibrated.updated) {
        this.activePolicy = calibrated.policy;
        this.persistPolicyAtomic();
      }
    }
  }

  private appendJsonl(filename: string, records: readonly unknown[]): void {
    if (!this.dataDir || records.length === 0) return;
    const target = path.join(this.dataDir, filename);
    const lines = records.map((r) => JSON.stringify(r)).join("\n") + "\n";
    fs.appendFileSync(target, lines, "utf8");
  }

  private persistPolicyAtomic(): void {
    if (!this.dataDir) return;
    const target = path.join(this.dataDir, "behavior-policy.json");
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.activePolicy, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, target);
  }

  getActivePolicy(): AgentBehaviorPolicy {
    return this.activePolicy;
  }

  scrubRequestHeaders(
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): Record<string, string> {
    const flat: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(headers)) {
      if (Array.isArray(v)) {
        flat[k] = v.join(", ");
      } else {
        flat[k] = v;
      }
    }
    return scrubHeaders(flat);
  }

  log(
    level: LogLevel,
    event: string,
    message: string,
    context?: { traceId?: string; spanId?: string; userId?: string; attributes?: Record<string, unknown> },
  ): StructuredLogEntry {
    return this.obs.log(level, event, scrubEvalText(message), {
      ...context,
      attributes: context?.attributes
        ? scrubAttributes(
            Object.fromEntries(
              Object.entries(context.attributes).map(([k, v]) => [
                k,
                typeof v === "string" ? scrubEvalText(v) : v,
              ]),
            ),
          )
        : undefined,
    });
  }

  recordRequestMetric(input: {
    route: string;
    method: string;
    statusCode: number;
    durationMs: number;
    traceId?: string;
  }): RedMetricSample {
    return this.obs.recordRequestMetric(input);
  }

  captureError(
    error: unknown,
    context?: { traceId?: string; spanId?: string; userId?: string; attributes?: Record<string, unknown> },
  ): ErrorReportEntry {
    return this.obs.captureError(error, context);
  }

  recordAllergenBlock(details: {
    traceId: string;
    sessionId: string;
    provider: AgentMode;
    allergen: string;
  }): void {
    this.allergenBlocks += 1;
    this.log("warn", "allergen_firewall_blocked", `Blocked unsafe ${details.allergen} output from ${details.provider}`, {
      traceId: details.traceId,
      userId: details.sessionId,
      attributes: {
        allergen: details.allergen,
        provider: details.provider,
        blocked: true,
      },
    });
  }

  private applyFeedbackLoopEvent(rec: StoredFeedbackLoopEvent): void {
    this.feedbackLoopEvents.push(rec);
    const sig = rec.signalName || classifyFeedbackLoopSignal(rec.kind, rec.statusCode);
    this.feedbackLoopSignalCounts[sig] = (this.feedbackLoopSignalCounts[sig] ?? 0) + 1;

    if (rec.kind === "submit_success") {
      this.feedbackLoopStats.totalAttempts += 1;
      this.feedbackLoopStats.succeeded += 1;
      this.feedbackLoopStats.consecutiveFailures = 0;
    } else if (rec.kind === "submit_failure") {
      this.feedbackLoopStats.totalAttempts += 1;
      this.feedbackLoopStats.failed += 1;
      this.feedbackLoopStats.consecutiveFailures += 1;
      const code = rec.statusCode ?? 500;
      this.feedbackLoopStats.lastFailureCode = code;
      this.feedbackLoopStats.lastFailureMessage = rec.errorMessage
        ? scrubEvalText(rec.errorMessage).slice(0, 300)
        : `HTTP ${code}`;
      if (code === 401 || code === 403) {
        this.feedbackLoopStats.authFailures += 1;
      } else if (code === 504) {
        this.feedbackLoopStats.timeouts += 1;
      } else if (code === 422) {
        this.feedbackLoopStats.fenceOrCompileFailures += 1;
      }
    } else if (rec.kind === "artifact_accepted") {
      this.feedbackLoopStats.accepted += 1;
    } else if (rec.kind === "artifact_rejected") {
      this.feedbackLoopStats.rejected += 1;
    }
  }

  recordFeedbackLoopEvent(event: FeedbackLoopEventInput): StoredFeedbackLoopEvent {
    const signalName = classifyFeedbackLoopSignal(event.kind, event.statusCode);
    const scrubbedError =
      event.errorMessage !== undefined
        ? scrubEvalText(event.errorMessage).slice(0, 300)
        : undefined;
    const stored: StoredFeedbackLoopEvent = {
      recordType: "feedback_loop",
      kind: event.kind,
      signalName,
      ...(event.statusCode !== undefined ? { statusCode: event.statusCode } : {}),
      ...(scrubbedError !== undefined ? { errorMessage: scrubbedError } : {}),
      ...(event.route !== undefined ? { route: scrubEvalText(event.route) } : {}),
      ...(event.artifactId !== undefined
        ? { artifactId: scrubEvalText(event.artifactId) }
        : {}),
      timestampIso: event.timestampIso ?? new Date().toISOString(),
    };

    this.applyFeedbackLoopEvent(stored);
    this.appendJsonl("feedback-loop.jsonl", [stored]);

    if (event.kind === "submit_failure") {
      this.log(
        "warn",
        "feedback_loop_failure",
        `Feedback loop failure (${signalName}, HTTP ${event.statusCode ?? 500}): ${scrubbedError ?? "unknown"}`,
        {
          attributes: {
            signalName,
            statusCode: event.statusCode ?? 500,
            consecutiveFailures: this.feedbackLoopStats.consecutiveFailures,
          },
        },
      );
    }

    return stored;
  }

  getFeedbackLoopSummary(): FeedbackLoopSummary {
    const creds: FeedbackLoopCredentialsContext = this.getFeedbackCredentialsContext
      ? this.getFeedbackCredentialsContext()
      : {
          defaultProvider: "gemini",
          missingDefaultKey: false,
          configuredProviders: { gemini: true, openai: false, anthropic: false },
        };
    const status = deriveFeedbackLoopStatus(
      this.feedbackLoopStats.consecutiveFailures,
      this.feedbackLoopStats.lastFailureCode,
      creds.missingDefaultKey,
    );
    const remediation = buildFeedbackLoopRemediation({
      status,
      defaultProvider: creds.defaultProvider,
      missingDefaultKey: creds.missingDefaultKey,
      consecutiveFailures: this.feedbackLoopStats.consecutiveFailures,
      lastFailureCode: this.feedbackLoopStats.lastFailureCode,
    });
    return {
      totalAttempts: this.feedbackLoopStats.totalAttempts,
      succeeded: this.feedbackLoopStats.succeeded,
      failed: this.feedbackLoopStats.failed,
      authFailures: this.feedbackLoopStats.authFailures,
      timeouts: this.feedbackLoopStats.timeouts,
      fenceOrCompileFailures: this.feedbackLoopStats.fenceOrCompileFailures,
      accepted: this.feedbackLoopStats.accepted,
      rejected: this.feedbackLoopStats.rejected,
      consecutiveFailures: this.feedbackLoopStats.consecutiveFailures,
      lastFailureCode: this.feedbackLoopStats.lastFailureCode,
      lastFailureMessage: this.feedbackLoopStats.lastFailureMessage,
      status,
      missingDefaultKey: creds.missingDefaultKey,
      defaultProvider: creds.defaultProvider,
      remediation,
    };
  }

  recordTrace(input: {
    traceId: string;
    turnId: string;
    sessionId: string;
    inputType: string;
    agentMode: AgentMode;
    fallbackUsed: boolean;
    allergenBlocks: number;
    frameCount: number;
    policyRevision: number;
    latencyMs: number;
  }): TraceRecord {
    const { sessionId, sessionPseudonym } = sanitizeSessionRef(input.sessionId);
    const trace: TraceRecord = {
      recordType: "trace",
      traceId: input.traceId,
      turnId: scrubEvalText(input.turnId),
      sessionId,
      sessionPseudonym,
      inputType: input.inputType,
      agentMode: input.agentMode,
      fallbackUsed: input.fallbackUsed,
      allergenBlocks: input.allergenBlocks,
      frameCount: input.frameCount,
      policyRevision: input.policyRevision,
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
      timestampIso: new Date().toISOString(),
    };
    this.traces.push(trace);
    this.appendJsonl("traces.jsonl", [trace]);
    return trace;
  }

  ingestFeedback(payload: unknown): EvalIngestResult {
    const rawItems = extractBatchItems(payload);
    const newRecords: StoredFeedbackRecord[] = [];
    let deduplicated = 0;

    for (let i = 0; i < rawItems.length; i += 1) {
      const item = rawItems[i];
      if (!isPlainObject(item)) {
        throw new EvalValidationError(`feedback[${i}] must be a JSON object`);
      }
      const eventId = typeof item.eventId === "string" ? item.eventId.trim() : "";
      const rawSessionId = typeof item.sessionId === "string" ? item.sessionId.trim() : "";
      const turnId = typeof item.turnId === "string" ? item.turnId.trim() : "";
      const rating = normalizeRating(item.rating);

      if (!eventId || !rawSessionId || !turnId || !rating) {
        throw new EvalValidationError(
          `feedback[${i}] requires eventId, sessionId, turnId, and rating (up|down)`,
        );
      }

      const parsedTags: FeedbackTag[] = [];
      if (item.tags !== undefined) {
        if (!Array.isArray(item.tags)) {
          throw new EvalValidationError(`feedback[${i}].tags must be an array`);
        }
        for (const t of item.tags) {
          const normalized = normalizeTag(t);
          if (!normalized) {
            throw new EvalValidationError(`feedback[${i}] contains invalid tag '${String(t)}'`);
          }
          if (!parsedTags.includes(normalized)) parsedTags.push(normalized);
        }
      }

      let reasonTag: FeedbackTag | undefined;
      if (item.reasonTag !== undefined && item.reasonTag !== null && item.reasonTag !== "") {
        const normalized = normalizeTag(item.reasonTag);
        if (!normalized) {
          throw new EvalValidationError(
            `feedback[${i}] contains invalid reasonTag '${String(item.reasonTag)}'`,
          );
        }
        reasonTag = normalized;
        if (!parsedTags.includes(normalized)) parsedTags.push(normalized);
      }

      const effectiveTags: FeedbackTag[] =
        parsedTags.length > 0
          ? parsedTags
          : [rating === "up" ? "great_craft" : "other"];
      const effectiveReasonTag = reasonTag ?? effectiveTags[0]!;

      if (this.seenFeedbackIds.has(eventId)) {
        deduplicated += 1;
        continue;
      }

      const { sessionId, sessionPseudonym } = sanitizeSessionRef(rawSessionId);
      const rawNote =
        typeof item.comment === "string"
          ? item.comment
          : typeof item.note === "string"
            ? item.note
            : undefined;
      const scrubbedNote =
        rawNote !== undefined ? scrubEvalText(rawNote).slice(0, 500) : undefined;
      const rawProvider =
        typeof item.provider === "string"
          ? item.provider
          : typeof item.agentMode === "string"
            ? item.agentMode
            : undefined;
      const timestampIso =
        typeof item.timestampIso === "string" && item.timestampIso.trim()
          ? scrubEvalText(item.timestampIso.trim())
          : new Date().toISOString();

      const stored: StoredFeedbackRecord = {
        recordType: "feedback",
        eventId: scrubEvalText(eventId),
        sessionId,
        sessionPseudonym,
        turnId: scrubEvalText(turnId),
        rating,
        reasonTag: effectiveReasonTag,
        tags: effectiveTags,
        ...(scrubbedNote !== undefined ? { comment: scrubbedNote } : {}),
        ...(rawProvider ? { provider: scrubEvalText(rawProvider) } : {}),
        ...(typeof item.userTurnNumber === "number" && Number.isFinite(item.userTurnNumber)
          ? { userTurnNumber: Math.trunc(item.userTurnNumber) }
          : {}),
        timestampIso,
      };

      this.seenFeedbackIds.add(eventId);
      this.feedback.push(stored);
      newRecords.push(stored);
    }

    this.appendJsonl("feedback.jsonl", newRecords);

    const calibrated = calibrateBehaviorPolicy(
      this.activePolicy,
      this.feedback,
      this.signals,
    );
    if (calibrated.updated) {
      this.activePolicy = calibrated.policy;
      this.persistPolicyAtomic();
    }

    return {
      accepted: newRecords.length,
      deduplicated,
      policyRevision: this.activePolicy.revision,
      activePolicy: this.activePolicy,
    };
  }

  ingestSignals(payload: unknown): EvalIngestResult {
    const rawItems = extractBatchItems(payload);
    const newRecords: StoredSignalRecord[] = [];
    let deduplicated = 0;

    for (let i = 0; i < rawItems.length; i += 1) {
      const item = rawItems[i];
      if (!isPlainObject(item)) {
        throw new EvalValidationError(`signal[${i}] must be a JSON object`);
      }
      const eventId = typeof item.eventId === "string" ? item.eventId.trim() : "";
      const rawSessionId = typeof item.sessionId === "string" ? item.sessionId.trim() : "";
      const turnId = typeof item.turnId === "string" ? item.turnId.trim() : "";
      const signalType = typeof item.signalType === "string" ? item.signalType.trim() : "";

      if (!eventId || !rawSessionId || !turnId || !VALID_SIGNAL_SET.has(signalType)) {
        throw new EvalValidationError(
          `signal[${i}] requires eventId, sessionId, turnId, and valid signalType`,
        );
      }

      if (this.seenSignalIds.has(eventId)) {
        deduplicated += 1;
        continue;
      }

      const { sessionId, sessionPseudonym } = sanitizeSessionRef(rawSessionId);
      const rawAttrs = isPlainObject(item.attributes) ? item.attributes : {};
      const scrubbedAttrs = scrubAttributes(
        Object.fromEntries(
          Object.entries(rawAttrs).map(([k, v]) => [
            k,
            typeof v === "string" ? scrubEvalText(v) : v,
          ]),
        ),
      );
      const value =
        typeof item.value === "string"
          ? scrubEvalText(item.value)
          : typeof item.value === "number" || typeof item.value === "boolean"
            ? item.value
            : undefined;
      const timestampIso =
        typeof item.timestampIso === "string" && item.timestampIso.trim()
          ? scrubEvalText(item.timestampIso.trim())
          : new Date().toISOString();

      const stored: StoredSignalRecord = {
        recordType: "signal",
        eventId: scrubEvalText(eventId),
        sessionId,
        sessionPseudonym,
        turnId: scrubEvalText(turnId),
        signalType: signalType as SignalType,
        ...(value !== undefined ? { value } : {}),
        attributes: scrubbedAttrs,
        timestampIso,
      };

      this.seenSignalIds.add(eventId);
      this.signals.push(stored);
      newRecords.push(stored);
    }

    this.appendJsonl("signals.jsonl", newRecords);

    const calibrated = calibrateBehaviorPolicy(
      this.activePolicy,
      this.feedback,
      this.signals,
    );
    if (calibrated.updated) {
      this.activePolicy = calibrated.policy;
      this.persistPolicyAtomic();
    }

    return {
      accepted: newRecords.length,
      deduplicated,
      policyRevision: this.activePolicy.revision,
      activePolicy: this.activePolicy,
    };
  }

  getSummary(): EvalSummarySnapshot {
    const thumbsUp = this.feedback.filter((f) => f.rating === "up").length;
    const thumbsDown = this.feedback.filter((f) => f.rating === "down").length;
    const totalFeedback = this.feedback.length;
    const approvalRate =
      totalFeedback > 0
        ? Math.round((thumbsUp / totalFeedback) * 10000) / 10000
        : 1;

    const reasonTagCounts: Record<string, number> = {};
    for (const fb of this.feedback) {
      for (const tag of extractFeedbackTags(fb)) {
        reasonTagCounts[tag] = (reasonTagCounts[tag] ?? 0) + 1;
      }
    }

    const signalCounts: Record<string, number> = {};
    for (const sig of this.signals) {
      signalCounts[sig.signalType] = (signalCounts[sig.signalType] ?? 0) + 1;
    }
    for (const [sigName, count] of Object.entries(this.feedbackLoopSignalCounts)) {
      signalCounts[sigName] = (signalCounts[sigName] ?? 0) + count;
    }

    const gradAcc = signalCounts.graduation_accepted ?? 0;
    const gradDec = signalCounts.graduation_declined ?? 0;
    const graduationAcceptanceRate =
      gradAcc + gradDec > 0
        ? Math.round((gradAcc / (gradAcc + gradDec)) * 10000) / 10000
        : 1;

    const sloWindow = evaluateSloWindow(this.metrics, {
      targetAvailability: 0.995,
      targetLatencyMs: 300,
      targetLatencyRatio: 0.95,
    });

    const feedbackLoop = this.getFeedbackLoopSummary();

    return {
      totalFeedback,
      thumbsUp,
      thumbsDown,
      approvalRate,
      reasonTagCounts,
      signalCounts,
      graduationAcceptanceRate,
      allergenBlocks: this.allergenBlocks,
      totalTraces: this.traces.length,
      policyRevision: this.activePolicy.revision,
      activeDirectives: [...this.activePolicy.activeDirectives],
      activePolicy: this.activePolicy,
      sloWindow,
      feedbackLoop,
    };
  }

  exportRecords(format: string):
    | { contentType: string; body: string }
    | null {
    const allRecords: ExportableEvalRecord[] = [
      ...this.feedback,
      ...this.signals,
      ...this.traces,
    ];
    if (format === "jsonl") {
      const body = allRecords.map((r) => JSON.stringify(r)).join("\n");
      return {
        contentType: "application/x-ndjson; charset=utf-8",
        body: body ? `${body}\n` : "",
      };
    }
    if (format === "dataset") {
      return {
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(
          {
            schemaVersion: "1.0",
            exportedAtIso: new Date().toISOString(),
            recordCount: allRecords.length,
            records: allRecords,
          },
          null,
          2,
        ),
      };
    }
    return null;
  }

  getLogs(): readonly StructuredLogEntry[] {
    return this.logs;
  }

  getErrors(): readonly ErrorReportEntry[] {
    return this.errors;
  }

  renderDashboardHtml(): string {
    const summary = this.getSummary();
    const directiveRows =
      summary.activeDirectives.length > 0
        ? summary.activeDirectives
            .map((d) => `<li><code>${escapeHtml(d)}</code></li>`)
            .join("")
        : "<li><code>BASELINE_OPEN_ENDED_CRAFT</code> (no negative calibration overrides)</li>";

    const reasonRows = Object.entries(summary.reasonTagCounts)
      .map(
        ([tag, count]) =>
          `<tr><td><code>${escapeHtml(tag)}</code></td><td>${count}</td></tr>`,
      )
      .join("");

    const signalRows = Object.entries(summary.signalCounts)
      .map(
        ([sig, count]) =>
          `<tr><td><code>${escapeHtml(sig)}</code></td><td>${count}</td></tr>`,
      )
      .join("");

    const recentNotes = this.feedback
      .filter((f) => f.comment)
      .slice(-10)
      .reverse()
      .map(
        (f) =>
          `<li><strong>${escapeHtml(f.rating.toUpperCase())}</strong> (${escapeHtml(f.reasonTag)}): ${escapeHtml(f.comment ?? "")}</li>`,
      )
      .join("");

    const fl = summary.feedbackLoop;
    const flBannerClass =
      fl.status === "broken"
        ? "loop-banner loop-broken"
        : fl.status === "degraded"
          ? "loop-banner loop-degraded"
          : "loop-banner loop-healthy";
    const flRole = fl.status === "broken" ? "alert" : "status";
    const flReasons: string[] = [];
    if (fl.consecutiveFailures > 0) {
      flReasons.push(
        `${fl.consecutiveFailures} consecutive failure${fl.consecutiveFailures === 1 ? "" : "s"}${fl.lastFailureCode !== null ? ` (HTTP ${fl.lastFailureCode})` : ""}`,
      );
    }
    if (fl.lastFailureMessage) {
      flReasons.push(fl.lastFailureMessage);
    }
    if (fl.missingDefaultKey) {
      flReasons.push(`Missing ${fl.defaultProvider.toUpperCase()}_API_KEY in pool mode`);
    }
    const flDetailHtml =
      flReasons.length > 0
        ? `<div class="loop-detail">${escapeHtml(flReasons.join(" · "))}</div>`
        : `<div class="loop-detail">Default provider <code>${escapeHtml(fl.defaultProvider)}</code> configured and ready.</div>`;
    const flRemediationHtml = fl.remediation
      ? `<div class="loop-remediation"><strong>Remediation:</strong> ${escapeHtml(fl.remediation)}</div>`
      : "";
    const feedbackLoopBanner = `<section class="${flBannerClass}" role="${flRole}" data-feedback-loop-status="${fl.status}">
    <div class="loop-header"><strong>Feedback Loop Health:</strong> <span class="loop-badge">${fl.status.toUpperCase()}</span></div>
    ${flDetailHtml}
    ${flRemediationHtml}
    <div class="loop-stats">Attempts: <strong>${fl.totalAttempts}</strong> · Succeeded: <strong>${fl.succeeded}</strong> · Failed: <strong>${fl.failed}</strong> (Auth: ${fl.authFailures}, Timeouts: ${fl.timeouts}, Verify: ${fl.fenceOrCompileFailures}) · Accepted: <strong>${fl.accepted}</strong> · Rejected: <strong>${fl.rejected}</strong></div>
  </section>`;

    const approvalPercent = Math.round(summary.approvalRate * 100);
    const graduationPercent = Math.round(summary.graduationAcceptanceRate * 100);
    const thumbsUpCount = summary.thumbsUp;
    const thumbsDownCount = summary.thumbsDown;
    const upPct = summary.totalFeedback > 0 ? Math.round((thumbsUpCount / summary.totalFeedback) * 100) : 50;
    const downPct = summary.totalFeedback > 0 ? 100 - upPct : 50;

    // Visual chart bars for reason tags
    const maxReasonCount = Math.max(...Object.values(summary.reasonTagCounts), 1);
    const tagChartRows = Object.entries(summary.reasonTagCounts).map(([tag, count]) => {
      const barWidth = Math.round((count / maxReasonCount) * 100);
      return `<div class="chart-row">
        <div class="chart-label"><code>${escapeHtml(tag)}</code> <span class="chart-val">(${count})</span></div>
        <div class="chart-track"><div class="chart-fill fill-blue" style="width: ${barWidth}%;"></div></div>
      </div>`;
    }).join("");

    // Visual chart bars for implicit signals
    const maxSignalCount = Math.max(...Object.values(summary.signalCounts), 1);
    const signalChartRows = Object.entries(summary.signalCounts).map(([sig, count]) => {
      const barWidth = Math.round((count / maxSignalCount) * 100);
      return `<div class="chart-row">
        <div class="chart-label"><code>${escapeHtml(sig)}</code> <span class="chart-val">(${count})</span></div>
        <div class="chart-track"><div class="chart-fill fill-emerald" style="width: ${barWidth}%;"></div></div>
      </div>`;
    }).join("");

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Pocket Chef — Zero-PII Eval &amp; Calibration Dashboard</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 2rem auto; max-width: 960px; padding: 0 1rem; background: #FFFFFF; color: #111827; line-height: 1.5; }
    h1, h2, h3 { color: #0F172A; }
    .description-callout { background: #F8FAFC; border-left: 4px solid #3B82F6; padding: 0.85rem 1.15rem; border-radius: 0 8px 8px 0; margin: 1rem 0 1.5rem 0; font-size: 0.95rem; color: #334155; line-height: 1.55; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 1rem; margin: 1.5rem 0; }
    .card { background: #F8FAFC; border: 1px solid #CBD5E1; border-radius: 8px; padding: 1rem; position: relative; }
    .card p.card-desc { font-size: 0.8rem; color: #64748B; margin-top: 0.35rem; line-height: 1.35; }
    .label { font-size: 0.85rem; color: #334155; font-weight: 600; }
    .value { font-size: 1.5rem; font-weight: 700; color: #0F172A; margin-top: 0.25rem; }
    .charts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 1.5rem; margin: 1.5rem 0; }
    .chart-panel { background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 8px; padding: 1.25rem; box-shadow: 0 1px 3px rgba(0,0,0,0.04); }
    .chart-row { margin-bottom: 0.75rem; }
    .chart-label { display: flex; justify-content: space-between; font-size: 0.85rem; margin-bottom: 0.25rem; color: #334155; }
    .chart-val { font-weight: 600; color: #0F172A; }
    .chart-track { background: #F1F5F9; border-radius: 999px; height: 10px; width: 100%; overflow: hidden; }
    .chart-fill { height: 100%; border-radius: 999px; transition: width 0.3s ease; }
    .fill-blue { background: #3B82F6; }
    .fill-emerald { background: #10B981; }
    .fill-amber { background: #F59E0B; }
    .sentiment-bar { display: flex; height: 18px; border-radius: 999px; overflow: hidden; background: #E2E8F0; margin: 0.5rem 0; }
    .sentiment-up { background: #10B981; transition: width 0.3s; }
    .sentiment-down { background: #EF4444; transition: width 0.3s; }
    .sentiment-legend { display: flex; justify-content: space-between; font-size: 0.8rem; color: #475569; font-weight: 500; }
    .loop-banner { border-radius: 8px; padding: 1rem 1.25rem; margin: 1.25rem 0; border: 1px solid #CBD5E1; }
    .loop-broken { background: #FEF2F2; border-color: #DC2626; color: #7F1D1D; }
    .loop-degraded { background: #FFFBEB; border-color: #D97706; color: #78350F; }
    .loop-healthy { background: #F0FDF4; border-color: #16A34A; color: #14532D; }
    .loop-header { font-size: 1rem; margin-bottom: 0.35rem; }
    .loop-badge { display: inline-block; padding: 0.1rem 0.5rem; border-radius: 999px; font-size: 0.78rem; font-weight: 700; background: rgba(15, 23, 42, 0.08); }
    .loop-detail { font-size: 0.92rem; margin-bottom: 0.35rem; }
    .loop-remediation { font-size: 0.9rem; margin-bottom: 0.35rem; }
    .loop-stats { font-size: 0.85rem; opacity: 0.9; }
    a { color: #1D4ED8; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; }
    th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid #E2E8F0; color: #111827; }
    code { background: #F1F5F9; padding: 0.15rem 0.35rem; border-radius: 4px; color: #0F172A; }
  </style>
</head>
<body data-feature-id="pocket-chef-evals">
  <h1>Pocket Chef v0.3.0 — Zero-PII Eval &amp; Calibration Loop</h1>
  <div class="description-callout">
    <strong>What is this dashboard?</strong> This console monitors real-time chef agent evaluations, user feedback, implicit interaction signals, and automatic policy adjustments without persisting any personally identifiable information (Zero-PII). Red-line metrics continuously calibrate coaching directives to ensure safe, helpful culinary guidance.
  </div>

  <p>Policy revision: <strong>${summary.policyRevision}</strong> · Active traces: <strong>${summary.totalTraces}</strong> · Allergen firewall blocks: <strong>${summary.allergenBlocks}</strong></p>
  <p>
    Exports (Zero-PII scrubbed):
    <a href="/api/v1/evals/export?format=jsonl">Download JSONL</a> ·
    <a href="/api/v1/evals/export?format=dataset">Download Dataset JSON</a> ·
    <a href="/api/v1/evals/summary">Summary JSON</a> ·
    <a href="/__feedback/review">Feedback Triage</a> ·
    <a href="/__feedback/health">Loop Health JSON</a>
  </p>

  ${feedbackLoopBanner}

  <div class="grid">
    <div class="card">
      <div class="label">Total Feedback</div>
      <div class="value">${summary.totalFeedback}</div>
      <p class="card-desc">Explicit ratings submitted by home cooks during cooking sessions.</p>
    </div>
    <div class="card">
      <div class="label">Approval Rate</div>
      <div class="value">${approvalPercent}%</div>
      <p class="card-desc">Percentage of thumbs-up responses versus negative feedback.</p>
    </div>
    <div class="card">
      <div class="label">Graduation Acceptance</div>
      <div class="value">${graduationPercent}%</div>
      <p class="card-desc">Rate at which users accept progression to independent execution.</p>
    </div>
    <div class="card">
      <div class="label">p95 Latency</div>
      <div class="value">${summary.sloWindow.p95LatencyMs} ms</div>
      <p class="card-desc">95th-percentile response time target within the current SLO window.</p>
    </div>
  </div>

  <section class="chart-panel" style="margin-bottom: 1.5rem;">
    <h3>Feedback Sentiment Distribution</h3>
    <p style="font-size: 0.88rem; color: #64748B; margin-bottom: 0.75rem;">
      Visual split between positive (${thumbsUpCount}) and negative (${thumbsDownCount}) user ratings across active sessions.
    </p>
    <div class="sentiment-bar" role="progressbar" aria-valuenow="${approvalPercent}" aria-valuemin="0" aria-valuemax="100">
      <div class="sentiment-up" style="width: ${upPct}%;" title="Thumbs Up: ${thumbsUpCount} (${upPct}%)"></div>
      <div class="sentiment-down" style="width: ${downPct}%;" title="Thumbs Down: ${thumbsDownCount} (${downPct}%)"></div>
    </div>
    <div class="sentiment-legend">
      <span>👍 Thumbs Up: ${thumbsUpCount} (${summary.totalFeedback > 0 ? upPct : 0}%)</span>
      <span>👎 Thumbs Down: ${thumbsDownCount} (${summary.totalFeedback > 0 ? downPct : 0}%)</span>
    </div>
  </section>

  <div class="charts-grid">
    <div class="chart-panel">
      <h3>Feedback Breakdown Chart</h3>
      <p style="font-size: 0.85rem; color: #64748B; margin-bottom: 1rem;">Distribution of explicit tags categorized during cook evaluations.</p>
      ${tagChartRows || "<p style='color:#64748B; font-size: 0.9rem;'>No feedback tags collected yet.</p>"}
    </div>
    <div class="chart-panel">
      <h3>Implicit Signals Chart</h3>
      <p style="font-size: 0.85rem; color: #64748B; margin-bottom: 1rem;">Telemetry events such as step confirmations, skips, and tool requests.</p>
      ${signalChartRows || "<p style='color:#64748B; font-size: 0.9rem;'>No implicit signals recorded yet.</p>"}
    </div>
  </div>

  <h2>Active &lt;eval_loop_calibration&gt; Directives</h2>
  <p style="font-size: 0.9rem; color: #64748B;">Dynamic operational policies injected into model turn prompts to correct detected drift:</p>
  <ul>${directiveRows}</ul>

  <h2>Reason Tag Breakdown</h2>
  <table><thead><tr><th>Tag</th><th>Count</th></tr></thead><tbody>${reasonRows || "<tr><td colspan=\"2\">No feedback tags yet</td></tr>"}</tbody></table>

  <h2>Implicit Signals</h2>
  <table><thead><tr><th>Signal</th><th>Count</th></tr></thead><tbody>${signalRows || "<tr><td colspan=\"2\">No signals recorded yet</td></tr>"}</tbody></table>

  <h2>Recent Scrubbed Notes</h2>
  <p style="font-size: 0.9rem; color: #64748B;">User comments sanitized of personal identifying information, names, locations, and sensitive data.</p>
  <ul>${recentNotes || "<li>No comments recorded yet</li>"}</ul>

  <cmp-feedback
    feature-id="pocket-chef-evals"
    endpoint="/__feedback/submit"
    label="Refine Feature"
  ></cmp-feedback>
  <script type="module" src="/cmp-feedback-widget.js"></script>
</body>
</html>`;
  }
}

function extractBatchItems(payload: unknown): unknown[] {
  if (!isPlainObject(payload)) {
    throw new EvalValidationError("Request body must be a JSON object");
  }
  if ("items" in payload) {
    if (!Array.isArray(payload.items)) {
      throw new EvalValidationError("items must be an array");
    }
    if (payload.items.length === 0 || payload.items.length > 100) {
      throw new EvalValidationError("items batch must contain between 1 and 100 entries");
    }
    return payload.items;
  }
  return [payload];
}
