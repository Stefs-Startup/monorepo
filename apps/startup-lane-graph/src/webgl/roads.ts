/**
 * Builds curved elevated Bezier Road tubes (single merged draw call) plus
 * GPU-animated Traffic flow particle system driven by trafficScore and
 * demandVelocity/growthPct30d, with zero CPU per-frame vertex updates.
 * Includes a wider invisible pickGroup for effortless edge hover & click.
 */

import * as THREE from 'three';
import type { AtlasLayout, GraphEdge } from '../shared/types.js';
import type { SceneFilterState } from '../shared/webgl-contract.js';
import {
  buildBezierCurve,
  clamp,
  createSeededRng,
  mergeTubeGeometries,
} from './geometry-utils.js';
import {
  createBezierTrafficParticlesMaterial,
  createRoadPulseMaterial,
} from './shaders.js';

interface ParticleRange {
  edgeId: string;
  start: number;
  count: number;
  baseOpacity: number;
  baseColor: THREE.Color;
}

interface RoadVertexRange {
  edgeId: string;
  start: number;
  count: number;
  baseOpacity: number;
  baseColor: THREE.Color;
  baseSpeed: number;
}

export class RoadsLayer {
  public readonly root = new THREE.Group();
  public readonly pickGroup = new THREE.Group();

  private roadMesh: THREE.Mesh | null = null;
  private pickMesh: THREE.Mesh | null = null;
  private pickFaceToEdgeId: string[] = [];
  private roadRanges: RoadVertexRange[] = [];
  private trafficPoints: THREE.Points | null = null;
  private particleRanges: ParticleRange[] = [];
  private roadEdges: GraphEdge[] = [];

  private readonly roadMat: THREE.ShaderMaterial;
  private readonly particleMat: THREE.ShaderMaterial;
  private readonly pickMat = new THREE.MeshBasicMaterial();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly sharedDisposables: Array<{ dispose: () => void }> = [];

  constructor(pixelRatio: number) {
    this.root.name = 'roads-layer';
    this.pickGroup.name = 'roads-pick-group';
    this.roadMat = createRoadPulseMaterial();
    this.particleMat = createBezierTrafficParticlesMaterial();
    this.particleMat.uniforms.uPixelRatio.value = pixelRatio;
    this.sharedDisposables.push(this.roadMat, this.particleMat, this.pickMat);
  }

  public setPixelRatio(pixelRatio: number): void {
    this.particleMat.uniforms.uPixelRatio.value = pixelRatio;
  }

  public setData(edges: ReadonlyArray<GraphEdge>, layout: AtlasLayout): void {
    this.clearDynamic();
    this.roadEdges = edges.filter((e) => e.kind === 'road' && Boolean(layout.edgeCurves[e.id]));
    if (this.roadEdges.length === 0) return;

    const visualChunks: Array<{ geometry: THREE.BufferGeometry; id: string }> = [];
    const pickChunks: Array<{ geometry: THREE.BufferGeometry; id: string }> = [];
    const tempChunkDisposables: THREE.BufferGeometry[] = [];

    for (const edge of this.roadEdges) {
      const curveDef = layout.edgeCurves[edge.id];
      const curve = buildBezierCurve(curveDef);
      const tNorm = clamp(edge.trafficScore / 100, 0.1, 1);
      const tubularSegs = edge.isCrossContinent ? 40 : edge.isCrossCountry ? 28 : 20;
      const radius = edge.isCrossContinent
        ? 0.22 + tNorm * 0.16
        : 0.15 + tNorm * 0.16;

      const visGeo = new THREE.TubeGeometry(curve, tubularSegs, radius, 6, false);
      const pGeo = new THREE.TubeGeometry(curve, Math.min(20, tubularSegs), 0.95, 5, false);
      visualChunks.push({ geometry: visGeo, id: edge.id });
      pickChunks.push({ geometry: pGeo, id: edge.id });
      tempChunkDisposables.push(visGeo, pGeo);
    }

    const mergedVis = mergeTubeGeometries(visualChunks);
    const mergedPick = mergeTubeGeometries(pickChunks);

    for (const g of tempChunkDisposables) g.dispose();

    const edgeById = new Map(this.roadEdges.map((e) => [e.id, e]));
    const vCount = mergedVis.geometry.getAttribute('position').count;
    const colors = new Float32Array(vCount * 3);
    const speeds = new Float32Array(vCount);
    const opacities = new Float32Array(vCount);
    const highlights = new Float32Array(vCount);
    const phases = new Float32Array(vCount);

    const rng = createSeededRng(7331);
    const cool = new THREE.Color('#38bdf8');
    const mid = new THREE.Color('#22d3ee');
    const fast = new THREE.Color('#6ee7b7');
    const hot = new THREE.Color('#fb923c');

    this.roadRanges = [];
    for (const range of mergedVis.chunkVertexRanges) {
      const edge = edgeById.get(range.id)!;
      const trafficNorm = clamp(edge.trafficScore / 100, 0, 1);
      const congNorm = clamp(edge.congestionScore / 100, 0, 1);
      const velocityBoost = clamp((edge.growthPct30d + 10) / 50, 0, 1);

      const baseColor = new THREE.Color();
      if (congNorm > 0.62) {
        baseColor.copy(mid).lerp(hot, clamp((congNorm - 0.5) * 1.8, 0, 1));
      } else if (velocityBoost > 0.58) {
        baseColor.copy(mid).lerp(fast, (velocityBoost - 0.5) * 1.6);
      } else {
        baseColor.copy(cool).lerp(mid, trafficNorm);
      }

      const speed = 0.22 + trafficNorm * 0.42 + velocityBoost * 0.32;
      const baseOpacity = edge.isCrossContinent ? 0.52 + trafficNorm * 0.25 : 0.44 + trafficNorm * 0.32;
      const phase = rng();

      for (let i = range.start; i < range.start + range.count; i++) {
        colors[i * 3] = baseColor.r;
        colors[i * 3 + 1] = baseColor.g;
        colors[i * 3 + 2] = baseColor.b;
        speeds[i] = speed;
        opacities[i] = baseOpacity;
        highlights[i] = 0;
        phases[i] = phase;
      }

      this.roadRanges.push({
        edgeId: edge.id,
        start: range.start,
        count: range.count,
        baseOpacity,
        baseColor: baseColor.clone(),
        baseSpeed: speed,
      });
    }

    mergedVis.geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    mergedVis.geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    mergedVis.geometry.setAttribute('aOpacity', new THREE.BufferAttribute(opacities, 1));
    mergedVis.geometry.setAttribute('aHighlight', new THREE.BufferAttribute(highlights, 1));
    mergedVis.geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this.roadMesh = new THREE.Mesh(mergedVis.geometry, this.roadMat);
    this.roadMesh.name = 'roads-merged';
    this.roadMesh.renderOrder = 5;
    this.root.add(this.roadMesh);

    this.pickMesh = new THREE.Mesh(mergedPick.geometry, this.pickMat);
    this.pickMesh.name = 'roads-pick-mesh';
    this.pickGroup.add(this.pickMesh);
    this.pickGroup.updateMatrixWorld(true);
    this.pickFaceToEdgeId = Array.from(
      mergedPick.faceToChunkIndex,
      (idx) => pickChunks[idx]?.id ?? ''
    );

    this.disposables.push(mergedVis.geometry, mergedPick.geometry);

    // Build GPU-animated Bezier Traffic particle system
    this.buildTrafficParticles(layout, rng);
  }

  private buildTrafficParticles(layout: AtlasLayout, rng: () => number): void {
    let totalParticles = 0;
    const perEdgeCount = this.roadEdges.map((edge) => {
      const count = 8 + Math.round(clamp(edge.trafficScore / 100, 0, 1) * 14);
      totalParticles += count;
      return count;
    });

    const positions = new Float32Array(totalParticles * 3);
    const aStart = new Float32Array(totalParticles * 3);
    const aControl1 = new Float32Array(totalParticles * 3);
    const aControl2 = new Float32Array(totalParticles * 3);
    const aEnd = new Float32Array(totalParticles * 3);
    const aPhase = new Float32Array(totalParticles);
    const aSpeed = new Float32Array(totalParticles);
    const aSize = new Float32Array(totalParticles);
    const aColor = new Float32Array(totalParticles * 3);
    const aOpacity = new Float32Array(totalParticles);

    const cool = new THREE.Color('#67e8f9');
    const emerald = new THREE.Color('#6ee7b7');
    const coral = new THREE.Color('#fb923c');

    this.particleRanges = [];
    let cursor = 0;

    this.roadEdges.forEach((edge, idx) => {
      const curve = layout.edgeCurves[edge.id];
      const count = perEdgeCount[idx];
      const trafficNorm = clamp(edge.trafficScore / 100, 0, 1);
      const congNorm = clamp(edge.congestionScore / 100, 0, 1);
      const velocityBoost = clamp((edge.growthPct30d + 10) / 50, 0, 1);

      const baseColor = new THREE.Color().copy(cool);
      if (congNorm > 0.6) {
        baseColor.lerp(coral, clamp((congNorm - 0.5) * 1.9, 0, 1));
      } else if (velocityBoost > 0.5) {
        baseColor.lerp(emerald, (velocityBoost - 0.45) * 1.4);
      }

      const speed = 0.09 + trafficNorm * 0.14 + velocityBoost * 0.14;
      const baseOpacity = 0.55 + trafficNorm * 0.4;

      for (let k = 0; k < count; k++) {
        const i = cursor + k;
        positions[i * 3] = curve.start.x;
        positions[i * 3 + 1] = curve.start.y;
        positions[i * 3 + 2] = curve.start.z;

        aStart[i * 3] = curve.start.x;
        aStart[i * 3 + 1] = curve.start.y;
        aStart[i * 3 + 2] = curve.start.z;

        aControl1[i * 3] = curve.control1.x;
        aControl1[i * 3 + 1] = curve.control1.y;
        aControl1[i * 3 + 2] = curve.control1.z;

        aControl2[i * 3] = curve.control2.x;
        aControl2[i * 3 + 1] = curve.control2.y;
        aControl2[i * 3 + 2] = curve.control2.z;

        aEnd[i * 3] = curve.end.x;
        aEnd[i * 3 + 1] = curve.end.y;
        aEnd[i * 3 + 2] = curve.end.z;

        aPhase[i] = k / count + rng() * (0.35 / count);
        aSpeed[i] = speed * (0.9 + rng() * 0.22);
        aSize[i] = (edge.isCrossContinent ? 4.4 : 3.4) + trafficNorm * 2.4;
        aColor[i * 3] = baseColor.r;
        aColor[i * 3 + 1] = baseColor.g;
        aColor[i * 3 + 2] = baseColor.b;
        aOpacity[i] = baseOpacity;
      }

      this.particleRanges.push({
        edgeId: edge.id,
        start: cursor,
        count,
        baseOpacity,
        baseColor: baseColor.clone(),
      });
      cursor += count;
    });

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    pGeo.setAttribute('aStart', new THREE.BufferAttribute(aStart, 3));
    pGeo.setAttribute('aControl1', new THREE.BufferAttribute(aControl1, 3));
    pGeo.setAttribute('aControl2', new THREE.BufferAttribute(aControl2, 3));
    pGeo.setAttribute('aEnd', new THREE.BufferAttribute(aEnd, 3));
    pGeo.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
    pGeo.setAttribute('aSpeed', new THREE.BufferAttribute(aSpeed, 1));
    pGeo.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
    pGeo.setAttribute('aColor', new THREE.BufferAttribute(aColor, 3));
    pGeo.setAttribute('aOpacity', new THREE.BufferAttribute(aOpacity, 1));
    // Broad bounding sphere so frustum culling never clips animated particles
    pGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 10, 0), 260);

    this.trafficPoints = new THREE.Points(pGeo, this.particleMat);
    this.trafficPoints.name = 'traffic-flow-particles';
    this.trafficPoints.frustumCulled = false;
    this.trafficPoints.renderOrder = 8;
    this.root.add(this.trafficPoints);
    this.disposables.push(pGeo);
  }

  public applyVisualState(
    filter: SceneFilterState,
    matchingNodeIds: ReadonlySet<string>,
    selectedNodeId: string | null,
    selectedEdgeId: string | null,
    hoveredEdgeId: string | null,
    highlightedPathEdgeSet: ReadonlySet<string>
  ): number {
    const showRoads = filter.layers.roads;
    const showTraffic = filter.layers.traffic;
    const hasPath = highlightedPathEdgeSet.size > 0;
    const pathColor = new THREE.Color('#fde047');
    const edgeById = new Map(this.roadEdges.map((e) => [e.id, e]));

    let visibleCount = 0;

    if (this.roadMesh) {
      this.roadMesh.visible = showRoads;
      const geo = this.roadMesh.geometry;
      const colorAttr = geo.getAttribute('aColor') as THREE.BufferAttribute;
      const opAttr = geo.getAttribute('aOpacity') as THREE.BufferAttribute;
      const hiAttr = geo.getAttribute('aHighlight') as THREE.BufferAttribute;

      for (const range of this.roadRanges) {
        const edge = edgeById.get(range.edgeId);
        if (!edge) continue;
        const endpointsMatch =
          matchingNodeIds.has(edge.sourceId) || matchingNodeIds.has(edge.targetId);
        const bothMatch =
          matchingNodeIds.has(edge.sourceId) && matchingNodeIds.has(edge.targetId);
        const onPath = highlightedPathEdgeSet.has(edge.id);
        const isSelectedEdge = edge.id === selectedEdgeId;
        const isHoveredEdge = edge.id === hoveredEdgeId;
        const touchesSelectedNode =
          selectedNodeId !== null &&
          (edge.sourceId === selectedNodeId || edge.targetId === selectedNodeId);

        let opacity = range.baseOpacity;
        let highlight = 0;
        let color = range.baseColor;

        if (onPath) {
          opacity = 1.0;
          highlight = 1.0;
          color = pathColor;
          visibleCount++;
        } else if (isSelectedEdge || isHoveredEdge) {
          opacity = 1.0;
          highlight = 0.95;
          visibleCount++;
        } else if (touchesSelectedNode) {
          opacity = Math.max(0.85, range.baseOpacity);
          highlight = 0.6;
          visibleCount++;
        } else if (hasPath) {
          opacity = 0.08;
        } else if (!endpointsMatch) {
          opacity = 0.06;
        } else if (!bothMatch) {
          opacity = range.baseOpacity * 0.35;
          visibleCount++;
        } else {
          visibleCount++;
        }

        for (let i = range.start; i < range.start + range.count; i++) {
          colorAttr.setXYZ(i, color.r, color.g, color.b);
          opAttr.setX(i, opacity);
          hiAttr.setX(i, highlight);
        }
      }

      colorAttr.needsUpdate = true;
      opAttr.needsUpdate = true;
      hiAttr.needsUpdate = true;
    }

    if (this.trafficPoints) {
      this.trafficPoints.visible = showTraffic;
      const geo = this.trafficPoints.geometry;
      const colorAttr = geo.getAttribute('aColor') as THREE.BufferAttribute;
      const opAttr = geo.getAttribute('aOpacity') as THREE.BufferAttribute;

      for (const range of this.particleRanges) {
        const edge = edgeById.get(range.edgeId);
        if (!edge) continue;
        const endpointsMatch =
          matchingNodeIds.has(edge.sourceId) && matchingNodeIds.has(edge.targetId);
        const onPath = highlightedPathEdgeSet.has(edge.id);
        const isSelectedEdge = edge.id === selectedEdgeId || edge.id === hoveredEdgeId;
        const touchesSelectedNode =
          selectedNodeId !== null &&
          (edge.sourceId === selectedNodeId || edge.targetId === selectedNodeId);

        let opacity = range.baseOpacity;
        let color = range.baseColor;
        if (onPath) {
          opacity = 1.0;
          color = pathColor;
        } else if (isSelectedEdge || touchesSelectedNode) {
          opacity = 0.98;
        } else if (hasPath || !endpointsMatch) {
          opacity = 0.04;
        }

        for (let i = range.start; i < range.start + range.count; i++) {
          colorAttr.setXYZ(i, color.r, color.g, color.b);
          opAttr.setX(i, opacity);
        }
      }

      colorAttr.needsUpdate = true;
      opAttr.needsUpdate = true;
    }

    return showRoads ? visibleCount : 0;
  }

  public getEdgeIdFromFaceIndex(faceIndex?: number | null): string | null {
    if (faceIndex == null || faceIndex < 0 || faceIndex >= this.pickFaceToEdgeId.length) {
      return null;
    }
    const id = this.pickFaceToEdgeId[faceIndex];
    return id ? id : null;
  }

  public getPickMesh(): THREE.Mesh | null {
    return this.pickMesh;
  }

  public update(timeSec: number): void {
    this.roadMat.uniforms.uTime.value = timeSec;
    this.particleMat.uniforms.uTime.value = timeSec;
  }

  private clearDynamic(): void {
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    while (this.pickGroup.children.length > 0) {
      this.pickGroup.remove(this.pickGroup.children[0]);
    }
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.roadMesh = null;
    this.pickMesh = null;
    this.pickFaceToEdgeId = [];
    this.roadRanges = [];
    this.trafficPoints = null;
    this.particleRanges = [];
    this.roadEdges = [];
  }

  public dispose(): void {
    this.clearDynamic();
    for (const d of this.sharedDisposables) d.dispose();
    this.sharedDisposables.length = 0;
  }
}
