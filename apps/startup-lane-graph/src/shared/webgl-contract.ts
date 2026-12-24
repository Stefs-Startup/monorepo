/**
 * Frozen WebGL renderer, camera preset, layer visibility, and debug-handle
 * contracts for @cmp/startup-lane-graph (REQ-SLG-06, REQ-SLG-08).
 *
 * Zero Three.js imports: keeps shared layer pure across Vite, Vitest, and Node.
 */

import type {
  AtlasLayout,
  BottleneckSeverity,
  EdgeKind,
  GraphSnapshot,
  NodeKind,
  ProvenanceStatus,
} from './types.js';

export type CameraPreset = 'atlas' | 'frontier3d' | 'bottlenecks' | 'topdown';

export interface LayerVisibility {
  continents: boolean;
  countries: boolean;
  cities: boolean;
  roads: boolean;
  traffic: boolean;
  bottlenecks: boolean;
  frontier: boolean;
  bridges: boolean;
  labels: boolean;
}

export const DEFAULT_LAYER_VISIBILITY: LayerVisibility = {
  continents: true,
  countries: true,
  cities: true,
  roads: true,
  traffic: true,
  bottlenecks: true,
  frontier: true,
  bridges: true,
  labels: true,
};

export interface SceneFilterState {
  continentIds: string[];
  minBottleneck: number;
  minTrl: number;
  maxTrl: number;
  showOnlyCriticalOrHigh: boolean;
  searchMatchIds: string[] | null;
  highlightedPathNodeIds: string[];
  highlightedPathEdgeIds: string[];
  freshnessFilter: 'all' | ProvenanceStatus;
  layers: LayerVisibility;
}

export const DEFAULT_SCENE_FILTER_STATE: SceneFilterState = {
  continentIds: [],
  minBottleneck: 0,
  minTrl: 1,
  maxTrl: 9,
  showOnlyCriticalOrHigh: false,
  searchMatchIds: null,
  highlightedPathNodeIds: [],
  highlightedPathEdgeIds: [],
  freshnessFilter: 'all',
  layers: DEFAULT_LAYER_VISIBILITY,
};

export interface ProjectedLabel {
  nodeId: string;
  name: string;
  shortName: string;
  kind: NodeKind;
  x: number;
  y: number;
  visible: boolean;
  priority: number;
  color: string;
  bottleneckScore: number;
  trl: number;
  opacity: number;
}

export interface NodeHoverPayload {
  targetType: 'node';
  nodeId: string;
  name: string;
  kind: NodeKind;
  color: string;
  continentName: string;
  bottleneckScore: number;
  severity: BottleneckSeverity;
  trl: number;
  demandIndex: number;
  supplyIndex: number;
  screenX: number;
  screenY: number;
}

export interface EdgeHoverPayload {
  targetType: 'edge';
  edgeId: string;
  name: string;
  kind: EdgeKind;
  sourceName: string;
  targetName: string;
  trafficScore: number;
  growthPct30d: number;
  congestionScore: number;
  screenX: number;
  screenY: number;
}

export type HoverPayload = NodeHoverPayload | EdgeHoverPayload;

export interface SceneDebugStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  visibleNodes: number;
  visibleRoads: number;
  visibleFrontier: number;
  cameraPreset: CameraPreset;
  cameraPosition: { x: number; y: number; z: number };
  cameraTarget: { x: number; y: number; z: number };
  webglBackend: 'webgl2' | 'webgl1' | 'unavailable';
  contextLost: boolean;
  selectedNodeId: string | null;
}

export interface SceneCallbacks {
  onSelectNode?: (nodeId: string | null) => void;
  onSelectEdge?: (edgeId: string | null) => void;
  onHover?: (payload: HoverPayload | null) => void;
  onLabelsProjected?: (labels: ProjectedLabel[]) => void;
  onStats?: (stats: SceneDebugStats) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

export interface StartupLaneSceneController {
  setData(snapshot: GraphSnapshot, layout: AtlasLayout): void;
  setFilter(filter: SceneFilterState): void;
  setSelectedNode(nodeId: string | null): void;
  setHighlightedPath(nodeIds: string[], edgeIds: string[]): void;
  setCameraPreset(preset: CameraPreset, instant?: boolean): void;
  focusNode(nodeId: string, instant?: boolean): void;
  resize(width: number, height: number): void;
  getStats(): SceneDebugStats;
  getCameraPreset(): CameraPreset;
  projectNodeToScreen(
    nodeId: string
  ): { x: number; y: number; visible: boolean } | null;
  dispose(): void;
}

export type CreateStartupLaneSceneFn = (
  container: HTMLElement,
  callbacks?: SceneCallbacks
) => StartupLaneSceneController;

export interface SlgDebugHandle {
  getStats: () => SceneDebugStats;
  setCameraPreset: (preset: CameraPreset, instant?: boolean) => void;
  focusNode: (nodeId: string, instant?: boolean) => void;
  selectNode: (nodeId: string | null) => void;
  listNodeIds: () => string[];
  getProjectedNode: (
    nodeId: string
  ) => { x: number; y: number; visible: boolean } | null;
  forceContextLoss?: () => void;
}

declare global {
  interface Window {
    __SLG_DEBUG__?: SlgDebugHandle;
  }
}
