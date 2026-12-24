/**
 * Pure formatting, provenance badge mapping, path summary, tooltip clamping,
 * and SSE ingestion state-transition helpers for @cmp/startup-lane-graph.
 *
 * Pure module: zero DOM runtime dependencies, zero React imports.
 */

import type {
  BottleneckDriver,
  BottleneckLeaderboardEntry,
  BottleneckSeverity,
  GraphNode,
  NodeKind,
  ProvenanceStatus,
  SignalSourceId,
  SourceHealthStatus,
} from '../shared/types.js';
import type {
  IngestScope,
  IngestSseEvent,
  PathResponse,
} from '../shared/api-contract.js';
import type { LayerVisibility } from '../shared/webgl-contract.js';

export interface BadgeStyleMeta {
  label: string;
  shortLabel: string;
  className: string;
  dotColor: string;
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return Math.round(value).toString();
}

export function formatCurrencyUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  return `$${formatCompactNumber(value)}`;
}

export function formatPercent(
  value: number | null | undefined,
  options: { signed?: boolean; decimals?: number } = {}
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const decimals = options.decimals ?? 1;
  const formatted = Math.abs(value).toFixed(decimals);
  if (value < 0) return `-${formatted}%`;
  if (options.signed && value > 0) return `+${formatted}%`;
  return `${formatted}%`;
}

const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatPeriodLabel(period: string | null | undefined): string {
  if (!period || !/^\d{6}$/.test(period)) return '—';
  const year = period.slice(2, 4);
  const monthIdx = Number(period.slice(4, 6)) - 1;
  const abbr = MONTH_ABBR[monthIdx] ?? period.slice(4, 6);
  return `${abbr} '${year}`;
}

export function formatIsoShort(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export function formatRelativeTime(
  iso: string | null | undefined,
  nowMs = Date.now()
): string {
  if (!iso) return 'never';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'unknown';
  const diffSec = Math.round((nowMs - ts) / 1000);
  if (diffSec < 0) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function formatLatencyMs(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}

export function getSeverityMeta(severity: BottleneckSeverity): BadgeStyleMeta {
  switch (severity) {
    case 'critical':
      return {
        label: 'Critical',
        shortLabel: 'CRIT',
        className: 'badge badge--critical',
        dotColor: '#f87171',
      };
    case 'high':
      return {
        label: 'High',
        shortLabel: 'HIGH',
        className: 'badge badge--high',
        dotColor: '#fb923c',
      };
    case 'moderate':
      return {
        label: 'Moderate',
        shortLabel: 'MOD',
        className: 'badge badge--moderate',
        dotColor: '#facc15',
      };
    case 'low':
      return {
        label: 'Low',
        shortLabel: 'LOW',
        className: 'badge badge--low',
        dotColor: '#2dd4bf',
      };
  }
}

export function getProvenanceMeta(status: ProvenanceStatus): BadgeStyleMeta {
  switch (status) {
    case 'live':
      return {
        label: 'Live',
        shortLabel: 'LIVE',
        className: 'badge badge--live',
        dotColor: '#34d399',
      };
    case 'cached':
      return {
        label: 'Cached',
        shortLabel: 'CACHE',
        className: 'badge badge--cached',
        dotColor: '#38bdf8',
      };
    case 'stale':
      return {
        label: 'Stale',
        shortLabel: 'STALE',
        className: 'badge badge--stale',
        dotColor: '#fbbf24',
      };
    case 'error':
      return {
        label: 'Error',
        shortLabel: 'ERR',
        className: 'badge badge--error',
        dotColor: '#f87171',
      };
    case 'baseline':
      return {
        label: 'Baseline',
        shortLabel: 'BASE',
        className: 'badge badge--baseline',
        dotColor: '#94a3b8',
      };
  }
}

export function getSourceStatusMeta(status: SourceHealthStatus): BadgeStyleMeta {
  switch (status) {
    case 'healthy':
      return {
        label: 'Healthy',
        shortLabel: 'OK',
        className: 'status-pill status-pill--ok',
        dotColor: '#34d399',
      };
    case 'degraded':
      return {
        label: 'Degraded',
        shortLabel: 'DEG',
        className: 'status-pill status-pill--warn',
        dotColor: '#fbbf24',
      };
    case 'rate_limited':
      return {
        label: 'Rate Limited',
        shortLabel: 'LIM',
        className: 'status-pill status-pill--warn',
        dotColor: '#fb923c',
      };
    case 'error':
      return {
        label: 'Error',
        shortLabel: 'ERR',
        className: 'status-pill status-pill--err',
        dotColor: '#f87171',
      };
    case 'idle':
      return {
        label: 'Idle',
        shortLabel: 'IDLE',
        className: 'status-pill status-pill--idle',
        dotColor: '#94a3b8',
      };
  }
}

export function getNodeKindMeta(kind: NodeKind): {
  label: string;
  shortLabel: string;
  className: string;
} {
  switch (kind) {
    case 'continent':
      return { label: 'Continent', shortLabel: 'CONT', className: 'kind-chip kind-chip--continent' };
    case 'country':
      return { label: 'Country', shortLabel: 'CTRY', className: 'kind-chip kind-chip--country' };
    case 'city':
      return { label: 'City Niche', shortLabel: 'CITY', className: 'kind-chip kind-chip--city' };
    case 'frontier':
      return { label: 'Frontier Tech', shortLabel: 'FRNT', className: 'kind-chip kind-chip--frontier' };
  }
}

export function getDriverLabel(driver: BottleneckDriver): string {
  switch (driver) {
    case 'demandPressure':
      return 'Demand Pressure';
    case 'solutionDeficit':
      return 'Solution Deficit';
    case 'frontierCatalyst':
      return 'Frontier Catalyst';
    case 'capitalFriction':
      return 'Capital Friction';
  }
}

export function formatSourceName(source: SignalSourceId): string {
  switch (source) {
    case 'world_bank':
      return 'World Bank';
    case 'openalex':
      return 'OpenAlex';
    case 'sec_edgar':
      return 'SEC EDGAR';
    case 'hn_algolia':
      return 'HN Algolia';
    case 'techcrunch_rss':
      return 'TechCrunch';
    case 'github':
      return 'GitHub';
    case 'npm':
      return 'npm';
    case 'wikimedia':
      return 'Wikimedia';
    case 'google_trends':
      return 'Google Trends';
    case 'arxiv':
      return 'arXiv';
    case 'google_patents':
      return 'Google Patents';
    case 'crossref':
      return 'Crossref';
    case 'hf_papers':
      return 'HF Papers';
    case 'mit_news_rss':
      return 'MIT News';
    case 'baseline':
      return 'Baseline';
  }
}

export function safeExternalUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface LayerToggleItem {
  key: keyof LayerVisibility;
  label: string;
  hint: string;
  swatchColor: string;
}

/**
 * Enumerates all 9 frozen `LayerVisibility` booleans from `webgl-contract.ts`.
 */
export function buildLayerToggleItems(): LayerToggleItem[] {
  return [
    { key: 'continents', label: 'Continents', hint: 'Industry plates', swatchColor: '#38bdf8' },
    { key: 'countries', label: 'Countries', hint: 'Vertical sub-regions', swatchColor: '#818cf8' },
    { key: 'cities', label: 'Cities', hint: 'Target startup niches', swatchColor: '#e2e8f0' },
    { key: 'roads', label: 'Solution Roads', hint: 'Curved lane splines', swatchColor: '#60a5fa' },
    { key: 'traffic', label: 'Traffic Flow', hint: 'Live demand pulses', swatchColor: '#22d3ee' },
    { key: 'bottlenecks', label: 'Bottlenecks', hint: 'Disruption beacons', swatchColor: '#fb923c' },
    { key: 'frontier', label: 'Frontier 3D', hint: 'TRL 1–9 lattice', swatchColor: '#c4b5fd' },
    { key: 'bridges', label: 'Frontier Bridges', hint: 'Catalyst beams', swatchColor: '#a78bfa' },
    { key: 'labels', label: 'Map Labels', hint: 'Semantic-LOD HUD', swatchColor: '#cbd5e1' },
  ];
}

export function filterAndRankLeaderboard(
  entries: ReadonlyArray<BottleneckLeaderboardEntry>,
  options: {
    continentIds?: ReadonlyArray<string>;
    minBottleneck?: number;
    minTrl?: number;
    maxTrl?: number;
    limit?: number;
  } = {}
): BottleneckLeaderboardEntry[] {
  const continentSet =
    options.continentIds && options.continentIds.length > 0
      ? new Set(options.continentIds)
      : null;
  const minBottleneck = options.minBottleneck ?? 0;
  const minTrl = options.minTrl ?? 1;
  const maxTrl = options.maxTrl ?? 9;
  const limit = Math.max(1, options.limit ?? 12);

  return entries
    .filter((entry) => {
      if (continentSet && !continentSet.has(entry.continentId)) return false;
      if (entry.score < minBottleneck) return false;
      if (entry.trl < minTrl || entry.trl > maxTrl) return false;
      return true;
    })
    .sort((a, b) => b.score - a.score || a.nodeId.localeCompare(b.nodeId))
    .slice(0, limit);
}

export interface PathSummary {
  headline: string;
  detail: string;
  usesBridge: boolean;
  hopCount: number;
  totalCost: number;
}

export function formatPathSummary(path: PathResponse): PathSummary {
  if (!path.found || path.steps.length === 0) {
    return {
      headline: 'No path found',
      detail: path.reason ?? 'No connected route links these two nodes.',
      usesBridge: false,
      hopCount: 0,
      totalCost: 0,
    };
  }
  const first = path.steps[0];
  const last = path.steps[path.steps.length - 1];
  const hopWord = path.hopCount === 1 ? 'hop' : 'hops';
  return {
    headline: `${first.nodeName} → ${last.nodeName}`,
    detail: `${path.hopCount} ${hopWord} · Cost ${path.totalCost.toFixed(2)}${
      path.usesFrontierBridge ? ' · Crosses Frontier bridge' : ' · Road network only'
    }`,
    usesBridge: path.usesFrontierBridge,
    hopCount: path.hopCount,
    totalCost: path.totalCost,
  };
}

/**
 * Picks a meaningful (fromId, toId) pair for the one-click
 * "Trace Frontier → Market Path" action from any node kind.
 */
export function resolveFrontierTracePair(
  node: GraphNode,
  allNodes: ReadonlyArray<GraphNode>,
  leaderboard: ReadonlyArray<BottleneckLeaderboardEntry>
): { fromId: string; toId: string; label: string } | null {
  if (node.kind === 'frontier') {
    const linkedCityId = node.connectedFrontierIds[0];
    const targetCity =
      allNodes.find((n) => n.id === linkedCityId) ??
      allNodes.find((n) => n.kind === 'city' && n.continentId === node.continentId) ??
      allNodes.find((n) => n.id === leaderboard[0]?.nodeId);
    if (!targetCity) return null;
    return {
      fromId: node.id,
      toId: targetCity.id,
      label: `Trace ${node.shortName} → ${targetCity.shortName}`,
    };
  }

  if (node.kind === 'city') {
    const linkedFrontierId = node.connectedFrontierIds[0];
    const frontier =
      allNodes.find((n) => n.id === linkedFrontierId && n.kind === 'frontier') ??
      allNodes.find((n) => n.kind === 'frontier' && n.continentId === node.continentId) ??
      allNodes.find((n) => n.kind === 'frontier');
    if (!frontier) return null;
    return {
      fromId: frontier.id,
      toId: node.id,
      label: `Trace ${frontier.shortName} → ${node.shortName}`,
    };
  }

  const frontier =
    allNodes.find((n) => n.kind === 'frontier' && n.continentId === node.continentId) ??
    allNodes.find((n) => n.kind === 'frontier');
  const cityEntry =
    leaderboard.find((e) => e.kind === 'city' && e.continentId === node.continentId) ??
    leaderboard.find((e) => e.kind === 'city');
  const targetCity = cityEntry
    ? allNodes.find((n) => n.id === cityEntry.nodeId)
    : allNodes.find((n) => n.kind === 'city');

  if (!frontier || !targetCity) return null;
  return {
    fromId: frontier.id,
    toId: targetCity.id,
    label: `Trace ${frontier.shortName} → ${targetCity.shortName}`,
  };
}

export function clampTooltipPosition(
  screenX: number,
  screenY: number,
  tooltipWidth: number,
  tooltipHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  offset = 16,
  margin = 12
): { left: number; top: number } {
  const safeVw = Math.max(tooltipWidth + margin * 2, viewportWidth);
  const safeVh = Math.max(tooltipHeight + margin * 2, viewportHeight);

  let left = screenX + offset;
  if (left + tooltipWidth + margin > safeVw) {
    left = screenX - tooltipWidth - offset;
  }
  left = Math.max(margin, Math.min(safeVw - tooltipWidth - margin, left));

  let top = screenY + offset;
  if (top + tooltipHeight + margin > safeVh) {
    top = screenY - tooltipHeight - offset;
  }
  top = Math.max(margin, Math.min(safeVh - tooltipHeight - margin, top));

  return { left: Math.round(left), top: Math.round(top) };
}

export function computeBackoffDelayMs(attempt: number, baseMs = 1500, maxMs = 20000): number {
  const clampedAttempt = Math.max(0, Math.min(10, Math.floor(attempt)));
  return Math.min(maxMs, baseMs * Math.pow(2, clampedAttempt));
}

export interface IngestProgressState {
  running: boolean;
  jobId: string | null;
  scope: IngestScope | null;
  targetId: string | null;
  completed: number;
  total: number;
  currentSource: SignalSourceId | null;
  currentEntityId: string | null;
  message: string;
  updatedNodes: number;
  cacheHits: number;
  errors: number;
  lastError: string | null;
  lastCompletedAt: string | null;
  sourceLatenciesMs: Record<string, number>;
}

export const INITIAL_INGEST_PROGRESS: IngestProgressState = {
  running: false,
  jobId: null,
  scope: null,
  targetId: null,
  completed: 0,
  total: 0,
  currentSource: null,
  currentEntityId: null,
  message: 'Idle',
  updatedNodes: 0,
  cacheHits: 0,
  errors: 0,
  lastError: null,
  lastCompletedAt: null,
  sourceLatenciesMs: {},
};

export interface SseTransitionResult {
  next: IngestProgressState;
  shouldReloadDebounced: boolean;
  shouldReloadImmediate: boolean;
  completedToast: string | null;
}

/**
 * Pure reducer mapping an incoming `IngestSseEvent` into updated UI ingestion
 * telemetry plus reload signals.
 */
export function applyIngestSseEvent(
  prev: IngestProgressState,
  event: IngestSseEvent
): SseTransitionResult {
  switch (event.type) {
    case 'job_started':
      return {
        next: {
          ...prev,
          running: true,
          jobId: event.jobId,
          scope: event.scope,
          targetId: event.targetId ?? null,
          completed: 0,
          total: event.totalTasks,
          currentSource: null,
          currentEntityId: null,
          message: `Started ${event.scope} sweep (${event.totalTasks} tasks)`,
          updatedNodes: 0,
          cacheHits: 0,
          errors: 0,
          lastError: null,
        },
        shouldReloadDebounced: false,
        shouldReloadImmediate: false,
        completedToast: null,
      };
    case 'source_progress': {
      const nextLatencies = {
        ...prev.sourceLatenciesMs,
        ...(event.elapsedMs > 0 ? { [event.source]: event.elapsedMs } : {}),
      };
      return {
        next: {
          ...prev,
          running: true,
          jobId: event.jobId,
          completed: event.completed,
          total: Math.max(prev.total, event.total),
          currentSource: event.source,
          currentEntityId: event.entityId ?? null,
          message: event.message,
          sourceLatenciesMs: nextLatencies,
        },
        shouldReloadDebounced: false,
        shouldReloadImmediate: false,
        completedToast: null,
      };
    }
    case 'node_updated':
      return {
        next: {
          ...prev,
          running: true,
          jobId: event.jobId,
          updatedNodes: prev.updatedNodes + 1,
          currentSource: event.source,
          currentEntityId: event.nodeId,
          message: `Updated ${event.nodeId} (${event.source})`,
        },
        shouldReloadDebounced: true,
        shouldReloadImmediate: false,
        completedToast: null,
      };
    case 'job_completed': {
      const sec = (event.durationMs / 1000).toFixed(1);
      const summary = `${event.scope} sweep complete: ${event.updatedNodes} nodes updated in ${sec}s`;
      return {
        next: {
          ...prev,
          running: false,
          jobId: event.jobId,
          completed: Math.max(prev.total, 1),
          total: Math.max(prev.total, 1),
          currentSource: null,
          currentEntityId: null,
          updatedNodes: event.updatedNodes,
          cacheHits: event.cacheHits,
          errors: event.errors,
          lastCompletedAt: event.snapshotUpdatedAt,
          message: summary,
        },
        shouldReloadDebounced: false,
        shouldReloadImmediate: true,
        completedToast: summary,
      };
    }
    case 'job_error':
      return {
        next: {
          ...prev,
          running: event.recoverable ? prev.running : false,
          lastError: event.message,
          errors: prev.errors + 1,
          message: event.message,
        },
        shouldReloadDebounced: false,
        shouldReloadImmediate: false,
        completedToast: null,
      };
    case 'heartbeat':
      return {
        next: {
          ...prev,
          running: event.ingestionRunning,
        },
        shouldReloadDebounced: false,
        shouldReloadImmediate: false,
        completedToast: null,
      };
  }
}
