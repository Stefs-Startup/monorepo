/**
 * Builds InstancedMesh hubs for Continents, Countries, and Cities plus pulsing
 * Bottleneck congestion shockwave rings and vertical warning beacon spires.
 * Maintains instanceId -> nodeId lookup tables for fast raycast picking.
 */

import * as THREE from 'three';
import type { AtlasLayout, GraphNode } from '../shared/types.js';
import type { SceneFilterState } from '../shared/webgl-contract.js';
import { getBottleneckHeatHex } from './geometry-utils.js';
import {
  createBottleneckBeaconPillarMaterial,
  createBottleneckRingMaterial,
} from './shaders.js';

interface HubMeshGroup {
  mesh: THREE.InstancedMesh;
  capMesh: THREE.InstancedMesh | null;
  nodeIds: string[];
  nodes: GraphNode[];
  baseScales: number[];
}

export interface NodePickResult {
  nodeId: string;
}

export class NodesLayer {
  public readonly root = new THREE.Group();
  public readonly pickableMeshes: THREE.Object3D[] = [];

  private continentHubs: HubMeshGroup | null = null;
  private countryHubs: HubMeshGroup | null = null;
  private cityHubs: HubMeshGroup | null = null;

  private bottleneckRings: THREE.InstancedMesh | null = null;
  private bottleneckPillars: THREE.InstancedMesh | null = null;
  private bottleneckNodes: GraphNode[] = [];
  private ringMat: THREE.ShaderMaterial;
  private pillarMat: THREE.ShaderMaterial;

  private readonly meshToNodeIds = new Map<THREE.Object3D, string[]>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly sharedDisposables: Array<{ dispose: () => void }> = [];

  private readonly tempMatrix = new THREE.Matrix4();
  private readonly tempPos = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempScale = new THREE.Vector3();
  private readonly tempColor = new THREE.Color();

  constructor() {
    this.root.name = 'nodes-layer';
    this.ringMat = createBottleneckRingMaterial();
    this.pillarMat = createBottleneckBeaconPillarMaterial();
    this.sharedDisposables.push(this.ringMat, this.pillarMat);
  }

  public setData(nodes: ReadonlyArray<GraphNode>, layout: AtlasLayout): void {
    this.clearDynamic();

    const continents = nodes.filter((n) => n.kind === 'continent');
    const countries = nodes.filter((n) => n.kind === 'country');
    const cities = nodes.filter((n) => n.kind === 'city');

    // 1. Continents: stepped hexagonal compass beacons
    this.continentHubs = this.buildHubGroup(
      'continent-hubs',
      continents,
      layout,
      () => {
        const g = new THREE.CylinderGeometry(1.75, 2.35, 1.15, 6);
        g.translate(0, 0.55, 0);
        return g;
      },
      () => {
        const g = new THREE.TorusGeometry(2.65, 0.14, 10, 24);
        g.rotateX(Math.PI / 2);
        g.translate(0, 0.55, 0);
        return g;
      },
      (n, p) => {
        const demandScale = 0.88 + (n.scores.demandIndex / 100) * 0.34;
        return Math.max(0.85, (p.radius / 2.6) * demandScale);
      },
      0.55,
      0.8
    );

    // 2. Countries: crisp octagonal medallions
    this.countryHubs = this.buildHubGroup(
      'country-hubs',
      countries,
      layout,
      () => {
        const g = new THREE.CylinderGeometry(1.15, 1.48, 0.85, 8);
        g.translate(0, 0.42, 0);
        return g;
      },
      () => {
        const g = new THREE.TorusGeometry(1.78, 0.09, 8, 20);
        g.rotateX(Math.PI / 2);
        g.translate(0, 0.45, 0);
        return g;
      },
      (n, p) => {
        const scale = 0.85 + (n.scores.demandIndex / 100) * 0.28;
        return Math.max(0.72, (p.radius / 1.8) * scale);
      },
      0.45,
      0.65
    );

    // 3. Cities: luminous faceted hub spheres atop thin glowing plinths
    this.cityHubs = this.buildHubGroup(
      'city-hubs',
      cities,
      layout,
      () => {
        const g = new THREE.SphereGeometry(0.95, 16, 12);
        return g;
      },
      () => {
        const g = new THREE.CylinderGeometry(0.45, 0.72, 0.8, 10);
        g.translate(0, -0.55, 0);
        return g;
      },
      (n, p) => {
        const scoreBoost = 0.82 + (n.scores.bottleneck.score / 100) * 0.55;
        return Math.max(0.65, p.radius * 0.88 * scoreBoost);
      },
      0.7,
      0.32
    );

    // 4. Pulsing Bottleneck shockwave rings + vertical warning spires
    this.bottleneckNodes = nodes.filter(
      (n) => (n.kind === 'city' || n.kind === 'country') && n.scores.bottleneck.score >= 38
    );
    this.buildBottleneckBeacons(this.bottleneckNodes, layout);
  }

  private buildHubGroup(
    name: string,
    groupNodes: GraphNode[],
    layout: AtlasLayout,
    geometryFactory: () => THREE.BufferGeometry,
    capFactory: () => THREE.BufferGeometry,
    scaleFn: (node: GraphNode, placement: AtlasLayout['nodePositions'][string]) => number,
    metalness: number,
    roughness: number
  ): HubMeshGroup | null {
    if (groupNodes.length === 0) return null;

    const geo = geometryFactory();
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness,
      metalness,
      emissive: new THREE.Color('#0c1f33'),
      emissiveIntensity: 0.75,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, groupNodes.length);
    mesh.name = name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const capGeo = capFactory();
    const capMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
    });
    const capMesh = new THREE.InstancedMesh(capGeo, capMat, groupNodes.length);
    capMesh.name = `${name}-ring`;
    capMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const nodeIds: string[] = [];
    const baseScales: number[] = [];

    groupNodes.forEach((node, idx) => {
      const placement = layout.nodePositions[node.id];
      const pos = placement ? placement.position : { x: 0, y: 0.5, z: 0 };
      const baseScale = placement ? scaleFn(node, placement) : 1;
      nodeIds.push(node.id);
      baseScales.push(baseScale);

      this.tempPos.set(pos.x, pos.y, pos.z);
      this.tempQuat.identity();
      this.tempScale.setScalar(baseScale);
      this.tempMatrix.compose(this.tempPos, this.tempQuat, this.tempScale);
      mesh.setMatrixAt(idx, this.tempMatrix);
      capMesh.setMatrixAt(idx, this.tempMatrix);

      this.tempColor.set(node.color);
      mesh.setColorAt(idx, this.tempColor);
      capMesh.setColorAt(idx, this.tempColor.clone().lerp(new THREE.Color('#ffffff'), 0.35));
    });

    mesh.instanceMatrix.needsUpdate = true;
    capMesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;

    this.root.add(mesh);
    this.root.add(capMesh);
    this.pickableMeshes.push(mesh);
    this.meshToNodeIds.set(mesh, nodeIds);
    this.disposables.push(geo, mat, capGeo, capMat);

    return { mesh, capMesh, nodeIds, nodes: groupNodes, baseScales };
  }

  private buildBottleneckBeacons(nodes: GraphNode[], layout: AtlasLayout): void {
    if (nodes.length === 0) return;

    const ringGeo = new THREE.PlaneGeometry(1, 1);
    ringGeo.rotateX(-Math.PI / 2);
    const pillarGeo = new THREE.CylinderGeometry(0.18, 0.95, 1, 16, 1, true);
    pillarGeo.translate(0, 0.5, 0);

    const ringMesh = new THREE.InstancedMesh(ringGeo, this.ringMat, nodes.length);
    ringMesh.name = 'bottleneck-shockwave-rings';
    ringMesh.renderOrder = 6;

    const pillarMesh = new THREE.InstancedMesh(pillarGeo, this.pillarMat, nodes.length);
    pillarMesh.name = 'bottleneck-beacon-pillars';
    pillarMesh.renderOrder = 7;

    const rPhase = new Float32Array(nodes.length);
    const rIntensity = new Float32Array(nodes.length);
    const rColor = new Float32Array(nodes.length * 3);
    const rVisible = new Float32Array(nodes.length);

    const pPhase = new Float32Array(nodes.length);
    const pIntensity = new Float32Array(nodes.length);
    const pColor = new Float32Array(nodes.length * 3);
    const pVisible = new Float32Array(nodes.length);

    nodes.forEach((node, idx) => {
      const placement = layout.nodePositions[node.id];
      const pos = placement ? placement.position : { x: 0, y: 0.4, z: 0 };
      const score = node.scores.bottleneck.score;
      const intensity = Math.max(0.1, Math.min(1, (score - 35) / 65));
      const colorHex = getBottleneckHeatHex(score);
      this.tempColor.setHex(colorHex);

      // Expanding ring radius scales with severity
      const ringSize =
        node.kind === 'country'
          ? 7.2 + intensity * 4.5
          : 5.0 + intensity * 6.5;

      this.tempPos.set(pos.x, Math.max(0.32, pos.y - 0.1), pos.z);
      this.tempQuat.identity();
      this.tempScale.set(ringSize, 1, ringSize);
      this.tempMatrix.compose(this.tempPos, this.tempQuat, this.tempScale);
      ringMesh.setMatrixAt(idx, this.tempMatrix);

      rPhase[idx] = (idx * 0.371) % 1;
      rIntensity[idx] = intensity;
      rColor[idx * 3] = this.tempColor.r;
      rColor[idx * 3 + 1] = this.tempColor.g;
      rColor[idx * 3 + 2] = this.tempColor.b;
      rVisible[idx] = score >= 48 ? 1 : 0.45;

      // Vertical warning spire only for high / critical bottlenecks (>= 58)
      const pillarHeight = score >= 58 ? 4.5 + intensity * 12.5 : 0.01;
      const pillarRadius = score >= 58 ? 1.0 + intensity * 0.9 : 0.01;
      this.tempPos.set(pos.x, pos.y, pos.z);
      this.tempScale.set(pillarRadius, pillarHeight, pillarRadius);
      this.tempMatrix.compose(this.tempPos, this.tempQuat, this.tempScale);
      pillarMesh.setMatrixAt(idx, this.tempMatrix);

      pPhase[idx] = (idx * 0.618) % 1;
      pIntensity[idx] = intensity;
      pColor[idx * 3] = this.tempColor.r;
      pColor[idx * 3 + 1] = this.tempColor.g;
      pColor[idx * 3 + 2] = this.tempColor.b;
      pVisible[idx] = score >= 58 ? 1 : 0;
    });

    ringGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(rPhase, 1));
    ringGeo.setAttribute('aIntensity', new THREE.InstancedBufferAttribute(rIntensity, 1));
    ringGeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(rColor, 3));
    ringGeo.setAttribute('aVisible', new THREE.InstancedBufferAttribute(rVisible, 1));

    pillarGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(pPhase, 1));
    pillarGeo.setAttribute('aIntensity', new THREE.InstancedBufferAttribute(pIntensity, 1));
    pillarGeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(pColor, 3));
    pillarGeo.setAttribute('aVisible', new THREE.InstancedBufferAttribute(pVisible, 1));

    ringMesh.instanceMatrix.needsUpdate = true;
    pillarMesh.instanceMatrix.needsUpdate = true;

    this.root.add(ringMesh);
    this.root.add(pillarMesh);
    this.bottleneckRings = ringMesh;
    this.bottleneckPillars = pillarMesh;
    this.disposables.push(ringGeo, pillarGeo);
  }

  public applyVisualState(
    filter: SceneFilterState,
    matchingNodeIds: ReadonlySet<string>,
    selectedNodeId: string | null,
    hoveredNodeId: string | null,
    highlightedPathSet: ReadonlySet<string>,
    layout: AtlasLayout
  ): void {
    const hasPath = highlightedPathSet.size > 0;
    const dimColor = new THREE.Color('#1f2d42');
    const white = new THREE.Color('#ffffff');
    const gold = new THREE.Color('#fde047');

    const updateGroup = (group: HubMeshGroup | null, visible: boolean): void => {
      if (!group) return;
      group.mesh.visible = visible;
      if (group.capMesh) group.capMesh.visible = visible;
      if (!visible) return;

      group.nodes.forEach((node, idx) => {
        const placement = layout.nodePositions[node.id];
        if (!placement) return;
        const isSelected = node.id === selectedNodeId;
        const isHovered = node.id === hoveredNodeId;
        const onPath = highlightedPathSet.has(node.id);
        const isMatch = matchingNodeIds.has(node.id);
        const dimmed = (!isMatch || (hasPath && !onPath)) && !isSelected && !isHovered;

        const scaleMult = isSelected
          ? 1.48
          : isHovered
            ? 1.28
            : onPath
              ? 1.26
              : dimmed
                ? 0.78
                : 1.0;

        this.tempPos.set(placement.position.x, placement.position.y, placement.position.z);
        this.tempQuat.identity();
        this.tempScale.setScalar(group.baseScales[idx] * scaleMult);
        this.tempMatrix.compose(this.tempPos, this.tempQuat, this.tempScale);
        group.mesh.setMatrixAt(idx, this.tempMatrix);
        if (group.capMesh) group.capMesh.setMatrixAt(idx, this.tempMatrix);

        if (dimmed) {
          this.tempColor.set(node.color).lerp(dimColor, 0.78);
        } else if (isSelected) {
          this.tempColor.set(node.color).lerp(white, 0.58);
        } else if (onPath) {
          this.tempColor.set(node.color).lerp(gold, 0.52);
        } else if (isHovered) {
          this.tempColor.set(node.color).lerp(white, 0.35);
        } else {
          this.tempColor.set(node.color);
          if (node.kind === 'city' && node.scores.bottleneck.score >= 76) {
            this.tempColor.lerp(new THREE.Color(getBottleneckHeatHex(node.scores.bottleneck.score)), 0.42);
          }
        }
        group.mesh.setColorAt(idx, this.tempColor);
        if (group.capMesh) {
          group.capMesh.setColorAt(
            idx,
            dimmed
              ? dimColor
              : this.tempColor.clone().lerp(white, isSelected || onPath ? 0.5 : 0.25)
          );
        }
      });

      group.mesh.instanceMatrix.needsUpdate = true;
      if (group.mesh.instanceColor) group.mesh.instanceColor.needsUpdate = true;
      if (group.capMesh) {
        group.capMesh.instanceMatrix.needsUpdate = true;
        if (group.capMesh.instanceColor) group.capMesh.instanceColor.needsUpdate = true;
      }
    };

    updateGroup(this.continentHubs, filter.layers.continents);
    updateGroup(this.countryHubs, filter.layers.countries);
    updateGroup(this.cityHubs, filter.layers.cities);

    // Update Bottleneck shockwave ring & spire visibility attributes
    const showBottlenecks = filter.layers.bottlenecks;
    if (this.bottleneckRings) {
      this.bottleneckRings.visible = showBottlenecks;
      const visAttr = this.bottleneckRings.geometry.getAttribute(
        'aVisible'
      ) as THREE.InstancedBufferAttribute | undefined;
      if (visAttr) {
        this.bottleneckNodes.forEach((node, idx) => {
          const isMatch = matchingNodeIds.has(node.id);
          const isSelected = node.id === selectedNodeId;
          const onPath = highlightedPathSet.has(node.id);
          const baseVis = node.scores.bottleneck.score >= 48 ? 1.0 : 0.45;
          const active = (isMatch && (!hasPath || onPath)) || isSelected;
          visAttr.setX(idx, active ? (isSelected ? 1.25 : baseVis) : 0.08);
        });
        visAttr.needsUpdate = true;
      }
    }

    if (this.bottleneckPillars) {
      this.bottleneckPillars.visible = showBottlenecks;
      const visAttr = this.bottleneckPillars.geometry.getAttribute(
        'aVisible'
      ) as THREE.InstancedBufferAttribute | undefined;
      if (visAttr) {
        this.bottleneckNodes.forEach((node, idx) => {
          if (node.scores.bottleneck.score < 58) {
            visAttr.setX(idx, 0);
            return;
          }
          const isMatch = matchingNodeIds.has(node.id);
          const isSelected = node.id === selectedNodeId;
          const onPath = highlightedPathSet.has(node.id);
          visAttr.setX(
            idx,
            (isMatch && (!hasPath || onPath)) || isSelected ? (isSelected ? 1.2 : 0.95) : 0.0
          );
        });
        visAttr.needsUpdate = true;
      }
    }
  }

  public getNodeIdFromHit(object: THREE.Object3D, instanceId?: number): string | null {
    if (instanceId === undefined || instanceId < 0) return null;
    const ids = this.meshToNodeIds.get(object);
    if (!ids || instanceId >= ids.length) return null;
    return ids[instanceId] ?? null;
  }

  public update(timeSec: number): void {
    this.ringMat.uniforms.uTime.value = timeSec;
    this.pillarMat.uniforms.uTime.value = timeSec;
  }

  private clearDynamic(): void {
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.pickableMeshes.length = 0;
    this.meshToNodeIds.clear();
    this.continentHubs = null;
    this.countryHubs = null;
    this.cityHubs = null;
    this.bottleneckRings = null;
    this.bottleneckPillars = null;
    this.bottleneckNodes = [];
  }

  public dispose(): void {
    this.clearDynamic();
    for (const d of this.sharedDisposables) {
      d.dispose();
    }
    this.sharedDisposables.length = 0;
  }
}
