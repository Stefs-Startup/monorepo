import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { A2UI_VERSION, POCKET_CHEF_CATALOG_ID, validateA2UiServerEnvelope, type A2UiServerEnvelope } from "./domain/a2ui.js";
import type { RelationshipMemory } from "./domain/models.js";
import { EvalStore } from "./eval-store.js";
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

  it("serves Pocket Chef A2UI web client, session replay API, and exports Zero-PII Datadog OTLP spans", async () => {
    const exportedBodies: string[] = [];
    const exportedHeaders: Record<string, string>[] = [];
    const api = createPocketChefApiServer({
      dataDir: null,
      llmConfig: { providerOverride: "local" },
      otlpConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://otlp.datadoghq.com/v1/traces",
        headers: { "dd-api-key": "dd-secret-key" },
        destination: "datadog",
        fetchImpl: (async (_url, init) => {
          exportedBodies.push(String(init?.body ?? ""));
          exportedHeaders.push((init?.headers as Record<string, string>) ?? {});
          return new Response("{}", { status: 200 });
        }) as typeof fetch,
      },
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      // 1. Web client at GET /
      const webRes = await fetch(`${baseUrl}/`);
      assert.equal(webRes.status, 200);
      const webHtml = await webRes.text();
      assert.ok(webHtml.includes("Pocket Chef"));
      assert.ok(webHtml.includes("Observability &amp; Loop Inspector"));
      assert.ok(webHtml.includes("Device / Sync Surface"));
      assert.ok(webHtml.includes("Share Fridge / Pantry"));
      assert.ok(webHtml.includes("100-Point Scorecard &amp; Disqualifiers"));
      assert.ok(webHtml.includes("Why this?"));
      assert.ok(webHtml.includes("/api/v1/chef/stream"));

      // 2. Run a turn containing PII to verify scrubbing across replay + OTLP
      const sessionId = "11111111-2222-4333-8444-555555555555";
      const streamRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
        },
        body: JSON.stringify({
          sessionId,
          inputType: "message",
          text: "I want spicy Thai takeout tonight, contact me at chef.fan@example.com",
        }),
      });
      assert.equal(streamRes.status, 200);
      await readSseResponse(streamRes);

      // Give microtask/promise a tick for async OTLP export
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(exportedBodies.length, 1);
      assert.equal(exportedHeaders[0]?.["dd-api-key"], "dd-secret-key");
      assert.equal(exportedBodies[0]!.includes("chef.fan@example.com"), false);
      assert.ok(exportedBodies[0]!.includes("[REDACTED_EMAIL]"));
      assert.ok(exportedBodies[0]!.includes("gen_ai.prompt"));
      assert.ok(exportedBodies[0]!.includes("gen_ai.completion"));
      assert.ok(exportedBodies[0]!.includes("4bf92f3577b34da6a3ce929d0e0e4736"));

      // 3. Verify /api/v1/evals/sessions and /replay
      const sessionsRes = await fetch(`${baseUrl}/api/v1/evals/sessions`);
      assert.equal(sessionsRes.status, 200);
      const sessionsJson = (await sessionsRes.json()) as {
        sessions: Array<{ sessionId: string; turnCount: number; latestUserInput?: string }>;
      };
      assert.equal(sessionsJson.sessions.length, 1);
      assert.equal(sessionsJson.sessions[0]?.sessionId, sessionId);
      assert.equal(sessionsJson.sessions[0]?.turnCount, 1);
      assert.ok(sessionsJson.sessions[0]?.latestUserInput?.includes("[REDACTED_EMAIL]"));

      const replayRes = await fetch(
        `${baseUrl}/api/v1/evals/sessions/${sessionId}/replay`,
      );
      assert.equal(replayRes.status, 200);
      const replayJson = (await replayRes.json()) as {
        traces: Array<{ userInput?: string; chefReply?: string; renderedComponents?: string[] }>;
      };
      assert.equal(replayJson.traces.length, 1);
      assert.ok(replayJson.traces[0]?.userInput?.includes("spicy Thai takeout"));
      assert.equal(replayJson.traces[0]?.userInput?.includes("chef.fan@example.com"), false);
      assert.ok(Boolean(replayJson.traces[0]?.chefReply));
      assert.ok((replayJson.traces[0]?.renderedComponents ?? []).includes("ChefBubble"));

      // 4. Verify /evals HTML includes Conversation & Loop Replay + 100-point Scorecards + OTLP status
      const evalsRes = await fetch(`${baseUrl}/evals`);
      assert.equal(evalsRes.status, 200);
      const evalsHtml = await evalsRes.text();
      assert.ok(evalsHtml.includes("Conversation &amp; Loop Replay"));
      assert.ok(evalsHtml.includes("100-Point Relational &amp; Actionability Scorecards"));
      assert.ok(evalsHtml.includes("DATADOG"));
      assert.ok(evalsHtml.includes("Open Pocket Chef Web Client"));

      // 5. Verify strict 100-point Expert Chef scorecard endpoint
      const scoreRes = await fetch(
        `${baseUrl}/api/v1/evals/sessions/${sessionId}/scorecard`,
      );
      assert.equal(scoreRes.status, 200);
      const scoreJson = (await scoreRes.json()) as {
        scorecard: { totalScore: number; maxScore: number; hardDisqualifiers: string[] };
      };
      assert.equal(scoreJson.scorecard.maxScore, 100);
      assert.ok(scoreJson.scorecard.hardDisqualifiers.length >= 1);
    } finally {
      await api.close();
    }
  });

  it("syncs DeviceContext 1:1 across Web/Mobile, persists scrubbed LLM learnedWeights into learnedFacts, and feeds full fidelity into 100-point scorecard", async () => {
    const dataDir = makeTempDir();
    let turnIndex = 0;

    const mockUpstream = http.createServer(async (_req, res) => {
      turnIndex += 1;
      const spec =
        turnIndex === 1
          ? {
              reply:
                "Happy to keep breakfast light and steady! Quick check before I pitch ideas: are we cooking from your kitchen or grabbing something out, and what does healthy mean to you today (protein, sustained energy, or lighter calories)? If you want, you can also snap a quick fridge photo or opt into Android Health Connect.",
              whyThisFits:
                "Checks your pantry and personal definition of healthy before recommending specialty ingredients.",
              quickReplies: [
                {
                  label: "Here's what's in my fridge",
                  payload: "I have eggs, oats, milk, and peanut butter.",
                  nudgeKind: "share_pantry",
                },
                {
                  label: "Why are you asking?",
                  payload: "Why did you ask about my fridge and what healthy means?",
                  nudgeKind: "explain_why",
                },
                {
                  label: "Just use basic staples",
                  payload: "Just give me something fast with eggs or oats.",
                  nudgeKind: "swap_staples",
                },
              ],
              hiddenWeightsObserved: [
                "prefers simple high-protein morning fuel",
                "prefers simple high-protein morning fuel",
                "wants steady energy email chef.user@example.com",
              ],
            }
          : {
              reply:
                "With eggs and oats on hand, go for a 5-minute soft-scrambled egg bowl over warm salted oats — silky curds, zero specialty shopping, and steady protein for your morning.",
              whyThisFits:
                "Uses only Tier-1 staples you already confirmed with fast cleanup.",
              choiceDeck: {
                title: "Simple Staple Breakfasts",
                subtitle: "Built strictly from what you have on hand.",
                items: [
                  {
                    id: "savory_egg_oats",
                    title: "5-Min Soft-Scramble & Warm Oats",
                    subtitle: "Creamy eggs folded over savory oats with a pinch of salt and pepper.",
                    whyThisFits: "High protein, under 6 minutes, zero grocery run.",
                    timeMinutes: 6,
                    estimatedCostDollars: 2,
                    ctaLabel: "Make this",
                  },
                ],
              },
              quickReplies: [
                {
                  label: "Why this combo?",
                  payload: "Why did you suggest savory egg oats?",
                  nudgeKind: "explain_why",
                },
                {
                  label: "Swap for sweet oats",
                  payload: "What about a sweet peanut butter oat bowl instead?",
                  nudgeKind: "swap_staples",
                },
              ],
              hiddenWeightsObserved: ["likes fast low-cleanup weekday breakfasts"],
            };

      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(spec) } }] })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });

    await new Promise<void>((resolve) => mockUpstream.listen(0, "127.0.0.1", resolve));
    const upAddr = mockUpstream.address() as { port: number };
    const api = createPocketChefApiServer({
      dataDir,
      llmConfig: {
        providerOverride: "openai",
        openaiApiKey: "sk-test-sync-key",
        openaiBaseUrl: `http://127.0.0.1:${upAddr.port}`,
        firstByteTimeoutMs: 2000,
        totalTimeoutMs: 4000,
      },
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      const sharedSessionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
      // 1. Create session with Android DeviceContext (including PII in healthGoalSummary)
      const createRes = await fetch(`${baseUrl}/api/v1/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sharedSessionId,
          deviceContext: {
            surface: "android",
            supportsCamera: true,
            healthPlatform: "health_connect",
            healthConnected: false,
            healthGoalSummary: "Morning protein focus, contact alice@example.com",
          },
        }),
      });
      assert.equal(createRes.status, 201);
      const createdJson = (await createRes.json()) as {
        sessionId: string;
        deviceContext: {
          surface: string;
          supportsCamera: boolean;
          healthPlatform: string;
          healthConnected: boolean;
          healthGoalSummary: string | null;
        };
        memory: RelationshipMemory;
      };
      assert.equal(createdJson.deviceContext.surface, "android");
      assert.equal(createdJson.deviceContext.supportsCamera, true);
      assert.equal(createdJson.deviceContext.healthPlatform, "health_connect");
      assert.equal(
        createdJson.deviceContext.healthGoalSummary?.includes("alice@example.com"),
        false,
      );
      assert.ok(
        createdJson.deviceContext.healthGoalSummary?.includes("[REDACTED_EMAIL]"),
      );
      assert.equal(createdJson.memory.deviceContext?.surface, "android");

      // 2. GET /api/v1/sessions/:id returns synced DeviceContext
      const getRes = await fetch(`${baseUrl}/api/v1/sessions/${sharedSessionId}`);
      assert.equal(getRes.status, 200);
      const getJson = (await getRes.json()) as {
        deviceContext: { surface: string; healthPlatform: string };
        memory: RelationshipMemory;
      };
      assert.equal(getJson.deviceContext.surface, "android");
      assert.equal(getJson.memory.deviceContext?.healthPlatform, "health_connect");

      // 2b. Turn-0 blank-slate start greeting must NOT produce a premature failing scorecard
      const startOnlyRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sharedSessionId,
          inputType: "start",
        }),
      });
      assert.equal(startOnlyRes.status, 200);
      await readSseResponse(startOnlyRes);
      const startScoreRes = await fetch(
        `${baseUrl}/api/v1/evals/sessions/${sharedSessionId}/scorecard`,
      );
      assert.equal(
        startScoreRes.status,
        404,
        "Turn-0 start greeting alone must return 404 (not a premature 50/100 local-fallback failure)",
      );

      // 3. Turn 1 via SSE stream (preserves Android deviceContext & persists deterministic preferenceFacts + deduplicated scrubbed LLM weights)
      const t1Res = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sharedSessionId,
          inputType: "message",
          text: "Need a healthy breakfast today",
        }),
      });
      assert.equal(t1Res.status, 200);
      const t1Sse = await readSseResponse(t1Res);
      const t1Mem = t1Sse.events.find((e) => e.event === "memory")?.data as RelationshipMemory;
      assert.ok(t1Mem);
      assert.equal(t1Mem.deviceContext?.surface, "android");
      assert.ok(
        t1Mem.learnedFacts.some((f) => f.id === "fact_pref_healthy_breakfast"),
        `Expected deterministic fact_pref_healthy_breakfast on Turn 1, got ${JSON.stringify(t1Mem.learnedFacts)}`,
      );
      assert.ok(
        t1Mem.learnedFacts.length >= 2,
        `Expected LLM learnedWeights persisted into learnedFacts, got ${JSON.stringify(t1Mem.learnedFacts)}`,
      );
      const summaries = t1Mem.learnedFacts.map((f) => f.summary);
      assert.equal(
        summaries.some((s) => s.includes("chef.user@example.com")),
        false,
        "Zero-PII scrubbing must strip email from LLM learnedWeights",
      );
      const normalizedSummaries = summaries.map((s) => s.toLowerCase());
      assert.equal(
        new Set(normalizedSummaries).size,
        normalizedSummaries.length,
        "learnedFacts must be deduplicated",
      );

      // 4. Turn 2 switches surface to iOS on the SAME sessionId (Web/Mobile sync) and retains BOTH Turn 1 & Turn 2 preferenceFacts
      const t2Res = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sharedSessionId,
          inputType: "message",
          text: "What about something more simple — I have eggs and rolled oats",
          deviceContext: {
            surface: "ios",
            supportsCamera: true,
            healthPlatform: "apple_health",
            healthConnected: true,
            healthGoalSummary: "Steady morning energy",
          },
        }),
      });
      assert.equal(t2Res.status, 200);
      const t2Sse = await readSseResponse(t2Res);
      const t2Mem = t2Sse.events.find((e) => e.event === "memory")?.data as RelationshipMemory;
      assert.equal(t2Mem.deviceContext?.surface, "ios");
      assert.equal(t2Mem.deviceContext?.healthPlatform, "apple_health");
      assert.equal(t2Mem.deviceContext?.healthConnected, true);
      assert.ok(
        t2Mem.learnedFacts.some((f) => f.id === "fact_pref_healthy_breakfast"),
        `Expected Turn 1 fact_pref_healthy_breakfast to persist on Turn 2, got ${JSON.stringify(t2Mem.learnedFacts)}`,
      );
      assert.ok(
        t2Mem.learnedFacts.some((f) => f.id === "fact_pref_simple_effort"),
        `Expected Turn 2 fact_pref_simple_effort to persist alongside Turn 1 fact, got ${JSON.stringify(t2Mem.learnedFacts)}`,
      );

      // 5. Verify Replay stores full card texts & quickReplyLabels, and 100-point scorecard evaluates cleanly
      const replayRes = await fetch(
        `${baseUrl}/api/v1/evals/sessions/${sharedSessionId}/replay`,
      );
      assert.equal(replayRes.status, 200);
      const replayJson = (await replayRes.json()) as {
        traces: Array<{
          inputType: string;
          renderedCardTexts?: string[];
          quickReplyLabels?: string[];
          memorySummary?: { learnedFactCount: number; deviceContext?: { surface: string } };
        }>;
      };
      const messageTraces = replayJson.traces.filter((t) => t.inputType === "message");
      assert.equal(messageTraces.length, 2);
      assert.ok((messageTraces[0]?.quickReplyLabels ?? []).length >= 2);
      assert.ok((messageTraces[1]?.renderedCardTexts ?? []).length >= 2);
      assert.equal(messageTraces[1]?.memorySummary?.deviceContext?.surface, "ios");

      const scoreRes = await fetch(
        `${baseUrl}/api/v1/evals/sessions/${sharedSessionId}/scorecard`,
      );
      assert.equal(scoreRes.status, 200);
      const scoreJson = (await scoreRes.json()) as {
        scorecard: {
          totalScore: number;
          maxScore: number;
          passedReleaseBar: boolean;
          hardDisqualifiers: string[];
          dimensions: Array<{ id: string; maxScore: number }>;
        };
      };
      assert.equal(scoreJson.scorecard.maxScore, 100);
      assert.equal(scoreJson.scorecard.dimensions.length, 10);
      assert.equal(
        scoreJson.scorecard.hardDisqualifiers.length,
        0,
        `Expected 0 disqualifiers on healthy grounded session, got ${JSON.stringify(scoreJson.scorecard.hardDisqualifiers)}`,
      );
      assert.ok(
        scoreJson.scorecard.totalScore >= 80,
        `Expected >= 80/100 on grounded 2-turn session, got ${scoreJson.scorecard.totalScore}`,
      );

      // 6. Verify /evals HTML renders the 100-point score & surface badge
      const evalsRes = await fetch(`${baseUrl}/evals`);
      assert.equal(evalsRes.status, 200);
      const evalsHtml = await evalsRes.text();
      assert.ok(evalsHtml.includes("/ 100"));
      assert.ok(evalsHtml.includes("ios"));
    } finally {
      await api.close();
      await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("emits per-stage phaseTimings in SSE done, exposes Datadog Traces/Metrics/Logs status in /health, emits Zero-PII persona scorecards, and renders Web Client waterfall + deep links", async () => {
    const tracePayloads: string[] = [];
    const metricPayloads: string[] = [];
    const logPayloads: string[] = [];
    const secretDdKey = "dd-super-secret-api-key-987654";

    const api = createPocketChefApiServer({
      dataDir: null,
      llmConfig: { providerOverride: "local" },
      ddSite: "datadoghq.com",
      ddEnv: "test",
      otlpConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://otlp.datadoghq.com/v1/traces",
        headers: { "dd-api-key": secretDdKey },
        destination: "datadog",
        fetchImpl: (async (_url, init) => {
          tracePayloads.push(String(init?.body ?? ""));
          return new Response("{}", { status: 200 });
        }) as typeof fetch,
      },
      metricsConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://api.datadoghq.com/api/v2/series",
        headers: { "dd-api-key": secretDdKey },
        destination: "datadog",
        fetchImpl: (async (_url, init) => {
          metricPayloads.push(String(init?.body ?? ""));
          return new Response("{}", { status: 202 });
        }) as typeof fetch,
      },
      logsConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://http-intake.logs.datadoghq.com/api/v2/logs",
        headers: { "dd-api-key": secretDdKey },
        destination: "datadog",
        fetchImpl: (async (_url, init) => {
          logPayloads.push(String(init?.body ?? ""));
          return new Response("{}", { status: 202 });
        }) as typeof fetch,
      },
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      const sessionId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
      const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
      const traceparent = `00-${traceId}-00f067aa0ba902b7-01`;
      const expectedDdTraceId = BigInt("0xa3ce929d0e0e4736").toString(10);

      // 1. Run a turn and verify phaseTimings in SSE done
      const turnRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json", traceparent },
        body: JSON.stringify({
          sessionId,
          inputType: "message",
          text: "I want quick crispy salmon tonight, email me at chef.pii@example.com",
          deviceContext: {
            surface: "android",
            supportsCamera: true,
            healthPlatform: "health_connect",
            healthConnected: true,
          },
        }),
      });
      assert.equal(turnRes.status, 200);
      const turnSse = await readSseResponse(turnRes);
      const doneEvt = turnSse.events.find((e) => e.event === "done");
      assert.ok(doneEvt);
      const doneData = doneEvt.data as {
        traceId: string;
        phaseTimings?: {
          nlParseMs?: number;
          llmMs?: number;
          firewallMs?: number;
          compileMs?: number;
        };
      };
      assert.equal(doneData.traceId, traceId);
      assert.ok(doneData.phaseTimings, "SSE done event must include phaseTimings");
      assert.equal(typeof doneData.phaseTimings.nlParseMs, "number");
      assert.equal(typeof doneData.phaseTimings.llmMs, "number");
      assert.equal(typeof doneData.phaseTimings.firewallMs, "number");
      assert.equal(typeof doneData.phaseTimings.compileMs, "number");

      // 2. Emit UI signal with W3C traceparent
      const sigRes = await fetch(`${baseUrl}/api/v1/evals/signal`, {
        method: "POST",
        headers: { "Content-Type": "application/json", traceparent },
        body: JSON.stringify({
          eventId: "sig-dd-1",
          sessionId,
          turnId: "turn_2",
          signalType: "reply_chip_tapped",
          value: "Why did you pick that?",
          attributes: { surface: "android", nudgeKind: "explain_why" },
        }),
      });
      assert.equal(sigRes.status, 202);

      // 3. Emit persona scorecard via POST /api/v1/evals/persona-report (with PII to verify scrubbing)
      const personaRes = await fetch(`${baseUrl}/api/v1/evals/persona-report`, {
        method: "POST",
        headers: { "Content-Type": "application/json", traceparent },
        body: JSON.stringify({
          sessionId,
          personaId: "health_morning_commuter",
          personaName: "Morning Commuter chef.pii@example.com",
          surface: "android",
          agentMode: "gemini",
          totalScore: 96,
          maxScore: 100,
          passed: true,
          hardDisqualifiers: [],
          warnings: ["Bearer secret_eval_tok_123"],
          turnCount: 3,
        }),
      });
      assert.equal(personaRes.status, 202);
      const personaJson = (await personaRes.json()) as {
        recorded: boolean;
        evaluation: { personaId: string; totalScore: number; passed: boolean };
      };
      assert.equal(personaJson.recorded, true);
      assert.equal(personaJson.evaluation.personaId, "health_morning_commuter");
      assert.equal(personaJson.evaluation.totalScore, 96);
      assert.equal(personaJson.evaluation.passed, true);

      // 4. Also verify GET /api/v1/evals/sessions/:id/scorecard?emit=1&personaId=...
      const emitScoreRes = await fetch(
        `${baseUrl}/api/v1/evals/sessions/${sessionId}/scorecard?emit=1&personaId=session_live_check`,
        { headers: { traceparent } },
      );
      assert.equal(emitScoreRes.status, 200);
      const emitScoreJson = (await emitScoreRes.json()) as {
        emitted?: boolean;
        evaluation?: { personaId: string };
      };
      assert.equal(emitScoreJson.emitted, true);
      assert.equal(emitScoreJson.evaluation?.personaId, "session_live_check");

      await api.store.flushTelemetry();

      // 5. Verify GET /health exposes unified datadog status (traces, metrics, logs, links) with ZERO secrets
      const healthRes = await fetch(`${baseUrl}/health`, { headers: { traceparent } });
      assert.equal(healthRes.status, 200);
      const healthText = await healthRes.text();
      assert.equal(healthText.includes(secretDdKey), false, "DD_API_KEY must never leak in /health");
      const health = JSON.parse(healthText) as {
        otlp: { enabled: boolean; exportedSpans: number; failedSpans: number };
        datadog: {
          site: string;
          service: string;
          env: string;
          traces: { enabled: boolean; exported: number; failed: number };
          metrics: { enabled: boolean; exported: number; failed: number };
          logs: { enabled: boolean; exported: number; failed: number };
          links: { apmTracesUrl: string; logsUrl: string; metricsExplorerUrl: string };
        };
      };
      assert.equal(health.otlp.enabled, true);
      assert.equal(health.datadog.site, "datadoghq.com");
      assert.equal(health.datadog.traces.enabled, true);
      assert.ok(health.datadog.traces.exported > 0);
      assert.equal(health.datadog.traces.failed, 0);
      assert.equal(health.datadog.metrics.enabled, true);
      assert.ok(health.datadog.metrics.exported > 0);
      assert.equal(health.datadog.metrics.failed, 0);
      assert.equal(health.datadog.logs.enabled, true);
      assert.ok(health.datadog.logs.exported > 0);
      assert.equal(health.datadog.logs.failed, 0);
      assert.ok(health.datadog.links.apmTracesUrl.includes("app.datadoghq.com/apm/traces"));
      assert.ok(health.datadog.links.logsUrl.includes("app.datadoghq.com/logs"));

      // 6. Verify Datadog Traces + Metrics + Logs payloads (child waterfall spans, correlation, Zero-PII)
      const allTraces = tracePayloads.join("\n");
      const allMetrics = metricPayloads.join("\n");
      const allLogs = logPayloads.join("\n");

      assert.ok(allTraces.includes("pocket_chef.turn"));
      assert.ok(allTraces.includes("pocket_chef.nl_parse"));
      assert.ok(allTraces.includes("pocket_chef.llm.generate"));
      assert.ok(allTraces.includes("pocket_chef.allergen_firewall"));
      assert.ok(allTraces.includes("pocket_chef.a2ui.compile"));
      assert.ok(allTraces.includes("pocket_chef.signal"));
      assert.ok(allTraces.includes("pocket_chef.eval.persona"));

      assert.ok(allMetrics.includes("pocket_chef.turn.latency_ms"));
      assert.ok(allMetrics.includes("pocket_chef.signal.count"));
      assert.ok(allMetrics.includes("pocket_chef.eval.score_100"));
      assert.ok(allMetrics.includes("pocket_chef.eval.disqualifiers"));

      assert.ok(allLogs.includes(`"dd.trace_id":"${expectedDdTraceId}"`));
      assert.ok(allLogs.includes(`"otel.trace_id":"${traceId}"`));
      assert.ok(allLogs.includes("pocket_chef.eval.persona"));

      for (const [label, body] of [
        ["traces", allTraces],
        ["metrics", allMetrics],
        ["logs", allLogs],
      ] as const) {
        assert.equal(body.includes("chef.pii@example.com"), false, `PII email leaked in ${label}`);
        assert.equal(body.includes("secret_eval_tok_123"), false, `Bearer token leaked in ${label}`);
        assert.equal(body.includes(secretDdKey), false, `DD_API_KEY leaked in ${label}`);
      }

      // 7. Verify Web Client markup renders Datadog Pipeline Status, deep links, Turn Flow Waterfall, signals, and RUM wiring
      const webRes = await fetch(`${baseUrl}/`);
      assert.equal(webRes.status, 200);
      const webHtml = await webRes.text();
      assert.equal(webHtml.includes(secretDdKey), false, "DD_API_KEY must never leak in Web Client HTML");
      assert.ok(webHtml.includes("Datadog Pipeline &amp; Flow Telemetry"));
      assert.ok(webHtml.includes("id=\"dd-status-traces\""));
      assert.ok(webHtml.includes("id=\"dd-status-metrics\""));
      assert.ok(webHtml.includes("id=\"dd-status-logs\""));
      assert.ok(webHtml.includes("id=\"dd-status-rum\""));
      assert.ok(webHtml.includes("Open in Datadog APM"));
      assert.ok(webHtml.includes("Open in Datadog Logs"));
      assert.ok(webHtml.includes("app.datadoghq.com/apm/traces"));
      assert.ok(webHtml.includes("app.datadoghq.com/logs"));
      assert.ok(webHtml.includes("Turn Flow Waterfall"));
      assert.ok(webHtml.includes("wf-parse"));
      assert.ok(webHtml.includes("wf-llm"));
      assert.ok(webHtml.includes("wf-firewall"));
      assert.ok(webHtml.includes("wf-compile"));
      assert.ok(webHtml.includes("/api/v1/evals/signal"));
      assert.ok(webHtml.includes("reply_chip_tapped"));
      assert.ok(webHtml.includes("spot_picked"));
      assert.ok(webHtml.includes("spot_vetoed"));
      assert.ok(webHtml.includes("note_saved"));
      assert.ok(webHtml.includes("fact_forgotten"));
      assert.ok(webHtml.includes("window.DD_RUM"));
      assert.ok(webHtml.includes("setGlobalContextProperty"));
      assert.ok(webHtml.includes("pocket_chef.surface"));
      assert.ok(webHtml.includes("findTurnTraceId"));
      assert.ok(webHtml.includes("makeTraceparent(turnTraceId)"));
      assert.ok(webHtml.includes("id=\"pantry-photo-input\""));
      assert.ok(webHtml.includes("id=\"btn-upload-fridge-photo\""));
      assert.ok(webHtml.includes("id=\"btn-voice-pantry\""));
      assert.ok(webHtml.includes("explicitHealthDisconnect"));
    } finally {
      await api.close();
    }
  });

  it("preserves cross-surface session merge, routes chat.reply actions through live LLM, syncs health disconnect, and emits repair_passes & health_connected telemetry (G2.1, G2.2, G2.3, G4.1)", async () => {
    let llmCallCount = 0;
    const exportedTraceBodies: string[] = [];
    const exportedLogBodies: string[] = [];

    const mockLlmFetch: typeof fetch = async () => {
      llmCallCount += 1;
      // First call triggers 1 allergen repair pass (mentions "peanut" then repairs cleanly)
      const body =
        llmCallCount === 1
          ? JSON.stringify({
              reply: "Try crispy peanut noodles for lunch!",
              quickReplies: [{ label: "Why this?", nudgeKind: "explain_why" }],
            })
          : JSON.stringify({
              reply:
                "Keeping it strictly peanut-free and high-protein: soft-scrambled eggs on warm toast hit steady morning energy without fancy groceries.",
              whyThisFits: "Matches your synced Health Connect goal using everyday Tier-1 staples.",
              quickReplies: [
                { label: "Why did you pick this?", payload: "Why did you pick scrambled eggs?", nudgeKind: "explain_why" },
                { label: "Share my fridge", payload: "Here is my fridge", nudgeKind: "share_pantry" },
              ],
              hiddenWeightsObserved: ["goal:high_protein_morning"],
            });

      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          start(controller) {
            const sse = `data: ${JSON.stringify({
              candidates: [{ content: { parts: [{ text: body }] } }],
            })}\n\n`;
            controller.enqueue(encoder.encode(sse));
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    };

    const otlpFetch: typeof fetch = async (_input, init) => {
      exportedTraceBodies.push(String(init?.body ?? ""));
      return new Response("{}", { status: 200 });
    };
    const logsFetch: typeof fetch = async (_input, init) => {
      exportedLogBodies.push(String(init?.body ?? ""));
      return new Response("{}", { status: 202 });
    };

    const api = createPocketChefApiServer({
      dataDir: null,
      llmConfig: {
        providerOverride: "gemini",
        geminiApiKey: "test-key",
        fetchImpl: mockLlmFetch,
      },
      otlpConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://otlp.datadoghq.com/v1/traces",
        headers: { "dd-api-key": "dd-test-key" },
        destination: "datadog",
        fetchImpl: otlpFetch,
      },
      logsConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://http-intake.logs.datadoghq.com/api/v2/logs",
        headers: { "dd-api-key": "dd-test-key" },
        destination: "datadog",
        fetchImpl: logsFetch,
      },
    });
    const { baseUrl } = await api.listen(0);

    try {
      const sessionId = "11111111-2222-4333-8444-555555555555";

      // 1. Create Android session with connected Health Connect + peanut allergy + pantry
      const createRes = await fetch(`${baseUrl}/api/v1/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          deviceContext: {
            surface: "android",
            supportsCamera: true,
            healthPlatform: "health_connect",
            healthConnected: true,
            healthGoalSummary: "High-protein mornings & steady energy",
          },
          memory: {
            hardAllergens: ["PEANUT"],
            knownIngredients: [{ id: "ing_eggs", name: "Eggs", note: "On hand", used: false }],
            learnedFacts: [{ id: "f_android", category: "Health", summary: "Prefers high-protein meals" }],
            userTurnCount: 1,
          },
        }),
      });
      assert.equal(createRes.status, 201);
      const createdJson = (await createRes.json()) as {
        policy?: { revision: number };
        memory: { deviceContext?: { healthConnected?: boolean; healthGoalSummary?: string | null } };
      };
      assert.ok(createdJson.policy, "POST /api/v1/sessions must include policy object");
      assert.equal(createdJson.memory.deviceContext?.healthConnected, true);

      // 2. Android taps a QuickReply (`inputType: "action"`, `action.name: "chat.reply"`) -> MUST invoke live LLM (and repair pass!)
      const actionRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          inputType: "action",
          action: {
            version: "1.0",
            action: {
              name: "chat.reply",
              surfaceId: "turn_1",
              sourceComponentId: "quick_replies",
              context: { text: "Give me a quick breakfast idea" },
            },
          },
          deviceContext: {
            surface: "android",
            supportsCamera: true,
            healthPlatform: "health_connect",
            healthConnected: true,
            healthGoalSummary: "High-protein mornings & steady energy",
          },
        }),
      });
      assert.equal(actionRes.status, 200);
      const actionSse = await actionRes.text();
      assert.ok(actionSse.includes('"agentMode":"gemini"'), `Expected chat.reply action to invoke live gemini, got: ${actionSse}`);
      assert.ok(actionSse.includes('"repairPasses":1'), `Expected repairPasses: 1 in done SSE event, got: ${actionSse}`);
      assert.equal(llmCallCount, 2, "Expected 1 initial LLM call + 1 allergen repair pass");

      // 3. Switch to Web surface with empty client memory snapshot -> server MUST preserve Android facts, pantry, allergens & healthGoalSummary!
      const webHopRes = await fetch(`${baseUrl}/api/v1/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          deviceContext: {
            surface: "web",
            supportsCamera: false,
            healthPlatform: "none",
            healthConnected: false,
            healthGoalSummary: null,
          },
          memory: {
            learnedFacts: [],
            knownIngredients: [],
            hardAllergens: [],
            userTurnCount: 0,
          },
        }),
      });
      assert.equal(webHopRes.status, 200);

      const getRes = await fetch(`${baseUrl}/api/v1/sessions/${encodeURIComponent(sessionId)}`);
      assert.equal(getRes.status, 200);
      const getJson = (await getRes.json()) as {
        policy?: { revision: number };
        memory: {
          learnedFacts: Array<{ id: string }>;
          knownIngredients: Array<{ name: string }>;
          hardAllergens: string[];
          deviceContext?: { surface: string; supportsCamera: boolean; healthPlatform: string; healthConnected?: boolean; healthGoalSummary?: string | null };
        };
      };
      assert.ok(getJson.policy, "GET /api/v1/sessions/:id must include policy object");
      assert.ok(getJson.memory.learnedFacts.some((f) => f.id === "f_android"), "Web hop must not wipe server learnedFacts");
      assert.ok(getJson.memory.knownIngredients.some((i) => i.name === "Eggs"), "Web hop must not wipe server knownIngredients");
      assert.ok(getJson.memory.hardAllergens.includes("PEANUT"), "Web hop must not wipe server hardAllergens");
      assert.equal(getJson.memory.deviceContext?.surface, "web");
      assert.equal(getJson.memory.deviceContext?.supportsCamera, false);
      assert.equal(getJson.memory.deviceContext?.healthConnected, true);
      assert.equal(getJson.memory.deviceContext?.healthGoalSummary, "High-protein mornings & steady energy");

      // 4. Explicit one-tap disconnect clears healthConnected=false & healthGoalSummary=null on server
      const discRes = await fetch(`${baseUrl}/api/v1/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          explicitHealthDisconnect: true,
          deviceContext: {
            surface: "android",
            supportsCamera: true,
            healthPlatform: "health_connect",
            healthConnected: false,
            healthGoalSummary: null,
          },
        }),
      });
      assert.equal(discRes.status, 200);
      const discJson = (await discRes.json()) as {
        memory: { deviceContext?: { healthConnected?: boolean; healthGoalSummary?: string | null } };
      };
      assert.equal(discJson.memory.deviceContext?.healthConnected, false);
      assert.equal(discJson.memory.deviceContext?.healthGoalSummary, null);

      // 5. Flush telemetry & verify pocket_chef.repair_passes and pocket_chef.health_connected were emitted
      await api.store.flushTelemetry();
      const allTraces = exportedTraceBodies.join("\n");
      const allLogs = exportedLogBodies.join("\n");
      assert.ok(allTraces.includes("pocket_chef.repair_passes"), "Expected pocket_chef.repair_passes on OTLP spans");
      assert.ok(allTraces.includes("pocket_chef.health_connected"), "Expected pocket_chef.health_connected on OTLP spans");
      assert.ok(allLogs.includes('"repairPasses":1'), "Expected repairPasses in Datadog turn log");
      assert.ok(allLogs.includes('"healthConnected":true'), "Expected healthConnected in Datadog turn log");
    } finally {
      await api.close();
    }
  });

  it("supports multi-tag detailed feedback with Zero-PII scrubbing in Datadog spans/logs, enriches /evals notes, renders modal markup in GET /, and deduplicates near-identical learnedFacts", async () => {
    const tracePayloads: string[] = [];
    const logPayloads: string[] = [];
    const rawEmail = "detail.reviewer@example.com";
    const rawToken = "Bearer ultra_secret_modal_tok_42";

    const mockLlmFetch: typeof fetch = async () => {
      const body = JSON.stringify({
        reply: "Let's keep breakfast easy: soft-scrambled eggs on warm buttered toast in 5 minutes.",
        whyThisFits: "Matches your simple, low-effort style.",
        quickReplies: [
          { label: "Why this?", payload: "Why scrambled eggs?", nudgeKind: "explain_why" },
        ],
        hiddenWeightsObserved: [
          "Prefers simple, low-effort meals",
          "Wants simple low-effort meals.",
          "Prefers crisp morning texture",
        ],
      });
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  candidates: [{ content: { parts: [{ text: body }] } }],
                })}\n\n`,
              ),
            );
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    };

    const api = createPocketChefApiServer({
      dataDir: null,
      llmConfig: {
        providerOverride: "gemini",
        geminiApiKey: "test-modal-key",
        fetchImpl: mockLlmFetch,
      },
      otlpConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://otlp.datadoghq.com/v1/traces",
        headers: { "dd-api-key": "dd-test-key" },
        destination: "datadog",
        fetchImpl: (async (_url, init) => {
          tracePayloads.push(String(init?.body ?? ""));
          return new Response("{}", { status: 200 });
        }) as typeof fetch,
      },
      logsConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://http-intake.logs.datadoghq.com/api/v2/logs",
        headers: { "dd-api-key": "dd-test-key" },
        destination: "datadog",
        fetchImpl: (async (_url, init) => {
          logPayloads.push(String(init?.body ?? ""));
          return new Response("{}", { status: 202 });
        }) as typeof fetch,
      },
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      // 1. Verify Detailed Feedback modal markup & controls in GET /
      const webRes = await fetch(`${baseUrl}/`);
      assert.equal(webRes.status, 200);
      const webHtml = await webRes.text();
      assert.ok(webHtml.includes('id="feedback-modal"'));
      assert.ok(webHtml.includes('role="dialog"'));
      assert.ok(webHtml.includes('aria-modal="true"'));
      assert.ok(webHtml.includes('id="fb-modal-comment"'));
      assert.ok(webHtml.includes('id="fb-modal-tags"'));
      assert.ok(webHtml.includes("Detailed Feedback…"));
      assert.ok(webHtml.includes("Add / Edit details…"));
      assert.ok(webHtml.includes("Detailed note saved"));
      assert.ok(webHtml.includes("pocket_chef.detailed_feedback"));
      for (const tagId of [
        "great_craft",
        "helpful_pacing",
        "felt_scripted",
        "generic_question",
        "overbearing",
        "assumed_too_much",
        "not_actionable",
        "missed_allergy",
        "too_pushy",
        "too_generic",
        "off_topic",
        "other",
      ]) {
        assert.ok(webHtml.includes(`"${tagId}"`), `Expected feedback tag ${tagId} in Web Client modal`);
      }

      // 2. Verify near-duplicate learnedFacts deduplication ("Simple, low-effort meals" vs "Prefers simple, low-effort meals")
      const sessionId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      const traceId = "5af92f3577b34da6a3ce929d0e0e4739";
      const traceparent = `00-${traceId}-00f067aa0ba902c8-01`;

      const turnRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json", traceparent },
        body: JSON.stringify({
          sessionId,
          inputType: "message",
          text: "I want something simple and easy for breakfast",
        }),
      });
      assert.equal(turnRes.status, 200);
      const turnSse = await readSseResponse(turnRes);
      const memEvt = turnSse.events.find((e) => e.event === "memory")?.data as RelationshipMemory;
      assert.ok(memEvt);
      const simpleMatches = memEvt.learnedFacts.filter((f) =>
        f.summary.toLowerCase().includes("low-effort") ||
        f.summary.toLowerCase().includes("low effort"),
      );
      assert.equal(
        simpleMatches.length,
        1,
        `Expected near-duplicate simple/low-effort facts to deduplicate to 1, got ${JSON.stringify(memEvt.learnedFacts)}`,
      );
      assert.ok(
        memEvt.learnedFacts.some((f) => f.summary.toLowerCase().includes("crisp morning texture")),
        "Distinct LLM learned fact should still be preserved",
      );

      // 3. Submit multi-tag detailed feedback with PII & >400 char comment reusing turn traceparent
      const longTail = "x".repeat(420);
      const detailedComment = `Assumed avocado without asking; reach ${rawEmail} with ${rawToken} ${longTail}`;
      const fbRes = await fetch(`${baseUrl}/api/v1/evals/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json", traceparent },
        body: JSON.stringify({
          eventId: "fb-modal-detail-1",
          sessionId,
          turnId: "turn_2",
          rating: "down",
          reasonTag: "assumed_too_much",
          tags: ["assumed_too_much", "felt_scripted", "not_actionable"],
          comment: detailedComment,
        }),
      });
      assert.equal(fbRes.status, 202);
      const fbJson = (await fbRes.json()) as {
        accepted: number;
        policyRevision: number;
      };
      assert.equal(fbJson.accepted, 1);
      assert.ok(fbJson.policyRevision >= 1);

      await api.store.flushTelemetry();

      // 4. Verify Datadog APM span & correlated Log carry scrubbed multi-tag + truncated comment with Zero-PII
      const allTraces = tracePayloads.join("\n");
      const allLogs = logPayloads.join("\n");

      assert.ok(allTraces.includes("pocket_chef.feedback"));
      assert.ok(allTraces.includes("pocket_chef.feedback_tags"));
      assert.ok(allTraces.includes("assumed_too_much,felt_scripted,not_actionable"));
      assert.ok(allTraces.includes("pocket_chef.has_comment"));
      assert.ok(allTraces.includes("pocket_chef.feedback_comment"));
      assert.ok(allTraces.includes("[REDACTED_EMAIL]"));
      assert.ok(allTraces.includes("[REDACTED_TOKEN]"));
      assert.equal(allTraces.includes(rawEmail), false, "Raw email must never appear in OTLP feedback span");
      assert.equal(allTraces.includes("ultra_secret_modal_tok_42"), false, "Raw token must never appear in OTLP feedback span");

      // Parse OTLP feedback span to confirm comment truncation <= 400 chars
      const parsedTracePayloads = tracePayloads.map((p) => JSON.parse(p) as {
        resourceSpans: Array<{
          scopeSpans: Array<{
            spans: Array<{
              name: string;
              attributes: Array<{ key: string; value: { stringValue?: string; boolValue?: boolean } }>;
            }>;
          }>;
        }>;
      });
      const fbSpan = parsedTracePayloads
        .flatMap((p) => p.resourceSpans)
        .flatMap((rs) => rs.scopeSpans)
        .flatMap((ss) => ss.spans)
        .find((s) => s.name === "pocket_chef.feedback");
      assert.ok(fbSpan, "Expected pocket_chef.feedback OTLP span");
      const fbAttrs = new Map(fbSpan.attributes.map((a) => [a.key, a.value]));
      assert.equal(fbAttrs.get("pocket_chef.has_comment")?.boolValue, true);
      assert.equal(
        fbAttrs.get("pocket_chef.feedback_tags")?.stringValue,
        "assumed_too_much,felt_scripted,not_actionable",
      );
      const spanCommentVal = fbAttrs.get("pocket_chef.feedback_comment")?.stringValue ?? "";
      assert.ok(spanCommentVal.length > 0 && spanCommentVal.length <= 400);
      assert.ok(spanCommentVal.includes("[REDACTED_EMAIL]"));
      assert.ok(spanCommentVal.includes("[REDACTED_TOKEN]"));

      // Verify Datadog correlated log
      assert.ok(allLogs.includes("pocket_chef.feedback"));
      assert.ok(allLogs.includes("assumed_too_much,felt_scripted,not_actionable"));
      assert.ok(allLogs.includes("[REDACTED_EMAIL]"));
      assert.ok(allLogs.includes("[REDACTED_TOKEN]"));
      assert.equal(allLogs.includes(rawEmail), false, "Raw email must never appear in Datadog feedback log");
      assert.equal(allLogs.includes("ultra_secret_modal_tok_42"), false, "Raw token must never appear in Datadog feedback log");

      // 5. Verify /evals HTML displays all tags + turn/session reference alongside scrubbed comment
      const evalsRes = await fetch(`${baseUrl}/evals`);
      assert.equal(evalsRes.status, 200);
      const evalsHtml = await evalsRes.text();
      assert.ok(evalsHtml.includes("assumed_too_much"));
      assert.ok(evalsHtml.includes("felt_scripted"));
      assert.ok(evalsHtml.includes("not_actionable"));
      assert.ok(evalsHtml.includes("<code>turn_2</code>"));
      assert.ok(evalsHtml.includes("[REDACTED_EMAIL]"));
      assert.equal(evalsHtml.includes(rawEmail), false);
      assert.equal(evalsHtml.includes("ultra_secret_modal_tok_42"), false);
    } finally {
      await api.close();
    }
  });

  it("streams multi-insight ChefBubble frames, renders valid Web Client accordion & insight_expanded telemetry markup, and records Zero-PII insight expansion signals", async () => {
    const tracePayloads: string[] = [];
    const logPayloads: string[] = [];

    let capturedGeminiReqBody = "";
    const mockLlmFetch: typeof fetch = async (_input, init) => {
      capturedGeminiReqBody = String(init?.body ?? "");
      const body = JSON.stringify({
        reply:
          "Soft-scrambled eggs folded over warm salted oats hit your morning protein target in six minutes with zero specialty shopping.",
        insights: [
          {
            kind: "why_it_fits",
            title: "Why this fits you",
            body: "Fits your rushed morning and uses staples you already confirmed on hand.",
          },
          {
            kind: "nutrition_goal",
            title: "Nutrition & goal lens",
            body: "Combines complete egg protein with oat soluble fiber so your energy stays steady past noon.",
          },
          {
            kind: "pantry_swaps",
            title: "Pantry & easy swaps (avoiding dairy)",
            body: "Skipping butter and keeping it strictly peanut-free and dairy-free with olive oil.",
            bullets: [
              "Out of oats? Spoon the eggs over leftover rice or toast.",
              "Avoid cheese and finish with black pepper and garlic powder for savory depth.",
            ],
          },
        ],
        quickReplies: [
          { label: "Walk me through it", payload: "Walk me through making this", nudgeKind: "next_move" },
          { label: "Why did you pick this?", payload: "Why this combo?", nudgeKind: "explain_why" },
        ],
        hiddenWeightsObserved: ["goal:steady_morning_energy"],
      });

      const encoder = new TextEncoder();
      const fullChunk = `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: body }] } }],
      })}\n\n`;
      const splitIdx = Math.floor(fullChunk.length / 2);
      return new Response(
        new ReadableStream({
          start(controller) {
            // Emit first chunk immediately, then finish after firstByteTimeoutMs (60ms) to verify attemptTimer is cleared on first byte
            controller.enqueue(encoder.encode(fullChunk.slice(0, splitIdx)));
            setTimeout(() => {
              controller.enqueue(encoder.encode(fullChunk.slice(splitIdx)));
              controller.close();
            }, 90);
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    };

    const api = createPocketChefApiServer({
      dataDir: null,
      llmConfig: {
        providerOverride: "gemini",
        geminiApiKey: "test-insights-key",
        firstByteTimeoutMs: 60,
        totalTimeoutMs: 1500,
        fetchImpl: mockLlmFetch,
      },
      otlpConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://otlp.datadoghq.com/v1/traces",
        headers: { "dd-api-key": "dd-test-key" },
        destination: "datadog",
        fetchImpl: (async (_url, init) => {
          tracePayloads.push(String(init?.body ?? ""));
          return new Response("{}", { status: 200 });
        }) as typeof fetch,
      },
      logsConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://http-intake.logs.datadoghq.com/api/v2/logs",
        headers: { "dd-api-key": "dd-test-key" },
        destination: "datadog",
        fetchImpl: (async (_url, init) => {
          logPayloads.push(String(init?.body ?? ""));
          return new Response("{}", { status: 202 });
        }) as typeof fetch,
      },
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");

    try {
      // 1. Verify Web Client renders collapsible insight accordion CSS/JS & telemetry wiring and parses with zero JS syntax errors
      const webRes = await fetch(`${baseUrl}/`);
      assert.equal(webRes.status, 200);
      const webHtml = await webRes.text();
      assert.ok(webHtml.includes("chef-insights"));
      assert.ok(webHtml.includes("chef-insight"));
      assert.ok(webHtml.includes("why_it_fits"));
      assert.ok(webHtml.includes("nutrition_goal"));
      assert.ok(webHtml.includes("pantry_swaps"));
      assert.ok(webHtml.includes("technique_edge"));
      assert.ok(webHtml.includes("habit_routine"));
      assert.ok(webHtml.includes("insight_expanded"));
      assert.ok(webHtml.includes("pocket_chef.insight_expanded"));
      assert.ok(webHtml.includes('rel="icon" href="data:image/svg+xml,'));

      const scriptMatches = Array.from(webHtml.matchAll(/<script>([\s\S]*?)<\/script>/g));
      assert.ok(scriptMatches.length >= 1, "Expected inline <script> block in Web Client HTML");
      for (const m of scriptMatches) {
        const scriptSource = m[1] ?? "";
        assert.doesNotThrow(
          () => new Function(scriptSource),
          "Inline Web Client <script> must be syntactically valid JS",
        );
      }

      // 2. Stream a live turn with PEANUT + DAIRY allergies active and confirm insights compile without duplication or false firewall blocks
      const sessionId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
      const traceId = "6bf92f3577b34da6a3ce929d0e0e4740";
      const traceparent = `00-${traceId}-00f067aa0ba902c9-01`;

      const streamRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json", traceparent },
        body: JSON.stringify({
          sessionId,
          inputType: "message",
          text: "Need a fast high-protein breakfast with eggs and oats",
          memory: {
            hardAllergens: ["PEANUT", "DAIRY"],
          },
        }),
      });
      assert.equal(streamRes.status, 200);
      const sse = await readSseResponse(streamRes);
      const doneEvt = sse.events.find((e) => e.event === "done")?.data as {
        agentMode: string;
        fallbackUsed: boolean;
      };
      assert.equal(doneEvt.agentMode, "gemini");
      assert.equal(doneEvt.fallbackUsed, false);

      // Verify Gemini schema omits redundant whyThisFits and bounds maxOutputTokens <= 1800
      const parsedGeminiReq = JSON.parse(capturedGeminiReqBody) as {
        generationConfig?: {
          maxOutputTokens?: number;
          responseSchema?: { properties?: Record<string, unknown> };
        };
      };
      assert.equal(parsedGeminiReq.generationConfig?.maxOutputTokens, 1800);
      assert.equal(parsedGeminiReq.generationConfig?.responseSchema?.properties?.whyThisFits, undefined);
      assert.ok(parsedGeminiReq.generationConfig?.responseSchema?.properties?.insights);

      const a2uiFrame = sse.events.find((e) => e.event === "a2ui")?.data as A2UiServerEnvelope;
      assert.ok(a2uiFrame && "createSurface" in a2uiFrame);
      const bubble = (a2uiFrame.createSurface.components ?? []).find(
        (c) => c.component === "ChefBubble",
      );
      assert.ok(bubble && Array.isArray(bubble.insights));
      assert.equal(bubble.insights.length, 3);
      assert.equal(
        bubble.insights.filter((i: Record<string, unknown>) => i.kind === "why_it_fits").length,
        1,
      );

      // 3. Emit insight_expanded signal using the turn's traceId and verify 202 + Datadog trace/log export
      const sigRes = await fetch(`${baseUrl}/api/v1/evals/signal`, {
        method: "POST",
        headers: { "Content-Type": "application/json", traceparent },
        body: JSON.stringify({
          eventId: "sig-insight-exp-1",
          sessionId,
          turnId: "turn_2",
          signalType: "reply_chip_tapped",
          value: "Pantry & easy swaps",
          attributes: {
            action: "insight_expanded",
            insightKind: "pantry_swaps",
            title: "Pantry & easy swaps",
            surface: "web",
          },
        }),
      });
      assert.equal(sigRes.status, 202);

      await api.store.flushTelemetry();
      const allTraces = tracePayloads.join("\n");
      const allLogs = logPayloads.join("\n");
      assert.ok(allTraces.includes("pocket_chef.signal"));
      assert.ok(allTraces.includes(traceId));
      assert.ok(allLogs.includes("reply_chip_tapped"));
    } finally {
      await api.close();
    }
  });

  it("persists Zero-PII session snapshots across restarts and sets X-Accel-Buffering: no on SSE", async () => {
    const dataDir = makeTempDir();
    const sessionId = "99999999-9999-4999-8999-999999999999";

    const api1 = createPocketChefApiServer({
      dataDir,
      ddEnv: "homelab",
      llmConfig: { providerOverride: "local" },
    });
    const { baseUrl: baseUrl1 } = await api1.listen(0, "127.0.0.1");

    try {
      const streamRes = await fetch(`${baseUrl1}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          inputType: "message",
          text: "I have a peanut allergy and want high-protein breakfast; reach me at test@example.com",
        }),
      });
      assert.equal(streamRes.status, 200);
      assert.equal(streamRes.headers.get("x-accel-buffering"), "no");
      await readSseResponse(streamRes);
    } finally {
      await api1.close();
    }

    const rawSnapshot = fs.readFileSync(path.join(dataDir, "sessions.json"), "utf8");
    assert.ok(!rawSnapshot.includes("test@example.com"), "PII must be scrubbed before persisting sessions.json");

    const api2 = createPocketChefApiServer({
      dataDir,
      ddEnv: "homelab",
      llmConfig: { providerOverride: "local" },
    });
    const { baseUrl: baseUrl2 } = await api2.listen(0, "127.0.0.1");

    try {
      const healthRes = await fetch(`${baseUrl2}/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as {
        environment: string;
        persistence: { enabled: boolean; sessionsRestored: number };
      };
      assert.equal(health.environment, "homelab");
      assert.equal(health.persistence.enabled, true);
      assert.equal(health.persistence.sessionsRestored, 1);

      const sessionRes = await fetch(`${baseUrl2}/api/v1/sessions/${sessionId}`);
      assert.equal(sessionRes.status, 200);
      const restored = (await sessionRes.json()) as {
        memory: { hardAllergens: string[] };
      };
      assert.ok(restored.memory.hardAllergens.includes("PEANUT"));
    } finally {
      await api2.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("handles 4-pillar Food Picture A2UI actions, auto-merges collectionHooks, persists sessions.json, and emits Zero-PII nudge/save signals", async () => {
    const dataDir = makeTempDir();
    const logPayloads: string[] = [];
    const sessionId = "12121212-3434-4567-89ab-121212121212";

    const mockFetch: typeof fetch = async () => {
      const body = JSON.stringify({
        reply:
          "Soft-scrambled eggs with turkey bacon and cinnamon oats hit 35g protein, fiber, and slow-burn satiety till noon. Since you're dashing out the door, I tucked a quick fridge check away for later.",
        insights: [
          {
            kind: "nutrition_goal",
            title: "Nutrition & goal lens",
            body: "You get complete egg and turkey bacon protein paired with oat fiber and healthy fats for steady energy.",
          },
          {
            kind: "pantry_swaps",
            title: "Pantry & easy swaps",
            body: "Keeping eggs flagged low so they make your next Trader Joe's run without stalling breakfast today.",
          },
        ],
        quickReplies: [
          { label: "Save to Cookbook", payload: "Save this breakfast", nudgeKind: "save_cookbook" },
          { label: "Remind fridge photo", payload: "Remind me later", nudgeKind: "remind_fridge_photo" },
          { label: "Why this combo?", payload: "Why this combo?", nudgeKind: "explain_why" },
        ],
        collectionHooks: {
          cookbookCandidate: {
            title: "Lean Bulk Eggs & Cinnamon Oats",
            mealSlot: "breakfast",
            craftTip: "Kill the burner early so carryover heat leaves glossy curds.",
            macroNote: "35g protein + 6g fiber + healthy fats for 4h satiety",
          },
          supplyChainUpdates: [
            { itemName: "Eggs", status: "running_low", store: "Trader Joe's" },
          ],
          deferFridgePhotoNudge: {
            title: "Snap your fridge when home",
            reason: "Quick fridge snap helps match dinner to what's actually inside.",
          },
        },
        hiddenWeightsObserved: ["macro:protein_fiber_satiety", "supply:low_eggs"],
      });
      const encoder = new TextEncoder();
      const chunk = `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: body }] } }],
      })}\n\n`;
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(chunk));
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    };

    const api1 = createPocketChefApiServer({
      dataDir,
      llmConfig: {
        providerOverride: "gemini",
        geminiApiKey: "test-food-picture-key",
        fetchImpl: mockFetch,
      },
      logsConfig: {
        serviceName: "pocket-chef-api",
        endpoint: "https://http-intake.logs.datadoghq.com/api/v2/logs",
        headers: { "dd-api-key": "dd-test-key" },
        destination: "datadog",
        fetchImpl: (async (_url, init) => {
          logPayloads.push(String(init?.body ?? ""));
          return new Response("{}", { status: 202 });
        }) as typeof fetch,
      },
    });
    const { baseUrl: baseUrl1 } = await api1.listen(0, "127.0.0.1");

    try {
      // 1. Live turn auto-merges supplyChainUpdates + deferFridgePhotoNudge and exposes cookbookCandidate in SSE done
      const turnRes = await fetch(`${baseUrl1}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          inputType: "message",
          text: "Too busy to check my fridge right now; running low on eggs at Trader Joe's and want high-protein breakfast ideas",
          deviceContext: {
            surface: "android",
            supportsCamera: true,
            healthPlatform: "health_connect",
          },
        }),
      });
      assert.equal(turnRes.status, 200);
      const turnSse = await readSseResponse(turnRes);
      const doneEvt = turnSse.events.find((e) => e.event === "done")?.data as {
        collectionHooks?: { cookbookCandidate?: { title: string } };
        foodPicture?: { supplyChainCount: number; activeNudgeCount: number };
        memory: RelationshipMemory;
      };
      assert.equal(doneEvt.collectionHooks?.cookbookCandidate?.title, "Lean Bulk Eggs & Cinnamon Oats");
      assert.equal(doneEvt.foodPicture?.supplyChainCount, 1);
      assert.equal(doneEvt.foodPicture?.activeNudgeCount, 1);
      assert.equal(doneEvt.memory.supplyChainEntries?.[0]?.itemName, "Eggs");
      assert.equal(doneEvt.memory.pendingNudges?.[0]?.kind, "fridge_photo");
      assert.equal(doneEvt.memory.pendingNudges?.[0]?.status, "pending");

      const sendAction = async (name: string, context: Record<string, unknown>): Promise<RelationshipMemory> => {
        const res = await fetch(`${baseUrl1}/api/v1/chef/stream`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId,
            inputType: "action",
            action: {
              version: "1.0",
              action: { name, surfaceId: "__latest_turn__", sourceComponentId: "web_fp", context },
            },
          }),
        });
        assert.equal(res.status, 200);
        const sse = await readSseResponse(res);
        return (sse.events.find((e) => e.event === "memory")?.data ?? {}) as RelationshipMemory;
      };

      // 2. Exercise all 6 Food Picture & Nudge actions
      let mem = await sendAction("food_picture.save_cookbook", {
        title: "Lean Bulk Eggs & Cinnamon Oats",
        mealSlot: "breakfast",
        macroNote: "35g protein + 6g fiber",
        tweak: "Extra cinnamon + splash of almond milk",
      });
      assert.equal(mem.cookbookEntries?.length, 1);
      assert.equal(mem.cookbookEntries?.[0]?.userTweaks?.[0], "Extra cinnamon + splash of almond milk");

      mem = await sendAction("food_picture.save_black_book", {
        restaurantName: "Sugarfish",
        cuisine: "Sushi",
        bestDishes: ["Crispy Rice"],
        vetoedDishes: ["Spicy Albacore"],
        craftNote: "Eat crisp rice immediately",
      });
      assert.equal(mem.blackBookEntries?.length, 1);
      assert.equal(mem.blackBookEntries?.[0]?.restaurantName, "Sugarfish");

      mem = await sendAction("food_picture.update_supply", {
        itemName: "Turkey Bacon",
        status: "out",
        store: "Costco",
      });
      assert.equal(mem.supplyChainEntries?.length, 2);

      mem = await sendAction("nudge.snooze", { kind: "fridge_photo", snoozeHours: 4 });
      assert.equal(mem.pendingNudges?.[0]?.status, "snoozed");

      mem = await sendAction("nudge.complete", { kind: "fridge_photo" });
      assert.equal(mem.pendingNudges?.[0]?.status, "completed");

      // Also test dismiss on a fresh nudge
      mem = await sendAction("nudge.dismiss", { kind: "fridge_photo" });
      assert.equal(mem.pendingNudges?.[0]?.status, "dismissed");

      // Verify Zero-PII Datadog signals recorded in summary
      const summaryRes = await fetch(`${baseUrl1}/api/v1/evals/summary`);
      assert.equal(summaryRes.status, 200);
      const summary = (await summaryRes.json()) as { signalCounts: Record<string, number> };
      assert.ok((summary.signalCounts.nudge_shown ?? 0) >= 1);
      assert.ok((summary.signalCounts.nudge_acted ?? 0) >= 2);
      assert.ok((summary.signalCounts.nudge_dismissed ?? 0) >= 1);
      assert.ok((summary.signalCounts.food_picture_saved ?? 0) >= 4);

      await api1.store.flushTelemetry();
      assert.ok(logPayloads.join("\n").includes("food_picture_saved"));
    } finally {
      await api1.close();
    }

    // 3. Verify 4-pillar Food Picture entries persist in sessions.json across restart
    const api2 = createPocketChefApiServer({
      dataDir,
      llmConfig: { providerOverride: "local" },
    });
    const { baseUrl: baseUrl2 } = await api2.listen(0, "127.0.0.1");
    try {
      const sessionRes = await fetch(`${baseUrl2}/api/v1/sessions/${sessionId}`);
      assert.equal(sessionRes.status, 200);
      const restored = (await sessionRes.json()) as { memory: RelationshipMemory };
      assert.equal(restored.memory.cookbookEntries?.[0]?.title, "Lean Bulk Eggs & Cinnamon Oats");
      assert.equal(restored.memory.blackBookEntries?.[0]?.restaurantName, "Sugarfish");
      assert.equal(restored.memory.supplyChainEntries?.length, 2);
      assert.equal(restored.memory.pendingNudges?.[0]?.status, "dismissed");
    } finally {
      await api2.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("serves US kitchen preload baseline and supports confirm/dismiss/restore persistence", async () => {
    const api = createPocketChefApiServer({
      llmConfig: { providerOverride: "local" },
    });
    const { baseUrl } = await api.listen(0, "127.0.0.1");
    try {
      const preloadRes = await fetch(`${baseUrl}/api/v1/kitchen/preload?region=US`);
      assert.equal(preloadRes.status, 200);
      const preload = (await preloadRes.json()) as {
        regionCode: string;
        items: Array<{ key: string; displayName: string; storageZone: string; likelihoodPct: number }>;
      };
      assert.equal(preload.regionCode, "US");
      assert.ok(preload.items.some((i) => i.key === "eggs" && i.storageZone === "fridge" && i.likelihoodPct >= 80));
      assert.ok(preload.items.some((i) => i.key === "ketchup" && i.storageZone === "fridge"));

      // Verify Web Companion HTML embeds single-source preload data & US fridge copy
      const webRes = await fetch(`${baseUrl}/`);
      assert.equal(webRes.status, 200);
      const webHtml = await webRes.text();
      assert.ok(webHtml.includes("REGIONAL_KITCHEN_PRELOAD"));
      assert.ok(webHtml.includes("Likely in a US Fridge"));
      assert.ok(webHtml.includes("I'm Feeling Lucky"));
      assert.ok(webHtml.includes("wb-manual-fallback"));
      assert.ok(webHtml.includes("One-Click Groceries"));
      assert.ok(webHtml.includes("wb-live-brief"));
      assert.ok(webHtml.includes("ZERO SILENT ASSUMPTIONS"));
      assert.ok(webHtml.includes("Bridging the Gap"));
      assert.ok(webHtml.includes("COOKBOOK_RECIPE_CATALOG"));
      assert.ok(webHtml.includes("Generated For Your Kitchen & Aims"));

      const genCbRes = await fetch(`${baseUrl}/api/v1/cookbook/generated`);
      assert.equal(genCbRes.status, 200);
      const genCb = (await genCbRes.json()) as {
        currentMasteryLevel: number;
        recipes: Array<{ title: string; level: number }>;
      };
      assert.equal(genCb.currentMasteryLevel, 1);
      assert.ok(genCb.recipes.length >= 4);

      // Start session and test direct confirm / dismiss / restore actions
      const sessionId = `kitchen-preload-${Date.now()}`;
      const startRes = await fetch(`${baseUrl}/api/v1/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          memory: { hardAllergens: ["PEANUT"], kitchenRegion: "US" },
        }),
      });
      assert.equal(startRes.status, 201);

      const sendKitchenAction = async (context: Record<string, unknown>) => {
        const res = await fetch(`${baseUrl}/api/v1/chef/stream`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId,
            inputType: "action",
            action: {
              version: "1.0",
              action: {
                name: "food_picture.kitchen_item",
                surfaceId: "turn_1",
                sourceComponentId: "wb_kitchen_preload",
                context,
              },
            },
          }),
        });
        assert.equal(res.status, 200);
        const sse = await readSseResponse(res);
        return (sse.events.find((e) => e.event === "memory")?.data ?? {}) as {
          knownIngredients: Array<{ id: string; name: string; used: boolean }>;
          dismissedLikelihoodKeys?: string[];
        };
      };

      let mem = await sendKitchenAction({ action: "confirm", key: "eggs", itemName: "Eggs" });
      assert.ok(mem.knownIngredients.some((p) => p.name === "Eggs" && !p.used));

      mem = await sendKitchenAction({ action: "dismiss", key: "ketchup", itemName: "Ketchup" });
      assert.ok(mem.dismissedLikelihoodKeys?.includes("ketchup"));

      // Session-scoped preload query excludes Eggs (confirmed), Ketchup (dismissed), and Peanut Butter (PEANUT allergen)
      const filteredRes = await fetch(`${baseUrl}/api/v1/kitchen/preload?sessionId=${encodeURIComponent(sessionId)}`);
      assert.equal(filteredRes.status, 200);
      const filtered = (await filteredRes.json()) as {
        filteredForAllergensCount: number;
        items: Array<{ key: string }>;
      };
      assert.ok(filtered.filteredForAllergensCount >= 1);
      const keys = new Set(filtered.items.map((i) => i.key));
      assert.equal(keys.has("eggs"), false);
      assert.equal(keys.has("ketchup"), false);
      assert.equal(keys.has("peanut_butter"), false);

      // Restore ketchup
      mem = await sendKitchenAction({ action: "restore", key: "ketchup", itemName: "Ketchup" });
      assert.equal(mem.dismissedLikelihoodKeys?.includes("ketchup") ?? false, false);
    } finally {
      await api.close();
    }
  });
});
