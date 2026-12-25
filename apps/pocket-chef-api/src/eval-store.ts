/**
 * Zero-PII JSONL persistence, `@cmp/observability` telemetry client,
 * synchronous closed-loop `<eval_loop_calibration>`, and self-contained `/evals` dashboard
 * (`REQ-PC-13`).
 */

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  buildDatadogDeepLinks,
  createDatadogLogsExporter,
  createDatadogMetricsExporter,
  createObservabilityClient,
  createOtlpSpanExporter,
  evaluateSloWindow,
  pseudonymizeIdentifier,
  resolveDatadogLogsConfigFromEnv,
  resolveDatadogMetricsConfigFromEnv,
  resolveOtlpConfigFromEnv,
  scrubAttributes,
  scrubHeaders,
  scrubSensitiveText,
  type DatadogDeepLinks,
  type DatadogLogsExporter,
  type DatadogLogsExporterConfig,
  type DatadogMetricsExporter,
  type DatadogMetricsExporterConfig,
  type DatadogPipelineStatus,
  type ErrorReportEntry,
  type LogLevel,
  type ObservabilityAttributes,
  type OtlpExporterConfig,
  type OtlpExportStatus,
  type OtlpSpanExporter,
  type OtlpSpanInput,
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
  type DeviceContext,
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
import {
  evaluateExpertChefConversation,
  type EvaluatedCardText,
  type EvaluatedQuickReply,
  type ExpertChefScorecardResult,
  type RubricDimensionScore,
} from "./domain/chef-rubric.js";
import { detectUnverifiedPerishableAssumptions } from "./domain/pantry-likelihood.js";

const VALID_TAG_SET: ReadonlySet<string> = new Set(VALID_FEEDBACK_TAGS);
const VALID_SIGNAL_SET: ReadonlySet<string> = new Set(VALID_SIGNAL_TYPES);
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXTRA_API_KEY_REGEX =
  /\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{16,}|AQ\.[A-Za-z0-9._-]{20,})\b/g;
const EXPLICIT_TAKEOUT_QUERY_REGEX =
  /\b(takeout|take-out|delivery|order(?:ing)?\s+(?:out|in|food|lunch|dinner|breakfast)|restaurant|restaurants|dining\s+out|eating\s+out|spots?\s+(?:near|for|under))\b/i;

export interface TurnPhaseTimings {
  readonly nlParseMs?: number;
  readonly llmMs?: number;
  readonly firewallMs?: number;
  readonly compileMs?: number;
  readonly repairPasses?: number;
}

export interface DatadogTelemetryStatus {
  readonly site: string;
  readonly service: string;
  readonly env: string;
  readonly traces: DatadogPipelineStatus;
  readonly metrics: DatadogPipelineStatus;
  readonly logs: DatadogPipelineStatus;
  readonly links: DatadogDeepLinks;
}

export interface EvalStoreOptions {
  readonly dataDir?: string | null;
  readonly serviceName?: string;
  readonly otlpConfig?: Partial<OtlpExporterConfig>;
  readonly metricsConfig?: Partial<DatadogMetricsExporterConfig>;
  readonly logsConfig?: Partial<DatadogLogsExporterConfig>;
  readonly ddSite?: string;
  readonly ddEnv?: string;
}

export interface PersonaEvaluationInput {
  readonly personaId: string;
  readonly personaName?: string;
  readonly sessionId: string;
  readonly surface?: string;
  readonly agentMode?: AgentMode | string;
  readonly healthPlatform?: string;
  readonly scorecard?: ExpertChefScorecardResult;
  readonly totalScore?: number;
  readonly maxScore?: number;
  readonly passed?: boolean;
  readonly passedReleaseBar?: boolean;
  readonly minPassingScore?: number;
  readonly hardDisqualifiers?: readonly string[];
  readonly warnings?: readonly string[];
  readonly turnCount?: number;
  readonly dimensions?: readonly RubricDimensionScore[];
  readonly liveLlmRatio?: number;
  readonly unverifiedPerishableHits?: number;
  readonly learnedFactTrajectory?: readonly number[];
  readonly traceId?: string;
  readonly spanId?: string;
}

export interface PersonaEvaluationRecord {
  readonly recordType: "persona_eval";
  readonly personaId: string;
  readonly personaName: string;
  readonly sessionId: string;
  readonly sessionPseudonym: string;
  readonly surface: string;
  readonly agentMode: string;
  readonly healthPlatform: string;
  readonly totalScore: number;
  readonly maxScore: number;
  readonly passed: boolean;
  readonly minPassingScore: number;
  readonly disqualifierCount: number;
  readonly hardDisqualifiers: readonly string[];
  readonly warningsCount: number;
  readonly turnCount?: number;
  readonly liveLlmRatio?: number;
  readonly unverifiedPerishableHits: number;
  readonly learnedFactTrajectory?: readonly number[];
  readonly traceId: string;
  readonly spanId: string;
  readonly timestampIso: string;
}

export interface TraceMemorySummary {
  readonly userTurnCount: number;
  readonly learnedFactCount: number;
  readonly hardAllergens: readonly string[];
  readonly graduatedModules: readonly string[];
  readonly culinaryNoteCount: number;
  readonly cookbookCount?: number;
  readonly blackBookCount?: number;
  readonly supplyChainCount?: number;
  readonly activeNudgeCount?: number;
  readonly knownIngredients?: readonly string[];
  readonly deviceContext?: DeviceContext;
}

export interface TraceRecord {
  readonly recordType: "trace";
  readonly traceId: string;
  readonly spanId?: string;
  readonly turnId: string;
  readonly sessionId: string;
  readonly sessionPseudonym: string;
  readonly inputType: string;
  readonly agentMode: AgentMode;
  readonly fallbackUsed: boolean;
  readonly fallbackReason?: string;
  readonly allergenBlocks: number;
  readonly frameCount: number;
  readonly policyRevision: number;
  readonly latencyMs: number;
  readonly timestampIso: string;
  readonly userInput?: string;
  readonly chefReply?: string;
  readonly renderedComponents?: readonly string[];
  readonly renderedCardTexts?: readonly string[];
  readonly renderedCards?: readonly EvaluatedCardText[];
  readonly quickReplyLabels?: readonly string[];
  readonly quickReplies?: readonly EvaluatedQuickReply[];
  readonly diningSpotCount?: number;
  readonly choiceDeckItemCount?: number;
  readonly activeDirectives?: readonly string[];
  readonly memorySummary?: TraceMemorySummary;
  readonly phaseTimings?: TurnPhaseTimings;
}

export interface SessionReplaySummary {
  readonly sessionId: string;
  readonly sessionPseudonym: string;
  readonly turnCount: number;
  readonly fallbackCount: number;
  readonly feedbackCount: number;
  readonly thumbsUp: number;
  readonly thumbsDown: number;
  readonly lastAgentMode: AgentMode;
  readonly lastActivityIso: string;
  readonly latestUserInput?: string;
}

export interface SessionReplayDetail {
  readonly sessionId: string;
  readonly sessionPseudonym: string;
  readonly traces: readonly TraceRecord[];
  readonly feedback: readonly StoredFeedbackRecord[];
  readonly signals: readonly StoredSignalRecord[];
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
  readonly otlp: OtlpExportStatus;
  readonly datadog: DatadogTelemetryStatus;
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

export class EvalStore {
  private readonly dataDir: string | null;
  private readonly obs: ZeroPiiObservabilityClient;
  private readonly otlp: OtlpSpanExporter;
  private readonly ddMetrics: DatadogMetricsExporter;
  private readonly ddLogs: DatadogLogsExporter;
  private readonly ddSite: string;
  private readonly ddService: string;
  private readonly ddEnv: string;
  private readonly pendingExports = new Set<Promise<unknown>>();
  private readonly logs: StructuredLogEntry[] = [];
  private readonly errors: ErrorReportEntry[] = [];
  private readonly metrics: RedMetricSample[] = [];
  private readonly feedback: StoredFeedbackRecord[] = [];
  private readonly signals: StoredSignalRecord[] = [];
  private readonly traces: TraceRecord[] = [];
  private readonly personaEvaluations: PersonaEvaluationRecord[] = [];
  private readonly seenFeedbackIds = new Set<string>();
  private readonly seenSignalIds = new Set<string>();
  private activePolicy: AgentBehaviorPolicy = createDefaultBehaviorPolicy();
  private allergenBlocks = 0;

  constructor(options?: EvalStoreOptions) {
    this.dataDir = options?.dataDir === undefined ? ".pocket-chef-data" : options.dataDir;
    const serviceName = options?.serviceName ?? "@cmp/pocket-chef-api";
    const envOtlp = resolveOtlpConfigFromEnv({
      serviceName: "pocket-chef-api",
      serviceVersion: "0.3.0",
    });
    this.ddService = options?.otlpConfig?.serviceName ?? envOtlp.serviceName;
    this.ddEnv =
      options?.ddEnv ??
      options?.otlpConfig?.deploymentEnv ??
      envOtlp.deploymentEnv ??
      "development";
    this.ddSite = (options?.ddSite ?? process.env.DD_SITE ?? "datadoghq.com")
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "")
      .trim() || "datadoghq.com";

    this.otlp = createOtlpSpanExporter({
      ...envOtlp,
      ...options?.otlpConfig,
      serviceName: this.ddService,
      deploymentEnv: this.ddEnv,
    });

    const envMetrics = resolveDatadogMetricsConfigFromEnv({
      serviceName: this.ddService,
      serviceVersion: "0.3.0",
      deploymentEnv: this.ddEnv,
    });
    this.ddMetrics = createDatadogMetricsExporter({
      ...envMetrics,
      ...options?.metricsConfig,
      serviceName: options?.metricsConfig?.serviceName ?? this.ddService,
      deploymentEnv: options?.metricsConfig?.deploymentEnv ?? this.ddEnv,
    });

    const envLogs = resolveDatadogLogsConfigFromEnv({
      serviceName: this.ddService,
      serviceVersion: "0.3.0",
      deploymentEnv: this.ddEnv,
      ddSource: "nodejs",
    });
    this.ddLogs = createDatadogLogsExporter({
      ...envLogs,
      ...options?.logsConfig,
      serviceName: options?.logsConfig?.serviceName ?? this.ddService,
      deploymentEnv: options?.logsConfig?.deploymentEnv ?? this.ddEnv,
    });

    this.obs = createObservabilityClient({
      service: serviceName,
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

  private trackExport(promise: Promise<unknown>): void {
    this.pendingExports.add(promise);
    void promise.finally(() => {
      this.pendingExports.delete(promise);
    });
  }

  async flushTelemetry(): Promise<void> {
    if (this.pendingExports.size === 0) return;
    await Promise.allSettled([...this.pendingExports]);
  }

  private ensureTraceId(raw?: string): string {
    if (raw && /^[0-9a-f]{32}$/i.test(raw) && !/^0+$/.test(raw)) {
      return raw.toLowerCase();
    }
    return randomBytes(16).toString("hex");
  }

  private ensureSpanId(raw?: string): string {
    if (raw && /^[0-9a-f]{16}$/i.test(raw) && !/^0+$/.test(raw)) {
      return raw.toLowerCase();
    }
    return randomBytes(8).toString("hex");
  }

  private findTraceForSessionTurn(sessionId: string, turnId?: string): TraceRecord | undefined {
    for (let i = this.traces.length - 1; i >= 0; i -= 1) {
      const tr = this.traces[i];
      if (!tr) continue;
      if (tr.sessionId === sessionId && (!turnId || tr.turnId === turnId)) {
        return tr;
      }
    }
    if (turnId) {
      for (let i = this.traces.length - 1; i >= 0; i -= 1) {
        const tr = this.traces[i];
        if (tr && tr.sessionId === sessionId) {
          return tr;
        }
      }
    }
    return undefined;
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

  recordTrace(input: {
    traceId: string;
    spanId?: string;
    turnId: string;
    sessionId: string;
    inputType: string;
    agentMode: AgentMode;
    fallbackUsed: boolean;
    fallbackReason?: string;
    allergenBlocks: number;
    frameCount: number;
    policyRevision: number;
    latencyMs: number;
    userInput?: string;
    chefReply?: string;
    renderedComponents?: readonly string[];
    renderedCardTexts?: readonly string[];
    renderedCards?: readonly EvaluatedCardText[];
    quickReplyLabels?: readonly string[];
    quickReplies?: readonly EvaluatedQuickReply[];
    diningSpotCount?: number;
    choiceDeckItemCount?: number;
    activeDirectives?: readonly string[];
    memorySummary?: TraceMemorySummary;
    phaseTimings?: TurnPhaseTimings;
  }): TraceRecord {
    const { sessionId, sessionPseudonym } = sanitizeSessionRef(input.sessionId);
    const latencyMs = Math.max(0, Math.round(input.latencyMs));
    const endTimeMs = Date.now();
    const startTimeMs = Math.max(0, endTimeMs - latencyMs);
    const rootTraceId = this.ensureTraceId(input.traceId);
    const rootSpanId = this.ensureSpanId(input.spanId);
    const sanitizedPhaseTimings: TurnPhaseTimings | undefined = input.phaseTimings
      ? {
          ...(typeof input.phaseTimings.nlParseMs === "number" &&
          Number.isFinite(input.phaseTimings.nlParseMs)
            ? { nlParseMs: Math.max(0, Math.round(input.phaseTimings.nlParseMs)) }
            : {}),
          ...(typeof input.phaseTimings.llmMs === "number" &&
          Number.isFinite(input.phaseTimings.llmMs)
            ? { llmMs: Math.max(0, Math.round(input.phaseTimings.llmMs)) }
            : {}),
          ...(typeof input.phaseTimings.firewallMs === "number" &&
          Number.isFinite(input.phaseTimings.firewallMs)
            ? { firewallMs: Math.max(0, Math.round(input.phaseTimings.firewallMs)) }
            : {}),
          ...(typeof input.phaseTimings.compileMs === "number" &&
          Number.isFinite(input.phaseTimings.compileMs)
            ? { compileMs: Math.max(0, Math.round(input.phaseTimings.compileMs)) }
            : {}),
          ...(typeof input.phaseTimings.repairPasses === "number" &&
          Number.isFinite(input.phaseTimings.repairPasses)
            ? { repairPasses: Math.max(0, Math.trunc(input.phaseTimings.repairPasses)) }
            : {}),
        }
      : undefined;
    const hasPhaseTimings =
      sanitizedPhaseTimings !== undefined &&
      Object.keys(sanitizedPhaseTimings).length > 0;
    const scrubbedInput =
      typeof input.userInput === "string" && input.userInput.trim()
        ? scrubEvalText(input.userInput.trim()).slice(0, 600)
        : undefined;
    const scrubbedReply =
      typeof input.chefReply === "string" && input.chefReply.trim()
        ? scrubEvalText(input.chefReply.trim()).slice(0, 1200)
        : undefined;
    const scrubbedFallbackReason =
      typeof input.fallbackReason === "string" && input.fallbackReason.trim()
        ? scrubEvalText(input.fallbackReason.trim()).slice(0, 240)
        : undefined;
    const renderedComponents = input.renderedComponents?.length
      ? [...input.renderedComponents]
      : undefined;
    const renderedCardTexts = input.renderedCardTexts?.length
      ? input.renderedCardTexts
          .map((t) => scrubEvalText(t).trim().slice(0, 600))
          .filter((t) => t.length > 0)
      : undefined;
    const renderedCards = input.renderedCards?.length
      ? input.renderedCards
          .map((c) => ({
            ...(c.component ? { component: scrubEvalText(c.component) } : {}),
            ...(c.field ? { field: scrubEvalText(c.field) } : {}),
            text: scrubEvalText(c.text).trim().slice(0, 600),
          }))
          .filter((c) => c.text.length > 0)
      : undefined;
    const quickReplyLabels = input.quickReplyLabels?.length
      ? input.quickReplyLabels
          .map((l) => scrubEvalText(l).trim().slice(0, 120))
          .filter((l) => l.length > 0)
      : undefined;
    const quickReplies = input.quickReplies?.length
      ? input.quickReplies
          .map((q) => ({
            label: scrubEvalText(q.label).trim().slice(0, 120),
            ...(q.payload
              ? { payload: scrubEvalText(q.payload).trim().slice(0, 240) }
              : {}),
            ...(q.nudgeKind ? { nudgeKind: scrubEvalText(q.nudgeKind).trim() } : {}),
          }))
          .filter((q) => q.label.length > 0)
      : undefined;
    const diningSpotCount =
      typeof input.diningSpotCount === "number" &&
      Number.isFinite(input.diningSpotCount) &&
      input.diningSpotCount > 0
        ? Math.trunc(input.diningSpotCount)
        : undefined;
    const choiceDeckItemCount =
      typeof input.choiceDeckItemCount === "number" &&
      Number.isFinite(input.choiceDeckItemCount) &&
      input.choiceDeckItemCount > 0
        ? Math.trunc(input.choiceDeckItemCount)
        : undefined;
    const activeDirectives = input.activeDirectives?.length
      ? [...input.activeDirectives]
      : undefined;
    const scrubbedMemorySummary: TraceMemorySummary | undefined = input.memorySummary
      ? {
          userTurnCount: input.memorySummary.userTurnCount,
          learnedFactCount: input.memorySummary.learnedFactCount,
          hardAllergens: [...input.memorySummary.hardAllergens],
          graduatedModules: [...input.memorySummary.graduatedModules],
          culinaryNoteCount: input.memorySummary.culinaryNoteCount,
          ...(typeof input.memorySummary.cookbookCount === "number"
            ? { cookbookCount: Math.max(0, Math.trunc(input.memorySummary.cookbookCount)) }
            : {}),
          ...(typeof input.memorySummary.blackBookCount === "number"
            ? { blackBookCount: Math.max(0, Math.trunc(input.memorySummary.blackBookCount)) }
            : {}),
          ...(typeof input.memorySummary.supplyChainCount === "number"
            ? { supplyChainCount: Math.max(0, Math.trunc(input.memorySummary.supplyChainCount)) }
            : {}),
          ...(typeof input.memorySummary.activeNudgeCount === "number"
            ? { activeNudgeCount: Math.max(0, Math.trunc(input.memorySummary.activeNudgeCount)) }
            : {}),
          ...(input.memorySummary.knownIngredients
            ? {
                knownIngredients: input.memorySummary.knownIngredients
                  .map((item) => scrubEvalText(item).trim())
                  .filter((item) => item.length > 0),
              }
            : {}),
          ...(input.memorySummary.deviceContext
            ? {
                deviceContext: {
                  ...input.memorySummary.deviceContext,
                  healthGoalSummary:
                    typeof input.memorySummary.deviceContext.healthGoalSummary ===
                      "string" &&
                    input.memorySummary.deviceContext.healthGoalSummary.trim()
                      ? scrubEvalText(
                          input.memorySummary.deviceContext.healthGoalSummary.trim(),
                        ).slice(0, 160)
                      : input.memorySummary.deviceContext.healthGoalSummary ?? null,
                },
              }
            : {}),
        }
      : undefined;

    const trace: TraceRecord = {
      recordType: "trace",
      traceId: rootTraceId,
      spanId: rootSpanId,
      turnId: scrubEvalText(input.turnId),
      sessionId,
      sessionPseudonym,
      inputType: input.inputType,
      agentMode: input.agentMode,
      fallbackUsed: input.fallbackUsed,
      ...(scrubbedFallbackReason ? { fallbackReason: scrubbedFallbackReason } : {}),
      allergenBlocks: input.allergenBlocks,
      frameCount: input.frameCount,
      policyRevision: input.policyRevision,
      latencyMs,
      timestampIso: new Date(endTimeMs).toISOString(),
      ...(scrubbedInput ? { userInput: scrubbedInput } : {}),
      ...(scrubbedReply ? { chefReply: scrubbedReply } : {}),
      ...(renderedComponents ? { renderedComponents } : {}),
      ...(renderedCardTexts && renderedCardTexts.length > 0
        ? { renderedCardTexts }
        : {}),
      ...(renderedCards && renderedCards.length > 0 ? { renderedCards } : {}),
      ...(quickReplyLabels && quickReplyLabels.length > 0
        ? { quickReplyLabels }
        : {}),
      ...(quickReplies && quickReplies.length > 0 ? { quickReplies } : {}),
      ...(diningSpotCount !== undefined ? { diningSpotCount } : {}),
      ...(choiceDeckItemCount !== undefined ? { choiceDeckItemCount } : {}),
      ...(activeDirectives ? { activeDirectives } : {}),
      ...(scrubbedMemorySummary ? { memorySummary: scrubbedMemorySummary } : {}),
      ...(hasPhaseTimings ? { phaseTimings: sanitizedPhaseTimings } : {}),
    };
    this.traces.push(trace);
    this.appendJsonl("traces.jsonl", [trace]);

    const surface = scrubbedMemorySummary?.deviceContext?.surface ?? "web";
    const healthPlatform = scrubbedMemorySummary?.deviceContext?.healthPlatform ?? "none";
    const healthConnected = Boolean(scrubbedMemorySummary?.deviceContext?.healthConnected);
    const learnedFactCount = scrubbedMemorySummary?.learnedFactCount ?? 0;

    let unverifiedPerishables = 0;
    if (
      trace.inputType === "message" &&
      !(scrubbedInput && EXPLICIT_TAKEOUT_QUERY_REGEX.test(scrubbedInput))
    ) {
      const combinedReplyText = [
        scrubbedReply ?? "",
        ...(renderedCardTexts ?? []),
      ]
        .filter(Boolean)
        .join("\n");
      if (combinedReplyText) {
        const report = detectUnverifiedPerishableAssumptions(
          combinedReplyText,
          scrubbedMemorySummary?.knownIngredients ?? [],
        );
        unverifiedPerishables = report.unverifiedItems.length;
      }
    }

    const spansToExport: OtlpSpanInput[] = [
      {
        traceId: rootTraceId,
        spanId: rootSpanId,
        name: "pocket_chef.turn",
        kind: 2,
        startTimeMs,
        endTimeMs,
        statusCode: trace.fallbackUsed ? "ERROR" : "OK",
        ...(scrubbedFallbackReason ? { statusMessage: scrubbedFallbackReason } : {}),
        attributes: {
          "gen_ai.system": trace.agentMode,
          "gen_ai.operation.name": "chat",
          ...(scrubbedInput ? { "gen_ai.prompt": scrubbedInput } : {}),
          ...(scrubbedReply ? { "gen_ai.completion": scrubbedReply } : {}),
          "pocket_chef.session_pseudonym": sessionPseudonym,
          "pocket_chef.turn_id": trace.turnId,
          "pocket_chef.input_type": trace.inputType,
          "pocket_chef.agent_mode": trace.agentMode,
          "pocket_chef.fallback_used": trace.fallbackUsed,
          ...(scrubbedFallbackReason
            ? { "pocket_chef.fallback_reason": scrubbedFallbackReason }
            : {}),
          "pocket_chef.allergen_blocks": trace.allergenBlocks,
          "pocket_chef.frame_count": trace.frameCount,
          "pocket_chef.policy_revision": trace.policyRevision,
          "pocket_chef.surface": surface,
          "pocket_chef.health_platform": healthPlatform,
          "pocket_chef.health_connected": healthConnected,
          "pocket_chef.unverified_perishables": unverifiedPerishables,
          ...(renderedComponents
            ? { "pocket_chef.rendered_components": renderedComponents.join(",") }
            : {}),
          ...(activeDirectives
            ? { "pocket_chef.active_directives": activeDirectives.join(",") }
            : {}),
          ...(scrubbedMemorySummary
            ? {
                "pocket_chef.user_turn_count": scrubbedMemorySummary.userTurnCount,
                "pocket_chef.learned_fact_count": learnedFactCount,
                "pocket_chef.graduated_modules":
                  scrubbedMemorySummary.graduatedModules.join(","),
                ...(scrubbedMemorySummary.cookbookCount !== undefined
                  ? { "pocket_chef.food_picture.cookbook_count": scrubbedMemorySummary.cookbookCount }
                  : {}),
                ...(scrubbedMemorySummary.blackBookCount !== undefined
                  ? { "pocket_chef.food_picture.black_book_count": scrubbedMemorySummary.blackBookCount }
                  : {}),
                ...(scrubbedMemorySummary.supplyChainCount !== undefined
                  ? { "pocket_chef.food_picture.supply_chain_count": scrubbedMemorySummary.supplyChainCount }
                  : {}),
                ...(scrubbedMemorySummary.activeNudgeCount !== undefined
                  ? { "pocket_chef.food_picture.active_nudge_count": scrubbedMemorySummary.activeNudgeCount }
                  : {}),
              }
            : {}),
          ...(sanitizedPhaseTimings?.nlParseMs !== undefined
            ? { "pocket_chef.phase.nl_parse_ms": sanitizedPhaseTimings.nlParseMs }
            : {}),
          ...(sanitizedPhaseTimings?.llmMs !== undefined
            ? { "pocket_chef.phase.llm_ms": sanitizedPhaseTimings.llmMs }
            : {}),
          ...(sanitizedPhaseTimings?.firewallMs !== undefined
            ? { "pocket_chef.phase.firewall_ms": sanitizedPhaseTimings.firewallMs }
            : {}),
          ...(sanitizedPhaseTimings?.compileMs !== undefined
            ? { "pocket_chef.phase.compile_ms": sanitizedPhaseTimings.compileMs }
            : {}),
          ...(sanitizedPhaseTimings?.repairPasses !== undefined
            ? { "pocket_chef.repair_passes": sanitizedPhaseTimings.repairPasses }
            : {}),
        },
      },
    ];

    if (hasPhaseTimings && sanitizedPhaseTimings) {
      let cursor = startTimeMs;
      const pushChildSpan = (
        name: string,
        durationMs: number | undefined,
        kind: 1 | 3,
        attributes: Record<string, unknown>,
        statusCode: "OK" | "ERROR" = "OK",
      ): void => {
        if (durationMs === undefined) return;
        const childStart = Math.min(cursor, endTimeMs);
        const childEnd = Math.min(endTimeMs, childStart + Math.max(0, durationMs));
        cursor = childEnd;
        spansToExport.push({
          traceId: rootTraceId,
          spanId: this.ensureSpanId(),
          parentSpanId: rootSpanId,
          name,
          kind,
          startTimeMs: childStart,
          endTimeMs: childEnd,
          statusCode,
          attributes: {
            "pocket_chef.turn_id": trace.turnId,
            "pocket_chef.session_pseudonym": sessionPseudonym,
            "pocket_chef.surface": surface,
            "pocket_chef.duration_ms": durationMs,
            ...attributes,
          },
        });
      };

      pushChildSpan("pocket_chef.nl_parse", sanitizedPhaseTimings.nlParseMs, 1, {
        "pocket_chef.input_type": trace.inputType,
        "pocket_chef.learned_fact_count": learnedFactCount,
      });
      pushChildSpan(
        "pocket_chef.llm.generate",
        sanitizedPhaseTimings.llmMs,
        3,
        {
          "gen_ai.system": trace.agentMode,
          "pocket_chef.fallback_used": trace.fallbackUsed,
          ...(sanitizedPhaseTimings.repairPasses !== undefined
            ? { "pocket_chef.repair_passes": sanitizedPhaseTimings.repairPasses }
            : {}),
        },
        trace.fallbackUsed ? "ERROR" : "OK",
      );
      pushChildSpan(
        "pocket_chef.allergen_firewall",
        sanitizedPhaseTimings.firewallMs,
        1,
        {
          "pocket_chef.allergen_blocks": trace.allergenBlocks,
          "pocket_chef.hard_allergen_count":
            scrubbedMemorySummary?.hardAllergens.length ?? 0,
        },
        trace.allergenBlocks > 0 ? "ERROR" : "OK",
      );
      pushChildSpan("pocket_chef.a2ui.compile", sanitizedPhaseTimings.compileMs, 1, {
        "pocket_chef.frame_count": trace.frameCount,
        ...(renderedComponents
          ? { "pocket_chef.rendered_components": renderedComponents.join(",") }
          : {}),
      });
    }

    if (this.otlp.enabled) {
      this.trackExport(this.otlp.exportSpans(spansToExport));
    }

    const turnTags = {
      surface,
      agent_mode: trace.agentMode,
      health_platform: healthPlatform,
      input_type: trace.inputType,
    };
    const timestampSec = Math.floor(endTimeMs / 1000);
    if (this.ddMetrics.enabled) {
      this.trackExport(
        this.ddMetrics.exportMetrics([
          {
            name: "pocket_chef.turn.latency_ms",
            value: latencyMs,
            type: "gauge",
            timestampSec,
            unit: "millisecond",
            tags: turnTags,
          },
          {
            name: "pocket_chef.turn.count",
            value: 1,
            type: "count",
            timestampSec,
            tags: turnTags,
          },
          {
            name: "pocket_chef.turn.fallback",
            value: trace.fallbackUsed ? 1 : 0,
            type: "count",
            timestampSec,
            tags: turnTags,
          },
          {
            name: "pocket_chef.allergen.blocks",
            value: trace.allergenBlocks,
            type: "count",
            timestampSec,
            tags: turnTags,
          },
          {
            name: "pocket_chef.pantry.unverified_perishables",
            value: unverifiedPerishables,
            type: "gauge",
            timestampSec,
            tags: turnTags,
          },
          {
            name: "pocket_chef.memory.learned_facts",
            value: learnedFactCount,
            type: "gauge",
            timestampSec,
            tags: turnTags,
          },
        ]),
      );
    }

    if (this.ddLogs.enabled) {
      this.trackExport(
        this.ddLogs.exportLogs([
          {
            level: trace.fallbackUsed ? "warn" : "info",
            event: "pocket_chef.turn",
            message: `Pocket Chef turn ${trace.turnId} (${trace.agentMode}, ${latencyMs}ms${trace.fallbackUsed ? ", fallback" : ""})`,
            traceId: rootTraceId,
            spanId: rootSpanId,
            timestampIso: trace.timestampIso,
            tags: turnTags,
            attributes: {
              turnId: trace.turnId,
              sessionPseudonym,
              surface,
              agentMode: trace.agentMode,
              inputType: trace.inputType,
              healthPlatform,
              healthConnected,
              latencyMs,
              frameCount: trace.frameCount,
              allergenBlocks: trace.allergenBlocks,
              fallbackUsed: trace.fallbackUsed,
              unverifiedPerishables,
              learnedFactCount,
              ...(scrubbedInput ? { userInput: scrubbedInput } : {}),
              ...(scrubbedReply ? { chefReply: scrubbedReply } : {}),
              ...(renderedComponents
                ? { renderedComponents: renderedComponents.join(",") }
                : {}),
              ...(scrubbedFallbackReason
                ? { fallbackReason: scrubbedFallbackReason }
                : {}),
              ...(sanitizedPhaseTimings?.nlParseMs !== undefined
                ? { nlParseMs: sanitizedPhaseTimings.nlParseMs }
                : {}),
              ...(sanitizedPhaseTimings?.llmMs !== undefined
                ? { llmMs: sanitizedPhaseTimings.llmMs }
                : {}),
              ...(sanitizedPhaseTimings?.firewallMs !== undefined
                ? { firewallMs: sanitizedPhaseTimings.firewallMs }
                : {}),
              ...(sanitizedPhaseTimings?.compileMs !== undefined
                ? { compileMs: sanitizedPhaseTimings.compileMs }
                : {}),
              ...(sanitizedPhaseTimings?.repairPasses !== undefined
                ? { repairPasses: sanitizedPhaseTimings.repairPasses }
                : {}),
            },
          },
        ]),
      );
    }

    return trace;
  }

  getOtlpStatus(): OtlpExportStatus {
    return this.otlp.getStatus();
  }

  getDatadogStatus(): DatadogTelemetryStatus {
    const otlpStatus = this.otlp.getStatus();
    return {
      site: this.ddSite,
      service: this.ddService,
      env: this.ddEnv,
      traces: {
        enabled: otlpStatus.enabled,
        destination: otlpStatus.destination,
        endpointHost: otlpStatus.endpointHost,
        exported: otlpStatus.exportedSpans,
        failed: otlpStatus.failedSpans,
        lastError: otlpStatus.lastError,
      },
      metrics: this.ddMetrics.getStatus(),
      logs: this.ddLogs.getStatus(),
      links: buildDatadogDeepLinks(this.ddSite, this.ddService),
    };
  }

  recordPersonaEvaluation(input: PersonaEvaluationInput): PersonaEvaluationRecord {
    const personaId =
      typeof input.personaId === "string" ? scrubEvalText(input.personaId.trim()) : "";
    const rawSessionId =
      typeof input.sessionId === "string" ? input.sessionId.trim() : "";
    if (!personaId || !rawSessionId) {
      throw new EvalValidationError("persona evaluation requires personaId and sessionId");
    }

    const totalScoreRaw = input.scorecard?.totalScore ?? input.totalScore;
    if (typeof totalScoreRaw !== "number" || !Number.isFinite(totalScoreRaw)) {
      throw new EvalValidationError(
        "persona evaluation requires numeric totalScore or scorecard.totalScore",
      );
    }

    const { sessionId, sessionPseudonym } = sanitizeSessionRef(rawSessionId);
    const linkedTrace = this.findTraceForSessionTurn(sessionId);
    const traceId = this.ensureTraceId(input.traceId ?? linkedTrace?.traceId);
    const spanId = this.ensureSpanId(input.spanId);
    const nowMs = Date.now();
    const timestampIso = new Date(nowMs).toISOString();

    const personaName = scrubEvalText(
      (input.personaName?.trim() || personaId).slice(0, 120),
    );
    const surface = scrubEvalText(
      (
        input.surface?.trim() ||
        linkedTrace?.memorySummary?.deviceContext?.surface ||
        "web"
      ).toLowerCase(),
    );
    const agentMode = scrubEvalText(
      String(input.agentMode ?? linkedTrace?.agentMode ?? "gemini"),
    );
    const healthPlatform = scrubEvalText(
      (
        input.healthPlatform?.trim() ||
        linkedTrace?.memorySummary?.deviceContext?.healthPlatform ||
        "none"
      ).toLowerCase(),
    );
    const totalScore = Math.max(0, Math.min(100, Math.round(totalScoreRaw)));
    const maxScore =
      typeof (input.scorecard?.maxScore ?? input.maxScore) === "number"
        ? Math.max(1, Math.round(input.scorecard?.maxScore ?? input.maxScore ?? 100))
        : 100;
    const hardDisqualifiers = (
      input.scorecard?.hardDisqualifiers ??
      input.hardDisqualifiers ??
      []
    ).map((dq) => scrubEvalText(String(dq)).slice(0, 240));
    const warnings = (input.scorecard?.warnings ?? input.warnings ?? []).map((w) =>
      scrubEvalText(String(w)).slice(0, 240),
    );
    const minPassingScore =
      typeof input.minPassingScore === "number" && Number.isFinite(input.minPassingScore)
        ? Math.max(0, Math.min(100, Math.round(input.minPassingScore)))
        : 80;
    const passed =
      typeof input.passed === "boolean"
        ? input.passed
        : typeof input.passedReleaseBar === "boolean"
          ? input.passedReleaseBar
          : typeof input.scorecard?.passedReleaseBar === "boolean"
            ? input.scorecard.passedReleaseBar
            : hardDisqualifiers.length === 0 && totalScore >= minPassingScore;
    const liveLlmRatio = input.scorecard?.liveLlmRatio ?? input.liveLlmRatio;
    const unverifiedPerishableHits =
      input.scorecard?.metrics.unverifiedPerishableHits ??
      input.unverifiedPerishableHits ??
      0;

    const record: PersonaEvaluationRecord = {
      recordType: "persona_eval",
      personaId,
      personaName,
      sessionId,
      sessionPseudonym,
      surface,
      agentMode,
      healthPlatform,
      totalScore,
      maxScore,
      passed,
      minPassingScore,
      disqualifierCount: hardDisqualifiers.length,
      hardDisqualifiers,
      warningsCount: warnings.length,
      ...(typeof input.turnCount === "number" && Number.isFinite(input.turnCount)
        ? { turnCount: Math.max(0, Math.trunc(input.turnCount)) }
        : {}),
      ...(typeof liveLlmRatio === "number" && Number.isFinite(liveLlmRatio)
        ? { liveLlmRatio }
        : {}),
      unverifiedPerishableHits,
      ...(Array.isArray(input.learnedFactTrajectory)
        ? {
            learnedFactTrajectory: input.learnedFactTrajectory
              .filter((n): n is number => typeof n === "number" && Number.isFinite(n))
              .map((n) => Math.max(0, Math.trunc(n))),
          }
        : {}),
      traceId,
      spanId,
      timestampIso,
    };

    this.personaEvaluations.push(record);
    this.appendJsonl("persona-evals.jsonl", [record]);

    const evalTags = {
      persona_id: personaId,
      surface,
      agent_mode: agentMode,
      health_platform: healthPlatform,
      passed: passed ? "true" : "false",
    };

    const dimensionAttrs: Record<string, number> = {};
    const dims = input.scorecard?.dimensions ?? input.dimensions ?? [];
    for (const dim of dims) {
      if (dim?.id && typeof dim.score === "number" && Number.isFinite(dim.score)) {
        dimensionAttrs[`pocket_chef.eval.dim.${dim.id}`] = dim.score;
      }
    }

    if (this.otlp.enabled) {
      this.trackExport(
        this.otlp.exportSpans([
          {
            traceId,
            spanId,
            name: "pocket_chef.eval.persona",
            kind: 1,
            startTimeMs: nowMs,
            endTimeMs: nowMs + 1,
            statusCode: passed ? "OK" : "ERROR",
            ...(hardDisqualifiers.length > 0
              ? { statusMessage: hardDisqualifiers[0] }
              : {}),
            attributes: {
              "pocket_chef.eval.persona_id": personaId,
              "pocket_chef.eval.persona_name": personaName,
              "pocket_chef.eval.score_100": totalScore,
              "pocket_chef.eval.max_score": maxScore,
              "pocket_chef.eval.passed": passed,
              "pocket_chef.eval.min_passing_score": minPassingScore,
              "pocket_chef.eval.disqualifiers": hardDisqualifiers.length,
              "pocket_chef.eval.warnings": warnings.length,
              "pocket_chef.eval.unverified_perishables": unverifiedPerishableHits,
              "pocket_chef.surface": surface,
              "pocket_chef.agent_mode": agentMode,
              "pocket_chef.health_platform": healthPlatform,
              "pocket_chef.session_pseudonym": sessionPseudonym,
              ...(typeof liveLlmRatio === "number"
                ? { "pocket_chef.eval.live_llm_ratio": liveLlmRatio }
                : {}),
              ...dimensionAttrs,
            },
          },
        ]),
      );
    }

    const timestampSec = Math.floor(nowMs / 1000);
    if (this.ddMetrics.enabled) {
      this.trackExport(
        this.ddMetrics.exportMetrics([
          {
            name: "pocket_chef.eval.score_100",
            value: totalScore,
            type: "gauge",
            timestampSec,
            tags: evalTags,
          },
          {
            name: "pocket_chef.eval.disqualifiers",
            value: hardDisqualifiers.length,
            type: "gauge",
            timestampSec,
            tags: evalTags,
          },
        ]),
      );
    }

    if (this.ddLogs.enabled) {
      this.trackExport(
        this.ddLogs.exportLogs([
          {
            level: passed ? "info" : "warn",
            event: "pocket_chef.eval.persona",
            message: `Persona eval ${personaId}: ${totalScore}/${maxScore} (${passed ? "PASS" : "FAIL"}, ${hardDisqualifiers.length} disqualifiers)`,
            traceId,
            spanId,
            timestampIso,
            tags: evalTags,
            attributes: {
              personaId,
              personaName,
              sessionPseudonym,
              surface,
              agentMode,
              healthPlatform,
              totalScore,
              maxScore,
              passed,
              minPassingScore,
              disqualifierCount: hardDisqualifiers.length,
              ...(hardDisqualifiers.length > 0
                ? { hardDisqualifiers: hardDisqualifiers.join(" | ") }
                : {}),
              warningsCount: warnings.length,
              unverifiedPerishableHits,
              ...(typeof liveLlmRatio === "number" ? { liveLlmRatio } : {}),
              ...(record.learnedFactTrajectory
                ? { learnedFactTrajectory: record.learnedFactTrajectory.join("->") }
                : {}),
            },
          },
        ]),
      );
    }

    return record;
  }

  listSessions(): SessionReplaySummary[] {
    const bySession = new Map<
      string,
      {
        sessionId: string;
        sessionPseudonym: string;
        traces: TraceRecord[];
        feedback: StoredFeedbackRecord[];
      }
    >();

    for (const tr of this.traces) {
      let bucket = bySession.get(tr.sessionId);
      if (!bucket) {
        bucket = {
          sessionId: tr.sessionId,
          sessionPseudonym: tr.sessionPseudonym,
          traces: [],
          feedback: [],
        };
        bySession.set(tr.sessionId, bucket);
      }
      bucket.traces.push(tr);
    }

    for (const fb of this.feedback) {
      const bucket = bySession.get(fb.sessionId);
      if (bucket) {
        bucket.feedback.push(fb);
      }
    }

    const summaries: SessionReplaySummary[] = [];
    for (const bucket of bySession.values()) {
      const lastTrace = bucket.traces[bucket.traces.length - 1];
      if (!lastTrace) continue;
      let latestUserInput: string | undefined;
      for (let i = bucket.traces.length - 1; i >= 0; i -= 1) {
        const candidate = bucket.traces[i]?.userInput;
        if (candidate) {
          latestUserInput = candidate;
          break;
        }
      }
      summaries.push({
        sessionId: bucket.sessionId,
        sessionPseudonym: bucket.sessionPseudonym,
        turnCount: bucket.traces.length,
        fallbackCount: bucket.traces.filter((t) => t.fallbackUsed).length,
        feedbackCount: bucket.feedback.length,
        thumbsUp: bucket.feedback.filter((f) => f.rating === "up").length,
        thumbsDown: bucket.feedback.filter((f) => f.rating === "down").length,
        lastAgentMode: lastTrace.agentMode,
        lastActivityIso: lastTrace.timestampIso,
        ...(latestUserInput ? { latestUserInput } : {}),
      });
    }

    return summaries.sort((a, b) =>
      b.lastActivityIso.localeCompare(a.lastActivityIso),
    );
  }

  getSessionReplay(rawSessionId: string): SessionReplayDetail | null {
    const { sessionId, sessionPseudonym } = sanitizeSessionRef(rawSessionId);
    const traces = this.traces.filter(
      (t) => t.sessionId === sessionId || t.sessionId === rawSessionId,
    );
    const feedback = this.feedback.filter(
      (f) => f.sessionId === sessionId || f.sessionId === rawSessionId,
    );
    const signals = this.signals.filter(
      (s) => s.sessionId === sessionId || s.sessionId === rawSessionId,
    );
    if (traces.length === 0 && feedback.length === 0 && signals.length === 0) {
      return null;
    }
    return {
      sessionId: traces[0]?.sessionId ?? feedback[0]?.sessionId ?? sessionId,
      sessionPseudonym:
        traces[0]?.sessionPseudonym ??
        feedback[0]?.sessionPseudonym ??
        sessionPseudonym,
      traces,
      feedback,
      signals,
    };
  }

  evaluateSessionScorecard(rawSessionId: string): ExpertChefScorecardResult | null {
    const replay = this.getSessionReplay(rawSessionId);
    if (!replay) return null;
    const messageTraces = replay.traces.filter(
      (t) => t.inputType === "message" && Boolean(t.chefReply),
    );
    const actionTraces = replay.traces.filter(
      (t) => t.inputType === "action" && Boolean(t.chefReply),
    );
    const targetTraces =
      messageTraces.length > 0 ? messageTraces : actionTraces;
    if (targetTraces.length === 0) {
      return null;
    }
    return evaluateExpertChefConversation(
      targetTraces.map((tr) => ({
        turnId: tr.turnId,
        userText: tr.userInput ?? "",
        chefReply: tr.chefReply ?? "",
        agentMode: tr.agentMode,
        fallbackUsed: tr.fallbackUsed,
        allergenBlocks: tr.allergenBlocks,
        renderedComponents: tr.renderedComponents ?? [],
        quickReplyCount:
          tr.quickReplies?.length ?? tr.quickReplyLabels?.length,
        quickReplyLabels: tr.quickReplyLabels,
        quickReplies: tr.quickReplies,
        renderedCardTexts: tr.renderedCardTexts,
        renderedCards: tr.renderedCards,
        diningSpotCount: tr.diningSpotCount,
        choiceDeckItemCount: tr.choiceDeckItemCount,
        knownIngredients: tr.memorySummary?.knownIngredients,
        learnedFactCount: tr.memorySummary?.learnedFactCount,
        deviceContext: tr.memorySummary?.deviceContext,
        activeAllergens: tr.memorySummary?.hardAllergens,
      })),
    );
  }

  ingestFeedback(
    payload: unknown,
    traceContext?: { traceId?: string; spanId?: string },
  ): EvalIngestResult {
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
      const trimmedScrubbedNote =
        rawNote !== undefined ? scrubEvalText(rawNote).trim().slice(0, 600) : "";
      const scrubbedNote =
        trimmedScrubbedNote.length > 0 ? trimmedScrubbedNote : undefined;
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

    if (newRecords.length > 0) {
      const thumbsUp = this.feedback.filter((f) => f.rating === "up").length;
      const approvalRate =
        this.feedback.length > 0
          ? Math.round((thumbsUp / this.feedback.length) * 10000) / 10000
          : 1;
      const nowMs = Date.now();
      const timestampSec = Math.floor(nowMs / 1000);

      const spans: OtlpSpanInput[] = [];
      const metricPoints: {
        name: string;
        value: number;
        type: "count" | "gauge";
        timestampSec: number;
        tags: Record<string, string>;
      }[] = [];
      const logEntries: {
        level: LogLevel;
        event: string;
        message: string;
        traceId: string;
        spanId: string;
        timestampIso: string;
        tags: Record<string, string>;
        attributes: Record<string, unknown>;
      }[] = [];

      for (const rec of newRecords) {
        const linkedTrace = this.findTraceForSessionTurn(rec.sessionId, rec.turnId);
        const traceId = this.ensureTraceId(traceContext?.traceId ?? linkedTrace?.traceId);
        const spanId = this.ensureSpanId();
        const parentSpanId =
          linkedTrace?.spanId && linkedTrace.traceId === traceId
            ? linkedTrace.spanId
            : undefined;
        const surface = linkedTrace?.memorySummary?.deviceContext?.surface ?? "web";
        const fbTags = {
          rating: rec.rating,
          reason_tag: rec.reasonTag,
          surface,
        };
        const spanComment = rec.comment ? rec.comment.slice(0, 400) : undefined;
        const joinedTags = rec.tags.join(",");

        spans.push({
          traceId,
          spanId,
          ...(parentSpanId ? { parentSpanId } : {}),
          name: "pocket_chef.feedback",
          kind: 2,
          startTimeMs: nowMs,
          endTimeMs: nowMs + 1,
          statusCode: "OK",
          attributes: {
            "pocket_chef.feedback.rating": rec.rating,
            "pocket_chef.feedback.reason_tag": rec.reasonTag,
            "pocket_chef.feedback.tags": joinedTags,
            "pocket_chef.feedback_tags": joinedTags,
            "pocket_chef.has_comment": Boolean(spanComment),
            ...(spanComment
              ? { "pocket_chef.feedback_comment": spanComment }
              : {}),
            "pocket_chef.feedback.approval_rate": approvalRate,
            "pocket_chef.session_pseudonym": rec.sessionPseudonym,
            "pocket_chef.turn_id": rec.turnId,
            "pocket_chef.surface": surface,
            "pocket_chef.policy_revision": this.activePolicy.revision,
          },
        });

        metricPoints.push(
          {
            name: "pocket_chef.feedback.count",
            value: 1,
            type: "count",
            timestampSec,
            tags: fbTags,
          },
          {
            name: "pocket_chef.feedback.approval_rate",
            value: approvalRate,
            type: "gauge",
            timestampSec,
            tags: { surface },
          },
        );

        logEntries.push({
          level: rec.rating === "down" ? "warn" : "info",
          event: "pocket_chef.feedback",
          message: `Feedback ${rec.rating} (${rec.tags.join(", ")}) on ${rec.turnId}`,
          traceId,
          spanId,
          timestampIso: rec.timestampIso,
          tags: fbTags,
          attributes: {
            eventId: rec.eventId,
            turnId: rec.turnId,
            sessionPseudonym: rec.sessionPseudonym,
            rating: rec.rating,
            reasonTag: rec.reasonTag,
            tags: joinedTags,
            hasComment: Boolean(spanComment),
            surface,
            approvalRate,
            policyRevision: this.activePolicy.revision,
            ...(spanComment ? { comment: spanComment } : {}),
            ...(rec.provider ? { provider: rec.provider } : {}),
          },
        });
      }

      if (this.otlp.enabled) {
        this.trackExport(this.otlp.exportSpans(spans));
      }
      if (this.ddMetrics.enabled) {
        this.trackExport(this.ddMetrics.exportMetrics(metricPoints));
      }
      if (this.ddLogs.enabled) {
        this.trackExport(this.ddLogs.exportLogs(logEntries));
      }
    }

    return {
      accepted: newRecords.length,
      deduplicated,
      policyRevision: this.activePolicy.revision,
      activePolicy: this.activePolicy,
    };
  }

  ingestSignals(
    payload: unknown,
    traceContext?: { traceId?: string; spanId?: string },
  ): EvalIngestResult {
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

    if (newRecords.length > 0) {
      const nowMs = Date.now();
      const timestampSec = Math.floor(nowMs / 1000);
      const spans: OtlpSpanInput[] = [];
      const metricPoints: {
        name: string;
        value: number;
        type: "count";
        timestampSec: number;
        tags: Record<string, string>;
      }[] = [];
      const logEntries: {
        level: LogLevel;
        event: string;
        message: string;
        traceId: string;
        spanId: string;
        timestampIso: string;
        tags: Record<string, string>;
        attributes: Record<string, unknown>;
      }[] = [];

      for (const rec of newRecords) {
        const linkedTrace = this.findTraceForSessionTurn(rec.sessionId, rec.turnId);
        const traceId = this.ensureTraceId(traceContext?.traceId ?? linkedTrace?.traceId);
        const spanId = this.ensureSpanId();
        const parentSpanId =
          linkedTrace?.spanId && linkedTrace.traceId === traceId
            ? linkedTrace.spanId
            : undefined;
        const attrSurface =
          typeof rec.attributes.surface === "string" && rec.attributes.surface.trim()
            ? rec.attributes.surface.trim().toLowerCase()
            : undefined;
        const surface =
          attrSurface ?? linkedTrace?.memorySummary?.deviceContext?.surface ?? "web";
        const sigTags = {
          signal_type: rec.signalType,
          surface,
        };

        spans.push({
          traceId,
          spanId,
          ...(parentSpanId ? { parentSpanId } : {}),
          name: "pocket_chef.signal",
          kind: 2,
          startTimeMs: nowMs,
          endTimeMs: nowMs + 1,
          statusCode: "OK",
          attributes: {
            "pocket_chef.signal.type": rec.signalType,
            "pocket_chef.session_pseudonym": rec.sessionPseudonym,
            "pocket_chef.turn_id": rec.turnId,
            "pocket_chef.surface": surface,
            ...(rec.value !== undefined ? { "pocket_chef.signal.value": rec.value } : {}),
            ...rec.attributes,
          },
        });

        metricPoints.push({
          name: "pocket_chef.signal.count",
          value: 1,
          type: "count",
          timestampSec,
          tags: sigTags,
        });

        logEntries.push({
          level: "info",
          event: "pocket_chef.signal",
          message: `UI signal ${rec.signalType} on ${rec.turnId} (${surface})`,
          traceId,
          spanId,
          timestampIso: rec.timestampIso,
          tags: sigTags,
          attributes: {
            eventId: rec.eventId,
            turnId: rec.turnId,
            sessionPseudonym: rec.sessionPseudonym,
            signalType: rec.signalType,
            surface,
            ...(rec.value !== undefined ? { value: rec.value } : {}),
            ...rec.attributes,
          },
        });
      }

      if (this.otlp.enabled) {
        this.trackExport(this.otlp.exportSpans(spans));
      }
      if (this.ddMetrics.enabled) {
        this.trackExport(this.ddMetrics.exportMetrics(metricPoints));
      }
      if (this.ddLogs.enabled) {
        this.trackExport(this.ddLogs.exportLogs(logEntries));
      }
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
      otlp: this.otlp.getStatus(),
      datadog: this.getDatadogStatus(),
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
      .map((f) => {
        const allTags = extractFeedbackTags(f);
        const tagBadges = allTags
          .map(
            (tag) =>
              `<span class="badge ${f.rating === "up" ? "ok" : "warn"}">${escapeHtml(tag)}</span>`,
          )
          .join(" ");
        return `<li><strong>${escapeHtml(f.rating.toUpperCase())}</strong> ${tagBadges} · <code>${escapeHtml(f.turnId)}</code> · session <code>${escapeHtml(f.sessionPseudonym)}</code>: ${escapeHtml(f.comment ?? "")}</li>`;
      })
      .join("");

    const sessionScorecardRows = this.listSessions()
      .slice(0, 15)
      .map((s) => {
        const sc = this.evaluateSessionScorecard(s.sessionId);
        const replay = this.getSessionReplay(s.sessionId);
        const lastSurface =
          replay?.traces
            .slice()
            .reverse()
            .find((t) => t.memorySummary?.deviceContext?.surface)
            ?.memorySummary?.deviceContext?.surface ?? "web";
        const scoreText = sc ? `${sc.totalScore} / ${sc.maxScore}` : "pending";
        const dqList = sc?.hardDisqualifiers ?? [];
        const badgeCls = !sc
          ? "warn"
          : dqList.length > 0 || sc.totalScore < 50
            ? "err"
            : sc.passedReleaseBar
              ? "ok"
              : "warn";
        const statusLabel = !sc
          ? "PENDING"
          : dqList.length > 0
            ? `FAIL (${dqList.length} DQ)`
            : sc.passedReleaseBar
              ? "PASS"
              : "BELOW BAR";
        const dqHtml = !sc
          ? `<span>Waiting for first user turn</span>`
          : dqList.length > 0
            ? `<ul class="dq-inline">${dqList.map((d) => `<li>${escapeHtml(d)}</li>`).join("")}</ul>`
            : `<span class="badge ok">0 disqualifiers</span>`;
        return `<tr>
          <td><code>${escapeHtml(s.sessionPseudonym)}</code><br/><small><a href="/api/v1/evals/sessions/${encodeURIComponent(s.sessionId)}/scorecard">scorecard</a> · <a href="/api/v1/evals/sessions/${encodeURIComponent(s.sessionId)}/replay">replay</a></small></td>
          <td><code>${escapeHtml(lastSurface)}</code></td>
          <td>${s.turnCount}</td>
          <td><strong>${escapeHtml(scoreText)}</strong> <span class="badge ${badgeCls}">${escapeHtml(statusLabel)}</span></td>
          <td>${dqHtml}</td>
        </tr>`;
      })
      .join("");

    const recentTracesHtml = this.traces
      .slice(-20)
      .reverse()
      .map((tr) => {
        const comps = (tr.renderedComponents ?? []).join(", ");
        const chips = (tr.quickReplyLabels ?? []).join(" | ");
        const learnedCount = tr.memorySummary?.learnedFactCount;
        const surface = tr.memorySummary?.deviceContext?.surface;
        const traceLinks = buildDatadogDeepLinks(this.ddSite, this.ddService, tr.traceId);
        const phaseParts: string[] = [];
        if (tr.phaseTimings?.nlParseMs !== undefined) {
          phaseParts.push(`parse ${tr.phaseTimings.nlParseMs}ms`);
        }
        if (tr.phaseTimings?.llmMs !== undefined) {
          phaseParts.push(`llm ${tr.phaseTimings.llmMs}ms`);
        }
        if (tr.phaseTimings?.firewallMs !== undefined) {
          phaseParts.push(`firewall ${tr.phaseTimings.firewallMs}ms`);
        }
        if (tr.phaseTimings?.compileMs !== undefined) {
          phaseParts.push(`compile ${tr.phaseTimings.compileMs}ms`);
        }
        const linkedFb = this.feedback
          .filter((f) => f.sessionId === tr.sessionId && f.turnId === tr.turnId)
          .map((f) => {
            const tagList = extractFeedbackTags(f).join(", ");
            const noteSuffix = f.comment ? " · note" : "";
            return `<span class="badge ${f.rating === "up" ? "ok" : "warn"}">${escapeHtml(f.rating.toUpperCase())}: ${escapeHtml(tagList)}${noteSuffix}</span>`;
          })
          .join(" ");
        return `<div class="turn-card">
          <div class="turn-meta">
            <strong>${escapeHtml(tr.turnId)}</strong> ·
            <code>${escapeHtml(tr.agentMode)}</code> ·
            ${surface ? `<code>${escapeHtml(surface)}</code> · ` : ""}
            ${tr.fallbackUsed ? `<span class="badge warn">fallback${tr.fallbackReason ? `: ${escapeHtml(tr.fallbackReason)}` : ""}</span> · ` : ""}
            <span>${tr.latencyMs} ms</span> ·
            ${typeof learnedCount === "number" ? `<span>learned facts: <strong>${learnedCount}</strong></span> · ` : ""}
            <span>session <code>${escapeHtml(tr.sessionPseudonym)}</code></span> ·
            <span>trace <code>${escapeHtml(tr.traceId.slice(0, 12))}</code></span>
            ${traceLinks.traceUrl ? ` · <a href="${escapeHtml(traceLinks.traceUrl)}" target="_blank" rel="noopener noreferrer">APM Trace</a>` : ""}
            ${traceLinks.traceLogsUrl ? ` · <a href="${escapeHtml(traceLinks.traceLogsUrl)}" target="_blank" rel="noopener noreferrer">Logs</a>` : ""}
            ${linkedFb ? ` · ${linkedFb}` : ""}
          </div>
          ${phaseParts.length > 0 ? `<div class="turn-comps">Waterfall: <code>${escapeHtml(phaseParts.join(" → "))}</code></div>` : ""}
          ${tr.userInput ? `<div class="turn-user"><strong>User (${escapeHtml(tr.inputType)}):</strong> ${escapeHtml(tr.userInput)}</div>` : `<div class="turn-user"><strong>Input:</strong> <code>${escapeHtml(tr.inputType)}</code></div>`}
          ${tr.chefReply ? `<div class="turn-chef"><strong>Chef:</strong> ${escapeHtml(tr.chefReply)}</div>` : ""}
          ${comps ? `<div class="turn-comps">A2UI components (${tr.frameCount} frames): <code>${escapeHtml(comps)}</code></div>` : ""}
          ${chips ? `<div class="turn-comps">Quick-reply chips: <code>${escapeHtml(chips)}</code></div>` : ""}
        </div>`;
      })
      .join("");

    const dd = summary.datadog;
    const formatPipelineBadge = (label: string, st: DatadogPipelineStatus): string => {
      if (!st.enabled) {
        return `<span class="badge warn">${escapeHtml(label)}: off</span>`;
      }
      const cls = st.failed > 0 ? "err" : "ok";
      return `<span class="badge ${cls}">${escapeHtml(label)}: ${st.exported} sent / ${st.failed} failed</span>`;
    };
    const otlpLabel = summary.otlp.enabled
      ? `${summary.otlp.destination.toUpperCase()} (${summary.otlp.endpointHost ?? "configured"}) — ${summary.otlp.exportedSpans} sent / ${summary.otlp.failedSpans} failed`
      : "Disabled (set DD_API_KEY or OTEL_EXPORTER_OTLP_TRACES_ENDPOINT)";

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Pocket Chef — Zero-PII Eval &amp; Conversation Replay Dashboard</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 2rem auto; max-width: 1040px; padding: 0 1rem; background: #FFFFFF; color: #111827; line-height: 1.5; }
    h1, h2 { color: #0F172A; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 1rem; margin: 1.5rem 0; }
    .card { background: #F8FAFC; border: 1px solid #CBD5E1; border-radius: 8px; padding: 1rem; }
    .label { font-size: 0.85rem; color: #334155; font-weight: 600; }
    .value { font-size: 1.5rem; font-weight: 700; color: #0F172A; margin-top: 0.25rem; }
    .turn-card { background: #F8FAFC; border: 1px solid #CBD5E1; border-radius: 8px; padding: 0.85rem 1rem; margin-bottom: 0.75rem; }
    .turn-meta { font-size: 0.82rem; color: #334155; margin-bottom: 0.4rem; }
    .turn-user { margin-bottom: 0.3rem; color: #0F172A; }
    .turn-chef { margin-bottom: 0.3rem; color: #1E293B; }
    .turn-comps { font-size: 0.82rem; color: #475569; }
    .dd-bar { background: #F8FAFC; border: 1px solid #CBD5E1; border-radius: 8px; padding: 0.75rem 1rem; margin: 0.75rem 0 1rem; display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; font-size: 0.88rem; }
    .badge { display: inline-block; padding: 0.1rem 0.45rem; border-radius: 999px; font-size: 0.75rem; font-weight: 600; }
    .badge.ok { background: #DCFCE7; color: #166534; }
    .badge.warn { background: #FEF3C7; color: #92400E; }
    .badge.err { background: #FEE2E2; color: #991B1B; }
    .dq-inline { margin: 0.2rem 0 0 1.1rem; padding: 0; font-size: 0.82rem; color: #991B1B; }
    a { color: #1D4ED8; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; }
    th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid #E2E8F0; color: #111827; }
    code { background: #F1F5F9; padding: 0.15rem 0.35rem; border-radius: 4px; color: #0F172A; }
  </style>
</head>
<body>
  <h1>Pocket Chef v0.3.0 — Zero-PII Eval &amp; Conversation Replay</h1>
  <p>Policy revision: <strong>${summary.policyRevision}</strong> · Active traces: <strong>${summary.totalTraces}</strong> · Allergen firewall blocks: <strong>${summary.allergenBlocks}</strong> · OTLP: <code>${escapeHtml(otlpLabel)}</code></p>
  <div class="dd-bar">
    <strong>Datadog (${escapeHtml(dd.service)} · ${escapeHtml(dd.env)}):</strong>
    ${formatPipelineBadge("Traces", dd.traces)}
    ${formatPipelineBadge("Metrics", dd.metrics)}
    ${formatPipelineBadge("Logs", dd.logs)}
    <a href="${escapeHtml(dd.links.apmTracesUrl)}" target="_blank" rel="noopener noreferrer">Open in Datadog APM</a> ·
    <a href="${escapeHtml(dd.links.logsUrl)}" target="_blank" rel="noopener noreferrer">Open in Datadog Logs</a> ·
    <a href="${escapeHtml(dd.links.metricsExplorerUrl)}" target="_blank" rel="noopener noreferrer">Metrics Explorer</a>
  </div>
  <p>
    <a href="/">Open Pocket Chef Web Client</a> ·
    <a href="/api/v1/evals/sessions">Sessions JSON</a> ·
    <a href="/api/v1/evals/export?format=jsonl">Download JSONL</a> ·
    <a href="/api/v1/evals/export?format=dataset">Download Dataset JSON</a> ·
    <a href="/api/v1/evals/summary">Summary JSON</a>
  </p>

  <div class="grid">
    <div class="card"><div class="label">Total Feedback</div><div class="value">${summary.totalFeedback}</div></div>
    <div class="card"><div class="label">Approval Rate</div><div class="value">${Math.round(summary.approvalRate * 100)}%</div></div>
    <div class="card"><div class="label">Graduation Acceptance</div><div class="value">${Math.round(summary.graduationAcceptanceRate * 100)}%</div></div>
    <div class="card"><div class="label">p95 Latency</div><div class="value">${summary.sloWindow.p95LatencyMs} ms</div></div>
  </div>

  <h2>100-Point Relational &amp; Actionability Scorecards (Sessions)</h2>
  <table>
    <thead>
      <tr>
        <th>Session</th>
        <th>Surface</th>
        <th>Turns</th>
        <th>100-Point Score</th>
        <th>Hard Disqualifiers</th>
      </tr>
    </thead>
    <tbody>${sessionScorecardRows || "<tr><td colspan=\"5\">No sessions evaluated yet</td></tr>"}</tbody>
  </table>

  <h2>Conversation &amp; Loop Replay (Last 20 Turns)</h2>
  ${recentTracesHtml || "<p>No turns recorded yet. Open <a href=\"/\">Pocket Chef Web Client</a> to start a session.</p>"}

  <h2>Active &lt;eval_loop_calibration&gt; Directives</h2>
  <ul>${directiveRows}</ul>

  <h2>Reason Tag Breakdown</h2>
  <table><thead><tr><th>Tag</th><th>Count</th></tr></thead><tbody>${reasonRows || "<tr><td colspan=\"2\">No feedback tags yet</td></tr>"}</tbody></table>

  <h2>Implicit Signals</h2>
  <table><thead><tr><th>Signal</th><th>Count</th></tr></thead><tbody>${signalRows || "<tr><td colspan=\"2\">No signals recorded yet</td></tr>"}</tbody></table>

  <h2>Recent Scrubbed Notes</h2>
  <ul>${recentNotes || "<li>No comments recorded yet</li>"}</ul>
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
