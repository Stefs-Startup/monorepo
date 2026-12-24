import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYER_VISIBILITY } from '../shared/webgl-contract.js';
import { STARTUP_LANE_TAXONOMY } from '../shared/taxonomy.js';
import { buildScoredGraph } from '../shared/scoring.js';
import {
  INITIAL_INGEST_PROGRESS,
  applyIngestSseEvent,
  buildLayerToggleItems,
  clampTooltipPosition,
  computeBackoffDelayMs,
  filterAndRankLeaderboard,
  formatCompactNumber,
  formatPathSummary,
  formatPercent,
  formatPeriodLabel,
  formatRelativeTime,
  getProvenanceMeta,
  getSeverityMeta,
  getSourceStatusMeta,
  resolveFrontierTracePair,
  safeExternalUrl,
} from './ui-helpers.js';

describe('formatting and metadata helpers', () => {
  it('formats compact numbers, percentages, periods, and relative times', () => {
    expect(formatCompactNumber(950)).toBe('950');
    expect(formatCompactNumber(12400)).toBe('12.4k');
    expect(formatCompactNumber(2_500_000)).toBe('2.5M');
    expect(formatCompactNumber(Number.NaN)).toBe('0');

    expect(formatPercent(14.23, { signed: true })).toBe('+14.2%');
    expect(formatPercent(-3.8, { signed: true })).toBe('-3.8%');
    expect(formatPercent(null)).toBe('—');

    expect(formatPeriodLabel('202611')).toBe("Nov '26");
    expect(formatPeriodLabel('invalid')).toBe('—');

    const now = Date.parse('2026-12-24T12:00:00.000Z');
    expect(formatRelativeTime('2026-12-24T11:59:15.000Z', now)).toBe('45s ago');
    expect(formatRelativeTime('2026-12-24T11:40:00.000Z', now)).toBe('20m ago');
    expect(formatRelativeTime('2026-12-23T12:00:00.000Z', now)).toBe('24h ago');
    expect(formatRelativeTime(null, now)).toBe('never');
  });

  it('returns distinct accessible metadata for severity, provenance, and source health', () => {
    expect(getSeverityMeta('critical').shortLabel).toBe('CRIT');
    expect(getSeverityMeta('low').label).toBe('Low');
    expect(getProvenanceMeta('live').label).toBe('Live');
    expect(getProvenanceMeta('cached').label).toBe('Cached');
    expect(getProvenanceMeta('baseline').label).toBe('Baseline');
    expect(getSourceStatusMeta('healthy').shortLabel).toBe('OK');
    expect(getSourceStatusMeta('rate_limited').shortLabel).toBe('LIM');
    expect(getSourceStatusMeta('idle').shortLabel).toBe('IDLE');
  });

  it('rejects unsafe URL schemes and preserves https/http URLs', () => {
    expect(safeExternalUrl('https://arxiv.org/abs/2501.00001')).toBe(
      'https://arxiv.org/abs/2501.00001'
    );
    expect(safeExternalUrl('http://example.com/report')).toBe(
      'http://example.com/report'
    );
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeExternalUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeExternalUrl('')).toBeNull();
  });

  it('exposes layer toggles for all 9 frozen LayerVisibility booleans', () => {
    const items = buildLayerToggleItems();
    const itemKeys = new Set(items.map((i) => i.key));
    const contractKeys = Object.keys(DEFAULT_LAYER_VISIBILITY);
    expect(items).toHaveLength(contractKeys.length);
    for (const key of contractKeys) {
      expect(itemKeys.has(key as keyof typeof DEFAULT_LAYER_VISIBILITY)).toBe(true);
    }
  });
});

describe('leaderboard, path summary, and trace resolution', () => {
  const snapshot = buildScoredGraph(STARTUP_LANE_TAXONOMY, undefined, {
    referenceDateIso: '2026-12-24T12:00:00.000Z',
  });

  it('filters and ranks bottlenecks deterministically by continent, score, and TRL', () => {
    const firstContId = snapshot.nodes.find((n) => n.kind === 'continent')!.id;
    const filtered = filterAndRankLeaderboard(snapshot.bottlenecks, {
      continentIds: [firstContId],
      minBottleneck: 20,
      limit: 5,
    });

    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.length).toBeLessThanOrEqual(5);
    for (let i = 0; i < filtered.length; i++) {
      expect(filtered[i].continentId).toBe(firstContId);
      expect(filtered[i].score).toBeGreaterThanOrEqual(20);
      if (i > 0) {
        expect(filtered[i - 1].score).toBeGreaterThanOrEqual(filtered[i].score);
      }
    }
  });

  it('formats found and not-found path summaries', () => {
    const foundSummary = formatPathSummary({
      fromId: 'f1',
      toId: 'c1',
      found: true,
      includeFrontier: true,
      totalCost: 3.45,
      hopCount: 2,
      usesFrontierBridge: true,
      steps: [
        { nodeId: 'f1', nodeName: 'Agentic OS', nodeKind: 'frontier', cost: 0, cumulativeCost: 0 },
        {
          nodeId: 'c1',
          nodeName: 'FinOps Copilot',
          nodeKind: 'city',
          edgeId: 'b1',
          edgeKind: 'frontier_bridge',
          cost: 3.45,
          cumulativeCost: 3.45,
        },
      ],
      edgeIds: ['b1'],
      nodeIds: ['f1', 'c1'],
      generatedAt: '2026-12-24T12:00:00.000Z',
    });

    expect(foundSummary.headline).toBe('Agentic OS → FinOps Copilot');
    expect(foundSummary.detail).toContain('2 hops');
    expect(foundSummary.detail).toContain('Crosses Frontier bridge');

    const emptySummary = formatPathSummary({
      fromId: 'a',
      toId: 'b',
      found: false,
      includeFrontier: false,
      totalCost: 0,
      hopCount: 0,
      usesFrontierBridge: false,
      steps: [],
      edgeIds: [],
      nodeIds: [],
      reason: 'Disconnected nodes',
      generatedAt: '2026-12-24T12:00:00.000Z',
    });
    expect(emptySummary.headline).toBe('No path found');
    expect(emptySummary.detail).toBe('Disconnected nodes');
  });

  it('resolves valid Frontier -> Market trace pairs for frontier, city, and continent nodes', () => {
    const frontier = snapshot.nodes.find((n) => n.kind === 'frontier')!;
    const city = snapshot.nodes.find((n) => n.kind === 'city')!;
    const continent = snapshot.nodes.find((n) => n.kind === 'continent')!;

    expect(resolveFrontierTracePair(frontier, snapshot.nodes, snapshot.bottlenecks)?.fromId).toBe(
      frontier.id
    );
    expect(resolveFrontierTracePair(city, snapshot.nodes, snapshot.bottlenecks)?.toId).toBe(
      city.id
    );
    const contPair = resolveFrontierTracePair(continent, snapshot.nodes, snapshot.bottlenecks);
    expect(contPair).not.toBeNull();
    expect(snapshot.nodes.find((n) => n.id === contPair!.fromId)?.kind).toBe('frontier');
    expect(snapshot.nodes.find((n) => n.id === contPair!.toId)?.kind).toBe('city');
  });
});

describe('tooltip clamping, backoff, and SSE transition reducer', () => {
  it('clamps tooltip inside viewport bounds near right and bottom edges', () => {
    const rightBottom = clampTooltipPosition(1270, 790, 268, 132, 1280, 800);
    expect(rightBottom.left + 268).toBeLessThanOrEqual(1268);
    expect(rightBottom.top + 132).toBeLessThanOrEqual(788);

    const topLeft = clampTooltipPosition(0, 0, 268, 132, 1280, 800);
    expect(topLeft.left).toBeGreaterThanOrEqual(12);
    expect(topLeft.top).toBeGreaterThanOrEqual(12);
  });

  it('caps exponential SSE reconnect backoff delays', () => {
    expect(computeBackoffDelayMs(0)).toBe(1500);
    expect(computeBackoffDelayMs(1)).toBe(3000);
    expect(computeBackoffDelayMs(2)).toBe(6000);
    expect(computeBackoffDelayMs(10)).toBe(20000);
  });

  it('transitions SSE ingest events into progress, reload signals, and completion toast', () => {
    const started = applyIngestSseEvent(INITIAL_INGEST_PROGRESS, {
      type: 'job_started',
      jobId: 'job-1',
      scope: 'quick',
      totalTasks: 5,
      startedAt: '2026-12-24T12:00:00.000Z',
    });
    expect(started.next.running).toBe(true);
    expect(started.next.total).toBe(5);

    const progressed = applyIngestSseEvent(started.next, {
      type: 'source_progress',
      jobId: 'job-1',
      source: 'arxiv',
      completed: 2,
      total: 5,
      status: 'ok',
      message: 'Fetched arXiv preprints',
      elapsedMs: 420,
    });
    expect(progressed.next.completed).toBe(2);
    expect(progressed.next.sourceLatenciesMs.arxiv).toBe(420);

    const nodeUpdated = applyIngestSseEvent(progressed.next, {
      type: 'node_updated',
      jobId: 'job-1',
      nodeId: 'city-test',
      bottleneckScore: 74,
      trl: 6,
      freshness: 'live',
      source: 'arxiv',
    });
    expect(nodeUpdated.shouldReloadDebounced).toBe(true);
    expect(nodeUpdated.next.updatedNodes).toBe(1);

    const completed = applyIngestSseEvent(nodeUpdated.next, {
      type: 'job_completed',
      jobId: 'job-1',
      scope: 'quick',
      durationMs: 4800,
      updatedNodes: 6,
      cacheHits: 2,
      errors: 0,
      snapshotUpdatedAt: '2026-12-24T12:00:05.000Z',
    });
    expect(completed.next.running).toBe(false);
    expect(completed.shouldReloadImmediate).toBe(true);
    expect(completed.completedToast).toContain('6 nodes updated');
  });
});
