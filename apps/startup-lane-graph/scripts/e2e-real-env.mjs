/**
 * Real-environment end-to-end verification for @cmp/startup-lane-graph.
 * Spawns the compiled production server (`dist/server/server/index.js`) with an
 * isolated temp SQLite database, tests probes, static serving, traversal guards,
 * cold graph hydration, live multi-source SSE ingestion, restart persistence,
 * and simulated readiness failure (503).
 *
 * Zero external dependencies — Node 22+ built-ins only.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_ENTRY = path.join(APP_ROOT, 'dist', 'server', 'server', 'index.js');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to allocate ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function rawHttpGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'GET',
        path: rawPath,
        timeout: 10_000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error(`Timeout GET ${rawPath}`));
    });
    req.end();
  });
}

function startServer({ port, dbPath, extraEnv = {} }) {
  const stdoutLines = [];
  const stderrLines = [];

  const existingNoProxy = process.env.NO_PROXY || process.env.no_proxy || '';
  const mergedNoProxy = Array.from(
    new Set(
      existingNoProxy
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .concat(['127.0.0.1', 'localhost'])
    )
  ).join(',');

  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      SLG_DB_PATH: dbPath,
      NO_PROXY: mergedNoProxy,
      no_proxy: mergedNoProxy,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    for (const line of text.split(/\r?\n/)) {
      if (line) stdoutLines.push(line);
    }
  });
  child.stderr.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    for (const line of text.split(/\r?\n/)) {
      if (line) stderrLines.push(line);
    }
  });

  return { child, stdoutLines, stderrLines };
}

async function waitForListening(proc, port, { expectedPath = '/api/health', timeoutMs = 10_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc.child.exitCode !== null) {
      throw new Error(
        `Server exited early with code ${proc.child.exitCode}\nstdout:\n${proc.stdoutLines.join('\n')}\nstderr:\n${proc.stderrLines.join('\n')}`
      );
    }
    try {
      const res = await rawHttpGet(port, expectedPath);
      if (res.statusCode > 0) return res;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(
    `Server failed to start listening on port ${port} within ${timeoutMs}ms\nstdout:\n${proc.stdoutLines.join('\n')}\nstderr:\n${proc.stderrLines.join('\n')}`
  );
}

async function stopServer(proc, timeoutMs = 8_000) {
  if (!proc || proc.child.exitCode !== null || proc.child.killed) {
    return;
  }
  const exited = new Promise((resolve) => {
    proc.child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  proc.child.kill('SIGTERM');
  const timer = setTimeout(() => {
    if (proc.child.exitCode === null) {
      proc.child.kill('SIGKILL');
    }
  }, timeoutMs);
  timer.unref();
  const result = await exited;
  clearTimeout(timer);
  return result;
}

function assertFiniteVec3(vec, label) {
  assert.ok(vec && typeof vec === 'object', `${label} missing vec3`);
  for (const axis of ['x', 'y', 'z']) {
    assert.equal(typeof vec[axis], 'number', `${label}.${axis} not a number`);
    assert.ok(Number.isFinite(vec[axis]), `${label}.${axis} is not finite: ${vec[axis]}`);
  }
}

function openSseStream(port, { onEvent }) {
  const controller = new AbortController();
  const url = `http://127.0.0.1:${port}/api/ingest/stream`;

  const done = (async () => {
    const res = await fetch(url, {
      headers: { Accept: 'text/event-stream' },
      signal: controller.signal,
    });
    assert.equal(res.status, 200, `SSE stream returned HTTP ${res.status}`);
    const ct = res.headers.get('content-type') ?? '';
    assert.match(ct, /text\/event-stream/, `Unexpected SSE content-type: ${ct}`);
    const cc = res.headers.get('cache-control') ?? '';
    assert.match(cc, /no-cache/, `Unexpected SSE cache-control: ${cc}`);
    assert.ok(res.body, 'SSE response body missing');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done: streamDone, value } = await reader.read();
        if (streamDone) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          let eventType = '';
          const dataLines = [];
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith('event:')) {
              eventType = line.slice('event:'.length).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice('data:'.length).trim());
            }
          }
          if (dataLines.length === 0) continue;
          const payload = JSON.parse(dataLines.join('\n'));
          onEvent(eventType || payload.type, payload);
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        throw err;
      }
    }
  })();

  return {
    close: () => controller.abort(),
    done,
  };
}

function countLiveProvenance(graph) {
  let liveSignals = 0;
  let cachedSignals = 0;
  let baselineSignals = 0;
  let errorSignals = 0;
  const nodesWithLiveOrCached = new Set();
  const sourcesSeen = new Set();

  for (const node of graph.nodes) {
    for (const [key, prov] of Object.entries(node.signals.provenance ?? {})) {
      if (prov.status === 'live') {
        liveSignals += 1;
        nodesWithLiveOrCached.add(node.id);
        sourcesSeen.add(prov.source || key);
      } else if (prov.status === 'cached') {
        cachedSignals += 1;
        nodesWithLiveOrCached.add(node.id);
        sourcesSeen.add(prov.source || key);
      } else if (prov.status === 'error') {
        errorSignals += 1;
      } else {
        baselineSignals += 1;
      }
    }
  }
  return {
    liveSignals,
    cachedSignals,
    baselineSignals,
    errorSignals,
    nodesWithLiveOrCached: nodesWithLiveOrCached.size,
    sourcesSeen: Array.from(sourcesSeen).sort(),
  };
}

async function run() {
  assert.ok(
    fs.existsSync(SERVER_ENTRY),
    `Compiled server not found at ${SERVER_ENTRY}. Run "pnpm --filter @cmp/startup-lane-graph run build" first.`
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slg-e2e-'));
  const dbPath = path.join(tmpDir, 'startup-lane-e2e.sqlite');
  let mainProc = null;
  let restartProc = null;
  let unhealthyProc = null;

  try {
    // ------------------------------------------------------------------
    // Start primary compiled production server
    // ------------------------------------------------------------------
    const port1 = await getFreePort();
    const baseUrl1 = `http://127.0.0.1:${port1}`;
    console.log(`[e2e] Starting server on ${baseUrl1} with DB ${dbPath}`);
    mainProc = startServer({ port: port1, dbPath });
    await waitForListening(mainProc, port1);

    // (a) Health, Ready, Info
    const healthRes = await fetch(`${baseUrl1}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.status, 'ok');

    const readyRes = await fetch(`${baseUrl1}/api/ready`);
    assert.equal(readyRes.status, 200);
    const ready = await readyRes.json();
    assert.equal(ready.ok, true);
    assert.equal(ready.dbReady, true);
    assert.equal(ready.graphLoaded, true);
    assert.equal(ready.nodeCount, 128, `Expected 128 total nodes, got ${ready.nodeCount}`);

    const infoRes = await fetch(`${baseUrl1}/api/info`);
    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.equal(info.service, '@cmp/startup-lane-graph');
    assert.equal(info.zeroRuntimeDeps, true);
    console.log(`[e2e] (a) Probes passed (health=200, ready=200 nodes=${ready.nodeCount}, info=${info.version})`);

    // (b) SPA root
    const rootRes = await rawHttpGet(port1, '/');
    assert.equal(rootRes.statusCode, 200);
    assert.match(String(rootRes.headers['cache-control'] ?? ''), /no-cache/);
    assert.match(String(rootRes.headers['content-type'] ?? ''), /text\/html/);
    assert.match(rootRes.body, /<div id="root">/);
    console.log('[e2e] (b) SPA root served with Cache-Control: no-cache');

    // (c) Path traversal & unknown /api/*
    for (const badPath of ['/../package.json', '/%2e%2e/package.json', '/%2Fetc/passwd']) {
      const badRes = await rawHttpGet(port1, badPath);
      assert.equal(
        badRes.statusCode,
        403,
        `Expected 403 for traversal path "${badPath}", got ${badRes.statusCode}: ${badRes.body}`
      );
    }
    const unknownApiRes = await fetch(`${baseUrl1}/api/does-not-exist`);
    assert.equal(unknownApiRes.status, 404);
    assert.match(unknownApiRes.headers.get('content-type') ?? '', /application\/json/);
    const unknownApiJson = await unknownApiRes.json();
    assert.equal(unknownApiJson.code, 'NOT_FOUND');
    console.log('[e2e] (c) Traversal rejections (3x 403) and unknown /api/* JSON 404 passed');

    // (d) Cold GET /api/graph latency < 100ms + structure validation
    const t0 = performance.now();
    const graphRes = await fetch(`${baseUrl1}/api/graph`);
    assert.equal(graphRes.status, 200);
    assert.match(graphRes.headers.get('cache-control') ?? '', /no-cache/);
    const graph = await graphRes.json();
    const coldMs = performance.now() - t0;

    const continents = graph.nodes.filter((n) => n.kind === 'continent');
    const countries = graph.nodes.filter((n) => n.kind === 'country');
    const cities = graph.nodes.filter((n) => n.kind === 'city');
    const frontiers = graph.nodes.filter((n) => n.kind === 'frontier');
    const roads = graph.edges.filter((e) => e.kind === 'road');
    const bridges = graph.edges.filter((e) => e.kind === 'frontier_bridge');

    assert.equal(continents.length, 8, `Expected 8 continents, got ${continents.length}`);
    assert.equal(countries.length, 24, `Expected 24 countries, got ${countries.length}`);
    assert.equal(cities.length, 72, `Expected 72 cities, got ${cities.length}`);
    assert.ok(roads.length >= 60, `Expected >=60 roads, got ${roads.length}`);
    assert.equal(frontiers.length, 24, `Expected 24 frontier nodes, got ${frontiers.length}`);
    assert.equal(bridges.length, 48, `Expected 48 bridges, got ${bridges.length}`);
    assert.ok(graph.layout, 'Missing graph.layout');

    for (const node of graph.nodes) {
      const placement = graph.layout.nodePositions[node.id];
      assert.ok(placement, `Missing layout placement for ${node.id}`);
      assertFiniteVec3(placement.position, `nodePositions[${node.id}].position`);
    }
    for (const edge of graph.edges) {
      const curve = graph.layout.edgeCurves[edge.id];
      assert.ok(curve, `Missing edge curve for ${edge.id}`);
      assertFiniteVec3(curve.start, `edgeCurves[${edge.id}].start`);
      assertFiniteVec3(curve.control1, `edgeCurves[${edge.id}].control1`);
      assertFiniteVec3(curve.control2, `edgeCurves[${edge.id}].control2`);
      assertFiniteVec3(curve.end, `edgeCurves[${edge.id}].end`);
    }
    assert.ok(coldMs < 100, `Cold GET /api/graph exceeded 100ms: ${coldMs.toFixed(2)}ms`);
    console.log(
      `[e2e] (d) Cold GET /api/graph passed in ${coldMs.toFixed(2)}ms ` +
        `(8 cont / 24 ctry / 72 city / ${roads.length} roads / 24 frontier / 48 bridges)`
    );

    // (e) node detail, bottlenecks, path
    const sampleCity = cities[0];
    const sampleBridge = bridges[0];
    const sampleFrontierId = sampleBridge.sourceId;
    const sampleTargetCityId = sampleBridge.targetId;

    const nodeDetailRes = await fetch(
      `${baseUrl1}/api/graph/node/${encodeURIComponent(sampleCity.id)}`
    );
    assert.equal(nodeDetailRes.status, 200);
    const nodeDetail = await nodeDetailRes.json();
    assert.equal(nodeDetail.node.id, sampleCity.id);
    assert.ok(nodeDetail.placement, 'NodeDetail missing placement');

    const missingNodeRes = await fetch(`${baseUrl1}/api/graph/node/does-not-exist-xyz`);
    assert.equal(missingNodeRes.status, 404);

    const bnRes = await fetch(`${baseUrl1}/api/graph/bottlenecks?limit=10`);
    assert.equal(bnRes.status, 200);
    const bn = await bnRes.json();
    assert.ok(bn.items.length > 0 && bn.items.length <= 10, 'Unexpected bottleneck list length');

    const pathRes = await fetch(
      `${baseUrl1}/api/graph/path?from=${encodeURIComponent(sampleFrontierId)}&to=${encodeURIComponent(sampleTargetCityId)}&includeFrontier=true`
    );
    assert.equal(pathRes.status, 200);
    const pathJson = await pathRes.json();
    assert.equal(pathJson.found, true, `Expected path ${sampleFrontierId} -> ${sampleTargetCityId}`);
    assert.equal(pathJson.usesFrontierBridge, true, 'Expected Frontier -> City path to use frontier bridge');
    assert.ok(pathJson.steps.length >= 2, 'Expected >=2 steps in traced path');
    console.log(
      `[e2e] (e) Detail (200/404), bottlenecks (${bn.items.length}), path (${sampleFrontierId} -> ${sampleTargetCityId}, ${pathJson.hopCount} hops) passed`
    );

    // (f) Real live multi-source ingestion via SSE + POST /api/ingest/refresh
    const sseEvents = [];
    const sourceProgressBySource = new Map();
    let jobCompletedEvent = null;
    let jobErrorEvent = null;
    let resolveDone;
    let rejectDone;
    const completedPromise = new Promise((resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    });

    const sse = openSseStream(port1, {
      onEvent: (type, payload) => {
        sseEvents.push({ type, payload });
        if (type === 'source_progress') {
          const entry = sourceProgressBySource.get(payload.source) ?? {
            statuses: [],
            messages: [],
          };
          entry.statuses.push(payload.status);
          entry.messages.push(payload.message);
          sourceProgressBySource.set(payload.source, entry);
        } else if (type === 'job_completed') {
          jobCompletedEvent = payload;
          resolveDone(payload);
        } else if (type === 'job_error') {
          jobErrorEvent = payload;
          rejectDone(new Error(`SSE job_error: ${payload.message}`));
        }
      },
    });

    // Brief pause so SSE subscription is registered before POST triggers work
    await new Promise((r) => setTimeout(r, 250));

    const refreshRes = await fetch(`${baseUrl1}/api/ingest/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'quick' }),
    });
    assert.equal(refreshRes.status, 202, `Expected 202 from /api/ingest/refresh, got ${refreshRes.status}`);
    const refreshJson = await refreshRes.json();
    assert.equal(refreshJson.accepted, true);
    console.log(`[e2e] (f) Triggered live quick ingest job=${refreshJson.jobId}, waiting up to 60s...`);

    const timeoutHandle = setTimeout(() => {
      rejectDone(new Error(`Timed out after 60s waiting for job_completed (seen ${sseEvents.length} SSE events)`));
    }, 60_000);
    timeoutHandle.unref();

    try {
      await completedPromise;
    } finally {
      clearTimeout(timeoutHandle);
      sse.close();
      await sse.done.catch(() => undefined);
    }

    assert.ok(jobCompletedEvent, 'Missing job_completed SSE event');
    assert.equal(jobErrorEvent, null, 'Unexpected job_error SSE event');

    const postIngestGraphRes = await fetch(`${baseUrl1}/api/graph`);
    assert.equal(postIngestGraphRes.status, 200);
    const postIngestGraph = await postIngestGraphRes.json();
    const postIngestSourcesRes = await fetch(`${baseUrl1}/api/sources/status`);
    assert.equal(postIngestSourcesRes.status, 200);
    const postIngestSources = await postIngestSourcesRes.json();

    const liveProv = countLiveProvenance(postIngestGraph);
    const liveSources = postIngestSources.sources.filter(
      (s) => s.status === 'healthy' && s.itemsFetched > 0
    );
    const degradedOrErrSources = postIngestSources.sources.filter(
      (s) => s.status !== 'healthy' || s.errorCount > 0
    );

    console.log(
      `[e2e] (f) job_completed durationMs=${jobCompletedEvent.durationMs} updatedNodes=${jobCompletedEvent.updatedNodes} cacheHits=${jobCompletedEvent.cacheHits} errors=${jobCompletedEvent.errors}`
    );
    console.log('[e2e] (f) Per-source status breakdown:');
    for (const src of postIngestSources.sources) {
      console.log(
        `  - ${src.source.padEnd(16)} status=${src.status.padEnd(12)} items=${String(src.itemsFetched).padStart(3)} errors=${src.errorCount} cacheHit=${src.cacheHitRate.toFixed(2)}` +
          (src.lastError ? ` lastError="${src.lastError}"` : '')
      );
    }
    console.log(
      `[e2e] (f) Graph provenance: live=${liveProv.liveSignals} cached=${liveProv.cachedSignals} baseline=${liveProv.baselineSignals} error=${liveProv.errorSignals} nodesUpdated=${liveProv.nodesWithLiveOrCached} sourcesSeen=[${liveProv.sourcesSeen.join(', ')}]`
    );

    assert.ok(
      liveSources.length > 0,
      `Expected at least 1 live upstream source to succeed, got 0 (degraded: ${degradedOrErrSources.map((s) => `${s.source}:${s.status}`).join(', ')})`
    );
    assert.ok(
      liveProv.liveSignals + liveProv.cachedSignals > 0,
      'Expected node provenance to contain at least one live or cached signal after quick ingest'
    );

    // (g) Full server restart persistence check
    const stopRes = await stopServer(mainProc);
    mainProc = null;
    console.log(`[e2e] (g) Stopped server cleanly (code=${stopRes?.code} signal=${stopRes?.signal})`);

    const port2 = await getFreePort();
    const baseUrl2 = `http://127.0.0.1:${port2}`;
    restartProc = startServer({ port: port2, dbPath });
    await waitForListening(restartProc, port2);

    const restartGraphRes = await fetch(`${baseUrl2}/api/graph`);
    assert.equal(restartGraphRes.status, 200);
    const restartGraph = await restartGraphRes.json();
    const restartProv = countLiveProvenance(restartGraph);

    const restartSourcesRes = await fetch(`${baseUrl2}/api/sources/status`);
    assert.equal(restartSourcesRes.status, 200);
    const restartSources = await restartSourcesRes.json();

    assert.ok(
      restartProv.liveSignals + restartProv.cachedSignals > 0,
      'Live provenance did not persist across server restart'
    );
    assert.equal(
      restartProv.nodesWithLiveOrCached,
      liveProv.nodesWithLiveOrCached,
      `Persisted node count mismatch: before=${liveProv.nodesWithLiveOrCached}, after=${restartProv.nodesWithLiveOrCached}`
    );
    assert.ok(
      restartGraph.meta.cacheMode === 'sqlite_live' ||
        restartGraph.meta.cacheMode === 'sqlite_warm',
      `Expected sqlite_live/sqlite_warm cacheMode after restart, got ${restartGraph.meta.cacheMode}`
    );
    assert.ok(
      restartSources.totalLiveSignals > 0,
      `Expected restart /api/sources/status totalLiveSignals > 0, got ${restartSources.totalLiveSignals}`
    );
    console.log(
      `[e2e] (g) Persistence across restart passed (cacheMode=${restartGraph.meta.cacheMode}, nodesWithLiveOrCached=${restartProv.nodesWithLiveOrCached}, totalLiveSignals=${restartSources.totalLiveSignals}, cacheEntries=${restartSources.cacheEntries})`
    );

    await stopServer(restartProc);
    restartProc = null;

    // (h) Simulated unhealthy readiness -> 503
    const port3 = await getFreePort();
    const dbPath3 = path.join(tmpDir, 'unhealthy-check.sqlite');
    unhealthyProc = startServer({
      port: port3,
      dbPath: dbPath3,
      extraEnv: { SLG_SIMULATE_UNHEALTHY_READINESS: 'true' },
    });
    await waitForListening(unhealthyProc, port3);

    const unhealthyRes = await fetch(`http://127.0.0.1:${port3}/api/ready`);
    assert.equal(unhealthyRes.status, 503, `Expected 503 with simulated failure, got ${unhealthyRes.status}`);
    const unhealthyBody = await unhealthyRes.json();
    assert.equal(unhealthyBody.ok, false);
    assert.equal(unhealthyBody.status, 'not_ready');
    console.log(`[e2e] (h) Simulated unhealthy readiness returned 503 (${unhealthyBody.reason})`);

    console.log('[e2e] ALL REAL-ENV CHECKS PASSED');
  } finally {
    await stopServer(mainProc);
    await stopServer(restartProc);
    await stopServer(unhealthyProc);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('[e2e] FAILED:', err);
  process.exit(1);
});
