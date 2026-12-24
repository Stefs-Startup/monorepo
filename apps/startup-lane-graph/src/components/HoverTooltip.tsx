import type { GraphNode } from '../shared/types.js';
import type { HoverPayload } from '../shared/webgl-contract.js';
import {
  clampTooltipPosition,
  formatPercent,
  getNodeKindMeta,
  getProvenanceMeta,
  getSeverityMeta,
} from './ui-helpers.js';

export interface HoverTooltipProps {
  hover: HoverPayload | null;
  nodeById: ReadonlyMap<string, GraphNode>;
}

const TOOLTIP_WIDTH = 268;
const TOOLTIP_HEIGHT = 132;

export function HoverTooltip({ hover, nodeById }: HoverTooltipProps) {
  if (!hover) return null;

  const vw = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight;
  const { left, top } = clampTooltipPosition(
    hover.screenX,
    hover.screenY,
    TOOLTIP_WIDTH,
    TOOLTIP_HEIGHT,
    vw,
    vh
  );

  if (hover.targetType === 'node') {
    const kindMeta = getNodeKindMeta(hover.kind);
    const sevMeta = getSeverityMeta(hover.severity);
    const node = nodeById.get(hover.nodeId);
    const provMeta = getProvenanceMeta(node?.freshness ?? 'baseline');

    return (
      <div
        className="hover-tooltip"
        role="tooltip"
        style={{ left, top }}
      >
        <div className="hover-tooltip__head">
          <span className={kindMeta.className}>{kindMeta.shortLabel}</span>
          <span className={provMeta.className}>{provMeta.label}</span>
        </div>
        <div>
          <p className="hover-tooltip__title">{hover.name}</p>
          <span className="hover-tooltip__sub">{hover.continentName}</span>
        </div>
        <div className="hover-tooltip__metrics">
          <div className="hover-tooltip__stat">
            <span className="hover-tooltip__stat-k">Bottleneck</span>
            <span
              className="hover-tooltip__stat-v"
              style={{ color: sevMeta.dotColor }}
            >
              {hover.bottleneckScore.toFixed(1)}
            </span>
          </div>
          <div className="hover-tooltip__stat">
            <span className="hover-tooltip__stat-k">Demand</span>
            <span className="hover-tooltip__stat-v">{hover.demandIndex.toFixed(0)}</span>
          </div>
          <div className="hover-tooltip__stat">
            <span className="hover-tooltip__stat-k">TRL</span>
            <span className="hover-tooltip__stat-v">TRL {hover.trl}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="hover-tooltip"
      role="tooltip"
      style={{ left, top }}
    >
      <div className="hover-tooltip__head">
        <span className="kind-chip kind-chip--city">
          {hover.kind === 'frontier_bridge' ? 'BRIDGE' : 'ROAD'}
        </span>
        <span className="mono" style={{ fontSize: 10.5, color: 'var(--slg-accent-ink)' }}>
          {formatPercent(hover.growthPct30d, { signed: true })} 30d
        </span>
      </div>
      <div>
        <p className="hover-tooltip__title">{hover.name}</p>
        <span className="hover-tooltip__sub">
          {hover.sourceName} → {hover.targetName}
        </span>
      </div>
      <div className="hover-tooltip__metrics">
        <div className="hover-tooltip__stat">
          <span className="hover-tooltip__stat-k">Traffic</span>
          <span className="hover-tooltip__stat-v">{hover.trafficScore.toFixed(0)}</span>
        </div>
        <div className="hover-tooltip__stat">
          <span className="hover-tooltip__stat-k">Congest.</span>
          <span className="hover-tooltip__stat-v">{hover.congestionScore.toFixed(0)}</span>
        </div>
        <div className="hover-tooltip__stat">
          <span className="hover-tooltip__stat-k">Type</span>
          <span className="hover-tooltip__stat-v">
            {hover.kind === 'frontier_bridge' ? 'Catalyst' : 'Lane'}
          </span>
        </div>
      </div>
    </div>
  );
}
