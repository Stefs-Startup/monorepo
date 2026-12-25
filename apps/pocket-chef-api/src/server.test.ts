import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { cleanGitEnv, FilesystemArtifactStore } from "@cmp/exp-feedback-runtime";
import { A2UI_VERSION, POCKET_CHEF_CATALOG_ID, validateA2UiServerEnvelope, type A2UiServerEnvelope } from "./domain/a2ui.js";
import type { RelationshipMemory } from "./domain/models.js";
import { EvalStore } from "./eval-store.js";
import {
  bootstrapGuestPrReviewArtifact,
  defaultPocketChefBackgroundRegressionRunner,
  defaultPocketChefPreviewBuilder,
  injectFeedbackWidgetIntoPreviewHtml,
  renderEvalsDashboardFromSource,
  stripTemplateExpressionsBalanced,
} from "./feedback.js";
import { createPocketChefApiServer } from "./server.js";

interface ParsedSseEvent {
  id: string;
  event: string;
  data: unknown;
}

async function readSseResponse(
  response: Response,
): Promise<{ events: ParsedSseEvent[]; keepalives: number; rawText: string }> {
  const rawText = await response.text();
  const events: ParsedSseEvent[] = [];
  let keepalives = 0;

  for (const block of rawText.split(/\r?\n\r?\n/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    if (trimmed === ": keepalive") {
      keepalives += 1;
      continue;
    }
    let id = "";
    let event = "message";
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith(":")) {
        keepalives += 1;
      } else if (line.startsWith("id:")) {
        id = line.slice(3).trim();
      } else if (line.startsWith("event:")) {
        event = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      events.push({
        id,
        event,
        data: JSON.parse(dataLines.join("\n")) as unknown,
      });
    }
  }

  return { events, keepalives, rawText };
}

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "pocket-chef-api-test-"));
}

interface PolledFeedbackJob {
  readonly jobId: string;
  readonly status: "running" | "completed" | "failed";
  readonly currentStep: string;
  readonly steps: ReadonlyArray<{ readonly label: string; readonly status: string }>;
  readonly id?: string;
  readonly reviewUrl?: string;
  readonly healed?: boolean;
  readonly error?: string;
  readonly errorCode?: string;
  readonly testReport?: {
    readonly inlinePassed: boolean;
    readonly backgroundStatus: string;
    readonly backgroundSummary?: string;
  };
}

async function pollFeedbackJob(
  baseUrl: string,
  jobId: string,
  timeoutMs = 10_000,
): Promise<PolledFeedbackJob> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/__feedback/jobs/${encodeURIComponent(jobId)}`);
    assert.equal(res.status, 200);
    const job = (await res.json()) as PolledFeedbackJob;
    if (job.status === "completed" || job.status === "failed") {
      return job;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for feedback job ${jobId}`);
}

async function waitForBackgroundTestStatus(
  baseUrl: string,
  artifactId: string,
  timeoutMs = 15_000,
): Promise<{ backgroundStatus: string; backgroundSummary?: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(
      `${baseUrl}/__feedback/artifacts/${encodeURIComponent(artifactId)}`,
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      testReport?: { backgroundStatus: string; backgroundSummary?: string };
    };
    const status = body.testReport?.backgroundStatus;
    if (status && status !== "pending" && status !== "running") {
      return body.testReport!;
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out waiting for background test report for ${artifactId}`);
}

describe("@cmp/pocket-chef-api HTTP, SSE, LLM, Zero-PII & Closed-Loop Calibration (REQ-PC-10, REQ-PC-12, REQ-PC-13, REQ-PC-16)", () => {
  it("serves GET /health and runs full /api/v1/chef/stream SSE lifecycle with W3C traceparent and memory continuity (REQ-PC-10)", async () => {
    const dataDir = makeTempDir();
    const api = createPocketChefApiServer({ dataDir, llmConfig: { providerOverride: "local" } });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      const traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
      const healthRes = await fetch(`${baseUrl}/health`, {
        headers: { traceparent },
      });
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get("traceparent"), traceparent);
      const health = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(health.status, "ok");
      assert.equal(health.protocolVersion, "1.0");
      assert.equal(health.catalogId, POCKET_CHEF_CATALOG_ID);
      assert.equal(health.activeProvider, "local-fallback");
      assert.equal(health.policyRevision, 0);

      // Start SSE turn on /api/v1/chef/stream
      const sessionId = "11111111-1111-4111-8111-111111111111";
      const startRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json", traceparent },
        body: JSON.stringify({ sessionId, inputType: "start" }),
      });
      assert.equal(startRes.status, 200);
      assert.match(startRes.headers.get("content-type") ?? "", /text\/event-stream/);
      assert.equal(startRes.headers.get("traceparent"), traceparent);

      const startSse = await readSseResponse(startRes);
      const metaEvt = startSse.events.find((e) => e.event === "meta");
      const a2uiEvts = startSse.events.filter((e) => e.event === "a2ui");
      const memEvt = startSse.events.find((e) => e.event === "memory");
      const doneEvt = startSse.events.find((e) => e.event === "done");

      assert.ok(metaEvt && memEvt && doneEvt);
      assert.ok(a2uiEvts.length >= 2);
      for (const f of a2uiEvts) {
        assert.equal(validateA2UiServerEnvelope(f.data).valid, true);
      }

      const doneData = doneEvt.data as Record<string, unknown>;
      assert.equal(doneData.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
      assert.equal(doneData.fallbackUsed, false);

      // Turn 1 message honoring supplied memory snapshot cleanly
      const suppliedMem = doneData.memory as RelationshipMemory;
      const msgRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          inputType: "message",
          text: "Why does cacio e pepe clump and how do I make a glossy emulsion?",
          memory: suppliedMem,
        }),
      });
      assert.equal(msgRes.status, 200);
      const msgSse = await readSseResponse(msgRes);
      const msgFrames = msgSse.events
        .filter((e) => e.event === "a2ui")
        .map((e) => e.data as A2UiServerEnvelope);
      assert.ok(
        msgFrames.some(
          (f) =>
            "updateComponents" in f &&
            f.updateComponents.components.some((c) => c.component === "CulinaryNoteCard"),
        ),
      );

      // Turn 2 message followed by notes.save action + graduation
      const msg2Res = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          inputType: "message",
          text: "Thanks! Also how do I get crispy skin on salmon?",
        }),
      });
      const msg2Sse = await readSseResponse(msg2Res);
      const msg2Done = msg2Sse.events.find((e) => e.event === "done")!.data as {
        memory: RelationshipMemory;
      };
      assert.equal(msg2Done.memory.userTurnCount, 2);

      const saveRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          inputType: "action",
          action: {
            version: A2UI_VERSION,
            action: {
              name: "notes.save",
              surfaceId: "__latest_turn__",
              sourceComponentId: "chef_note",
              context: {
                noteId: "note_crispy_salmon",
                title: "Glass-Crisp Salmon Skin",
                category: "Heat Control",
                summary: "Dry skin thoroughly before pan contact.",
                bullets: ["Pat skin dry", "Cook 80% skin-side down"],
              },
            },
          },
        }),
      });
      const saveSse = await readSseResponse(saveRes);
      const saveDone = saveSse.events.find((e) => e.event === "done")!.data as {
        memory: RelationshipMemory;
      };
      assert.equal(saveDone.memory.culinaryNotes.length, 1);

      // REST sessions endpoints delegate to the same engine
      const sessCreate = await fetch(`${baseUrl}/api/v1/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(sessCreate.status, 201);
      const sessJson = (await sessCreate.json()) as { sessionId: string };
      const sessGet = await fetch(`${baseUrl}/api/v1/sessions/${sessJson.sessionId}`);
      assert.equal(sessGet.status, 200);

      const missingGet = await fetch(`${baseUrl}/api/v1/sessions/does-not-exist`);
      assert.equal(missingGet.status, 404);
      const missingStream = await fetch(`${baseUrl}/api/v1/sessions/does-not-exist/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "message", text: "Hello" }),
      });
      assert.equal(missingStream.status, 404);
    } finally {
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("enforces 400 message length, 413 payload limit, 429 rate limit, and 503 stream cap (REQ-PC-10)", async () => {
    const dataDir = makeTempDir();
    const api = createPocketChefApiServer({
      dataDir,
      llmConfig: { providerOverride: "local" },
      maxConcurrentStreams: 2,
      rateLimitPerMinute: 3,
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      // > 2000 char message -> 400
      const longRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: "22222222-2222-4222-8222-222222222222",
          inputType: "message",
          text: "a".repeat(2001),
        }),
      });
      assert.equal(longRes.status, 400);

      // > 64 KB body -> 413
      const hugeRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: "22222222-2222-4222-8222-222222222222",
          inputType: "message",
          text: "x",
          padding: "p".repeat(66_000),
        }),
      });
      assert.equal(hugeRes.status, 413);

      // Rate limit 3 req/min -> 4th returns 429 with Retry-After
      const rateSid = "33333333-3333-4333-8333-333333333333";
      for (let i = 0; i < 3; i += 1) {
        const ok = await fetch(`${baseUrl}/api/v1/chef/stream`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: rateSid, inputType: "start" }),
        });
        assert.equal(ok.status, 200);
        await ok.text();
      }
      const throttled = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: rateSid, inputType: "start" }),
      });
      assert.equal(throttled.status, 429);
      assert.ok(throttled.headers.get("retry-after"));
    } finally {
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("enforces 503 Retry-After when concurrent SSE streams hit capacity and emits : keepalive on slow LLM (REQ-PC-10)", async () => {
    const dataDir = makeTempDir();
    // Mock slow Gemini upstream that waits 120ms before returning valid SSE
    let seenGoogleKey = "";
    const mockUpstream = http.createServer((req, res) => {
      seenGoogleKey = String(req.headers["x-goog-api-key"] ?? "");
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const a2uiPayload = JSON.stringify([
          {
            version: "1.0",
            createSurface: {
              surfaceId: "turn_2",
              catalogId: POCKET_CHEF_CATALOG_ID,
              sendDataModel: true,
              components: [
                { id: "root", component: "ColumnShell", children: ["bubble"] },
                { id: "bubble", component: "ChefBubble", text: "Slow roasted garlic chicken works great tonight." },
              ],
              dataModel: {},
            },
          },
        ]);
        res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: a2uiPayload }] } }] })}\n\n`);
        res.end();
      }, 120);
    });
    await new Promise<void>((resolve) => mockUpstream.listen(0, "127.0.0.1", resolve));
    const upAddr = mockUpstream.address() as { port: number };

    const api = createPocketChefApiServer({
      dataDir,
      maxConcurrentStreams: 1,
      keepaliveIntervalMs: 30,
      llmConfig: {
        providerOverride: "gemini",
        geminiApiKey: "fake-gemini-key",
        geminiBaseUrl: `http://127.0.0.1:${upAddr.port}`,
        firstByteTimeoutMs: 2000,
        totalTimeoutMs: 4000,
      },
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      const p1 = fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: "44444444-4444-4444-8444-444444444444",
          inputType: "message",
          text: "Dinner idea please",
        }),
      });

      // Wait 35ms so p1 is actively in-flight holding the 1 stream slot
      await new Promise((r) => setTimeout(r, 35));
      const p2 = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: "55555555-5555-4555-8555-555555555555",
          inputType: "message",
          text: "Second stream",
        }),
      });
      assert.equal(p2.status, 503);
      assert.equal(p2.headers.get("retry-after"), "5");

      const res1 = await p1;
      assert.equal(res1.status, 200);
      const sse1 = await readSseResponse(res1);
      assert.equal(seenGoogleKey, "fake-gemini-key");
      assert.ok(sse1.keepalives >= 1, "Expected keepalive comments while awaiting slow upstream");
      const done1 = sse1.events.find((e) => e.event === "done")!.data as {
        agentMode: string;
        fallbackUsed: boolean;
      };
      assert.equal(done1.agentMode, "gemini");
      assert.equal(done1.fallbackUsed, false);

      const badExport = await fetch(`${baseUrl}/api/v1/evals/export?format=xml`);
      assert.equal(badExport.status, 400);
    } finally {
      await api.close();
      await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("streams Gemini, OpenAI, and Anthropic SSE adapters, injects <eval_loop_calibration>, falls back on 429/500/timeout/malformed, and blocks LLM allergen leaks (REQ-PC-10, REQ-PC-12)", async () => {
    const dataDir = makeTempDir();
    let seenOpenAiHeader = "";
    let seenAnthropicHeader = "";
    let seenSystemPrompt = "";
    let mode: "ok_openai" | "ok_anthropic" | "err_500" | "malformed" | "stall" | "leak_sesame" = "ok_openai";

    const mockUpstream = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const bodyStr = Buffer.concat(chunks).toString("utf8");

      if (req.url?.includes("/v1/chat/completions")) {
        seenOpenAiHeader = String(req.headers.authorization ?? "");
        seenSystemPrompt = bodyStr;
      } else if (req.url?.includes("/v1/messages")) {
        seenAnthropicHeader = String(req.headers["anthropic-version"] ?? "");
        seenSystemPrompt = bodyStr;
      } else {
        seenSystemPrompt = bodyStr;
      }

      if (mode === "err_500") {
        res.writeHead(500);
        res.end("Upstream Error");
        return;
      }
      if (mode === "stall") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        // Stall past timeout without sending bytes
        setTimeout(() => {
          if (!res.writableEnded) res.end();
        }, 400);
        return;
      }
      if (mode === "malformed") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("data: {not-valid-json\n\n");
        res.end();
        return;
      }

      const validTurn = JSON.stringify([
        {
          version: "1.0",
          createSurface: {
            surfaceId: "turn_2",
            catalogId: POCKET_CHEF_CATALOG_ID,
            sendDataModel: true,
            components: [
              { id: "root", component: "ColumnShell", children: ["bubble"] },
              {
                id: "bubble",
                component: "ChefBubble",
                text:
                  mode === "leak_sesame"
                    ? "Try sizzling sesame oil and tahini glaze over noodles!"
                    : "Sear dry chicken thighs 6 min over medium-high heat for crisp golden skin.",
              },
            ],
            dataModel: {},
          },
        },
      ]);

      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (mode === "ok_openai") {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: validTurn } }] })}\n\n`);
        res.write("data: [DONE]\n\n");
      } else if (mode === "ok_anthropic") {
        res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { text: validTurn } })}\n\n`);
        res.write("event: message_stop\ndata: {}\n\n");
      } else if (mode === "leak_sesame") {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: validTurn } }] })}\n\n`);
        res.write("data: [DONE]\n\n");
      }
      res.end();
    });

    await new Promise<void>((resolve) => mockUpstream.listen(0, "127.0.0.1", resolve));
    const upAddr = mockUpstream.address() as { port: number };
    const upBase = `http://127.0.0.1:${upAddr.port}`;

    // Test OpenAI valid + leak block + timeout/error fallback
    const apiOpenAi = createPocketChefApiServer({
      dataDir,
      llmConfig: {
        providerOverride: "openai",
        openaiApiKey: "sk-test-openai-secret",
        openaiBaseUrl: upBase,
        firstByteTimeoutMs: 120,
        totalTimeoutMs: 250,
      },
    });
    const { baseUrl: url1 } = await apiOpenAi.listen(0, "127.0.0.1");

    try {
      const okRes = await fetch(`${url1}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: "66666666-6666-4666-8666-666666666666",
          inputType: "message",
          text: "How do I sear chicken thighs?",
        }),
      });
      const okSse = await readSseResponse(okRes);
      assert.equal(seenOpenAiHeader, "Bearer sk-test-openai-secret");
      assert.ok(seenSystemPrompt.includes("<eval_loop_calibration"));
      assert.equal((okSse.events.find((e) => e.event === "done")!.data as { agentMode: string }).agentMode, "openai");

      // Adversarial LLM leak when SESAME allergy active -> MUST block & fall back safely!
      mode = "leak_sesame";
      const leakRes = await fetch(`${url1}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: "77777777-7777-4777-8777-777777777777",
          inputType: "message",
          text: "I have a sesame allergy, what should I cook?",
        }),
      });
      const leakSse = await readSseResponse(leakRes);
      const leakWire = JSON.stringify(leakSse.events.filter((e) => e.event === "a2ui"));
      assert.equal(leakWire.toLowerCase().includes("tahini"), false);
      assert.equal(leakWire.toLowerCase().includes("sesame oil"), false);
      const leakDone = leakSse.events.find((e) => e.event === "done")!.data as {
        fallbackUsed: boolean;
        agentMode: string;
      };
      assert.equal(leakDone.fallbackUsed, true);
      assert.equal(leakDone.agentMode, "local-fallback");

      const sumRes = await fetch(`${url1}/api/v1/evals/summary`);
      const sumJson = (await sumRes.json()) as { allergenBlocks: number };
      assert.ok(sumJson.allergenBlocks >= 1);

      // Error 500, malformed JSON, and stall timeout fall back cleanly within <= 250ms
      for (const failMode of ["err_500", "malformed", "stall"] as const) {
        mode = failMode;
        const t0 = Date.now();
        const fbRes = await fetch(`${url1}/api/v1/chef/stream`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: "88888888-8888-4888-8888-888888888888",
            inputType: "message",
            text: "Quick 15m ideas",
          }),
        });
        const fbSse = await readSseResponse(fbRes);
        const dt = Date.now() - t0;
        assert.ok(dt < 300, `Fallback for ${failMode} took ${dt}ms`);
        const done = fbSse.events.find((e) => e.event === "done")!.data as { fallbackUsed: boolean };
        assert.equal(done.fallbackUsed, true);
      }
    } finally {
      await apiOpenAi.close();
    }

    // Test Anthropic adapter
    mode = "ok_anthropic";
    const apiAnthropic = createPocketChefApiServer({
      dataDir,
      llmConfig: {
        providerOverride: "anthropic",
        anthropicApiKey: "sk-ant-test-key",
        anthropicBaseUrl: upBase,
      },
    });
    const { baseUrl: url2 } = await apiAnthropic.listen(0, "127.0.0.1");
    try {
      const antRes = await fetch(`${url2}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: "99999999-9999-4999-8999-999999999999",
          inputType: "message",
          text: "Chicken idea",
        }),
      });
      const antSse = await readSseResponse(antRes);
      assert.equal(seenAnthropicHeader, "2023-06-01");
      assert.equal((antSse.events.find((e) => e.event === "done")!.data as { agentMode: string }).agentMode, "anthropic");
    } finally {
      await apiAnthropic.close();
      await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("scrubs Zero-PII in eval ingestion/export/dashboard and adapts turn_N+1 immediately via closed-loop calibration (REQ-PC-13)", async () => {
    const dataDir = makeTempDir();
    const api = createPocketChefApiServer({ dataDir, llmConfig: { providerOverride: "local" } });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    const fakeJwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.signaturepart123";
    const rawEmail = "chef.tester@example.com";
    const rawBearer = "Bearer super_secret_token_987";
    const rawOauth = "ya29.a0AfH6SMB_raw_oauth";

    try {
      // Batch validation checks
      const emptyBatch = await fetch(`${baseUrl}/api/v1/evals/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: [] }),
      });
      assert.equal(emptyBatch.status, 400);

      const badTag = await fetch(`${baseUrl}/api/v1/evals/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: "bad-1",
          sessionId: "s1",
          turnId: "turn_2",
          rating: "down",
          reasonTag: "nonexistent_tag",
        }),
      });
      assert.equal(badTag.status, 400);

      // Submit feedback containing PII + calibration tags (with duplicate eventId)
      const fbPayload = {
        items: [
          {
            eventId: "fb-evt-1",
            sessionId: rawEmail, // Non-UUID actor MUST be pseudonymized!
            turnId: "turn_2",
            rating: "down",
            tags: ["overbearing", "too_pushy", "felt_scripted", "too_generic"],
            reasonTag: "too_pushy",
            comment: `Contact ${rawEmail} with ${rawBearer} ${rawOauth} ${fakeJwt}`,
            provider: "local-fallback",
            userTurnNumber: 2,
          },
          {
            eventId: "fb-evt-1", // duplicate
            sessionId: rawEmail,
            turnId: "turn_2",
            rating: "down",
            reasonTag: "too_pushy",
          },
        ],
      };

      const fbRes = await fetch(`${baseUrl}/api/v1/evals/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fbPayload),
      });
      assert.equal(fbRes.status, 202);
      const fbJson = (await fbRes.json()) as {
        accepted: number;
        deduplicated: number;
        policyRevision: number;
        activePolicy: {
          suppressProactiveQuestions: boolean;
          suppressUnsolicitedGraduations: boolean;
          avoidGenericCheckins: boolean;
          preferCulinaryCraftDetail: boolean;
          maxQuickReplies: number;
        };
      };
      assert.equal(fbJson.accepted, 1);
      assert.equal(fbJson.deduplicated, 1);
      assert.equal(fbJson.policyRevision, 1);
      assert.equal(fbJson.activePolicy.suppressUnsolicitedGraduations, true);
      assert.equal(fbJson.activePolicy.suppressProactiveQuestions, true);
      assert.equal(fbJson.activePolicy.preferCulinaryCraftDetail, true);
      assert.equal(fbJson.activePolicy.maxQuickReplies, 3);

      // Submit implicit signals
      const sigRes = await fetch(`${baseUrl}/api/v1/evals/signal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [
            {
              eventId: "sig-1",
              sessionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              turnId: "turn_2",
              signalType: "graduation_declined",
              attributes: { email: rawEmail, detail: rawOauth },
            },
          ],
        }),
      });
      assert.equal(sigRes.status, 202);

      // Verify Zero-PII across exports & /evals HTML dashboard
      for (const endpoint of [
        "/api/v1/evals/export?format=jsonl",
        "/api/v1/evals/export?format=dataset",
        "/evals",
      ]) {
        const expRes = await fetch(`${baseUrl}${endpoint}`);
        assert.equal(expRes.status, 200);
        const text = await expRes.text();
        assert.equal(text.includes(rawEmail), false, `PII email leaked in ${endpoint}`);
        assert.equal(text.includes("super_secret_token_987"), false, `Bearer leaked in ${endpoint}`);
        assert.equal(text.includes("a0AfH6SMB_raw_oauth"), false, `ya29 leaked in ${endpoint}`);
        assert.equal(text.includes("signaturepart123"), false, `JWT leaked in ${endpoint}`);
      }

      // Verify immediate turn_N+1 behavioral adaptation WITHOUT restarting server
      const sid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
      const nextTurnRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sid,
          inputType: "message",
          text: "We have chicken thighs and baby spinach",
          memory: {
            userTurnCount: 2,
            learnedFacts: [],
            hardAllergens: [],
            knownIngredients: [],
            groceryList: [],
            spendEntries: [],
            savedSpots: [],
            culinaryNotes: [],
            graduatedModules: [],
            declinedOffers: [],
            vetoedVenueIds: [],
            preferQuietSpots: false,
            askedTopics: [],
          },
        }),
      });
      const nextSse = await readSseResponse(nextTurnRes);
      const nextMeta = nextSse.events.find((e) => e.event === "meta")!.data as {
        calibrationVersion: number;
        activeDirectives: string[];
      };
      assert.equal(nextMeta.calibrationVersion, 1);
      assert.ok(nextMeta.activeDirectives.includes("DEFER_GRADUATION_OFFERS"));
      assert.ok(nextMeta.activeDirectives.includes("INCREASE_CULINARY_SPECIFICITY"));

      // Must suppress unsolicited GraduationOfferCard & emit 0 '?' in ChefBubble
      const frames = nextSse.events
        .filter((e) => e.event === "a2ui")
        .map((e) => e.data as A2UiServerEnvelope);
      const gradCards = frames.filter(
        (f) =>
          "updateComponents" in f &&
          f.updateComponents.components.some((c) => c.component === "GraduationOfferCard"),
      );
      assert.equal(gradCards.length, 0);

      for (const f of frames) {
        if ("createSurface" in f) {
          for (const c of f.createSurface.components ?? []) {
            if (c.component === "ChefBubble" && typeof c.text === "string") {
              assert.equal((c.text.match(/\?/g) ?? []).length, 0);
            }
          }
        }
      }

      // Verify behavior-policy.json hydrates across EvalStore restart
      const reloadedStore = new EvalStore({ dataDir });
      assert.equal(reloadedStore.getActivePolicy().revision, 1);
      assert.equal(reloadedStore.getActivePolicy().suppressUnsolicitedGraduations, true);
    } finally {
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("embeds <cmp-feedback> on /evals, serves /cmp-feedback-widget.js, and handles /__feedback/* runtime artifact triage", async () => {
    const dataDir = makeTempDir();
    const feedbackRepoRoot = makeTempDir();
    const feedbackArtifactsDir = path.join(dataDir, "feedback-artifacts");

    const runGit = (args: string[]) =>
      execFileSync("git", args, { cwd: feedbackRepoRoot, env: cleanGitEnv(), stdio: "pipe" });
    runGit(["init", "-b", "main"]);
    runGit(["config", "user.name", "Test User"]);
    runGit(["config", "user.email", "test@example.com"]);
    fs.mkdirSync(path.join(feedbackRepoRoot, "apps/pocket-chef-api/src"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/eval-store.ts"),
      "export const INITIAL = true;\n",
      "utf8",
    );
    runGit(["add", "."]);
    runGit(["commit", "-m", "chore: initial"]);

    let mode: "valid" | "fence_violation" = "valid";

    const mockFetch = async (): Promise<Response> => {
      const content =
        mode === "fence_violation"
          ? JSON.stringify({
              summary: "Unsafe path",
              changes: [{ path: "../../etc/passwd", action: "modify", content: "root:x:0:0" }],
            })
          : JSON.stringify({
              summary: "Add subtitle note to Pocket Chef evals dashboard",
              changes: [
                {
                  path: "apps/pocket-chef-api/src/eval-store.ts",
                  action: "modify",
                  content: "// simulated refined eval-store\nexport const REFINED = true;\n",
                },
              ],
            });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const api = createPocketChefApiServer({
      dataDir,
      llmConfig: { providerOverride: "local" },
      feedbackRepoRoot,
      feedbackArtifactsDir,
      feedbackModelRouterOptions: {
        fetchImpl: mockFetch,
        poolCredentials: { openai: "sk-test-pool-token" },
      },
      feedbackPreviewBuilder: async ({ previewDir }) => {
        fs.mkdirSync(previewDir, { recursive: true });
        fs.writeFileSync(path.join(previewDir, "index.html"), "<h1>Preview OK</h1>", "utf8");
      },
      feedbackBackgroundTestRunner: async () => ({
        ok: true,
        summary: "stubbed background regression",
      }),
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      // 1. /evals embeds <cmp-feedback> and widget script
      const evalsRes = await fetch(`${baseUrl}/evals`);
      assert.equal(evalsRes.status, 200);
      const evalsHtml = await evalsRes.text();
      assert.ok(evalsHtml.includes('data-feature-id="pocket-chef-evals"'));
      assert.ok(evalsHtml.includes("<cmp-feedback"));
      assert.ok(evalsHtml.includes('endpoint="/__feedback/submit"'));
      assert.ok(evalsHtml.includes('src="/cmp-feedback-widget.js"'));
      assert.ok(evalsHtml.includes('href="/__feedback/review"'));

      // 2. /cmp-feedback-widget.js serves the standalone widget bundle
      const widgetRes = await fetch(`${baseUrl}/cmp-feedback-widget.js`);
      assert.equal(widgetRes.status, 200);
      assert.match(widgetRes.headers.get("content-type") ?? "", /javascript/);
      const widgetJs = await widgetRes.text();
      assert.ok(widgetJs.includes("cmp-feedback"));
      assert.ok(widgetJs.includes("exp-feedback-widget"));

      // 3. /__feedback/features and /__feedback/preview/active
      const featRes = await fetch(`${baseUrl}/__feedback/features`);
      assert.equal(featRes.status, 200);
      const featJson = (await featRes.json()) as { features: Array<{ featureId: string }> };
      assert.ok(featJson.features.some((f) => f.featureId === "pocket-chef-evals"));
      assert.ok(featJson.features.some((f) => f.featureId === "pocket-chef-coach"));

      const activeRes = await fetch(`${baseUrl}/__feedback/preview/active`);
      assert.equal(activeRes.status, 200);
      assert.deepEqual(await activeRes.json(), { activeArtifactId: null });

      // 4. POST /__feedback/jobs queues an async job (202) & GET /__feedback/jobs/:id completes with artifact
      const jobRes = await fetch(`${baseUrl}/__feedback/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Clarify approval rate subtitle on /evals",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            cssSelector: "body",
            domSnippet: "<h1>Pocket Chef</h1>",
            consoleErrors: [],
          },
          modelConfig: {
            provider: "openai",
            model: "gpt-4o-mini",
            mode: "pool",
          },
        }),
      });
      assert.equal(jobRes.status, 202);
      const queued = (await jobRes.json()) as {
        jobId: string;
        status: string;
        steps: Array<{ label: string; status: string }>;
      };
      assert.ok(queued.jobId);
      assert.equal(queued.status, "running");
      assert.ok(queued.steps.length >= 4);

      const completedJob = await pollFeedbackJob(baseUrl, queued.jobId);
      assert.equal(completedJob.status, "completed");
      assert.ok(completedJob.id);
      assert.ok(completedJob.reviewUrl && completedJob.reviewUrl.includes(completedJob.id));

      const reviewRes = await fetch(`${baseUrl}${completedJob.reviewUrl}`);
      assert.equal(reviewRes.status, 200);
      const reviewHtml = await reviewRes.text();
      assert.ok(reviewHtml.includes(completedJob.id));

      const rejectRes = await fetch(`${baseUrl}/__feedback/artifacts/${completedJob.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Tested in integration suite" }),
      });
      assert.equal(rejectRes.status, 200);
      const rejected = (await rejectRes.json()) as { status: string };
      assert.equal(rejected.status, "rejected");

      // 5. Fence-violating patch returns HTTP 422
      mode = "fence_violation";
      const fenceRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Try writing outside allowed globs",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            cssSelector: "body",
            domSnippet: "<h1>Pocket Chef</h1>",
            consoleErrors: [],
          },
          modelConfig: {
            provider: "openai",
            model: "gpt-4o-mini",
            mode: "pool",
          },
        }),
      });
      assert.equal(fenceRes.status, 422);
    } finally {
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(feedbackRepoRoot, { recursive: true, force: true });
    }
  });

  it("injects fenced eval-store.ts source, rejects invalid TS via default verifyWorktree, and builds live /evals preview HTML", async () => {
    const dataDir = makeTempDir();
    const feedbackRepoRoot = makeTempDir();
    const feedbackArtifactsDir = path.join(dataDir, "feedback-artifacts");

    const runGit = (args: string[]) =>
      execFileSync("git", args, { cwd: feedbackRepoRoot, env: cleanGitEnv(), stdio: "pipe" });
    runGit(["init", "-b", "main"]);
    runGit(["config", "user.name", "Test User"]);
    runGit(["config", "user.email", "test@example.com"]);
    fs.mkdirSync(path.join(feedbackRepoRoot, "apps/pocket-chef-api/src"), {
      recursive: true,
    });
    const initialEvalStore = [
      "export class EvalStore {",
      "  renderDashboardHtml(): string {",
      "    const summary = { policyRevision: 1, totalTraces: 0, allergenBlocks: 0, totalFeedback: 0, approvalRate: 1, graduationAcceptanceRate: 1, sloWindow: { p95LatencyMs: 0 } };",
      "    const directiveRows = '';",
      "    const reasonRows = '';",
      "    const signalRows = '';",
      "    const recentNotes = '';",
      "    return `<!DOCTYPE html>",
      '<html lang="en">',
      "<head><title>Pocket Chef Eval Dashboard</title></head>",
      '<body data-feature-id="pocket-chef-evals">',
      "  <h1>Initial Eval Dashboard</h1>",
      "  <p>Policy revision: <strong>${summary.policyRevision}</strong></p>",
      "  <ul>${directiveRows}</ul>",
      "  <table><tbody>${reasonRows}</tbody></table>",
      "  <table><tbody>${signalRows}</tbody></table>",
      "  <ul>${recentNotes}</ul>",
      '  <cmp-feedback feature-id="pocket-chef-evals" endpoint="/__feedback/submit" label="Refine Feature"></cmp-feedback>',
      '  <script type="module" src="/cmp-feedback-widget.js"></script>',
      "</body>",
      "</html>`;",
      "  }",
      "}",
      "",
    ].join("\n");
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/eval-store.ts"),
      initialEvalStore,
      "utf8",
    );
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "SECRET_OUTSIDE_FENCE.md"),
      "OUTSIDE_FENCE_SHOULD_NOT_BE_SENT\n",
      "utf8",
    );
    runGit(["add", "."]);
    runGit(["commit", "-m", "chore: initial eval-store"]);

    let mode: "invalid_ts" | "valid_evals" = "invalid_ts";
    let capturedPromptBody = "";

    const mockFetch = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      capturedPromptBody = String(init?.body ?? "");
      const patchedEvalStore = initialEvalStore.replace(
        "<h1>Initial Eval Dashboard</h1>",
        "<h1>Refined Pocket Chef Evals Preview</h1>",
      );
      const content =
        mode === "invalid_ts"
          ? JSON.stringify({
              summary: "Broken TS",
              changes: [
                {
                  path: "apps/pocket-chef-api/src/eval-store.ts",
                  action: "modify",
                  content: "export const BROKEN_SYNTAX = ;\n",
                },
              ],
            })
          : JSON.stringify({
              summary: "Update /evals heading",
              changes: [
                {
                  path: "apps/pocket-chef-api/src/eval-store.ts",
                  action: "modify",
                  content: patchedEvalStore,
                },
              ],
            });
      return new Response(
        JSON.stringify({ choices: [{ message: { content } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    // Uses default verifyWorktree AND default /evals previewBuilder!
    const api = createPocketChefApiServer({
      dataDir,
      llmConfig: { providerOverride: "local" },
      feedbackRepoRoot,
      feedbackArtifactsDir,
      feedbackModelRouterOptions: {
        fetchImpl: mockFetch,
        poolCredentials: { openai: "sk-test-pool-token" },
      },
      feedbackBackgroundTestRunner: async () => ({
        ok: true,
        summary: "stubbed background regression",
      }),
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      // 1. Broken TypeScript syntax fails default verifyWorktree -> HTTP 422, 0 artifacts
      const badRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Update evals title",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "h1",
            domSnippet: "<h1>Initial Eval Dashboard</h1>",
            consoleErrors: [],
          },
          modelConfig: { provider: "openai", model: "gpt-4o-mini", mode: "pool" },
        }),
      });
      assert.equal(badRes.status, 422);
      const badJson = (await badRes.json()) as { error: string };
      assert.match(badJson.error, /TypeScript/i);

      // Verify fenced source context WAS injected and out-of-glob file was NOT
      assert.ok(capturedPromptBody.includes("Initial Eval Dashboard"));
      assert.equal(capturedPromptBody.includes("OUTSIDE_FENCE_SHOULD_NOT_BE_SENT"), false);

      // Verify 0 artifacts written after failed verification
      const listAfterFail = (await (await fetch(`${baseUrl}/__feedback/artifacts`)).json()) as {
        artifacts: unknown[];
      };
      assert.equal(listAfterFail.artifacts.length, 0);

      // 2. Valid patched eval-store.ts passes default verifyWorktree and renders live /evals preview HTML
      mode = "valid_evals";
      const okRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Rename dashboard heading to Refined Pocket Chef Evals Preview",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "h1",
            domSnippet: "<h1>Initial Eval Dashboard</h1>",
            consoleErrors: [],
          },
          modelConfig: { provider: "openai", model: "gpt-4o-mini", mode: "pool" },
        }),
      });
      assert.equal(okRes.status, 201);
      const artifact = (await okRes.json()) as { id: string; status: string };
      assert.equal(artifact.status, "pending_review");

      const previewRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(artifact.id)}/preview/index.html`,
      );
      assert.equal(previewRes.status, 200);
      assert.equal(previewRes.headers.get("content-security-policy"), "sandbox allow-scripts");
      const previewHtml = await previewRes.text();
      assert.ok(previewHtml.includes("<!DOCTYPE html>"));
      assert.ok(previewHtml.includes("Refined Pocket Chef Evals Preview"));
      assert.ok(previewHtml.includes("Live /evals Preview"));
      assert.equal(previewHtml.includes("${summary."), false);
      assert.equal(previewHtml.includes("<cmp-feedback"), false);
      assert.equal(previewHtml.includes("cmp-feedback-widget.js"), false);

      // 3. Before (baseline-preview) renders unmodified baseRef /evals HTML with CSP sandbox
      const baselineRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(artifact.id)}/baseline-preview/index.html`,
      );
      assert.equal(baselineRes.status, 200);
      assert.equal(baselineRes.headers.get("content-security-policy"), "sandbox allow-scripts");
      const baselineHtml = await baselineRes.text();
      assert.ok(baselineHtml.includes("<!DOCTYPE html>"));
      assert.ok(baselineHtml.includes("Initial Eval Dashboard"));
      assert.equal(baselineHtml.includes("Refined Pocket Chef Evals Preview"), false);
      assert.equal(baselineHtml.includes("<cmp-feedback"), false);
      assert.equal(baselineHtml.includes("cmp-feedback-widget.js"), false);

      // 4. /__feedback/artifacts/:id, /:id/pr, and /__feedback/review report mergeable + Before/After iframes
      const prRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(artifact.id)}/pr`,
      );
      assert.equal(prRes.status, 200);
      const prJson = (await prRes.json()) as {
        mergeability: { mergeable: boolean; targetRef: string; branchName: string };
        prPayload: { mergeable: boolean; baseRef: string; title: string; body: string };
        testReport: { inlinePassed: boolean; passedCount: number; totalCount: number };
      };
      assert.equal(prJson.mergeability.mergeable, true);
      assert.equal(prJson.mergeability.targetRef, "main");
      assert.equal(prJson.prPayload.mergeable, true);
      assert.equal(prJson.prPayload.baseRef, "main");
      assert.equal(
        prJson.prPayload.body.includes("http://127.0.0.1"),
        false,
        "PR body must not emit unreachable loopback preview URLs",
      );
      assert.ok(prJson.prPayload.body.includes("guest-pr-preview.sh"));
      assert.ok(prJson.prPayload.body.includes("Co-authored-by:"));
      assert.equal(prJson.testReport.inlinePassed, true);
      assert.ok(prJson.testReport.passedCount >= 1);

      const reviewHtml = await (
        await fetch(`${baseUrl}/__feedback/review?id=${encodeURIComponent(artifact.id)}`)
      ).text();
      assert.ok(reviewHtml.includes("baseline-preview/index.html"));
      assert.ok(reviewHtml.includes("preview/index.html"));
      assert.ok(reviewHtml.includes('data-mergeable="true"'));
      assert.ok(reviewHtml.includes("Mergeable"));

      // 5. Diverging main causes live mergeability to flip to false
      fs.writeFileSync(
        path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/eval-store.ts"),
        initialEvalStore.replace("<h1>Initial Eval Dashboard</h1>", "<h1>Diverged Main Heading</h1>"),
        "utf8",
      );
      runGit(["add", "apps/pocket-chef-api/src/eval-store.ts"]);
      runGit(["commit", "-m", "chore: diverge main eval-store"]);

      const conflictPrRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(artifact.id)}/pr`,
      );
      assert.equal(conflictPrRes.status, 200);
      const conflictPrJson = (await conflictPrRes.json()) as {
        mergeability: { mergeable: boolean; reason?: string };
        prPayload: { mergeable: boolean };
      };
      assert.equal(conflictPrJson.mergeability.mergeable, false);
      assert.equal(conflictPrJson.prPayload.mergeable, false);
    } finally {
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(feedbackRepoRoot, { recursive: true, force: true });
    }
  });

  it("exposes GET /__feedback/health preflight, records 401/504/422 failures into EvalStore, and renders broken-loop alert on /evals", async () => {
    const dataDir = makeTempDir();
    const feedbackRepoRoot = makeTempDir();
    const feedbackArtifactsDir = path.join(dataDir, "feedback-artifacts");

    const runGit = (args: string[]) =>
      execFileSync("git", args, { cwd: feedbackRepoRoot, env: cleanGitEnv(), stdio: "pipe" });
    runGit(["init", "-b", "main"]);
    runGit(["config", "user.name", "Test User"]);
    runGit(["config", "user.email", "test@example.com"]);
    fs.mkdirSync(path.join(feedbackRepoRoot, "apps/pocket-chef-api/src"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/eval-store.ts"),
      "export const INITIAL = true;\n",
      "utf8",
    );
    runGit(["add", "."]);
    runGit(["commit", "-m", "chore: initial"]);

    const savedGeminiKey = process.env.GEMINI_API_KEY;
    const savedOpenAiKey = process.env.OPENAI_API_KEY;
    const savedAnthropicKey = process.env.ANTHROPIC_API_KEY;
    const savedGithubToken = process.env.GITHUB_TOKEN;
    const savedFeedbackGithubRepo = process.env.FEEDBACK_GITHUB_REPO;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GITHUB_TOKEN;
    delete process.env.FEEDBACK_GITHUB_REPO;

    let fetchBehavior: "timeout" | "fence_fail" | "success" = "timeout";
    const mockFetch = async (): Promise<Response> => {
      if (fetchBehavior === "timeout") {
        const abortErr = new Error("The operation was aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      const content =
        fetchBehavior === "fence_fail"
          ? JSON.stringify({
              summary: "Out of fence",
              changes: [{ path: "README.md", action: "modify", content: "bad\n" }],
            })
          : JSON.stringify({
              summary: "Valid refinement",
              changes: [
                {
                  path: "apps/pocket-chef-api/src/eval-store.ts",
                  action: "modify",
                  content: "export const INITIAL = false;\n",
                },
              ],
            });
      return new Response(
        JSON.stringify({ choices: [{ message: { content } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const api = createPocketChefApiServer({
      dataDir,
      llmConfig: { providerOverride: "local" },
      feedbackRepoRoot,
      feedbackArtifactsDir,
      feedbackModelRouterOptions: {
        fetchImpl: mockFetch,
        defaultTimeoutMs: 50,
      },
      feedbackPreviewBuilder: async ({ previewDir }) => {
        fs.mkdirSync(previewDir, { recursive: true });
        fs.writeFileSync(path.join(previewDir, "index.html"), "<h1>OK</h1>", "utf8");
      },
      feedbackBackgroundTestRunner: async () => ({
        ok: true,
        summary: "stubbed background regression",
      }),
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      // 1. Preflight GET /__feedback/health reports missingDefaultKey + degraded when GEMINI_API_KEY is unset
      const preflightRes = await fetch(`${baseUrl}/__feedback/health`);
      assert.equal(preflightRes.status, 200);
      const preflight = (await preflightRes.json()) as {
        ok: boolean;
        status: string;
        configuredProviders: { gemini: boolean; openai: boolean; anthropic: boolean };
        defaultProvider: string;
        missingDefaultKey: boolean;
        githubPrConfigured: boolean;
        githubRepo: string | null;
        consecutiveFailures: number;
        lastFailureCode: number | null;
        remediation: string | null;
      };
      assert.equal(preflight.ok, false);
      assert.equal(preflight.status, "degraded");
      assert.equal(preflight.defaultProvider, "gemini");
      assert.equal(preflight.missingDefaultKey, true);
      assert.equal(preflight.githubPrConfigured, false);
      assert.equal(preflight.githubRepo, null);
      assert.deepEqual(preflight.configuredProviders, {
        gemini: false,
        openai: false,
        anthropic: false,
      });
      assert.equal(preflight.consecutiveFailures, 0);
      assert.equal(preflight.lastFailureCode, null);
      assert.ok(preflight.remediation && preflight.remediation.includes("GEMINI_API_KEY"));

      // 1b. Verify githubPrConfigured & githubRepo (remote + env) without ever leaking GITHUB_TOKEN
      const fakeGithubToken = "ghp_testSecretTokenMustNeverLeak123456";
      runGit(["remote", "add", "origin", "https://github.com/Stefs-Startup/monorepo.git"]);
      const remoteOnlyRes = await fetch(`${baseUrl}/__feedback/health`);
      const remoteOnly = (await remoteOnlyRes.json()) as {
        githubPrConfigured: boolean;
        githubRepo: string | null;
      };
      assert.equal(remoteOnly.githubPrConfigured, false);
      assert.equal(remoteOnly.githubRepo, "Stefs-Startup/monorepo");

      process.env.GITHUB_TOKEN = fakeGithubToken;
      const remoteWithTokenRes = await fetch(`${baseUrl}/__feedback/health`);
      const remoteWithTokenRaw = await remoteWithTokenRes.text();
      assert.equal(remoteWithTokenRaw.includes(fakeGithubToken), false);
      const remoteWithToken = JSON.parse(remoteWithTokenRaw) as {
        githubPrConfigured: boolean;
        githubRepo: string | null;
      };
      assert.equal(remoteWithToken.githubPrConfigured, true);
      assert.equal(remoteWithToken.githubRepo, "Stefs-Startup/monorepo");

      process.env.FEEDBACK_GITHUB_REPO = "example-org/override-repo";
      const overrideRes = await fetch(`${baseUrl}/__feedback/health`);
      const overrideRaw = await overrideRes.text();
      assert.equal(overrideRaw.includes(fakeGithubToken), false);
      const overrideHealth = JSON.parse(overrideRaw) as {
        githubPrConfigured: boolean;
        githubRepo: string | null;
      };
      assert.equal(overrideHealth.githubPrConfigured, true);
      assert.equal(overrideHealth.githubRepo, "example-org/override-repo");
      delete process.env.GITHUB_TOKEN;
      delete process.env.FEEDBACK_GITHUB_REPO;

      // 2. Failed /__feedback/jobs with missing credentials (202 queued -> failed missing_credentials -> 401 telemetry)
      const authFailRes = await fetch(`${baseUrl}/__feedback/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Improve contrast",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "body",
            domSnippet: "<h1>Pocket Chef</h1>",
            consoleErrors: [],
          },
          modelConfig: { provider: "gemini", model: "gemini-2.5-flash", mode: "pool" },
        }),
      });
      assert.equal(authFailRes.status, 202);
      const authQueued = (await authFailRes.json()) as { jobId: string };
      const authJob = await pollFeedbackJob(baseUrl, authQueued.jobId);
      assert.equal(authJob.status, "failed");
      assert.equal(authJob.errorCode, "missing_credentials");
      // Polling a terminal job again must NOT double-count telemetry
      const authJobAgain = await pollFeedbackJob(baseUrl, authQueued.jobId);
      assert.equal(authJobAgain.status, "failed");

      // 3. Failed /__feedback/jobs with Ollama timeout (202 queued -> failed model_timeout -> 504 telemetry)
      fetchBehavior = "timeout";
      const timeoutRes = await fetch(`${baseUrl}/__feedback/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Improve contrast",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "body",
            domSnippet: "<h1>Pocket Chef</h1>",
            consoleErrors: [],
          },
          modelConfig: { provider: "ollama", model: "qwen2.5:0.5b", mode: "pool" },
        }),
      });
      assert.equal(timeoutRes.status, 202);
      const timeoutQueued = (await timeoutRes.json()) as { jobId: string };
      const timeoutJob = await pollFeedbackJob(baseUrl, timeoutQueued.jobId);
      assert.equal(timeoutJob.status, "failed");
      assert.equal(timeoutJob.errorCode, "model_timeout");

      // 4. Failed /__feedback/jobs with fence violation (202 queued -> failed fence_violation -> 422 telemetry)
      fetchBehavior = "fence_fail";
      const fenceRes = await fetch(`${baseUrl}/__feedback/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Edit README",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "body",
            domSnippet: "<h1>Pocket Chef</h1>",
            consoleErrors: [],
          },
          modelConfig: { provider: "ollama", model: "qwen2.5:0.5b", mode: "pool" },
        }),
      });
      assert.equal(fenceRes.status, 202);
      const fenceQueued = (await fenceRes.json()) as { jobId: string };
      const fenceJob = await pollFeedbackJob(baseUrl, fenceQueued.jobId);
      assert.equal(fenceJob.status, "failed");
      assert.equal(fenceJob.errorCode, "fence_violation");

      // 5. Verify EvalStore summary, /__feedback/health, /health, and /evals HTML reflect broken loop + signals
      const summaryRes = await fetch(`${baseUrl}/api/v1/evals/summary`);
      assert.equal(summaryRes.status, 200);
      const summary = (await summaryRes.json()) as {
        signalCounts: Record<string, number>;
        feedbackLoop: {
          totalAttempts: number;
          succeeded: number;
          failed: number;
          authFailures: number;
          timeouts: number;
          fenceOrCompileFailures: number;
          consecutiveFailures: number;
          lastFailureCode: number | null;
          status: string;
        };
      };
      assert.equal(summary.feedbackLoop.totalAttempts, 3);
      assert.equal(summary.feedbackLoop.succeeded, 0);
      assert.equal(summary.feedbackLoop.failed, 3);
      assert.equal(summary.feedbackLoop.authFailures, 1);
      assert.equal(summary.feedbackLoop.timeouts, 1);
      assert.equal(summary.feedbackLoop.fenceOrCompileFailures, 1);
      assert.equal(summary.feedbackLoop.consecutiveFailures, 3);
      assert.equal(summary.feedbackLoop.lastFailureCode, 422);
      assert.equal(summary.feedbackLoop.status, "broken");
      assert.equal(summary.signalCounts.FEEDBACK_AUTH_MISSING, 1);
      assert.equal(summary.signalCounts.FEEDBACK_TIMEOUT, 1);
      assert.equal(summary.signalCounts.FEEDBACK_VERIFY_FAILED, 1);

      const brokenHealthRes = await fetch(`${baseUrl}/__feedback/health`);
      const brokenHealth = (await brokenHealthRes.json()) as {
        ok: boolean;
        status: string;
        consecutiveFailures: number;
        lastFailureCode: number | null;
      };
      assert.equal(brokenHealth.ok, false);
      assert.equal(brokenHealth.status, "broken");
      assert.equal(brokenHealth.consecutiveFailures, 3);
      assert.equal(brokenHealth.lastFailureCode, 422);

      const rootHealthRes = await fetch(`${baseUrl}/health`);
      const rootHealth = (await rootHealthRes.json()) as {
        feedbackLoop?: { status: string; consecutiveFailures: number };
      };
      assert.equal(rootHealth.feedbackLoop?.status, "broken");
      assert.equal(rootHealth.feedbackLoop?.consecutiveFailures, 3);

      const evalsHtml = await (await fetch(`${baseUrl}/evals`)).text();
      assert.ok(evalsHtml.includes('data-feedback-loop-status="broken"'));
      assert.ok(evalsHtml.includes('role="alert"'));
      assert.ok(evalsHtml.includes("BROKEN"));
      assert.ok(evalsHtml.includes("3 consecutive failures"));
      assert.ok(evalsHtml.includes("Missing GEMINI_API_KEY in pool mode"));
      assert.ok(evalsHtml.includes("FEEDBACK_AUTH_MISSING"));
      assert.ok(evalsHtml.includes("FEEDBACK_TIMEOUT"));
      assert.ok(evalsHtml.includes("FEEDBACK_VERIFY_FAILED"));

      // 6. Successful async job + reject updates telemetry and resets consecutiveFailures
      fetchBehavior = "success";
      const okRes = await fetch(`${baseUrl}/__feedback/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Toggle INITIAL flag",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "body",
            domSnippet: "<h1>Pocket Chef</h1>",
            consoleErrors: [],
          },
          modelConfig: { provider: "ollama", model: "qwen2.5:0.5b", mode: "pool" },
        }),
      });
      assert.equal(okRes.status, 202);
      const okQueued = (await okRes.json()) as { jobId: string };
      const okJob = await pollFeedbackJob(baseUrl, okQueued.jobId);
      assert.equal(okJob.status, "completed");
      assert.ok(okJob.id);

      const rejectRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(okJob.id)}/reject`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
      );
      assert.equal(rejectRes.status, 200);

      const recoveredSummary = (await (
        await fetch(`${baseUrl}/api/v1/evals/summary`)
      ).json()) as {
        signalCounts: Record<string, number>;
        feedbackLoop: {
          succeeded: number;
          rejected: number;
          consecutiveFailures: number;
          status: string;
        };
      };
      assert.equal(recoveredSummary.feedbackLoop.succeeded, 1);
      assert.equal(recoveredSummary.feedbackLoop.rejected, 1);
      assert.equal(recoveredSummary.feedbackLoop.consecutiveFailures, 0);
      assert.equal(recoveredSummary.feedbackLoop.status, "degraded");
      assert.equal(recoveredSummary.signalCounts.FEEDBACK_ARTIFACT_CREATED, 1);
      assert.equal(recoveredSummary.signalCounts.FEEDBACK_ARTIFACT_REJECTED, 1);
    } finally {
      if (savedGeminiKey !== undefined) process.env.GEMINI_API_KEY = savedGeminiKey;
      if (savedOpenAiKey !== undefined) process.env.OPENAI_API_KEY = savedOpenAiKey;
      if (savedAnthropicKey !== undefined) process.env.ANTHROPIC_API_KEY = savedAnthropicKey;
      if (savedGithubToken !== undefined) process.env.GITHUB_TOKEN = savedGithubToken;
      else delete process.env.GITHUB_TOKEN;
      if (savedFeedbackGithubRepo !== undefined) {
        process.env.FEEDBACK_GITHUB_REPO = savedFeedbackGithubRepo;
      } else {
        delete process.env.FEEDBACK_GITHUB_REPO;
      }
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(feedbackRepoRoot, { recursive: true, force: true });
    }
  });

  it("defaults feedback runtime model to gemini/gemini-3.8-flash in pool mode when modelConfig is omitted", async () => {
    const dataDir = makeTempDir();
    const feedbackRepoRoot = makeTempDir();
    const feedbackArtifactsDir = path.join(dataDir, "feedback-artifacts");

    const runGit = (args: string[]) =>
      execFileSync("git", args, { cwd: feedbackRepoRoot, env: cleanGitEnv(), stdio: "pipe" });
    runGit(["init", "-b", "main"]);
    runGit(["config", "user.name", "Test User"]);
    runGit(["config", "user.email", "test@example.com"]);
    fs.mkdirSync(path.join(feedbackRepoRoot, "apps/pocket-chef-api/src"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/eval-store.ts"),
      "export const EVAL_TITLE = 'v1';\n",
      "utf8",
    );
    runGit(["add", "."]);
    runGit(["commit", "-m", "chore: init"]);

    let capturedUrl = "";
    let capturedModel = "";
    const mockFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      capturedUrl = String(input);
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
      capturedModel = parsed.model ?? "";
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Bump eval title",
                  changes: [
                    {
                      path: "apps/pocket-chef-api/src/eval-store.ts",
                      action: "modify",
                      content: "export const EVAL_TITLE = 'v2';\n",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const api = createPocketChefApiServer({
      dataDir,
      llmConfig: { providerOverride: "local" },
      feedbackRepoRoot,
      feedbackArtifactsDir,
      feedbackModelRouterOptions: {
        fetchImpl: mockFetch,
        poolCredentials: { gemini: "AIza-test-gemini-pool-key" },
      },
      feedbackBackgroundTestRunner: async () => ({
        ok: true,
        summary: "stubbed background regression",
      }),
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      const res = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Bump eval title to v2",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "body",
            domSnippet: "<h1>Eval</h1>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(res.status, 201);
      const artifact = (await res.json()) as { provider: string; model: string; mode: string };
      assert.equal(artifact.provider, "gemini");
      assert.equal(artifact.model, "gemini-3.8-flash");
      assert.equal(artifact.mode, "pool");
      assert.ok(capturedUrl.includes("generativelanguage.googleapis.com"));
      assert.equal(capturedModel, "gemini-3.8-flash");
    } finally {
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(feedbackRepoRoot, { recursive: true, force: true });
    }
  });

  it("runs defaultPocketChefBackgroundRegressionRunner after artifact creation and updates testReport.backgroundStatus to passed", async () => {
    const dataDir = makeTempDir();
    const feedbackRepoRoot = makeTempDir();
    const feedbackArtifactsDir = path.join(dataDir, "feedback-artifacts");

    const runGit = (args: string[]) =>
      execFileSync("git", args, { cwd: feedbackRepoRoot, env: cleanGitEnv(), stdio: "pipe" });
    runGit(["init", "-b", "main"]);
    runGit(["config", "user.name", "Test User"]);
    runGit(["config", "user.email", "test@example.com"]);
    fs.mkdirSync(path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/domain"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/domain/pure-helper.ts"),
      "export function formatStep(step: string): string { return step.trim(); }\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/eval-store.ts"),
      "export const DASHBOARD_LABEL = 'v1';\n",
      "utf8",
    );
    runGit(["add", "."]);
    runGit(["commit", "-m", "chore: init domain and eval-store"]);

    const mockFetch = async (): Promise<Response> =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Update dashboard label to v2",
                  changes: [
                    {
                      path: "apps/pocket-chef-api/src/eval-store.ts",
                      action: "replace",
                      search: "export const DASHBOARD_LABEL = 'v1';",
                      replace: "export const DASHBOARD_LABEL = 'v2';",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    // Uses defaultPocketChefBackgroundRegressionRunner!
    const api = createPocketChefApiServer({
      dataDir,
      llmConfig: { providerOverride: "local" },
      feedbackRepoRoot,
      feedbackArtifactsDir,
      feedbackModelRouterOptions: {
        fetchImpl: mockFetch,
        poolCredentials: { openai: "sk-test-pool-token" },
      },
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      const submitRes = await fetch(`${baseUrl}/__feedback/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Update dashboard label to v2",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "h1",
            domSnippet: "<h1>v1</h1>",
            consoleErrors: [],
          },
          modelConfig: { provider: "openai", model: "gpt-4o-mini", mode: "pool" },
        }),
      });
      assert.equal(submitRes.status, 202);
      const queued = (await submitRes.json()) as { jobId: string };
      const completed = await pollFeedbackJob(baseUrl, queued.jobId);
      assert.equal(completed.status, "completed");
      assert.ok(completed.id);

      const bgReport = await waitForBackgroundTestStatus(baseUrl, completed.id);
      assert.equal(bgReport.backgroundStatus, "passed");
      assert.ok(bgReport.backgroundSummary && bgReport.backgroundSummary.includes("passed"));

      // Ensure zero ephemeral worktrees remain attached to the test repo
      const worktreeList = execFileSync("git", ["worktree", "list", "--porcelain"], {
        cwd: feedbackRepoRoot,
        env: cleanGitEnv(),
        encoding: "utf8",
      });
      const worktreeEntries = worktreeList
        .split("\n")
        .filter((line) => line.startsWith("worktree "));
      assert.equal(worktreeEntries.length, 1);
    } finally {
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(feedbackRepoRoot, { recursive: true, force: true });
    }
  });

  it("excludes *.test.ts and *.spec.ts from ADR-007 static purity checks in defaultPocketChefBackgroundRegressionRunner", async () => {
    const dataDir = makeTempDir();
    const feedbackRepoRoot = makeTempDir();
    const feedbackArtifactsDir = path.join(dataDir, "feedback-artifacts");

    const runGit = (args: string[]) =>
      execFileSync("git", args, { cwd: feedbackRepoRoot, env: cleanGitEnv(), stdio: "pipe" });
    runGit(["init", "-b", "main"]);
    runGit(["config", "user.name", "Test User"]);
    runGit(["config", "user.email", "test@example.com"]);
    fs.mkdirSync(path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/domain"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/domain/pure-helper.ts"),
      "export function formatStep(step: string): string { return step.trim(); }\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/domain/domain.test.ts"),
      'import * as fs from "node:fs";\nexport const HAS_FS = Boolean(fs.existsSync);\n',
      "utf8",
    );
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/domain/helper.spec.ts"),
      'export const ENV_FLAG = process.env.TEST_FLAG ?? "off";\n',
      "utf8",
    );
    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/eval-store.ts"),
      "export const DASHBOARD_LABEL = 'v1';\n",
      "utf8",
    );
    runGit(["add", "."]);
    runGit(["commit", "-m", "chore: init domain tests with node:fs and eval-store"]);

    const mockFetch = async (): Promise<Response> =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Update dashboard label to v3",
                  changes: [
                    {
                      path: "apps/pocket-chef-api/src/eval-store.ts",
                      action: "replace",
                      search: "export const DASHBOARD_LABEL = 'v1';",
                      replace: "export const DASHBOARD_LABEL = 'v3';",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const api = createPocketChefApiServer({
      dataDir,
      llmConfig: { providerOverride: "local" },
      feedbackRepoRoot,
      feedbackArtifactsDir,
      feedbackModelRouterOptions: {
        fetchImpl: mockFetch,
        poolCredentials: { openai: "sk-test-pool-token" },
      },
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      const submitRes = await fetch(`${baseUrl}/__feedback/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Update dashboard label to v3",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "h1",
            domSnippet: "<h1>v1</h1>",
            consoleErrors: [],
          },
          modelConfig: { provider: "openai", model: "gpt-4o-mini", mode: "pool" },
        }),
      });
      assert.equal(submitRes.status, 202);
      const queued = (await submitRes.json()) as { jobId: string };
      const completed = await pollFeedbackJob(baseUrl, queued.jobId);
      assert.equal(completed.status, "completed");
      assert.ok(completed.id);

      const bgReport = await waitForBackgroundTestStatus(baseUrl, completed.id);
      assert.equal(bgReport.backgroundStatus, "passed");
      assert.ok(bgReport.backgroundSummary && bgReport.backgroundSummary.includes("passed"));
    } finally {
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(feedbackRepoRoot, { recursive: true, force: true });
    }
  });

  it("supports cookie-backed in-place preview switching on /evals and rejects adversarial artifactIds", async () => {
    const dataDir = makeTempDir();
    const feedbackRepoRoot = makeTempDir();
    const feedbackArtifactsDir = path.join(dataDir, "feedback-artifacts");

    const runGit = (args: string[]) =>
      execFileSync("git", args, { cwd: feedbackRepoRoot, env: cleanGitEnv(), stdio: "pipe" });
    runGit(["init", "-b", "main"]);
    runGit(["config", "user.name", "Test User"]);
    runGit(["config", "user.email", "test@example.com"]);
    fs.mkdirSync(path.join(feedbackRepoRoot, "apps/pocket-chef-api/src"), {
      recursive: true,
    });

    const baselineEvalStore = [
      "export class EvalStore {",
      "  renderDashboardHtml(): string {",
      "    return `<!doctype html>",
      "<html lang=\"en\">",
      "<head><meta charset=\"utf-8\" /><title>Baseline Evals</title></head>",
      "<body><h1>Pocket Chef Baseline Evals</h1></body>",
      "</html>`;",
      "  }",
      "}",
      "",
    ].join("\n");

    const candidateEvalStore = baselineEvalStore.replace(
      "Pocket Chef Baseline Evals",
      "Pocket Chef Candidate Preview v42",
    );

    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/eval-store.ts"),
      baselineEvalStore,
      "utf8",
    );
    runGit(["add", "."]);
    runGit(["commit", "-m", "chore: init eval-store dashboard"]);

    const mockFetch = async (): Promise<Response> =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Switch /evals heading to Candidate Preview v42",
                  changes: [
                    {
                      path: "apps/pocket-chef-api/src/eval-store.ts",
                      action: "modify",
                      content: candidateEvalStore,
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const api = createPocketChefApiServer({
      dataDir,
      llmConfig: { providerOverride: "local" },
      feedbackRepoRoot,
      feedbackArtifactsDir,
      feedbackModelRouterOptions: {
        fetchImpl: mockFetch,
        poolCredentials: { openai: "sk-test-pool-token" },
      },
      feedbackBackgroundTestRunner: async () => ({
        ok: true,
        summary: "stubbed background regression",
      }),
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      // 1. Before activation, active preview is null and /evals serves baseline
      const initialActiveRes = await fetch(`${baseUrl}/__feedback/preview/active`);
      assert.equal(initialActiveRes.status, 200);
      assert.deepEqual(await initialActiveRes.json(), { activeArtifactId: null });

      const baselineRes = await fetch(`${baseUrl}/evals`);
      assert.equal(baselineRes.status, 200);
      assert.equal(baselineRes.headers.get("x-pocket-chef-preview-artifact"), null);
      const baselineHtml = await baselineRes.text();
      assert.equal(baselineHtml.includes("Pocket Chef Candidate Preview v42"), false);

      // 2. Create a candidate artifact with a built preview/index.html
      const submitRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Update evals title to Candidate Preview v42",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "h1",
            domSnippet: "<h1>Pocket Chef Baseline Evals</h1>",
            consoleErrors: [],
          },
          modelConfig: { provider: "openai", model: "gpt-4o-mini", mode: "pool" },
        }),
      });
      assert.equal(submitRes.status, 201);
      const artifact = (await submitRes.json()) as { id: string };
      assert.ok(artifact.id);

      // 3. Activate preview -> sets cmp_preview_artifact cookie
      const activateRes = await fetch(`${baseUrl}/__feedback/preview/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ artifactId: artifact.id }),
      });
      assert.equal(activateRes.status, 200);
      assert.deepEqual(await activateRes.json(), {
        ok: true,
        activeArtifactId: artifact.id,
      });
      const setCookie = activateRes.headers.get("set-cookie") ?? "";
      assert.ok(
        setCookie.includes(`cmp_preview_artifact=${artifact.id}`),
        `Expected Set-Cookie to include cmp_preview_artifact=${artifact.id}, got: ${setCookie}`,
      );
      assert.ok(setCookie.includes("Path=/"));
      assert.ok(setCookie.includes("SameSite=Lax"));

      const cookieHeader = `cmp_preview_artifact=${artifact.id}`;

      // 4. GET /__feedback/preview/active with cookie returns activeArtifactId
      const activeRes = await fetch(`${baseUrl}/__feedback/preview/active`, {
        headers: { Cookie: cookieHeader },
      });
      assert.equal(activeRes.status, 200);
      assert.deepEqual(await activeRes.json(), { activeArtifactId: artifact.id });

      // 5. GET /evals with cookie serves patched candidate HTML with <cmp-feedback> injected
      const previewEvalsRes = await fetch(`${baseUrl}/evals`, {
        headers: { Cookie: cookieHeader },
      });
      assert.equal(previewEvalsRes.status, 200);
      assert.equal(previewEvalsRes.headers.get("cache-control"), "no-store");
      assert.equal(
        previewEvalsRes.headers.get("x-pocket-chef-preview-artifact"),
        artifact.id,
      );
      const previewHtml = await previewEvalsRes.text();
      assert.ok(previewHtml.includes("Pocket Chef Candidate Preview v42"));
      assert.ok(previewHtml.includes('data-preview-top-offset="true"'));
      assert.ok(previewHtml.includes("padding-top: 68px !important;"));
      assert.ok(previewHtml.includes("padding-top: 112px !important;"));
      assert.ok(
        previewHtml.includes(
          `<cmp-feedback feature-id="pocket-chef-evals" endpoint="/__feedback/submit" label="Refine Feature" reviewer-artifact="${artifact.id}"></cmp-feedback>`,
        ),
      );
      assert.ok(
        previewHtml.includes('<script type="module" src="/cmp-feedback-widget.js"></script>'),
      );
      assert.equal(previewHtml.match(/<cmp-feedback\b/gi)?.length, 1);
      // Verify idempotency and top offset injection even when widget tag/script already exist.
      const reInjected = injectFeedbackWidgetIntoPreviewHtml(previewHtml, artifact.id);
      assert.equal(reInjected.match(/data-preview-top-offset="true"/gi)?.length, 1);
      const preTagged =
        '<!doctype html><html><head></head><body><cmp-feedback></cmp-feedback><script type="module" src="/cmp-feedback-widget.js"></script></body></html>';
      const preTaggedOut = injectFeedbackWidgetIntoPreviewHtml(preTagged, artifact.id);
      assert.ok(preTaggedOut.includes('data-preview-top-offset="true"'));
      assert.ok(preTaggedOut.includes("padding-top: 68px !important;"));

      // 6. POST /__feedback/preview/clear clears cookie, and /evals returns baseline again
      const clearRes = await fetch(`${baseUrl}/__feedback/preview/clear`, {
        method: "POST",
      });
      assert.equal(clearRes.status, 200);
      assert.deepEqual(await clearRes.json(), { ok: true, activeArtifactId: null });
      const clearSetCookie = clearRes.headers.get("set-cookie") ?? "";
      assert.ok(clearSetCookie.includes("cmp_preview_artifact=;"));
      assert.ok(clearSetCookie.includes("Max-Age=0"));

      const restoredRes = await fetch(`${baseUrl}/evals`, {
        headers: { Cookie: "cmp_preview_artifact=" },
      });
      assert.equal(restoredRes.status, 200);
      assert.equal(restoredRes.headers.get("x-pocket-chef-preview-artifact"), null);
      const restoredHtml = await restoredRes.text();
      assert.equal(restoredHtml.includes("Pocket Chef Candidate Preview v42"), false);

      // 7. POST /__feedback/reports returns 201 instead of 404
      const reportRes = await fetch(`${baseUrl}/__feedback/reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Layout overlap", context: { featureId: "pocket-chef-evals" } }),
      });
      assert.equal(reportRes.status, 201);
      const reportBody = (await reportRes.json()) as { ok: boolean; id: string };
      assert.equal(reportBody.ok, true);
      assert.match(reportBody.id, /^report-[a-f0-9]+$/);

      // 8. Adversarial cases: traversal -> 400, missing -> 400, nonexistent -> 404
      const traversalRes = await fetch(`${baseUrl}/__feedback/preview/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ artifactId: "../etc/passwd" }),
      });
      assert.equal(traversalRes.status, 400);

      const missingIdRes = await fetch(`${baseUrl}/__feedback/preview/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(missingIdRes.status, 400);

      const badJsonRes = await fetch(`${baseUrl}/__feedback/preview/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-json",
      });
      assert.equal(badJsonRes.status, 400);

      const nonexistentRes = await fetch(`${baseUrl}/__feedback/preview/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ artifactId: "art-doesnotexist" }),
      });
      assert.equal(nonexistentRes.status, 404);

      const traversalCookieActive = await fetch(`${baseUrl}/__feedback/preview/active`, {
        headers: { Cookie: "cmp_preview_artifact=../etc/passwd" },
      });
      assert.equal(traversalCookieActive.status, 200);
      assert.deepEqual(await traversalCookieActive.json(), { activeArtifactId: null });

      const traversalCookieEvals = await fetch(`${baseUrl}/evals`, {
        headers: { Cookie: "cmp_preview_artifact=../etc/passwd" },
      });
      assert.equal(traversalCookieEvals.status, 200);
      assert.equal(traversalCookieEvals.headers.get("x-pocket-chef-preview-artifact"), null);
    } finally {
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(feedbackRepoRoot, { recursive: true, force: true });
    }
  });

  it("redirects GET / to /evals preserving query string, serves Guest Mode direct-to-change preview, and supports open-pr dry-run", async () => {
    const dataDir = makeTempDir();
    const feedbackRepoRoot = makeTempDir();
    const feedbackArtifactsDir = path.join(dataDir, "feedback-artifacts");

    const runGit = (args: string[]) =>
      execFileSync("git", args, { cwd: feedbackRepoRoot, env: cleanGitEnv(), stdio: "pipe" });
    runGit(["init", "-b", "main"]);
    runGit(["config", "user.name", "Test User"]);
    runGit(["config", "user.email", "test@example.com"]);
    fs.mkdirSync(path.join(feedbackRepoRoot, "apps/pocket-chef-api/src"), {
      recursive: true,
    });

    const baselineEvalStore = [
      "export class EvalStore {",
      "  renderDashboardHtml(): string {",
      "    return `<!doctype html>",
      '<html lang="en">',
      '<head><meta charset="utf-8" /><title>Baseline Evals</title></head>',
      "<body><h1>Pocket Chef Baseline Evals</h1></body>",
      "</html>`;",
      "  }",
      "}",
      "",
    ].join("\n");

    const candidateEvalStore = baselineEvalStore.replace(
      "Pocket Chef Baseline Evals",
      "Pocket Chef Guest Preview v99",
    );

    fs.writeFileSync(
      path.join(feedbackRepoRoot, "apps/pocket-chef-api/src/eval-store.ts"),
      baselineEvalStore,
      "utf8",
    );
    runGit(["add", "."]);
    runGit(["commit", "-m", "chore: init guest eval-store"]);

    const mockFetch = async (): Promise<Response> =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Upgrade heading to Guest Preview v99",
                  changes: [
                    {
                      path: "apps/pocket-chef-api/src/eval-store.ts",
                      action: "modify",
                      content: candidateEvalStore,
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const api = createPocketChefApiServer({
      dataDir,
      llmConfig: { providerOverride: "local" },
      feedbackRepoRoot,
      feedbackArtifactsDir,
      feedbackModelRouterOptions: {
        fetchImpl: mockFetch,
        poolCredentials: { openai: "sk-test-pool-token" },
      },
      feedbackBackgroundTestRunner: async () => ({
        ok: true,
        summary: "guest background regression passed",
      }),
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    const savedGithubToken = process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_TOKEN;

    try {
      // 1. GET / redirects 302 to /evals
      const rootRedirect = await fetch(`${baseUrl}/`, { redirect: "manual" });
      assert.equal(rootRedirect.status, 302);
      assert.equal(rootRedirect.headers.get("location"), "/evals");

      // 2. GET /?guest_preview=art-123 redirects 302 to /evals?guest_preview=art-123
      const guestRootRedirect = await fetch(`${baseUrl}/?guest_preview=art-123`, {
        redirect: "manual",
      });
      assert.equal(guestRootRedirect.status, 302);
      assert.equal(
        guestRootRedirect.headers.get("location"),
        "/evals?guest_preview=art-123",
      );

      // 3. Create candidate artifact with a secret-like token in prompt to verify scrubbing
      const submitRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Update evals title to Guest Preview v99 (avoid leaking sk-secret1234567890abcdef)",
          context: {
            featureId: "pocket-chef-evals",
            route: "/evals",
            selector: "h1",
            domSnippet: "<h1>Pocket Chef Baseline Evals</h1>",
            consoleErrors: [],
          },
          modelConfig: { provider: "openai", model: "gpt-4o-mini", mode: "pool" },
        }),
      });
      assert.equal(submitRes.status, 201);
      const artifact = (await submitRes.json()) as { id: string };
      assert.ok(artifact.id);

      // 4. GET /evals?guest_preview=<validId> sets cookie, serves candidate HTML + Guest Mode Chat Explanation
      const guestPreviewRes = await fetch(
        `${baseUrl}/evals?guest_preview=${encodeURIComponent(artifact.id)}`,
      );
      assert.equal(guestPreviewRes.status, 200);
      assert.equal(
        guestPreviewRes.headers.get("x-pocket-chef-preview-artifact"),
        artifact.id,
      );
      const guestCookie = guestPreviewRes.headers.get("set-cookie") ?? "";
      assert.ok(guestCookie.includes(`cmp_preview_artifact=${artifact.id}`));
      assert.ok(guestCookie.includes("Path=/"));
      assert.ok(guestCookie.includes("SameSite=Lax"));

      const guestHtml = await guestPreviewRes.text();
      assert.ok(guestHtml.includes("Pocket Chef Guest Preview v99"));
      assert.ok(guestHtml.includes('data-guest-preview-banner="true"'));
      assert.ok(guestHtml.includes('data-guest-preview-style="true"'));
      assert.equal(guestHtml.includes('data-preview-top-offset="true"'), false);
      assert.ok(guestHtml.includes("padding-top: 68px"));
      assert.ok(guestHtml.includes("scroll-margin-top: 76px"));
      assert.equal(guestHtml.includes("Live /evals Preview"), false);
      assert.equal(guestHtml.includes('data-preview-banner="true"'), false);
      assert.ok(guestHtml.includes(`Guest Mode — Proposed Change (<code>${artifact.id}</code>)`));
      assert.ok(guestHtml.includes("What &amp; Why:"));
      assert.ok(guestHtml.includes("Update evals title to Guest Preview v99"));
      assert.equal(guestHtml.includes("sk-secret1234567890abcdef"), false);
      assert.ok(
        guestHtml.includes(`href="/__feedback/review?id=${encodeURIComponent(artifact.id)}"`),
      );
      assert.ok(guestHtml.includes("Compare Before / After"));
      assert.ok(guestHtml.includes("Exit Guest Preview"));
      assert.ok(
        guestHtml.includes(
          `<cmp-feedback feature-id="pocket-chef-evals" endpoint="/__feedback/submit" label="Refine Feature" reviewer-artifact="${artifact.id}"></cmp-feedback>`,
        ),
      );
      assert.ok(
        guestHtml.includes('<script type="module" src="/cmp-feedback-widget.js"></script>'),
      );

      // 4b. Standalone sandboxed preview iframe still retains Live /evals Preview strip without Guest Mode wrapper
      const iframePreviewRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(artifact.id)}/preview/index.html`,
      );
      assert.equal(iframePreviewRes.status, 200);
      const iframePreviewHtml = await iframePreviewRes.text();
      assert.ok(iframePreviewHtml.includes("Live /evals Preview"));
      assert.ok(iframePreviewHtml.includes('data-preview-banner="true"'));
      assert.equal(iframePreviewHtml.includes('data-guest-preview-banner="true"'), false);
      assert.equal(iframePreviewHtml.includes('data-guest-preview-style="true"'), false);

      // 5. Invalid or missing ?guest_preview= falls back cleanly to baseline /evals without erroring
      const invalidGuestRes = await fetch(`${baseUrl}/evals?guest_preview=../etc/passwd`);
      assert.equal(invalidGuestRes.status, 200);
      assert.equal(invalidGuestRes.headers.get("x-pocket-chef-preview-artifact"), null);
      assert.equal(invalidGuestRes.headers.get("set-cookie"), null);

      const missingGuestRes = await fetch(`${baseUrl}/evals?guest_preview=art-doesnotexist`);
      assert.equal(missingGuestRes.status, 200);
      assert.equal(missingGuestRes.headers.get("x-pocket-chef-preview-artifact"), null);
      assert.equal(missingGuestRes.headers.get("set-cookie"), null);

      // 6. POST /__feedback/artifacts/:id/open-pr works in dry-run mode through @cmp/pocket-chef-api
      const openPrRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(artifact.id)}/open-pr`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ repo: "Stefs-Startup/monorepo" }),
        },
      );
      assert.equal(openPrRes.status, 200);
      const openPrBody = (await openPrRes.json()) as {
        mode: string;
        gitPushCommand?: string;
        prPayload?: { body?: string };
      };
      assert.equal(openPrBody.mode, "dry_run");
      assert.ok(
        typeof openPrBody.gitPushCommand === "string" &&
          openPrBody.gitPushCommand.includes("git push"),
      );
      assert.equal(
        typeof openPrBody.prPayload?.body === "string" &&
          openPrBody.prPayload.body.includes("http://127.0.0.1"),
        false,
      );
      assert.ok(
        typeof openPrBody.prPayload?.body === "string" &&
          openPrBody.prPayload.body.includes("./apps/pocket-chef-api/scripts/guest-pr-preview.sh"),
      );

      // 7. GET /__feedback/artifacts/:id/conversation works through @cmp/pocket-chef-api
      const convRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(artifact.id)}/conversation`,
      );
      assert.equal(convRes.status, 200);
      const convBody = (await convRes.json()) as {
        artifactId: string;
        turns: Array<{ role: string; text: string }>;
        updatedAt: string;
      };
      assert.equal(convBody.artifactId, artifact.id);
      assert.ok(Array.isArray(convBody.turns) && convBody.turns.length >= 2);
      assert.ok(typeof convBody.updatedAt === "string" && convBody.updatedAt.length > 0);
      assert.equal(JSON.stringify(convBody).includes("sk-secret1234567890abcdef"), false);

      const missingConvRes = await fetch(
        `${baseUrl}/__feedback/artifacts/art-doesnotexist/conversation`,
      );
      assert.equal(missingConvRes.status, 404);
    } finally {
      if (savedGithubToken !== undefined) {
        process.env.GITHUB_TOKEN = savedGithubToken;
      }
      await api.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(feedbackRepoRoot, { recursive: true, force: true });
    }
  });

  it("renders real EvalStore.renderDashboardHtml() with seeded data and handles nested IIFE expressions cleanly in both execution and balanced-brace fallback", () => {
    const nestedExpr = '${(() => [1,2].map(n => `<span>${n}</span>`).join(""))()}';

    // 1. Balanced-brace scanner & fallback template extractor (no raw .join("") / })()} artifacts)
    const fallbackSource = [
      "export class EvalStore {",
      "  renderDashboardHtml(): string {",
      "    return `<!doctype html>",
      '<html lang="en">',
      "<head><title>Fallback Evals</title></head>",
      `<body><h1>Fallback Dashboard</h1><div id="nested">${nestedExpr}</div></body>`,
      "</html>`;",
      "  }",
      "}",
    ].join("\n");
    const fallbackHtml = renderEvalsDashboardFromSource(fallbackSource, "art-fallback-1");
    assert.ok(fallbackHtml !== null);
    assert.ok(fallbackHtml.includes("Fallback Dashboard"));
    assert.ok(fallbackHtml.includes('<div id="nested">—</div>'));
    assert.equal(fallbackHtml.includes('.join("")'), false);
    assert.equal(fallbackHtml.includes("})()}"), false);
    assert.ok(fallbackHtml.includes('data-preview-banner="true"'));

    // Edge cases for stripTemplateExpressionsBalanced: nested braces, quotes with }, comments with }, escaped \${
    const edgeInput = [
      'A:${items.map((x) => { const o = { k: "}" /* } */ }; // }\nreturn `<b>${x.v}</b>`; }).join("")}',
      "B:\\${literal}",
      'C:${`nested ${(() => ({ a: 1 }).a)()}`}',
    ].join("|");
    assert.equal(stripTemplateExpressionsBalanced(edgeInput, "—"), "A:—|B:\\${literal}|C:—");

    // 2. Real EvalStore.renderDashboardHtml() execution via defaultPocketChefPreviewBuilder
    const tempWorktree = makeTempDir();
    const tempPreviewDir = makeTempDir();
    try {
      const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
      const realSrcDir = path.join(apiDir, "src");
      const wtApiDir = path.join(tempWorktree, "apps/pocket-chef-api");
      const wtSrcDir = path.join(wtApiDir, "src");
      fs.mkdirSync(wtApiDir, { recursive: true });
      fs.cpSync(realSrcDir, wtSrcDir, {
        recursive: true,
        filter: (srcPath) => !/\.(?:test|spec)\.ts$/i.test(path.basename(srcPath)),
      });
      fs.copyFileSync(path.join(apiDir, "package.json"), path.join(wtApiDir, "package.json"));
      fs.copyFileSync(path.join(apiDir, "tsconfig.json"), path.join(wtApiDir, "tsconfig.json"));

      // Patch eval-store.ts inside the temp worktree with the nested IIFE expression
      const wtEvalStorePath = path.join(wtSrcDir, "eval-store.ts");
      const origEvalStore = fs.readFileSync(wtEvalStorePath, "utf8");
      assert.ok(origEvalStore.includes("<h2>Recent Scrubbed Notes</h2>"));
      const patchedEvalStore = origEvalStore.replace(
        "<h2>Recent Scrubbed Notes</h2>",
        `<div id="iife-real">${nestedExpr}</div>\n  <h2>Recent Scrubbed Notes</h2>`,
      );
      fs.writeFileSync(wtEvalStorePath, patchedEvalStore, "utf8");

      const entriesBefore = fs.readdirSync(wtApiDir).sort();

      defaultPocketChefPreviewBuilder({
        artifactId: "art-real-eval-1",
        worktreeDir: tempWorktree,
        previewDir: tempPreviewDir,
        manifest: {
          featureId: "pocket-chef-evals",
          name: "Pocket Chef Eval & Calibration Dashboard",
          allowedGlobs: ["apps/pocket-chef-api/src/eval-store.ts"],
        },
        touchedFiles: ["apps/pocket-chef-api/src/eval-store.ts"],
        patchDiff: "",
        prompt: "Add nested IIFE sample badge",
      });

      const entriesAfter = fs.readdirSync(wtApiDir).sort();
      assert.deepEqual(entriesAfter, entriesBefore);
      assert.equal(fs.existsSync(path.join(tempWorktree, "node_modules")), false);
      assert.equal(fs.existsSync(path.join(wtApiDir, "node_modules")), false);

      const previewHtml = fs.readFileSync(path.join(tempPreviewDir, "index.html"), "utf8");
      assert.ok(
        previewHtml.includes('<div id="iife-real"><span>1</span><span>2</span></div>'),
        "Expected real EvalStore execution to evaluate nested IIFE expression",
      );
      assert.equal(previewHtml.includes('.join("")'), false);
      assert.equal(previewHtml.includes("})()}"), false);
      assert.equal(previewHtml.includes("<cmp-feedback"), false);
      assert.equal(previewHtml.includes("cmp-feedback-widget.js"), false);
      assert.ok(previewHtml.includes('data-preview-banner="true"'));
      // Verify realistic seeded sample data rendered (12 up + 2 coach = 14 total, 86% approval, 1 allergen block)
      assert.ok(previewHtml.includes('<div class="label">Total Feedback</div><div class="value">14</div>'));
      assert.ok(previewHtml.includes('<div class="label">Approval Rate</div><div class="value">86%</div>'));
      assert.ok(previewHtml.includes("Allergen firewall blocks: <strong>1</strong>"));
      assert.ok(previewHtml.includes("Clear, concise weeknight steps."));
      assert.ok(previewHtml.includes("Give exact salt and oil ratios earlier."));
      assert.ok(previewHtml.includes("graduation_accepted"));
    } finally {
      fs.rmSync(tempWorktree, { recursive: true, force: true });
      fs.rmSync(tempPreviewDir, { recursive: true, force: true });
    }
  });

  it("bootstraps a self-contained Guest Mode PR review artifact from HEAD Feedback-* commit trailers and serves Before/After + conversation", async () => {
    const srcRepo = makeTempDir();
    const clonedRepo = makeTempDir();
    const artifactsDir = makeTempDir();
    const dataDir = makeTempDir();
    const bundlePath = path.join(makeTempDir(), "guest-seed.bundle");
    const prevGuestMode = process.env.POCKET_CHEF_GUEST_MODE;

    const runGitIn = (cwd: string, args: string[]) =>
      execFileSync("git", args, { cwd, env: cleanGitEnv(), stdio: "pipe" });

    try {
      const apiSrc = path.join(srcRepo, "apps/pocket-chef-api/src");
      fs.mkdirSync(apiSrc, { recursive: true });
      fs.writeFileSync(path.join(srcRepo, "package.json"), JSON.stringify({ name: "tmp-monorepo", private: true }), "utf8");
      fs.writeFileSync(path.join(srcRepo, "apps/pocket-chef-api/package.json"), JSON.stringify({ name: "@cmp/pocket-chef-api", type: "module" }), "utf8");
      const evalStorePath = path.join(apiSrc, "eval-store.ts");
      fs.writeFileSync(
        evalStorePath,
        `export class EvalStore { renderDashboardHtml() { return \`<!doctype html><html><head></head><body><h1>Baseline Evals</h1></body></html>\`; } }\n`,
        "utf8",
      );
      runGitIn(srcRepo, ["init", "-b", "main"]);
      runGitIn(srcRepo, ["config", "user.name", "Sandbox User"]);
      runGitIn(srcRepo, ["config", "user.email", "sandbox@example.com"]);
      runGitIn(srcRepo, ["add", "-A"]);
      runGitIn(srcRepo, ["commit", "-m", "chore: base snapshot"]);

      fs.writeFileSync(
        evalStorePath,
        `export class EvalStore { renderDashboardHtml() { return \`<!doctype html><html><head></head><body><h1>Candidate SVG Charts</h1></body></html>\`; } }\n`,
        "utf8",
      );
      const turnsB64 = Buffer.from(
        JSON.stringify([
          { role: "user", text: "So lets add charts" },
          { role: "assistant", text: "Added Candidate SVG Charts" },
        ]),
        "utf8",
      ).toString("base64");
      runGitIn(srcRepo, ["add", "-A"]);
      runGitIn(srcRepo, [
        "commit",
        "-m",
        [
          "feat(pocket-chef-evals): so lets add charts",
          "",
          "Feedback-Artifact-Id: art-guest-boot-01",
          "Feedback-Feature-Id: pocket-chef-evals",
          "Feedback-Base-Ref: main",
          "Feedback-Prompt: So lets add charts",
          "Feedback-Summary: Added Candidate SVG Charts",
          "Feedback-Model: gemini/gemini-3.8-flash (pool)",
          `Feedback-Conversation-B64: ${turnsB64}`,
        ].join("\n"),
      ]);
      runGitIn(srcRepo, ["bundle", "create", bundlePath, "--all"]);
      fs.rmSync(clonedRepo, { recursive: true, force: true });
      execFileSync("git", ["clone", "--quiet", bundlePath, clonedRepo], {
        env: cleanGitEnv(),
        stdio: "pipe",
      });

      const hydratedId = bootstrapGuestPrReviewArtifact({
        repoRoot: clonedRepo,
        artifactsDir,
        previewBuilder: defaultPocketChefPreviewBuilder,
      });
      assert.equal(hydratedId, "art-guest-boot-01");

      process.env.POCKET_CHEF_GUEST_MODE = "1";
      const api = createPocketChefApiServer({
        dataDir,
        feedbackRepoRoot: clonedRepo,
        feedbackArtifactsDir: artifactsDir,
      });
      const address = await api.listen(0);
      const baseUrl = `http://127.0.0.1:${address.port}`;
      try {
        const rootRes = await fetch(`${baseUrl}/`, { redirect: "manual" });
        assert.equal(rootRes.status, 302);
        assert.equal(rootRes.headers.get("location"), "/evals?guest_preview=art-guest-boot-01");

        const evalsRes = await fetch(`${baseUrl}/evals?guest_preview=art-guest-boot-01`);
        assert.equal(evalsRes.status, 200);
        const evalsHtml = await evalsRes.text();
        assert.ok(evalsHtml.includes("Candidate SVG Charts"));
        assert.ok(evalsHtml.includes('reviewer-artifact="art-guest-boot-01"'));
        assert.ok(evalsHtml.includes("Compare Before / After"));

        const baseRes = await fetch(`${baseUrl}/__feedback/artifacts/art-guest-boot-01/baseline-preview/index.html`);
        assert.equal(baseRes.status, 200);
        const baseHtml = await baseRes.text();
        assert.ok(baseHtml.includes("Baseline Evals"));

        const candRes = await fetch(`${baseUrl}/__feedback/artifacts/art-guest-boot-01/preview/index.html`);
        assert.equal(candRes.status, 200);
        const candHtml = await candRes.text();
        assert.ok(candHtml.includes("Candidate SVG Charts"));

        const convRes = await fetch(`${baseUrl}/__feedback/artifacts/art-guest-boot-01/conversation`);
        assert.equal(convRes.status, 200);
        const conv = (await convRes.json()) as { turns: Array<{ role: string; text: string }> };
        assert.deepEqual(conv.turns, [
          { role: "user", text: "So lets add charts" },
          { role: "assistant", text: "Added Candidate SVG Charts" },
        ]);

        const reviewRes = await fetch(`${baseUrl}/__feedback/review?id=art-guest-boot-01`);
        assert.equal(reviewRes.status, 200);
        const reviewHtml = await reviewRes.text();
        assert.ok(reviewHtml.includes('data-mergeable="true"'));

        const origRes = await fetch(`${baseUrl}/evals?guest_mode=original`);
        assert.equal(origRes.status, 200);
        const origHtml = await origRes.text();
        assert.equal(origHtml.includes("data-guest-preview-banner"), false);
      } finally {
        await api.close();
      }
    } finally {
      if (prevGuestMode === undefined) {
        delete process.env.POCKET_CHEF_GUEST_MODE;
      } else {
        process.env.POCKET_CHEF_GUEST_MODE = prevGuestMode;
      }
      fs.rmSync(srcRepo, { recursive: true, force: true });
      fs.rmSync(clonedRepo, { recursive: true, force: true });
      fs.rmSync(artifactsDir, { recursive: true, force: true });
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(path.dirname(bundlePath), { recursive: true, force: true });
    }
  });

  it("executes real nested src/domain/domain.test.ts in defaultPocketChefBackgroundRegressionRunner", async () => {
    const repoRoot = makeTempDir();
    const artifactsDir = makeTempDir();
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const apiRoot = path.resolve(thisDir, "../..");
    const runGitIn = (args: string[]) =>
      execFileSync("git", args, { cwd: repoRoot, env: cleanGitEnv(), stdio: "pipe" });

    try {
      const destApi = path.join(repoRoot, "apps/pocket-chef-api");
      fs.mkdirSync(path.join(destApi, "src"), { recursive: true });
      fs.cpSync(path.join(apiRoot, "src/domain"), path.join(destApi, "src/domain"), {
        recursive: true,
      });
      fs.writeFileSync(path.join(destApi, "package.json"), JSON.stringify({ name: "@cmp/pocket-chef-api", type: "module" }), "utf8");
      runGitIn(["init", "-b", "main"]);
      runGitIn(["config", "user.name", "Test User"]);
      runGitIn(["config", "user.email", "test@example.com"]);
      runGitIn(["add", "-A"]);
      runGitIn(["commit", "-m", "chore: seed real domain"]);

      const artifactId = "art-real-domain-bg";
      const store = new FilesystemArtifactStore(artifactsDir);
      store.saveArtifact(
        {
          id: artifactId,
          featureId: "pocket-chef-coach",
          status: "pending_review",
          createdAt: "2026-12-19T00:00:00.000Z",
          updatedAt: "2026-12-19T00:00:00.000Z",
          baseRef: "main",
          prompt: "noop check",
          context: { featureId: "pocket-chef-coach", route: "/evals", selector: "body", domSnippet: "", consoleErrors: [] },
          provider: "gemini",
          model: "gemini-3.8-flash",
          mode: "pool",
          touchedFiles: [],
          patchPath: store.patchPath(artifactId),
          previewPath: store.previewDir(artifactId),
        },
        "",
      );

      const result = await defaultPocketChefBackgroundRegressionRunner({
        repoRoot,
        store,
        artifactId,
        manifest: {
          featureId: "pocket-chef-coach",
          name: "Pocket Chef Culinary Coach",
          allowedGlobs: ["apps/pocket-chef-api/src/domain/**"],
        },
      });
      assert.equal(result.ok, true, result.summary);
      assert.ok(result.summary.includes("7 tests passed"), `Expected real 7 domain tests, got: ${result.summary}`);
      assert.ok(result.summary.includes("Static key-path regression invariants passed"));
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true });
      fs.rmSync(artifactsDir, { recursive: true, force: true });
    }
  });
});
