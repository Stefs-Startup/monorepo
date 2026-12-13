import { createHash, randomBytes } from "node:crypto";

/**
 * Pure functional Zero-PII production observability baseline (STE-37 / RFC-0004):
 * - Deterministic PII & secret redaction (emails, Bearer/OAuth/JWT tokens, cookies, sensitive query params & headers)
 * - SHA-256 16-hex pseudonymized user identifiers
 * - W3C `traceparent` header creation, parsing, and formatting
 * - Structured JSON logs, RED (Rate, Errors, Duration) request metrics, and error capture hooks
 * - Pure SLO availability & latency error-budget evaluator
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

export type ObservabilityAttributeValue = string | number | boolean;
export type ObservabilityAttributes = Record<string, ObservabilityAttributeValue>;

export interface TraceContext {
  traceId: string;
  spanId: string;
  sampled: boolean;
  traceparent: string;
}

export interface StructuredLogEntry {
  timestampIso: string;
  level: LogLevel;
  service: string;
  event: string;
  message: string;
  traceId?: string;
  spanId?: string;
  pseudonymizedUserId?: string;
  attributes: ObservabilityAttributes;
}

export interface RedMetricSample {
  timestampIso: string;
  service: string;
  route: string;
  method: string;
  statusCode: number;
  durationMs: number;
  isError: boolean;
  traceId?: string;
}

export interface ErrorReportEntry {
  timestampIso: string;
  service: string;
  errorName: string;
  message: string;
  traceId?: string;
  spanId?: string;
  pseudonymizedUserId?: string;
  attributes: ObservabilityAttributes;
}

export interface SloTargets {
  /** Target success ratio in [0, 1], e.g. 0.995 for 99.5% availability (RFC-0004). */
  targetAvailability?: number;
  /** Target latency threshold in milliseconds, e.g. 300ms (RFC-0004). */
  targetLatencyMs?: number;
  /** Target ratio of requests completing within `targetLatencyMs`, e.g. 0.995. */
  targetLatencyRatio?: number;
}

export interface SloWindowEvaluation {
  totalRequests: number;
  successfulRequests: number;
  errorRequests: number;
  fastRequests: number;
  availabilityRatio: number;
  latencyTargetRatio: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  targetAvailability: number;
  targetLatencyMs: number;
  targetLatencyRatio: number;
  errorBudgetRemainingRatio: number;
  passesSlo: boolean;
}

export interface ObservabilitySink {
  onLog?: (entry: StructuredLogEntry) => void;
  onMetric?: (sample: RedMetricSample) => void;
  onError?: (report: ErrorReportEntry) => void;
}

export interface LogContextInput {
  traceId?: string;
  spanId?: string;
  userId?: string;
  attributes?: Record<string, unknown>;
}

export interface RequestMetricInput {
  route: string;
  method: string;
  statusCode: number;
  durationMs: number;
  traceId?: string;
}

export interface ZeroPiiObservabilityClient {
  readonly service: string;
  log(
    level: LogLevel,
    event: string,
    message: string,
    context?: LogContextInput,
  ): StructuredLogEntry;
  recordRequestMetric(input: RequestMetricInput): RedMetricSample;
  captureError(
    error: unknown,
    context?: LogContextInput,
  ): ErrorReportEntry;
  evaluateSlo(
    samples: readonly RedMetricSample[],
    targets?: SloTargets,
  ): SloWindowEvaluation;
}

const BEARER_OR_OAUTH_TOKEN_REGEX =
  /(Bearer\s+|ya29\.)[A-Za-z0-9._\-+/=]+/gi;
const JWT_REGEX =
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const EXTRA_API_KEY_REGEX =
  /\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{16,}|AQ\.[A-Za-z0-9._-]{20,})\b/g;
const SENSITIVE_QUERY_PARAM_REGEX =
  /([?&](?:access_token|id_token|refresh_token|token|api_key|apikey|dd_api_key|password|secret|client_secret|code)=)([^&#\s]+)/gi;
const SENSITIVE_KEY_REGEX =
  /^(?:authorization|cookie|set-cookie|x-api-key|dd[-_]?api[-_]?key|dd[-_]?application[-_]?key|dd[-_]?rum[-_]?client[-_]?token|gemini[-_]?api[-_]?key|openai[-_]?api[-_]?key|anthropic[-_]?api[-_]?key|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|token|password|secret|client[-_]?secret|email|raw[-_]?email|ssn|phone)$/i;
const TRACEPARENT_REGEX =
  /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

/**
 * Redacts Bearer/OAuth tokens, JWTs, API keys, email addresses, and sensitive query parameters from free-form text.
 */
export function scrubSensitiveText(input: string): string {
  return input
    .replace(BEARER_OR_OAUTH_TOKEN_REGEX, "[REDACTED_TOKEN]")
    .replace(JWT_REGEX, "[REDACTED_JWT]")
    .replace(EXTRA_API_KEY_REGEX, "[REDACTED_API_KEY]")
    .replace(SENSITIVE_QUERY_PARAM_REGEX, "$1[REDACTED_PARAM]")
    .replace(EMAIL_REGEX, "[REDACTED_EMAIL]");
}

/**
 * Scrubs HTTP headers at the telemetry boundary so `Authorization`, `Cookie`, `Set-Cookie`,
 * and API key headers are never persisted (RFC-0004 Section 3).
 */
export function scrubHeaders(
  headers: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(headers)) {
    if (rawValue === undefined) {
      continue;
    }
    const key = scrubSensitiveText(rawKey.trim());
    if (SENSITIVE_KEY_REGEX.test(key)) {
      clean[key] = "[REDACTED_HEADER]";
    } else {
      clean[key] = scrubSensitiveText(rawValue);
    }
  }
  return clean;
}

/**
 * Scrubs structured attribute bags, redacting sensitive keys and scrubbing string values.
 */
export function scrubAttributes(
  attributes?: Readonly<Record<string, unknown>>,
): ObservabilityAttributes {
  const clean: ObservabilityAttributes = {};
  if (!attributes) {
    return clean;
  }

  for (const [rawKey, rawVal] of Object.entries(attributes)) {
    if (rawVal === undefined || rawVal === null) {
      continue;
    }
    const key = scrubSensitiveText(rawKey.trim());
    if (key.length === 0) {
      continue;
    }
    if (SENSITIVE_KEY_REGEX.test(key)) {
      clean[key] = "[REDACTED]";
      continue;
    }
    if (typeof rawVal === "string") {
      clean[key] = scrubSensitiveText(rawVal);
    } else if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
      clean[key] = rawVal;
    } else if (typeof rawVal === "boolean") {
      clean[key] = rawVal;
    } else {
      clean[key] = scrubSensitiveText(JSON.stringify(rawVal));
    }
  }
  return clean;
}

/**
 * Deterministically pseudonymizes a raw user identifier into a 16-character SHA-256 hex digest,
 * or returns `'anonymous'` when the input is empty or whitespace.
 */
export function pseudonymizeIdentifier(rawIdentifier?: string | null): string {
  if (!rawIdentifier) {
    return "anonymous";
  }
  const normalized = rawIdentifier.trim().toLowerCase();
  if (normalized.length === 0 || normalized === "anonymous") {
    return "anonymous";
  }
  return createHash("sha256")
    .update(normalized, "utf8")
    .digest("hex")
    .slice(0, 16);
}

function isValidHex(value: string, expectedLength: number): boolean {
  return (
    value.length === expectedLength &&
    /^[0-9a-f]+$/i.test(value) &&
    !/^0+$/.test(value)
  );
}

/**
 * Formats a W3C `traceparent` header (`00-<32-hex-traceId>-<16-hex-spanId>-<flags>`).
 */
export function formatTraceparent(
  ctx: Pick<TraceContext, "traceId" | "spanId" | "sampled">,
): string {
  const traceId = ctx.traceId.toLowerCase();
  const spanId = ctx.spanId.toLowerCase();
  if (!isValidHex(traceId, 32)) {
    throw new Error(`Invalid W3C traceId: expected 32 non-zero hex chars`);
  }
  if (!isValidHex(spanId, 16)) {
    throw new Error(`Invalid W3C spanId: expected 16 non-zero hex chars`);
  }
  const flags = ctx.sampled ? "01" : "00";
  return `00-${traceId}-${spanId}-${flags}`;
}

/**
 * Parses a W3C `traceparent` header into a structured `TraceContext`, or returns `null` if invalid.
 */
export function parseTraceparent(
  header: string | null | undefined,
): TraceContext | null {
  if (!header) {
    return null;
  }
  const match = TRACEPARENT_REGEX.exec(header.trim());
  if (!match) {
    return null;
  }
  const traceId = match[1].toLowerCase();
  const spanId = match[2].toLowerCase();
  const flagsByte = Number.parseInt(match[3], 16);
  if (!isValidHex(traceId, 32) || !isValidHex(spanId, 16)) {
    return null;
  }
  const sampled = (flagsByte & 0x01) === 0x01;
  return {
    traceId,
    spanId,
    sampled,
    traceparent: formatTraceparent({ traceId, spanId, sampled }),
  };
}

/**
 * Creates a W3C `TraceContext` for distributed trace correlation across Angular, Spring Boot, and KMP.
 */
export function createTraceContext(seed?: {
  traceId?: string;
  spanId?: string;
  sampled?: boolean;
}): TraceContext {
  const traceId = (seed?.traceId ?? randomBytes(16).toString("hex")).toLowerCase();
  const spanId = (seed?.spanId ?? randomBytes(8).toString("hex")).toLowerCase();
  const sampled = seed?.sampled ?? true;
  return {
    traceId,
    spanId,
    sampled,
    traceparent: formatTraceparent({ traceId, spanId, sampled }),
  };
}

function computePercentile(sortedValues: readonly number[], p: number): number {
  if (sortedValues.length === 0) {
    return 0;
  }
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1),
  );
  return Math.round(sortedValues[index] * 100) / 100;
}

/**
 * Evaluates RED request metric samples against RFC-0004 SLO availability and latency targets.
 */
export function evaluateSloWindow(
  samples: readonly RedMetricSample[],
  targets?: SloTargets,
): SloWindowEvaluation {
  const targetAvailability = targets?.targetAvailability ?? 0.995;
  const targetLatencyMs = targets?.targetLatencyMs ?? 300;
  const targetLatencyRatio = targets?.targetLatencyRatio ?? 0.995;

  const totalRequests = samples.length;
  if (totalRequests === 0) {
    return {
      totalRequests: 0,
      successfulRequests: 0,
      errorRequests: 0,
      fastRequests: 0,
      availabilityRatio: 1,
      latencyTargetRatio: 1,
      p50LatencyMs: 0,
      p95LatencyMs: 0,
      p99LatencyMs: 0,
      targetAvailability,
      targetLatencyMs,
      targetLatencyRatio,
      errorBudgetRemainingRatio: 1,
      passesSlo: true,
    };
  }

  let successfulRequests = 0;
  let fastRequests = 0;
  const durations: number[] = [];

  for (const sample of samples) {
    const isErr = sample.isError || sample.statusCode >= 500;
    if (!isErr) {
      successfulRequests += 1;
    }
    if (sample.durationMs <= targetLatencyMs) {
      fastRequests += 1;
    }
    durations.push(Math.max(0, sample.durationMs));
  }

  durations.sort((a, b) => a - b);
  const errorRequests = totalRequests - successfulRequests;
  const availabilityRatio = successfulRequests / totalRequests;
  const latencyTargetRatio = fastRequests / totalRequests;

  const allowedErrorRatio = Math.max(1e-9, 1 - targetAvailability);
  const actualErrorRatio = errorRequests / totalRequests;
  const errorBudgetRemainingRatio = Math.max(
    0,
    Math.min(1, 1 - actualErrorRatio / allowedErrorRatio),
  );

  const passesSlo =
    availabilityRatio >= targetAvailability &&
    latencyTargetRatio >= targetLatencyRatio;

  return {
    totalRequests,
    successfulRequests,
    errorRequests,
    fastRequests,
    availabilityRatio: Math.round(availabilityRatio * 10000) / 10000,
    latencyTargetRatio: Math.round(latencyTargetRatio * 10000) / 10000,
    p50LatencyMs: computePercentile(durations, 50),
    p95LatencyMs: computePercentile(durations, 95),
    p99LatencyMs: computePercentile(durations, 99),
    targetAvailability,
    targetLatencyMs,
    targetLatencyRatio,
    errorBudgetRemainingRatio:
      Math.round(errorBudgetRemainingRatio * 10000) / 10000,
    passesSlo,
  };
}

/**
 * Creates a Zero-PII observability client for structured logs, RED metrics, and error capture.
 */
export function createObservabilityClient(options: {
  service: string;
  sink?: ObservabilitySink;
  now?: () => Date;
}): ZeroPiiObservabilityClient {
  const service = scrubSensitiveText(options.service.trim() || "cmp-service");
  const sink = options.sink;
  const nowFn = options.now ?? (() => new Date());

  return {
    service,
    log(
      level: LogLevel,
      event: string,
      message: string,
      context?: LogContextInput,
    ): StructuredLogEntry {
      const entry: StructuredLogEntry = {
        timestampIso: nowFn().toISOString(),
        level,
        service,
        event: scrubSensitiveText(event.trim() || "app.log"),
        message: scrubSensitiveText(message),
        ...(context?.traceId ? { traceId: scrubSensitiveText(context.traceId) } : {}),
        ...(context?.spanId ? { spanId: scrubSensitiveText(context.spanId) } : {}),
        ...(context?.userId
          ? { pseudonymizedUserId: pseudonymizeIdentifier(context.userId) }
          : {}),
        attributes: scrubAttributes(context?.attributes),
      };
      sink?.onLog?.(entry);
      return entry;
    },

    recordRequestMetric(input: RequestMetricInput): RedMetricSample {
      const sanitizedRoute = scrubSensitiveText(input.route.trim() || "/");
      const method = input.method.trim().toUpperCase() || "GET";
      const statusCode = Math.trunc(input.statusCode);
      const durationMs = Math.max(0, Math.round(input.durationMs * 100) / 100);
      const sample: RedMetricSample = {
        timestampIso: nowFn().toISOString(),
        service,
        route: sanitizedRoute,
        method,
        statusCode,
        durationMs,
        isError: statusCode >= 500,
        ...(input.traceId ? { traceId: scrubSensitiveText(input.traceId) } : {}),
      };
      sink?.onMetric?.(sample);
      return sample;
    },

    captureError(
      error: unknown,
      context?: LogContextInput,
    ): ErrorReportEntry {
      const errName =
        error instanceof Error && error.name ? error.name : "Error";
      const rawMessage =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : JSON.stringify(error);
      const report: ErrorReportEntry = {
        timestampIso: nowFn().toISOString(),
        service,
        errorName: scrubSensitiveText(errName),
        message: scrubSensitiveText(rawMessage),
        ...(context?.traceId ? { traceId: scrubSensitiveText(context.traceId) } : {}),
        ...(context?.spanId ? { spanId: scrubSensitiveText(context.spanId) } : {}),
        ...(context?.userId
          ? { pseudonymizedUserId: pseudonymizeIdentifier(context.userId) }
          : {}),
        attributes: scrubAttributes(context?.attributes),
      };
      sink?.onError?.(report);
      return report;
    },

    evaluateSlo(
      samples: readonly RedMetricSample[],
      targets?: SloTargets,
    ): SloWindowEvaluation {
      return evaluateSloWindow(samples, targets);
    },
  };
}

export type OtlpSpanKind = 1 | 2 | 3 | 4 | 5; // INTERNAL=1, SERVER=2, CLIENT=3, PRODUCER=4, CONSUMER=5

export interface OtlpSpanEventInput {
  readonly name: string;
  readonly timestampMs?: number;
  readonly attributes?: Record<string, unknown>;
}

export interface OtlpSpanInput {
  readonly traceId: string;
  readonly spanId?: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly kind?: OtlpSpanKind;
  readonly startTimeMs: number;
  readonly endTimeMs: number;
  readonly statusCode?: "UNSET" | "OK" | "ERROR";
  readonly statusMessage?: string;
  readonly attributes?: Record<string, unknown>;
  readonly events?: readonly OtlpSpanEventInput[];
}

export interface OtlpExporterConfig {
  readonly serviceName: string;
  readonly serviceVersion?: string;
  readonly deploymentEnv?: string;
  readonly endpoint?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly destination?: "datadog" | "otlp" | "disabled";
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export interface OtlpExportStatus {
  readonly enabled: boolean;
  readonly destination: "datadog" | "otlp" | "disabled";
  readonly endpointHost: string | null;
  readonly exportedSpans: number;
  readonly failedSpans: number;
  readonly lastError: string | null;
}

export interface OtlpSpanExporter {
  readonly enabled: boolean;
  readonly destination: "datadog" | "otlp" | "disabled";
  exportSpans(spans: readonly OtlpSpanInput[]): Promise<boolean>;
  exportSpanAsync(span: OtlpSpanInput): void;
  exportSpansAsync(spans: readonly OtlpSpanInput[]): void;
  getStatus(): OtlpExportStatus;
}

interface OtlpKeyValue {
  readonly key: string;
  readonly value:
    | { readonly stringValue: string }
    | { readonly intValue: string }
    | { readonly doubleValue: number }
    | { readonly boolValue: boolean };
}

export interface OtlpTracePayload {
  readonly resourceSpans: readonly [
    {
      readonly resource: { readonly attributes: readonly OtlpKeyValue[] };
      readonly scopeSpans: readonly [
        {
          readonly scope: { readonly name: string; readonly version: string };
          readonly spans: readonly Record<string, unknown>[];
        },
      ];
    },
  ];
}

function toOtlpKeyValues(attrs: ObservabilityAttributes): OtlpKeyValue[] {
  const out: OtlpKeyValue[] = [];
  for (const [key, val] of Object.entries(attrs)) {
    if (typeof val === "boolean") {
      out.push({ key, value: { boolValue: val } });
    } else if (typeof val === "number" && Number.isFinite(val)) {
      if (Number.isInteger(val)) {
        out.push({ key, value: { intValue: String(val) } });
      } else {
        out.push({ key, value: { doubleValue: val } });
      }
    } else {
      out.push({ key, value: { stringValue: String(val) } });
    }
  }
  return out;
}

function msToUnixNanoString(ms: number): string {
  const clamped = Number.isFinite(ms) && ms > 0 ? Math.trunc(ms) : Date.now();
  return (BigInt(clamped) * 1_000_000n).toString();
}

function parseOtlpHeadersHeader(raw?: string): Record<string, string> {
  if (!raw?.trim()) return {};
  const result: Record<string, string> = {};
  for (const part of raw.split(",")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k && v) {
      result[k] = decodeURIComponent(v);
    }
  }
  return result;
}

/**
 * Resolves OTLP/HTTP trace export configuration from environment variables.
 * Supports standard `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` / `OTEL_EXPORTER_OTLP_ENDPOINT`
 * as well as direct Datadog OTLP intake when `DD_API_KEY` is set.
 */
export function resolveOtlpConfigFromEnv(
  defaults: {
    serviceName: string;
    serviceVersion?: string;
    deploymentEnv?: string;
  },
  env: Readonly<Record<string, string | undefined>> = process.env,
): OtlpExporterConfig {
  const explicitTracesEndpoint = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim();
  const explicitBaseEndpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  const ddApiKey = env.DD_API_KEY?.trim();
  const ddSite = (env.DD_SITE?.trim() || "datadoghq.com").replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const deploymentEnv =
    env.DD_ENV?.trim() ||
    env.OTEL_DEPLOYMENT_ENVIRONMENT?.trim() ||
    defaults.deploymentEnv ||
    "development";
  const parsedHeaders = parseOtlpHeadersHeader(env.OTEL_EXPORTER_OTLP_HEADERS);

  if (explicitTracesEndpoint) {
    const headers: Record<string, string> = { ...parsedHeaders };
    if (ddApiKey && !headers["dd-api-key"]) {
      headers["dd-api-key"] = ddApiKey;
    }
    return {
      serviceName: defaults.serviceName,
      serviceVersion: defaults.serviceVersion,
      deploymentEnv,
      endpoint: explicitTracesEndpoint,
      headers,
      destination: explicitTracesEndpoint.includes("datadoghq") ? "datadog" : "otlp",
    };
  }

  if (explicitBaseEndpoint) {
    const normalized = explicitBaseEndpoint.replace(/\/+$/, "");
    const endpoint = normalized.endsWith("/v1/traces")
      ? normalized
      : `${normalized}/v1/traces`;
    const headers: Record<string, string> = { ...parsedHeaders };
    if (ddApiKey && !headers["dd-api-key"]) {
      headers["dd-api-key"] = ddApiKey;
    }
    return {
      serviceName: defaults.serviceName,
      serviceVersion: defaults.serviceVersion,
      deploymentEnv,
      endpoint,
      headers,
      destination: endpoint.includes("datadoghq") ? "datadog" : "otlp",
    };
  }

  if (ddApiKey) {
    return {
      serviceName: defaults.serviceName,
      serviceVersion: defaults.serviceVersion,
      deploymentEnv,
      endpoint: `https://otlp.${ddSite}/v1/traces`,
      headers: {
        ...parsedHeaders,
        "dd-api-key": ddApiKey,
        "dd-otlp-source": "datadog",
      },
      destination: "datadog",
    };
  }

  return {
    serviceName: defaults.serviceName,
    serviceVersion: defaults.serviceVersion,
    deploymentEnv,
    destination: "disabled",
  };
}

/**
 * Pure builder for OTLP/HTTP JSON (`ExportTraceServiceRequest`) payloads with Zero-PII scrubbing.
 */
export function buildOtlpTracePayload(
  config: Pick<OtlpExporterConfig, "serviceName" | "serviceVersion" | "deploymentEnv">,
  spans: readonly OtlpSpanInput[],
): OtlpTracePayload {
  const resourceAttrs = scrubAttributes({
    "service.name": config.serviceName || "cmp-service",
    "service.version": config.serviceVersion ?? "0.1.0",
    "deployment.environment": config.deploymentEnv ?? "development",
    "deployment.environment.name": config.deploymentEnv ?? "development",
  });

  const formattedSpans = spans.map((span) => {
    const traceId = /^[0-9a-f]{32}$/i.test(span.traceId)
      ? span.traceId.toLowerCase()
      : randomBytes(16).toString("hex");
    const spanId =
      span.spanId && /^[0-9a-f]{16}$/i.test(span.spanId)
        ? span.spanId.toLowerCase()
        : randomBytes(8).toString("hex");
    const parentSpanId =
      span.parentSpanId && /^[0-9a-f]{16}$/i.test(span.parentSpanId)
        ? span.parentSpanId.toLowerCase()
        : undefined;

    const statusCodeNum =
      span.statusCode === "ERROR" ? 2 : span.statusCode === "OK" ? 1 : 0;

    const events = (span.events ?? []).map((ev) => ({
      timeUnixNano: msToUnixNanoString(ev.timestampMs ?? span.endTimeMs),
      name: scrubSensitiveText(ev.name),
      attributes: toOtlpKeyValues(scrubAttributes(ev.attributes)),
    }));

    return {
      traceId,
      spanId,
      ...(parentSpanId ? { parentSpanId } : {}),
      name: scrubSensitiveText(span.name),
      kind: span.kind ?? 2,
      startTimeUnixNano: msToUnixNanoString(span.startTimeMs),
      endTimeUnixNano: msToUnixNanoString(Math.max(span.startTimeMs, span.endTimeMs)),
      attributes: toOtlpKeyValues(scrubAttributes(span.attributes)),
      ...(events.length > 0 ? { events } : {}),
      status: {
        code: statusCodeNum,
        ...(span.statusMessage
          ? { message: scrubSensitiveText(span.statusMessage) }
          : {}),
      },
    };
  });

  return {
    resourceSpans: [
      {
        resource: {
          attributes: toOtlpKeyValues(resourceAttrs),
        },
        scopeSpans: [
          {
            scope: {
              name: "@cmp/observability",
              version: "1.0.0",
            },
            spans: formattedSpans,
          },
        ],
      },
    ],
  };
}

/**
 * Zero-dependency OTLP/HTTP JSON span exporter compatible with Datadog OTLP intake
 * and any standard OpenTelemetry Collector.
 */
export function createOtlpSpanExporter(
  config: OtlpExporterConfig,
): OtlpSpanExporter {
  const endpoint = config.endpoint?.trim() || "";
  const enabled = Boolean(endpoint) && config.destination !== "disabled";
  const destination: "datadog" | "otlp" | "disabled" = enabled
    ? config.destination === "datadog" || endpoint.includes("datadoghq")
      ? "datadog"
      : "otlp"
    : "disabled";
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 4_000;

  let endpointHost: string | null = null;
  if (endpoint) {
    try {
      endpointHost = new URL(endpoint).host;
    } catch {
      endpointHost = null;
    }
  }

  let exportedSpans = 0;
  let failedSpans = 0;
  let lastError: string | null = null;

  async function exportSpans(spans: readonly OtlpSpanInput[]): Promise<boolean> {
    if (!enabled || spans.length === 0) {
      return false;
    }

    const payload = buildOtlpTracePayload(config, spans);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.headers ?? {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        failedSpans += spans.length;
        lastError = scrubSensitiveText(`OTLP HTTP ${response.status}`);
        return false;
      }

      exportedSpans += spans.length;
      lastError = null;
      return true;
    } catch (err) {
      failedSpans += spans.length;
      lastError = scrubSensitiveText(
        err instanceof Error ? err.message : "OTLP export failed",
      );
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    enabled,
    destination,
    exportSpans,
    exportSpanAsync(span: OtlpSpanInput): void {
      if (!enabled) return;
      void exportSpans([span]);
    },
    exportSpansAsync(spans: readonly OtlpSpanInput[]): void {
      if (!enabled || spans.length === 0) return;
      void exportSpans(spans);
    },
    getStatus(): OtlpExportStatus {
      return {
        enabled,
        destination,
        endpointHost,
        exportedSpans,
        failedSpans,
        lastError,
      };
    },
  };
}

export type DatadogMetricType = "unspecified" | "count" | "rate" | "gauge";

export interface DatadogPipelineStatus {
  readonly enabled: boolean;
  readonly destination: "datadog" | "otlp" | "disabled";
  readonly endpointHost: string | null;
  readonly exported: number;
  readonly failed: number;
  readonly lastError: string | null;
}

export interface DatadogMetricPoint {
  readonly name: string;
  readonly value: number;
  readonly type?: DatadogMetricType;
  readonly timestampSec?: number;
  readonly unit?: string;
  readonly tags?:
    | Readonly<Record<string, ObservabilityAttributeValue | undefined>>
    | readonly string[];
}

export interface DatadogMetricsExporterConfig {
  readonly serviceName: string;
  readonly serviceVersion?: string;
  readonly deploymentEnv?: string;
  readonly endpoint?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly destination?: "datadog" | "otlp" | "disabled";
  readonly payloadFormat?: "datadog-v2" | "otlp-json";
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export interface DatadogSeriesEntry {
  readonly metric: string;
  readonly type: 0 | 1 | 2 | 3;
  readonly points: readonly [{ readonly timestamp: number; readonly value: number }];
  readonly resources: readonly [{ readonly name: string; readonly type: "service" }];
  readonly tags: readonly string[];
  readonly unit?: string;
}

export interface DatadogSeriesPayload {
  readonly series: readonly DatadogSeriesEntry[];
}

export interface OtlpMetricsPayload {
  readonly resourceMetrics: readonly [
    {
      readonly resource: { readonly attributes: readonly OtlpKeyValue[] };
      readonly scopeMetrics: readonly [
        {
          readonly scope: { readonly name: string; readonly version: string };
          readonly metrics: readonly Record<string, unknown>[];
        },
      ];
    },
  ];
}

export interface DatadogMetricsExporter {
  readonly enabled: boolean;
  readonly destination: "datadog" | "otlp" | "disabled";
  exportMetrics(points: readonly DatadogMetricPoint[]): Promise<boolean>;
  exportMetricsAsync(points: readonly DatadogMetricPoint[]): void;
  getStatus(): DatadogPipelineStatus;
}

export interface DatadogLogInput {
  readonly level?: LogLevel;
  readonly message: string;
  readonly event?: string;
  readonly traceId?: string;
  readonly spanId?: string;
  readonly timestampIso?: string;
  readonly tags?:
    | Readonly<Record<string, ObservabilityAttributeValue | undefined>>
    | readonly string[];
  readonly attributes?: Record<string, unknown>;
}

export interface DatadogLogsExporterConfig {
  readonly serviceName: string;
  readonly serviceVersion?: string;
  readonly deploymentEnv?: string;
  readonly ddSource?: string;
  readonly hostname?: string;
  readonly endpoint?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly destination?: "datadog" | "otlp" | "disabled";
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export interface DatadogLogIntakeRecord {
  readonly ddsource: string;
  readonly ddtags: string;
  readonly service: string;
  readonly status: LogLevel;
  readonly message: string;
  readonly timestamp: string;
  readonly hostname?: string;
  readonly event?: string;
  readonly "dd.trace_id"?: string;
  readonly "dd.span_id"?: string;
  readonly "otel.trace_id"?: string;
  readonly "otel.span_id"?: string;
  readonly attributes?: ObservabilityAttributes;
}

export interface DatadogLogsExporter {
  readonly enabled: boolean;
  readonly destination: "datadog" | "otlp" | "disabled";
  exportLogs(entries: readonly DatadogLogInput[]): Promise<boolean>;
  exportLogAsync(entry: DatadogLogInput): void;
  getStatus(): DatadogPipelineStatus;
}

export interface DatadogDeepLinks {
  readonly site: string;
  readonly service: string;
  readonly apmTracesUrl: string;
  readonly logsUrl: string;
  readonly traceUrl: string | null;
  readonly traceLogsUrl: string | null;
  readonly metricsExplorerUrl: string;
}

const VALID_DD_SITE_REGEX = /^[a-z0-9.-]+$/i;
const METRIC_TYPE_TO_DD_V2: Readonly<Record<DatadogMetricType, 0 | 1 | 2 | 3>> = {
  unspecified: 0,
  count: 1,
  rate: 2,
  gauge: 3,
};

function sanitizeDatadogSite(rawSite?: string): string {
  const cleaned = (rawSite?.trim() || "datadoghq.com")
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
  if (!cleaned || !VALID_DD_SITE_REGEX.test(cleaned) || cleaned.includes("..")) {
    return "datadoghq.com";
  }
  return cleaned;
}

function isEnvFlagDisabled(value?: string): boolean {
  if (!value) return false;
  const norm = value.trim().toLowerCase();
  return norm === "false" || norm === "0" || norm === "off" || norm === "disabled";
}

function sanitizeTagToken(raw: string): string {
  return scrubSensitiveText(raw)
    .replace(/[\r\n,]+/g, " ")
    .trim()
    .slice(0, 200);
}

function formatDatadogTags(
  defaults: { serviceName: string; serviceVersion?: string; deploymentEnv?: string },
  extra?:
    | Readonly<Record<string, ObservabilityAttributeValue | undefined>>
    | readonly string[],
): string[] {
  const seen = new Map<string, string>();
  const addTag = (rawKey: string, rawVal: string): void => {
    const key = sanitizeTagToken(rawKey).toLowerCase().replace(/[^a-z0-9_.-]/g, "_");
    if (!key) return;
    const val = SENSITIVE_KEY_REGEX.test(key)
      ? "[REDACTED]"
      : sanitizeTagToken(rawVal);
    if (!val) return;
    seen.set(key, `${key}:${val}`);
  };

  addTag("service", defaults.serviceName || "cmp-service");
  addTag("env", defaults.deploymentEnv || "development");
  if (defaults.serviceVersion) {
    addTag("version", defaults.serviceVersion);
  }

  if (Array.isArray(extra)) {
    for (const rawTag of extra) {
      if (typeof rawTag !== "string") continue;
      const idx = rawTag.indexOf(":");
      if (idx > 0) {
        addTag(rawTag.slice(0, idx), rawTag.slice(idx + 1));
      } else {
        const clean = sanitizeTagToken(rawTag);
        if (clean) seen.set(clean, clean);
      }
    }
  } else if (extra && typeof extra === "object") {
    for (const [k, v] of Object.entries(extra)) {
      if (v === undefined) continue;
      addTag(k, String(v));
    }
  }

  return [...seen.values()];
}

/**
 * Converts a W3C 32-hex `traceId` to Datadog's lower-64-bit unsigned decimal string
 * for `dd.trace_id` log-to-trace correlation. Returns `null` for invalid trace IDs.
 */
export function w3cTraceIdToDatadogTraceId(traceId?: string | null): string | null {
  if (!traceId) return null;
  const normalized = traceId.trim().toLowerCase();
  if (!isValidHex(normalized, 32)) {
    return null;
  }
  const lower64Hex = normalized.slice(16);
  return BigInt(`0x${lower64Hex}`).toString(10);
}

/**
 * Converts a W3C 16-hex `spanId` to Datadog's 64-bit unsigned decimal string
 * for `dd.span_id` log-to-trace correlation. Returns `null` for invalid span IDs.
 */
export function w3cSpanIdToDatadogSpanId(spanId?: string | null): string | null {
  if (!spanId) return null;
  const normalized = spanId.trim().toLowerCase();
  if (!isValidHex(normalized, 16)) {
    return null;
  }
  return BigInt(`0x${normalized}`).toString(10);
}

/**
 * Builds safe clickable Datadog APM Traces, Logs, and Metrics Explorer URLs for a service
 * and optional W3C `traceId`.
 */
export function buildDatadogDeepLinks(
  ddSite?: string,
  service?: string,
  traceId?: string,
): DatadogDeepLinks {
  const site = sanitizeDatadogSite(ddSite);
  const appHost = site.startsWith("app.") ? site : `app.${site}`;
  const cleanService =
    scrubSensitiveText((service ?? "").trim()).replace(/[\r\n\s]+/g, "-") ||
    "cmp-service";

  const baseQuery = `service:${cleanService}`;
  const apmTracesUrl = `https://${appHost}/apm/traces?query=${encodeURIComponent(baseQuery)}`;
  const logsUrl = `https://${appHost}/logs?query=${encodeURIComponent(baseQuery)}`;
  const metricPrefix = cleanService.replace(/[^a-zA-Z0-9_]/g, "_");
  const metricsExplorerUrl = `https://${appHost}/metric/explorer?exp_metric=${encodeURIComponent(metricPrefix)}`;

  const ddTraceId = w3cTraceIdToDatadogTraceId(traceId);
  const traceUrl = ddTraceId
    ? `https://${appHost}/apm/traces?query=${encodeURIComponent(`${baseQuery} trace_id:${ddTraceId}`)}`
    : null;
  const traceLogsUrl = ddTraceId
    ? `https://${appHost}/logs?query=${encodeURIComponent(`${baseQuery} trace_id:${ddTraceId}`)}`
    : null;

  return {
    site,
    service: cleanService,
    apmTracesUrl,
    logsUrl,
    traceUrl,
    traceLogsUrl,
    metricsExplorerUrl,
  };
}

/**
 * Resolves Datadog v2 / OTLP metrics export configuration from environment variables.
 * Prioritizes explicit `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT`, then `DD_API_KEY`
 * (`https://api.<DD_SITE>/api/v2/series`), then `OTEL_EXPORTER_OTLP_ENDPOINT`.
 */
export function resolveDatadogMetricsConfigFromEnv(
  defaults: {
    serviceName: string;
    serviceVersion?: string;
    deploymentEnv?: string;
  },
  env: Readonly<Record<string, string | undefined>> = process.env,
): DatadogMetricsExporterConfig {
  const deploymentEnv =
    env.DD_ENV?.trim() ||
    env.OTEL_DEPLOYMENT_ENVIRONMENT?.trim() ||
    defaults.deploymentEnv ||
    "development";

  if (isEnvFlagDisabled(env.DD_METRICS_ENABLED)) {
    return {
      serviceName: defaults.serviceName,
      serviceVersion: defaults.serviceVersion,
      deploymentEnv,
      destination: "disabled",
    };
  }

  const explicitMetricsEndpoint = env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT?.trim();
  const explicitBaseEndpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  const ddApiKey = env.DD_API_KEY?.trim();
  const ddSite = sanitizeDatadogSite(env.DD_SITE);
  const parsedHeaders = parseOtlpHeadersHeader(env.OTEL_EXPORTER_OTLP_HEADERS);

  if (explicitMetricsEndpoint) {
    const headers: Record<string, string> = { ...parsedHeaders };
    if (ddApiKey && !headers["dd-api-key"]) {
      headers["dd-api-key"] = ddApiKey;
    }
    const isDatadogSeries = explicitMetricsEndpoint.includes("/api/v2/series");
    return {
      serviceName: defaults.serviceName,
      serviceVersion: defaults.serviceVersion,
      deploymentEnv,
      endpoint: explicitMetricsEndpoint,
      headers,
      destination: explicitMetricsEndpoint.includes("datadoghq") ? "datadog" : "otlp",
      payloadFormat: isDatadogSeries ? "datadog-v2" : "otlp-json",
    };
  }

  if (ddApiKey) {
    return {
      serviceName: defaults.serviceName,
      serviceVersion: defaults.serviceVersion,
      deploymentEnv,
      endpoint: `https://api.${ddSite}/api/v2/series`,
      headers: {
        ...parsedHeaders,
        "dd-api-key": ddApiKey,
      },
      destination: "datadog",
      payloadFormat: "datadog-v2",
    };
  }

  if (explicitBaseEndpoint) {
    const normalized = explicitBaseEndpoint.replace(/\/+$/, "");
    const endpoint = normalized.endsWith("/v1/metrics")
      ? normalized
      : `${normalized}/v1/metrics`;
    const headers: Record<string, string> = { ...parsedHeaders };
    return {
      serviceName: defaults.serviceName,
      serviceVersion: defaults.serviceVersion,
      deploymentEnv,
      endpoint,
      headers,
      destination: endpoint.includes("datadoghq") ? "datadog" : "otlp",
      payloadFormat: "otlp-json",
    };
  }

  return {
    serviceName: defaults.serviceName,
    serviceVersion: defaults.serviceVersion,
    deploymentEnv,
    destination: "disabled",
  };
}

/**
 * Pure builder for Zero-PII Datadog v2 `/api/v2/series` JSON metric payloads.
 */
export function buildDatadogSeriesPayload(
  config: Pick<
    DatadogMetricsExporterConfig,
    "serviceName" | "serviceVersion" | "deploymentEnv"
  >,
  points: readonly DatadogMetricPoint[],
  nowSec: number = Math.floor(Date.now() / 1000),
): DatadogSeriesPayload {
  const serviceName = scrubSensitiveText(config.serviceName.trim() || "cmp-service");
  const series: DatadogSeriesEntry[] = [];

  for (const pt of points) {
    if (!Number.isFinite(pt.value)) continue;
    const cleanMetric = scrubSensitiveText(pt.name.trim()).replace(/[^a-zA-Z0-9_.-]/g, "_");
    if (!cleanMetric) continue;
    const timestamp =
      typeof pt.timestampSec === "number" && Number.isFinite(pt.timestampSec) && pt.timestampSec > 0
        ? Math.trunc(pt.timestampSec)
        : Math.trunc(nowSec);
    const metricType = METRIC_TYPE_TO_DD_V2[pt.type ?? "gauge"];
    const tags = formatDatadogTags(
      {
        serviceName,
        serviceVersion: config.serviceVersion,
        deploymentEnv: config.deploymentEnv,
      },
      pt.tags,
    );
    const cleanUnit = pt.unit ? scrubSensitiveText(pt.unit.trim()) : undefined;

    series.push({
      metric: cleanMetric,
      type: metricType,
      points: [{ timestamp, value: pt.value }],
      resources: [{ name: serviceName, type: "service" }],
      tags,
      ...(cleanUnit ? { unit: cleanUnit } : {}),
    });
  }

  return { series };
}

/**
 * Pure builder for Zero-PII OTLP/HTTP JSON (`ExportMetricsServiceRequest`) payloads.
 */
export function buildOtlpMetricsPayload(
  config: Pick<
    DatadogMetricsExporterConfig,
    "serviceName" | "serviceVersion" | "deploymentEnv"
  >,
  points: readonly DatadogMetricPoint[],
  nowSec: number = Math.floor(Date.now() / 1000),
): OtlpMetricsPayload {
  const resourceAttrs = scrubAttributes({
    "service.name": config.serviceName || "cmp-service",
    "service.version": config.serviceVersion ?? "0.1.0",
    "deployment.environment": config.deploymentEnv ?? "development",
    "deployment.environment.name": config.deploymentEnv ?? "development",
  });

  const metrics: Record<string, unknown>[] = [];
  for (const pt of points) {
    if (!Number.isFinite(pt.value)) continue;
    const cleanName = scrubSensitiveText(pt.name.trim()).replace(/[^a-zA-Z0-9_.-]/g, "_");
    if (!cleanName) continue;
    const tsSec =
      typeof pt.timestampSec === "number" && Number.isFinite(pt.timestampSec) && pt.timestampSec > 0
        ? Math.trunc(pt.timestampSec)
        : Math.trunc(nowSec);
    const timeUnixNano = (BigInt(tsSec) * 1_000_000_000n).toString();

    const tagRecord: Record<string, unknown> = {};
    if (Array.isArray(pt.tags)) {
      for (const rawTag of pt.tags) {
        if (typeof rawTag !== "string") continue;
        const idx = rawTag.indexOf(":");
        if (idx > 0) {
          tagRecord[rawTag.slice(0, idx)] = rawTag.slice(idx + 1);
        }
      }
    } else if (pt.tags && typeof pt.tags === "object") {
      Object.assign(tagRecord, pt.tags);
    }

    const dataPoint: Record<string, unknown> = {
      timeUnixNano,
      attributes: toOtlpKeyValues(scrubAttributes(tagRecord)),
      ...(Number.isInteger(pt.value)
        ? { asInt: String(pt.value) }
        : { asDouble: pt.value }),
    };

    const metricObj: Record<string, unknown> = {
      name: cleanName,
      ...(pt.unit ? { unit: scrubSensitiveText(pt.unit.trim()) } : {}),
    };
    if (pt.type === "count") {
      metricObj.sum = {
        aggregationTemporality: 1, // DELTA
        isMonotonic: true,
        dataPoints: [dataPoint],
      };
    } else {
      metricObj.gauge = {
        dataPoints: [dataPoint],
      };
    }
    metrics.push(metricObj);
  }

  return {
    resourceMetrics: [
      {
        resource: { attributes: toOtlpKeyValues(resourceAttrs) },
        scopeMetrics: [
          {
            scope: { name: "@cmp/observability", version: "1.0.0" },
            metrics,
          },
        ],
      },
    ],
  };
}

/**
 * Zero-dependency Datadog v2 Series & OTLP/HTTP JSON metrics exporter with Zero-PII scrubbing.
 */
export function createDatadogMetricsExporter(
  config: DatadogMetricsExporterConfig,
): DatadogMetricsExporter {
  const endpoint = config.endpoint?.trim() || "";
  const enabled = Boolean(endpoint) && config.destination !== "disabled";
  const destination: "datadog" | "otlp" | "disabled" = enabled
    ? config.destination === "datadog" || endpoint.includes("datadoghq")
      ? "datadog"
      : "otlp"
    : "disabled";
  const payloadFormat: "datadog-v2" | "otlp-json" =
    config.payloadFormat ??
    (endpoint.includes("/api/v2/series") || destination === "datadog"
      ? endpoint.endsWith("/v1/metrics")
        ? "otlp-json"
        : "datadog-v2"
      : "otlp-json");
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 4_000;

  let endpointHost: string | null = null;
  if (endpoint) {
    try {
      endpointHost = new URL(endpoint).host;
    } catch {
      endpointHost = null;
    }
  }

  let exported = 0;
  let failed = 0;
  let lastError: string | null = null;

  async function exportMetrics(points: readonly DatadogMetricPoint[]): Promise<boolean> {
    if (!enabled || points.length === 0) {
      return false;
    }

    const payload =
      payloadFormat === "datadog-v2"
        ? buildDatadogSeriesPayload(config, points)
        : buildOtlpMetricsPayload(config, points);
    const count =
      payloadFormat === "datadog-v2"
        ? (payload as DatadogSeriesPayload).series.length
        : points.length;
    if (count === 0) {
      return false;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.headers ?? {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        failed += count;
        lastError = scrubSensitiveText(`Metrics HTTP ${response.status}`);
        return false;
      }

      exported += count;
      lastError = null;
      return true;
    } catch (err) {
      failed += count;
      lastError = scrubSensitiveText(
        err instanceof Error ? err.message : "Metrics export failed",
      );
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    enabled,
    destination,
    exportMetrics,
    exportMetricsAsync(points: readonly DatadogMetricPoint[]): void {
      if (!enabled || points.length === 0) return;
      void exportMetrics(points);
    },
    getStatus(): DatadogPipelineStatus {
      return {
        enabled,
        destination,
        endpointHost,
        exported,
        failed,
        lastError,
      };
    },
  };
}

/**
 * Resolves Datadog correlated JSON Logs intake configuration from environment variables.
 * Targets `https://http-intake.logs.<DD_SITE>/api/v2/logs` when `DD_API_KEY` is configured.
 */
export function resolveDatadogLogsConfigFromEnv(
  defaults: {
    serviceName: string;
    serviceVersion?: string;
    deploymentEnv?: string;
    ddSource?: string;
  },
  env: Readonly<Record<string, string | undefined>> = process.env,
): DatadogLogsExporterConfig {
  const deploymentEnv =
    env.DD_ENV?.trim() ||
    env.OTEL_DEPLOYMENT_ENVIRONMENT?.trim() ||
    defaults.deploymentEnv ||
    "development";

  if (isEnvFlagDisabled(env.DD_LOGS_ENABLED)) {
    return {
      serviceName: defaults.serviceName,
      serviceVersion: defaults.serviceVersion,
      deploymentEnv,
      ddSource: defaults.ddSource ?? "nodejs",
      destination: "disabled",
    };
  }

  const explicitLogsEndpoint =
    env.DD_LOGS_ENDPOINT?.trim() || env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT?.trim();
  const ddApiKey = env.DD_API_KEY?.trim();
  const ddSite = sanitizeDatadogSite(env.DD_SITE);
  const parsedHeaders = parseOtlpHeadersHeader(env.OTEL_EXPORTER_OTLP_HEADERS);

  if (explicitLogsEndpoint) {
    const headers: Record<string, string> = { ...parsedHeaders };
    if (ddApiKey && !headers["dd-api-key"]) {
      headers["dd-api-key"] = ddApiKey;
    }
    return {
      serviceName: defaults.serviceName,
      serviceVersion: defaults.serviceVersion,
      deploymentEnv,
      ddSource: defaults.ddSource ?? "nodejs",
      endpoint: explicitLogsEndpoint,
      headers,
      destination: explicitLogsEndpoint.includes("datadoghq") ? "datadog" : "otlp",
    };
  }

  if (ddApiKey) {
    return {
      serviceName: defaults.serviceName,
      serviceVersion: defaults.serviceVersion,
      deploymentEnv,
      ddSource: defaults.ddSource ?? "nodejs",
      endpoint: `https://http-intake.logs.${ddSite}/api/v2/logs`,
      headers: {
        ...parsedHeaders,
        "dd-api-key": ddApiKey,
      },
      destination: "datadog",
    };
  }

  return {
    serviceName: defaults.serviceName,
    serviceVersion: defaults.serviceVersion,
    deploymentEnv,
    ddSource: defaults.ddSource ?? "nodejs",
    destination: "disabled",
  };
}

/**
 * Pure builder for Zero-PII Datadog HTTP Logs Intake v2 payloads with
 * `dd.trace_id` / `dd.span_id` (64-bit unsigned decimal) and `otel.trace_id` correlation.
 */
export function buildDatadogLogsPayload(
  config: Pick<
    DatadogLogsExporterConfig,
    "serviceName" | "serviceVersion" | "deploymentEnv" | "ddSource" | "hostname"
  >,
  entries: readonly DatadogLogInput[],
  nowIso: string = new Date().toISOString(),
): readonly DatadogLogIntakeRecord[] {
  const serviceName = scrubSensitiveText(config.serviceName.trim() || "cmp-service");
  const ddsource = scrubSensitiveText(config.ddSource?.trim() || "nodejs");
  const hostname = config.hostname ? scrubSensitiveText(config.hostname.trim()) : undefined;

  return entries.map((entry) => {
    const tags = formatDatadogTags(
      {
        serviceName,
        serviceVersion: config.serviceVersion,
        deploymentEnv: config.deploymentEnv,
      },
      entry.tags,
    );
    const ddTraceId = w3cTraceIdToDatadogTraceId(entry.traceId);
    const ddSpanId = w3cSpanIdToDatadogSpanId(entry.spanId);
    const otelTraceId =
      entry.traceId && isValidHex(entry.traceId.trim(), 32)
        ? entry.traceId.trim().toLowerCase()
        : undefined;
    const otelSpanId =
      entry.spanId && isValidHex(entry.spanId.trim(), 16)
        ? entry.spanId.trim().toLowerCase()
        : undefined;
    const scrubbedAttrs = entry.attributes ? scrubAttributes(entry.attributes) : undefined;
    const hasAttrs = scrubbedAttrs && Object.keys(scrubbedAttrs).length > 0;

    return {
      ddsource,
      ddtags: tags.join(","),
      service: serviceName,
      status: entry.level ?? "info",
      message: scrubSensitiveText(entry.message),
      timestamp: entry.timestampIso ? scrubSensitiveText(entry.timestampIso) : nowIso,
      ...(hostname ? { hostname } : {}),
      ...(entry.event ? { event: scrubSensitiveText(entry.event.trim()) } : {}),
      ...(ddTraceId ? { "dd.trace_id": ddTraceId } : {}),
      ...(ddSpanId ? { "dd.span_id": ddSpanId } : {}),
      ...(otelTraceId ? { "otel.trace_id": otelTraceId } : {}),
      ...(otelSpanId ? { "otel.span_id": otelSpanId } : {}),
      ...(hasAttrs ? { attributes: scrubbedAttrs } : {}),
    };
  });
}

/**
 * Zero-dependency Datadog HTTP Logs Intake v2 exporter with Zero-PII scrubbing and
 * W3C-to-Datadog trace/span correlation.
 */
export function createDatadogLogsExporter(
  config: DatadogLogsExporterConfig,
): DatadogLogsExporter {
  const endpoint = config.endpoint?.trim() || "";
  const enabled = Boolean(endpoint) && config.destination !== "disabled";
  const destination: "datadog" | "otlp" | "disabled" = enabled
    ? config.destination === "datadog" || endpoint.includes("datadoghq")
      ? "datadog"
      : "otlp"
    : "disabled";
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 4_000;

  let endpointHost: string | null = null;
  if (endpoint) {
    try {
      endpointHost = new URL(endpoint).host;
    } catch {
      endpointHost = null;
    }
  }

  let exported = 0;
  let failed = 0;
  let lastError: string | null = null;

  async function exportLogs(entries: readonly DatadogLogInput[]): Promise<boolean> {
    if (!enabled || entries.length === 0) {
      return false;
    }

    const payload = buildDatadogLogsPayload(config, entries);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.headers ?? {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        failed += entries.length;
        lastError = scrubSensitiveText(`Logs HTTP ${response.status}`);
        return false;
      }

      exported += entries.length;
      lastError = null;
      return true;
    } catch (err) {
      failed += entries.length;
      lastError = scrubSensitiveText(
        err instanceof Error ? err.message : "Logs export failed",
      );
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    enabled,
    destination,
    exportLogs,
    exportLogAsync(entry: DatadogLogInput): void {
      if (!enabled) return;
      void exportLogs([entry]);
    },
    getStatus(): DatadogPipelineStatus {
      return {
        enabled,
        destination,
        endpointHost,
        exported,
        failed,
        lastError,
      };
    },
  };
}
