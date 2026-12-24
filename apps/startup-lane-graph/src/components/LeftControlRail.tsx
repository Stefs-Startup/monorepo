import { useMemo } from 'react';
import type {
  BottleneckLeaderboardEntry,
  GraphNode,
  ProvenanceStatus,
  SourceHealthSummary,
} from '../shared/types.js';
import type { LayerVisibility, SceneFilterState } from '../shared/webgl-contract.js';
import {
  buildLayerToggleItems,
  filterAndRankLeaderboard,
  formatLatencyMs,
  formatRelativeTime,
  getSeverityMeta,
  getSourceStatusMeta,
  type IngestProgressState,
} from './ui-helpers.js';
import { CloseIcon, LayersIcon, PanelLeftIcon } from './Icons.js';

export interface LeftControlRailProps {
  open: boolean;
  onToggleOpen: () => void;
  filter: SceneFilterState;
  onChangeLayers: (next: LayerVisibility) => void;
  onChangeFilter: (patch: Partial<SceneFilterState>) => void;
  onResetFilters: () => void;
  continents: ReadonlyArray<GraphNode>;
  leaderboard: ReadonlyArray<BottleneckLeaderboardEntry>;
  sources: ReadonlyArray<SourceHealthSummary>;
  ingest: IngestProgressState;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

const FRESHNESS_OPTIONS: ReadonlyArray<{ id: 'all' | ProvenanceStatus; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'cached', label: 'Cached' },
  { id: 'baseline', label: 'Base' },
];

export function LeftControlRail({
  open,
  onToggleOpen,
  filter,
  onChangeLayers,
  onChangeFilter,
  onResetFilters,
  continents,
  leaderboard,
  sources,
  ingest,
  selectedNodeId,
  onSelectNode,
}: LeftControlRailProps) {
  const layerItems = useMemo(() => buildLayerToggleItems(), []);

  const ranked = useMemo(
    () =>
      filterAndRankLeaderboard(leaderboard, {
        continentIds: filter.continentIds,
        minBottleneck: filter.minBottleneck,
        minTrl: filter.minTrl,
        maxTrl: filter.maxTrl,
        limit: 12,
      }),
    [leaderboard, filter.continentIds, filter.minBottleneck, filter.minTrl, filter.maxTrl]
  );

  const continentColorById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of continents) {
      map[c.id] = c.color;
    }
    return map;
  }, [continents]);

  const hasActiveFilter =
    filter.continentIds.length > 0 ||
    filter.minBottleneck > 0 ||
    filter.minTrl > 1 ||
    filter.maxTrl < 9 ||
    filter.freshnessFilter !== 'all';

  if (!open) {
    return (
      <button
        type="button"
        className="rail-toggle glass-panel"
        onClick={onToggleOpen}
        aria-expanded={false}
        aria-controls="slg-left-rail"
      >
        <PanelLeftIcon size={15} />
        <span>Layers &amp; Signals</span>
      </button>
    );
  }

  const toggleContinent = (continentId: string) => {
    const exists = filter.continentIds.includes(continentId);
    const next = exists
      ? filter.continentIds.filter((id) => id !== continentId)
      : [...filter.continentIds, continentId];
    onChangeFilter({ continentIds: next });
  };

  return (
    <aside
      id="slg-left-rail"
      className="left-rail glass-panel"
      aria-label="Layer visibility, filters, bottlenecks, and source health"
    >
      <div className="left-rail__header">
        <h2 className="left-rail__title">
          <LayersIcon size={14} />
          <span>Observatory Controls</span>
        </h2>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={onToggleOpen}
          aria-label="Collapse control rail"
        >
          <CloseIcon size={15} />
        </button>
      </div>

      <div className="left-rail__body scroll-thin">
        {/* Layer Visibility (all 9 frozen LayerVisibility booleans) */}
        <section className="panel-section" aria-label="Layer visibility">
          <div className="panel-section__head">
            <h3 className="panel-section__label">Layers ({layerItems.length})</h3>
          </div>
          <div className="layer-grid">
            {layerItems.map((item) => {
              const active = filter.layers[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={active}
                  title={item.hint}
                  className={`layer-chip ${active ? 'layer-chip--on' : ''} ${
                    item.key === 'labels' ? 'layer-chip--full' : ''
                  }`}
                  onClick={() =>
                    onChangeLayers({
                      ...filter.layers,
                      [item.key]: !active,
                    })
                  }
                >
                  <span
                    className="dot"
                    style={{
                      background: active ? item.swatchColor : 'rgba(148, 163, 184, 0.35)',
                    }}
                    aria-hidden="true"
                  />
                  <span className="layer-chip__label">{item.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Filters */}
        <section className="panel-section" aria-label="Signal filters">
          <div className="panel-section__head">
            <h3 className="panel-section__label">Filters</h3>
            {hasActiveFilter && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={onResetFilters}
              >
                Reset
              </button>
            )}
          </div>

          <div className="filter-row">
            <div className="filter-row__meta">
              <label htmlFor="slg-min-bottleneck">Min Bottleneck Score</label>
              <span className="mono">{filter.minBottleneck}</span>
            </div>
            <input
              id="slg-min-bottleneck"
              type="range"
              min={0}
              max={100}
              step={1}
              value={filter.minBottleneck}
              className="range-input"
              onChange={(e) =>
                onChangeFilter({ minBottleneck: Number(e.target.value) })
              }
            />
          </div>

          <div className="trl-pair">
            <div className="filter-row">
              <div className="filter-row__meta">
                <label htmlFor="slg-min-trl">Min TRL</label>
                <span className="mono">{filter.minTrl}</span>
              </div>
              <input
                id="slg-min-trl"
                type="range"
                min={1}
                max={9}
                step={1}
                value={filter.minTrl}
                className="range-input"
                onChange={(e) => {
                  const val = Number(e.target.value);
                  onChangeFilter({
                    minTrl: val,
                    maxTrl: Math.max(val, filter.maxTrl),
                  });
                }}
              />
            </div>

            <div className="filter-row">
              <div className="filter-row__meta">
                <label htmlFor="slg-max-trl">Max TRL</label>
                <span className="mono">{filter.maxTrl}</span>
              </div>
              <input
                id="slg-max-trl"
                type="range"
                min={1}
                max={9}
                step={1}
                value={filter.maxTrl}
                className="range-input"
                onChange={(e) => {
                  const val = Number(e.target.value);
                  onChangeFilter({
                    maxTrl: val,
                    minTrl: Math.min(val, filter.minTrl),
                  });
                }}
              />
            </div>
          </div>

          <div className="filter-row">
            <span className="filter-row__meta">Provenance</span>
            <div className="freshness-pills" role="group" aria-label="Provenance filter">
              {FRESHNESS_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={filter.freshnessFilter === opt.id}
                  className={`freshness-pill ${
                    filter.freshnessFilter === opt.id ? 'freshness-pill--active' : ''
                  }`}
                  onClick={() => onChangeFilter({ freshnessFilter: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="filter-row">
            <span className="filter-row__meta">Continents</span>
            <div className="continent-chips">
              {continents.map((cont) => {
                const active = filter.continentIds.includes(cont.id);
                return (
                  <button
                    key={cont.id}
                    type="button"
                    aria-pressed={active}
                    className={`continent-chip ${active ? 'continent-chip--active' : ''}`}
                    onClick={() => toggleContinent(cont.id)}
                  >
                    <span
                      className="dot"
                      style={{ background: cont.color }}
                      aria-hidden="true"
                    />
                    <span>{cont.shortName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Top Bottlenecks Leaderboard */}
        <section className="panel-section" aria-label="Top bottlenecks leaderboard">
          <div className="panel-section__head">
            <h3 className="panel-section__label">Top Bottlenecks</h3>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--slg-ink-muted)' }}>
              {ranked.length} shown
            </span>
          </div>

          {ranked.length === 0 ? (
            <div className="empty-state">No bottlenecks match current filters.</div>
          ) : (
            <div className="leaderboard">
              {ranked.map((entry, idx) => {
                const sev = getSeverityMeta(entry.severity);
                const contColor = continentColorById[entry.continentId] ?? '#38bdf8';
                const selected = entry.nodeId === selectedNodeId;
                return (
                  <button
                    key={entry.nodeId}
                    type="button"
                    className={`leader-item ${selected ? 'leader-item--selected' : ''}`}
                    onClick={() => onSelectNode(entry.nodeId)}
                  >
                    <div className="leader-item__top">
                      <span className="leader-item__identity">
                        <span className="leader-item__rank">#{idx + 1}</span>
                        <span
                          className="dot"
                          style={{ background: contColor }}
                          aria-hidden="true"
                        />
                        <span className="leader-item__name" title={entry.name}>
                          {entry.name}
                        </span>
                      </span>
                      <span className={sev.className}>{sev.shortLabel}</span>
                    </div>
                    <div className="leader-item__bar-row">
                      <div className="score-bar" aria-hidden="true">
                        <div
                          className="score-bar__fill"
                          style={{
                            width: `${Math.min(100, Math.max(0, entry.score))}%`,
                            background: sev.dotColor,
                          }}
                        />
                      </div>
                      <span className="leader-item__score">{entry.score.toFixed(1)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Data Source Pipeline Health */}
        <section className="panel-section" aria-label="Data source pipeline health">
          <div className="panel-section__head">
            <h3 className="panel-section__label">Source Pipeline Health</h3>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--slg-ink-muted)' }}>
              {sources.filter((s) => s.status === 'healthy').length}/{sources.length} ok
            </span>
          </div>

          <div className="source-list">
            {sources.map((src) => {
              const statusMeta = getSourceStatusMeta(src.status);
              const isFetching = ingest.running && ingest.currentSource === src.source;
              const latency = ingest.sourceLatenciesMs[src.source];
              return (
                <div key={src.source} className="source-row">
                  <div className="source-row__top">
                    <span className="source-row__name" title={src.label}>
                      <span
                        className={`dot ${isFetching ? 'dot--pulse' : ''}`}
                        style={{
                          background: isFetching ? '#38bdf8' : statusMeta.dotColor,
                        }}
                        aria-hidden="true"
                      />
                      <span>{src.label}</span>
                    </span>
                    <span className={statusMeta.className}>
                      {isFetching ? 'SYNC' : statusMeta.shortLabel}
                    </span>
                  </div>
                  <div className="source-row__meta">
                    <span>
                      {latency !== undefined ? formatLatencyMs(latency) : `${Math.round(src.cacheHitRate * 100)}% hit`}
                    </span>
                    <span>{src.itemsFetched} items</span>
                    <span>{formatRelativeTime(src.lastSuccessAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </aside>
  );
}
