import type { TopicId } from './topics.js';

export type CountryCode = 'CA' | 'US' | 'UK';

export type RoleType =
  | 'head_of_state'
  | 'executive'
  | 'cabinet'
  | 'legislature_upper'
  | 'legislature_lower'
  | 'judiciary'
  | 'agency';

export interface TenureInfo {
  /** ISO 8601 date string (YYYY-MM-DD) when the term/position began */
  startDate: string;
  /** ISO 8601 date string (YYYY-MM-DD) when the term ends or ended, if known */
  endDate?: string;
  /** Maximum term length in years (e.g. 5 for Canadian Parliament or GG convention) */
  maxTermYears?: number;
  /** Mandatory retirement age in years (e.g. 75 for Canadian Senators and Supreme Court Justices) */
  mandatoryRetirementAge?: number;
  /** ISO 8601 birth date (YYYY-MM-DD), used with mandatoryRetirementAge */
  birthDate?: string;
  /** Human-readable constitutional/statutory basis for the tenure */
  termBasis: string;
}

export interface GovNode {
  id: string;
  name: string;
  title: string;
  roleType: RoleType;
  parentId: string | null;
  party?: string;
  ridingOrRegion?: string;
  bio?: string;
  officialUrl?: string;
  photoUrl?: string;
  tenure: TenureInfo;
  billsSponsoredIds?: string[];
  topics?: TopicId[];
  linkedNodeId?: string;
  linkedRoleLabel?: string;
  precedenceRank?: number;
  powerRole?: string;
  seatCount?: number;
}

export interface BillLatestVote {
  voteNumber: number;
  date: string;
  description: string;
  result: string;
  yeaTotal: number;
  nayTotal: number;
  pairedTotal: number;
  officialVoteUrl: string;
}

export interface BillSupporters {
  backingSummary: string;
  sponsorParty?: string;
  latestVote?: BillLatestVote;
}

export interface BillPartyVote {
  partyName: string;
  partyShortName: string;
  vote: string;
  disagreement: number;
}

export interface BillSupporterMp {
  name: string;
  politicianUrl: string;
  party?: string;
  ridingOrRegion?: string;
  nodeId?: string;
  officialUrl?: string;
}

export interface BillSupportersDetail {
  billNumber: string;
  parliamentSession: string;
  backingSummary: string;
  isGovernmentBill?: boolean;
  sponsorName?: string;
  sponsorRole?: string;
  sponsorParty?: string;
  latestVote?: BillLatestVote;
  partyVotes: BillPartyVote[];
  sampleYeaMps: BillSupporterMp[];
  sourceStatus: 'live' | 'no-vote' | 'fallback';
}

export interface BillItem {
  id: string;
  number: string;
  title: string;
  longTitle?: string;
  billType?: string;
  originatingChamber?: string;
  status: string;
  stage: string;
  parliamentSession: string;
  sponsorName?: string;
  sponsorRole?: string;
  sponsorParty?: string;
  sponsorNodeId?: string;
  sponsorConstituency?: string;
  draftedBy?: string;
  administration?: string;
  reinstatedFrom?: string;
  isGovernmentBill?: boolean;
  introducedDate: string;
  lastUpdated: string;
  enactedDate?: string;
  enactedBy?: string;
  enactedByNodeId?: string;
  officialUrl: string;
  summary?: string;
  milestones?: Array<{ label: string; date: string }>;
  topics?: TopicId[];
  supporters?: BillSupporters;
  popularityScore?: number;
}

export type GovEventCategory =
  | 'legislation'
  | 'sitting'
  | 'election'
  | 'appointment'
  | 'committee';

export interface GovEvent {
  id: string;
  title: string;
  date: string;
  category: GovEventCategory;
  description: string;
  officialUrl?: string;
}

export interface NewsItem {
  id: string;
  title: string;
  source: string;
  publishedAt: string;
  url: string;
  summary?: string;
}

export interface DataSourceMeta {
  id: string;
  name: string;
  url: string;
  kind: 'api' | 'rss' | 'xml' | 'baseline';
  status: 'live' | 'cached' | 'fallback';
  fetchedAt: string;
  error?: string;
}

export interface CountryGovernmentData {
  countryCode: CountryCode;
  countryName: string;
  lastSyncedAt: string;
  dataSources: DataSourceMeta[];
  nodes: GovNode[];
  bills: BillItem[];
  events: GovEvent[];
  news: NewsItem[];
  changes?: GovChangeEvent[];
}

export type ChangeEventType =
  | 'CABINET_SHUFFLE'
  | 'PRECEDENCE_SHIFT'
  | 'CAUCUS_CHANGE'
  | 'MAJORITY_MARGIN_SHIFT'
  | 'BILL_STAGE_ADVANCED'
  | 'BILL_ENACTED'
  | 'VOTE_RECORDED';

export interface GovChangeEvent {
  id: string;
  countryCode: CountryCode;
  eventType: ChangeEventType;
  entityId: string;
  entityName: string;
  summary: string;
  detectedAt: string;
  effectiveDate?: string;
  severity: 'high' | 'medium' | 'low';
  details?: {
    before?: string;
    after?: string;
  };
}

export interface MemberHistoryRole {
  category: 'mp' | 'caucus' | 'position' | 'committee';
  title: string;
  organization?: string;
  startDate: string;
  endDate?: string;
}

export interface MemberCareerHistory {
  personId: string;
  nodeId?: string;
  name: string;
  roles: MemberHistoryRole[];
  caucusChanges: Array<{ fromParty: string; toParty: string; date: string }>;
  cabinetShuffles: Array<{ title: string; startDate: string; endDate?: string }>;
  sourceStatus: 'live' | 'cached' | 'unavailable';
  fetchedAt: string;
}

export interface CountrySummary {
  countryCode: CountryCode;
  countryName: string;
  available: boolean;
  description: string;
}
