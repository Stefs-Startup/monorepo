/**
 * Frozen HTTP & SSE API contracts for @cmp/startup-lane-graph
 * (REQ-SLG-04, REQ-SLG-05).
 *
 * Pure module: zero runtime dependencies.
 */

import type {
  AtlasLayout,
  BottleneckLeaderboardEntry,
  BottleneckSeverity,
  EdgeKind,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  NodeKind,
  NodePlacement,
  ProvenanceStatus,
  SignalProvenance,
  SignalSourceId,
  SourceHealthSummary,
} from './types.js';

export const API_PATHS = {
  health: '/api/health',
  ready: '/api/ready',
  info: '/api/info',
  graph: '/api/graph',
  nodeById: (id: string): string => `/api/graph/node/${encodeURIComponent(id)}`,
  bottlenecks: '/api/graph/bottlenecks',
  path: '/api/graph/path',
  sourcesStatus: '/api/sources/status',
  ingestRefresh: '/api/ingest/refresh',
  ingestStream: '/api/ingest/stream',
} as const;

export interface HealthResponse {
  ok: true;
  status: 'ok';
  uptimeSec: number;
  timestamp: string;
}

export interface ReadyResponse {
  ok: boolean;
  status: 'ready' | 'not_ready';
  dbReady: boolean;
  graphLoaded: boolean;
  nodeCount: number;
  timestamp: string;
  reason?: string;
}

export interface InfoResponse {
  service: string;
  version: string;
  revision: string;
  environment: string;
  nodeVersion: string;
  taxonomyVersion: string;
  port: number;
  zeroRuntimeDeps: true;
  timestamp: string;
}

export interface GraphQueryParams {
  continentId?: string;
  countryId?: string;
  minBottleneck?: number;
  minTrl?: number;
  maxTrl?: number;
  freshness?: 'all' | ProvenanceStatus;
  includeLayout?: boolean;
}

export interface GraphResponse extends GraphSnapshot {
  layout: AtlasLayout;
}

export interface NodeSummaryRef {
  id: string;
  name: string;
  kind: NodeKind;
  color: string;
  bottleneckScore: number;
  trl: number;
}

export interface ConnectedNodeRef extends NodeSummaryRef {
  edgeId: string;
  edgeKind: EdgeKind;
  direction: 'in' | 'out';
  trafficScore: number;
}

export interface FrontierCatalystRef {
  id: string;
  name: string;
  trl: number;
  bridgeId: string;
  mechanism: string;
  etaYears: number;
  catalystStrength: number;
}

export interface NodeDetailResponse {
  node: GraphNode;
  placement: NodePlacement;
  parent?: {
    id: string;
    name: string;
    kind: NodeKind;
  };
  children: NodeSummaryRef[];
  incomingEdges: GraphEdge[];
  outgoingEdges: GraphEdge[];
  connectedNodes: ConnectedNodeRef[];
  frontierCatalysts: FrontierCatalystRef[];
  provenanceSummary: Record<string, SignalProvenance>;
  generatedAt: string;
}

export interface BottlenecksResponse {
  items: BottleneckLeaderboardEntry[];
  total: number;
  filters: {
    continentId?: string;
    kind?: NodeKind;
    minScore?: number;
    severity?: BottleneckSeverity;
    limit: number;
  };
  generatedAt: string;
}

export interface PathStep {
  nodeId: string;
  nodeName: string;
  nodeKind: NodeKind;
  edgeId?: string;
  edgeName?: string;
  edgeKind?: EdgeKind;
  cost: number;
  cumulativeCost: number;
  trafficScore?: number;
}

export interface PathResponse {
  fromId: string;
  toId: string;
  found: boolean;
  includeFrontier: boolean;
  totalCost: number;
  hopCount: number;
  usesFrontierBridge: boolean;
  steps: PathStep[];
  edgeIds: string[];
  nodeIds: string[];
  reason?: string;
  generatedAt: string;
}

export interface SourcesStatusResponse {
  sources: SourceHealthSummary[];
  totalLiveSignals: number;
  totalBaselineSignals: number;
  cacheEntries: number;
  ingestionRunning: boolean;
  activeJobId: string | null;
  lastFullRefreshAt: string | null;
  generatedAt: string;
}

export type IngestScope = 'quick' | 'all' | 'frontier' | 'continent' | 'node';

export interface IngestRefreshRequest {
  scope: IngestScope;
  targetId?: string;
  force?: boolean;
}

export interface IngestRefreshResponse {
  accepted: boolean;
  jobId: string;
  scope: IngestScope;
  targetId?: string;
  deduplicated: boolean;
  status: 'started' | 'already_running';
  streamUrl: string;
  message: string;
}

export type IngestSseEvent =
  | {
      type: 'job_started';
      jobId: string;
      scope: IngestScope;
      targetId?: string;
      totalTasks: number;
      startedAt: string;
    }
  | {
      type: 'source_progress';
      jobId: string;
      source: SignalSourceId;
      completed: number;
      total: number;
      status: 'fetching' | 'ok' | 'cached' | 'rate_limited' | 'error';
      message: string;
      elapsedMs: number;
      entityId?: string;
    }
  | {
      type: 'node_updated';
      jobId: string;
      nodeId: string;
      bottleneckScore: number;
      trl: number;
      freshness: ProvenanceStatus;
      source: SignalSourceId;
    }
  | {
      type: 'job_completed';
      jobId: string;
      scope: IngestScope;
      durationMs: number;
      updatedNodes: number;
      cacheHits: number;
      errors: number;
      snapshotUpdatedAt: string;
    }
  | {
      type: 'job_error';
      jobId: string;
      message: string;
      recoverable: boolean;
    }
  | {
      type: 'heartbeat';
      timestamp: string;
      ingestionRunning: boolean;
    };

export interface ApiErrorResponse {
  error: string;
  code: string;
  statusCode: number;
  path?: string;
  timestamp: string;
}
