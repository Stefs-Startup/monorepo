import { describe, expect, it } from 'vitest';
import {
  computeLabelPriority,
  projectAndCullLabels,
  projectPointWithMatrixElements,
  rectsOverlap,
  type LabelCandidateInput,
} from './label-projector.js';

function makeCandidate(overrides: Partial<LabelCandidateInput>): LabelCandidateInput {
  return {
    nodeId: 'node-1',
    name: 'Test Node',
    shortName: 'Test',
    kind: 'city',
    color: '#22d3ee',
    bottleneckScore: 55,
    trl: 6,
    screenX: 640,
    screenY: 360,
    inFront: true,
    ...overrides,
  };
}

describe('label-projector semantic LOD and collision culling', () => {
  it('keeps continent labels visible zoomed out while hiding regular cities', () => {
    const candidates: LabelCandidateInput[] = [
      makeCandidate({ nodeId: 'cont-ai', shortName: 'AI & Data', kind: 'continent', screenX: 300, screenY: 260 }),
      makeCandidate({ nodeId: 'ctry-1', shortName: 'LLM Ops', kind: 'country', screenX: 500, screenY: 320 }),
      makeCandidate({ nodeId: 'city-low', shortName: 'Low City', kind: 'city', bottleneckScore: 40, screenX: 700, screenY: 360 }),
      makeCandidate({ nodeId: 'city-hot', shortName: 'Hot Bottleneck', kind: 'city', bottleneckScore: 86, screenX: 900, screenY: 420 }),
    ];

    const far = projectAndCullLabels(candidates, 1280, 720, 340, { preset: 'atlas' });
    const farIds = far.map((l) => l.nodeId);
    expect(farIds).toContain('cont-ai');
    expect(farIds).not.toContain('city-low');
    expect(farIds).not.toContain('ctry-1');

    const close = projectAndCullLabels(candidates, 1280, 720, 120, { preset: 'atlas' });
    const closeIds = close.map((l) => l.nodeId);
    expect(closeIds).toContain('cont-ai');
    expect(closeIds).toContain('ctry-1');
    expect(closeIds).toContain('city-low');
    expect(closeIds).toContain('city-hot');
  });

  it('always shows selected, hovered, and highlighted-path labels regardless of distance or filter', () => {
    const candidates: LabelCandidateInput[] = [
      makeCandidate({ nodeId: 'selected', kind: 'city', isSelected: true, isFilteredOut: true, screenX: 400, screenY: 300 }),
      makeCandidate({ nodeId: 'hovered', kind: 'city', isHovered: true, screenX: 402, screenY: 300 }),
      makeCandidate({ nodeId: 'path', kind: 'frontier', isOnHighlightedPath: true, screenX: 640, screenY: 200 }),
      makeCandidate({ nodeId: 'behind', kind: 'continent', inFront: false, screenX: 640, screenY: 360 }),
    ];

    const labels = projectAndCullLabels(candidates, 1280, 720, 480);
    const ids = labels.map((l) => l.nodeId);
    expect(ids).toContain('selected');
    expect(ids).toContain('hovered');
    expect(ids).toContain('path');
    expect(ids).not.toContain('behind');
  });

  it('culls lower-priority overlapping labels via greedy screen-space AABB check', () => {
    expect(
      rectsOverlap(
        { left: 0, top: 0, right: 50, bottom: 20 },
        { left: 48, top: 5, right: 100, bottom: 25 },
        2
      )
    ).toBe(true);
    expect(
      rectsOverlap(
        { left: 0, top: 0, right: 50, bottom: 20 },
        { left: 70, top: 0, right: 120, bottom: 20 },
        4
      )
    ).toBe(false);

    const cont = makeCandidate({
      nodeId: 'cont-1',
      shortName: 'Energy & Climate',
      kind: 'continent',
      screenX: 640,
      screenY: 360,
    });
    const city = makeCandidate({
      nodeId: 'city-1',
      shortName: 'Grid Storage',
      kind: 'city',
      bottleneckScore: 80,
      screenX: 642,
      screenY: 362,
    });

    const labels = projectAndCullLabels([city, cont], 1280, 720, 140);
    expect(labels.map((l) => l.nodeId)).toEqual(['cont-1']);
  });

  it('uses full uppercase continent name width so adjacent frontier pills do not overlap', () => {
    const cont = makeCandidate({
      nodeId: 'cont-devtools',
      name: 'Developer Tools & Cloud',
      shortName: 'DevTools & Cloud',
      kind: 'continent',
      screenX: 640,
      screenY: 360,
    });
    // Placed 140px to the right: would clear a narrow shortName box, but collides with full uppercase name
    const nearFrontier = makeCandidate({
      nodeId: 'fr-electro',
      name: 'Electro DAC',
      shortName: 'Electro DAC',
      kind: 'frontier',
      trl: 6,
      screenX: 780,
      screenY: 360,
    });
    const farFrontier = makeCandidate({
      nodeId: 'fr-far',
      name: 'Photon Mesh',
      shortName: 'Photon Mesh',
      kind: 'frontier',
      trl: 7,
      screenX: 920,
      screenY: 360,
    });

    const labels = projectAndCullLabels([nearFrontier, farFrontier, cont], 1280, 720, 260);
    const ids = labels.map((l) => l.nodeId);
    expect(ids).toContain('cont-devtools');
    expect(ids).not.toContain('fr-electro');
    expect(ids).toContain('fr-far');
  });

  it('boosts frontier label priority in frontier3d preset and guards non-finite projection', () => {
    const frontier = makeCandidate({ nodeId: 'fr-1', kind: 'frontier', trl: 4, bottleneckScore: 70 });
    const atlasLod = computeLabelPriority(frontier, 260, 'atlas');
    const frontierLod = computeLabelPriority(frontier, 260, 'frontier3d');
    expect(frontierLod.priority).toBeGreaterThan(atlasLod.priority);

    // Identity 4x4 matrix maps origin (0,0,0) to center of viewport
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const center = projectPointWithMatrixElements({ x: 0, y: 0, z: 0 }, identity, 1000, 500);
    expect(center.inFront).toBe(true);
    expect(center.x).toBe(500);
    expect(center.y).toBe(250);

    // Zero matrix yields clipW = 0 -> safely rejected without NaN
    const zero = new Array<number>(16).fill(0);
    const bad = projectPointWithMatrixElements({ x: 1, y: 2, z: 3 }, zero, 1000, 500);
    expect(bad.inFront).toBe(false);
    expect(Number.isFinite(bad.x)).toBe(true);
  });
});
