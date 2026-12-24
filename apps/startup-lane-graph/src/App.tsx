/**
 * Startup Lane Atlas & 3D Frontier Layer Observatory (REQ-SLG-07).
 * Wraps the full-bleed `createStartupLaneScene` WebGL viewport with the
 * Cartographic Intelligence Observatory HUD, live SSE provenance, and dossier.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SCENE_FILTER_STATE,
  type CameraPreset,
  type HoverPayload,
  type LayerVisibility,
  type ProjectedLabel,
  type SceneFilterState,
  type StartupLaneSceneController,
} from './shared/webgl-contract.js';
import type { IngestScope } from './shared/api-contract.js';
import { createStartupLaneScene } from './webgl/index.js';
import { useAtlasData, type TracedPathState } from './hooks/useAtlasData.js';
import { TopCommandBar } from './components/TopCommandBar.js';
import { LeftControlRail } from './components/LeftControlRail.js';
import { RightInspectorDossier } from './components/RightInspectorDossier.js';
import { LabelOverlay } from './components/LabelOverlay.js';
import { HoverTooltip } from './components/HoverTooltip.js';
import { LegendHud } from './components/LegendHud.js';
import { AlertTriangleIcon, CloseIcon, RefreshIcon } from './components/Icons.js';

function initialRailOpen(): boolean {
  if (typeof window === 'undefined') return true;
  return window.innerWidth >= 1100;
}

export function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<StartupLaneSceneController | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('atlas');
  const [filter, setFilter] = useState<SceneFilterState>(DEFAULT_SCENE_FILTER_STATE);
  const [railOpen, setRailOpen] = useState<boolean>(initialRailOpen);
  const [hover, setHover] = useState<HoverPayload | null>(null);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const [contextLost, setContextLost] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [tracedPath, setTracedPath] = useState<TracedPathState | null>(null);
  const [tracingPath, setTracingPath] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const {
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
  } = useAtlasData(selectedNodeId);

  const nodeById = useMemo(() => {
    const map = new Map(graph?.nodes.map((n) => [n.id, n]) ?? []);
    return map;
  }, [graph]);

  const edgeById = useMemo(() => {
    const map = new Map(graph?.edges.map((e) => [e.id, e]) ?? []);
    return map;
  }, [graph]);

  const continents = useMemo(
    () => (graph?.nodes ?? []).filter((n) => n.kind === 'continent'),
    [graph]
  );

  const continentColorById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of continents) {
      map[c.id] = c.color;
    }
    return map;
  }, [continents]);

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;
  const selectedEdge =
    !selectedNodeId && selectedEdgeId ? edgeById.get(selectedEdgeId) ?? null : null;

  const highlightedPathNodeSet = useMemo(
    () => new Set(filter.highlightedPathNodeIds),
    [filter.highlightedPathNodeIds]
  );

  // Initialize Three.js WebGL scene once on mount
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const controller = createStartupLaneScene(container, {
      onSelectNode: (nodeId) => {
        setSelectedNodeId(nodeId);
        if (nodeId) setSelectedEdgeId(null);
      },
      onSelectEdge: (edgeId) => {
        setSelectedEdgeId(edgeId);
        if (edgeId) setSelectedNodeId(null);
      },
      onHover: (payload) => {
        setHover(payload);
      },
      onLabelsProjected: (nextLabels) => {
        setLabels(nextLabels);
      },
      onStats: (stats) => {
        setWebglUnavailable(stats.webglBackend === 'unavailable');
        setContextLost(stats.contextLost);
      },
      onContextLost: () => {
        setContextLost(true);
      },
      onContextRestored: () => {
        setContextLost(false);
      },
    });

    sceneRef.current = controller;
    const initialStats = controller.getStats();
    setWebglUnavailable(initialStats.webglBackend === 'unavailable');
    setContextLost(initialStats.contextLost);

    const handleResize = () => {
      if (!containerRef.current || !sceneRef.current) return;
      sceneRef.current.resize(
        containerRef.current.clientWidth,
        containerRef.current.clientHeight
      );
    };
    handleResize();

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    observer?.observe(container);
    window.addEventListener('resize', handleResize);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', handleResize);
      controller.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Push graph + layout to renderer
  useEffect(() => {
    if (!graph || !sceneRef.current) return;
    sceneRef.current.setData(graph, graph.layout);
  }, [graph]);

  // Push filter state to renderer
  useEffect(() => {
    sceneRef.current?.setFilter(filter);
  }, [filter]);

  const handleSelectNode = useCallback((nodeId: string) => {
    setSelectedEdgeId(null);
    setSelectedNodeId(nodeId);
    sceneRef.current?.setSelectedNode(nodeId);
    sceneRef.current?.focusNode(nodeId);
  }, []);

  const handleSelectEdge = useCallback((edgeId: string) => {
    setSelectedNodeId(null);
    setSelectedEdgeId(edgeId);
    sceneRef.current?.setSelectedNode(null);
  }, []);

  const handleCloseDossier = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    sceneRef.current?.setSelectedNode(null);
  }, []);

  const handleChangeCameraPreset = useCallback((preset: CameraPreset) => {
    setCameraPreset(preset);
    sceneRef.current?.setCameraPreset(preset);
  }, []);

  const handleChangeLayers = useCallback((layers: LayerVisibility) => {
    setFilter((prev) => ({ ...prev, layers }));
  }, []);

  const handleChangeFilter = useCallback((patch: Partial<SceneFilterState>) => {
    setFilter((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilter((prev) => ({
      ...DEFAULT_SCENE_FILTER_STATE,
      layers: prev.layers,
      highlightedPathNodeIds: prev.highlightedPathNodeIds,
      highlightedPathEdgeIds: prev.highlightedPathEdgeIds,
    }));
  }, []);

  const handleSearchQueryChange = useCallback(
    (_query: string, matchIds: string[] | null) => {
      setFilter((prev) => {
        if (prev.searchMatchIds === null && matchIds === null) return prev;
        if (
          prev.searchMatchIds &&
          matchIds &&
          prev.searchMatchIds.length === matchIds.length &&
          prev.searchMatchIds.every((id, i) => id === matchIds[i])
        ) {
          return prev;
        }
        return { ...prev, searchMatchIds: matchIds };
      });
    },
    []
  );

  const handleTriggerRefresh = useCallback(
    (scope: IngestScope, targetId?: string) => {
      setActionError(null);
      void refreshIngest(scope, targetId).then((result) => {
        if (!result.ok && result.error) {
          setActionError(result.error);
        }
      });
    },
    [refreshIngest]
  );

  const handleRefreshNode = useCallback(
    (nodeId: string) => {
      handleTriggerRefresh('node', nodeId);
    },
    [handleTriggerRefresh]
  );

  const handleTracePath = useCallback(
    (fromId: string, toId: string) => {
      setTracingPath(true);
      setActionError(null);
      void tracePath(fromId, toId, true)
        .then((result) => {
          if (!result) return;
          setTracedPath(result);
          if (result.path.found) {
            sceneRef.current?.setHighlightedPath(
              result.path.nodeIds,
              result.path.edgeIds
            );
            setFilter((prev) => ({
              ...prev,
              highlightedPathNodeIds: result.path.nodeIds,
              highlightedPathEdgeIds: result.path.edgeIds,
            }));
          } else {
            setActionError(result.path.reason ?? 'No connected path found.');
          }
        })
        .finally(() => {
          setTracingPath(false);
        });
    },
    [tracePath]
  );

  const handleClearPath = useCallback(() => {
    setTracedPath(null);
    sceneRef.current?.setHighlightedPath([], []);
    setFilter((prev) => ({
      ...prev,
      highlightedPathNodeIds: [],
      highlightedPathEdgeIds: [],
    }));
  }, []);

  const sources = sourcesStatus?.sources ?? graph?.sources ?? [];

  return (
    <div className="observatory-shell">
      <div
        ref={containerRef}
        className="canvas-viewport"
        aria-label="Interactive 3D Startup Lane Atlas and Frontier Layer viewport"
      />

      <LabelOverlay
        labels={labels}
        visible={filter.layers.labels}
        selectedNodeId={selectedNodeId}
        highlightedPathNodeIds={highlightedPathNodeSet}
      />

      <TopCommandBar
        kpis={graph?.kpis ?? null}
        nodes={graph?.nodes ?? []}
        continentColorById={continentColorById}
        cameraPreset={cameraPreset}
        onChangeCameraPreset={handleChangeCameraPreset}
        onSelectNode={handleSelectNode}
        onSearchQueryChange={handleSearchQueryChange}
        ingest={ingest}
        sseState={sseState}
        onTriggerRefresh={(scope) => handleTriggerRefresh(scope)}
      />

      <LeftControlRail
        open={railOpen}
        onToggleOpen={() => setRailOpen((prev) => !prev)}
        filter={filter}
        onChangeLayers={handleChangeLayers}
        onChangeFilter={handleChangeFilter}
        onResetFilters={handleResetFilters}
        continents={continents}
        leaderboard={graph?.bottlenecks ?? []}
        sources={sources}
        ingest={ingest}
        selectedNodeId={selectedNodeId}
        onSelectNode={handleSelectNode}
      />

      <RightInspectorDossier
        selectedNode={selectedNode}
        selectedEdge={selectedEdge}
        nodeDetail={nodeDetail}
        nodeDetailLoading={nodeDetailLoading}
        nodeDetailError={nodeDetailError}
        allNodes={graph?.nodes ?? []}
        allEdges={graph?.edges ?? []}
        nodeById={nodeById}
        leaderboard={graph?.bottlenecks ?? []}
        ingest={ingest}
        tracedPath={tracedPath}
        tracingPath={tracingPath}
        onClose={handleCloseDossier}
        onSelectNode={handleSelectNode}
        onSelectEdge={handleSelectEdge}
        onRefreshNode={handleRefreshNode}
        onTracePath={handleTracePath}
        onClearPath={handleClearPath}
      />

      <HoverTooltip hover={hover} nodeById={nodeById} />

      <LegendHud />

      {/* Initial loading / WebGL unavailable / context-lost fallback banners */}
      {loading && !graph && (
        <div className="fallback-banner glass-panel" role="status" aria-live="polite">
          <RefreshIcon size={22} className="spin" style={{ color: '#38bdf8' }} />
          <h2 className="fallback-banner__title">Hydrating Observatory Atlas</h2>
          <p className="fallback-banner__body">
            Loading continent plates, solution roads, bottleneck scores, and frontier nodes...
          </p>
        </div>
      )}

      {!loading && webglUnavailable && (
        <div className="fallback-banner glass-panel" role="status" aria-live="polite">
          <AlertTriangleIcon size={22} style={{ color: '#fcd34d' }} />
          <h2 className="fallback-banner__title">WebGL Viewport Unavailable</h2>
          <p className="fallback-banner__body">
            This browser context does not expose hardware or software WebGL. You can still
            search, inspect bottlenecks, review live source evidence, and trace paths via
            the HUD panels.
          </p>
        </div>
      )}

      {contextLost && (
        <div className="fallback-banner glass-panel" role="alert">
          <AlertTriangleIcon size={22} style={{ color: '#fca5a5' }} />
          <h2 className="fallback-banner__title">WebGL Context Lost</h2>
          <p className="fallback-banner__body">
            Waiting for GPU context restoration. Reload if the atlas canvas stays paused.
          </p>
          <button
            type="button"
            className="btn btn--accent btn--sm"
            onClick={() => window.location.reload()}
          >
            Reload Viewport
          </button>
        </div>
      )}

      {/* Non-blocking error & SSE completion toast stack */}
      <div className="toast-stack" aria-live="polite">
        {error && (
          <div className="toast toast--error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="btn btn--accent btn--sm"
              onClick={retryLoad}
            >
              Retry
            </button>
          </div>
        )}

        {actionError && (
          <div className="toast toast--error" role="alert">
            <span>{actionError}</span>
            <button
              type="button"
              className="btn btn--ghost"
              aria-label="Dismiss error"
              onClick={() => setActionError(null)}
            >
              <CloseIcon size={13} />
            </button>
          </div>
        )}

        {completedToast && (
          <div className="toast toast--success" role="status">
            <span>{completedToast}</span>
            <button
              type="button"
              className="btn btn--ghost"
              aria-label="Dismiss notification"
              onClick={dismissToast}
            >
              <CloseIcon size={13} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
