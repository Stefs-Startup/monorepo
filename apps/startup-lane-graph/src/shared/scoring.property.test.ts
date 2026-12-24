import { describe, expect, it } from 'vitest';
import {
  computeBottleneckScore,
  estimateTrl,
  filterCompleteMonthlySeries,
  normalizeSignal,
} from './scoring.js';

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('scoring property invariants (REQ-SLG-03)', () => {
  it('normalizeSignal stays bounded in [0, 100] and monotonic across 200 seeded trials', () => {
    const rng = mulberry32(1337);
    for (let i = 0; i < 200; i++) {
      const min = rng() * 100 - 50;
      const span = rng() * 1000 + 0.01;
      const max = min + span;
      const a = min - 20 + rng() * (span + 40);
      const b = a + rng() * span;

      const na = normalizeSignal(a, min, max);
      const nb = normalizeSignal(b, min, max);
      expect(na).toBeGreaterThanOrEqual(0);
      expect(na).toBeLessThanOrEqual(100);
      expect(nb).toBeGreaterThanOrEqual(0);
      expect(nb).toBeLessThanOrEqual(100);
      expect(nb).toBeGreaterThanOrEqual(na);
    }
  });

  it('computeBottleneckScore is bounded, exact-weighted, and monotonic in every component', () => {
    const rng = mulberry32(4242);
    for (let i = 0; i < 250; i++) {
      const d = rng() * 120 - 10;
      const s = rng() * 120 - 10;
      const f = rng() * 120 - 10;
      const c = rng() * 120 - 10;

      const base = computeBottleneckScore({
        demandPressure: d,
        solutionDeficit: s,
        frontierCatalyst: f,
        capitalFriction: c,
      });

      expect(Number.isFinite(base.score)).toBe(true);
      expect(base.score).toBeGreaterThanOrEqual(0);
      expect(base.score).toBeLessThanOrEqual(100);

      const expected =
        base.breakdown.demandPressure * 0.35 +
        base.breakdown.solutionDeficit * 0.3 +
        base.breakdown.frontierCatalyst * 0.2 +
        base.breakdown.capitalFriction * 0.15;
      expect(Math.abs(base.score - expected)).toBeLessThanOrEqual(0.15);

      const boosted = computeBottleneckScore({
        demandPressure: d + 10,
        solutionDeficit: s + 10,
        frontierCatalyst: f + 10,
        capitalFriction: c + 10,
      });
      expect(boosted.score).toBeGreaterThanOrEqual(base.score);
    }
  });

  it('estimateTrl is always integer 1..9 and monotonic in engineering and IP maturity', () => {
    const rng = mulberry32(9001);
    for (let i = 0; i < 200; i++) {
      const baseInput = {
        arxivPapers90d: Math.floor(rng() * 500),
        openAlexWorksPerYear: Math.floor(rng() * 4000),
        labBreakthroughIndex: rng() * 100,
        patentCount: Math.floor(rng() * 2000),
        crossrefWorks: Math.floor(rng() * 4000),
        githubRepos: Math.floor(rng() * 10000),
        githubStarsTop10: Math.floor(rng() * 120000),
        githubActiveRatio: rng(),
        npmWeeklyDownloads: Math.floor(rng() * 2000000),
      };

      const moreMature = {
        ...baseInput,
        patentCount: baseInput.patentCount + Math.floor(rng() * 2000),
        githubRepos: baseInput.githubRepos + Math.floor(rng() * 10000),
        githubStarsTop10: baseInput.githubStarsTop10 + Math.floor(rng() * 100000),
        githubActiveRatio: Math.min(1, baseInput.githubActiveRatio + rng() * 0.3),
        npmWeeklyDownloads: baseInput.npmWeeklyDownloads + Math.floor(rng() * 2000000),
      };

      const t1 = estimateTrl(baseInput);
      const t2 = estimateTrl(moreMature);

      expect(Number.isInteger(t1.trl)).toBe(true);
      expect(t1.trl).toBeGreaterThanOrEqual(1);
      expect(t1.trl).toBeLessThanOrEqual(9);
      expect(t2.trl).toBeGreaterThanOrEqual(t1.trl);
    }
  });

  it('filterCompleteMonthlySeries never emits a period >= UTC reference month across random dates', () => {
    const rng = mulberry32(777);
    for (let i = 0; i < 60; i++) {
      const year = 2024 + Math.floor(rng() * 4);
      const month = 1 + Math.floor(rng() * 12);
      const refIso = `${year}-${String(month).padStart(2, '0')}-15T00:00:00.000Z`;
      const cutoff = `${year}${String(month).padStart(2, '0')}`;

      const series = Array.from({ length: 10 }, (_, idx) => {
        const py = 2024 + Math.floor(rng() * 4);
        const pm = 1 + Math.floor(rng() * 12);
        return { period: `${py}${String(pm).padStart(2, '0')}`, value: 100 + idx * 50 };
      });

      const res = filterCompleteMonthlySeries(series, refIso);
      for (const p of res.complete) {
        expect(p.period < cutoff).toBe(true);
      }
      for (let k = 1; k < res.complete.length; k++) {
        expect(res.complete[k].period > res.complete[k - 1].period).toBe(true);
      }
    }
  });
});
