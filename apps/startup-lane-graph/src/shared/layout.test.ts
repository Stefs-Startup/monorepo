import { describe, expect, it } from 'vitest';
import { computeAtlasLayout, frontierElevationForTrl } from './layout.js';
import { buildScoredGraph } from './scoring.js';
import { STARTUP_LANE_TAXONOMY } from './taxonomy.js';

describe('computeAtlasLayout (REQ-SLG-02)', () => {
  const snapshot = buildScoredGraph(STARTUP_LANE_TAXONOMY, undefined, {
    referenceDateIso: '2026-12-24T12:00:00.000Z',
  });

  it('is 100% deterministic across repeated invocations', () => {
    const first = computeAtlasLayout(snapshot);
    const second = computeAtlasLayout(snapshot);
    expect(second).toEqual(first);
  });

  it('emits zero NaN or infinite coordinates across all polygons, nodes, and curves', () => {
    const layout = computeAtlasLayout(snapshot);

    for (const poly of [...layout.continentPolygons, ...layout.countryPolygons]) {
      expect(Number.isFinite(poly.center.x)).toBe(true);
      expect(Number.isFinite(poly.center.y)).toBe(true);
      expect(Number.isFinite(poly.center.z)).toBe(true);
      for (const v of poly.vertices) {
        expect(Number.isFinite(v.x)).toBe(true);
        expect(Number.isFinite(v.z)).toBe(true);
      }
    }

    expect(Object.keys(layout.nodePositions)).toHaveLength(snapshot.nodes.length);
    for (const pos of Object.values(layout.nodePositions)) {
      expect(Number.isFinite(pos.position.x)).toBe(true);
      expect(Number.isFinite(pos.position.y)).toBe(true);
      expect(Number.isFinite(pos.position.z)).toBe(true);
      expect(pos.radius).toBeGreaterThan(0);
    }

    expect(Object.keys(layout.edgeCurves)).toHaveLength(snapshot.edges.length);
    for (const curve of Object.values(layout.edgeCurves)) {
      for (const pt of [curve.start, curve.control1, curve.control2, curve.end]) {
        expect(Number.isFinite(pt.x)).toBe(true);
        expect(Number.isFinite(pt.y)).toBe(true);
        expect(Number.isFinite(pt.z)).toBe(true);
      }
    }
  });

  it('keeps Continent polygons collision-free on Y=0 and Countries nested inside parents', () => {
    const layout = computeAtlasLayout(snapshot);
    expect(layout.continentPolygons).toHaveLength(8);
    expect(layout.countryPolygons).toHaveLength(24);

    for (const cont of layout.continentPolygons) {
      expect(cont.center.y).toBe(0);
    }

    for (let i = 0; i < layout.continentPolygons.length; i++) {
      for (let j = i + 1; j < layout.continentPolygons.length; j++) {
        const a = layout.continentPolygons[i];
        const b = layout.continentPolygons[j];
        const dist = Math.hypot(b.center.x - a.center.x, b.center.z - a.center.z);
        expect(dist).toBeGreaterThan(a.radius + b.radius);
      }
    }

    const contMap = new Map(layout.continentPolygons.map((p) => [p.nodeId, p]));
    for (const ctry of layout.countryPolygons) {
      const parent = contMap.get(ctry.continentId)!;
      const dist = Math.hypot(ctry.center.x - parent.center.x, ctry.center.z - parent.center.z);
      // Country outer radius must stay comfortably inside parent Continent radius
      expect(dist + ctry.radius).toBeLessThan(parent.radius);
    }
  });

  it('stratifies Frontier nodes strictly across Y = +18..+46 by TRL and links descending bridges', () => {
    const layout = computeAtlasLayout(snapshot);
    expect(frontierElevationForTrl(1)).toBe(18);
    expect(frontierElevationForTrl(5)).toBe(32);
    expect(frontierElevationForTrl(9)).toBe(46);

    const frontierNodes = snapshot.nodes.filter((n) => n.kind === 'frontier');
    for (const f of frontierNodes) {
      const placement = layout.nodePositions[f.id];
      expect(placement.position.y).toBeGreaterThanOrEqual(18);
      expect(placement.position.y).toBeLessThanOrEqual(46);
      expect(placement.position.y).toBe(frontierElevationForTrl(f.scores.trl));
    }

    const bridges = snapshot.edges.filter((e) => e.kind === 'frontier_bridge');
    for (const b of bridges) {
      const curve = layout.edgeCurves[b.id];
      expect(curve.start.y).toBeGreaterThan(curve.end.y);
      expect(curve.start.y).toBeGreaterThanOrEqual(18);
      expect(curve.end.y).toBeLessThan(5);
    }
  });
});
