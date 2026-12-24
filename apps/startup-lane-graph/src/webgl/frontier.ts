/**
 * Builds the elevated 3D Frontier Layer (Y = +18..+46):
 * - Translucent orbital lattice plane at Y = 18
 * - TRL 1 / 3 / 5 / 7 / 9 altitude reference rings
 * - Instanced crystalline faceted polyhedra scaled by breakthrough momentum,
 *   colored & glowing by TRL readiness, with orbital gyro rings
 * - Animated descending Frontier Bridge energy beams + photon particles
 *   connecting Frontier capabilities downward to target Cities & Bottlenecks.
 */

import * as THREE from 'three';
import {
  FRONTIER_Y_BASE,
  frontierElevationForTrl,
} from '../shared/layout.js';
import type { AtlasLayout, GraphEdge, GraphNode } from '../shared/types.js';
import type { SceneFilterState } from '../shared/webgl-contract.js';
import {
  buildBezierCurve,
  clamp,
  createSeededRng,
  getFrontierTrlColor,
  mergeTubeGeometries,
} from './geometry-utils.js';
import {
  createBezierTrafficParticlesMaterial,
  createFrontierBridgeMaterial,
  createFrontierCrystalMaterial,
  createFrontierPlaneMaterial,
} from './shaders.js';

interface BridgeRange {
  edgeId: string;
  start: number;
  count: number;
  baseOpacity: number;
  baseColor: THREE.Color;
}

export class FrontierLayer {
  public readonly root = new THREE.Group();
  public readonly pickGroup = new THREE.Group();
  public readonly pickableMeshes: THREE.Object3D[] = [];

  private readonly deckGroup = new THREE.Group();
  private readonly nodesGroup = new THREE.Group();
  private readonly bridgesGroup = new THREE.Group();

  private readonly planeMat: THREE.ShaderMaterial;
  private readonly crystalMat: THREE.ShaderMaterial;
  private readonly bridgeMat: THREE.ShaderMaterial;
  private readonly bridgeParticleMat: THREE.ShaderMaterial;
  private readonly pickMat = new THREE.MeshBasicMaterial();

  private crystalMesh: THREE.InstancedMesh | null = null;
  private orbitRingMesh: THREE.InstancedMesh | null = null;
  private bridgeMesh: THREE.Mesh | null = null;
  private bridgePickMesh: THREE.Mesh | null = null;
  private bridgeParticles: THREE.Points | null = null;

  private frontierNodes: GraphNode[] = [];
  private frontierNodeIds: string[] = [];
  private bridgeEdges: GraphEdge[] = [];
  private bridgeRanges: BridgeRange[] = [];
  private bridgeParticleRanges: BridgeRange[] = [];
  private pickFaceToEdgeId: string[] = [];

  private readonly baseScales: number[] = [];
  private readonly sharedDisposables: Array<{ dispose: () => void }> = [];
  private readonly dynamicDisposables: Array<{ dispose: () => void }> = [];

  private readonly tempMatrix = new THREE.Matrix4();
  private readonly tempPos = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempScale = new THREE.Vector3();
  private readonly tempColor = new THREE.Color();

  constructor(pixelRatio: number) {
    this.root.name = 'frontier-layer';
    this.deckGroup.name = 'frontier-orbital-deck';
    this.nodesGroup.name = 'frontier-crystal-nodes';
    this.bridgesGroup.name = 'frontier-bridges';
    this.pickGroup.name = 'frontier-bridges-pick-group';

    this.planeMat = createFrontierPlaneMaterial();
    this.crystalMat = createFrontierCrystalMaterial();
    this.bridgeMat = createFrontierBridgeMaterial();
    this.bridgeParticleMat = createBezierTrafficParticlesMaterial();
    this.bridgeParticleMat.uniforms.uPixelRatio.value = pixelRatio;

    this.sharedDisposables.push(
      this.planeMat,
      this.crystalMat,
      this.bridgeMat,
      this.bridgeParticleMat,
      this.pickMat
    );

    this.buildOrbitalDeck();
    this.root.add(this.deckGroup);
    this.root.add(this.nodesGroup);
    this.root.add(this.bridgesGroup);
  }

  private buildOrbitalDeck(): void {
    // Translucent orbital lattice disc at Y = 18
    const planeGeo = new THREE.PlaneGeometry(280, 280, 1, 1);
    const planeMesh = new THREE.Mesh(planeGeo, this.planeMat);
    planeMesh.rotation.x = -Math.PI / 2;
    planeMesh.position.y = FRONTIER_Y_BASE - 0.15;
    planeMesh.renderOrder = 3;
    this.deckGroup.add(planeMesh);
    this.sharedDisposables.push(planeGeo);

    // TRL 1 / 3 / 5 / 7 / 9 altitude reference rings
    const trlLevels = [1, 3, 5, 7, 9];
    for (const trl of trlLevels) {
      const y = frontierElevationForTrl(trl);
      const radius = trl === 1 ? 131.5 : 122 - (trl - 1) * 4.5;
      const ringGeo = new THREE.RingGeometry(radius - 0.44, radius + 0.44, 96);
      ringGeo.rotateX(-Math.PI / 2);
      const color = getFrontierTrlColor(trl);
      const ringMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: trl === 1 || trl === 9 ? 0.58 : 0.3,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = y;
      ring.name = `trl-ring-${trl}`;
      this.deckGroup.add(ring);
      this.sharedDisposables.push(ringGeo, ringMat);

      // Subtle dashed orbital arc accents at 4 cardinal angles
      const tickGeo = new THREE.BoxGeometry(0.65, 0.24, 5.2);
      const tickMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      for (let i = 0; i < 4; i++) {
        const angle = (i / 4) * Math.PI * 2;
        const tick = new THREE.Mesh(tickGeo, tickMat);
        tick.position.set(Math.sin(angle) * radius, y, Math.cos(angle) * radius);
        tick.rotation.y = angle;
        this.deckGroup.add(tick);
      }
      this.sharedDisposables.push(tickGeo, tickMat);
    }
  }

  public setPixelRatio(pixelRatio: number): void {
    this.bridgeParticleMat.uniforms.uPixelRatio.value = pixelRatio;
  }

  public setData(
    nodes: ReadonlyArray<GraphNode>,
    edges: ReadonlyArray<GraphEdge>,
    layout: AtlasLayout
  ): void {
    this.clearDynamic();

    this.frontierNodes = nodes.filter((n) => n.kind === 'frontier');
    this.bridgeEdges = edges.filter(
      (e) => e.kind === 'frontier_bridge' && Boolean(layout.edgeCurves[e.id])
    );

    if (this.frontierNodes.length > 0) {
      this.buildFrontierCrystals(this.frontierNodes, layout);
    }

    if (this.bridgeEdges.length > 0) {
      this.buildFrontierBridges(this.bridgeEdges, layout);
    }
  }

  private buildFrontierCrystals(nodes: GraphNode[], layout: AtlasLayout): void {
    const geo = new THREE.IcosahedronGeometry(1.55, 0);
    const count = nodes.length;
    const mesh = new THREE.InstancedMesh(geo, this.crystalMat, count);
    mesh.name = 'frontier-crystals';
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const ringGeo = new THREE.TorusGeometry(2.35, 0.08, 8, 28);
    ringGeo.rotateX(Math.PI / 2.6);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const orbitMesh = new THREE.InstancedMesh(ringGeo, ringMat, count);
    orbitMesh.name = 'frontier-gyro-rings';
    orbitMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const aColor = new Float32Array(count * 3);
    const aTrlNorm = new Float32Array(count);
    const aPhase = new Float32Array(count);
    const aHighlight = new Float32Array(count);
    const aOpacity = new Float32Array(count);

    this.frontierNodeIds = [];
    this.baseScales.length = 0;

    nodes.forEach((node, idx) => {
      const placement = layout.nodePositions[node.id];
      const pos = placement ? placement.position : { x: 0, y: FRONTIER_Y_BASE + 8, z: 0 };
      const momentumNorm = clamp(node.scores.momentum / 100, 0.1, 1);
      const scale = 1.0 + momentumNorm * 0.72;

      this.frontierNodeIds.push(node.id);
      this.baseScales.push(scale);

      this.tempPos.set(pos.x, pos.y, pos.z);
      this.tempQuat.identity();
      this.tempScale.setScalar(scale);
      this.tempMatrix.compose(this.tempPos, this.tempQuat, this.tempScale);
      mesh.setMatrixAt(idx, this.tempMatrix);
      orbitMesh.setMatrixAt(idx, this.tempMatrix);

      const c = getFrontierTrlColor(node.scores.trl);
      aColor[idx * 3] = c.r;
      aColor[idx * 3 + 1] = c.g;
      aColor[idx * 3 + 2] = c.b;
      aTrlNorm[idx] = clamp((node.scores.trl - 1) / 8, 0, 1);
      aPhase[idx] = (idx * 0.293) % 1;
      aHighlight[idx] = 0;
      aOpacity[idx] = 1;

      orbitMesh.setColorAt(idx, c);
    });

    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(aColor, 3));
    geo.setAttribute('aTrlNorm', new THREE.InstancedBufferAttribute(aTrlNorm, 1));
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(aPhase, 1));
    geo.setAttribute('aHighlight', new THREE.InstancedBufferAttribute(aHighlight, 1));
    geo.setAttribute('aOpacity', new THREE.InstancedBufferAttribute(aOpacity, 1));

    mesh.instanceMatrix.needsUpdate = true;
    orbitMesh.instanceMatrix.needsUpdate = true;
    if (orbitMesh.instanceColor) orbitMesh.instanceColor.needsUpdate = true;

    this.nodesGroup.add(mesh);
    this.nodesGroup.add(orbitMesh);
    this.pickableMeshes.push(mesh);
    this.crystalMesh = mesh;
    this.orbitRingMesh = orbitMesh;
    this.dynamicDisposables.push(geo, ringGeo, ringMat);
  }

  private buildFrontierBridges(edges: GraphEdge[], layout: AtlasLayout): void {
    const visualChunks: Array<{ geometry: THREE.BufferGeometry; id: string }> = [];
    const pickChunks: Array<{ geometry: THREE.BufferGeometry; id: string }> = [];
    const tempGeos: THREE.BufferGeometry[] = [];

    for (const edge of edges) {
      const curve = buildBezierCurve(layout.edgeCurves[edge.id]);
      const strength = clamp(edge.catalystStrength ?? edge.trafficScore / 100, 0.2, 1);
      const visGeo = new THREE.TubeGeometry(curve, 24, 0.16 + strength * 0.16, 5, false);
      const pGeo = new THREE.TubeGeometry(curve, 14, 0.85, 5, false);
      visualChunks.push({ geometry: visGeo, id: edge.id });
      pickChunks.push({ geometry: pGeo, id: edge.id });
      tempGeos.push(visGeo, pGeo);
    }

    const mergedVis = mergeTubeGeometries(visualChunks);
    const mergedPick = mergeTubeGeometries(pickChunks);
    for (const g of tempGeos) g.dispose();

    const edgeById = new Map(edges.map((e) => [e.id, e]));
    const rng = createSeededRng(9091);
    const vCount = mergedVis.geometry.getAttribute('position').count;
    const colors = new Float32Array(vCount * 3);
    const speeds = new Float32Array(vCount);
    const opacities = new Float32Array(vCount);
    const highlights = new Float32Array(vCount);
    const phases = new Float32Array(vCount);

    const violet = new THREE.Color('#818cf8');
    const cyan = new THREE.Color('#22d3ee');

    this.bridgeRanges = [];
    for (const range of mergedVis.chunkVertexRanges) {
      const edge = edgeById.get(range.id)!;
      const strength = clamp(edge.catalystStrength ?? 0.5, 0.15, 1);
      const baseColor = new THREE.Color().copy(violet).lerp(cyan, strength);
      const baseOpacity = 0.44 + strength * 0.38;
      const speed = 0.22 + strength * 0.34;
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

      this.bridgeRanges.push({
        edgeId: edge.id,
        start: range.start,
        count: range.count,
        baseOpacity,
        baseColor: baseColor.clone(),
      });
    }

    mergedVis.geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    mergedVis.geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    mergedVis.geometry.setAttribute('aOpacity', new THREE.BufferAttribute(opacities, 1));
    mergedVis.geometry.setAttribute('aHighlight', new THREE.BufferAttribute(highlights, 1));
    mergedVis.geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this.bridgeMesh = new THREE.Mesh(mergedVis.geometry, this.bridgeMat);
    this.bridgeMesh.name = 'frontier-bridge-beams';
    this.bridgeMesh.renderOrder = 4;
    this.bridgesGroup.add(this.bridgeMesh);

    this.bridgePickMesh = new THREE.Mesh(mergedPick.geometry, this.pickMat);
    this.bridgePickMesh.name = 'frontier-bridges-pick-mesh';
    this.pickGroup.add(this.bridgePickMesh);
    this.pickGroup.updateMatrixWorld(true);
    this.pickFaceToEdgeId = Array.from(
      mergedPick.faceToChunkIndex,
      (idx) => pickChunks[idx]?.id ?? ''
    );
    this.dynamicDisposables.push(mergedVis.geometry, mergedPick.geometry);

    // Descending photon particles along bridge beams
    const particlesPerBridge = 6;
    const total = edges.length * particlesPerBridge;
    const positions = new Float32Array(total * 3);
    const aStart = new Float32Array(total * 3);
    const aControl1 = new Float32Array(total * 3);
    const aControl2 = new Float32Array(total * 3);
    const aEnd = new Float32Array(total * 3);
    const aPhase = new Float32Array(total);
    const aSpeed = new Float32Array(total);
    const aSize = new Float32Array(total);
    const aColor = new Float32Array(total * 3);
    const aOpacity = new Float32Array(total);

    this.bridgeParticleRanges = [];
    let cursor = 0;

    edges.forEach((edge) => {
      const curve = layout.edgeCurves[edge.id];
      const strength = clamp(edge.catalystStrength ?? 0.5, 0.15, 1);
      const baseColor = new THREE.Color().copy(violet).lerp(cyan, 0.35 + strength * 0.65);
      const baseOpacity = 0.45 + strength * 0.42;

      for (let k = 0; k < particlesPerBridge; k++) {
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

        aPhase[i] = k / particlesPerBridge + rng() * 0.1;
        aSpeed[i] = 0.11 + strength * 0.12;
        aSize[i] = 3.2 + strength * 2.1;
        aColor[i * 3] = baseColor.r;
        aColor[i * 3 + 1] = baseColor.g;
        aColor[i * 3 + 2] = baseColor.b;
        aOpacity[i] = baseOpacity;
      }

      this.bridgeParticleRanges.push({
        edgeId: edge.id,
        start: cursor,
        count: particlesPerBridge,
        baseOpacity,
        baseColor: baseColor.clone(),
      });
      cursor += particlesPerBridge;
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
    pGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 22, 0), 260);

    this.bridgeParticles = new THREE.Points(pGeo, this.bridgeParticleMat);
    this.bridgeParticles.name = 'frontier-bridge-photons';
    this.bridgeParticles.frustumCulled = false;
    this.bridgeParticles.renderOrder = 8;
    this.bridgesGroup.add(this.bridgeParticles);
    this.dynamicDisposables.push(pGeo);
  }

  public applyVisualState(
    filter: SceneFilterState,
    matchingNodeIds: ReadonlySet<string>,
    selectedNodeId: string | null,
    hoveredNodeId: string | null,
    selectedEdgeId: string | null,
    hoveredEdgeId: string | null,
    highlightedPathNodeSet: ReadonlySet<string>,
    highlightedPathEdgeSet: ReadonlySet<string>,
    layout: AtlasLayout
  ): number {
    const showFrontier = filter.layers.frontier;
    const showBridges = filter.layers.bridges;
    const hasPath = highlightedPathNodeSet.size > 0 || highlightedPathEdgeSet.size > 0;
    const gold = new THREE.Color('#fde047');

    this.deckGroup.visible = showFrontier;
    this.nodesGroup.visible = showFrontier;
    this.bridgesGroup.visible = showBridges;

    let visibleFrontierCount = 0;

    if (showFrontier && this.crystalMesh && this.orbitRingMesh) {
      const geo = this.crystalMesh.geometry;
      const opAttr = geo.getAttribute('aOpacity') as THREE.InstancedBufferAttribute;
      const hiAttr = geo.getAttribute('aHighlight') as THREE.InstancedBufferAttribute;

      this.frontierNodes.forEach((node, idx) => {
        const placement = layout.nodePositions[node.id];
        if (!placement) return;
        const isSelected = node.id === selectedNodeId;
        const isHovered = node.id === hoveredNodeId;
        const onPath = highlightedPathNodeSet.has(node.id);
        const isMatch = matchingNodeIds.has(node.id);
        const dimmed = (!isMatch || (hasPath && !onPath)) && !isSelected && !isHovered;

        const scaleMult = isSelected ? 1.48 : isHovered ? 1.25 : onPath ? 1.28 : dimmed ? 0.72 : 1;
        this.tempPos.set(placement.position.x, placement.position.y, placement.position.z);
        this.tempQuat.identity();
        this.tempScale.setScalar(this.baseScales[idx] * scaleMult);
        this.tempMatrix.compose(this.tempPos, this.tempQuat, this.tempScale);
        this.crystalMesh!.setMatrixAt(idx, this.tempMatrix);
        this.orbitRingMesh!.setMatrixAt(idx, this.tempMatrix);

        opAttr.setX(idx, dimmed ? 0.16 : 1.0);
        hiAttr.setX(idx, isSelected ? 1.0 : onPath ? 0.95 : isHovered ? 0.75 : 0);

        const c = onPath ? gold : getFrontierTrlColor(node.scores.trl);
        this.tempColor.copy(c).multiplyScalar(dimmed ? 0.25 : 1.0);
        this.orbitRingMesh!.setColorAt(idx, this.tempColor);

        if (!dimmed) visibleFrontierCount++;
      });

      this.crystalMesh.instanceMatrix.needsUpdate = true;
      this.orbitRingMesh.instanceMatrix.needsUpdate = true;
      if (this.orbitRingMesh.instanceColor) this.orbitRingMesh.instanceColor.needsUpdate = true;
      opAttr.needsUpdate = true;
      hiAttr.needsUpdate = true;
    }

    if (showBridges && this.bridgeMesh) {
      const edgeById = new Map(this.bridgeEdges.map((e) => [e.id, e]));
      const geo = this.bridgeMesh.geometry;
      const colorAttr = geo.getAttribute('aColor') as THREE.BufferAttribute;
      const opAttr = geo.getAttribute('aOpacity') as THREE.BufferAttribute;
      const hiAttr = geo.getAttribute('aHighlight') as THREE.BufferAttribute;

      for (const range of this.bridgeRanges) {
        const edge = edgeById.get(range.edgeId);
        if (!edge) continue;
        const onPath = highlightedPathEdgeSet.has(edge.id);
        const touchesSelected =
          selectedNodeId !== null &&
          (edge.sourceId === selectedNodeId || edge.targetId === selectedNodeId);
        const isEdgeActive = edge.id === selectedEdgeId || edge.id === hoveredEdgeId;
        const matches =
          matchingNodeIds.has(edge.sourceId) || matchingNodeIds.has(edge.targetId);

        let opacity = range.baseOpacity;
        let highlight = 0;
        let color = range.baseColor;

        if (onPath) {
          opacity = 1.0;
          highlight = 1.0;
          color = gold;
        } else if (touchesSelected || isEdgeActive) {
          opacity = 0.96;
          highlight = 0.85;
        } else if (hasPath || !matches) {
          opacity = 0.05;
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

    if (showBridges && this.bridgeParticles) {
      const edgeById = new Map(this.bridgeEdges.map((e) => [e.id, e]));
      const geo = this.bridgeParticles.geometry;
      const colorAttr = geo.getAttribute('aColor') as THREE.BufferAttribute;
      const opAttr = geo.getAttribute('aOpacity') as THREE.BufferAttribute;

      for (const range of this.bridgeParticleRanges) {
        const edge = edgeById.get(range.edgeId);
        if (!edge) continue;
        const onPath = highlightedPathEdgeSet.has(edge.id);
        const touchesSelected =
          selectedNodeId !== null &&
          (edge.sourceId === selectedNodeId || edge.targetId === selectedNodeId);
        const isEdgeActive = edge.id === selectedEdgeId || edge.id === hoveredEdgeId;
        const matches =
          matchingNodeIds.has(edge.sourceId) || matchingNodeIds.has(edge.targetId);

        let opacity = range.baseOpacity;
        let color = range.baseColor;
        if (onPath) {
          opacity = 1.0;
          color = gold;
        } else if (touchesSelected || isEdgeActive) {
          opacity = 0.98;
        } else if (hasPath || !matches) {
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

    return visibleFrontierCount;
  }

  public getNodeIdFromHit(object: THREE.Object3D, instanceId?: number): string | null {
    if (object !== this.crystalMesh || instanceId === undefined || instanceId < 0) return null;
    return this.frontierNodeIds[instanceId] ?? null;
  }

  public getEdgeIdFromFaceIndex(faceIndex?: number | null): string | null {
    if (faceIndex == null || faceIndex < 0 || faceIndex >= this.pickFaceToEdgeId.length) {
      return null;
    }
    const id = this.pickFaceToEdgeId[faceIndex];
    return id ? id : null;
  }

  public getBridgePickMesh(): THREE.Mesh | null {
    return this.bridgePickMesh;
  }

  public update(timeSec: number): void {
    this.planeMat.uniforms.uTime.value = timeSec;
    this.crystalMat.uniforms.uTime.value = timeSec;
    this.bridgeMat.uniforms.uTime.value = timeSec;
    this.bridgeParticleMat.uniforms.uTime.value = timeSec;
  }

  private clearDynamic(): void {
    while (this.nodesGroup.children.length > 0) {
      this.nodesGroup.remove(this.nodesGroup.children[0]);
    }
    while (this.bridgesGroup.children.length > 0) {
      this.bridgesGroup.remove(this.bridgesGroup.children[0]);
    }
    while (this.pickGroup.children.length > 0) {
      this.pickGroup.remove(this.pickGroup.children[0]);
    }
    for (const d of this.dynamicDisposables) d.dispose();
    this.dynamicDisposables.length = 0;
    this.pickableMeshes.length = 0;
    this.crystalMesh = null;
    this.orbitRingMesh = null;
    this.bridgeMesh = null;
    this.bridgePickMesh = null;
    this.bridgeParticles = null;
    this.frontierNodes = [];
    this.frontierNodeIds = [];
    this.bridgeEdges = [];
    this.bridgeRanges = [];
    this.bridgeParticleRanges = [];
    this.pickFaceToEdgeId = [];
  }

  public dispose(): void {
    this.clearDynamic();
    for (const d of this.sharedDisposables) d.dispose();
    this.sharedDisposables.length = 0;
  }
}
