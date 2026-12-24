/**
 * Pure geometry and math helpers for the Startup Lane WebGL renderer.
 * Zero Three.js addons — only core `three` imports.
 */

import * as THREE from 'three';
import type { EdgeCurve, Vec2, Vec3 } from '../shared/types.js';

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function safeNum(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

export function buildBezierCurve(curve: EdgeCurve): THREE.CubicBezierCurve3 {
  return new THREE.CubicBezierCurve3(
    new THREE.Vector3(curve.start.x, curve.start.y, curve.start.z),
    new THREE.Vector3(curve.control1.x, curve.control1.y, curve.control1.z),
    new THREE.Vector3(curve.control2.x, curve.control2.y, curve.control2.z),
    new THREE.Vector3(curve.end.x, curve.end.y, curve.end.z)
  );
}

/**
 * Evaluates a cubic Bezier curve at parameter t in [0, 1].
 */
export function evaluateCubicBezier(curve: EdgeCurve, t: number): Vec3 {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x:
      uuu * curve.start.x +
      3 * uu * t * curve.control1.x +
      3 * u * tt * curve.control2.x +
      ttt * curve.end.x,
    y:
      uuu * curve.start.y +
      3 * uu * t * curve.control1.y +
      3 * u * tt * curve.control2.y +
      ttt * curve.end.y,
    z:
      uuu * curve.start.z +
      3 * uu * t * curve.control1.z +
      3 * u * tt * curve.control2.z +
      ttt * curve.end.z,
  };
}

/**
 * Creates a star-shaped filled territory plate geometry in XZ plane with
 * radial rings so `aBorder` interpolates smoothly from 0 (center) to 1 (rim).
 */
export function createTerritoryPlateGeometry(
  center: Vec3,
  vertices: ReadonlyArray<Vec2>,
  yHeight: number,
  rings = 3
): THREE.BufferGeometry {
  const count = vertices.length;
  const positions: number[] = [];
  const borders: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  if (count < 3) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    empty.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    empty.setAttribute('aBorder', new THREE.Float32BufferAttribute([], 1));
    return empty;
  }

  // Center vertex (index 0)
  positions.push(center.x, yHeight, center.z);
  normals.push(0, 1, 0);
  borders.push(0);

  for (let r = 1; r <= rings; r++) {
    const f = r / rings;
    // Slight dome uplift in the interior for subtle cartographic relief
    const domeY = yHeight + (1 - f * f) * 0.08;
    for (let i = 0; i < count; i++) {
      const v = vertices[i];
      const vx = center.x + (v.x - center.x) * f;
      const vz = center.z + (v.z - center.z) * f;
      positions.push(vx, domeY, vz);
      normals.push(0, 1, 0);
      borders.push(f);
    }
  }

  // Center fan (ring 1) — CCW viewed from +Y so face normals point UP (+Y)
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    indices.push(0, 1 + next, 1 + i);
  }

  // Outer rings
  for (let r = 1; r < rings; r++) {
    const baseA = 1 + (r - 1) * count;
    const baseB = 1 + r * count;
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      const a0 = baseA + i;
      const a1 = baseA + next;
      const b0 = baseB + i;
      const b1 = baseB + next;
      indices.push(a0, a1, b1);
      indices.push(a0, b1, b0);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aBorder', new THREE.Float32BufferAttribute(borders, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Creates a vertical extruded skirt wall around a polygon perimeter from yBottom to yTop.
 */
export function createTerritorySkirtGeometry(
  vertices: ReadonlyArray<Vec2>,
  yBottom: number,
  yTop: number
): THREE.BufferGeometry {
  const count = vertices.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= count; i++) {
    const v = vertices[i % count];
    const t = i / Math.max(1, count);
    positions.push(v.x, yTop, v.z);
    uvs.push(t, 1);
    positions.push(v.x, yBottom, v.z);
    uvs.push(t, 0);
  }

  for (let i = 0; i < count; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b);
    indices.push(b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Creates a flat luminous ribbon bordering the polygon coastline.
 */
export function createCoastlineRibbonGeometry(
  center: Vec3,
  vertices: ReadonlyArray<Vec2>,
  yHeight: number,
  halfWidth: number
): THREE.BufferGeometry {
  const count = vertices.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= count; i++) {
    const v = vertices[i % count];
    const dx = v.x - center.x;
    const dz = v.z - center.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    const t = i / Math.max(1, count);

    // Outer edge
    positions.push(v.x + nx * halfWidth, yHeight, v.z + nz * halfWidth);
    uvs.push(t, 1);
    // Inner edge
    positions.push(v.x - nx * halfWidth, yHeight, v.z - nz * halfWidth);
    uvs.push(t, 0);
  }

  for (let i = 0; i < count; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c);
    indices.push(b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

export interface MergedGeometryChunk {
  geometry: THREE.BufferGeometry;
  id: string;
}

export interface MergeResult {
  geometry: THREE.BufferGeometry;
  /** Maps triangle index (faceIndex) -> chunk index */
  faceToChunkIndex: Int32Array;
  /** Start vertex index per chunk (for dynamic attribute updates) */
  chunkVertexRanges: Array<{ start: number; count: number; id: string }>;
}

/**
 * Merges indexed or non-indexed Three.js BufferGeometries sharing position, normal,
 * and uv attributes into a single indexed BufferGeometry, tracking face ranges for
 * single-draw-call raycast picking.
 */
export function mergeTubeGeometries(
  chunks: ReadonlyArray<MergedGeometryChunk>
): MergeResult {
  let totalVertices = 0;
  let totalIndices = 0;

  for (const chunk of chunks) {
    const pos = chunk.geometry.getAttribute('position');
    totalVertices += pos.count;
    const idx = chunk.geometry.getIndex();
    totalIndices += idx ? idx.count : pos.count;
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  const indices = new Uint32Array(totalIndices);
  const faceToChunkIndex = new Int32Array(Math.floor(totalIndices / 3));
  const chunkVertexRanges: Array<{ start: number; count: number; id: string }> = [];

  let vOffset = 0;
  let iOffset = 0;
  let fOffset = 0;

  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c];
    const geo = chunk.geometry;
    const pos = geo.getAttribute('position');
    const norm = geo.getAttribute('normal');
    const uv = geo.getAttribute('uv');
    const idx = geo.getIndex();

    const vCount = pos.count;
    chunkVertexRanges.push({ start: vOffset, count: vCount, id: chunk.id });

    positions.set(pos.array as Float32Array, vOffset * 3);
    if (norm) {
      normals.set(norm.array as Float32Array, vOffset * 3);
    }
    if (uv) {
      uvs.set(uv.array as Float32Array, vOffset * 2);
    }

    if (idx) {
      const idxArr = idx.array;
      for (let k = 0; k < idxArr.length; k++) {
        indices[iOffset + k] = idxArr[k] + vOffset;
      }
      const triCount = Math.floor(idxArr.length / 3);
      for (let f = 0; f < triCount; f++) {
        faceToChunkIndex[fOffset + f] = c;
      }
      iOffset += idxArr.length;
      fOffset += triCount;
    } else {
      for (let k = 0; k < vCount; k++) {
        indices[iOffset + k] = vOffset + k;
      }
      const triCount = Math.floor(vCount / 3);
      for (let f = 0; f < triCount; f++) {
        faceToChunkIndex[fOffset + f] = c;
      }
      iOffset += vCount;
      fOffset += triCount;
    }

    vOffset += vCount;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();

  return { geometry: merged, faceToChunkIndex, chunkVertexRanges };
}

/**
 * Returns the semantic color for a bottleneck score (0..100).
 */
export function getBottleneckHeatHex(score: number): number {
  const s = clamp(score, 0, 100);
  if (s >= 80) return 0xff3b5c; // Critical crimson
  if (s >= 65) return 0xf97316; // High coral-orange
  if (s >= 45) return 0xfbbf24; // Moderate amber
  return 0x38bdf8; // Low cool sky
}

/**
 * Returns a luminous cool-spectrum hex color mapped to TRL 1..9.
 * TRL 1-3: violet/indigo -> TRL 4-6: electric sky/cyan -> TRL 7-9: luminous mint-aqua
 */
export function getFrontierTrlColor(trl: number): THREE.Color {
  const t = clamp((trl - 1) / 8, 0, 1);
  const low = new THREE.Color('#818cf8');
  const mid = new THREE.Color('#22d3ee');
  const high = new THREE.Color('#5eead4');
  if (t < 0.5) {
    return low.lerp(mid, t * 2);
  }
  return mid.lerp(high, (t - 0.5) * 2);
}

/**
 * Returns a deterministic pseudo-random generator for stable visual seeding.
 */
export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
