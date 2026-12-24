import { describe, expect, it } from 'vitest';
import {
  BOTTLENECK_WEIGHTS,
  buildScoredGraph,
  computeBottleneckScore,
  computeTrendVelocity,
  estimateTrl,
  filterCompleteMonthlySeries,
  normalizeSignal,
} from './scoring.js';
import { STARTUP_LANE_TAXONOMY } from './taxonomy.js';
import type { MonthlyPoint } from './types.js';

describe('scoring engine (REQ-SLG-03)', () => {
  it('normalizes signals onto [0, 100] and guards invalid ranges/NaN', () => {
    expect(normalizeSignal(50, 0, 100)).toBe(50);
    expect(normalizeSignal(25, 0, 50)).toBe(50);
    expect(normalizeSignal(-10, 0, 100)).toBe(0);
    expect(normalizeSignal(200, 0, 100)).toBe(100);
    expect(normalizeSignal(Number.NaN, 0, 100)).toBe(0);
    expect(normalizeSignal(10, 50, 50)).toBe(0);
  });

  it('excludes incomplete current UTC calendar month before computing MoM and YoY', () => {
    const series: MonthlyPoint[] = [
      { period: '202511', value: 1000 },
      { period: '202610', value: 1200 },
      { period: '202611', value: 1500 },
      // Incomplete current month (Dec 2026) — must be excluded!
      { period: '202612', value: 420 },
      // Future malformed / stray month — also excluded!
      { period: '202701', value: 999 },
      { period: 'bad', value: 500 },
    ];

    const filtered = filterCompleteMonthlySeries(series, '2026-12-24T12:00:00.000Z');
    expect(filtered.cutoffPeriod).toBe('202612');
    expect(filtered.complete.map((p) => p.period)).toEqual(['202511', '202610', '202611']);
    expect(filtered.dropped).toEqual(['202612', '202701', 'bad']);

    const velocity = computeTrendVelocity(series, '2026-12-24T12:00:00.000Z');
    expect(velocity.latestCompletePeriod).toBe('202611');
    expect(velocity.latestCompleteValue).toBe(1500);
    // MoM: (1500 - 1200) / 1200 = +25%
    expect(velocity.momPct).toBe(25);
    // YoY: (1500 - 1000) / 1000 = +50%
    expect(velocity.yoyPct).toBe(50);
    expect(velocity.droppedIncompletePeriods).toContain('202612');
  });

  it('computes exact weighted bottleneck formula (35/30/20/15) with numeric thesis', () => {
    expect(BOTTLENECK_WEIGHTS).toEqual({
      demandPressure: 0.35,
      solutionDeficit: 0.3,
      frontierCatalyst: 0.2,
      capitalFriction: 0.15,
    });

    const result = computeBottleneckScore({
      demandPressure: 80,
      solutionDeficit: 70,
      frontierCatalyst: 60,
      capitalFriction: 40,
      contextLabel: 'Agent Ops',
    });
    // 80*0.35 + 70*0.30 + 60*0.20 + 40*0.15 = 28 + 21 + 12 + 6 = 67
    expect(result.score).toBe(67);
    expect(result.severity).toBe('high');
    expect(result.dominantDriver).toBe('demandPressure');
    expect(result.thesis).toContain('Agent Ops');
    expect(result.thesis).toContain('67.0/100');
    expect(result.thesis).toContain('Demand 80 (35%)');
    expect(result.thesis).toContain('Deficit 70 (30%)');
    expect(result.thesis).toContain('Frontier 60 (20%)');
    expect(result.thesis).toContain('Capital Friction 40 (15%)');
  });

  it('estimates TRL 1..9 cleanly from lab vs mature engineering signals', () => {
    const early = estimateTrl({
      arxivPapers90d: 12,
      openAlexWorksPerYear: 40,
      labBreakthroughIndex: 20,
      patentCount: 5,
      crossrefWorks: 30,
      githubRepos: 4,
      githubStarsTop10: 25,
      githubActiveRatio: 0.1,
      npmWeeklyDownloads: 0,
    });
    const mature = estimateTrl({
      arxivPapers90d: 320,
      openAlexWorksPerYear: 4200,
      labBreakthroughIndex: 82,
      patentCount: 2800,
      crossrefWorks: 5000,
      githubRepos: 15000,
      githubStarsTop10: 180000,
      githubActiveRatio: 0.88,
      npmWeeklyDownloads: 2400000,
    });
    expect(early.trl).toBeGreaterThanOrEqual(1);
    expect(early.trl).toBeLessThanOrEqual(3);
    expect(mature.trl).toBeGreaterThanOrEqual(8);
    expect(mature.trl).toBeLessThanOrEqual(9);
  });

  it('builds a full scored GraphSnapshot with overrides applied immutably', () => {
    const snapshot = buildScoredGraph(
      STARTUP_LANE_TAXONOMY,
      {
        nodes: {
          'city-agent-ops': {
            hnMentions30d: 580,
            provenance: {
              attention: {
                source: 'hn_algolia',
                status: 'live',
                fetchedAt: '2026-12-24T10:00:00.000Z',
              },
            },
          },
        },
      },
      { referenceDateIso: '2026-12-24T12:00:00.000Z', cacheMode: 'sqlite_live' }
    );

    expect(snapshot.nodes).toHaveLength(8 + 24 + 72 + 24);
    expect(snapshot.edges).toHaveLength(76 + 48);
    expect(snapshot.meta.cacheMode).toBe('sqlite_live');
    expect(snapshot.kpis.continentCount).toBe(8);
    expect(snapshot.kpis.frontierNodeCount).toBe(24);
    expect(snapshot.sources).toHaveLength(14);

    const agentOps = snapshot.nodes.find((n) => n.id === 'city-agent-ops');
    expect(agentOps?.freshness).toBe('live');
    expect(agentOps?.signals.hnMentions30d).toBe(580);
    // Incomplete Dec 2026 entry stripped from baseline series on every node
    expect(agentOps?.scores.trend.droppedIncompletePeriods).toContain('202612');
    expect(agentOps?.scores.completeMonthlySeries.some((p) => p.period === '202612')).toBe(false);

    // Ensure taxonomy itself was not mutated
    const rawCity = STARTUP_LANE_TAXONOMY.cities.find((c) => c.id === 'city-agent-ops');
    expect(rawCity?.baselineSignals.hnMentions30d).not.toBe(580);
  });
});
