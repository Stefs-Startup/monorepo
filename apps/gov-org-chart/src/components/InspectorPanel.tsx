import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react';
import { calculateTenureMetrics } from '../shared/tenure.js';
import { TOPIC_OPTIONS, type TopicId } from '../shared/topics.js';
import type {
  BillItem,
  BillSupportersDetail,
  ChangeEventType,
  GovChangeEvent,
  GovEvent,
  GovNode,
  MemberCareerHistory,
  NewsItem,
} from '../shared/types.js';
import {
  type BillImportanceFilter,
  ROLE_LABELS,
  compareBillNumbers,
  filterBills,
  filterBillsByImportance,
  filterEvents,
  filterNews,
  findRelatedBills,
  formatShortDate,
  getBillHierarchyWeight,
  getPartyClass,
  getTopicLabel,
  isKeyBill,
} from '../utils/orgTree.js';

export type InspectorTab = 'member' | 'bills' | 'updates';
export type BillSortOption = 'popular' | 'recent' | 'number';

const BILL_PAGE_SIZE = 15;

const CHANGE_EVENT_LABELS: Record<ChangeEventType, string> = {
  CABINET_SHUFFLE: 'Cabinet Shuffle',
  PRECEDENCE_SHIFT: 'Precedence Shift',
  CAUCUS_CHANGE: 'Caucus Change',
  MAJORITY_MARGIN_SHIFT: 'Majority Margin',
  BILL_STAGE_ADVANCED: 'Bill Stage',
  BILL_ENACTED: 'Royal Assent',
  VOTE_RECORDED: 'Recorded Vote',
};

function extractPersonId(node: GovNode | null): string | null {
  if (!node) return null;
  if (node.officialUrl) {
    const match = node.officialUrl.match(/\/members\/(?:en|fr)\/(\d+)/i);
    if (match?.[1]) return match[1];
  }
  const idMatch = node.id.match(/^ca-(?:mp|cabinet)-(\d+)$/);
  return idMatch?.[1] ?? null;
}

interface InspectorPanelProps {
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  selectedNode: GovNode | null;
  highlightedBillId?: string | null;
  onSelectNodeById: (nodeId: string) => void;
  nodes?: GovNode[];
  bills: BillItem[];
  events: GovEvent[];
  news: NewsItem[];
  changes?: GovChangeEvent[];
  globalSearch: string;
  followedIds: Set<string>;
  followedCount: number;
  onToggleFollow: (billId: string) => void;
}

interface BillVotesConnectionsDrawerProps {
  bill: BillItem;
  detail?: BillSupportersDetail;
  loading: boolean;
  error: string | null;
  onSelectNodeById: (nodeId: string) => void;
}

function getVoteResultClass(result: string): string {
  const r = result.toLowerCase();
  if (r.includes('agreed') || r.includes('passed') || r.includes('carried')) {
    return 'is-passed';
  }
  if (r.includes('negatived') || r.includes('defeated') || r.includes('rejected')) {
    return 'is-defeated';
  }
  return '';
}

function getPartyVoteClass(vote: string): string {
  const v = vote.toLowerCase();
  if (v.includes('yea') || v.includes('for') || v.includes('yes')) return 'vote-yea';
  if (v.includes('nay') || v.includes('against') || v.includes('no')) return 'vote-nay';
  return 'vote-other';
}

const LEGISLATIVE_STEPS = ['Introduced', 'House', 'Senate', 'Enacted'] as const;

function getLegislativeProgress(bill: BillItem): { stepIndex: number; caption: string } {
  const stageText = `${bill.stage ?? ''} ${bill.status ?? ''}`.toLowerCase();
  const caption = bill.stage || bill.status || 'Introduced';

  if (bill.enactedDate || stageText.includes('enacted') || stageText.includes('royal assent')) {
    return { stepIndex: 3, caption };
  }
  if (
    stageText.includes('senate') ||
    (bill.milestones?.some((m) => m.label.toLowerCase().includes('senate')) &&
      bill.originatingChamber?.toLowerCase() !== 'senate')
  ) {
    return { stepIndex: 2, caption };
  }
  if (
    stageText.includes('second reading') ||
    stageText.includes('committee') ||
    stageText.includes('report stage') ||
    stageText.includes('third reading') ||
    stageText.includes('house') ||
    stageText.includes('commons') ||
    (bill.milestones && bill.milestones.length > 1)
  ) {
    return { stepIndex: 1, caption };
  }
  return { stepIndex: 0, caption };
}

function BillVotesConnectionsDrawer({
  bill,
  detail,
  loading,
  error,
  onSelectNodeById,
}: BillVotesConnectionsDrawerProps) {
  const sponsorName = detail?.sponsorName ?? bill.sponsorName;
  const latestVote = detail?.latestVote ?? bill.supporters?.latestVote;
  const showOfficials = Boolean(
    bill.sponsorNodeId || sponsorName || (bill.enactedDate && bill.enactedByNodeId)
  );
  const hasRecordedVotes =
    Boolean(latestVote) ||
    Boolean(detail && (detail.partyVotes.length > 0 || detail.sampleYeaMps.length > 0));

  return (
    <div className="supporters-drawer">
      {showOfficials && (
        <div className="supporters-subsection">
          <h4 className="supporters-subheading">Officials</h4>
          <div className="bill-card-badges">
            {(bill.sponsorNodeId || sponsorName) && (
              bill.sponsorNodeId ? (
                <button
                  type="button"
                  className="locate-hierarchy-btn"
                  onClick={() => onSelectNodeById(bill.sponsorNodeId!)}
                >
                  Sponsor: {sponsorName || 'Official'} ↗
                </button>
              ) : (
                <span className="bill-type-pill">Sponsor: {sponsorName}</span>
              )
            )}
            {bill.enactedDate && bill.enactedByNodeId && (
              <button
                type="button"
                className="locate-hierarchy-btn"
                onClick={() => onSelectNodeById(bill.enactedByNodeId!)}
              >
                Enacted: Governor General ↗
              </button>
            )}
          </div>
        </div>
      )}

      <div className="recorded-votes-section">
        <h4 className="supporters-subheading">Latest Recorded Vote</h4>

        {latestVote && (
          <div className="supporters-vote-box">
            <div className="supporters-vote-header">
              <span className={`vote-result-pill ${getVoteResultClass(latestVote.result)}`}>
                {latestVote.result}
              </span>
              <span className="supporters-vote-date">
                Vote #{latestVote.voteNumber} · {formatShortDate(latestVote.date)}
              </span>
            </div>
            <div className="supporters-vote-counts">
              <span className="vote-count-pill vote-yea">Yea: {latestVote.yeaTotal}</span>
              <span className="vote-count-pill vote-nay">Nay: {latestVote.nayTotal}</span>
              <span className="vote-count-pill vote-paired">
                Paired: {latestVote.pairedTotal}
              </span>
              {latestVote.officialVoteUrl && (
                <a
                  href={latestVote.officialVoteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-official-link"
                >
                  Official Vote ↗
                </a>
              )}
            </div>
          </div>
        )}

        {loading && (
          <p className="supporters-status">Loading party breakdown &amp; Yea-voting MPs…</p>
        )}

        {error && !loading && (
          <p className="supporters-status is-error">
            Unable to load detailed vote breakdown ({error}).
          </p>
        )}

        {detail && !loading && (
          <>
            {detail.partyVotes.length > 0 && (
              <div className="supporters-subsection">
                <ul className="party-votes-list">
                  {detail.partyVotes.map((pv) => (
                    <li key={pv.partyName} className="party-vote-item">
                      <span className="party-vote-name" title={pv.partyName}>
                        {pv.partyShortName || pv.partyName}
                      </span>
                      <span className={`party-vote-badge ${getPartyVoteClass(pv.vote)}`}>
                        {pv.vote}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detail.sampleYeaMps.length > 0 && (
              <details className="supporters-subsection">
                <summary className="supporters-toggle-btn">
                  Show {detail.sampleYeaMps.length} Yea-voting MPs
                </summary>
                <ul className="supporters-mp-list">
                  {detail.sampleYeaMps.map((mp) => {
                    const href = mp.officialUrl || mp.politicianUrl;
                    return (
                      <li key={`${mp.name}-${mp.politicianUrl}`} className="supporters-mp-item">
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="supporters-mp-link"
                          >
                            {mp.name}
                          </a>
                        ) : (
                          <span className="supporters-mp-name">{mp.name}</span>
                        )}
                        {(mp.party || mp.ridingOrRegion) && (
                          <span className="supporters-mp-meta">
                            {[mp.party, mp.ridingOrRegion].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}

            {detail.sourceStatus === 'no-vote' &&
              detail.partyVotes.length === 0 &&
              detail.sampleYeaMps.length === 0 && (
                <p className="supporters-status">No recorded House vote yet.</p>
              )}
          </>
        )}

        {!detail && !loading && !error && !hasRecordedVotes && (
          <p className="supporters-status">No recorded House vote yet.</p>
        )}
      </div>
    </div>
  );
}

export function InspectorPanel({
  activeTab,
  onTabChange,
  selectedNode,
  highlightedBillId,
  onSelectNodeById,
  nodes = [],
  bills,
  events,
  news,
  changes = [],
  globalSearch,
  followedIds,
  followedCount,
  onToggleFollow,
}: InspectorPanelProps) {
  const [billLocalFilter, setBillLocalFilter] = useState('');
  const [billTopicFilter, setBillTopicFilter] = useState<TopicId | 'all'>('all');
  const [billImportanceFilter, setBillImportanceFilter] = useState<BillImportanceFilter>('key');
  const [billSort, setBillSort] = useState<BillSortOption>('popular');
  const [visibleBillLimit, setVisibleBillLimit] = useState(BILL_PAGE_SIZE);
  const [onlyFollowed, setOnlyFollowed] = useState(false);
  const [updatesSubFilter, setUpdatesSubFilter] = useState<'all' | 'changes' | 'events' | 'news'>('all');

  const [supportersCache, setSupportersCache] = useState<Record<string, BillSupportersDetail>>({});
  const [supportersLoading, setSupportersLoading] = useState<Record<string, boolean>>({});
  const [supportersError, setSupportersError] = useState<Record<string, string | null>>({});

  const [historyCache, setHistoryCache] = useState<Record<string, MemberCareerHistory>>({});
  const [historyLoading, setHistoryLoading] = useState<Record<string, boolean>>({});
  const [historyError, setHistoryError] = useState<Record<string, string | null>>({});

  useEffect(() => {
    setVisibleBillLimit(BILL_PAGE_SIZE);
  }, [globalSearch, billLocalFilter, billTopicFilter, billImportanceFilter, onlyFollowed, billSort]);

  useEffect(() => {
    if (!highlightedBillId || activeTab !== 'bills') return;
    setBillLocalFilter('');
    setBillTopicFilter('all');
    setOnlyFollowed(false);
    const targetBill = bills.find((b) => b.id === highlightedBillId);
    if (targetBill && billImportanceFilter !== 'all') {
      const inCurrentBucket = filterBillsByImportance([targetBill], billImportanceFilter).length > 0;
      if (!inCurrentBucket) {
        setBillImportanceFilter('all');
      }
    }
    setVisibleBillLimit((prev) => Math.max(prev, bills.length));
    const el = document.getElementById(`bill-card-${highlightedBillId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [highlightedBillId, activeTab, bills, billImportanceFilter]);

  const ensureSupportersLoaded = useCallback(
    async (bill: BillItem) => {
      const billId = bill.id;
      if (supportersCache[billId] || supportersLoading[billId]) {
        return;
      }

      setSupportersLoading((prev) => ({ ...prev, [billId]: true }));
      setSupportersError((prev) => ({ ...prev, [billId]: null }));

      try {
        const url = `/api/bills/${encodeURIComponent(bill.parliamentSession)}/${encodeURIComponent(bill.number)}/supporters`;
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const detail: BillSupportersDetail = await res.json();
        setSupportersCache((prev) => ({ ...prev, [billId]: detail }));
      } catch (err) {
        setSupportersError((prev) => ({
          ...prev,
          [billId]: err instanceof Error ? err.message : 'Unable to load vote details',
        }));
      } finally {
        setSupportersLoading((prev) => ({ ...prev, [billId]: false }));
      }
    },
    [supportersCache, supportersLoading]
  );

  const ensureHistoryLoaded = useCallback(
    async (personId: string) => {
      if (historyCache[personId] || historyLoading[personId]) {
        return;
      }

      setHistoryLoading((prev) => ({ ...prev, [personId]: true }));
      setHistoryError((prev) => ({ ...prev, [personId]: null }));

      try {
        const url = `/api/members/${encodeURIComponent(personId)}/history`;
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const history: MemberCareerHistory = await res.json();
        setHistoryCache((prev) => ({ ...prev, [personId]: history }));
      } catch (err) {
        setHistoryError((prev) => ({
          ...prev,
          [personId]: err instanceof Error ? err.message : 'Unable to load career history',
        }));
      } finally {
        setHistoryLoading((prev) => ({ ...prev, [personId]: false }));
      }
    },
    [historyCache, historyLoading]
  );

  const selectedPersonId = useMemo(
    () => extractPersonId(selectedNode),
    [selectedNode]
  );

  const selectedMetrics = useMemo(
    () => (selectedNode ? calculateTenureMetrics(selectedNode.tenure) : null),
    [selectedNode]
  );

  const relatedBills = useMemo(
    () => (selectedNode ? findRelatedBills(selectedNode, bills) : []),
    [selectedNode, bills]
  );

  const nodesById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const parentNode = useMemo(
    () => (selectedNode?.parentId ? nodesById.get(selectedNode.parentId) ?? null : null),
    [selectedNode, nodesById]
  );

  const directReportsCount = useMemo(() => {
    if (!selectedNode) return 0;
    let count = 0;
    for (const n of nodes) {
      if (n.parentId === selectedNode.id) count += 1;
    }
    return count;
  }, [nodes, selectedNode]);

  const linkedNode = useMemo(
    () => (selectedNode?.linkedNodeId ? nodesById.get(selectedNode.linkedNodeId) ?? null : null),
    [selectedNode, nodesById]
  );

  const importanceCounts = useMemo(
    () => ({
      key: bills.filter(isKeyBill).length,
      government: bills.filter((b) => Boolean(b.isGovernmentBill)).length,
      enacted: bills.filter((b) => Boolean(b.enactedDate)).length,
      voted: bills.filter((b) => Boolean(b.supporters?.latestVote)).length,
      all: bills.length,
    }),
    [bills]
  );

  const visibleBills = useMemo(() => {
    let list = filterBillsByImportance(bills, billImportanceFilter);
    list = filterBills(list, globalSearch);
    if (billLocalFilter.trim()) {
      list = filterBills(list, billLocalFilter);
    }
    if (billTopicFilter !== 'all') {
      list = list.filter((b) => b.topics?.includes(billTopicFilter));
    }
    if (onlyFollowed) {
      list = list.filter((b) => followedIds.has(b.id));
    }
    const sorted = [...list];
    if (billSort === 'popular') {
      sorted.sort((a, b) => {
        const aScore = (a.popularityScore ?? 0) + getBillHierarchyWeight(a, nodesById);
        const bScore = (b.popularityScore ?? 0) + getBillHierarchyWeight(b, nodesById);
        const scoreDiff = bScore - aScore;
        if (scoreDiff !== 0) return scoreDiff;
        const dateDiff = b.lastUpdated.localeCompare(a.lastUpdated);
        if (dateDiff !== 0) return dateDiff;
        return compareBillNumbers(a.number, b.number);
      });
    } else if (billSort === 'recent') {
      sorted.sort((a, b) => {
        const dateDiff = b.lastUpdated.localeCompare(a.lastUpdated);
        if (dateDiff !== 0) return dateDiff;
        return compareBillNumbers(a.number, b.number);
      });
    } else if (billSort === 'number') {
      sorted.sort((a, b) => compareBillNumbers(a.number, b.number));
    }
    return sorted;
  }, [
    bills,
    billImportanceFilter,
    globalSearch,
    billLocalFilter,
    billTopicFilter,
    onlyFollowed,
    followedIds,
    billSort,
    nodesById,
  ]);

  const paginatedBills = useMemo(
    () => visibleBills.slice(0, visibleBillLimit),
    [visibleBills, visibleBillLimit]
  );
  const remainingBillCount = Math.max(0, visibleBills.length - paginatedBills.length);

  const visibleEvents = useMemo(
    () => filterEvents(events, globalSearch),
    [events, globalSearch]
  );

  const visibleNews = useMemo(
    () => filterNews(news, globalSearch),
    [news, globalSearch]
  );

  const visibleChanges = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return changes;
    return changes.filter((ev) => {
      const haystack = [
        ev.entityName,
        ev.summary,
        CHANGE_EVENT_LABELS[ev.eventType],
        ev.details?.before ?? '',
        ev.details?.after ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [changes, globalSearch]);

  return (
    <aside className="inspector-panel" aria-label="Details, Legislation, and Updates">
      <div className="inspector-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'member'}
          className={`tab-btn ${activeTab === 'member' ? 'is-active' : ''}`}
          onClick={() => onTabChange('member')}
        >
          Member
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'bills'}
          className={`tab-btn ${activeTab === 'bills' ? 'is-active' : ''}`}
          onClick={() => onTabChange('bills')}
        >
          Bills <span className="tab-count">{visibleBills.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'updates'}
          className={`tab-btn ${activeTab === 'updates' ? 'is-active' : ''}`}
          onClick={() => onTabChange('updates')}
        >
          Changes &amp; Updates{' '}
          <span className="tab-count">
            {visibleChanges.length + visibleEvents.length + visibleNews.length}
          </span>
        </button>
      </div>

      <div className="inspector-body">
        {activeTab === 'member' && (
          <div className="tab-pane" role="tabpanel">
            {!selectedNode || !selectedMetrics ? (
              <div className="empty-state">
                <p className="empty-title">Select a position</p>
                <p className="empty-subtitle">
                  Click any node in the org chart to inspect tenure lifespan, constitutional
                  basis, official links, and sponsored legislation.
                </p>
              </div>
            ) : (
              <div className="member-detail">
                <div className={`detail-header role-${selectedNode.roleType}`}>
                  <div className="detail-badges">
                    <span className={`role-pill role-pill-${selectedNode.roleType}`}>
                      {ROLE_LABELS[selectedNode.roleType]}
                    </span>
                    {selectedNode.party && (
                      <span className={`party-pill ${getPartyClass(selectedNode.party)}`}>
                        {selectedNode.party}
                      </span>
                    )}
                    {selectedNode.ridingOrRegion && (
                      <span className="region-pill">{selectedNode.ridingOrRegion}</span>
                    )}
                  </div>
                  <h2 className="detail-name">{selectedNode.name}</h2>
                  <p className="detail-title">{selectedNode.title}</p>
                  {selectedNode.topics && selectedNode.topics.length > 0 && (
                    <div className="detail-topics" aria-label="Responsibility topics">
                      {selectedNode.topics.map((topicId) => (
                        <span key={topicId} className="topic-pill">
                          {getTopicLabel(topicId)}
                        </span>
                      ))}
                    </div>
                  )}
                  {selectedNode.bio && <p className="detail-bio">{selectedNode.bio}</p>}
                  {selectedNode.officialUrl && (
                    <a
                      href={selectedNode.officialUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="official-link-btn"
                    >
                      View Official Profile ↗
                    </a>
                  )}
                </div>

                <div className="detail-section">
                  <h3 className="section-heading">Power &amp; Standing</h3>
                  <div className="standing-card">
                    <dl className="standing-grid">
                      <div className="standing-stat">
                        <dt>Power Role</dt>
                        <dd>{selectedNode.powerRole ?? ROLE_LABELS[selectedNode.roleType]}</dd>
                      </div>
                      {selectedNode.precedenceRank != null && (
                        <div className="standing-stat">
                          <dt>Order of Precedence</dt>
                          <dd>
                            <span className="precedence-rank-badge">
                              #{selectedNode.precedenceRank}
                            </span>
                          </dd>
                        </div>
                      )}
                      <div className="standing-stat">
                        <dt>Reports To</dt>
                        <dd>
                          {parentNode ? (
                            <button
                              type="button"
                              className="standing-link-btn"
                              onClick={() => onSelectNodeById(parentNode.id)}
                            >
                              {parentNode.name} ↗
                            </button>
                          ) : (
                            <span className="standing-muted">Top-level / Constitutional</span>
                          )}
                        </dd>
                      </div>
                      <div className="standing-stat">
                        <dt>Oversees</dt>
                        <dd>
                          {directReportsCount}{' '}
                          {directReportsCount === 1 ? 'direct report' : 'direct reports'}
                        </dd>
                      </div>
                      {selectedNode.linkedNodeId && (
                        <div className="standing-stat standing-stat-full">
                          <dt>Dual Role</dt>
                          <dd>
                            <button
                              type="button"
                              className="cross-branch-chip"
                              onClick={() => onSelectNodeById(selectedNode.linkedNodeId!)}
                            >
                              ⇄{' '}
                              {selectedNode.linkedRoleLabel ||
                                linkedNode?.name ||
                                'View Linked Role'}{' '}
                              ↗
                            </button>
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                </div>

                <div className="detail-section">
                  <h3 className="section-heading">Position Lifespan &amp; Tenure</h3>
                  <div className="tenure-card">
                    <div className="tenure-bar-large-wrap">
                      <div className="tenure-bar-track is-large">
                        {selectedMetrics.progressPercent !== null ? (
                          <div
                            className={`tenure-bar-fill ${
                              selectedMetrics.isExpired
                                ? 'is-expired'
                                : selectedMetrics.progressPercent >= 80
                                  ? 'is-warning'
                                  : ''
                            }`}
                            style={
                              {
                                '--tenure-width': `${Math.min(100, Math.max(3, selectedMetrics.progressPercent))}%`,
                              } as CSSProperties
                            }
                          />
                        ) : (
                          <div className="tenure-bar-continuous" />
                        )}
                      </div>
                      <div className="tenure-bar-labels">
                        <span>
                          <strong>{selectedMetrics.formattedElapsed}</strong> elapsed (
                          {selectedMetrics.elapsedDays.toLocaleString()} days)
                        </span>
                        <span>
                          {selectedMetrics.formattedRemaining ? (
                            <>
                              <strong>{selectedMetrics.formattedRemaining}</strong>{' '}
                              {selectedMetrics.isExpired ? '' : 'remaining'}
                              {selectedMetrics.progressPercent !== null
                                ? ` (${selectedMetrics.progressPercent}%)`
                                : ''}
                            </>
                          ) : (
                            'No fixed end date'
                          )}
                        </span>
                      </div>
                    </div>

                    <dl className="tenure-grid">
                      <div className="tenure-stat">
                        <dt>Start Date</dt>
                        <dd>{formatShortDate(selectedMetrics.startDate)}</dd>
                      </div>
                      <div className="tenure-stat">
                        <dt>
                          {selectedNode.tenure.mandatoryRetirementAge
                            ? `Mandatory Retirement (Age ${selectedNode.tenure.mandatoryRetirementAge})`
                            : 'Projected / Term End'}
                        </dt>
                        <dd>
                          {selectedMetrics.effectiveEndDate
                            ? formatShortDate(selectedMetrics.effectiveEndDate)
                            : 'Life / Continuous'}
                        </dd>
                      </div>
                      <div className="tenure-stat tenure-stat-full">
                        <dt>Term Basis</dt>
                        <dd>{selectedNode.tenure.termBasis}</dd>
                      </div>
                    </dl>
                  </div>
                </div>

                {selectedPersonId && (
                  <details
                    key={selectedPersonId}
                    className="detail-section history-disclosure"
                    onToggle={(e) => {
                      if ((e.currentTarget as HTMLDetailsElement).open) {
                        void ensureHistoryLoaded(selectedPersonId);
                      }
                    }}
                  >
                    <summary className="history-summary">Career &amp; Role History</summary>
                    <div className="history-body">
                      {historyLoading[selectedPersonId] && (
                        <p className="muted-note">Loading parliamentary history…</p>
                      )}
                      {historyError[selectedPersonId] && (
                        <p className="muted-note">
                          Could not load history: {historyError[selectedPersonId]}
                        </p>
                      )}
                      {historyCache[selectedPersonId] && (() => {
                        const hist = historyCache[selectedPersonId];
                        const cabinetRoles = hist.roles.filter((r) => r.category === 'position');
                        const mpRoles = hist.roles.filter((r) => r.category === 'mp');
                        const committeeRoles = hist.roles.filter((r) => r.category === 'committee');

                        return (
                          <>
                            {hist.caucusChanges.length > 0 && (
                              <div className="history-group">
                                <h4 className="history-group-title">Caucus Switches</h4>
                                <ul className="history-list">
                                  {hist.caucusChanges.map((sw, idx) => (
                                    <li key={`${sw.date}-${idx}`} className="history-item">
                                      <span>
                                        {sw.fromParty} → {sw.toParty}
                                      </span>
                                      <span className="history-dates">
                                        {formatShortDate(sw.date)}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {cabinetRoles.length > 0 && (
                              <div className="history-group">
                                <h4 className="history-group-title">
                                  Cabinet &amp; Parliamentary Roles ({cabinetRoles.length})
                                </h4>
                                <ul className="history-list">
                                  {cabinetRoles.map((role, idx) => (
                                    <li key={`${role.title}-${idx}`} className="history-item">
                                      <span>{role.title}</span>
                                      <span className="history-dates">
                                        {formatShortDate(role.startDate)} –{' '}
                                        {role.endDate ? formatShortDate(role.endDate) : 'Present'}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {mpRoles.length > 0 && (
                              <div className="history-group">
                                <h4 className="history-group-title">
                                  MP Terms ({mpRoles.length})
                                </h4>
                                <ul className="history-list">
                                  {mpRoles.map((role, idx) => (
                                    <li key={`${role.title}-${idx}`} className="history-item">
                                      <span>
                                        {role.title}
                                        {role.organization ? ` (${role.organization})` : ''}
                                      </span>
                                      <span className="history-dates">
                                        {formatShortDate(role.startDate)} –{' '}
                                        {role.endDate ? formatShortDate(role.endDate) : 'Present'}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {committeeRoles.length > 0 && (
                              <div className="history-group">
                                <h4 className="history-group-title">
                                  Committee Service ({committeeRoles.length})
                                </h4>
                                <ul className="history-list">
                                  {committeeRoles.slice(0, 12).map((role, idx) => (
                                    <li key={`${role.title}-${idx}`} className="history-item">
                                      <span>
                                        {role.organization
                                          ? `${role.organization} (${role.title})`
                                          : role.title}
                                      </span>
                                      <span className="history-dates">
                                        {formatShortDate(role.startDate)} –{' '}
                                        {role.endDate ? formatShortDate(role.endDate) : 'Present'}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {hist.roles.length === 0 && (
                              <p className="muted-note">No historical roles returned.</p>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  </details>
                )}

                <div className="detail-section">
                  <h3 className="section-heading">
                    Related &amp; Sponsored Bills ({relatedBills.length})
                  </h3>
                  {relatedBills.length === 0 ? (
                    <p className="muted-note">
                      No direct bills matched to this position in the current session feed.
                    </p>
                  ) : (
                    <ul className="compact-bill-list">
                      {relatedBills.map((bill) => {
                        return (
                          <li key={bill.id} className="compact-bill-item">
                            <div className="compact-bill-top">
                              <div className="bill-card-badges">
                                <span className="bill-number-badge">{bill.number}</span>
                                <span className="bill-stage-pill">{bill.stage || bill.status}</span>
                                {bill.sponsorParty && (
                                  <span
                                    className={`party-pill ${getPartyClass(bill.sponsorParty)}`}
                                  >
                                    {bill.sponsorParty}
                                  </span>
                                )}
                              </div>
                            </div>
                            <p className="compact-bill-title">{bill.title}</p>
                            <div className="compact-bill-actions">
                              <button
                                type="button"
                                className={`follow-star-btn ${
                                  followedIds.has(bill.id) ? 'is-followed' : ''
                                }`}
                                onClick={() => onToggleFollow(bill.id)}
                              >
                                {followedIds.has(bill.id) ? '★ Following' : '☆ Follow'}
                              </button>
                              <a
                                href={bill.officialUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-official-link"
                              >
                                Follow Official Publication ↗
                              </a>
                            </div>
                            <details
                              className="votes-details"
                              onToggle={(e) => {
                                if (e.currentTarget.open) {
                                  void ensureSupportersLoaded(bill);
                                }
                              }}
                            >
                              <summary className="supporters-toggle-btn">
                                Votes &amp; Officials
                              </summary>
                              <BillVotesConnectionsDrawer
                                bill={bill}
                                detail={supportersCache[bill.id]}
                                loading={Boolean(supportersLoading[bill.id])}
                                error={supportersError[bill.id] ?? null}
                                onSelectNodeById={onSelectNodeById}
                              />
                            </details>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'bills' && (
          <div className="tab-pane" role="tabpanel">
            <div className="bills-controls">
              <input
                type="search"
                className="local-filter-input"
                placeholder="Filter bills by number, title, stage, sponsor..."
                value={billLocalFilter}
                onChange={(e) => setBillLocalFilter(e.target.value)}
                aria-label="Filter bills"
              />
              <select
                className="bill-sort-select"
                value={billSort}
                onChange={(e) => setBillSort(e.target.value as BillSortOption)}
                aria-label="Sort bills"
              >
                <option value="popular">Most Active (Votes &amp; Progress)</option>
                <option value="recent">Recently Updated</option>
                <option value="number">Bill Number</option>
              </select>
              <select
                className="bill-topic-select"
                value={billTopicFilter}
                onChange={(e) => setBillTopicFilter(e.target.value as TopicId | 'all')}
                aria-label="Bill Topic"
              >
                <option value="all">All Topics</option>
                {TOPIC_OPTIONS.map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {topic.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={`chip-btn ${onlyFollowed ? 'is-active' : ''}`}
                onClick={() => setOnlyFollowed((prev) => !prev)}
                aria-pressed={onlyFollowed}
              >
                ★ Followed ({followedCount})
              </button>
            </div>

            <div className="updates-filter-bar" role="group" aria-label="Filter bills by importance">
              {(
                [
                  { id: 'key', label: `Key Bills (${importanceCounts.key})` },
                  { id: 'government', label: `Government (${importanceCounts.government})` },
                  { id: 'enacted', label: `Enacted (${importanceCounts.enacted})` },
                  { id: 'voted', label: `Voted (${importanceCounts.voted})` },
                  { id: 'all', label: `All (${importanceCounts.all})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`chip-btn ${billImportanceFilter === opt.id ? 'is-active' : ''}`}
                  onClick={() => setBillImportanceFilter(opt.id)}
                  aria-pressed={billImportanceFilter === opt.id}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {visibleBills.length === 0 ? (
              <div className="empty-state">
                <p className="empty-title">No matching bills</p>
                <p className="empty-subtitle">
                  {onlyFollowed
                    ? 'Star bills with "☆ Follow" to track them here.'
                    : 'Adjust your search or filter to see parliamentary legislation.'}
                </p>
              </div>
            ) : (
              <>
                <ul className="bills-list">
                  {paginatedBills.map((bill) => {
                  const isStarred = followedIds.has(bill.id);
                  const isHighlighted = highlightedBillId === bill.id;
                  return (
                    <li
                      key={bill.id}
                      id={`bill-card-${bill.id}`}
                      className={`bill-card ${isHighlighted ? 'is-highlighted' : ''}`}
                    >
                      <div className="bill-card-top">
                        <div className="bill-card-badges">
                          <span className="bill-number-badge">{bill.number}</span>
                          <span className="bill-stage-pill">{bill.stage || bill.status}</span>
                          {bill.sponsorParty && (
                            <span className={`party-pill ${getPartyClass(bill.sponsorParty)}`}>
                              {bill.sponsorParty}
                            </span>
                          )}
                          {bill.billType && (
                            <span className="bill-type-pill">{bill.billType}</span>
                          )}
                          {bill.reinstatedFrom && (
                            <span className="bill-reinstated-pill">
                              Reinstated from {bill.reinstatedFrom}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className={`follow-star-btn ${isStarred ? 'is-followed' : ''}`}
                          onClick={() => onToggleFollow(bill.id)}
                          aria-pressed={isStarred}
                        >
                          {isStarred ? '★ Following' : '☆ Follow'}
                        </button>
                      </div>

                      <h3 className="bill-title">{bill.title}</h3>
                      {bill.summary && <p className="bill-summary">{bill.summary}</p>}

                      {bill.topics && bill.topics.length > 0 && (
                        <div className="bill-topics" aria-label="Bill topics">
                          {bill.topics.map((topicId) => (
                            <span key={topicId} className="topic-pill">
                              {getTopicLabel(topicId)}
                            </span>
                          ))}
                        </div>
                      )}

                      {bill.sponsorName && (
                        <div className="bill-meta">
                          <span>
                            Sponsor:{' '}
                            {bill.sponsorNodeId ? (
                              <button
                                type="button"
                                className="locate-hierarchy-btn"
                                onClick={() => onSelectNodeById(bill.sponsorNodeId!)}
                              >
                                {bill.sponsorName} ↗
                              </button>
                            ) : (
                              bill.sponsorName
                            )}
                          </span>
                        </div>
                      )}

                      {(() => {
                        const progress = getLegislativeProgress(bill);
                        return (
                          <div
                            className="bill-progress"
                            aria-label={`Legislative progress: ${progress.caption}`}
                          >
                            <div className="bill-progress-track">
                              {LEGISLATIVE_STEPS.map((stepLabel, idx) => (
                                <div
                                  key={stepLabel}
                                  className={`bill-progress-step ${
                                    idx < progress.stepIndex
                                      ? 'is-complete'
                                      : idx === progress.stepIndex
                                        ? 'is-current'
                                        : ''
                                  }`}
                                >
                                  <span className="bill-progress-dot" aria-hidden="true" />
                                  <span className="bill-progress-step-label">{stepLabel}</span>
                                </div>
                              ))}
                            </div>
                            <span className="bill-progress-caption">{progress.caption}</span>
                          </div>
                        );
                      })()}

                      <div className="bill-meta">
                        <span>Introduced: {formatShortDate(bill.introducedDate)}</span>
                        {bill.enactedDate && (
                          <span>Enacted: {formatShortDate(bill.enactedDate)}</span>
                        )}
                        <span>Updated: {formatShortDate(bill.lastUpdated)}</span>
                      </div>

                      <div className="bill-footer">
                        <a
                          href={bill.officialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="official-bill-cta"
                        >
                          Follow Official Publication ↗
                        </a>
                      </div>

                      <details
                        className="votes-details"
                        onToggle={(e) => {
                          if (e.currentTarget.open) {
                            void ensureSupportersLoaded(bill);
                          }
                        }}
                      >
                        <summary className="supporters-toggle-btn">
                          Votes &amp; Officials
                        </summary>
                        <BillVotesConnectionsDrawer
                          bill={bill}
                          detail={supportersCache[bill.id]}
                          loading={Boolean(supportersLoading[bill.id])}
                          error={supportersError[bill.id] ?? null}
                          onSelectNodeById={onSelectNodeById}
                        />
                      </details>
                    </li>
                  );
                })}
                </ul>
                {remainingBillCount > 0 && (
                  <button
                    type="button"
                    className="chip-btn"
                    onClick={() => setVisibleBillLimit((prev) => prev + BILL_PAGE_SIZE)}
                  >
                    Show {Math.min(BILL_PAGE_SIZE, remainingBillCount)} more ({remainingBillCount}{' '}
                    remaining)
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === 'updates' && (
          <div className="tab-pane" role="tabpanel">
            <div className="updates-filter-bar">
              <button
                type="button"
                className={`chip-btn ${updatesSubFilter === 'all' ? 'is-active' : ''}`}
                onClick={() => setUpdatesSubFilter('all')}
              >
                All ({visibleChanges.length + visibleEvents.length + visibleNews.length})
              </button>
              <button
                type="button"
                className={`chip-btn ${updatesSubFilter === 'changes' ? 'is-active' : ''}`}
                onClick={() => setUpdatesSubFilter('changes')}
              >
                Changes ({visibleChanges.length})
              </button>
              <button
                type="button"
                className={`chip-btn ${updatesSubFilter === 'events' ? 'is-active' : ''}`}
                onClick={() => setUpdatesSubFilter('events')}
              >
                Events ({visibleEvents.length})
              </button>
              <button
                type="button"
                className={`chip-btn ${updatesSubFilter === 'news' ? 'is-active' : ''}`}
                onClick={() => setUpdatesSubFilter('news')}
              >
                Official News ({visibleNews.length})
              </button>
            </div>

            {(updatesSubFilter === 'all' || updatesSubFilter === 'changes') && (
              <div className="updates-section">
                <h3 className="section-heading">Detected Changes &amp; Diffs</h3>
                {visibleChanges.length === 0 ? (
                  <p className="muted-note">No matching changes.</p>
                ) : (
                  <ul className="updates-list">
                    {visibleChanges.map((ev) => {
                      const canJumpToNode = nodesById.has(ev.entityId);
                      return (
                        <li key={ev.id} className="update-card change-card">
                          <div className="update-card-top">
                            <span className={`change-type-pill change-sev-${ev.severity}`}>
                              {CHANGE_EVENT_LABELS[ev.eventType]}
                            </span>
                            <span className="update-date">
                              {formatShortDate(ev.effectiveDate ?? ev.detectedAt)}
                            </span>
                          </div>
                          <h4 className="update-title">
                            {canJumpToNode ? (
                              <button
                                type="button"
                                className="change-entity-btn"
                                onClick={() => onSelectNodeById(ev.entityId)}
                              >
                                {ev.entityName}
                              </button>
                            ) : (
                              ev.entityName
                            )}
                          </h4>
                          <p className="update-desc">{ev.summary}</p>
                          {ev.details && (ev.details.before || ev.details.after) && (
                            <div className="change-diff-pill">
                              <span>{ev.details.before ?? '—'}</span>
                              <span aria-hidden="true">→</span>
                              <span>{ev.details.after ?? '—'}</span>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            {(updatesSubFilter === 'all' || updatesSubFilter === 'events') && (
              <div className="updates-section">
                <h3 className="section-heading">Parliamentary &amp; Term Events</h3>
                {visibleEvents.length === 0 ? (
                  <p className="muted-note">No matching events.</p>
                ) : (
                  <ul className="updates-list">
                    {visibleEvents.map((ev) => (
                      <li key={ev.id} className="update-card">
                        <div className="update-card-top">
                          <span className={`event-cat-pill cat-${ev.category}`}>
                            {ev.category}
                          </span>
                          <span className="update-date">{formatShortDate(ev.date)}</span>
                        </div>
                        <h4 className="update-title">{ev.title}</h4>
                        <p className="update-desc">{ev.description}</p>
                        {ev.officialUrl && (
                          <a
                            href={ev.officialUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-official-link"
                          >
                            Official Source ↗
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {(updatesSubFilter === 'all' || updatesSubFilter === 'news') && (
              <div className="updates-section">
                <h3 className="section-heading">Official Government News</h3>
                {visibleNews.length === 0 ? (
                  <p className="muted-note">No matching news items.</p>
                ) : (
                  <ul className="updates-list">
                    {visibleNews.map((item) => (
                      <li key={item.id} className="update-card">
                        <div className="update-card-top">
                          <span className="news-source-pill">{item.source}</span>
                          <span className="update-date">
                            {formatShortDate(item.publishedAt)}
                          </span>
                        </div>
                        <h4 className="update-title">{item.title}</h4>
                        {item.summary && <p className="update-desc">{item.summary}</p>}
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-official-link"
                        >
                          Read Official Release ↗
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
