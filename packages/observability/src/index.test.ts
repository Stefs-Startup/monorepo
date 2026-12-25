import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDatadogDeepLinks,
  buildDatadogLogsPayload,
  buildDatadogSeriesPayload,
  buildOtlpMetricsPayload,
  buildOtlpTracePayload,
  createDatadogLogsExporter,
  createDatadogMetricsExporter,
  createObservabilityClient,
  createOtlpSpanExporter,
  createTraceContext,
  evaluateSloWindow,
  formatTraceparent,
  parseTraceparent,
  pseudonymizeIdentifier,
  resolveDatadogLogsConfigFromEnv,
  resolveDatadogMetricsConfigFromEnv,
  resolveOtlpConfigFromEnv,
  scrubAttributes,
  scrubHeaders,
  scrubSensitiveText,
  w3cSpanIdToDatadogSpanId,
  w3cTraceIdToDatadogTraceId,
  type ErrorReportEntry,
  type RedMetricSample,
  type StructuredLogEntry,
} from "./index.js";

describe("@cmp/observability (STE-37 / RFC-0004)", () => {
  it("redacts emails, Bearer/OAuth tokens, JWTs, and sensitive query parameters", () => {
    const fakeJwt = [
      "eyJhbGciOiJIUzI1NiJ9",
      "eyJzdWIiOiIxMjM0NTY3ODkwIn0",
      "c2lnbmF0dXJl123",
    ].join(".");
    const fakeOauth = ["ya29", "a0AfH6SMB_secret"].join(".");
    const raw = `User alice.smith@example.com called /api/v1/pulse?access_token=sec123&mode=fast with Bearer ${fakeJwt} and ${fakeOauth}`;
    const scrubbed = scrubSensitiveText(raw);

    assert.equal(scrubbed.includes("alice.smith@example.com"), false);
    assert.equal(scrubbed.includes("sec123"), false);
    assert.equal(scrubbed.includes(fakeOauth), false);
    assert.ok(scrubbed.includes("[REDACTED_EMAIL]"));
    assert.ok(scrubbed.includes("access_token=[REDACTED_PARAM]"));
    assert.ok(scrubbed.includes("[REDACTED_TOKEN]"));
  });

  it("scrubs sensitive HTTP headers and attribute bags at the telemetry boundary", () => {
    const headers = scrubHeaders({
      Authorization: "Bearer super-secret-token",
      Cookie: "session=xyz",
      "X-Trace-User": "bob@company.org",
      Accept: "application/json",
    });

    assert.equal(headers.Authorization, "[REDACTED_HEADER]");
    assert.equal(headers.Cookie, "[REDACTED_HEADER]");
    assert.equal(headers["X-Trace-User"], "[REDACTED_EMAIL]");
    assert.equal(headers.Accept, "application/json");

    const attrs = scrubAttributes({
      email: "bob@company.org",
      token: "abc",
      taskId: "task-tax-receipts",
      note: "Contact carol@company.org",
      durationMs: 42,
      cached: true,
    });
    assert.equal(attrs.email, "[REDACTED]");
    assert.equal(attrs.token, "[REDACTED]");
    assert.equal(attrs.taskId, "task-tax-receipts");
    assert.equal(attrs.note, "Contact [REDACTED_EMAIL]");
    assert.equal(attrs.durationMs, 42);
    assert.equal(attrs.cached, true);
  });

  it("deterministically pseudonymizes user identifiers into 16-hex digests", () => {
    assert.equal(pseudonymizeIdentifier(""), "anonymous");
    assert.equal(pseudonymizeIdentifier("   "), "anonymous");
    assert.equal(pseudonymizeIdentifier(null), "anonymous");

    const idA = pseudonymizeIdentifier("Alice@Example.com ");
    const idB = pseudonymizeIdentifier("alice@example.com");
    assert.equal(idA, idB);
    assert.match(idA, /^[0-9a-f]{16}$/);
  });

  it("creates, formats, and parses W3C traceparent headers", () => {
    const generated = createTraceContext({
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      spanId: "00f067aa0ba902b7",
      sampled: true,
    });
    assert.equal(
      generated.traceparent,
      "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    );

    const parsed = parseTraceparent(generated.traceparent);
    assert.deepEqual(parsed, generated);
    assert.equal(parseTraceparent("invalid-header"), null);
    assert.equal(
      parseTraceparent(
        "00-00000000000000000000000000000000-00f067aa0ba902b7-01",
      ),
      null,
    );
    assert.throws(() =>
      formatTraceparent({ traceId: "short", spanId: "00f067aa0ba902b7", sampled: false }),
    );
  });

  it("emits scrubbed structured logs, RED metrics, and error reports through sinks", () => {
    const logs: StructuredLogEntry[] = [];
    const metrics: RedMetricSample[] = [];
    const errors: ErrorReportEntry[] = [];
    const fixedDate = new Date("2026-11-20T12:00:00.000Z");

    const client = createObservabilityClient({
      service: "pulse-backend",
      now: () => fixedDate,
      sink: {
        onLog: (e) => logs.push(e),
        onMetric: (m) => metrics.push(m),
        onError: (err) => errors.push(err),
      },
    });

    const logEntry = client.log(
      "info",
      "pulse.triage",
      "Triaged by user@example.com",
      {
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        spanId: "00f067aa0ba902b7",
        userId: "user@example.com",
        attributes: { action: "PIN_TOP_3", secret: "do-not-leak" },
      },
    );

    assert.equal(logs.length, 1);
    assert.equal(logEntry.message, "Triaged by [REDACTED_EMAIL]");
    assert.equal(
      logEntry.pseudonymizedUserId,
      pseudonymizeIdentifier("user@example.com"),
    );
    assert.equal(logEntry.attributes.secret, "[REDACTED]");

    const sample = client.recordRequestMetric({
      route: "/api/v1/pulse/state?token=secret123",
      method: "get",
      statusCode: 200,
      durationMs: 84.3,
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    });
    assert.equal(metrics.length, 1);
    assert.equal(sample.route, "/api/v1/pulse/state?token=[REDACTED_PARAM]");
    assert.equal(sample.isError, false);

    const errReport = client.captureError(
      new Error("OAuth failed for user@example.com with Bearer secretToken99"),
      { userId: "user@example.com" },
    );
    assert.equal(errors.length, 1);
    assert.equal(
      errReport.message,
      "OAuth failed for [REDACTED_EMAIL] with [REDACTED_TOKEN]",
    );
  });

  it("evaluates RFC-0004 SLO availability, latency percentiles, and remaining error budget", () => {
    const samples: RedMetricSample[] = Array.from({ length: 200 }, (_, i) => ({
      timestampIso: "2026-11-20T12:00:00.000Z",
      service: "pulse-backend",
      route: "/api/v1/pulse/state",
      method: "GET",
      statusCode: i === 0 ? 503 : 200,
      durationMs: i === 0 ? 450 : 120,
      isError: i === 0,
    }));

    const passingEval = evaluateSloWindow(samples, {
      targetAvailability: 0.995,
      targetLatencyMs: 300,
      targetLatencyRatio: 0.995,
    });
    assert.equal(passingEval.totalRequests, 200);
    assert.equal(passingEval.availabilityRatio, 0.995);
    assert.equal(passingEval.latencyTargetRatio, 0.995);
    assert.equal(passingEval.passesSlo, true);
    assert.equal(passingEval.errorBudgetRemainingRatio, 0);
  });

  it("resolves Datadog and standard OTLP endpoints from environment variables", () => {
    const disabled = resolveOtlpConfigFromEnv(
      { serviceName: "pocket-chef-api" },
      {},
    );
    assert.equal(disabled.destination, "disabled");
    assert.equal(disabled.endpoint, undefined);

    const dd = resolveOtlpConfigFromEnv(
      { serviceName: "pocket-chef-api", serviceVersion: "0.3.0" },
      { DD_API_KEY: "dd-test-key", DD_SITE: "us5.datadoghq.com", DD_ENV: "staging" },
    );
    assert.equal(dd.destination, "datadog");
    assert.equal(dd.endpoint, "https://otlp.us5.datadoghq.com/v1/traces");
    assert.equal(dd.headers?.["dd-api-key"], "dd-test-key");
    assert.equal(dd.deploymentEnv, "staging");

    const std = resolveOtlpConfigFromEnv(
      { serviceName: "pocket-chef-api" },
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: "https://collector.example.com",
        OTEL_EXPORTER_OTLP_HEADERS: "x-custom=hello%20world",
      },
    );
    assert.equal(std.destination, "otlp");
    assert.equal(std.endpoint, "https://collector.example.com/v1/traces");
    assert.equal(std.headers?.["x-custom"], "hello world");
  });

  it("builds Zero-PII OTLP JSON payloads and exports spans over HTTP", async () => {
    const payload = buildOtlpTracePayload(
      { serviceName: "pocket-chef-api", serviceVersion: "0.3.0", deploymentEnv: "dev" },
      [
        {
          traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
          spanId: "00f067aa0ba902b7",
          name: "pocket_chef.turn",
          startTimeMs: 1700000000000,
          endTimeMs: 1700000000250,
          statusCode: "OK",
          attributes: {
            "gen_ai.system": "gemini",
            "gen_ai.prompt": "Hi, my email is alice@example.com",
            "pocket_chef.frame_count": 3,
            "pocket_chef.fallback_used": false,
          },
          events: [
            {
              name: "a2ui.rendered",
              timestampMs: 1700000000200,
              attributes: { token: "secret-should-redact", components: "ChefBubble,QuickReplies" },
            },
          ],
        },
      ],
    );

    const serialized = JSON.stringify(payload);
    assert.equal(serialized.includes("alice@example.com"), false);
    assert.equal(serialized.includes("secret-should-redact"), false);
    assert.ok(serialized.includes("[REDACTED_EMAIL]"));
    assert.ok(serialized.includes("gen_ai.system"));

    let calledUrl = "";
    let calledApiKey = "";
    const exporter = createOtlpSpanExporter({
      serviceName: "pocket-chef-api",
      endpoint: "https://otlp.datadoghq.com/v1/traces",
      headers: { "dd-api-key": "test-key" },
      destination: "datadog",
      fetchImpl: (async (input, init) => {
        calledUrl = String(input);
        const h = init?.headers as Record<string, string> | undefined;
        calledApiKey = h?.["dd-api-key"] ?? "";
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });

    const ok = await exporter.exportSpans([
      {
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        name: "pocket_chef.turn",
        startTimeMs: 1700000000000,
        endTimeMs: 1700000000100,
      },
    ]);
    assert.equal(ok, true);
    assert.equal(calledUrl, "https://otlp.datadoghq.com/v1/traces");
    assert.equal(calledApiKey, "test-key");
    const status = exporter.getStatus();
    assert.equal(status.enabled, true);
    assert.equal(status.destination, "datadog");
    assert.equal(status.endpointHost, "otlp.datadoghq.com");
    assert.equal(status.exportedSpans, 1);
    assert.equal(status.failedSpans, 0);
  });

  it("converts W3C 32-hex traceId and 16-hex spanId to Datadog 64-bit unsigned decimals", () => {
    const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
    const spanId = "00f067aa0ba902b7";

    // Lower 64 bits: 0xa3ce929d0e0e4736 = 11803532876627986230
    assert.equal(w3cTraceIdToDatadogTraceId(traceId), "11803532876627986230");
    // 0x00f067aa0ba902b7 = 67667974448284343
    assert.equal(w3cSpanIdToDatadogSpanId(spanId), "67667974448284343");

    assert.equal(w3cTraceIdToDatadogTraceId("00000000000000000000000000000000"), null);
    assert.equal(w3cTraceIdToDatadogTraceId("not-hex"), null);
    assert.equal(w3cSpanIdToDatadogSpanId("0000000000000000"), null);
    assert.equal(w3cSpanIdToDatadogSpanId("short"), null);
  });

  it("builds safe Datadog deep links for APM traces, logs, and per-trace lookups", () => {
    const baseLinks = buildDatadogDeepLinks("datadoghq.com", "pocket-chef-api");
    assert.equal(baseLinks.site, "datadoghq.com");
    assert.equal(baseLinks.service, "pocket-chef-api");
    assert.equal(
      baseLinks.apmTracesUrl,
      "https://app.datadoghq.com/apm/traces?query=service%3Apocket-chef-api",
    );
    assert.equal(
      baseLinks.logsUrl,
      "https://app.datadoghq.com/logs?query=service%3Apocket-chef-api",
    );
    assert.equal(baseLinks.traceUrl, null);
    assert.equal(baseLinks.traceLogsUrl, null);
    assert.ok(baseLinks.metricsExplorerUrl.startsWith("https://app.datadoghq.com/metric/explorer"));

    const traceLinks = buildDatadogDeepLinks(
      "https://us5.datadoghq.com/",
      "pocket-chef-api",
      "4bf92f3577b34da6a3ce929d0e0e4736",
    );
    assert.equal(traceLinks.site, "us5.datadoghq.com");
    assert.equal(
      traceLinks.traceUrl,
      "https://app.us5.datadoghq.com/apm/traces?query=service%3Apocket-chef-api%20trace_id%3A11803532876627986230",
    );
    assert.equal(
      traceLinks.traceLogsUrl,
      "https://app.us5.datadoghq.com/logs?query=service%3Apocket-chef-api%20trace_id%3A11803532876627986230",
    );

    // Rejects malicious site injection
    const sanitized = buildDatadogDeepLinks("evil.com/phish?x=1", "pocket-chef-api");
    assert.equal(sanitized.site, "evil.com");
    const invalidChars = buildDatadogDeepLinks("javascript:alert(1)", "pocket-chef-api");
    assert.equal(invalidChars.site, "datadoghq.com");
  });

  it("resolves and exports Zero-PII Datadog v2 series and OTLP metrics payloads", async () => {
    const disabled = resolveDatadogMetricsConfigFromEnv(
      { serviceName: "pocket-chef-api" },
      {},
    );
    assert.equal(disabled.destination, "disabled");

    const toggledOff = resolveDatadogMetricsConfigFromEnv(
      { serviceName: "pocket-chef-api" },
      { DD_API_KEY: "secret-key", DD_METRICS_ENABLED: "false" },
    );
    assert.equal(toggledOff.destination, "disabled");

    const ddCfg = resolveDatadogMetricsConfigFromEnv(
      { serviceName: "pocket-chef-api", serviceVersion: "0.3.0" },
      { DD_API_KEY: "dd-secret-key", DD_SITE: "datadoghq.com", DD_ENV: "development" },
    );
    assert.equal(ddCfg.destination, "datadog");
    assert.equal(ddCfg.endpoint, "https://api.datadoghq.com/api/v2/series");
    assert.equal(ddCfg.payloadFormat, "datadog-v2");
    assert.equal(ddCfg.headers?.["dd-api-key"], "dd-secret-key");

    const otlpCfg = resolveDatadogMetricsConfigFromEnv(
      { serviceName: "pocket-chef-api" },
      { OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: "https://collector.example.com/v1/metrics" },
    );
    assert.equal(otlpCfg.destination, "otlp");
    assert.equal(otlpCfg.payloadFormat, "otlp-json");

    const seriesPayload = buildDatadogSeriesPayload(
      { serviceName: "pocket-chef-api", serviceVersion: "0.3.0", deploymentEnv: "dev" },
      [
        {
          name: "pocket_chef.turn.latency_ms",
          value: 142,
          type: "gauge",
          unit: "millisecond",
          tags: {
            surface: "web",
            agent_mode: "gemini",
            email: "alice@example.com",
            dd_api_key: "super-secret",
            note: "Bearer secretToken99",
          },
        },
        {
          name: "pocket_chef.turn.count",
          value: 1,
          type: "count",
          tags: ["surface:android", "health_platform:health_connect"],
        },
      ],
      1700000000,
    );

    const serialized = JSON.stringify(seriesPayload);
    assert.equal(serialized.includes("alice@example.com"), false);
    assert.equal(serialized.includes("super-secret"), false);
    assert.equal(serialized.includes("secretToken99"), false);
    assert.equal(seriesPayload.series.length, 2);
    assert.equal(seriesPayload.series[0]?.type, 3); // gauge
    assert.equal(seriesPayload.series[1]?.type, 1); // count
    assert.ok(seriesPayload.series[0]?.tags.includes("service:pocket-chef-api"));
    assert.ok(seriesPayload.series[0]?.tags.includes("env:dev"));
    assert.ok(seriesPayload.series[0]?.tags.includes("surface:web"));

    const otlpMetricsPayload = buildOtlpMetricsPayload(
      { serviceName: "pocket-chef-api", deploymentEnv: "dev" },
      [
        { name: "pocket_chef.turn.count", value: 1, type: "count", tags: { surface: "web" } },
        { name: "pocket_chef.eval.score_100", value: 94.5, type: "gauge" },
      ],
      1700000000,
    );
    assert.equal(
      otlpMetricsPayload.resourceMetrics[0].scopeMetrics[0].metrics.length,
      2,
    );

    let capturedUrl = "";
    let capturedKey = "";
    let capturedBody = "";
    const exporter = createDatadogMetricsExporter({
      ...ddCfg,
      fetchImpl: (async (input, init) => {
        capturedUrl = String(input);
        const h = init?.headers as Record<string, string> | undefined;
        capturedKey = h?.["dd-api-key"] ?? "";
        capturedBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ errors: [] }), { status: 202 });
      }) as typeof fetch,
    });

    const ok = await exporter.exportMetrics([
      { name: "pocket_chef.turn.latency_ms", value: 88, type: "gauge" },
      { name: "pocket_chef.turn.count", value: 1, type: "count" },
    ]);
    assert.equal(ok, true);
    assert.equal(capturedUrl, "https://api.datadoghq.com/api/v2/series");
    assert.equal(capturedKey, "dd-secret-key");
    assert.equal(capturedBody.includes("dd-secret-key"), false);
    const st = exporter.getStatus();
    assert.equal(st.enabled, true);
    assert.equal(st.destination, "datadog");
    assert.equal(st.endpointHost, "api.datadoghq.com");
    assert.equal(st.exported, 2);
    assert.equal(st.failed, 0);
    assert.equal(st.lastError, null);
  });

  it("resolves and exports Zero-PII correlated Datadog JSON logs with dd.trace_id and otel.trace_id", async () => {
    const disabled = resolveDatadogLogsConfigFromEnv(
      { serviceName: "pocket-chef-api" },
      {},
    );
    assert.equal(disabled.destination, "disabled");

    const toggledOff = resolveDatadogLogsConfigFromEnv(
      { serviceName: "pocket-chef-api" },
      { DD_API_KEY: "dd-key", DD_LOGS_ENABLED: "0" },
    );
    assert.equal(toggledOff.destination, "disabled");

    const cfg = resolveDatadogLogsConfigFromEnv(
      { serviceName: "pocket-chef-api", serviceVersion: "0.3.0" },
      { DD_API_KEY: "dd-logs-secret", DD_SITE: "datadoghq.com", DD_ENV: "development" },
    );
    assert.equal(cfg.destination, "datadog");
    assert.equal(cfg.endpoint, "https://http-intake.logs.datadoghq.com/api/v2/logs");
    assert.equal(cfg.headers?.["dd-api-key"], "dd-logs-secret");

    const logsPayload = buildDatadogLogsPayload(
      {
        serviceName: "pocket-chef-api",
        serviceVersion: "0.3.0",
        deploymentEnv: "development",
        ddSource: "nodejs",
      },
      [
        {
          level: "info",
          event: "pocket_chef.turn",
          message: "Turn completed for alice@example.com with AIzaSyDummySecretKey1234567890",
          traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
          spanId: "00f067aa0ba902b7",
          tags: { surface: "web", agent_mode: "gemini" },
          attributes: {
            turnId: "turn_2",
            userInput: "Email me at bob@example.com",
            dd_api_key: "dd-logs-secret",
            gemini_api_key: "AIzaSyDummySecretKey1234567890",
          },
        },
      ],
      "2026-12-13T14:00:00.000Z",
    );

    assert.equal(logsPayload.length, 1);
    const rec = logsPayload[0]!;
    assert.equal(rec.ddsource, "nodejs");
    assert.equal(rec.service, "pocket-chef-api");
    assert.equal(rec["dd.trace_id"], "11803532876627986230");
    assert.equal(rec["dd.span_id"], "67667974448284343");
    assert.equal(rec["otel.trace_id"], "4bf92f3577b34da6a3ce929d0e0e4736");
    assert.equal(rec["otel.span_id"], "00f067aa0ba902b7");
    assert.ok(rec.ddtags.includes("service:pocket-chef-api"));
    assert.ok(rec.ddtags.includes("surface:web"));

    const serialized = JSON.stringify(logsPayload);
    assert.equal(serialized.includes("alice@example.com"), false);
    assert.equal(serialized.includes("bob@example.com"), false);
    assert.equal(serialized.includes("AIzaSyDummySecretKey1234567890"), false);
    assert.equal(serialized.includes("dd-logs-secret"), false);
    assert.ok(serialized.includes("[REDACTED_EMAIL]"));
    assert.ok(serialized.includes("[REDACTED_API_KEY]"));

    let calledUrl = "";
    let calledKey = "";
    const exporter = createDatadogLogsExporter({
      ...cfg,
      fetchImpl: (async (input, init) => {
        calledUrl = String(input);
        const h = init?.headers as Record<string, string> | undefined;
        calledKey = h?.["dd-api-key"] ?? "";
        return new Response("{}", { status: 202 });
      }) as typeof fetch,
    });

    const ok = await exporter.exportLogs([
      {
        level: "info",
        event: "pocket_chef.turn",
        message: "Turn turn_2 ok",
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        spanId: "00f067aa0ba902b7",
      },
    ]);
    assert.equal(ok, true);
    assert.equal(calledUrl, "https://http-intake.logs.datadoghq.com/api/v2/logs");
    assert.equal(calledKey, "dd-logs-secret");
    const status = exporter.getStatus();
    assert.equal(status.enabled, true);
    assert.equal(status.destination, "datadog");
    assert.equal(status.endpointHost, "http-intake.logs.datadoghq.com");
    assert.equal(status.exported, 1);
    assert.equal(status.failed, 0);
    assert.equal(status.lastError, null);
  });
});
