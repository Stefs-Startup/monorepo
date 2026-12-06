import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCivicProgress } from '../hooks/useCivicProgress.js';
import type { BillItem, BillSupportersDetail } from '../shared/types.js';
import {
  buildCabinetSpotlight,
  buildTopicSummaries,
} from '../utils/cabinetHub.js';
import {
  type CivicFeedTab,
  type LegalPosition,
  buildCivicFeed,
  computeBillStageProgress,
  computeLobbyingWindow,
  extractAmendedStatutes,
  getInitials,
} from '../utils/civicFeed.js';
import {
  formatShortDate,
  getPartyClass,
  getTopicLabel,
} from '../utils/orgTree.js';
import type { GovViewProps } from './types.js';

const INITIAL_POST_LIMIT = 12;
const POST_PAGE_STEP = 10;

const POSITION_OPTIONS: Array<{ id: LegalPosition; label: string }> = [
  { id: 'monitor', label: 'Monitor' },
  { id: 'support', label: 'Support' },
  { id: 'amend', label: 'Amend' },
  { id: 'oppose', label: 'Oppose' },
];

export function CabinetHubView({
  topicFilter,
  onTopicChange,
  searchQuery,
  nodes,
  bills,
  changes,
  followedIds,
  onToggleFollow,
  onSelectNodeById,
  onSelectBillById,
  onFocusBranch,
  onOpenUpdatesTab,
}: GovViewProps) {
  const [feedTab, setFeedTab] = useState<CivicFeedTab>('watchlist');
  const [unreadOnly, setUnreadOnly] = useState(true);
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_POST_LIMIT);
  const [sessionKeepIds, setSessionKeepIds] = useState<Set<string>>(() => new Set());
  const [expandedSummaries, setExpandedSummaries] = useState<Set<string>>(() => new Set());
  const [openMilestonesIds, setOpenMilestonesIds] = useState<Set<string>>(() => new Set());
  const [openSupportersIds, setOpenSupportersIds] = useState<Set<string>>(() => new Set());
  const [supportersCache, setSupportersCache] = useState<Record<string, BillSupportersDetail>>({});
  const [supportersLoading, setSupportersLoading] = useState<Record<string, boolean>>({});
  const [supportersError, setSupportersError] = useState<Record<string, string | null>>({});

  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const {
    watchedTopics,
    positions,
    reviewedIds,
    toggleWatchTopic,
    setPosition,
    toggleReviewed,
  } = useCivicProgress();

  useEffect(() => {
    setVisibleLimit(INITIAL_POST_LIMIT);
  }, [feedTab, topicFilter, searchQuery, unreadOnly, shuffleSeed]);

  const spotlight = useMemo(
    () => buildCabinetSpotlight(bills, nodes, changes),
    [bills, nodes, changes]
  );

  const topicSummaries = useMemo(
    () => buildTopicSummaries(bills, nodes),
    [bills, nodes]
  );

  const activeTopicSummary = useMemo(
    () =>
      topicFilter === 'all'
        ? null
        : topicSummaries.find((t) => t.id === topicFilter) ?? null,
    [topicFilter, topicSummaries]
  );

  const activeTopicCommitteeCount = useMemo(() => {
    if (topicFilter === 'all') return 0;
    return bills.filter(
      (b) =>
        b.topics?.includes(topicFilter) &&
        computeLobbyingWindow(b).level === 'committee'
    ).length;
  }, [bills, topicFilter]);

  const committeeBillsCount = useMemo(
    () => bills.filter((b) => computeLobbyingWindow(b).level === 'committee').length,
    [bills]
  );

  const tabCounts = useMemo(
    () => ({
      watchlist: buildCivicFeed(bills, {
        tab: 'watchlist',
        topicFilter,
        watchedTopics,
        searchQuery,
        followedIds,
        reviewedIds,
        unreadOnly,
        sessionKeepIds,
        shuffleSeed,
      }).length,
      committee: bills.filter((b) => computeLobbyingWindow(b).level === 'committee').length,
      cabinet: bills.filter((b) => Boolean(b.isGovernmentBill)).length,
      votes: bills.filter((b) => Boolean(b.supporters?.latestVote)).length,
      all: bills.length,
    }),
    [
      bills,
      topicFilter,
      watchedTopics,
      searchQuery,
      followedIds,
      reviewedIds,
      unreadOnly,
      sessionKeepIds,
      shuffleSeed,
    ]
  );

  const feedBills = useMemo(
    () =>
      buildCivicFeed(bills, {
        tab: feedTab,
        topicFilter,
        watchedTopics,
        searchQuery,
        followedIds,
        reviewedIds,
        unreadOnly,
        sessionKeepIds,
        shuffleSeed,
      }),
    [
      bills,
      feedTab,
      topicFilter,
      watchedTopics,
      searchQuery,
      followedIds,
      reviewedIds,
      unreadOnly,
      sessionKeepIds,
      shuffleSeed,
    ]
  );

  const visibleBills = useMemo(
    () => feedBills.slice(0, visibleLimit),
    [feedBills, visibleLimit]
  );

  const hasMore = visibleBills.length < feedBills.length;

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleLimit((prev) => prev + POST_PAGE_STEP);
        }
      },
      { rootMargin: '240px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, visibleBills.length]);

  const ensureSupportersLoaded = useCallback(
    async (bill: BillItem) => {
      const billId = bill.id;
      if (supportersCache[billId] || supportersLoading[billId]) return;

      setSupportersLoading((prev) => ({ ...prev, [billId]: true }));
      setSupportersError((prev) => ({ ...prev, [billId]: null }));

      try {
        const url = `/api/bills/${encodeURIComponent(bill.parliamentSession)}/${encodeURIComponent(bill.number)}/supporters`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const detail: BillSupportersDetail = await res.json();
        setSupportersCache((prev) => ({ ...prev, [billId]: detail }));
      } catch (err) {
        setSupportersError((prev) => ({
          ...prev,
          [billId]: err instanceof Error ? err.message : 'Unable to load supporter breakdown',
        }));
      } finally {
        setSupportersLoading((prev) => ({ ...prev, [billId]: false }));
      }
    },
    [supportersCache, supportersLoading]
  );

  const handleToggleSupporters = useCallback(
    (bill: BillItem) => {
      setOpenSupportersIds((prev) => {
        const next = new Set(prev);
        if (next.has(bill.id)) {
          next.delete(bill.id);
        } else {
          next.add(bill.id);
          void ensureSupportersLoaded(bill);
        }
        return next;
      });
    },
    [ensureSupportersLoaded]
  );

  const handlePositionClick = useCallback(
    (billId: string, pos: LegalPosition) => {
      setSessionKeepIds((prev) => {
        if (prev.has(billId)) return prev;
        const next = new Set(prev);
        next.add(billId);
        return next;
      });
      setPosition(billId, pos);
    },
    [setPosition]
  );

  const handleRotate = useCallback(() => {
    setSessionKeepIds(new Set());
    setShuffleSeed((prev) => prev + 1);
  }, []);

  const topChanges = useMemo(() => changes.slice(0, 2), [changes]);

  return (
    <section className="cabinet-hub" aria-label="Legislative Radar and Topic Watchlist">
      <div className="civic-feed-shell">
        <header className="civic-sticky-header">
          <div className="radar-strip" aria-label="Legislative Radar Summary">
            <button
              type="button"
              className={`radar-metric-btn ${committeeBillsCount > 0 ? 'is-urgent' : ''}`}
              onClick={() => setFeedTab('committee')}
            >
              <span className="radar-metric-label">Committee Window</span>
              <strong className="radar-metric-value">{committeeBillsCount}</strong>
            </button>

            <button
              type="button"
              className="radar-metric-btn"
              onClick={() => setFeedTab('cabinet')}
            >
              <span className="radar-metric-label">Cabinet Agenda</span>
              <strong className="radar-metric-value">{spotlight.governmentBillsCount}</strong>
            </button>

            <button
              type="button"
              className="radar-metric-btn"
              onClick={() => setFeedTab('watchlist')}
            >
              <span className="radar-metric-label">Watched Topics</span>
              <strong className="radar-metric-value">{watchedTopics.size}</strong>
            </button>

            <button
              type="button"
              className="radar-metric-btn"
              onClick={onOpenUpdatesTab}
            >
              <span className="radar-metric-label">Recent Changes</span>
              <strong className="radar-metric-value">{changes.length}</strong>
            </button>

            <button
              type="button"
              className="radar-metric-btn"
              onClick={() => onFocusBranch('executive')}
            >
              <span className="radar-metric-label">Cabinet Org</span>
              <strong className="radar-metric-value">{spotlight.cabinetMembersCount}</strong>
            </button>
          </div>

          <div className="feed-tabs-bar" role="tablist" aria-label="Legislative streams">
            <button
              type="button"
              role="tab"
              aria-selected={feedTab === 'watchlist'}
              className={`chip-btn ${feedTab === 'watchlist' ? 'is-active' : ''}`}
              onClick={() => setFeedTab('watchlist')}
            >
              {watchedTopics.size > 0 || followedIds.size > 0 ? 'Watchlist' : 'Radar Feed'} (
              {tabCounts.watchlist})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={feedTab === 'committee'}
              className={`chip-btn ${feedTab === 'committee' ? 'is-active' : ''}`}
              onClick={() => setFeedTab('committee')}
            >
              Committee Window ({tabCounts.committee})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={feedTab === 'cabinet'}
              className={`chip-btn ${feedTab === 'cabinet' ? 'is-active' : ''}`}
              onClick={() => setFeedTab('cabinet')}
            >
              Cabinet ({tabCounts.cabinet})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={feedTab === 'votes'}
              className={`chip-btn ${feedTab === 'votes' ? 'is-active' : ''}`}
              onClick={() => setFeedTab('votes')}
            >
              Recorded Votes ({tabCounts.votes})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={feedTab === 'all'}
              className={`chip-btn ${feedTab === 'all' ? 'is-active' : ''}`}
              onClick={() => setFeedTab('all')}
            >
              All ({tabCounts.all})
            </button>

            <div className="feed-stream-controls">
              <button
                type="button"
                className={`chip-btn ${unreadOnly ? 'is-active' : ''}`}
                aria-pressed={unreadOnly}
                onClick={() => setUnreadOnly((prev) => !prev)}
                title="Hide bills marked as reviewed"
              >
                Unread Only
              </button>
              <button
                type="button"
                className="feed-shuffle-btn"
                onClick={handleRotate}
                title="Rotate bills across topics"
              >
                ↻ Rotate
              </button>
            </div>
          </div>

          <div className="feed-topics-strip" aria-label="Policy topic watchlist">
            <button
              type="button"
              className={`feed-topic-chip ${topicFilter === 'all' ? 'is-active' : ''}`}
              onClick={() => onTopicChange('all')}
            >
              All Topics
            </button>
            {topicSummaries.map((topic) => {
              const isSelected = topicFilter === topic.id;
              const isWatched = watchedTopics.has(topic.id);
              return (
                <button
                  key={topic.id}
                  type="button"
                  className={`feed-topic-chip ${isSelected ? 'is-active' : ''} ${
                    isWatched ? 'is-watched' : ''
                  }`}
                  onClick={() => onTopicChange(isSelected ? 'all' : topic.id)}
                >
                  {isWatched && <span aria-hidden="true">★</span>}
                  #{topic.label}
                  <span className="feed-topic-count">{topic.governmentBills} Cab</span>
                </button>
              );
            })}
          </div>

          {activeTopicSummary && topicFilter !== 'all' && (
            <div className="topic-dossier-card">
              <div className="topic-dossier-top">
                <div>
                  <h2 className="topic-dossier-title">{activeTopicSummary.label}</h2>
                  <p className="topic-dossier-meta">
                    {activeTopicCommitteeCount} in Committee · {activeTopicSummary.governmentBills}{' '}
                    Cabinet · {activeTopicSummary.enactedBills} Enacted ·{' '}
                    {activeTopicSummary.totalBills} Total
                  </p>
                </div>
                <button
                  type="button"
                  className={`feed-follow-pill ${
                    watchedTopics.has(topicFilter) ? 'is-followed' : ''
                  }`}
                  onClick={() => toggleWatchTopic(topicFilter)}
                >
                  {watchedTopics.has(topicFilter) ? '★ Watching Topic' : '+ Watch Topic'}
                </button>
              </div>

              {activeTopicSummary.activeMinisters.length > 0 && (
                <div className="topic-dossier-ministers">
                  <span className="feed-yea-label">Lead Cabinet Ministers:</span>
                  {activeTopicSummary.activeMinisters.map((minister) => (
                    <button
                      key={minister.id}
                      type="button"
                      className="topic-minister-pill"
                      title={minister.title}
                      onClick={() => onSelectNodeById(minister.id)}
                    >
                      {minister.name} ({minister.title})
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </header>

        {topChanges.length > 0 && (
          <div className="feed-digest-banner">
            <div className="feed-digest-items">
              <span className="feed-digest-label">Latest Diffs:</span>
              {topChanges.map((ev) => (
                <span key={ev.id} className="feed-digest-pill">
                  <strong>{ev.entityName}</strong> — {ev.summary}
                </span>
              ))}
            </div>
            <button
              type="button"
              className="standing-link-btn"
              onClick={onOpenUpdatesTab}
            >
              See all {changes.length} →
            </button>
          </div>
        )}

        {visibleBills.length === 0 ? (
          <div className="cabinet-empty">
            <p>No bills match the current stream, topic, or search query.</p>
          </div>
        ) : (
          <div className="feed-stream">
            {visibleBills.map((bill) => {
              const sponsorLabel =
                bill.sponsorName ??
                (bill.isGovernmentBill ? 'Cabinet / Government' : 'Parliamentary Sponsor');
              const partyName = bill.sponsorParty ?? bill.supporters?.sponsorParty;
              const partyClass = getPartyClass(partyName);
              const stageProgress = computeBillStageProgress(bill);
              const lobbyingWindow = computeLobbyingWindow(bill);
              const amendedStatutes = extractAmendedStatutes(bill);
              const vote = bill.supporters?.latestVote;
              const totalCast = vote ? vote.yeaTotal + vote.nayTotal : 0;
              const yeaPct =
                vote && totalCast > 0 ? Math.round((vote.yeaTotal / totalCast) * 100) : 0;
              const voteMargin = vote ? vote.yeaTotal - vote.nayTotal : 0;
              const isSupportersOpen = openSupportersIds.has(bill.id);
              const isMilestonesOpen = openMilestonesIds.has(bill.id);
              const detail = supportersCache[bill.id];
              const isLoadingDetail = Boolean(supportersLoading[bill.id]);
              const detailError = supportersError[bill.id];
              const position = positions[bill.id];
              const isFollowed = followedIds.has(bill.id);
              const isReviewed = reviewedIds.has(bill.id);
              const contextText =
                bill.summary && bill.summary !== bill.title
                  ? bill.summary
                  : bill.longTitle && bill.longTitle !== bill.title
                    ? bill.longTitle
                    : undefined;
              const isSummaryExpanded = expandedSummaries.has(bill.id);

              return (
                <article
                  key={bill.id}
                  className={`feed-post ${isReviewed ? 'is-reviewed' : ''}`}
                >
                  <div className="feed-post-header">
                    <div className={`feed-avatar ${partyClass}`} aria-hidden="true">
                      {getInitials(sponsorLabel)}
                    </div>

                    <div className="feed-post-author">
                      <div className="feed-post-author-row">
                        {bill.sponsorNodeId ? (
                          <button
                            type="button"
                            className="feed-author-btn"
                            onClick={() => onSelectNodeById(bill.sponsorNodeId!)}
                          >
                            {sponsorLabel}
                          </button>
                        ) : (
                          <span className="feed-author-name">{sponsorLabel}</span>
                        )}
                        <span className={`window-pill win-${lobbyingWindow.level}`}>
                          {lobbyingWindow.label}
                        </span>
                        {bill.isGovernmentBill && (
                          <span className="cabinet-bill-badge is-cabinet">Cabinet Bill</span>
                        )}
                      </div>

                      <div className="feed-post-handle">
                        <span>@{bill.number}</span>
                        {bill.billType && <span>· {bill.billType}</span>}
                        {bill.sponsorRole && <span>· {bill.sponsorRole}</span>}
                        {partyName && <span>· {partyName}</span>}
                        <span>· {formatShortDate(bill.lastUpdated)}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      className={`feed-follow-pill ${isFollowed ? 'is-followed' : ''}`}
                      onClick={() => onToggleFollow(bill.id)}
                    >
                      {isFollowed ? '★ Tracking' : '+ Track'}
                    </button>
                  </div>

                  <div className="feed-post-body">
                    <div className="feed-title-row">
                      <h3 className="feed-post-title">{bill.title}</h3>
                      {bill.reinstatedFrom && (
                        <span className="reinstated-pill">
                          Reinstated from {bill.reinstatedFrom}
                        </span>
                      )}
                    </div>

                    {amendedStatutes.length > 0 && (
                      <div className="statutes-row">
                        <span className="statutes-label">Amends:</span>
                        {amendedStatutes.map((statute) => (
                          <span key={statute} className="statute-chip">
                            {statute}
                          </span>
                        ))}
                      </div>
                    )}

                    {contextText && (
                      <div className="feed-post-context">
                        <p className={isSummaryExpanded ? '' : 'is-clamped'}>{contextText}</p>
                        {contextText.length > 170 && (
                          <button
                            type="button"
                            className="standing-link-btn"
                            onClick={() =>
                              setExpandedSummaries((prev) => {
                                const next = new Set(prev);
                                if (next.has(bill.id)) next.delete(bill.id);
                                else next.add(bill.id);
                                return next;
                              })
                            }
                          >
                            {isSummaryExpanded ? 'Show less' : 'Read full legal title'}
                          </button>
                        )}
                      </div>
                    )}

                    <div className="feed-stage-box">
                      <div className="feed-stage-track" aria-label="Legislative progress">
                        {stageProgress.labels.map((label, idx) => (
                          <div
                            key={label}
                            className={`feed-stage-step ${
                              idx <= stageProgress.stepIndex ? 'is-complete' : ''
                            } ${idx === stageProgress.stepIndex ? 'is-current' : ''}`}
                            title={label}
                          >
                            <span className="feed-stage-dot" />
                            <span className="feed-stage-label">{label}</span>
                          </div>
                        ))}
                      </div>
                      <div className="feed-stage-meta-row">
                        <p className="feed-stage-status">{bill.status}</p>
                        {bill.milestones && bill.milestones.length > 0 && (
                          <button
                            type="button"
                            className="feed-supporters-toggle"
                            onClick={() =>
                              setOpenMilestonesIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(bill.id)) next.delete(bill.id);
                                else next.add(bill.id);
                                return next;
                              })
                            }
                          >
                            {isMilestonesOpen
                              ? 'Hide Milestones ▴'
                              : `Milestones (${bill.milestones.length}) ▾`}
                          </button>
                        )}
                      </div>
                      <p className="feed-window-guidance">{lobbyingWindow.guidance}</p>

                      {isMilestonesOpen && bill.milestones && (
                        <ul className="milestones-list">
                          {bill.milestones.map((m, idx) => (
                            <li key={`${m.label}-${idx}`} className="milestone-item">
                              <span>{m.label}</span>
                              <span className="history-dates">{formatShortDate(m.date)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="feed-vote-box">
                      <div className="feed-vote-summary-row">
                        <span className="feed-vote-summary">
                          {bill.supporters?.backingSummary ??
                            (bill.isGovernmentBill
                              ? 'Cabinet-backed legislation'
                              : bill.billType ?? 'Active bill')}
                        </span>
                        <button
                          type="button"
                          className="feed-supporters-toggle"
                          aria-expanded={isSupportersOpen}
                          onClick={() => handleToggleSupporters(bill)}
                        >
                          {isSupportersOpen ? 'Hide Supporters ▴' : 'Supporters & Party Votes ▾'}
                        </button>
                      </div>

                      {vote && totalCast > 0 && (
                        <div className="feed-vote-meter">
                          <div className="feed-vote-bar" aria-hidden="true">
                            <div
                              className="feed-vote-yea"
                              style={{ width: `${yeaPct}%` }}
                            />
                            <div
                              className="feed-vote-nay"
                              style={{ width: `${100 - yeaPct}%` }}
                            />
                          </div>
                          <div className="feed-vote-counts">
                            <span className="is-yea">
                              Yea {vote.yeaTotal} ({yeaPct}%)
                            </span>
                            <span>
                              {vote.result} ({voteMargin >= 0 ? `+${voteMargin}` : voteMargin} margin) ·{' '}
                              {formatShortDate(vote.date)}
                            </span>
                            <span className="is-nay">Nay {vote.nayTotal}</span>
                          </div>
                        </div>
                      )}

                      {isSupportersOpen && (
                        <div className="feed-supporters-drawer">
                          {isLoadingDetail && (
                            <p className="muted-note">Loading live party &amp; MP supporters…</p>
                          )}
                          {detailError && (
                            <p className="muted-note">Unable to load supporters: {detailError}</p>
                          )}
                          {detail && (
                            <>
                              {detail.partyVotes.length > 0 ? (
                                <div className="feed-party-votes">
                                  {detail.partyVotes.map((pv) => (
                                    <span
                                      key={pv.partyShortName}
                                      className={`feed-party-pill ${
                                        pv.vote.toLowerCase().includes('yea') ? 'is-yea' : 'is-nay'
                                      }`}
                                    >
                                      {pv.partyShortName}: {pv.vote}
                                      {pv.disagreement > 0 ? ' (Split)' : ''}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <p className="muted-note">
                                  No recorded House party division yet ({detail.backingSummary}).
                                </p>
                              )}

                              {detail.sampleYeaMps.length > 0 && (
                                <div className="feed-yea-mps">
                                  <span className="feed-yea-label">Sample Yea MPs:</span>
                                  {detail.sampleYeaMps.slice(0, 6).map((mp) =>
                                    mp.nodeId ? (
                                      <button
                                        key={mp.name}
                                        type="button"
                                        className="topic-minister-pill"
                                        onClick={() => onSelectNodeById(mp.nodeId!)}
                                      >
                                        {mp.name}
                                      </button>
                                    ) : (
                                      <span key={mp.name} className="topic-minister-pill">
                                        {mp.name}
                                      </span>
                                    )
                                  )}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {bill.topics && bill.topics.length > 0 && (
                      <div className="cabinet-bill-topics">
                        {bill.topics.slice(0, 3).map((tid) => (
                          <button
                            key={tid}
                            type="button"
                            className={`cabinet-topic-pill ${topicFilter === tid ? 'is-active' : ''}`}
                            onClick={() => onTopicChange(topicFilter === tid ? 'all' : tid)}
                          >
                            #{getTopicLabel(tid)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <footer className="feed-actions-bar">
                    <div className="position-group" role="group" aria-label="Legal position">
                      {POSITION_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`position-btn pos-${opt.id} ${
                            position === opt.id ? 'is-active' : ''
                          }`}
                          onClick={() => handlePositionClick(bill.id, opt.id)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      className={`feed-action-btn ${isReviewed ? 'is-followed' : ''}`}
                      onClick={() => toggleReviewed(bill.id)}
                    >
                      {isReviewed ? '✓ Reviewed' : 'Mark Reviewed'}
                    </button>

                    <div className="feed-external-links">
                      <a
                        href={bill.officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-official-link"
                      >
                        LEGISinfo ↗
                      </a>
                      <button
                        type="button"
                        className="feed-action-btn is-details"
                        onClick={() => onSelectBillById(bill.id)}
                      >
                        Inspector →
                      </button>
                    </div>
                  </footer>
                </article>
              );
            })}
          </div>
        )}

        {hasMore && (
          <div ref={sentinelRef} className="cabinet-load-more">
            <button
              type="button"
              className="chip-btn"
              onClick={() => setVisibleLimit((prev) => prev + POST_PAGE_STEP)}
            >
              Load more bills ({feedBills.length - visibleBills.length} remaining)
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
