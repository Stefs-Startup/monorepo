import { useEffect, useMemo } from 'react';
import type {
  BottleneckLeaderboardEntry,
  GraphEdge,
  GraphNode,
  PaperEvidence,
} from '../shared/types.js';
import type { NodeDetailResponse } from '../shared/api-contract.js';
import type { TracedPathState } from '../hooks/useAtlasData.js';
import { buildRadialGaugeMetrics, buildSparklineGeometry } from './sparkline.js';
import {
  formatCompactNumber,
  formatCurrencyUsd,
  formatIsoShort,
  formatPathSummary,
  formatPercent,
  formatPeriodLabel,
  formatSourceName,
  getDriverLabel,
  getNodeKindMeta,
  getProvenanceMeta,
  resolveFrontierTracePair,
  safeExternalUrl,
  type IngestProgressState,
} from './ui-helpers.js';
import {
  ChevronRightIcon,
  CloseIcon,
  CrosshairIcon,
  ExternalLinkIcon,
  RefreshIcon,
  RouteIcon,
  SparkIcon,
} from './Icons.js';

export interface RightInspectorDossierProps {
  selectedNode: GraphNode | null;
  selectedEdge: GraphEdge | null;
  nodeDetail: NodeDetailResponse | null;
  nodeDetailLoading: boolean;
  nodeDetailError: string | null;
  allNodes: ReadonlyArray<GraphNode>;
  allEdges: ReadonlyArray<GraphEdge>;
  nodeById: ReadonlyMap<string, GraphNode>;
  leaderboard: ReadonlyArray<BottleneckLeaderboardEntry>;
  ingest: IngestProgressState;
  tracedPath: TracedPathState | null;
  tracingPath: boolean;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onRefreshNode: (nodeId: string) => void;
  onTracePath: (fromId: string, toId: string) => void;
  onClearPath: () => void;
}

const TRL_STEPS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

function partitionPapers(papers: ReadonlyArray<PaperEvidence>) {
  const arxiv: PaperEvidence[] = [];
  const patents: PaperEvidence[] = [];
  const labAndOther: PaperEvidence[] = [];
  for (const p of papers) {
    if (p.source === 'arxiv') arxiv.push(p);
    else if (p.source === 'google_patents') patents.push(p);
    else labAndOther.push(p);
  }
  return { arxiv, patents, labAndOther };
}

export function RightInspectorDossier({
  selectedNode,
  selectedEdge,
  nodeDetail,
  nodeDetailLoading,
  nodeDetailError,
  allNodes,
  allEdges,
  nodeById,
  leaderboard,
  ingest,
  tracedPath,
  tracingPath,
  onClose,
  onSelectNode,
  onSelectEdge,
  onRefreshNode,
  onTracePath,
  onClearPath,
}: RightInspectorDossierProps) {
  const activeNode =
    selectedNode && nodeDetail?.node.id === selectedNode.id
      ? nodeDetail.node
      : selectedNode;

  // Close dossier on Escape
  useEffect(() => {
    if (!activeNode && !selectedEdge) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeNode, selectedEdge, onClose]);

  const sparkline = useMemo(() => {
    if (!activeNode) return null;
    const rawSeries =
      activeNode.signals.wikimediaMonthly.length > 0
        ? activeNode.signals.wikimediaMonthly
        : activeNode.scores.completeMonthlySeries;
    return buildSparklineGeometry(rawSeries, {
      width: 340,
      height: 68,
      maxPoints: 12,
    });
  }, [activeNode]);

  const breadcrumbs = useMemo(() => {
    if (!activeNode) return [];
    const trail: GraphNode[] = [];
    const cont = nodeById.get(activeNode.continentId);
    if (cont && cont.id !== activeNode.id) trail.push(cont);
    if (activeNode.countryId && activeNode.countryId !== activeNode.id) {
      const ctry = nodeById.get(activeNode.countryId);
      if (ctry) trail.push(ctry);
    }
    return trail;
  }, [activeNode, nodeById]);

  const connectedEdges = useMemo(() => {
    if (!activeNode) return [];
    if (nodeDetail?.node.id === activeNode.id) {
      const seen = new Set<string>();
      const combined: GraphEdge[] = [];
      for (const e of [...nodeDetail.outgoingEdges, ...nodeDetail.incomingEdges]) {
        if (!seen.has(e.id)) {
          seen.add(e.id);
          combined.push(e);
        }
      }
      return combined;
    }
    return allEdges.filter(
      (e) => e.sourceId === activeNode.id || e.targetId === activeNode.id
    );
  }, [activeNode, nodeDetail, allEdges]);

  const tracePair = useMemo(() => {
    if (!activeNode) return null;
    return resolveFrontierTracePair(activeNode, allNodes, leaderboard);
  }, [activeNode, allNodes, leaderboard]);

  if (!activeNode && !selectedEdge) return null;

  // ---------- Edge Inspector Mode ----------
  if (!activeNode && selectedEdge) {
    const srcNode = nodeById.get(selectedEdge.sourceId);
    const dstNode = nodeById.get(selectedEdge.targetId);
    const provMeta = getProvenanceMeta(selectedEdge.freshness);
    const isBridge = selectedEdge.kind === 'frontier_bridge';

    return (
      <aside
        className="dossier glass-panel"
        role="dialog"
        aria-modal="false"
        aria-label={`Lane details for ${selectedEdge.name}`}
      >
        <div className="dossier__header">
          <div className="dossier__topbar">
            <span className={`kind-chip ${isBridge ? 'kind-chip--frontier' : 'kind-chip--city'}`}>
              {isBridge ? 'FRONTIER BRIDGE' : 'SOLUTION ROAD'}
            </span>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={onClose}
              aria-label="Close inspector dossier"
            >
              <CloseIcon size={15} />
            </button>
          </div>
          <h2 className="dossier__title">{selectedEdge.name}</h2>
          <p className="dossier__desc">{selectedEdge.description}</p>
          <div className="dossier__actions">
            <span className={provMeta.className}>{provMeta.label}</span>
            {selectedEdge.isCrossContinent && (
              <span className="tag-pill">Cross-Continent</span>
            )}
            {!selectedEdge.isCrossContinent && selectedEdge.isCrossCountry && (
              <span className="tag-pill">Cross-Country</span>
            )}
            {srcNode && dstNode && (
              <button
                type="button"
                className="btn btn--frontier btn--sm"
                disabled={tracingPath}
                onClick={() => onTracePath(srcNode.id, dstNode.id)}
              >
                <RouteIcon size={13} />
                <span>{tracingPath ? 'Tracing...' : 'Highlight Path'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="dossier__body scroll-thin">
          <section className="dossier-card">
            <h3 className="dossier-card__title">Endpoints</h3>
            <div className="connection-list">
              {srcNode && (
                <button
                  type="button"
                  className="connection-row"
                  onClick={() => onSelectNode(srcNode.id)}
                >
                  <span className="connection-row__info">
                    <span className="connection-row__name">{srcNode.name}</span>
                    <span className="connection-row__sub">Origin · {getNodeKindMeta(srcNode.kind).label}</span>
                  </span>
                  <ChevronRightIcon size={14} />
                </button>
              )}
              {dstNode && (
                <button
                  type="button"
                  className="connection-row"
                  onClick={() => onSelectNode(dstNode.id)}
                >
                  <span className="connection-row__info">
                    <span className="connection-row__name">{dstNode.name}</span>
                    <span className="connection-row__sub">Target · {getNodeKindMeta(dstNode.kind).label}</span>
                  </span>
                  <ChevronRightIcon size={14} />
                </button>
              )}
            </div>
          </section>

          <section className="dossier-card">
            <h3 className="dossier-card__title">Lane Telemetry</h3>
            <div className="evidence-grid">
              <div className="metric-tile">
                <span className="metric-tile__label">Traffic Score</span>
                <span className="metric-tile__val">{selectedEdge.trafficScore.toFixed(1)}/100</span>
              </div>
              <div className="metric-tile">
                <span className="metric-tile__label">Volume</span>
                <span className="metric-tile__val">{formatCompactNumber(selectedEdge.trafficVolume)}</span>
              </div>
              <div className="metric-tile">
                <span className="metric-tile__label">30d Growth</span>
                <span className="metric-tile__val metric-tile__val--up">
                  {formatPercent(selectedEdge.growthPct30d, { signed: true })}
                </span>
              </div>
              <div className="metric-tile">
                <span className="metric-tile__label">Congestion Risk</span>
                <span className="metric-tile__val">{selectedEdge.congestionScore.toFixed(1)}</span>
              </div>
              {selectedEdge.catalystStrength !== undefined && (
                <div className="metric-tile">
                  <span className="metric-tile__label">Catalyst Strength</span>
                  <span className="metric-tile__val">
                    {Math.round(selectedEdge.catalystStrength * 100)}%
                  </span>
                </div>
              )}
              {selectedEdge.etaYears !== undefined && (
                <div className="metric-tile">
                  <span className="metric-tile__label">Horizon ETA</span>
                  <span className="metric-tile__val">{selectedEdge.etaYears} yrs</span>
                </div>
              )}
            </div>
            {(selectedEdge.techStack || selectedEdge.mechanism) && (
              <p className="thesis-box">
                {selectedEdge.techStack
                  ? `Stack: ${selectedEdge.techStack}`
                  : `Catalyst Mechanism: ${selectedEdge.mechanism}`}
              </p>
            )}
          </section>

          {selectedEdge.signals?.recentRepos && selectedEdge.signals.recentRepos.length > 0 && (
            <section className="dossier-card">
              <h3 className="dossier-card__title">Lane GitHub Repositories</h3>
              <div className="evidence-list">
                {selectedEdge.signals.recentRepos.map((repo) => {
                  const href = safeExternalUrl(repo.url);
                  if (!href) return null;
                  return (
                    <a
                      key={repo.fullName}
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="evidence-item"
                    >
                      <span className="evidence-item__title">
                        <span>{repo.fullName}</span>
                        <ExternalLinkIcon size={12} />
                      </span>
                      <span className="evidence-item__meta">
                        <span>★ {formatCompactNumber(repo.stars)}</span>
                        {repo.pushedAt && <span>Pushed {repo.pushedAt.slice(0, 10)}</span>}
                      </span>
                    </a>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </aside>
    );
  }

  if (!activeNode) return null;

  // ---------- Node Inspector Mode ----------
  const kindMeta = getNodeKindMeta(activeNode.kind);
  const provMeta = getProvenanceMeta(activeNode.freshness);
  const { bottleneck, trl, trlLabel, trlConfidence } = activeNode.scores;
  const gauge = buildRadialGaugeMetrics(bottleneck.score, 88, 7);
  const gaugeColor =
    bottleneck.severity === 'critical'
      ? '#f87171'
      : bottleneck.severity === 'high'
        ? '#fb923c'
        : bottleneck.severity === 'moderate'
          ? '#facc15'
          : '#2dd4bf';

  const isRefreshingNode =
    ingest.running &&
    (ingest.targetId === activeNode.id || ingest.currentEntityId === activeNode.id);

  const provenanceEntries = Object.entries(activeNode.signals.provenance);
  const papers = activeNode.signals.recentPapers ?? [];
  const { arxiv, patents, labAndOther } = partitionPapers(papers);
  const repos = activeNode.signals.recentRepos ?? [];
  const filings = activeNode.signals.recentFilings ?? [];
  const ventureLinks = activeNode.signals.recentLinks ?? [];
  const pathSummary = tracedPath ? formatPathSummary(tracedPath.path) : null;

  const breakdownRows = [
    { label: 'Demand Pressure', weight: '35%', val: bottleneck.breakdown.demandPressure, color: '#38bdf8' },
    { label: 'Solution Deficit', weight: '30%', val: bottleneck.breakdown.solutionDeficit, color: '#fb923c' },
    { label: 'Frontier Catalyst', weight: '20%', val: bottleneck.breakdown.frontierCatalyst, color: '#a78bfa' },
    { label: 'Capital Friction', weight: '15%', val: bottleneck.breakdown.capitalFriction, color: '#facc15' },
  ];

  return (
    <aside
      className="dossier glass-panel"
      role="dialog"
      aria-modal="false"
      aria-label={`Dossier inspector for ${activeNode.name}`}
    >
      <div className="dossier__header">
        <div className="dossier__topbar">
          <nav className="breadcrumbs" aria-label="Node hierarchy breadcrumb">
            {breadcrumbs.map((ancestor) => (
              <span key={ancestor.id} style={{ display: 'inline-flex', alignItems: 'center' }}>
                <button
                  type="button"
                  className="breadcrumbs__btn"
                  onClick={() => onSelectNode(ancestor.id)}
                >
                  {ancestor.shortName}
                </button>
                <ChevronRightIcon size={11} />
              </span>
            ))}
            <span className={kindMeta.className}>{kindMeta.label}</span>
          </nav>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onClose}
            aria-label="Close inspector dossier"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="dossier__title-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span
              className="dot"
              style={{ background: activeNode.color, width: 10, height: 10 }}
              aria-hidden="true"
            />
            <h2 className="dossier__title">{activeNode.name}</h2>
          </div>
          <span className={provMeta.className}>{provMeta.label}</span>
        </div>

        <p className="dossier__desc">{activeNode.description}</p>

        {activeNode.tags.length > 0 && (
          <div className="dossier__tags">
            {activeNode.tags.slice(0, 6).map((tag) => (
              <span key={tag} className="tag-pill">
                #{tag}
              </span>
            ))}
          </div>
        )}

        <div className="dossier__actions">
          <button
            type="button"
            className="btn btn--accent btn--sm"
            disabled={isRefreshingNode}
            onClick={() => onRefreshNode(activeNode.id)}
          >
            <RefreshIcon size={12} className={isRefreshingNode ? 'spin' : undefined} />
            <span>{isRefreshingNode ? 'Refreshing...' : 'Refresh Live Now'}</span>
          </button>

          {tracePair && (
            <button
              type="button"
              className="btn btn--frontier btn--sm"
              disabled={tracingPath}
              onClick={() => onTracePath(tracePair.fromId, tracePair.toId)}
            >
              <RouteIcon size={12} />
              <span>{tracingPath ? 'Tracing...' : 'Trace Frontier → Market Path'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="dossier__body scroll-thin">
        {nodeDetailLoading && (
          <div className="prov-chip" role="status">
            <RefreshIcon size={11} className="spin" />
            <span>Syncing fresh server dossier...</span>
          </div>
        )}

        {nodeDetailError && (
          <div className="toast toast--error" role="alert">
            <span>Detail fetch note: {nodeDetailError}</span>
          </div>
        )}

        {/* Active Traced Path Chain */}
        {tracedPath && pathSummary && (
          <section className="path-box" aria-label="Highlighted path result">
            <div className="dossier-card__head">
              <span className="dossier-card__title" style={{ color: '#ede9fe' }}>
                <RouteIcon size={12} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                Active Path Trace
              </span>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={onClearPath}
              >
                Clear Path
              </button>
            </div>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#f8fafc' }}>
              {pathSummary.headline}
            </div>
            <div className="mono" style={{ fontSize: 10.5, color: '#ddd6fe' }}>
              {pathSummary.detail}
              {tracedPath.usedClientFallback ? ' · Client pathfinder' : ''}
            </div>
            {tracedPath.path.found && (
              <div className="path-steps">
                {tracedPath.path.steps.map((step, idx) => (
                  <button
                    key={`${step.nodeId}-${idx}`}
                    type="button"
                    className="path-step-btn"
                    onClick={() => onSelectNode(step.nodeId)}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span className="mono" style={{ color: '#c4b5fd', fontSize: 10 }}>
                        {idx + 1}.
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {step.nodeName}
                      </span>
                    </span>
                    <span className="mono" style={{ fontSize: 10, color: '#cbd5e1', flexShrink: 0 }}>
                      {step.edgeKind === 'frontier_bridge'
                        ? 'BRIDGE'
                        : step.edgeKind === 'road'
                          ? 'ROAD'
                          : 'START'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Provenance Strip */}
        <section className="dossier-card" aria-label="Signal provenance">
          <div className="dossier-card__head">
            <h3 className="dossier-card__title">Provenance &amp; Freshness</h3>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--slg-ink-secondary)' }}>
              {Math.round(activeNode.signalCoveragePct)}% live/cached
            </span>
          </div>
          <div className="provenance-strip">
            <div className="provenance-strip__top">
              <span className="mono" style={{ fontSize: 10.5, color: 'var(--slg-ink-muted)' }}>
                Updated {formatIsoShort(activeNode.signals.updatedAt)}
              </span>
            </div>
            <div className="provenance-chips">
              {provenanceEntries.map(([bucket, info]) => {
                const pm = getProvenanceMeta(info.status);
                const href = safeExternalUrl(info.url);
                const content = (
                  <>
                    <span
                      className="dot"
                      style={{ background: pm.dotColor, width: 5, height: 5 }}
                      aria-hidden="true"
                    />
                    <span>{bucket}: {formatSourceName(info.source)}</span>
                  </>
                );
                return href ? (
                  <a
                    key={bucket}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="prov-chip"
                    style={{ textDecoration: 'none' }}
                    title={info.note ?? info.fetchedAt}
                  >
                    {content}
                  </a>
                ) : (
                  <span
                    key={bucket}
                    className="prov-chip"
                    title={info.note ?? info.fetchedAt}
                  >
                    {content}
                  </span>
                );
              })}
            </div>
          </div>
        </section>

        {/* Bottleneck Disruption Score Gauge + Breakdown */}
        <section className="dossier-card" aria-label="Bottleneck disruption score">
          <div className="dossier-card__head">
            <h3 className="dossier-card__title">Bottleneck Disruption Score</h3>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--slg-ink-secondary)' }}>
              Led by {getDriverLabel(bottleneck.dominantDriver)}
            </span>
          </div>

          <div className="gauge-layout">
            <div className="radial-gauge" aria-label={`Score ${bottleneck.score.toFixed(1)} out of 100`}>
              <svg width={gauge.size} height={gauge.size} viewBox={`0 0 ${gauge.size} ${gauge.size}`}>
                <circle
                  cx={gauge.center}
                  cy={gauge.center}
                  r={gauge.radius}
                  fill="none"
                  stroke="rgba(51, 65, 85, 0.72)"
                  strokeWidth={7}
                />
                <circle
                  cx={gauge.center}
                  cy={gauge.center}
                  r={gauge.radius}
                  fill="none"
                  stroke={gaugeColor}
                  strokeWidth={7}
                  strokeLinecap="round"
                  strokeDasharray={gauge.circumference}
                  strokeDashoffset={gauge.dashOffset}
                  transform={`rotate(-90 ${gauge.center} ${gauge.center})`}
                />
              </svg>
              <div className="radial-gauge__center">
                <span className="radial-gauge__value">{gauge.clampedScore.toFixed(1)}</span>
                <span className="radial-gauge__sub">{bottleneck.severity.toUpperCase()}</span>
              </div>
            </div>

            <div className="breakdown-list">
              {breakdownRows.map((row) => (
                <div key={row.label} className="breakdown-row">
                  <div className="breakdown-row__meta">
                    <span>
                      {row.label} <span style={{ color: 'var(--slg-ink-muted)' }}>({row.weight})</span>
                    </span>
                    <span className="mono">{row.val.toFixed(0)}</span>
                  </div>
                  <div className="score-bar" aria-hidden="true">
                    <div
                      className="score-bar__fill"
                      style={{ width: `${Math.min(100, row.val)}%`, background: row.color }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <p className="thesis-box">{bottleneck.thesis}</p>
        </section>

        {/* 12-Month Wikimedia Search Demand Sparkline */}
        <section className="dossier-card" aria-label="Wikimedia search demand">
          <div className="dossier-card__head">
            <h3 className="dossier-card__title">Wikimedia Search Demand (12m)</h3>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--slg-ink-muted)' }}>
              Latest {formatPeriodLabel(sparkline?.trend.latestCompletePeriod)}
            </span>
          </div>

          {sparkline && !sparkline.isEmpty ? (
            <>
              <div className="sparkline-metrics">
                <div className="metric-tile">
                  <span className="metric-tile__label">Total Views</span>
                  <span className="metric-tile__val">
                    {formatCompactNumber(sparkline.totalViews)}
                  </span>
                </div>
                <div className="metric-tile">
                  <span className="metric-tile__label">MoM Velocity</span>
                  <span
                    className={`metric-tile__val ${
                      (sparkline.trend.momPct ?? 0) > 0
                        ? 'metric-tile__val--up'
                        : (sparkline.trend.momPct ?? 0) < 0
                          ? 'metric-tile__val--down'
                          : ''
                    }`}
                  >
                    {formatPercent(sparkline.trend.momPct, { signed: true })}
                  </span>
                </div>
                <div className="metric-tile">
                  <span className="metric-tile__label">YoY Velocity</span>
                  <span
                    className={`metric-tile__val ${
                      (sparkline.trend.yoyPct ?? 0) > 0
                        ? 'metric-tile__val--up'
                        : (sparkline.trend.yoyPct ?? 0) < 0
                          ? 'metric-tile__val--down'
                          : ''
                    }`}
                  >
                    {formatPercent(sparkline.trend.yoyPct, { signed: true })}
                  </span>
                </div>
              </div>

              <svg
                className="sparkline-svg"
                viewBox={`0 0 ${sparkline.width} ${sparkline.height}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={`Wikimedia monthly views sparkline totaling ${formatCompactNumber(sparkline.totalViews)} views`}
              >
                <defs>
                  <linearGradient id="slg-spark-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                <path d={sparkline.areaPath} fill="url(#slg-spark-fill)" />
                <path
                  d={sparkline.linePath}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {sparkline.lastPoint && (
                  <circle
                    cx={sparkline.lastPoint.x}
                    cy={sparkline.lastPoint.y}
                    r={3.5}
                    fill="#7dd3fc"
                    stroke="#070b14"
                    strokeWidth={1.5}
                  />
                )}
              </svg>

              <div className="sparkline-foot mono">
                <span>Min {formatCompactNumber(sparkline.minValue)}</span>
                <span>Avg {formatCompactNumber(sparkline.avgViews)}/mo</span>
                <span>Max {formatCompactNumber(sparkline.maxValue)}</span>
              </div>
              {sparkline.trend.droppedIncompletePeriods.length > 0 && (
                <div style={{ fontSize: 10.5, color: 'var(--slg-ink-muted)' }}>
                  Incomplete current month(s) excluded:{' '}
                  <span className="mono">
                    {sparkline.trend.droppedIncompletePeriods.join(', ')}
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="empty-state">No complete monthly pageview series available yet.</div>
          )}
        </section>

        {/* Frontier Readiness Ladder (TRL 1–9) */}
        <section className="dossier-card" aria-label="Technology readiness level">
          <div className="dossier-card__head">
            <h3 className="dossier-card__title">
              <SparkIcon size={11} style={{ marginRight: 5, verticalAlign: 'middle' }} />
              Technology Readiness (TRL 1–9)
            </h3>
            <span className="mono" style={{ fontSize: 10.5, color: '#ddd6fe' }}>
              TRL {trl} · {Math.round(trlConfidence * 100)}% conf
            </span>
          </div>
          <div className="trl-ladder" role="img" aria-label={`TRL ${trl} of 9: ${trlLabel}`}>
            {TRL_STEPS.map((level) => (
              <div
                key={level}
                className={`trl-step ${
                  level === trl ? 'trl-step--current' : level < trl ? 'trl-step--filled' : ''
                }`}
              >
                {level}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--slg-ink-secondary)' }}>
            <span>{trlLabel}</span>
            {activeNode.horizonYears !== undefined && (
              <span className="mono" style={{ color: '#ddd6fe' }}>
                ETA {activeNode.horizonYears}y
              </span>
            )}
          </div>
        </section>

        {/* World Bank / OpenAlex Macro Metrics */}
        <section className="dossier-card" aria-label="Macro and scholarly baseline">
          <h3 className="dossier-card__title">
            {activeNode.kind === 'continent'
              ? 'Industry Macro (World Bank & OpenAlex)'
              : 'Macro & Scholarly Context'}
          </h3>
          <div className="evidence-grid">
            <div className="metric-tile">
              <span className="metric-tile__label">World Bank Signal</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.worldBankValue)}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">OpenAlex Works/yr</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.openAlexWorksPerYear)}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">Google Trends</span>
              <span className="metric-tile__val">
                {activeNode.signals.googleTrendsScore.toFixed(0)}/100
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">Lab Breakthrough</span>
              <span className="metric-tile__val">
                {activeNode.signals.labBreakthroughIndex.toFixed(0)}/100
              </span>
            </div>
          </div>
        </section>

        {/* SEC EDGAR Form D + HN / TechCrunch Venture Evidence */}
        <section className="dossier-card" aria-label="Venture and capital filings">
          <h3 className="dossier-card__title">SEC EDGAR &amp; Venture Signals</h3>
          <div className="evidence-grid">
            <div className="metric-tile">
              <span className="metric-tile__label">Form D Filings (90d)</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.secFormDCount90d)}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">Capital Friction</span>
              <span className="metric-tile__val">
                {activeNode.signals.secCapitalFrictionIndex.toFixed(0)}/100
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">HN Mentions (30d)</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.hnMentions30d)}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">TechCrunch (30d)</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.techCrunchMentions30d)}
              </span>
            </div>
          </div>

          {filings.length > 0 && (
            <div className="evidence-list">
              {filings.map((filing, idx) => {
                const href = safeExternalUrl(filing.url);
                if (!href) return null;
                return (
                  <a
                    key={`${filing.entityName}-${idx}`}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="evidence-item"
                  >
                    <span className="evidence-item__title">
                      <span>{filing.entityName}</span>
                      <ExternalLinkIcon size={12} />
                    </span>
                    <span className="evidence-item__meta">
                      <span>Form {filing.formType}</span>
                      <span>{filing.filedAt.slice(0, 10)}</span>
                      {filing.amountRaisedUsd !== undefined && (
                        <span>{formatCurrencyUsd(filing.amountRaisedUsd)}</span>
                      )}
                      {filing.location && <span>{filing.location}</span>}
                    </span>
                  </a>
                );
              })}
            </div>
          )}

          {ventureLinks.length > 0 && (
            <div className="evidence-list">
              {ventureLinks.map((link, idx) => {
                const href = safeExternalUrl(link.url);
                if (!href) return null;
                return (
                  <a
                    key={`${link.url}-${idx}`}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="evidence-item"
                  >
                    <span className="evidence-item__title">
                      <span>{link.title}</span>
                      <ExternalLinkIcon size={12} />
                    </span>
                    <span className="evidence-item__meta">
                      <span>{formatSourceName(link.source)}</span>
                      {link.publishedAt && <span>{link.publishedAt.slice(0, 10)}</span>}
                      {link.metric && <span>{link.metric}</span>}
                    </span>
                  </a>
                );
              })}
            </div>
          )}
        </section>

        {/* GitHub Top Repos & npm Downloads */}
        <section className="dossier-card" aria-label="GitHub and npm engineering supply">
          <h3 className="dossier-card__title">Engineering Supply (GitHub &amp; npm)</h3>
          <div className="evidence-grid">
            <div className="metric-tile">
              <span className="metric-tile__label">GitHub Repos</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.githubRepos)}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">Top-10 Stars</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.githubStarsTop10)}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">npm Weekly DL</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.npmWeeklyDownloads)}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">Active Repo Ratio</span>
              <span className="metric-tile__val">
                {Math.round(activeNode.signals.githubActiveRatio * 100)}%
              </span>
            </div>
          </div>

          {repos.length > 0 && (
            <div className="evidence-list">
              {repos.map((repo) => {
                const href = safeExternalUrl(repo.url);
                if (!href) return null;
                return (
                  <a
                    key={repo.fullName}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="evidence-item"
                  >
                    <span className="evidence-item__title">
                      <span>{repo.fullName}</span>
                      <ExternalLinkIcon size={12} />
                    </span>
                    {repo.description && (
                      <span className="evidence-item__sub">{repo.description}</span>
                    )}
                    <span className="evidence-item__meta">
                      <span>★ {formatCompactNumber(repo.stars)}</span>
                      {repo.forks !== undefined && (
                        <span>Forks {formatCompactNumber(repo.forks)}</span>
                      )}
                      {repo.language && <span>{repo.language}</span>}
                      {repo.pushedAt && <span>Pushed {repo.pushedAt.slice(0, 10)}</span>}
                    </span>
                  </a>
                );
              })}
            </div>
          )}
        </section>

        {/* Frontier Preprints, Patents & Lab Breakthroughs */}
        <section className="dossier-card" aria-label="Research preprints, patents, and lab news">
          <h3 className="dossier-card__title">
            arXiv, Patents &amp; Lab Breakthroughs
          </h3>
          <div className="evidence-grid">
            <div className="metric-tile">
              <span className="metric-tile__label">arXiv (90d)</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.arxivPapers90d)}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">Google Patents</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.patentCount)}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">HF Daily Hits</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.hfDailyPaperHits)}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile__label">MIT News Hits</span>
              <span className="metric-tile__val">
                {formatCompactNumber(activeNode.signals.mitNewsHits)}
              </span>
            </div>
          </div>

          {[
            { heading: 'arXiv Preprints', items: arxiv },
            { heading: 'Patents', items: patents },
            { heading: 'HF Papers, MIT News & Scholarly', items: labAndOther },
          ].map(
            (group) =>
              group.items.length > 0 && (
                <div key={group.heading} className="evidence-list">
                  <div
                    className="mono"
                    style={{ fontSize: 10, color: 'var(--slg-ink-muted)', marginTop: 2 }}
                  >
                    {group.heading}
                  </div>
                  {group.items.map((paper, idx) => {
                    const href = safeExternalUrl(paper.url);
                    if (!href) return null;
                    return (
                      <a
                        key={`${paper.url}-${idx}`}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="evidence-item"
                      >
                        <span className="evidence-item__title">
                          <span>{paper.title}</span>
                          <ExternalLinkIcon size={12} />
                        </span>
                        <span className="evidence-item__meta">
                          <span>{formatSourceName(paper.source)}</span>
                          {paper.publishedAt && <span>{paper.publishedAt.slice(0, 10)}</span>}
                          {paper.venueOrCode && <span>{paper.venueOrCode}</span>}
                          {paper.citations !== undefined && (
                            <span>{formatCompactNumber(paper.citations)} cites</span>
                          )}
                        </span>
                      </a>
                    );
                  })}
                </div>
              )
          )}
        </section>

        {/* Connected Roads & Frontier Bridges */}
        <section className="dossier-card" aria-label="Connected roads and frontier bridges">
          <div className="dossier-card__head">
            <h3 className="dossier-card__title">Connected Lanes &amp; Bridges</h3>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--slg-ink-muted)' }}>
              {connectedEdges.length}
            </span>
          </div>

          {connectedEdges.length === 0 ? (
            <div className="empty-state">
              {nodeDetail?.children.length
                ? 'Select a nested region below to explore road lanes.'
                : 'No direct roads or frontier bridges attached.'}
            </div>
          ) : (
            <div className="connection-list">
              {connectedEdges.map((edge) => {
                const otherId =
                  edge.sourceId === activeNode.id ? edge.targetId : edge.sourceId;
                const other = nodeById.get(otherId);
                const isBridge = edge.kind === 'frontier_bridge';
                return (
                  <div key={edge.id} style={{ display: 'flex', gap: 5 }}>
                    <button
                      type="button"
                      className="connection-row"
                      style={{ flex: 1 }}
                      onClick={() => (other ? onSelectNode(other.id) : onSelectEdge(edge.id))}
                    >
                      <span className="connection-row__info">
                        <span className="connection-row__name">
                          {other?.name ?? edge.name}
                        </span>
                        <span className="connection-row__sub">
                          {isBridge ? 'Frontier Bridge' : edge.name} · Traffic{' '}
                          {edge.trafficScore.toFixed(0)}
                        </span>
                      </span>
                      <span className={`kind-chip ${isBridge ? 'kind-chip--frontier' : 'kind-chip--city'}`}>
                        {isBridge ? 'BRIDGE' : 'ROAD'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      title={`Inspect ${edge.name}`}
                      aria-label={`Inspect lane ${edge.name}`}
                      onClick={() => onSelectEdge(edge.id)}
                    >
                      <CrosshairIcon size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {nodeDetail && nodeDetail.children.length > 0 && (
            <div className="connection-list" style={{ marginTop: 6 }}>
              <div className="mono" style={{ fontSize: 10, color: 'var(--slg-ink-muted)' }}>
                Nested Sub-Regions ({nodeDetail.children.length})
              </div>
              {nodeDetail.children.slice(0, 12).map((child) => (
                <button
                  key={child.id}
                  type="button"
                  className="connection-row"
                  onClick={() => onSelectNode(child.id)}
                >
                  <span className="connection-row__info">
                    <span className="connection-row__name">{child.name}</span>
                    <span className="connection-row__sub">
                      {getNodeKindMeta(child.kind).label} · TRL {child.trl}
                    </span>
                  </span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--slg-ink-secondary)' }}>
                    {child.bottleneckScore.toFixed(1)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
