import { useMemo } from 'react';
import { calculateTenureMetrics } from '../shared/tenure.js';
import type { BillItem, GovNode } from '../shared/types.js';
import {
  type BranchKey,
  type BranchTreeSection,
  ROLE_LABELS,
  type TreeNode,
  compareBillNumbers,
  getPartyClass,
} from '../utils/orgTree.js';
import type { GovViewProps } from './types.js';

interface PartySlice {
  party: string;
  count: number;
  percent: number;
  partyClass: string;
}

const BRANCH_DISPLAY_TITLES: Record<BranchKey, string> = {
  executive: 'Executive',
  parliament: 'Legislative (House & Senate)',
  judiciary: 'Judicial',
};

const BRANCH_CONSTITUTIONAL_NOTES: Record<BranchKey, string> = {
  executive: 'Appoints PM & Cabinet · Administers Law',
  parliament: 'Summons Parliament · Grants Royal Assent',
  judiciary: 'Appoints Justices · Interprets Constitution',
};

function flattenTreeNodes(roots: TreeNode[]): TreeNode[] {
  const result: TreeNode[] = [];
  function walk(items: TreeNode[]) {
    for (const item of items) {
      result.push(item);
      if (item.children.length > 0) {
        walk(item.children);
      }
    }
  }
  walk(roots);
  return result;
}

function computePartyBreakdown(nodes: GovNode[]): PartySlice[] {
  const counts = new Map<string, number>();
  let totalWithParty = 0;

  for (const node of nodes) {
    if (!node.party) continue;
    counts.set(node.party, (counts.get(node.party) ?? 0) + 1);
    totalWithParty += 1;
  }

  if (totalWithParty === 0) return [];

  return Array.from(counts.entries())
    .map(([party, count]) => ({
      party,
      count,
      percent: Number(((count / totalWithParty) * 100).toFixed(1)),
      partyClass: getPartyClass(party),
    }))
    .sort((a, b) => b.count - a.count || a.party.localeCompare(b.party));
}

function selectKeyOfficials(flatNodes: TreeNode[], limit: number = 5): GovNode[] {
  const ranked = [...flatNodes].sort((a, b) => {
    const aDepth = a.depth;
    const bDepth = b.depth;
    if (aDepth !== bDepth) return aDepth - bDepth;
    const aBills = a.node.billsSponsoredIds?.length ?? 0;
    const bBills = b.node.billsSponsoredIds?.length ?? 0;
    if (bBills !== aBills) return bBills - aBills;
    return a.node.name.localeCompare(b.node.name);
  });

  const seen = new Set<string>();
  const picked: GovNode[] = [];
  for (const item of ranked) {
    if (seen.has(item.node.id)) continue;
    seen.add(item.node.id);
    picked.push(item.node);
    if (picked.length >= limit) break;
  }
  return picked;
}

function selectBranchBills(
  branchKey: BranchKey,
  branchNodes: GovNode[],
  allBills: BillItem[],
  limit: number = 4
): BillItem[] {
  const nodeIds = new Set(branchNodes.map((n) => n.id));
  const sponsoredBillIds = new Set<string>();
  for (const n of branchNodes) {
    for (const bid of n.billsSponsoredIds ?? []) {
      sponsoredBillIds.add(bid);
    }
  }

  const matched = allBills.filter((bill) => {
    if (sponsoredBillIds.has(bill.id) || sponsoredBillIds.has(bill.number)) {
      return true;
    }
    if (bill.sponsorNodeId && nodeIds.has(bill.sponsorNodeId)) {
      return true;
    }
    if (branchKey === 'executive' && bill.isGovernmentBill) {
      return true;
    }
    if (branchKey === 'parliament' && !bill.isGovernmentBill) {
      return true;
    }
    return false;
  });

  const source = matched.length > 0 ? matched : branchKey === 'judiciary' ? [] : allBills;

  return [...source]
    .sort((a, b) => {
      const scoreDiff = (b.popularityScore ?? 0) - (a.popularityScore ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      const dateDiff = b.lastUpdated.localeCompare(a.lastUpdated);
      if (dateDiff !== 0) return dateDiff;
      return compareBillNumbers(a.number, b.number);
    })
    .slice(0, limit);
}

interface BranchSummaryCardProps {
  branch: BranchTreeSection;
  bills: BillItem[];
  selectedNodeId: string | null;
  connectedNodeIds: Set<string>;
  onSelectNode: (node: GovNode) => void;
  onSelectBillById: (billId: string) => void;
  onFocusBranch: (branch: BranchKey) => void;
}

function BranchSummaryCard({
  branch,
  bills,
  selectedNodeId,
  connectedNodeIds,
  onSelectNode,
  onSelectBillById,
  onFocusBranch,
}: BranchSummaryCardProps) {
  const flatNodes = useMemo(
    () => flattenTreeNodes(branch.tree.roots),
    [branch.tree.roots]
  );
  const branchGovNodes = useMemo(() => flatNodes.map((t) => t.node), [flatNodes]);
  const partySlices = useMemo(
    () =>
      branch.key === 'parliament' || branch.key === 'executive'
        ? computePartyBreakdown(branchGovNodes)
        : [],
    [branch.key, branchGovNodes]
  );
  const keyOfficials = useMemo(() => selectKeyOfficials(flatNodes, 5), [flatNodes]);
  const activeBills = useMemo(
    () => selectBranchBills(branch.key, branchGovNodes, bills, 4),
    [branch.key, branchGovNodes, bills]
  );

  return (
    <section
      className={`visual-branch-card branch-${branch.key}`}
      aria-label={`${BRANCH_DISPLAY_TITLES[branch.key]} branch summary`}
    >
      <header className="visual-branch-header">
        <div>
          <h3 className="visual-branch-title">{BRANCH_DISPLAY_TITLES[branch.key]}</h3>
          <p className="visual-branch-subtitle">{BRANCH_CONSTITUTIONAL_NOTES[branch.key]}</p>
        </div>
        <span className="branch-count-badge">
          {branch.tree.hasActiveFilter
            ? `${branch.tree.matchedCount}/${branch.tree.totalCount}`
            : `${branch.tree.totalCount} positions`}
        </span>
      </header>

      <div className="visual-branch-body">
        {partySlices.length > 0 && (
          <div className="visual-map-section">
            <div className="visual-map-section-title">Party Breakdown</div>
            <div
              className="party-breakdown-bar"
              role="img"
              aria-label={`Party breakdown: ${partySlices
                .map((s) => `${s.party} ${s.count}`)
                .join(', ')}`}
            >
              {partySlices.map((slice) => (
                <div
                  key={slice.party}
                  className={`party-bar-segment ${slice.partyClass}`}
                  style={{ width: `${Math.max(4, slice.percent)}%` }}
                  title={`${slice.party}: ${slice.count} (${slice.percent}%)`}
                />
              ))}
            </div>
            <ul className="party-breakdown-legend">
              {partySlices.map((slice) => (
                <li key={slice.party} className="party-legend-item">
                  <span className={`party-legend-dot ${slice.partyClass}`} aria-hidden="true" />
                  <span className="party-legend-name">{slice.party}</span>
                  <span className="party-legend-count">{slice.count}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="visual-map-section">
          <div className="visual-map-section-title">Top Key Officials</div>
          {keyOfficials.length === 0 ? (
            <p className="visual-map-empty">No matching officials in this branch.</p>
          ) : (
            <ul className="visual-officials-list">
              {keyOfficials.map((node) => {
                const isSelected = selectedNodeId === node.id;
                const isConnected = !isSelected && connectedNodeIds.has(node.id);
                return (
                  <li key={node.id}>
                    <button
                      type="button"
                      className={`visual-official-btn ${isSelected ? 'is-selected' : ''} ${
                        isConnected ? 'is-connected' : ''
                      }`}
                      onClick={() => onSelectNode(node)}
                    >
                      <div className="visual-official-main">
                        <span className="visual-official-name">{node.name}</span>
                        <span className="visual-official-title">{node.title}</span>
                      </div>
                      <div className="visual-official-meta">
                        {node.party && (
                          <span className={`party-pill ${getPartyClass(node.party)}`}>
                            {node.party}
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="visual-map-section">
          <div className="visual-map-section-title">Active / Most Popular Bills</div>
          {activeBills.length === 0 ? (
            <p className="visual-map-empty">
              {branch.key === 'judiciary'
                ? 'Interprets constitutionality of enacted legislation.'
                : 'No matching bills in this branch.'}
            </p>
          ) : (
            <ul className="visual-bills-list">
              {activeBills.map((bill) => (
                <li key={bill.id}>
                  <button
                    type="button"
                    className="visual-bill-btn"
                    onClick={() => onSelectBillById(bill.id)}
                  >
                    <span className="bill-num-pill">{bill.number}</span>
                    <span className="visual-bill-title">{bill.title}</span>
                    <span className="visual-bill-status">{bill.status}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <footer className="visual-branch-footer">
        <button
          type="button"
          className="focus-branch-btn"
          onClick={() => onFocusBranch(branch.key)}
        >
          Focus Branch →
        </button>
      </footer>
    </section>
  );
}

export function VisualMapView({
  partitioned,
  bills,
  selectedNodeId,
  connectedNodeIds,
  onSelectNode,
  onSelectBillById,
  onFocusBranch,
}: GovViewProps) {
  return (
    <section className="org-panel visual-map-panel" aria-label="Government Overview & Connection Map">
      <div className="panel-toolbar">
        <div className="panel-toolbar-info">
          <h2 className="panel-heading">Overview &amp; Connection Map</h2>
          <span className="count-badge">
            {partitioned.hasActiveFilter
              ? `${partitioned.matchedCount} matching of ${partitioned.totalCount}`
              : `${partitioned.totalCount} positions`}
          </span>
        </div>
      </div>

      {partitioned.headOfStateNodes.length > 0 && (
        <div className="visual-hub-wrapper">
          <div className="visual-hub-card" aria-label="Constitutional Crown and Governor General Hub">
            <div className="visual-hub-header">
              <span className="constitutional-banner-title">
                Crown &amp; Governor General Hub
              </span>
              <span className="constitutional-banner-subtitle">
                Constitutional authority connecting all three branches
              </span>
            </div>
            <div className="visual-hub-nodes">
              {partitioned.headOfStateNodes.map((node) => {
                const isSelected = selectedNodeId === node.id;
                const isConnected = !isSelected && connectedNodeIds.has(node.id);
                const metrics = calculateTenureMetrics(node.tenure);
                return (
                  <button
                    key={node.id}
                    type="button"
                    className={`visual-hub-node-btn ${isSelected ? 'is-selected' : ''} ${
                      isConnected ? 'is-connected' : ''
                    }`}
                    onClick={() => onSelectNode(node)}
                    aria-pressed={isSelected}
                  >
                    <div className="visual-hub-node-top">
                      <span className="node-name">{node.name}</span>
                      <span className={`role-pill role-pill-${node.roleType}`}>
                        {ROLE_LABELS[node.roleType]}
                      </span>
                    </div>
                    <span className="node-title">{node.title}</span>
                    <span className="tenure-text">
                      {metrics.formattedElapsed} in office
                      {metrics.formattedRemaining
                        ? metrics.isExpired
                          ? ` · ${metrics.formattedRemaining}`
                          : ` · ${metrics.formattedRemaining} remaining`
                        : ' · Continuous / Life'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="visual-connectors-wrap" aria-hidden="true">
            <svg
              className="visual-map-connectors"
              viewBox="0 0 900 56"
              preserveAspectRatio="none"
            >
              <path
                d="M 450 0 C 450 28, 150 24, 150 56"
                fill="none"
                stroke="#dc2626"
                strokeWidth="2.5"
                strokeOpacity="0.55"
              />
              <path
                d="M 450 0 L 450 56"
                fill="none"
                stroke="#059669"
                strokeWidth="2.5"
                strokeOpacity="0.55"
              />
              <path
                d="M 450 0 C 450 28, 750 24, 750 56"
                fill="none"
                stroke="#2563eb"
                strokeWidth="2.5"
                strokeOpacity="0.55"
              />
              <circle cx="450" cy="4" r="4" fill="#7c3aed" />
              <circle cx="150" cy="52" r="4" fill="#dc2626" />
              <circle cx="450" cy="52" r="4" fill="#059669" />
              <circle cx="750" cy="52" r="4" fill="#2563eb" />
            </svg>
          </div>
        </div>
      )}

      <div
        className={`visual-branches-grid ${
          partitioned.branches.length === 1 ? 'is-single-col' : 'is-three-col'
        }`}
      >
        {partitioned.branches.map((branch) => (
          <BranchSummaryCard
            key={branch.key}
            branch={branch}
            bills={bills}
            selectedNodeId={selectedNodeId}
            connectedNodeIds={connectedNodeIds}
            onSelectNode={onSelectNode}
            onSelectBillById={onSelectBillById}
            onFocusBranch={onFocusBranch}
          />
        ))}
      </div>
    </section>
  );
}
