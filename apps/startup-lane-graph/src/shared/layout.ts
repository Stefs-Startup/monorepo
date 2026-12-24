/**
 * Deterministic 2.5D Cartographic Atlas + elevated 3D Frontier Layer layout engine
 * (REQ-SLG-02).
 *
 * - Continents sit on Y = 0 in a collision-free elliptical archipelago.
 * - Countries nest inside their parent Continent polygon without overlapping siblings.
 * - Cities cluster inside their parent Country polygon.
 * - Roads become smooth cubic Bezier arcs above Y = 0.
 * - Frontier nodes stratify strictly by TRL at Y = 18 + (trl - 1) * 3.5 (+18..+46).
 * - Frontier bridges arc smoothly downward from Y = +18..+46 into target City hubs.
 *
 * Pure module: zero Node built-ins, zero DOM usage, zero Three.js imports.
 */

import type {
  AtlasLayout,
  EdgeCurve,
  GraphSnapshot,
  NodePlacement,
  PolygonRegion,
  Vec2,
  Vec3,
} from './types.js';

export const LAYOUT_VERSION = '1.0.0';
export const DEFAULT_LAYOUT_SEED = 20261224;
export const FRONTIER_Y_BASE = 18;
export const FRONTIER_Y_STEP = 3.5;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function safeFinite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function round3(value: number): number {
  return Math.round(safeFinite(value, 0) * 1000) / 1000;
}

function makeOrganicPolygon(
  cx: number,
  cz: number,
  baseRadius: number,
  sides: number,
  wobble: number,
  phaseSeed: number
): Vec2[] {
  const rng = mulberry32(phaseSeed);
  const vertices: Vec2[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const harmonic =
      Math.sin(angle * 3 + phaseSeed * 0.01) * wobble * 0.55 +
      (rng() - 0.5) * wobble * 0.9;
    const r = Math.max(baseRadius - wobble, Math.min(baseRadius + wobble, baseRadius + harmonic));
    vertices.push({
      x: round3(cx + Math.cos(angle) * r),
      z: round3(cz + Math.sin(angle) * r),
    });
  }
  return vertices;
}

export function frontierElevationForTrl(trl: number): number {
  const clampedTrl = Math.max(1, Math.min(9, safeFinite(trl, 1)));
  return round3(FRONTIER_Y_BASE + (clampedTrl - 1) * FRONTIER_Y_STEP);
}

/**
 * Pure deterministic layout computation over a scored GraphSnapshot.
 */
export function computeAtlasLayout(
  snapshot: Pick<GraphSnapshot, 'nodes' | 'edges'>,
  seed = DEFAULT_LAYOUT_SEED
): AtlasLayout {
  const continents = snapshot.nodes
    .filter((n) => n.kind === 'continent')
    .sort((a, b) => a.id.localeCompare(b.id));
  const countries = snapshot.nodes
    .filter((n) => n.kind === 'country')
    .sort((a, b) => a.id.localeCompare(b.id));
  const cities = snapshot.nodes
    .filter((n) => n.kind === 'city')
    .sort((a, b) => a.id.localeCompare(b.id));
  const frontierNodes = snapshot.nodes
    .filter((n) => n.kind === 'frontier')
    .sort((a, b) => a.id.localeCompare(b.id));

  const continentPolygons: PolygonRegion[] = [];
  const countryPolygons: PolygonRegion[] = [];
  const nodePositions: Record<string, NodePlacement> = {};
  const edgeCurves: Record<string, EdgeCurve> = {};

  const continentCenters = new Map<string, Vec3>();
  const countryCenters = new Map<string, Vec3>();

  // 1. Place Continents around a spacious elliptical archipelago on Y = 0
  const rx = 108;
  const rz = 86;
  const continentBaseRadius = 22.5;
  const continentWobble = 1.4;

  continents.forEach((cont, idx) => {
    const angle = (idx / Math.max(1, continents.length)) * Math.PI * 2 - Math.PI / 2;
    const rng = mulberry32(seed ^ stableHash(cont.id));
    const jitterR = (rng() - 0.5) * 4;
    const cx = round3(Math.cos(angle) * (rx + jitterR));
    const cz = round3(Math.sin(angle) * (rz + jitterR));
    const center: Vec3 = { x: cx, y: 0, z: cz };
    continentCenters.set(cont.id, center);

    const vertices = makeOrganicPolygon(
      cx,
      cz,
      continentBaseRadius,
      14,
      continentWobble,
      seed ^ stableHash(`poly-${cont.id}`)
    );

    continentPolygons.push({
      nodeId: cont.id,
      kind: 'continent',
      continentId: cont.id,
      center,
      vertices,
      radius: continentBaseRadius + continentWobble,
      color: cont.color,
      accentColor: cont.accentColor,
    });

    nodePositions[cont.id] = {
      nodeId: cont.id,
      kind: 'continent',
      position: { x: cx, y: 0.4, z: cz },
      radius: 2.6,
      elevation: 0.4,
      labelOffsetY: 4.4,
      color: cont.color,
    };
  });

  // Safety relaxation pass ensuring minimum center-to-center distance between Continents
  const minContSep = (continentBaseRadius + continentWobble) * 2 + 10;
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < continentPolygons.length; i++) {
      for (let j = i + 1; j < continentPolygons.length; j++) {
        const a = continentPolygons[i];
        const b = continentPolygons[j];
        const dx = b.center.x - a.center.x;
        const dz = b.center.z - a.center.z;
        const dist = Math.hypot(dx, dz) || 0.001;
        if (dist < minContSep) {
          const push = (minContSep - dist) * 0.5;
          const nx = dx / dist;
          const nz = dz / dist;
          a.center.x = round3(a.center.x - nx * push);
          a.center.z = round3(a.center.z - nz * push);
          b.center.x = round3(b.center.x + nx * push);
          b.center.z = round3(b.center.z + nz * push);
          for (const v of a.vertices) {
            v.x = round3(v.x - nx * push);
            v.z = round3(v.z - nz * push);
          }
          for (const v of b.vertices) {
            v.x = round3(v.x + nx * push);
            v.z = round3(v.z + nz * push);
          }
          continentCenters.set(a.nodeId, a.center);
          continentCenters.set(b.nodeId, b.center);
          nodePositions[a.nodeId].position = { x: a.center.x, y: 0.4, z: a.center.z };
          nodePositions[b.nodeId].position = { x: b.center.x, y: 0.4, z: b.center.z };
        }
      }
    }
  }

  // 2. Place Countries cleanly nested inside their Continent polygon
  const countriesByCont = new Map<string, typeof countries>();
  for (const ctry of countries) {
    const list = countriesByCont.get(ctry.continentId) ?? [];
    list.push(ctry);
    countriesByCont.set(ctry.continentId, list);
  }

  const countryOffset = 10.2;
  const countryBaseRadius = 6.7;
  const countryWobble = 0.65;

  for (const [continentId, list] of countriesByCont.entries()) {
    const contCenter = continentCenters.get(continentId) ?? { x: 0, y: 0, z: 0 };
    const contAngleSeed = (stableHash(continentId) % 360) * (Math.PI / 180);
    list.forEach((ctry, idx) => {
      const theta = contAngleSeed + (idx / Math.max(1, list.length)) * Math.PI * 2;
      const dist = list.length === 1 ? 0 : countryOffset;
      const cx = round3(contCenter.x + Math.cos(theta) * dist);
      const cz = round3(contCenter.z + Math.sin(theta) * dist);
      const center: Vec3 = { x: cx, y: 0.15, z: cz };
      countryCenters.set(ctry.id, center);

      const vertices = makeOrganicPolygon(
        cx,
        cz,
        countryBaseRadius,
        10,
        countryWobble,
        seed ^ stableHash(`poly-${ctry.id}`)
      );

      countryPolygons.push({
        nodeId: ctry.id,
        kind: 'country',
        continentId,
        center,
        vertices,
        radius: countryBaseRadius + countryWobble,
        color: ctry.color,
        accentColor: ctry.accentColor,
      });

      nodePositions[ctry.id] = {
        nodeId: ctry.id,
        kind: 'country',
        position: { x: cx, y: 0.55, z: cz },
        radius: 1.8,
        elevation: 0.55,
        labelOffsetY: 2.8,
        color: ctry.color,
      };
    });
  }

  // 3. Place Cities clustered inside their parent Country polygon
  const citiesByCountry = new Map<string, typeof cities>();
  for (const city of cities) {
    const key = city.countryId ?? city.continentId;
    const list = citiesByCountry.get(key) ?? [];
    list.push(city);
    citiesByCountry.set(key, list);
  }

  for (const [countryId, list] of citiesByCountry.entries()) {
    const parentCenter = countryCenters.get(countryId) ?? { x: 0, y: 0.15, z: 0 };
    const phase = (stableHash(countryId) % 360) * (Math.PI / 180);
    const orbit = list.length === 1 ? 0 : 3.25;
    list.forEach((city, idx) => {
      const theta = phase + (idx / Math.max(1, list.length)) * Math.PI * 2;
      const x = round3(parentCenter.x + Math.cos(theta) * orbit);
      const z = round3(parentCenter.z + Math.sin(theta) * orbit);
      const scoreRatio = Math.max(0, Math.min(1, safeFinite(city.scores.bottleneck.score, 50) / 100));
      const elevation = round3(0.65 + scoreRatio * 0.65);
      const radius = round3(0.85 + scoreRatio * 0.55);

      nodePositions[city.id] = {
        nodeId: city.id,
        kind: 'city',
        position: { x, y: elevation, z },
        radius,
        elevation,
        labelOffsetY: round3(radius + 1.5),
        color: city.color,
      };
    });
  }

  // 4. Place Frontier nodes stratified strictly at Y = 18 + (trl - 1) * 3.5 (+18..+46)
  const frontierByCont = new Map<string, typeof frontierNodes>();
  for (const front of frontierNodes) {
    const list = frontierByCont.get(front.continentId) ?? [];
    list.push(front);
    frontierByCont.set(front.continentId, list);
  }

  const placedFrontier: NodePlacement[] = [];
  for (const [continentId, list] of frontierByCont.entries()) {
    const anchor = continentCenters.get(continentId) ?? { x: 0, y: 0, z: 0 };
    const baseAngle = (stableHash(`front-${continentId}`) % 360) * (Math.PI / 180);
    list.forEach((front, idx) => {
      const trl = front.scores.trl;
      const y = frontierElevationForTrl(trl);
      const ringRadius = 11 + (idx % 3) * 7.5;
      const theta = baseAngle + (idx / Math.max(1, list.length)) * Math.PI * 2;
      const x = round3(anchor.x * 0.88 + Math.cos(theta) * ringRadius);
      const z = round3(anchor.z * 0.88 + Math.sin(theta) * ringRadius);
      const radius = round3(1.15 + (1 - Math.abs(5 - trl) / 8) * 0.45);
      const placement: NodePlacement = {
        nodeId: front.id,
        kind: 'frontier',
        position: { x, y, z },
        radius,
        elevation: y,
        labelOffsetY: round3(radius + 1.6),
        color: front.color,
      };
      nodePositions[front.id] = placement;
      placedFrontier.push(placement);
    });
  }

  // Pairwise XZ separation pass for Frontier nodes so no two overlap vertically or horizontally
  const minFrontierGap = 11;
  for (let pass = 0; pass < 10; pass++) {
    for (let i = 0; i < placedFrontier.length; i++) {
      for (let j = i + 1; j < placedFrontier.length; j++) {
        const a = placedFrontier[i];
        const b = placedFrontier[j];
        if (Math.abs(a.position.y - b.position.y) > 4.5) continue;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const dist = Math.hypot(dx, dz) || 0.001;
        if (dist < minFrontierGap) {
          const push = (minFrontierGap - dist) * 0.5;
          const nx = dx / dist;
          const nz = dz / dist;
          a.position.x = round3(a.position.x - nx * push);
          a.position.z = round3(a.position.z - nz * push);
          b.position.x = round3(b.position.x + nx * push);
          b.position.z = round3(b.position.z + nz * push);
        }
      }
    }
  }

  // 5. Compute cubic Bezier curves for all Roads and descending Frontier Bridges
  for (const edge of snapshot.edges) {
    const src = nodePositions[edge.sourceId];
    const dst = nodePositions[edge.targetId];
    if (!src || !dst) continue;

    const start: Vec3 = { ...src.position };
    const end: Vec3 = { ...dst.position };
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const span = Math.hypot(dx, dz);
    const perpX = span > 0.001 ? -dz / span : 0;
    const perpZ = span > 0.001 ? dx / span : 1;
    const sideSign = (stableHash(edge.id) % 2 === 0 ? 1 : -1);

    if (edge.kind === 'road') {
      const arch = edge.isCrossContinent
        ? Math.min(16, 6 + span * 0.045)
        : edge.isCrossCountry
          ? Math.min(8.5, 3 + span * 0.06)
          : Math.max(1.8, 1.4 + span * 0.14);
      const lateral = Math.min(10, span * 0.08) * sideSign;

      const control1: Vec3 = {
        x: round3(start.x + dx * 0.3 + perpX * lateral),
        y: round3(Math.max(start.y, end.y) + arch),
        z: round3(start.z + dz * 0.3 + perpZ * lateral),
      };
      const control2: Vec3 = {
        x: round3(start.x + dx * 0.7 + perpX * lateral),
        y: round3(Math.max(start.y, end.y) + arch),
        z: round3(start.z + dz * 0.7 + perpZ * lateral),
      };

      edgeCurves[edge.id] = {
        edgeId: edge.id,
        kind: 'road',
        sourceId: edge.sourceId,
        targetId: edge.targetId,
        start,
        control1,
        control2,
        end,
        isCrossContinent: edge.isCrossContinent,
        isCrossCountry: edge.isCrossCountry,
      };
    } else {
      // Descending bridge curve from elevated Frontier node down into target City
      const control1: Vec3 = {
        x: round3(start.x + dx * 0.25 + perpX * Math.min(5, span * 0.07) * sideSign),
        y: round3(start.y - (start.y - end.y) * 0.16),
        z: round3(start.z + dz * 0.25 + perpZ * Math.min(5, span * 0.07) * sideSign),
      };
      const control2: Vec3 = {
        x: round3(start.x + dx * 0.78),
        y: round3(end.y + (start.y - end.y) * 0.34),
        z: round3(start.z + dz * 0.78),
      };

      edgeCurves[edge.id] = {
        edgeId: edge.id,
        kind: 'frontier_bridge',
        sourceId: edge.sourceId,
        targetId: edge.targetId,
        start,
        control1,
        control2,
        end,
        isCrossContinent: edge.isCrossContinent,
        isCrossCountry: true,
      };
    }
  }

  // 6. Compute overall finite scene bounds
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = 0;
  let maxY = FRONTIER_Y_BASE;

  for (const poly of continentPolygons) {
    for (const v of poly.vertices) {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.z < minZ) minZ = v.z;
      if (v.z > maxZ) maxZ = v.z;
    }
  }
  for (const pos of Object.values(nodePositions)) {
    if (pos.position.x < minX) minX = pos.position.x;
    if (pos.position.x > maxX) maxX = pos.position.x;
    if (pos.position.z < minZ) minZ = pos.position.z;
    if (pos.position.z > maxZ) maxZ = pos.position.z;
    if (pos.position.y < minY) minY = pos.position.y;
    if (pos.position.y > maxY) maxY = pos.position.y;
  }

  if (!Number.isFinite(minX)) {
    minX = -50;
    maxX = 50;
    minZ = -50;
    maxZ = 50;
  }

  return {
    version: LAYOUT_VERSION,
    seed,
    bounds: {
      minX: round3(minX),
      maxX: round3(maxX),
      minZ: round3(minZ),
      maxZ: round3(maxZ),
      minY: round3(minY),
      maxY: round3(maxY),
    },
    continentPolygons,
    countryPolygons,
    nodePositions,
    edgeCurves,
  };
}
