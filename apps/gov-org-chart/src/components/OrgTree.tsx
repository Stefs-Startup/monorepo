import { type CSSProperties, useMemo, useState } from 'react';
import { calculateTenureMetrics } from '../shared/tenure.js';
import type { BillItem, GovNode } from '../shared/types.js';
import {
  type BranchFilter,
  type BranchKey,
  type PartitionedOrgTrees,
  ROLE_LABELS,
  type TreeNode,
  countSubtreeBills,
  getPartyClass,
  getTopicLabel,
  isTreeNodeExpanded,
} from '../utils/orgTree.js';

interface OrgTreeProps {
  partitioned: PartitionedOrgTrees;
  branchFilter: BranchFilter;
  billsById: Record<string, BillItem>;
  expandedIds: Set<string>;
  collapsedIds: Set<string>;
  selectedNodeId: string | null;
  connectedNodeIds: Set<string>;
  onToggleExpand: (nodeId: string, currentlyExpanded: boolean) => void;
  onSelectNode: (node: GovNode) => void;
  onSelectNodeById: (nodeId: string) => void;
  onSelectBill: (node: GovNode, billId: string) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onResetExpand: () => void;
}

interface TreeNodeItemProps {
  item: TreeNode;
  billsById: Record<string, BillItem>;
  expandedIds: Set<string>;
  collapsedIds: Set<string>;
  selectedNodeId: string | null;
  connectedNodeIds: Set<string>;
  hasActiveFilter: boolean;
  onToggleExpand: (nodeId: string, currentlyExpanded: boolean) => void;
  onSelectNode: (node: GovNode) => void;
  onSelectNodeById: (nodeId: string) => void;
  onSelectBill: (node: GovNode, billId: string) => void;
}

const CONSTITUTIONAL_LINKS: Array<{ branch: BranchKey; label: string }> = [
  { branch: 'executive', label: 'Appoints PM & Cabinet' },
  { branch: 'parliament', label: 'Summons & Grants Royal Assent' },
  { branch: 'judiciary', label: 'Appoints Justices' },
];

function getPowerRoleClass(powerRole: string): string {
  const r = powerRole.toLowerCase();
  if (r.includes('head of government') || r.includes('senior cabinet')) {
    return 'power-role-senior';
  }
  if (r.includes('governing')) {
    return 'power-role-governing';
  }
  if (r.includes('official opposition')) {
    return 'power-role-official-opp';
  }
  if (r.includes('opposition')) {
    return 'power-role-opposition';
  }
  if (r.includes('cabinet')) {
    return 'power-role-cabinet';
  }
  return 'power-role-institutional';
}

function collectCaucusNodes(roots: TreeNode[]): GovNode[] {
  const caucuses: GovNode[] = [];
  const walk = (items: TreeNode[]) => {
    for (const item of items) {
      if (
        item.node.id.startsWith('ca-caucus-') &&
        typeof item.node.seatCount === 'number' &&
        item.node.seatCount > 0
      ) {
        caucuses.push(item.node);
      }
      if (item.children.length > 0) {
        walk(item.children);
      }
    }
  };
  walk(roots);
  return caucuses.sort((a, b) => (b.seatCount ?? 0) - (a.seatCount ?? 0));
}

function HousePowerBalanceBar({
  caucuses,
  onSelectNodeById,
}: {
  caucuses: GovNode[];
  onSelectNodeById: (nodeId: string) => void;
}) {
  const totalSeats = caucuses.reduce((sum, c) => sum + (c.seatCount ?? 0), 0);
  if (totalSeats === 0) return null;

  const majorityThreshold = Math.floor(totalSeats / 2) + 1;
  const governing = caucuses[0];
  const governingSeats = governing?.seatCount ?? 0;
  const margin = governingSeats - majorityThreshold;
  const statusLabel = margin >= 0 ? `Majority +${margin}` : `Minority (${margin})`;

  return (
    <div className="house-balance-card" aria-label="House of Commons Power Balance">
      <div className="house-balance-header">
        <span className="house-balance-title">House Power Balance</span>
        <div className="house-balance-meta">
          <span
            className={`house-balance-status ${margin >= 0 ? 'is-majority' : 'is-minority'}`}
          >
            {statusLabel}
          </span>
          <span className="house-balance-threshold">
            {majorityThreshold} for majority ({totalSeats} seats)
          </span>
        </div>
      </div>

      <div
        className="house-balance-bar"
        role="img"
        aria-label={`House seat distribution across ${caucuses.length} caucuses, ${majorityThreshold} seats needed for majority`}
      >
        {caucuses.map((caucus) => {
          const seats = caucus.seatCount ?? 0;
          const pct = (seats / totalSeats) * 100;
          return (
            <button
              key={caucus.id}
              type="button"
              className={`house-balance-segment ${getPartyClass(caucus.party)}`}
              style={{ width: `${pct}%` }}
              onClick={() => onSelectNodeById(caucus.id)}
              title={`${caucus.party || caucus.name}: ${seats} seats (${Math.round(pct)}%)`}
              aria-label={`${caucus.party || caucus.name}: ${seats} seats`}
            />
          );
        })}
        <div
          className="house-balance-majority-line"
          style={{ left: `${(majorityThreshold / totalSeats) * 100}%` }}
          aria-hidden="true"
          title={`Majority threshold: ${majorityThreshold} seats`}
        />
      </div>

      <div className="house-balance-legend">
        {caucuses.map((caucus) => (
          <button
            key={caucus.id}
            type="button"
            className="house-balance-legend-item"
            onClick={() => onSelectNodeById(caucus.id)}
            title={`Select ${caucus.name}`}
          >
            <span className={`house-balance-dot ${getPartyClass(caucus.party)}`} />
            <span className="house-balance-party">{caucus.party || caucus.name}</span>
            <span className="house-balance-seats">{caucus.seatCount}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function formatTenureSummary(node: GovNode) {
  const metrics = calculateTenureMetrics(node.tenure);
  const isNearingEnd =
    metrics.progressPercent !== null && metrics.progressPercent >= 80;

  const tenureSummary = metrics.formattedRemaining
    ? `${metrics.formattedElapsed} in office · ${
        metrics.isExpired ? 'Term ended' : `${metrics.formattedRemaining} remaining`
      }${
        node.tenure.mandatoryRetirementAge
          ? ` (retires at ${node.tenure.mandatoryRetirementAge})`
          : ''
      }`
    : `${metrics.formattedElapsed} in office · Continuous / Life`;

  return { metrics, isNearingEnd, tenureSummary };
}

function HeadOfStateCard({
  node,
  isSelected,
  isConnected,
  onSelectNode,
}: {
  node: GovNode;
  isSelected: boolean;
  isConnected: boolean;
  onSelectNode: (node: GovNode) => void;
}) {
  const { metrics, isNearingEnd, tenureSummary } = useMemo(
    () => formatTenureSummary(node),
    [node]
  );

  return (
    <div
      role="button"
      tabIndex={0}
      className={`head-state-card role-${node.roleType} ${isSelected ? 'is-selected' : ''} ${
        isConnected ? 'is-connected' : ''
      }`}
      onClick={() => onSelectNode(node)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelectNode(node);
        }
      }}
      aria-pressed={isSelected}
    >
      <div className="head-state-card-top">
        <div className="node-identity">
          <span className="node-name">{node.name}</span>
          <span className="node-title">{node.title}</span>
        </div>
        <div className="node-badges">
          <span className={`role-pill role-pill-${node.roleType}`}>
            {ROLE_LABELS[node.roleType]}
          </span>
          {node.powerRole && (
            <span className={`power-role-pill ${getPowerRoleClass(node.powerRole)}`}>
              {node.powerRole}
            </span>
          )}
          {isConnected && <span className="connected-pill">Connected</span>}
        </div>
      </div>

      <div className="node-tenure">
        <div
          className="tenure-bar-track"
          role="progressbar"
          aria-valuenow={metrics.progressPercent ?? undefined}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Tenure progress for ${node.name}`}
        >
          {metrics.progressPercent !== null ? (
            <div
              className={`tenure-bar-fill ${
                metrics.isExpired ? 'is-expired' : isNearingEnd ? 'is-warning' : ''
              }`}
              style={
                {
                  '--tenure-width': `${Math.min(100, Math.max(4, metrics.progressPercent))}%`,
                } as CSSProperties
              }
            />
          ) : (
            <div className="tenure-bar-continuous" />
          )}
        </div>
        <span className="tenure-text">{tenureSummary}</span>
      </div>
    </div>
  );
}

function TreeNodeItem({
  item,
  billsById,
  expandedIds,
  collapsedIds,
  selectedNodeId,
  connectedNodeIds,
  hasActiveFilter,
  onToggleExpand,
  onSelectNode,
  onSelectNodeById,
  onSelectBill,
}: TreeNodeItemProps) {
  const { node, children, matched, descendantMatched } = item;
  const hasChildren = children.length > 0;
  const isExpanded = isTreeNodeExpanded(
    node.id,
    hasChildren,
    expandedIds,
    collapsedIds,
    hasActiveFilter,
    descendantMatched
  );
  const isSelected = selectedNodeId === node.id;
  const isConnected = !isSelected && connectedNodeIds.has(node.id);
  const isCaucusGroup = node.id.startsWith('ca-caucus-');

  const { metrics, isNearingEnd, tenureSummary } = useMemo(
    () => formatTenureSummary(node),
    [node]
  );

  const subtreeBillCount = useMemo(
    () => (hasChildren ? countSubtreeBills(item) : 0),
    [hasChildren, item]
  );
  const directBillCount = node.billsSponsoredIds?.length ?? 0;

  return (
    <li className="tree-item">
      <div className="tree-node-row">
        {hasChildren ? (
          <button
            type="button"
            className="tree-toggle-btn"
            onClick={() => onToggleExpand(node.id, isExpanded)}
            aria-expanded={isExpanded}
            aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
            title={isExpanded ? 'Collapse branch' : `Expand (${children.length})`}
          >
            <span className="toggle-caret">{isExpanded ? '▾' : '▸'}</span>
          </button>
        ) : (
          <span className="tree-toggle-spacer" aria-hidden="true" />
        )}

        <div
          role="button"
          tabIndex={0}
          className={`node-card role-${node.roleType} ${isSelected ? 'is-selected' : ''} ${
            isConnected ? 'is-connected' : ''
          } ${hasActiveFilter && matched ? 'is-search-match' : ''}`}
          onClick={() => {
            onSelectNode(node);
            if (isCaucusGroup && hasChildren) {
              onToggleExpand(node.id, isExpanded);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectNode(node);
              if (isCaucusGroup && hasChildren) {
                onToggleExpand(node.id, isExpanded);
              }
            }
          }}
          aria-pressed={isSelected}
        >
          <div className="node-card-top">
            <div className="node-identity">
              <div className="node-name-row">
                {node.precedenceRank != null && (
                  <span
                    className="precedence-rank-badge"
                    title={`Order of Precedence #${node.precedenceRank}`}
                  >
                    #{node.precedenceRank}
                  </span>
                )}
                <span className="node-name">{node.name}</span>
              </div>
              <span className="node-title">{node.title}</span>
            </div>
            <div className="node-badges">
              {isConnected && <span className="connected-pill">Connected</span>}
              <span className={`role-pill role-pill-${node.roleType}`}>
                {ROLE_LABELS[node.roleType]}
              </span>
              {node.powerRole && (
                <span className={`power-role-pill ${getPowerRoleClass(node.powerRole)}`}>
                  {node.powerRole}
                </span>
              )}
              {node.party && (
                <span className={`party-pill ${getPartyClass(node.party)}`}>
                  {node.party}
                </span>
              )}
              {node.ridingOrRegion && (
                <span className="region-pill">{node.ridingOrRegion}</span>
              )}
              {hasChildren && (
                <span className="children-count-pill" title="Direct reports / members">
                  {children.length}
                </span>
              )}
            </div>
          </div>

          {node.linkedNodeId && node.linkedRoleLabel && (
            <div className="node-cross-branch">
              <button
                type="button"
                className="cross-branch-chip"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectNodeById(node.linkedNodeId!);
                }}
                onKeyDown={(e) => e.stopPropagation()}
                aria-label={`Jump to linked role: ${node.linkedRoleLabel}`}
                title={`Jump to ${node.linkedRoleLabel}`}
              >
                ⇄ {node.linkedRoleLabel} ↗
              </button>
            </div>
          )}

          <div className="node-tenure">
            <div
              className="tenure-bar-track"
              role="progressbar"
              aria-valuenow={metrics.progressPercent ?? undefined}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Tenure progress for ${node.name}`}
            >
              {metrics.progressPercent !== null ? (
                <div
                  className={`tenure-bar-fill ${
                    metrics.isExpired
                      ? 'is-expired'
                      : isNearingEnd
                        ? 'is-warning'
                        : ''
                  }`}
                  style={
                    {
                      '--tenure-width': `${Math.min(100, Math.max(4, metrics.progressPercent))}%`,
                    } as CSSProperties
                  }
                />
              ) : (
                <div className="tenure-bar-continuous" />
              )}
            </div>
            <span className="tenure-text">{tenureSummary}</span>
          </div>

          {node.topics && node.topics.length > 0 && (
            <div className="node-topics" aria-label="Responsibility topics">
              {node.topics.slice(0, 3).map((topicId) => (
                <span key={topicId} className="topic-pill">
                  {getTopicLabel(topicId)}
                </span>
              ))}
              {node.topics.length > 3 && (
                <span className="topic-pill topic-pill-more">
                  +{node.topics.length - 3}
                </span>
              )}
            </div>
          )}

          {((node.billsSponsoredIds && node.billsSponsoredIds.length > 0) ||
            subtreeBillCount > directBillCount) && (
            <div className="node-bills" aria-label="Sponsored legislation">
              {directBillCount > 0 && (
                <span className="node-bills-badge">
                  📜 {directBillCount} {directBillCount === 1 ? 'bill' : 'bills'}
                </span>
              )}
              {subtreeBillCount > directBillCount && (
                <span className="node-bills-badge">
                  📜 {subtreeBillCount} portfolio total
                </span>
              )}
              {(node.billsSponsoredIds ?? []).slice(0, 3).map((billId) => {
                const bill = billsById[billId];
                const partyClass = getPartyClass(bill?.sponsorParty ?? node.party);
                const isEnacted = Boolean(bill?.enactedDate);
                return (
                  <button
                    key={billId}
                    type="button"
                    className={`node-bill-chip ${partyClass} ${isEnacted ? 'is-enacted' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectBill(node, bill?.id ?? billId);
                    }}
                    onKeyDown={(e) => e.stopPropagation()}
                    aria-label={`View bill ${bill?.number ?? billId}${
                      isEnacted ? ' (Enacted)' : ''
                    }`}
                  >
                    <span className="node-bill-chip-num">{bill?.number ?? billId}</span>
                    {isEnacted && (
                      <span className="node-bill-chip-enacted" aria-hidden="true">
                        ✓
                      </span>
                    )}
                  </button>
                );
              })}
              {directBillCount > 3 && (
                <span className="node-bills-more">
                  +{directBillCount - 3}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {hasChildren && isExpanded && (
        <ul className="tree-children">
          {children.map((child) => (
            <TreeNodeItem
              key={child.node.id}
              item={child}
              billsById={billsById}
              expandedIds={expandedIds}
              collapsedIds={collapsedIds}
              selectedNodeId={selectedNodeId}
              connectedNodeIds={connectedNodeIds}
              hasActiveFilter={hasActiveFilter}
              onToggleExpand={onToggleExpand}
              onSelectNode={onSelectNode}
              onSelectNodeById={onSelectNodeById}
              onSelectBill={onSelectBill}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function OrgTree({
  partitioned,
  branchFilter,
  billsById,
  expandedIds,
  collapsedIds,
  selectedNodeId,
  connectedNodeIds,
  onToggleExpand,
  onSelectNode,
  onSelectNodeById,
  onSelectBill,
  onExpandAll,
  onCollapseAll,
  onResetExpand,
}: OrgTreeProps) {
  const [collapsedColumns, setCollapsedColumns] = useState<Set<BranchKey>>(new Set());

  const nodeMetaById = useMemo(() => {
    const map = new Map<string, { node: GovNode; branchLabel: string }>();
    for (const node of partitioned.headOfStateNodes) {
      map.set(node.id, { node, branchLabel: 'Crown / Head of State' });
    }
    const walk = (items: TreeNode[], branchLabel: string) => {
      for (const item of items) {
        map.set(item.node.id, { node: item.node, branchLabel });
        if (item.children.length > 0) {
          walk(item.children, branchLabel);
        }
      }
    };
    for (const branch of partitioned.branches) {
      walk(branch.tree.roots, branch.label);
    }
    return map;
  }, [partitioned]);

  const selectedMeta = selectedNodeId ? nodeMetaById.get(selectedNodeId) ?? null : null;
  const selectedNode = selectedMeta?.node ?? null;

  const connectedTargets = useMemo(() => {
    const ids = new Set<string>(connectedNodeIds);
    if (selectedNode?.linkedNodeId) {
      ids.add(selectedNode.linkedNodeId);
    }
    if (selectedNodeId) {
      ids.delete(selectedNodeId);
    }
    const list: Array<{ node: GovNode; branchLabel: string }> = [];
    for (const id of ids) {
      const meta = nodeMetaById.get(id);
      if (meta) list.push(meta);
    }
    return list;
  }, [connectedNodeIds, selectedNode, selectedNodeId, nodeMetaById]);

  const toggleColumnCollapse = (key: BranchKey) => {
    setCollapsedColumns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const hasAnyBranchRoots = partitioned.branches.some((b) => b.tree.roots.length > 0);

  return (
    <section className="org-panel" aria-label="Government Organization Chart">
      <div className="panel-toolbar">
        <div className="panel-toolbar-info">
          <h2 className="panel-heading">Organization Hierarchy</h2>
          <span className="count-badge">
            {partitioned.hasActiveFilter
              ? `${partitioned.matchedCount} matching of ${partitioned.totalCount}`
              : `${partitioned.totalCount} positions`}
          </span>
        </div>

        <div className="tree-actions">
          <button type="button" className="ghost-btn" onClick={onResetExpand}>
            Top Levels
          </button>
          <button type="button" className="ghost-btn" onClick={onExpandAll}>
            Expand All
          </button>
          <button type="button" className="ghost-btn" onClick={onCollapseAll}>
            Collapse All
          </button>
        </div>
      </div>

      {partitioned.headOfStateNodes.length > 0 && (
        <div className="constitutional-banner" aria-label="Constitutional Head of State">
          <div className="constitutional-banner-header">
            <span className="constitutional-banner-title">
              Constitutional Crown &amp; Head of State
            </span>
            <span className="constitutional-banner-subtitle">
              Constitutional authority across all three branches
            </span>
          </div>

          <div className="constitutional-nodes-row">
            {partitioned.headOfStateNodes.map((node) => {
              const isSelected = selectedNodeId === node.id;
              const isConnected = !isSelected && connectedNodeIds.has(node.id);
              return (
                <HeadOfStateCard
                  key={node.id}
                  node={node}
                  isSelected={isSelected}
                  isConnected={isConnected}
                  onSelectNode={onSelectNode}
                />
              );
            })}
          </div>

          <div className="constitutional-links-row" aria-label="Constitutional powers">
            {CONSTITUTIONAL_LINKS.map((link) => (
              <span
                key={link.branch}
                className={`constitutional-link-pill link-${link.branch}`}
              >
                ↓ {link.label}
              </span>
            ))}
          </div>
        </div>
      )}

      {branchFilter === 'all' &&
        partitioned.headOfStateNodes.length > 0 &&
        hasAnyBranchRoots && (
          <div className="branch-connectors-wrap" aria-hidden="true">
            <svg
              className="branch-connectors-svg"
              viewBox="0 0 900 44"
              preserveAspectRatio="none"
            >
              <path
                d="M 450 0 C 450 22, 150 20, 150 44"
                fill="none"
                stroke="#dc2626"
                strokeWidth="2.25"
                strokeOpacity="0.5"
              />
              <path
                d="M 450 0 L 450 44"
                fill="none"
                stroke="#059669"
                strokeWidth="2.25"
                strokeOpacity="0.5"
              />
              <path
                d="M 450 0 C 450 22, 750 20, 750 44"
                fill="none"
                stroke="#2563eb"
                strokeWidth="2.25"
                strokeOpacity="0.5"
              />
              <circle cx="450" cy="4" r="3.5" fill="#7c3aed" />
              <circle cx="150" cy="40" r="3.5" fill="#dc2626" />
              <circle cx="450" cy="40" r="3.5" fill="#059669" />
              <circle cx="750" cy="40" r="3.5" fill="#2563eb" />
            </svg>
          </div>
        )}

      {(selectedNode?.linkedNodeId || connectedNodeIds.size > 0) && connectedTargets.length > 0 && (
        <div className="active-connection-bar" aria-label="Active cross-branch connections">
          <span className="active-connection-label">Connection Path</span>
          {selectedMeta && (
            <>
              <span className="active-connection-source">
                {selectedMeta.node.name}
                <span className="active-connection-branch">{selectedMeta.branchLabel}</span>
              </span>
              <span className="active-connection-arrow" aria-hidden="true">
                {selectedMeta.node.linkedRoleLabel
                  ? `— ${selectedMeta.node.linkedRoleLabel} →`
                  : '↔'}
              </span>
            </>
          )}
          <div className="active-connection-targets">
            {connectedTargets.map(({ node: target, branchLabel }) => (
              <button
                key={target.id}
                type="button"
                className="active-connection-jump-btn"
                onClick={() => onSelectNodeById(target.id)}
                title={`Jump to ${target.name} (${target.title})`}
              >
                <span className="active-connection-target-name">{target.name}</span>
                <span className="active-connection-branch">{branchLabel}</span>
                <span className="active-connection-jump-hint">Jump ↗</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {!hasAnyBranchRoots ? (
        <div className="empty-state">
          <p className="empty-title">No matching positions</p>
          <p className="empty-subtitle">
            Try clearing your search query or switching the branch filter.
          </p>
        </div>
      ) : (
        <div
          className={`branch-columns-grid ${
            branchFilter === 'all' ? 'is-three-col' : 'is-single-col'
          }`}
        >
          {partitioned.branches.map((branch) => {
            const isColCollapsed = collapsedColumns.has(branch.key);
            return (
              <section
                key={branch.key}
                className={`branch-column branch-${branch.key} ${
                  isColCollapsed ? 'is-collapsed' : ''
                }`}
                aria-label={branch.label}
              >
                <header className="branch-column-header">
                  <div className="branch-column-title-group">
                    <h3 className="branch-column-title">{branch.label}</h3>
                    <span className="branch-column-subtitle">{branch.subtitle}</span>
                  </div>
                  <div className="branch-column-controls">
                    <span className="branch-count-badge">
                      {branch.tree.hasActiveFilter
                        ? `${branch.tree.matchedCount}/${branch.tree.totalCount}`
                        : branch.tree.totalCount}
                    </span>
                    <button
                      type="button"
                      className="branch-collapse-btn"
                      onClick={() => toggleColumnCollapse(branch.key)}
                      aria-expanded={!isColCollapsed}
                      aria-label={
                        isColCollapsed
                          ? `Expand ${branch.label} column`
                          : `Collapse ${branch.label} column`
                      }
                      title={isColCollapsed ? 'Expand column' : 'Collapse column'}
                    >
                      {isColCollapsed ? '▸' : '▾'}
                    </button>
                  </div>
                </header>

                {!isColCollapsed && (
                  <div className="branch-column-body">
                    {branch.key === 'parliament' && (
                      <HousePowerBalanceBar
                        caucuses={collectCaucusNodes(branch.tree.roots)}
                        onSelectNodeById={onSelectNodeById}
                      />
                    )}
                    {branch.tree.roots.length === 0 ? (
                      <div className="branch-empty-state">
                        No matching positions in {branch.label}
                      </div>
                    ) : (
                      <ul className="tree-root-list">
                        {branch.tree.roots.map((root) => (
                          <TreeNodeItem
                            key={root.node.id}
                            item={root}
                            billsById={billsById}
                            expandedIds={expandedIds}
                            collapsedIds={collapsedIds}
                            selectedNodeId={selectedNodeId}
                            connectedNodeIds={connectedNodeIds}
                            hasActiveFilter={branch.tree.hasActiveFilter}
                            onToggleExpand={onToggleExpand}
                            onSelectNode={onSelectNode}
                            onSelectNodeById={onSelectNodeById}
                            onSelectBill={onSelectBill}
                          />
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
