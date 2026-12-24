/**
 * Pure semantic-LOD 3D -> 2D label projector & greedy screen-space bounding-box
 * collision culler for @cmp/startup-lane-graph (REQ-SLG-06).
 *
 * Pure module: zero Three.js or DOM runtime dependencies so it is directly
 * unit-testable in Node under Vitest.
 */

import type { CameraPreset, ProjectedLabel } from '../shared/webgl-contract.js';
import type { NodeKind, Vec3 } from '../shared/types.js';

export interface LabelCandidateInput {
  nodeId: string;
  name: string;
  shortName: string;
  kind: NodeKind;
  color: string;
  bottleneckScore: number;
  trl: number;
  /** Already projected screen X in CSS pixels */
  screenX: number;
  /** Already projected screen Y in CSS pixels */
  screenY: number;
  /** True when the 3D anchor is in front of the camera (NDC z in [-1, 1]) */
  inFront: boolean;
  isSelected?: boolean;
  isHovered?: boolean;
  isOnHighlightedPath?: boolean;
  isFilteredOut?: boolean;
}

export interface LabelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface LabelProjectionOptions {
  preset?: CameraPreset;
  maxVisibleLabels?: number;
  paddingPx?: number;
  marginLeftPx?: number;
  marginRightPx?: number;
  marginTopPx?: number;
  marginBottomPx?: number;
}

function finiteOr(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

/**
 * Pure 4x4 column-major matrix projection (compatible with THREE.Matrix4.elements)
 * converting a 3D world point to viewport pixel coordinates without Three.js.
 */
export function projectPointWithMatrixElements(
  point: Vec3,
  viewProjElements: ArrayLike<number>,
  viewportWidth: number,
  viewportHeight: number
): { x: number; y: number; inFront: boolean } {
  const x = point.x;
  const y = point.y;
  const z = point.z;
  const m = viewProjElements;

  const clipX = m[0] * x + m[4] * y + m[8] * z + m[12];
  const clipY = m[1] * x + m[5] * y + m[9] * z + m[13];
  const clipZ = m[2] * x + m[6] * y + m[10] * z + m[14];
  const clipW = m[3] * x + m[7] * y + m[11] * z + m[15];

  if (!Number.isFinite(clipW) || clipW <= 0.0001) {
    return { x: -9999, y: -9999, inFront: false };
  }

  const ndcX = clipX / clipW;
  const ndcY = clipY / clipW;
  const ndcZ = clipZ / clipW;

  const sx = (ndcX * 0.5 + 0.5) * viewportWidth;
  const sy = (-ndcY * 0.5 + 0.5) * viewportHeight;

  return {
    x: finiteOr(sx, -9999),
    y: finiteOr(sy, -9999),
    inFront: ndcZ >= -1 && ndcZ <= 1,
  };
}

/**
 * Estimates screen-space pill bounding box centered on (x, y).
 * Mirrors the DOM styling in LabelOverlay.tsx / styles.css:
 * - continent renders wide-tracked uppercase `name` (~10.2px/char)
 * - frontier renders monospace `shortName` + ` T#` pill badge
 * - hot cities (>= 75) include a 6px dot + gap
 */
export function estimateLabelRect(
  x: number,
  y: number,
  shortName: string,
  kind: NodeKind,
  fullName?: string,
  bottleneckScore = 0
): LabelBox {
  const renderedText = kind === 'continent' ? (fullName ?? shortName) : shortName;
  const charCount = Math.max(4, Math.min(36, renderedText.length));
  let width: number;
  let height: number;

  if (kind === 'continent') {
    width = charCount * 10.2 + 24;
    height = 28;
  } else if (kind === 'country') {
    width = charCount * 7.2 + 20;
    height = 22;
  } else if (kind === 'frontier') {
    // Monospace label + " T#" badge + pill padding/border
    width = charCount * 6.9 + 40;
    height = 22;
  } else {
    const dotPad = bottleneckScore >= 75 ? 14 : 0;
    width = charCount * 6.8 + 18 + dotPad;
    height = 20;
  }

  return {
    left: x - width * 0.5,
    top: y - height * 0.5,
    right: x + width * 0.5,
    bottom: y + height * 0.5,
  };
}

/**
 * Pure AABB collision check with optional breathing padding.
 */
export function rectsOverlap(a: LabelBox, b: LabelBox, paddingPx = 4): boolean {
  return !(
    a.right + paddingPx < b.left ||
    b.right + paddingPx < a.left ||
    a.bottom + paddingPx < b.top ||
    b.bottom + paddingPx < a.top
  );
}

/**
 * Determines semantic LOD eligibility and priority score.
 * Higher score wins bounding-box collisions.
 */
export function computeLabelPriority(
  candidate: LabelCandidateInput,
  cameraDistance: number,
  preset: CameraPreset = 'atlas'
): { eligible: boolean; priority: number; opacity: number } {
  const isSpecial = Boolean(
    candidate.isSelected || candidate.isHovered || candidate.isOnHighlightedPath
  );
  if (candidate.isFilteredOut && !isSpecial) {
    return { eligible: false, priority: 0, opacity: 0 };
  }

  const dist = finiteOr(cameraDistance, 300);
  const bScore = finiteOr(candidate.bottleneckScore, 0);

  if (candidate.isSelected) {
    return { eligible: true, priority: 10000, opacity: 1 };
  }
  if (candidate.isHovered) {
    return { eligible: true, priority: 9000, opacity: 1 };
  }
  if (candidate.isOnHighlightedPath) {
    return {
      eligible: true,
      priority: 7000 + (candidate.kind === 'frontier' ? 250 : candidate.kind === 'city' ? 200 : 100),
      opacity: 0.98,
    };
  }

  switch (candidate.kind) {
    case 'continent': {
      const opacity = preset === 'frontier3d' ? 0.72 : 0.96;
      return { eligible: true, priority: 5000 + bScore, opacity };
    }
    case 'country': {
      const maxDist = preset === 'topdown' ? 400 : 285;
      if (dist > maxDist) return { eligible: false, priority: 0, opacity: 0 };
      const fade = clamp01((maxDist - dist) / 70);
      return { eligible: true, priority: 3200 + bScore, opacity: 0.45 + fade * 0.48 };
    }
    case 'frontier': {
      const maxDist = preset === 'frontier3d' ? 390 : preset === 'atlas' ? 335 : 225;
      if (dist > maxDist) return { eligible: false, priority: 0, opacity: 0 };
      const presetBoost = preset === 'frontier3d' ? 1800 : 0;
      const fade = clamp01((maxDist - dist) / 60);
      const priority = 2500 + presetBoost + candidate.trl * 18 + bScore * 0.6;
      return { eligible: true, priority, opacity: 0.42 + fade * 0.54 };
    }
    case 'city': {
      const isHotBottleneck = bScore >= 72;
      const maxDist =
        preset === 'bottlenecks' && isHotBottleneck
          ? 340
          : isHotBottleneck
            ? 255
            : 160;
      if (dist > maxDist) return { eligible: false, priority: 0, opacity: 0 };
      const fade = clamp01((maxDist - dist) / 55);
      const hotBoost = isHotBottleneck ? 1100 : 0;
      return {
        eligible: true,
        priority: 1200 + hotBoost + bScore,
        opacity: 0.4 + fade * 0.55,
      };
    }
  }
}

/**
 * Performs semantic LOD filtering, priority sorting, and greedy screen-space
 * bounding-box collision culling. Returns only visible projected labels.
 */
export function projectAndCullLabels(
  candidates: ReadonlyArray<LabelCandidateInput>,
  viewportWidth: number,
  viewportHeight: number,
  cameraDistance: number,
  options: LabelProjectionOptions = {}
): ProjectedLabel[] {
  const width = Math.max(1, finiteOr(viewportWidth, 1280));
  const height = Math.max(1, finiteOr(viewportHeight, 720));
  const preset = options.preset ?? 'atlas';
  const maxVisible = options.maxVisibleLabels ?? 38;
  const paddingPx = options.paddingPx ?? 8;
  const marginLeft = options.marginLeftPx ?? 16;
  const marginRight = options.marginRightPx ?? 16;
  const marginTop = options.marginTopPx ?? 58;
  const marginBottom = options.marginBottomPx ?? 32;

  interface ScoredCandidate {
    input: LabelCandidateInput;
    priority: number;
    opacity: number;
    isSpecial: boolean;
    rect: LabelBox;
  }

  const scored: ScoredCandidate[] = [];

  for (const input of candidates) {
    if (!input.inFront) continue;
    if (!Number.isFinite(input.screenX) || !Number.isFinite(input.screenY)) continue;
    if (
      input.screenX < marginLeft ||
      input.screenX > width - marginRight ||
      input.screenY < marginTop ||
      input.screenY > height - marginBottom
    ) {
      continue;
    }

    const lod = computeLabelPriority(input, cameraDistance, preset);
    if (!lod.eligible || lod.opacity <= 0.05) continue;

    const isSpecial = Boolean(
      input.isSelected || input.isHovered || input.isOnHighlightedPath
    );
    scored.push({
      input,
      priority: lod.priority,
      opacity: lod.opacity,
      isSpecial,
      rect: estimateLabelRect(
        input.screenX,
        input.screenY,
        input.shortName,
        input.kind,
        input.name,
        input.bottleneckScore
      ),
    });
  }

  scored.sort(
    (a, b) => b.priority - a.priority || a.input.nodeId.localeCompare(b.input.nodeId)
  );

  const acceptedRects: LabelBox[] = [];
  const results: ProjectedLabel[] = [];

  for (const item of scored) {
    if (!item.isSpecial && results.length >= maxVisible) continue;

    let collides = false;
    if (!item.isSpecial) {
      for (let i = 0; i < acceptedRects.length; i++) {
        if (rectsOverlap(item.rect, acceptedRects[i], paddingPx)) {
          collides = true;
          break;
        }
      }
    }

    if (collides) continue;

    acceptedRects.push(item.rect);
    results.push({
      nodeId: item.input.nodeId,
      name: item.input.name,
      shortName: item.input.shortName,
      kind: item.input.kind,
      x: Math.round(item.input.screenX * 10) / 10,
      y: Math.round(item.input.screenY * 10) / 10,
      visible: true,
      priority: Math.round(item.priority),
      color: item.input.color,
      bottleneckScore: Math.round(finiteOr(item.input.bottleneckScore, 0) * 10) / 10,
      trl: Math.round(finiteOr(item.input.trl, 1)),
      opacity: Math.round(item.opacity * 100) / 100,
    });
  }

  return results;
}
