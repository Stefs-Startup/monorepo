import { TOPIC_OPTIONS, type TopicId } from '../shared/topics.js';
import type {
  CountryCode,
  CountrySummary,
} from '../shared/types.js';
import {
  BRANCH_OPTIONS,
  type BranchFilter,
  MEMBER_SORT_OPTIONS,
  type MemberSortOption,
} from '../utils/orgTree.js';
import { VIEW_REGISTRY, type ViewModeId } from '../views/types.js';

interface TopBarProps {
  countries: CountrySummary[];
  selectedCountry: CountryCode;
  onSelectCountry: (code: CountryCode) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  branchFilter: BranchFilter;
  onBranchChange: (branch: BranchFilter) => void;
  topicFilter: TopicId | 'all';
  onTopicChange: (topic: TopicId | 'all') => void;
  onlyWithBills: boolean;
  onOnlyWithBillsChange: (value: boolean) => void;
  memberSort: MemberSortOption;
  onMemberSortChange: (sort: MemberSortOption) => void;
  viewMode: ViewModeId;
  onViewModeChange: (mode: ViewModeId) => void;
}

export function TopBar({
  countries,
  selectedCountry,
  onSelectCountry,
  searchQuery,
  onSearchChange,
  branchFilter,
  onBranchChange,
  topicFilter,
  onTopicChange,
  onlyWithBills,
  onOnlyWithBillsChange,
  memberSort,
  onMemberSortChange,
  viewMode,
  onViewModeChange,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-row topbar-primary">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            🏛️
          </div>
          <div>
            <h1 className="brand-title">Government Org Chart</h1>
            <p className="brand-subtitle">
              Hierarchy, Tenure Lifespan, Legislation &amp; Official Updates
            </p>
          </div>
        </div>

        <div className="topbar-controls">
          <div className="view-switcher" role="group" aria-label="View mode">
            {VIEW_REGISTRY.map((view) => (
              <button
                key={view.id}
                type="button"
                className={`view-switcher-btn ${viewMode === view.id ? 'is-active' : ''}`}
                onClick={() => onViewModeChange(view.id)}
                aria-pressed={viewMode === view.id}
                title={view.description}
              >
                {view.label}
              </button>
            ))}
          </div>

          <label className="country-select-wrap">
            <span className="sr-only">Select Country</span>
            <select
              className="country-select"
              value={selectedCountry}
              onChange={(e) => onSelectCountry(e.target.value as CountryCode)}
              aria-label="Country"
            >
              {countries.length === 0 ? (
                <option value="CA">Canada</option>
              ) : (
                countries.map((c) => (
                  <option
                    key={c.countryCode}
                    value={c.countryCode}
                    disabled={!c.available}
                  >
                    {c.countryName}
                    {!c.available ? ' (Coming soon)' : ''}
                  </option>
                ))
              )}
            </select>
          </label>
        </div>
      </div>

      <search className="topbar-row topbar-filters" aria-label="Filter government hierarchy and legislation">
        <div className="search-box">
          <span className="search-icon" aria-hidden="true">
            ⌕
          </span>
          <input
            type="search"
            className="search-input"
            placeholder="Search officials, ridings, bills, events, news..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Search government org chart, bills, events, and news"
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </div>

        <nav className="branch-chips" aria-label="Filter by government branch">
          {BRANCH_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`chip-btn ${branchFilter === opt.id ? 'is-active' : ''}`}
              onClick={() => onBranchChange(opt.id)}
              aria-pressed={branchFilter === opt.id}
            >
              {opt.label}
            </button>
          ))}
        </nav>

        <label className="topic-filter-wrap">
          <span className="sr-only">Responsibility Topic</span>
          <select
            className="topic-select"
            value={topicFilter}
            onChange={(e) => onTopicChange(e.target.value as TopicId | 'all')}
            aria-label="Responsibility Topic"
          >
            <option value="all">All Responsibilities</option>
            {TOPIC_OPTIONS.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.label}
              </option>
            ))}
          </select>
        </label>

        <label className="member-sort-wrap">
          <span className="sr-only">Sort Members</span>
          <select
            className="member-sort-select"
            value={memberSort}
            onChange={(e) => onMemberSortChange(e.target.value as MemberSortOption)}
            aria-label="Sort Members"
          >
            {MEMBER_SORT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                Sort: {opt.label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className={`chip-btn ${onlyWithBills ? 'is-active' : ''}`}
          onClick={() => onOnlyWithBillsChange(!onlyWithBills)}
          aria-pressed={onlyWithBills}
          aria-label="Filter to officials who drafted or sponsored bills"
        >
          📜 Has Bills
        </button>
      </search>
    </header>
  );
}
