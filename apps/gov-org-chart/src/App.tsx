import { type ComponentType, useCallback, useEffect, useMemo, useState } from 'react';
import { InspectorPanel, type InspectorTab } from './components/InspectorPanel.js';
import { TopBar } from './components/TopBar.js';
import { useFollowedBills } from './hooks/useFollowedBills.js';
import type { TopicId } from './shared/topics.js';
import type {
  BillItem,
  CountryCode,
  CountryGovernmentData,
  CountrySummary,
  GovNode,
} from './shared/types.js';
import {
  type BranchFilter,
  type BranchKey,
  type MemberSortOption,
  collectPartitionedExpandableIds,
  partitionOrgTrees,
  toggleTreeNodeExpansion,
} from './utils/orgTree.js';
import { BranchColumnsView } from './views/BranchColumnsView.js';
import { CabinetHubView } from './views/CabinetHubView.js';
import { VisualMapView } from './views/VisualMapView.js';
import { type GovViewProps, VIEW_REGISTRY, type ViewModeId } from './views/types.js';

const VIEW_COMPONENTS: Record<ViewModeId, ComponentType<GovViewProps>> = {
  'cabinet-hub': CabinetHubView,
  'visual-map': VisualMapView,
  branches: BranchColumnsView,
};

const COUNTRY_CACHE_KEY_PREFIX = 'gov-org-chart:cache:v2:';

function readCachedCountryData(code: CountryCode): CountryGovernmentData | null {
  try {
    const raw = window.localStorage.getItem(`${COUNTRY_CACHE_KEY_PREFIX}${code}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.nodes)) {
      return parsed as CountryGovernmentData;
    }
  } catch {
    // Ignore storage access or JSON parse errors
  }
  return null;
}

function writeCachedCountryData(code: CountryCode, data: CountryGovernmentData): void {
  try {
    window.localStorage.setItem(`${COUNTRY_CACHE_KEY_PREFIX}${code}`, JSON.stringify(data));
  } catch {
    // Ignore storage quota or access errors
  }
}

function getDefaultNodeId(nodes: GovNode[]): string | null {
  const defaultNode = nodes.find((n) => n.roleType === 'executive') ?? nodes[0] ?? null;
  return defaultNode?.id ?? null;
}

export function App() {
  const [countries, setCountries] = useState<CountrySummary[]>([]);
  const [selectedCountry, setSelectedCountry] = useState<CountryCode>('CA');
  const [govData, setGovData] = useState<CountryGovernmentData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [branchFilter, setBranchFilter] = useState<BranchFilter>('all');
  const [topicFilter, setTopicFilter] = useState<TopicId | 'all'>('all');
  const [onlyWithBills, setOnlyWithBills] = useState(false);
  const [memberSort, setMemberSort] = useState<MemberSortOption>('default');
  const [viewMode, setViewMode] = useState<ViewModeId>('cabinet-hub');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [highlightedBillId, setHighlightedBillId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<InspectorTab>('member');
  const [feedbackNotice, setFeedbackNotice] = useState<{ id: string; reviewUrl: string } | null>(null);

  const { followedIds, followedCount, toggleFollow } = useFollowedBills();

  useEffect(() => {
    const onSubmitted = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string; reviewUrl?: string }>).detail;
      if (detail?.id) {
        setFeedbackNotice({
          id: detail.id,
          reviewUrl: detail.reviewUrl || `/__feedback/review?id=${encodeURIComponent(detail.id)}`,
        });
      }
    };
    window.addEventListener('exp-feedback-submitted', onSubmitted);
    return () => window.removeEventListener('exp-feedback-submitted', onSubmitted);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/countries')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: CountrySummary[]) => {
        if (!cancelled) setCountries(data);
      })
      .catch(() => {
        // Non-fatal: TopBar falls back to Canada
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadCountryData = useCallback(async (code: CountryCode) => {
    let hasCache = false;
    const cached = readCachedCountryData(code);
    if (cached) {
      hasCache = true;
      setGovData(cached);
      const cachedTree = partitionOrgTrees(cached.nodes);
      setExpandedIds(collectPartitionedExpandableIds(cachedTree, 2));
      const defaultNodeId = getDefaultNodeId(cached.nodes);
      setSelectedNodeId((prev) =>
        prev && cached.nodes.some((n) => n.id === prev) ? prev : defaultNodeId
      );
      setLoading(false);
    } else {
      setGovData(null);
      setLoading(true);
    }
    setError(null);

    try {
      const res = await fetch(`/api/gov/${code}`, { cache: 'no-cache' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Failed to load ${code} data (HTTP ${res.status})`);
      }
      const data: CountryGovernmentData = await res.json();
      setGovData(data);
      writeCachedCountryData(code, data);

      if (!hasCache) {
        const initialTree = partitionOrgTrees(data.nodes);
        setExpandedIds(collectPartitionedExpandableIds(initialTree, 2));
      }
      const defaultNodeId = getDefaultNodeId(data.nodes);
      setSelectedNodeId((prev) =>
        prev && data.nodes.some((n) => n.id === prev) ? prev : defaultNodeId
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load government data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCountryData(selectedCountry);
  }, [selectedCountry, loadCountryData]);

  const partitionedTree = useMemo(
    () =>
      partitionOrgTrees(
        govData?.nodes ?? [],
        searchQuery,
        branchFilter,
        topicFilter,
        onlyWithBills,
        memberSort
      ),
    [govData?.nodes, searchQuery, branchFilter, topicFilter, onlyWithBills, memberSort]
  );

  const billsById = useMemo(() => {
    const map: Record<string, BillItem> = {};
    for (const bill of govData?.bills ?? []) {
      map[bill.id] = bill;
    }
    return map;
  }, [govData?.bills]);

  const selectedNode = useMemo(() => {
    if (!govData || !selectedNodeId) return null;
    return govData.nodes.find((n) => n.id === selectedNodeId) ?? null;
  }, [govData, selectedNodeId]);

  const connectedNodeIds = useMemo(() => {
    const ids = new Set<string>();
    if (selectedNode?.linkedNodeId) {
      ids.add(selectedNode.linkedNodeId);
    }
    if (highlightedBillId) {
      const bill = billsById[highlightedBillId];
      if (bill?.sponsorNodeId) ids.add(bill.sponsorNodeId);
      if (bill?.enactedByNodeId) ids.add(bill.enactedByNodeId);
    }
    if (selectedNodeId) {
      ids.delete(selectedNodeId);
    }
    return ids;
  }, [selectedNode, selectedNodeId, highlightedBillId, billsById]);

  useEffect(() => {
    setCollapsedIds(new Set());
  }, [searchQuery, topicFilter, onlyWithBills]);

  const handleToggleExpand = useCallback((nodeId: string, currentlyExpanded: boolean) => {
    setExpandedIds((prevExpanded) => {
      let nextCollapsedResult: Set<string> | null = null;
      const result = toggleTreeNodeExpansion(nodeId, currentlyExpanded, prevExpanded, collapsedIds);
      nextCollapsedResult = result.collapsedIds;
      setCollapsedIds(nextCollapsedResult);
      return result.expandedIds;
    });
  }, [collapsedIds]);

  const handleSelectNode = useCallback((node: GovNode) => {
    setSelectedNodeId(node.id);
    setHighlightedBillId(null);
    setActiveTab('member');
  }, []);

  const handleSelectNodeById = useCallback(
    (nodeId: string) => {
      const nodes = govData?.nodes ?? [];
      const byId = new Map(nodes.map((n) => [n.id, n]));
      if (!byId.has(nodeId)) return;

      const idsToExpand: string[] = [];
      if (nodeId.startsWith('ca-caucus-')) {
        idsToExpand.push(nodeId);
      }
      let current = byId.get(nodeId);
      while (current?.parentId && byId.has(current.parentId)) {
        idsToExpand.push(current.parentId);
        current = byId.get(current.parentId);
      }

      if (idsToExpand.length > 0) {
        setExpandedIds((prev) => {
          const next = new Set(prev);
          for (const id of idsToExpand) {
            next.add(id);
          }
          return next;
        });
        setCollapsedIds((prev) => {
          const next = new Set(prev);
          for (const id of idsToExpand) {
            next.delete(id);
          }
          return next;
        });
      }

      setSelectedNodeId(nodeId);
      setHighlightedBillId(null);
      setActiveTab('member');
    },
    [govData?.nodes]
  );

  const handleSelectBillFromTree = useCallback((node: GovNode, billId: string) => {
    setSelectedNodeId(node.id);
    setHighlightedBillId(billId);
    setActiveTab('bills');
  }, []);

  const handleSelectBillById = useCallback(
    (billId: string) => {
      const bill = billsById[billId];
      if (bill?.sponsorNodeId) {
        setSelectedNodeId(bill.sponsorNodeId);
      }
      setHighlightedBillId(billId);
      setActiveTab('bills');
    },
    [billsById]
  );

  const handleFocusBranch = useCallback((branch: BranchKey) => {
    setBranchFilter(branch);
    setViewMode('branches');
  }, []);

  const handleExpandAll = useCallback(() => {
    setExpandedIds(collectPartitionedExpandableIds(partitionedTree, Infinity));
    setCollapsedIds(new Set());
  }, [partitionedTree]);

  const handleCollapseAll = useCallback(() => {
    setExpandedIds(new Set());
    setCollapsedIds(collectPartitionedExpandableIds(partitionedTree, Infinity));
  }, [partitionedTree]);

  const handleResetExpand = useCallback(() => {
    setExpandedIds(collectPartitionedExpandableIds(partitionedTree, 2));
    setCollapsedIds(new Set());
  }, [partitionedTree]);

  const activeViewMeta =
    VIEW_REGISTRY.find((v) => v.id === viewMode) ?? VIEW_REGISTRY[0];
  const ActiveView = VIEW_COMPONENTS[activeViewMeta.id];

  return (
    <div className="app-shell">
      <div style={{ display: 'contents' }} data-feature-id="gov-top-bar">
        <TopBar
        countries={countries}
        selectedCountry={selectedCountry}
        onSelectCountry={setSelectedCountry}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        branchFilter={branchFilter}
        onBranchChange={setBranchFilter}
        topicFilter={topicFilter}
        onTopicChange={setTopicFilter}
        onlyWithBills={onlyWithBills}
        onOnlyWithBillsChange={setOnlyWithBills}
        memberSort={memberSort}
        onMemberSortChange={setMemberSort}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
      />
      </div>

      {error && (
        <div className="status-banner is-error" role="alert">
          {error}
        </div>
      )}

      {feedbackNotice && (
        <div className="status-banner" role="status" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
          <span>
            Runtime artifact created (<code>{feedbackNotice.id}</code>).{' '}
            <a href={feedbackNotice.reviewUrl} style={{ fontWeight: 600 }}>
              Open Artifact Triage &amp; Live Preview →
            </a>
          </span>
          <button
            type="button"
            onClick={() => setFeedbackNotice(null)}
            style={{ background: 'none', border: '1px solid currentColor', borderRadius: '6px', padding: '4px 10px', cursor: 'pointer' }}
          >
            Dismiss
          </button>
        </div>
      )}

      <main className="main-workspace" data-feature-id="gov-org-view">
        {loading && !govData ? (
          <div className="loading-state">
            <p>Loading live government hierarchy, bills, and official updates…</p>
          </div>
        ) : (
          <>
            <ActiveView
              partitioned={partitionedTree}
              branchFilter={branchFilter}
              topicFilter={topicFilter}
              onTopicChange={setTopicFilter}
              searchQuery={searchQuery}
              nodes={govData?.nodes ?? []}
              bills={govData?.bills ?? []}
              billsById={billsById}
              news={govData?.news ?? []}
              changes={govData?.changes ?? []}
              followedIds={followedIds}
              onToggleFollow={toggleFollow}
              expandedIds={expandedIds}
              collapsedIds={collapsedIds}
              selectedNodeId={selectedNodeId}
              connectedNodeIds={connectedNodeIds}
              onToggleExpand={handleToggleExpand}
              onSelectNode={handleSelectNode}
              onSelectNodeById={handleSelectNodeById}
              onSelectBill={handleSelectBillFromTree}
              onSelectBillById={handleSelectBillById}
              onFocusBranch={handleFocusBranch}
              onOpenUpdatesTab={() => setActiveTab('updates')}
              onExpandAll={handleExpandAll}
              onCollapseAll={handleCollapseAll}
              onResetExpand={handleResetExpand}
            />

            <div style={{ display: 'contents' }} data-feature-id="gov-inspector">
            <InspectorPanel
              activeTab={activeTab}
              onTabChange={setActiveTab}
              selectedNode={selectedNode}
              highlightedBillId={highlightedBillId}
              onSelectNodeById={handleSelectNodeById}
              nodes={govData?.nodes ?? []}
              bills={govData?.bills ?? []}
              events={govData?.events ?? []}
              news={govData?.news ?? []}
              changes={govData?.changes ?? []}
              globalSearch={searchQuery}
              followedIds={followedIds}
              followedCount={followedCount}
              onToggleFollow={toggleFollow}
            />
            </div>
          </>
        )}
      </main>
    </div>
  );
}

export default App;
