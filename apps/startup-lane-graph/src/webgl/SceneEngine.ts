/**
 * Main Three.js WebGL scene controller implementing StartupLaneSceneController
 * for @cmp/startup-lane-graph (REQ-SLG-06).
 */

import * as THREE from 'three';
import {
  DEFAULT_SCENE_FILTER_STATE,
  type CameraPreset,
  type HoverPayload,
  type ProjectedLabel,
  type SceneCallbacks,
  type SceneDebugStats,
  type SceneFilterState,
  type SlgDebugHandle,
  type StartupLaneSceneController,
} from '../shared/webgl-contract.js';
import type { AtlasLayout, GraphEdge, GraphNode, GraphSnapshot } from '../shared/types.js';
import { CameraRig, computeBottleneckCentroid } from './camera.js';
import { FrontierLayer } from './frontier.js';
import {
  projectAndCullLabels,
  projectPointWithMatrixElements,
  type LabelCandidateInput,
} from './label-projector.js';
import { NodesLayer } from './nodes.js';
import { RoadsLayer } from './roads.js';
import { createReticleRingMaterial } from './shaders.js';
import { TerritoriesLayer } from './territories.js';

const CLICK_DRAG_THRESHOLD_PX = 6;
const HOVER_THROTTLE_MS = 34;
const LABELS_THROTTLE_MS = 85;
const STATS_THROTTLE_MS = 480;

export class StartupLaneSceneEngine implements StartupLaneSceneController {
  private readonly container: HTMLElement;
  private readonly callbacks: SceneCallbacks;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer | null = null;
  private readonly webglBackend: 'webgl2' | 'webgl1' | 'unavailable' = 'unavailable';

  private readonly cameraRig: CameraRig;
  private readonly territoriesLayer: TerritoriesLayer;
  private readonly nodesLayer: NodesLayer;
  private readonly roadsLayer: RoadsLayer;
  private readonly frontierLayer: FrontierLayer;

  private readonly selectionReticle: THREE.Mesh;
  private readonly selectionReticleMat: THREE.ShaderMaterial;
  private readonly hoverReticle: THREE.Mesh;
  private readonly hoverReticleMat: THREE.ShaderMaterial;
  private readonly reticleGeo: THREE.PlaneGeometry;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly tempVec3 = new THREE.Vector3();
  private readonly viewProjMatrix = new THREE.Matrix4();

  private snapshot: GraphSnapshot | null = null;
  private layout: AtlasLayout | null = null;
  private nodeById = new Map<string, GraphNode>();
  private edgeById = new Map<string, GraphEdge>();
  private filter: SceneFilterState = {
    ...DEFAULT_SCENE_FILTER_STATE,
    layers: { ...DEFAULT_SCENE_FILTER_STATE.layers },
  };
  private matchingNodeIds = new Set<string>();
  private selectedNodeId: string | null = null;
  private selectedEdgeId: string | null = null;
  private hoveredNodeId: string | null = null;
  private hoveredEdgeId: string | null = null;
  private highlightedPathNodeIds: string[] = [];
  private highlightedPathEdgeIds: string[] = [];
  private highlightedPathNodeSet = new Set<string>();
  private highlightedPathEdgeSet = new Set<string>();

  private visibleNodesCount = 0;
  private visibleRoadsCount = 0;
  private visibleFrontierCount = 0;

  private width = 1280;
  private height = 720;
  private pixelRatio = 1;
  private rafId: number | null = null;
  private disposed = false;
  private contextLost = false;
  private visualDirty = true;
  private labelsDirty = true;

  private startTimeMs = performance.now();
  private lastFrameMs = performance.now();
  private lastHoverMs = 0;
  private lastLabelsEmitMs = 0;
  private lastStatsEmitMs = 0;
  private fpsEma = 60;

  private resizeObserver: ResizeObserver | null = null;
  private debugHandle: SlgDebugHandle | null = null;
  private pointerDownButton = -1;
  private lastHoverKey = '';

  constructor(container: HTMLElement, callbacks: SceneCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.width = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    this.height = Math.max(1, container.clientHeight || window.innerHeight || 720);
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    this.scene.background = new THREE.Color('#070b14');
    this.scene.fog = new THREE.FogExp2('#070b14', 0.0014);

    this.camera = new THREE.PerspectiveCamera(46, this.width / this.height, 1, 1500);

    // Balanced studio lighting for faceted hub geometry & Frontier highlights
    const hemi = new THREE.HemisphereLight('#a5c8ff', '#102038', 1.35);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#e0f2fe', 1.55);
    keyLight.position.set(140, 220, 160);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#818cf8', 0.85);
    rimLight.position.set(-160, 90, -140);
    this.scene.add(rimLight);

    this.territoriesLayer = new TerritoriesLayer(this.pixelRatio);
    this.nodesLayer = new NodesLayer();
    this.roadsLayer = new RoadsLayer(this.pixelRatio);
    this.frontierLayer = new FrontierLayer(this.pixelRatio);

    this.scene.add(this.territoriesLayer.root);
    this.scene.add(this.nodesLayer.root);
    this.scene.add(this.roadsLayer.root);
    this.scene.add(this.frontierLayer.root);

    // Animated targeting reticles for selection and hover
    this.reticleGeo = new THREE.PlaneGeometry(1, 1);
    this.reticleGeo.rotateX(-Math.PI / 2);

    this.selectionReticleMat = createReticleRingMaterial('#fde047');
    this.selectionReticle = new THREE.Mesh(this.reticleGeo, this.selectionReticleMat);
    this.selectionReticle.visible = false;
    this.selectionReticle.renderOrder = 10;
    this.scene.add(this.selectionReticle);

    this.hoverReticleMat = createReticleRingMaterial('#67e8f9');
    this.hoverReticle = new THREE.Mesh(this.reticleGeo, this.hoverReticleMat);
    this.hoverReticle.visible = false;
    this.hoverReticle.renderOrder = 9;
    this.scene.add(this.hoverReticle);

    // Initialize WebGLRenderer with safe fallback if unavailable
    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(this.pixelRatio);
      renderer.setSize(this.width, this.height, false);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.setClearColor('#070b14', 1);

      const canvas = renderer.domElement;
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      canvas.setAttribute('aria-label', 'Interactive 3D Startup Lane Atlas and Frontier Layer');
      canvas.dataset.slgCanvas = 'true';

      canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
      canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
      canvas.addEventListener('pointerdown', this.handlePointerDown);
      canvas.addEventListener('pointermove', this.handlePointerMove);
      canvas.addEventListener('pointerup', this.handlePointerUp);
      canvas.addEventListener('pointerleave', this.handlePointerLeave);

      this.container.appendChild(canvas);
      this.renderer = renderer;
      this.webglBackend = renderer.capabilities.isWebGL2 ? 'webgl2' : 'webgl1';
    } catch {
      this.renderer = null;
      this.webglBackend = 'unavailable';
    }

    const inputEl = this.renderer ? this.renderer.domElement : this.container;
    this.cameraRig = new CameraRig(inputEl, {
      onInteract: () => {
        this.labelsDirty = true;
      },
    });
    this.syncCameraFromRig();

    // Observe container resize
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (rect && rect.width > 0 && rect.height > 0) {
          this.resize(rect.width, rect.height);
        }
      });
      this.resizeObserver.observe(this.container);
    }

    this.installDebugHandle();
    this.startLoop();
  }

  public setData(snapshot: GraphSnapshot, layout: AtlasLayout): void {
    if (this.disposed) return;
    this.snapshot = snapshot;
    this.layout = layout;
    this.nodeById = new Map(snapshot.nodes.map((n) => [n.id, n]));
    this.edgeById = new Map(snapshot.edges.map((e) => [e.id, e]));

    this.territoriesLayer.setData(layout);
    this.nodesLayer.setData(snapshot.nodes, layout);
    this.roadsLayer.setData(snapshot.edges, layout);
    this.frontierLayer.setData(snapshot.nodes, snapshot.edges, layout);

    // Clear stale selection if removed by new snapshot
    if (this.selectedNodeId && !this.nodeById.has(this.selectedNodeId)) {
      this.selectedNodeId = null;
    }
    if (this.selectedEdgeId && !this.edgeById.has(this.selectedEdgeId)) {
      this.selectedEdgeId = null;
    }

    this.visualDirty = true;
    this.labelsDirty = true;
    this.recomputeVisualState();
    this.emitLabels(true);
    this.emitStats(true);
  }

  public setFilter(filter: SceneFilterState): void {
    if (this.disposed) return;
    const prevNodePath = this.filter.highlightedPathNodeIds;
    const prevEdgePath = this.filter.highlightedPathEdgeIds;
    const pathNodesChanged =
      prevNodePath.length !== filter.highlightedPathNodeIds.length ||
      prevNodePath.some((id, idx) => id !== filter.highlightedPathNodeIds[idx]);
    const pathEdgesChanged =
      prevEdgePath.length !== filter.highlightedPathEdgeIds.length ||
      prevEdgePath.some((id, idx) => id !== filter.highlightedPathEdgeIds[idx]);

    this.filter = {
      ...filter,
      continentIds: [...filter.continentIds],
      searchMatchIds: filter.searchMatchIds ? [...filter.searchMatchIds] : null,
      highlightedPathNodeIds: [...filter.highlightedPathNodeIds],
      highlightedPathEdgeIds: [...filter.highlightedPathEdgeIds],
      layers: { ...filter.layers },
    };

    if (pathNodesChanged || pathEdgesChanged) {
      this.highlightedPathNodeIds = [...filter.highlightedPathNodeIds];
      this.highlightedPathEdgeIds = [...filter.highlightedPathEdgeIds];
      this.highlightedPathNodeSet = new Set(this.highlightedPathNodeIds);
      this.highlightedPathEdgeSet = new Set(this.highlightedPathEdgeIds);
    }

    this.visualDirty = true;
    this.labelsDirty = true;
    this.recomputeVisualState();
    this.emitLabels(true);
    this.emitStats(true);
  }

  public setSelectedNode(nodeId: string | null): void {
    if (this.disposed) return;
    const valid = nodeId && this.nodeById.has(nodeId) ? nodeId : null;
    this.selectedNodeId = valid;
    if (valid !== null) {
      this.selectedEdgeId = null;
    }
    this.visualDirty = true;
    this.labelsDirty = true;
    this.recomputeVisualState();
    this.emitLabels(true);
    this.emitStats(true);
  }

  public setHighlightedPath(nodeIds: string[], edgeIds: string[]): void {
    if (this.disposed) return;
    this.highlightedPathNodeIds = [...nodeIds];
    this.highlightedPathEdgeIds = [...edgeIds];
    this.highlightedPathNodeSet = new Set(nodeIds);
    this.highlightedPathEdgeSet = new Set(edgeIds);
    this.visualDirty = true;
    this.labelsDirty = true;
    this.recomputeVisualState();
    this.emitLabels(true);
    this.emitStats(true);
  }

  public setCameraPreset(preset: CameraPreset, instant = false): void {
    if (this.disposed) return;
    const centroid =
      preset === 'bottlenecks' && this.snapshot
        ? computeBottleneckCentroid(this.snapshot.nodes, this.layout)
        : undefined;
    this.cameraRig.setPreset(preset, instant, this.layout?.bounds, centroid);
    this.syncCameraFromRig();
    this.labelsDirty = true;
    this.emitLabels(true);
    this.emitStats(true);
  }

  public focusNode(nodeId: string, instant = false): void {
    if (this.disposed || !this.layout) return;
    const node = this.nodeById.get(nodeId);
    const placement = this.layout.nodePositions[nodeId];
    if (!placement) return;
    this.cameraRig.flyToNode(placement.position, node?.kind, instant);
    this.syncCameraFromRig();
    this.labelsDirty = true;
    this.emitLabels(true);
    this.emitStats(true);
  }

  public resize(width: number, height: number): void {
    if (this.disposed) return;
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height) return;

    this.width = w;
    this.height = h;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();

    if (this.renderer) {
      this.renderer.setPixelRatio(this.pixelRatio);
      this.renderer.setSize(this.width, this.height, false);
    }
    this.territoriesLayer.setPixelRatio(this.pixelRatio);
    this.roadsLayer.setPixelRatio(this.pixelRatio);
    this.frontierLayer.setPixelRatio(this.pixelRatio);

    this.labelsDirty = true;
    this.emitLabels(true);
  }

  public getCameraPreset(): CameraPreset {
    return this.cameraRig.preset;
  }

  public projectNodeToScreen(
    nodeId: string
  ): { x: number; y: number; visible: boolean } | null {
    if (!this.layout) return null;
    const placement = this.layout.nodePositions[nodeId];
    if (!placement) return null;

    this.camera.updateMatrixWorld(true);
    this.viewProjMatrix.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    const proj = projectPointWithMatrixElements(
      placement.position,
      this.viewProjMatrix.elements,
      this.width,
      this.height
    );
    const inside =
      proj.inFront &&
      proj.x >= 0 &&
      proj.x <= this.width &&
      proj.y >= 0 &&
      proj.y <= this.height;

    return {
      x: Math.round(proj.x * 10) / 10,
      y: Math.round(proj.y * 10) / 10,
      visible: inside,
    };
  }

  public getStats(): SceneDebugStats {
    const pos = this.cameraRig.getCameraPosition();
    return {
      fps: Math.round(this.fpsEma * 10) / 10,
      drawCalls: this.renderer ? this.renderer.info.render.calls : 0,
      triangles: this.renderer ? this.renderer.info.render.triangles : 0,
      visibleNodes: this.visibleNodesCount,
      visibleRoads: this.visibleRoadsCount,
      visibleFrontier: this.visibleFrontierCount,
      cameraPreset: this.cameraRig.preset,
      cameraPosition: {
        x: Math.round(pos.x * 100) / 100,
        y: Math.round(pos.y * 100) / 100,
        z: Math.round(pos.z * 100) / 100,
      },
      cameraTarget: {
        x: Math.round(this.cameraRig.current.target.x * 100) / 100,
        y: Math.round(this.cameraRig.current.target.y * 100) / 100,
        z: Math.round(this.cameraRig.current.target.z * 100) / 100,
      },
      webglBackend: this.webglBackend,
      contextLost: this.contextLost,
      selectedNodeId: this.selectedNodeId,
    };
  }

  private recomputeVisualState(): void {
    if (!this.snapshot || !this.layout) return;

    const continentSet =
      this.filter.continentIds.length > 0 ? new Set(this.filter.continentIds) : null;
    const searchSet =
      this.filter.searchMatchIds !== null ? new Set(this.filter.searchMatchIds) : null;

    this.matchingNodeIds.clear();
    let visNodes = 0;

    for (const node of this.snapshot.nodes) {
      if (continentSet && !continentSet.has(node.continentId)) continue;
      if (searchSet && !searchSet.has(node.id)) continue;
      if (
        this.filter.freshnessFilter !== 'all' &&
        node.freshness !== this.filter.freshnessFilter
      ) {
        continue;
      }

      if (node.kind === 'frontier') {
        if (node.scores.trl < this.filter.minTrl || node.scores.trl > this.filter.maxTrl) {
          continue;
        }
      } else if (node.kind === 'city') {
        if (node.scores.bottleneck.score < this.filter.minBottleneck) continue;
        if (
          this.filter.showOnlyCriticalOrHigh &&
          node.scores.bottleneck.severity !== 'critical' &&
          node.scores.bottleneck.severity !== 'high'
        ) {
          continue;
        }
      } else if (this.filter.showOnlyCriticalOrHigh) {
        // Keep structural continents/countries slightly visible when their score matches
        if (node.scores.bottleneck.score < Math.max(50, this.filter.minBottleneck)) {
          continue;
        }
      }

      this.matchingNodeIds.add(node.id);
      if (
        (node.kind === 'continent' && this.filter.layers.continents) ||
        (node.kind === 'country' && this.filter.layers.countries) ||
        (node.kind === 'city' && this.filter.layers.cities) ||
        (node.kind === 'frontier' && this.filter.layers.frontier)
      ) {
        visNodes++;
      }
    }

    const selectedNode = this.selectedNodeId ? (this.nodeById.get(this.selectedNodeId) ?? null) : null;

    this.territoriesLayer.applyVisualState(
      this.filter,
      selectedNode,
      this.hoveredNodeId,
      this.highlightedPathNodeSet
    );
    this.nodesLayer.applyVisualState(
      this.filter,
      this.matchingNodeIds,
      this.selectedNodeId,
      this.hoveredNodeId,
      this.highlightedPathNodeSet,
      this.layout
    );
    this.visibleRoadsCount = this.roadsLayer.applyVisualState(
      this.filter,
      this.matchingNodeIds,
      this.selectedNodeId,
      this.selectedEdgeId,
      this.hoveredEdgeId,
      this.highlightedPathEdgeSet
    );
    this.visibleFrontierCount = this.frontierLayer.applyVisualState(
      this.filter,
      this.matchingNodeIds,
      this.selectedNodeId,
      this.hoveredNodeId,
      this.selectedEdgeId,
      this.hoveredEdgeId,
      this.highlightedPathNodeSet,
      this.highlightedPathEdgeSet,
      this.layout
    );
    this.visibleNodesCount = visNodes;

    this.updateReticles();
    this.visualDirty = false;
  }

  private updateReticles(): void {
    if (!this.layout) {
      this.selectionReticle.visible = false;
      this.hoverReticle.visible = false;
      return;
    }

    if (this.selectedNodeId) {
      const p = this.layout.nodePositions[this.selectedNodeId];
      const n = this.nodeById.get(this.selectedNodeId);
      if (p) {
        const s = (n?.kind === 'continent' ? 8.5 : n?.kind === 'country' ? 5.6 : 4.2);
        this.selectionReticle.position.set(p.position.x, p.position.y + 0.08, p.position.z);
        this.selectionReticle.scale.set(s, 1, s);
        this.selectionReticle.visible = true;
      } else {
        this.selectionReticle.visible = false;
      }
    } else {
      this.selectionReticle.visible = false;
    }

    if (this.hoveredNodeId && this.hoveredNodeId !== this.selectedNodeId) {
      const p = this.layout.nodePositions[this.hoveredNodeId];
      const n = this.nodeById.get(this.hoveredNodeId);
      if (p) {
        const s = (n?.kind === 'continent' ? 7.6 : n?.kind === 'country' ? 5.0 : 3.6);
        this.hoverReticle.position.set(p.position.x, p.position.y + 0.06, p.position.z);
        this.hoverReticle.scale.set(s, 1, s);
        this.hoverReticle.visible = true;
      } else {
        this.hoverReticle.visible = false;
      }
    } else {
      this.hoverReticle.visible = false;
    }
  }

  private syncCameraFromRig(): void {
    const pos = this.cameraRig.getCameraPosition();
    const tgt = this.cameraRig.current.target;
    this.camera.position.set(pos.x, pos.y, pos.z);
    this.camera.lookAt(tgt.x, tgt.y, tgt.z);
    this.camera.updateMatrixWorld(true);
  }

  private pickAtClientPoint(
    clientX: number,
    clientY: number
  ): { nodeId?: string; edgeId?: string; screenX: number; screenY: number } | null {
    if (!this.renderer || !this.snapshot) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const screenX = clientX - rect.left;
    const screenY = clientY - rect.top;
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.pointerNdc.x = (screenX / rect.width) * 2 - 1;
    this.pointerNdc.y = -(screenY / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    // 1. Check elevated Frontier nodes first
    if (this.filter.layers.frontier && this.frontierLayer.pickableMeshes.length > 0) {
      const frontierHits = this.raycaster.intersectObjects(
        this.frontierLayer.pickableMeshes,
        false
      );
      if (frontierHits.length > 0) {
        const hit = frontierHits[0];
        const nodeId = this.frontierLayer.getNodeIdFromHit(hit.object, hit.instanceId);
        if (nodeId) return { nodeId, screenX, screenY };
      }
    }

    // 2. Check Continent / Country / City hubs
    if (this.nodesLayer.pickableMeshes.length > 0) {
      const hubTargets = this.nodesLayer.pickableMeshes.filter((m) => m.visible);
      const nodeHits = this.raycaster.intersectObjects(hubTargets, false);
      if (nodeHits.length > 0) {
        const hit = nodeHits[0];
        const nodeId = this.nodesLayer.getNodeIdFromHit(hit.object, hit.instanceId);
        if (nodeId) return { nodeId, screenX, screenY };
      }
    }

    // 3. Check Frontier Bridge pick tubes
    if (this.filter.layers.bridges) {
      const bridgePick = this.frontierLayer.getBridgePickMesh();
      if (bridgePick) {
        const bridgeHits = this.raycaster.intersectObject(bridgePick, false);
        if (bridgeHits.length > 0) {
          const edgeId = this.frontierLayer.getEdgeIdFromFaceIndex(bridgeHits[0].faceIndex);
          if (edgeId) return { edgeId, screenX, screenY };
        }
      }
    }

    // 4. Check Road pick tubes
    if (this.filter.layers.roads) {
      const roadPick = this.roadsLayer.getPickMesh();
      if (roadPick) {
        const roadHits = this.raycaster.intersectObject(roadPick, false);
        if (roadHits.length > 0) {
          const edgeId = this.roadsLayer.getEdgeIdFromFaceIndex(roadHits[0].faceIndex);
          if (edgeId) return { edgeId, screenX, screenY };
        }
      }
    }

    return null;
  }

  private buildHoverPayload(
    hit: { nodeId?: string; edgeId?: string; screenX: number; screenY: number } | null
  ): HoverPayload | null {
    if (!hit) return null;
    if (hit.nodeId) {
      const node = this.nodeById.get(hit.nodeId);
      if (!node) return null;
      const cont = this.nodeById.get(node.continentId);
      return {
        targetType: 'node',
        nodeId: node.id,
        name: node.name,
        kind: node.kind,
        color: node.color,
        continentName: cont ? cont.shortName : node.continentId,
        bottleneckScore: node.scores.bottleneck.score,
        severity: node.scores.bottleneck.severity,
        trl: node.scores.trl,
        demandIndex: node.scores.demandIndex,
        supplyIndex: node.scores.supplyIndex,
        screenX: Math.round(hit.screenX),
        screenY: Math.round(hit.screenY),
      };
    }
    if (hit.edgeId) {
      const edge = this.edgeById.get(hit.edgeId);
      if (!edge) return null;
      const src = this.nodeById.get(edge.sourceId);
      const dst = this.nodeById.get(edge.targetId);
      return {
        targetType: 'edge',
        edgeId: edge.id,
        name: edge.name,
        kind: edge.kind,
        sourceName: src ? src.shortName : edge.sourceId,
        targetName: dst ? dst.shortName : edge.targetId,
        trafficScore: edge.trafficScore,
        growthPct30d: edge.growthPct30d,
        congestionScore: edge.congestionScore,
        screenX: Math.round(hit.screenX),
        screenY: Math.round(hit.screenY),
      };
    }
    return null;
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    this.pointerDownButton = e.button;
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (this.disposed || this.cameraRig.isPointerDown()) return;
    const now = performance.now();
    if (now - this.lastHoverMs < HOVER_THROTTLE_MS) return;
    this.lastHoverMs = now;

    const hit = this.pickAtClientPoint(e.clientX, e.clientY);
    const nextNodeId = hit?.nodeId ?? null;
    const nextEdgeId = hit?.edgeId ?? null;

    if (nextNodeId !== this.hoveredNodeId || nextEdgeId !== this.hoveredEdgeId) {
      this.hoveredNodeId = nextNodeId;
      this.hoveredEdgeId = nextEdgeId;
      this.visualDirty = true;
      this.labelsDirty = true;
      if (this.renderer) {
        this.renderer.domElement.style.cursor = nextNodeId || nextEdgeId ? 'pointer' : 'grab';
      }
    }

    const payload = this.buildHoverPayload(hit);
    const key = payload
      ? `${payload.targetType}:${payload.targetType === 'node' ? payload.nodeId : payload.edgeId}:${Math.round(payload.screenX / 6)}:${Math.round(payload.screenY / 6)}`
      : 'none';
    if (key !== this.lastHoverKey) {
      this.lastHoverKey = key;
      this.callbacks.onHover?.(payload);
    }
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (this.disposed) return;
    const wasPrimary = this.pointerDownButton === 0 && e.button === 0;
    this.pointerDownButton = -1;
    if (!wasPrimary) return;

    if (this.cameraRig.getTotalDragDistance() >= CLICK_DRAG_THRESHOLD_PX) {
      return;
    }

    const hit = this.pickAtClientPoint(e.clientX, e.clientY);
    if (hit?.nodeId) {
      this.selectedNodeId = hit.nodeId;
      this.selectedEdgeId = null;
      this.visualDirty = true;
      this.labelsDirty = true;
      this.recomputeVisualState();
      this.callbacks.onSelectNode?.(hit.nodeId);
      this.emitLabels(true);
      this.emitStats(true);
    } else if (hit?.edgeId) {
      this.selectedEdgeId = hit.edgeId;
      this.selectedNodeId = null;
      this.visualDirty = true;
      this.labelsDirty = true;
      this.recomputeVisualState();
      this.callbacks.onSelectEdge?.(hit.edgeId);
      this.emitLabels(true);
      this.emitStats(true);
    } else if (this.selectedNodeId !== null || this.selectedEdgeId !== null) {
      this.selectedNodeId = null;
      this.selectedEdgeId = null;
      this.visualDirty = true;
      this.labelsDirty = true;
      this.recomputeVisualState();
      this.callbacks.onSelectNode?.(null);
      this.emitLabels(true);
      this.emitStats(true);
    }
  };

  private readonly handlePointerLeave = (): void => {
    if (this.hoveredNodeId !== null || this.hoveredEdgeId !== null) {
      this.hoveredNodeId = null;
      this.hoveredEdgeId = null;
      this.visualDirty = true;
      this.labelsDirty = true;
    }
    if (this.lastHoverKey !== 'none') {
      this.lastHoverKey = 'none';
      this.callbacks.onHover?.(null);
    }
  };

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.callbacks.onContextLost?.();
    this.emitStats(true);
  };

  private readonly handleContextRestored = (): void => {
    this.contextLost = false;
    this.visualDirty = true;
    this.labelsDirty = true;
    this.callbacks.onContextRestored?.();
    this.emitStats(true);
    if (!this.disposed && this.rafId === null) {
      this.lastFrameMs = performance.now();
      this.startLoop();
    }
  };

  private emitLabels(force = false): void {
    if (!this.callbacks.onLabelsProjected || !this.snapshot || !this.layout) return;
    const now = performance.now();
    if (!force && now - this.lastLabelsEmitMs < LABELS_THROTTLE_MS) return;
    this.lastLabelsEmitMs = now;
    this.labelsDirty = false;

    if (!this.filter.layers.labels) {
      this.callbacks.onLabelsProjected([]);
      return;
    }

    this.camera.updateMatrixWorld(true);
    this.viewProjMatrix.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    const elements = this.viewProjMatrix.elements;
    const candidates: LabelCandidateInput[] = [];

    for (const node of this.snapshot.nodes) {
      const layerVisible =
        (node.kind === 'continent' && this.filter.layers.continents) ||
        (node.kind === 'country' && this.filter.layers.countries) ||
        (node.kind === 'city' && this.filter.layers.cities) ||
        (node.kind === 'frontier' && this.filter.layers.frontier);
      if (!layerVisible) continue;

      const placement = this.layout.nodePositions[node.id];
      if (!placement) continue;

      this.tempVec3.set(
        placement.position.x,
        placement.position.y + placement.labelOffsetY * 0.72,
        placement.position.z
      );
      const proj = projectPointWithMatrixElements(
        this.tempVec3,
        elements,
        this.width,
        this.height
      );

      candidates.push({
        nodeId: node.id,
        name: node.name,
        shortName: node.shortName,
        kind: node.kind,
        color: node.color,
        bottleneckScore: node.scores.bottleneck.score,
        trl: node.scores.trl,
        screenX: proj.x,
        screenY: proj.y,
        inFront: proj.inFront,
        isSelected: node.id === this.selectedNodeId,
        isHovered: node.id === this.hoveredNodeId,
        isOnHighlightedPath: this.highlightedPathNodeSet.has(node.id),
        isFilteredOut: !this.matchingNodeIds.has(node.id),
      });
    }

    const projected: ProjectedLabel[] = projectAndCullLabels(
      candidates,
      this.width,
      this.height,
      this.cameraRig.current.distance,
      { preset: this.cameraRig.preset }
    );
    this.callbacks.onLabelsProjected(projected);
  }

  private emitStats(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastStatsEmitMs < STATS_THROTTLE_MS) return;
    this.lastStatsEmitMs = now;
    this.callbacks.onStats?.(this.getStats());
  }

  private startLoop(): void {
    if (this.disposed || this.contextLost) return;
    const tick = (nowMs: number): void => {
      if (this.disposed || this.contextLost) {
        this.rafId = null;
        return;
      }

      const dtSec = Math.max(0.001, Math.min(0.1, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
      const instFps = Math.min(120, 1 / dtSec);
      this.fpsEma = this.fpsEma * 0.9 + instFps * 0.1;

      const timeSec = (nowMs - this.startTimeMs) / 1000;

      const cameraMoved = this.cameraRig.step(dtSec);
      if (cameraMoved) {
        this.syncCameraFromRig();
        this.labelsDirty = true;
      }

      if (this.visualDirty) {
        this.recomputeVisualState();
      }

      // Advance GPU shader clocks (zero vertex array uploads)
      this.territoriesLayer.update(timeSec);
      this.nodesLayer.update(timeSec);
      this.roadsLayer.update(timeSec);
      this.frontierLayer.update(timeSec);
      this.selectionReticleMat.uniforms.uTime.value = timeSec;
      this.hoverReticleMat.uniforms.uTime.value = timeSec;

      if (this.renderer) {
        this.renderer.render(this.scene, this.camera);
      }

      if (this.labelsDirty) {
        this.emitLabels(false);
      }
      this.emitStats(false);

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private installDebugHandle(): void {
    if (typeof window === 'undefined') return;
    const handle: SlgDebugHandle = {
      getStats: () => this.getStats(),
      setCameraPreset: (preset, instant) => {
        this.setCameraPreset(preset, instant);
      },
      focusNode: (nodeId, instant) => {
        this.focusNode(nodeId, instant);
      },
      selectNode: (nodeId) => {
        this.setSelectedNode(nodeId);
        this.callbacks.onSelectNode?.(nodeId);
      },
      listNodeIds: () => (this.snapshot ? this.snapshot.nodes.map((n) => n.id) : []),
      getProjectedNode: (nodeId) => this.projectNodeToScreen(nodeId),
      forceContextLoss: () => {
        if (!this.renderer) return;
        const gl = this.renderer.getContext();
        const ext = gl.getExtension('WEBGL_lose_context');
        ext?.loseContext();
      },
    };
    this.debugHandle = handle;
    window.__SLG_DEBUG__ = handle;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.cameraRig.dispose();

    if (this.renderer) {
      const canvas = this.renderer.domElement;
      canvas.removeEventListener('webglcontextlost', this.handleContextLost);
      canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
      canvas.removeEventListener('pointerdown', this.handlePointerDown);
      canvas.removeEventListener('pointermove', this.handlePointerMove);
      canvas.removeEventListener('pointerup', this.handlePointerUp);
      canvas.removeEventListener('pointerleave', this.handlePointerLeave);
      canvas.remove();
      this.renderer.dispose();
    }

    this.territoriesLayer.dispose();
    this.nodesLayer.dispose();
    this.roadsLayer.dispose();
    this.frontierLayer.dispose();
    this.reticleGeo.dispose();
    this.selectionReticleMat.dispose();
    this.hoverReticleMat.dispose();

    if (typeof window !== 'undefined' && window.__SLG_DEBUG__ === this.debugHandle) {
      delete window.__SLG_DEBUG__;
    }
    this.debugHandle = null;
  }
}
