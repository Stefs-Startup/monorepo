/**
 * Live Atlas data hook managing initial graph hydration, lazy node detail
 * inspection, SSE ingestion stream with exponential reconnect/backoff,
 * manual refresh triggers, and Frontier -> Market path tracing.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  API_PATHS,
  type ApiErrorResponse,
  type GraphResponse,
  type IngestRefreshResponse,
  type IngestScope,
  type IngestSseEvent,
  type NodeDetailResponse,
  type PathResponse,
  type SourcesStatusResponse,
} from '../shared/api-contract.js';
import { findLanePath } from '../shared/graph-query.js';
import {
  INITIAL_INGEST_PROGRESS,
  applyIngestSseEvent,
  computeBackoffDelayMs,
  type IngestProgressState,
} from '../components/ui-helpers.js';

export type SseConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface TracedPathState {
  path: PathResponse;
  usedClientFallback: boolean;
}

export interface RefreshActionResult {
  ok: boolean;
  response?: IngestRefreshResponse;
  error?: string;
}

export interface UseAtlasDataResult {
  graph: GraphResponse | null;
  sourcesStatus: SourcesStatusResponse | null;
  loading: boolean;
  error: string | null;
  sseState: SseConnectionState;
  ingest: IngestProgressState;
  completedToast: string | null;
  nodeDetail: NodeDetailResponse | null;
  nodeDetailLoading: boolean;
  nodeDetailError: string | null;
  retryLoad: () => void;
  dismissToast: () => void;
  refreshIngest: (
    scope: IngestScope,
    targetId?: string,
    force?: boolean
  ) => Promise<RefreshActionResult>;
  tracePath: (
    fromId: string,
    toId: string,
    includeFrontier?: boolean
  ) => Promise<TracedPathState | null>;
}

const SSE_EVENT_TYPES: ReadonlyArray<IngestSseEvent['type']> = [
  'job_started',
  'source_progress',
  'node_updated',
  'job_completed',
  'job_error',
  'heartbeat',
];

async function readApiError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as Partial<ApiErrorResponse>;
    if (typeof body.error === 'string' && body.error.trim().length > 0) {
      return body.error;
    }
  } catch {
    // Non-JSON error body; fall through to status text.
  }
  return `Request failed (${res.status}${res.statusText ? ` ${res.statusText}` : ''})`;
}

export function isIngestSseEvent(value: unknown): value is IngestSseEvent {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { type?: unknown };
  return (
    typeof candidate.type === 'string' &&
    SSE_EVENT_TYPES.includes(candidate.type as IngestSseEvent['type'])
  );
}

export function parseSseEventData(raw: string): IngestSseEvent | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isIngestSseEvent(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function useAtlasData(selectedNodeId: string | null): UseAtlasDataResult {
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [sourcesStatus, setSourcesStatus] = useState<SourcesStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sseState, setSseState] = useState<SseConnectionState>('connecting');
  const [ingest, setIngest] = useState<IngestProgressState>(INITIAL_INGEST_PROGRESS);
  const [completedToast, setCompletedToast] = useState<string | null>(null);

  const [nodeDetail, setNodeDetail] = useState<NodeDetailResponse | null>(null);
  const [nodeDetailLoading, setNodeDetailLoading] = useState(false);
  const [nodeDetailError, setNodeDetailError] = useState<string | null>(null);

  const graphRef = useRef<GraphResponse | null>(null);
  const nodeDetailCacheRef = useRef<Map<string, NodeDetailResponse>>(new Map());
  const reloadDebounceRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    graphRef.current = graph;
  }, [graph]);

  const showToast = useCallback((message: string) => {
    setCompletedToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setCompletedToast(null);
      }
    }, 6000);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setCompletedToast(null);
  }, []);

  const fetchSourcesStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch(API_PATHS.sourcesStatus, {
        cache: 'no-store',
        signal,
      });
      if (!res.ok) return;
      const data = (await res.json()) as SourcesStatusResponse;
      if (!mountedRef.current) return;
      setSourcesStatus(data);
      setIngest((prev) => ({
        ...prev,
        running: data.ingestionRunning || prev.running,
        jobId: data.activeJobId ?? prev.jobId,
        lastCompletedAt: data.lastFullRefreshAt ?? prev.lastCompletedAt,
      }));
    } catch {
      // Non-fatal: graph telemetry remains usable while source status retries.
    }
  }, []);

  const loadAtlas = useCallback(
    async (options?: { silent?: boolean; signal?: AbortSignal }) => {
      const silent = options?.silent ?? false;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await fetch(API_PATHS.graph, {
          cache: 'no-store',
          signal: options?.signal,
        });
        if (!res.ok) {
          const msg = await readApiError(res);
          throw new Error(msg);
        }
        const data = (await res.json()) as GraphResponse;
        if (!mountedRef.current) return;
        nodeDetailCacheRef.current.clear();
        setGraph(data);
        setError(null);
        setLoading(false);
        await fetchSourcesStatus(options?.signal);
      } catch (err) {
        if (options?.signal?.aborted) return;
        if (!mountedRef.current) return;
        const message =
          err instanceof Error ? err.message : 'Unable to load Startup Lane Atlas data.';
        if (!silent || !graphRef.current) {
          setError(message);
        }
        setLoading(false);
      }
    },
    [fetchSourcesStatus]
  );

  const scheduleDebouncedReload = useCallback(() => {
    if (reloadDebounceRef.current !== null) return;
    reloadDebounceRef.current = window.setTimeout(() => {
      reloadDebounceRef.current = null;
      void loadAtlas({ silent: true });
    }, 900);
  }, [loadAtlas]);

  const retryLoad = useCallback(() => {
    void loadAtlas({ silent: false });
  }, [loadAtlas]);

  // Initial load
  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    void loadAtlas({ silent: false, signal: controller.signal });
    return () => {
      mountedRef.current = false;
      controller.abort();
      if (reloadDebounceRef.current !== null) {
        window.clearTimeout(reloadDebounceRef.current);
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [loadAtlas]);

  // SSE stream with automatic exponential reconnect/backoff
  useEffect(() => {
    if (typeof EventSource === 'undefined') {
      setSseState('disconnected');
      return;
    }

    let closed = false;
    let source: EventSource | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;

    const handleParsedEvent = (evt: IngestSseEvent) => {
      if (!mountedRef.current || closed) return;
      let shouldDebounced = false;
      let shouldImmediate = false;
      let toastMsg: string | null = null;

      setIngest((prev) => {
        const result = applyIngestSseEvent(prev, evt);
        shouldDebounced = result.shouldReloadDebounced;
        shouldImmediate = result.shouldReloadImmediate;
        toastMsg = result.completedToast;
        return result.next;
      });

      if (shouldDebounced) {
        scheduleDebouncedReload();
      }
      if (shouldImmediate) {
        if (reloadDebounceRef.current !== null) {
          window.clearTimeout(reloadDebounceRef.current);
          reloadDebounceRef.current = null;
        }
        void loadAtlas({ silent: true });
      }
      if (toastMsg) {
        showToast(toastMsg);
      }
    };

    const connect = () => {
      if (closed) return;
      setSseState(attempt === 0 ? 'connecting' : 'reconnecting');
      const es = new EventSource(API_PATHS.ingestStream);
      source = es;

      es.onopen = () => {
        if (closed) return;
        attempt = 0;
        setSseState('connected');
      };

      es.onmessage = (event: MessageEvent<string>) => {
        const parsed = parseSseEventData(event.data);
        if (parsed) handleParsedEvent(parsed);
      };

      for (const type of SSE_EVENT_TYPES) {
        es.addEventListener(type, (event: Event) => {
          const msgEvent = event as MessageEvent<string>;
          const parsed = parseSseEventData(msgEvent.data);
          if (parsed) handleParsedEvent(parsed);
        });
      }

      es.onerror = () => {
        if (closed) return;
        es.close();
        source = null;
        setSseState('reconnecting');
        const delay = computeBackoffDelayMs(attempt);
        attempt += 1;
        retryTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      closed = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      if (source) {
        source.close();
      }
    };
  }, [loadAtlas, scheduleDebouncedReload, showToast]);

  // Lazy per-node fresh detail fetch
  const graphGeneratedAt = graph?.meta.generatedAt ?? '';
  useEffect(() => {
    if (!selectedNodeId) {
      setNodeDetail(null);
      setNodeDetailError(null);
      setNodeDetailLoading(false);
      return;
    }

    const cacheKey = `${selectedNodeId}::${graphGeneratedAt}`;
    const cached = nodeDetailCacheRef.current.get(cacheKey);
    if (cached) {
      setNodeDetail(cached);
      setNodeDetailError(null);
      setNodeDetailLoading(false);
      return;
    }

    const controller = new AbortController();
    setNodeDetailLoading(true);
    setNodeDetailError(null);

    void (async () => {
      try {
        const res = await fetch(API_PATHS.nodeById(selectedNodeId), {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(await readApiError(res));
        }
        const detail = (await res.json()) as NodeDetailResponse;
        if (controller.signal.aborted || !mountedRef.current) return;
        nodeDetailCacheRef.current.set(cacheKey, detail);
        setNodeDetail(detail);
        setNodeDetailLoading(false);
      } catch (err) {
        if (controller.signal.aborted || !mountedRef.current) return;
        setNodeDetailLoading(false);
        setNodeDetailError(
          err instanceof Error ? err.message : 'Could not fetch fresh node details.'
        );
      }
    })();

    return () => {
      controller.abort();
    };
  }, [selectedNodeId, graphGeneratedAt]);

  const refreshIngest = useCallback(
    async (
      scope: IngestScope,
      targetId?: string,
      force = false
    ): Promise<RefreshActionResult> => {
      try {
        const res = await fetch(API_PATHS.ingestRefresh, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope, targetId, force }),
        });
        if (!res.ok) {
          const message = await readApiError(res);
          setIngest((prev) => ({ ...prev, lastError: message }));
          return { ok: false, error: message };
        }
        const data = (await res.json()) as IngestRefreshResponse;
        setIngest((prev) => ({
          ...prev,
          running: true,
          jobId: data.jobId,
          scope: data.scope,
          targetId: data.targetId ?? null,
          message: data.message,
          lastError: null,
        }));
        void fetchSourcesStatus();
        return { ok: true, response: data };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Live ingestion request failed.';
        setIngest((prev) => ({ ...prev, lastError: message }));
        return { ok: false, error: message };
      }
    },
    [fetchSourcesStatus]
  );

  const tracePath = useCallback(
    async (
      fromId: string,
      toId: string,
      includeFrontier = true
    ): Promise<TracedPathState | null> => {
      const currentGraph = graphRef.current;
      const params = new URLSearchParams({
        from: fromId,
        to: toId,
        includeFrontier: String(includeFrontier),
      });

      try {
        const res = await fetch(`${API_PATHS.path}?${params.toString()}`, {
          cache: 'no-store',
        });
        if (!res.ok) {
          throw new Error(await readApiError(res));
        }
        const path = (await res.json()) as PathResponse;
        return { path, usedClientFallback: false };
      } catch {
        if (!currentGraph) return null;
        const fallbackPath = findLanePath(currentGraph, fromId, toId, {
          includeFrontier,
        });
        return { path: fallbackPath, usedClientFallback: true };
      }
    },
    []
  );

  return {
    graph,
    sourcesStatus,
    loading,
    error,
    sseState,
    ingest,
    completedToast,
    nodeDetail,
    nodeDetailLoading,
    nodeDetailError,
    retryLoad,
    dismissToast,
    refreshIngest,
    tracePath,
  };
}
