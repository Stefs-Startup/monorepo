import { useEffect, useMemo, useRef, useState } from 'react';
import type { GraphKpis, GraphNode } from '../shared/types.js';
import type { IngestScope } from '../shared/api-contract.js';
import type { CameraPreset } from '../shared/webgl-contract.js';
import { fuzzySearchNodes } from '../shared/graph-query.js';
import type { SseConnectionState } from '../hooks/useAtlasData.js';
import {
  formatPercent,
  getNodeKindMeta,
  getSeverityMeta,
  type IngestProgressState,
} from './ui-helpers.js';
import {
  BrandMarkIcon,
  ChevronDownIcon,
  CloseIcon,
  RefreshIcon,
  SearchIcon,
} from './Icons.js';

export interface TopCommandBarProps {
  kpis: GraphKpis | null;
  nodes: ReadonlyArray<GraphNode>;
  continentColorById: Readonly<Record<string, string>>;
  cameraPreset: CameraPreset;
  onChangeCameraPreset: (preset: CameraPreset) => void;
  onSelectNode: (nodeId: string) => void;
  onSearchQueryChange: (query: string, matchIds: string[] | null) => void;
  ingest: IngestProgressState;
  sseState: SseConnectionState;
  onTriggerRefresh: (scope: IngestScope) => void;
}

const CAMERA_PRESETS: ReadonlyArray<{ id: CameraPreset; label: string }> = [
  { id: 'atlas', label: 'Atlas 2.5D' },
  { id: 'frontier3d', label: 'Frontier 3D' },
  { id: 'bottlenecks', label: 'Bottleneck Radar' },
  { id: 'topdown', label: 'Top-Down' },
];

const REFRESH_OPTIONS: ReadonlyArray<{
  scope: IngestScope;
  title: string;
  desc: string;
}> = [
  {
    scope: 'quick',
    title: 'Quick Live Sweep',
    desc: 'Priority slice across market, venture, GitHub, trends & frontier',
  },
  {
    scope: 'frontier',
    title: 'Frontier Breakthroughs',
    desc: 'arXiv, Google Patents, Crossref, HF Papers & MIT News',
  },
  {
    scope: 'all',
    title: 'Full Atlas Refresh',
    desc: 'Complete sweep respecting API rate limits and ETag cache',
  },
];

export function TopCommandBar({
  kpis,
  nodes,
  continentColorById,
  cameraPreset,
  onChangeCameraPreset,
  onSelectNode,
  onSearchQueryChange,
  ingest,
  sseState,
  onTriggerRefresh,
}: TopCommandBarProps) {
  const [rawQuery, setRawQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [refreshMenuOpen, setRefreshMenuOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const omniboxRef = useRef<HTMLDivElement | null>(null);
  const refreshRef = useRef<HTMLDivElement | null>(null);

  // Debounce search query for smooth scene filtering & omnibox ranking
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(rawQuery);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [rawQuery]);

  const results = useMemo(
    () => fuzzySearchNodes(nodes, debouncedQuery, 14),
    [nodes, debouncedQuery]
  );

  useEffect(() => {
    setActiveIndex(0);
    const trimmed = debouncedQuery.trim();
    if (!trimmed) {
      onSearchQueryChange('', null);
    } else {
      const fullMatches = fuzzySearchNodes(nodes, trimmed, nodes.length || 1);
      onSearchQueryChange(
        trimmed,
        fullMatches.map((m) => m.node.id)
      );
    }
  }, [debouncedQuery, nodes, onSearchQueryChange]);

  // Global keyboard shortcuts: Cmd/Ctrl+K or '/' focuses Omnibox
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setMenuOpen(true);
        return;
      }

      if (event.key === '/' && !isEditable && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        inputRef.current?.focus();
        setMenuOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close menus on outside click
  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (omniboxRef.current && !omniboxRef.current.contains(target)) {
        setMenuOpen(false);
      }
      if (refreshRef.current && !refreshRef.current.contains(target)) {
        setRefreshMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  const totalNodeCount = kpis
    ? kpis.continentCount + kpis.countryCount + kpis.cityCount + kpis.frontierNodeCount
    : nodes.length;

  const progressPct =
    ingest.running && ingest.total > 0
      ? Math.min(100, Math.max(6, Math.round((ingest.completed / ingest.total) * 100)))
      : ingest.running
        ? 18
        : 0;

  const handleSelectResult = (nodeId: string) => {
    onSelectNode(nodeId);
    setMenuOpen(false);
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (menuOpen) {
        event.stopPropagation();
        setMenuOpen(false);
      } else if (rawQuery) {
        event.stopPropagation();
        setRawQuery('');
        setDebouncedQuery('');
      } else {
        inputRef.current?.blur();
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setMenuOpen(true);
      setActiveIndex((idx) => (results.length === 0 ? 0 : (idx + 1) % results.length));
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setMenuOpen(true);
      setActiveIndex((idx) =>
        results.length === 0 ? 0 : (idx - 1 + results.length) % results.length
      );
      return;
    }

    if (event.key === 'Enter' && results.length > 0) {
      event.preventDefault();
      const target = results[activeIndex] ?? results[0];
      if (target) {
        handleSelectResult(target.node.id);
      }
    }
  };

  const liveDotColor = ingest.running
    ? '#38bdf8'
    : sseState === 'connected'
      ? '#34d399'
      : sseState === 'reconnecting'
        ? '#fbbf24'
        : '#94a3b8';

  const liveLabel = ingest.running
    ? ingest.total > 0
      ? `${ingest.completed}/${ingest.total}`
      : 'Syncing'
    : sseState === 'connected'
      ? 'SSE Live'
      : sseState === 'reconnecting'
        ? 'Reconnecting'
        : 'Offline';

  return (
    <>
      <header className="topbar glass-panel" role="banner">
        <div className="topbar__brand">
          <BrandMarkIcon size={24} />
          <div className="topbar__brand-text">
            <h1 className="topbar__title">Startup Lane Atlas</h1>
            <span className="topbar__subtitle">Observatory</span>
          </div>
        </div>

        <div className="topbar__kpis" aria-label="Atlas telemetry summary">
          <div className="kpi-pill">
            <span className="kpi-pill__label">Nodes</span>
            <span className="kpi-pill__value">{totalNodeCount}</span>
          </div>
          <div className="kpi-pill kpi-pill--critical">
            <span className="kpi-pill__label">Critical</span>
            <span className="kpi-pill__value">{kpis?.criticalBottlenecks ?? 0}</span>
          </div>
          <div className="kpi-pill kpi-pill--live">
            <span className="kpi-pill__label">Live Signal</span>
            <span className="kpi-pill__value">
              {kpis ? formatPercent(kpis.liveSignalPct, { decimals: 0 }) : '—'}
            </span>
          </div>
        </div>

        <div className="omnibox" ref={omniboxRef}>
          <div className="omnibox__field">
            <span className="omnibox__icon">
              <SearchIcon size={14} />
            </span>
            <input
              ref={inputRef}
              type="search"
              className="omnibox__input"
              value={rawQuery}
              onChange={(e) => {
                setRawQuery(e.target.value);
                setMenuOpen(true);
              }}
              onFocus={() => setMenuOpen(true)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search industries, cities, frontier tech..."
              aria-label="Search startup lane atlas nodes"
              role="combobox"
              aria-expanded={menuOpen}
              aria-controls="slg-omnibox-listbox"
              aria-activedescendant={
                menuOpen && results[activeIndex]
                  ? `slg-opt-${results[activeIndex].node.id}`
                  : undefined
              }
              autoComplete="off"
              spellCheck={false}
            />
            {rawQuery ? (
              <button
                type="button"
                className="omnibox__clear"
                aria-label="Clear search query"
                onClick={() => {
                  setRawQuery('');
                  setDebouncedQuery('');
                  setActiveIndex(0);
                  setMenuOpen(false);
                }}
              >
                <CloseIcon size={13} />
              </button>
            ) : (
              <kbd className="omnibox__kbd" aria-hidden="true">
                ⌘K
              </kbd>
            )}
          </div>

          {menuOpen && (
            <div
              id="slg-omnibox-listbox"
              role="listbox"
              aria-label="Search results"
              className="omnibox__menu scroll-thin"
            >
              {results.length === 0 ? (
                <div className="omnibox__empty">
                  No nodes matched &ldquo;{debouncedQuery.trim()}&rdquo;.
                </div>
              ) : (
                results.map((match, idx) => {
                  const kindMeta = getNodeKindMeta(match.node.kind);
                  const sevMeta = getSeverityMeta(match.node.scores.bottleneck.severity);
                  const contColor =
                    continentColorById[match.node.continentId] ?? match.node.color;
                  return (
                    <button
                      key={match.node.id}
                      id={`slg-opt-${match.node.id}`}
                      type="button"
                      role="option"
                      aria-selected={idx === activeIndex}
                      className={`omnibox__item ${
                        idx === activeIndex ? 'omnibox__item--active' : ''
                      }`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelectResult(match.node.id)}
                    >
                      <span className="omnibox__item-main">
                        <span
                          className="dot"
                          style={{ background: contColor }}
                          aria-hidden="true"
                        />
                        <span className={kindMeta.className}>{kindMeta.shortLabel}</span>
                        <span className="omnibox__item-name">{match.node.name}</span>
                      </span>
                      <span className="omnibox__item-meta">
                        {match.node.kind === 'frontier' ? (
                          <span className="kind-chip kind-chip--frontier">
                            TRL {match.node.scores.trl}
                          </span>
                        ) : (
                          <span className={sevMeta.className}>
                            {match.node.scores.bottleneck.score.toFixed(0)}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        <nav
          className="segmented"
          aria-label="Camera perspective presets"
        >
          {CAMERA_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`segmented__btn ${
                cameraPreset === preset.id ? 'segmented__btn--active' : ''
              }`}
              aria-pressed={cameraPreset === preset.id}
              onClick={() => onChangeCameraPreset(preset.id)}
            >
              {preset.label}
            </button>
          ))}
        </nav>

        <div className="refresh-wrap" ref={refreshRef}>
          <span
            className="live-indicator"
            title={`Event stream: ${sseState}`}
            aria-live="polite"
          >
            <span
              className={`dot ${ingest.running || sseState === 'connected' ? 'dot--pulse' : ''}`}
              style={{ background: liveDotColor }}
              aria-hidden="true"
            />
            {liveLabel}
          </span>

          <div className="btn-split">
            <button
              type="button"
              className="btn-split__primary"
              disabled={ingest.running}
              onClick={() => onTriggerRefresh('quick')}
              aria-label="Run quick live signal sweep"
            >
              <RefreshIcon size={13} className={ingest.running ? 'spin' : undefined} />
              <span>{ingest.running ? 'Refreshing' : 'Live Refresh'}</span>
            </button>
            <button
              type="button"
              className="btn-split__caret"
              disabled={ingest.running}
              aria-haspopup="menu"
              aria-expanded={refreshMenuOpen}
              aria-label="Choose refresh sweep scope"
              onClick={() => setRefreshMenuOpen((open) => !open)}
            >
              <ChevronDownIcon size={13} />
            </button>
          </div>

          {refreshMenuOpen && (
            <div className="dropdown-menu" role="menu" aria-label="Refresh sweep scopes">
              {REFRESH_OPTIONS.map((opt) => (
                <button
                  key={opt.scope}
                  type="button"
                  role="menuitem"
                  className="dropdown-menu__item"
                  disabled={ingest.running}
                  onClick={() => {
                    setRefreshMenuOpen(false);
                    onTriggerRefresh(opt.scope);
                  }}
                >
                  <span className="dropdown-menu__title">{opt.title}</span>
                  <span className="dropdown-menu__desc">{opt.desc}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {ingest.running && (
          <div className="topbar__progress-track" aria-hidden="true">
            <div
              className="topbar__progress-fill"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
      </header>

      {ingest.running && (
        <div className="sse-status-chip" role="status" aria-live="polite">
          <span className="dot dot--pulse" style={{ background: '#38bdf8' }} />
          <span className="mono">
            {ingest.total > 0 ? `${ingest.completed}/${ingest.total}` : 'INIT'}
          </span>
          <span className="sse-status-chip__msg">{ingest.message}</span>
        </div>
      )}
    </>
  );
}
