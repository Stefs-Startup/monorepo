import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  BottlenecksResponse,
  GraphResponse,
  IngestRefreshResponse,
  IngestSseEvent,
  NodeDetailResponse,
  PathResponse,
  SourcesStatusResponse,
} from '../src/shared/api-contract.js';
import { closeDb, getLatestGraphSnapshot, getNodeSignals, initDb } from './db.js';
import { createApiApp } from './index.js';
import { SourceRateLimiter } from './rate-limiter.js';
import { IngestOrchestrator, type OrchestratorAdapters } from './sources/orchestrator.js';
import { parseGoogleTrendsRss } from './sources/trends.js';
import { parseTechCrunchRss } from './sources/venture.js';
import { parseHfDailyPapers, parseMitNewsRss } from './sources/frontier.js';
import type { SignalSourceId } from '../src/shared/types.js';

function makeStubResult(source: SignalSourceId, payload: Record<string, unknown>, note = 'ok') {
  return {
    source,
    url: `https://mock.local/${source}`,
    payload,
    provenance: {
      source,
      status: 'live' as const,
      fetchedAt: '2026-12-24T12:00:00.000Z',
      url: `https://mock.local/${source}`,
      note,
    },
    cacheHit: false,
    itemsFetched: 1,
  };
}

function createMockAdapters(delayMs = 0): OrchestratorAdapters {
  const wait = () =>
    delayMs > 0 ? new Promise<void>((r) => setTimeout(r, delayMs)) : Promise.resolve();

  return {
    worldBank: async () => {
      await wait();
      return makeStubResult('world_bank', { worldBankValue: 4.12 });
    },
    openAlex: async () => {
      await wait();
      return makeStubResult('openalex', { openAlexWorksPerYear: 2100 });
    },
    secEdgar: async () => {
      await wait();
      return makeStubResult('sec_edgar', { secFormDCount90d: 33 });
    },
    hnAlgolia: async () => {
      await wait();
      return makeStubResult('hn_algolia', { hnMentions30d: 185 });
    },
    techCrunch: async () => {
      await wait();
      return {
        parsed: parseTechCrunchRss(
          `<rss><channel><item><title>AI Agents Raise Seed</title><link>https://techcrunch.com/a</link><description>agents observability</description></item></channel></rss>`
        ),
        url: 'https://techcrunch.com/category/venture/feed/',
        fetchedAt: '2026-12-24T12:00:00.000Z',
        cacheStatus: 'fresh',
        etag: null,
        cacheHit: false,
      };
    },
    github: async () => {
      await wait();
      return makeStubResult('github', {
        githubRepos: 5000,
        githubStarsTop10: 62000,
        githubActiveRatio: 0.9,
      });
    },
    npm: async () => {
      await wait();
      return makeStubResult('npm', { npmWeeklyDownloads: 880000 });
    },
    wikimedia: async () => {
      await wait();
      return makeStubResult('wikimedia', {
        wikimediaMonthly: [
          { period: '202610', value: 110000 },
          { period: '202611', value: 125000 },
          { period: '202612', value: 60000 },
        ],
      });
    },
    googleTrends: async () => {
      await wait();
      return {
        parsed: parseGoogleTrendsRss(
          `<rss><channel><item><title>AI agents</title><link>https://trends.google.com/1</link><description>compute</description></item></channel></rss>`
        ),
        url: 'https://trends.google.com/trending/rss?geo=US',
        fetchedAt: '2026-12-24T12:00:00.000Z',
        cacheStatus: 'fresh',
        etag: null,
        cacheHit: false,
      };
    },
    arxiv: async () => {
      await wait();
      return makeStubResult('arxiv', { arxivPapers90d: 145 });
    },
    googlePatents: async () => {
      await wait();
      return makeStubResult('google_patents', { patentCount: 777 });
    },
    crossref: async () => {
      await wait();
      return makeStubResult('crossref', { crossrefWorks: 999 });
    },
    hfPapers: async () => {
      await wait();
      return {
        parsed: parseHfDailyPapers([
          {
            paper: {
              id: '2612.01',
              title: 'Causal World Models',
              summary: 'world models reasoning',
            },
          },
        ]),
        url: 'https://huggingface.co/api/daily_papers?limit=30',
        fetchedAt: '2026-12-24T12:00:00.000Z',
        cacheStatus: 'fresh',
        etag: null,
        cacheHit: false,
      };
    },
    mitNews: async () => {
      await wait();
      return {
        parsed: parseMitNewsRss(
          `<rss><channel><item><title>Quantum AI breakthrough</title><link>https://news.mit.edu/1</link><description>quantum world models</description></item></channel></rss>`
        ),
        url: 'https://news.mit.edu/rss/topic/artificial-intelligence2',
        fetchedAt: '2026-12-24T12:00:00.000Z',
        cacheStatus: 'fresh',
        etag: null,
        cacheHit: false,
      };
    },
  };
}

function rawHttpGet(
  port: number,
  rawPath: string
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: rawPath, method: 'GET' },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        );
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('orchestrator & HTTP/SSE server', () => {
  let staticDir: string;

  beforeEach(() => {
    initDb(':memory:');
    delete process.env.SLG_SIMULATE_UNHEALTHY_READINESS;
    staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slg-static-'));
    fs.mkdirSync(path.join(staticDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<html><body>SLG App</body></html>');
    fs.writeFileSync(path.join(staticDir, 'assets', 'main-abc123.js'), 'console.log("ok");');
  });

  afterEach(() => {
    closeDb();
    delete process.env.SLG_SIMULATE_UNHEALTHY_READINESS;
    fs.rmSync(staticDir, { recursive: true, force: true });
  });

  it('quick refresh hits all 5 source categories, deduplicates concurrent calls, persists snapshot, and emits SSE events', async () => {
    const orch = new IngestOrchestrator({
      adapters: createMockAdapters(25),
      limiter: new SourceRateLimiter({ sleep: async () => undefined }),
      now: () => Date.parse('2026-12-24T12:00:00.000Z'),
    });
    orch.loadInitialSnapshot();

    const events: IngestSseEvent[] = [];
    orch.subscribe((e) => events.push(e));

    const first = orch.startRefresh({ scope: 'quick' });
    expect(first.accepted).toBe(true);
    expect(first.deduplicated).toBe(false);
    expect(first.status).toBe('started');

    const second = orch.startRefresh({ scope: 'all' });
    expect(second.deduplicated).toBe(true);
    expect(second.status).toBe('already_running');
    expect(second.jobId).toBe(first.jobId);

    await orch.waitForActiveRun();

    const types = new Set(events.map((e) => e.type));
    expect(types.has('job_started')).toBe(true);
    expect(types.has('source_progress')).toBe(true);
    expect(types.has('node_updated')).toBe(true);
    expect(types.has('job_completed')).toBe(true);

    const sourcesHit = new Set(
      events
        .filter((e): e is Extract<IngestSseEvent, { type: 'source_progress' }> => e.type === 'source_progress')
        .map((e) => e.source)
    );
    expect(sourcesHit.size).toBe(14);

    // Persisted snapshot reflects sqlite_live and updated node_signals
    const persisted = getLatestGraphSnapshot();
    expect(persisted?.snapshot.meta.cacheMode).toBe('sqlite_live');
    expect(getNodeSignals('city-agent-ops').length).toBeGreaterThanOrEqual(4);
    const agentNode = persisted?.snapshot.nodes.find((n) => n.id === 'city-agent-ops');
    expect(agentNode?.freshness).toBe('live');
    expect(agentNode?.scores.trend.droppedIncompletePeriods).toContain('202612');

    // A fresh orchestrator instance hydrates cold from SQLite in sqlite_live mode
    const coldOrch = new IngestOrchestrator({ adapters: createMockAdapters() });
    const startMs = performance.now();
    const hydrated = coldOrch.loadInitialSnapshot();
    expect(performance.now() - startMs).toBeLessThan(100);
    expect(hydrated.meta.cacheMode).toBe('sqlite_live');
  });

  it('serves probes, graph/query endpoints, validation errors, SSE stream, and traversal-safe static assets', async () => {
    const orch = new IngestOrchestrator({
      adapters: createMockAdapters(20),
      limiter: new SourceRateLimiter({ sleep: async () => undefined }),
    });
    const app = createApiApp({
      staticDir,
      orchestrator: orch,
      sseHeartbeatMs: 5000,
    });

    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const address = app.server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP address');
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // Health & Info
      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get('cache-control')).toBe('no-cache');

      const infoRes = await fetch(`${baseUrl}/api/info`);
      expect(infoRes.status).toBe(200);
      expect((await infoRes.json()).zeroRuntimeDeps).toBe(true);

      // Ready 200 and simulated 503
      expect((await fetch(`${baseUrl}/api/ready`)).status).toBe(200);
      process.env.SLG_SIMULATE_UNHEALTHY_READINESS = 'true';
      expect((await fetch(`${baseUrl}/api/ready`)).status).toBe(503);
      delete process.env.SLG_SIMULATE_UNHEALTHY_READINESS;

      // Graph full & filtered
      const t0 = performance.now();
      const graphRes = await fetch(`${baseUrl}/api/graph`);
      const graph = (await graphRes.json()) as GraphResponse;
      expect(performance.now() - t0).toBeLessThan(100);
      expect(graphRes.status).toBe(200);
      expect(graphRes.headers.get('cache-control')).toBe('no-cache');
      expect(graph.nodes).toHaveLength(128);
      expect(graph.edges).toHaveLength(124);
      expect(graph.layout.continentPolygons).toHaveLength(8);

      const filteredGraph = (await (
        await fetch(`${baseUrl}/api/graph?continentId=cont-ai&includeLayout=false`)
      ).json()) as Partial<GraphResponse>;
      expect(filteredGraph.layout).toBeUndefined();
      expect(filteredGraph.nodes?.every((n) => n.continentId === 'cont-ai')).toBe(true);
      expect((await fetch(`${baseUrl}/api/graph?minTrl=abc`)).status).toBe(400);

      // Node detail
      const nodeRes = await fetch(`${baseUrl}/api/graph/node/city-agent-ops`);
      expect(nodeRes.status).toBe(200);
      const detail = (await nodeRes.json()) as NodeDetailResponse;
      expect(detail.node.id).toBe('city-agent-ops');
      expect(detail.placement).toBeDefined();
      expect((await fetch(`${baseUrl}/api/graph/node/does-not-exist`)).status).toBe(404);

      // Bottlenecks
      const bnRes = await fetch(`${baseUrl}/api/graph/bottlenecks?limit=5&continentId=cont-ai&severity=critical`);
      expect(bnRes.status).toBe(200);
      const bn = (await bnRes.json()) as BottlenecksResponse;
      expect(bn.items.length).toBeLessThanOrEqual(5);
      expect((await fetch(`${baseUrl}/api/graph/bottlenecks?severity=extreme`)).status).toBe(400);

      // Path finding
      expect((await fetch(`${baseUrl}/api/graph/path?from=city-agent-ops`)).status).toBe(400);
      expect((await fetch(`${baseUrl}/api/graph/path?from=city-agent-ops&to=nope`)).status).toBe(404);
      const pathRes = await fetch(
        `${baseUrl}/api/graph/path?from=front-world-models&to=city-agent-ops`
      );
      expect(pathRes.status).toBe(200);
      const pathBody = (await pathRes.json()) as PathResponse;
      expect(pathBody.found).toBe(true);
      expect(pathBody.usesFrontierBridge).toBe(true);

      // Sources status
      const srcStatus = (await (
        await fetch(`${baseUrl}/api/sources/status`)
      ).json()) as SourcesStatusResponse;
      expect(srcStatus.sources).toHaveLength(14);

      // Refresh validation errors
      expect(
        (
          await fetch(`${baseUrl}/api/ingest/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{bad',
          })
        ).status
      ).toBe(400);
      expect(
        (
          await fetch(`${baseUrl}/api/ingest/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scope: 'invalid' }),
          })
        ).status
      ).toBe(400);
      expect(
        (
          await fetch(`${baseUrl}/api/ingest/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scope: 'node' }),
          })
        ).status
      ).toBe(400);
      expect(
        (
          await fetch(`${baseUrl}/api/ingest/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scope: 'node', targetId: 'unknown-node' }),
          })
        ).status
      ).toBe(404);
      expect(
        (
          await fetch(`${baseUrl}/api/ingest/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scope: 'quick', pad: 'x'.repeat(70_000) }),
          })
        ).status
      ).toBe(413);

      // SSE stream + 202 refresh
      const abort = new AbortController();
      const sseRes = await fetch(`${baseUrl}/api/ingest/stream`, { signal: abort.signal });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
      expect(sseRes.headers.get('x-accel-buffering')).toBe('no');
      expect(sseRes.headers.get('cache-control')).toContain('no-cache');

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      const firstChunk = await reader.read();
      expect(decoder.decode(firstChunk.value)).toContain('event: heartbeat');

      const refreshRes = await fetch(`${baseUrl}/api/ingest/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'node', targetId: 'city-agent-ops' }),
      });
      expect(refreshRes.status).toBe(202);
      const refreshBody = (await refreshRes.json()) as IngestRefreshResponse;
      expect(refreshBody.status).toBe('started');

      let sseLog = '';
      const readLoop = (async () => {
        while (!sseLog.includes('event: job_completed')) {
          const { value, done } = await reader.read();
          if (done) break;
          sseLog += decoder.decode(value, { stream: true });
        }
      })();
      await orch.waitForActiveRun();
      await readLoop;
      abort.abort();
      expect(sseLog).toContain('event: job_started');
      expect(sseLog).toContain('event: job_completed');

      // Unknown /api/* -> JSON 404
      const api404 = await fetch(`${baseUrl}/api/does-not-exist`);
      expect(api404.status).toBe(404);
      expect((await api404.json()).code).toBe('NOT_FOUND');

      // Static assets + SPA fallback
      const indexRes = await fetch(`${baseUrl}/`);
      expect(indexRes.status).toBe(200);
      expect(indexRes.headers.get('cache-control')).toBe('no-cache');
      expect(await indexRes.text()).toContain('SLG App');

      const spaRes = await fetch(`${baseUrl}/explore/cont-ai`);
      expect(spaRes.status).toBe(200);
      expect(spaRes.headers.get('cache-control')).toBe('no-cache');

      const assetRes = await fetch(`${baseUrl}/assets/main-abc123.js`);
      expect(assetRes.status).toBe(200);
      expect(assetRes.headers.get('cache-control')).toContain('immutable');

      // Strict path traversal rejection -> 403
      expect((await rawHttpGet(address.port, '/../package.json')).status).toBe(403);
      expect((await rawHttpGet(address.port, '/assets/..%2F..%2Fpackage.json')).status).toBe(403);
      expect((await rawHttpGet(address.port, '/assets/%2e%2e%2fsecret')).status).toBe(403);
      expect((await rawHttpGet(address.port, '/assets/foo%5cbar.js')).status).toBe(403);
      expect((await rawHttpGet(address.port, '/assets/foo%00bar.js')).status).toBe(403);
    } finally {
      app.closeSseClients();
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
    }
  });
});
