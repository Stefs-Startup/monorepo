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
});
