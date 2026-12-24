import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeAtlasLayout } from '../src/shared/layout.js';
import { buildScoredGraph } from '../src/shared/scoring.js';
import { STARTUP_LANE_TAXONOMY } from '../src/shared/taxonomy.js';
import type { GraphResponse } from '../src/shared/api-contract.js';
import {
  checkDbReady,
  closeDb,
  countSourceCacheEntries,
  createIngestRun,
  getAllNodeSignalsAsOverrides,
  getGraphSnapshotById,
  getIngestRun,
  getLatestGraphSnapshot,
  getLatestIngestRun,
  getNodeSignals,
  getSourceCache,
  initDb,
  listIngestRuns,
  saveGraphSnapshot,
  saveSourceCache,
  updateIngestRun,
  upsertNodeSignal,
} from './db.js';

describe('server/db', () => {
  beforeEach(() => {
    initDb(':memory:');
  });

  afterEach(() => {
    closeDb();
  });

  it('reports readiness via SELECT 1 AS ok', () => {
    expect(checkDbReady()).toBe(true);
  });

  it('persists source_cache entries including raw XML strings', () => {
    expect(countSourceCacheEntries()).toBe(0);
    saveSourceCache({
      url: 'https://example.com/feed.xml',
      etag: 'W/"abc-123"',
      lastModified: 'Thu, 24 Dec 2026 12:00:00 GMT',
      body: '<rss><channel><item><title>AI News</title></item></channel></rss>',
      contentHash: 'deadbeef',
      fetchedAt: '2026-12-24T12:00:00.000Z',
      expiresAt: '2026-12-24T13:00:00.000Z',
    });

    const cached = getSourceCache('https://example.com/feed.xml');
    expect(cached).toBeDefined();
    expect(cached?.etag).toBe('W/"abc-123"');
    expect(cached?.body).toContain('<title>AI News</title>');
    expect(countSourceCacheEntries()).toBe(1);

    saveSourceCache({
      url: 'https://example.com/feed.xml',
      etag: 'W/"def-456"',
      body: '{"ok":true}',
      fetchedAt: '2026-12-24T13:00:00.000Z',
      expiresAt: '2026-12-24T14:00:00.000Z',
    });
    expect(countSourceCacheEntries()).toBe(1);
    expect(getSourceCache('https://example.com/feed.xml')?.body).toBe('{"ok":true}');
  });

  it('merges multi-source node_signals and deduplicates evidence lists', () => {
    upsertNodeSignal(
      'city-agent-ops',
      'github',
      {
        githubRepos: 4200,
        githubStarsTop10: 51000,
        recentRepos: [
          { fullName: 'org/repo-a', url: 'https://github.com/org/repo-a', stars: 1000 },
        ],
        recentLinks: [
          { title: 'repo-a', url: 'https://github.com/org/repo-a', source: 'github' },
        ],
      },
      { source: 'github', status: 'live', fetchedAt: '2026-12-24T12:00:00.000Z' },
      '2026-12-24T12:00:00.000Z'
    );

    upsertNodeSignal(
      'city-agent-ops',
      'npm',
      {
        npmWeeklyDownloads: 950000,
        recentLinks: [
          { title: 'npm pkg', url: 'https://www.npmjs.com/package/pkg', source: 'npm' },
          { title: 'repo-a', url: 'https://github.com/org/repo-a', source: 'github' },
        ],
      },
      { source: 'npm', status: 'cached', fetchedAt: '2026-12-24T12:01:00.000Z' },
      '2026-12-24T12:01:00.000Z'
    );

    upsertNodeSignal(
      'city-agent-ops',
      'arxiv',
      {
        arxivPapers90d: 140,
        recentPapers: [
          { title: 'Paper A', url: 'https://arxiv.org/abs/2612.0001', source: 'arxiv' },
        ],
      },
      { source: 'arxiv', status: 'live', fetchedAt: '2026-12-24T12:02:00.000Z' },
      '2026-12-24T12:02:00.000Z'
    );

    expect(getNodeSignals('city-agent-ops')).toHaveLength(3);
    const overrides = getAllNodeSignalsAsOverrides();
    const merged = overrides.nodes?.['city-agent-ops'];
    expect(merged?.githubRepos).toBe(4200);
    expect(merged?.npmWeeklyDownloads).toBe(950000);
    expect(merged?.arxivPapers90d).toBe(140);
    expect(merged?.recentRepos).toHaveLength(1);
    expect(merged?.recentPapers).toHaveLength(1);
    expect(merged?.recentLinks).toHaveLength(2);
    expect(merged?.provenance?.github?.status).toBe('live');
    expect(merged?.provenance?.npm?.status).toBe('cached');
    expect(merged?.provenance?.engineering?.source).toBe('npm');
    expect(merged?.provenance?.research?.source).toBe('arxiv');
  });

  it('persists and retrieves graph_snapshots', () => {
    const scored = buildScoredGraph(STARTUP_LANE_TAXONOMY, undefined, {
      referenceDateIso: '2026-12-24T12:00:00.000Z',
    });
    const full: GraphResponse = { ...scored, layout: computeAtlasLayout(scored) };
    saveGraphSnapshot('latest', full, '2026-12-24T12:00:00.000Z');

    const byId = getGraphSnapshotById('latest');
    expect(byId?.snapshot.nodes).toHaveLength(full.nodes.length);
    const latest = getLatestGraphSnapshot();
    expect(latest?.id).toBe('latest');
    expect(latest?.snapshot.layout.continentPolygons).toHaveLength(8);
  });

  it('tracks ingest_runs lifecycle', () => {
    createIngestRun({
      runId: 'run-1',
      scope: 'quick',
      status: 'running',
      summary: { totalTasks: 10 },
      startedAt: '2026-12-24T10:00:00.000Z',
    });
    updateIngestRun('run-1', {
      status: 'completed',
      summary: { completedTasks: 10, updatedNodes: 6 },
      finishedAt: '2026-12-24T10:00:15.000Z',
    });

    const run = getIngestRun('run-1');
    expect(run?.status).toBe('completed');
    expect(run?.summary.totalTasks).toBe(10);
    expect(run?.summary.updatedNodes).toBe(6);
    expect(run?.finishedAt).toBe('2026-12-24T10:00:15.000Z');
    expect(getLatestIngestRun()?.runId).toBe('run-1');
    expect(listIngestRuns(5)).toHaveLength(1);
  });
});
