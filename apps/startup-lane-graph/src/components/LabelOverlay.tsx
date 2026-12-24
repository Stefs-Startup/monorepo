import { memo } from 'react';
import type { ProjectedLabel } from '../shared/webgl-contract.js';

export interface LabelOverlayProps {
  labels: ReadonlyArray<ProjectedLabel>;
  visible: boolean;
  selectedNodeId: string | null;
  highlightedPathNodeIds: ReadonlySet<string>;
}

function LabelOverlayInner({
  labels,
  visible,
  selectedNodeId,
  highlightedPathNodeIds,
}: LabelOverlayProps) {
  if (!visible || labels.length === 0) return null;

  return (
    <div className="label-overlay" aria-hidden="true">
      {labels.map((label) => {
        if (!label.visible || label.opacity <= 0.02) return null;
        const isSelected = label.nodeId === selectedNodeId;
        const isOnPath = highlightedPathNodeIds.has(label.nodeId);
        const classNames = [
          'map-label',
          `map-label--${label.kind}`,
          isSelected ? 'map-label--selected' : '',
          !isSelected && isOnPath ? 'map-label--path' : '',
        ]
          .filter(Boolean)
          .join(' ');

        return (
          <div
            key={label.nodeId}
            className={classNames}
            style={{
              transform: `translate3d(${label.x.toFixed(1)}px, ${label.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
              opacity: isSelected || isOnPath ? 1 : label.opacity,
              zIndex: isSelected ? 4 : isOnPath ? 3 : label.kind === 'continent' ? 2 : 1,
            }}
          >
            {label.kind === 'city' && label.bottleneckScore >= 75 && (
              <span
                className="dot"
                style={{ background: '#f87171', width: 6, height: 6 }}
              />
            )}
            <span>{label.kind === 'continent' ? label.name : label.shortName}</span>
            {label.kind === 'frontier' && (
              <span style={{ opacity: 0.9, fontSize: 9.5 }}>T{label.trl}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export const LabelOverlay = memo(LabelOverlayInner);
