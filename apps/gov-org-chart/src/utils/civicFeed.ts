import type { TopicId } from '../shared/topics.js';
import type { BillItem } from '../shared/types.js';
import { compareBillNumbers } from './orgTree.js';

export type LegalPosition = 'monitor' | 'support' | 'amend' | 'oppose';
export type CivicFeedTab = 'watchlist' | 'committee' | 'cabinet' | 'votes' | 'all';
export type InterventionLevel = 'committee' | 'debate' | 'senate' | 'early' | 'enacted';

export interface LobbyingWindow {
  level: InterventionLevel;
  label: string;
  guidance: string;
}

export interface StageProgress {
  stepIndex: number;
  totalSteps: number;
  labels: string[];
  currentLabel: string;
  isEnacted: boolean;
}

const PIPELINE_STAGES = [
  '1st Reading',
  '2nd Reading',
  'Committee',
  '3rd Reading',
  'Royal Assent',
];

const GENERIC_STATUTE_PHRASES = new Set([
  'an act',
  'this act',
  'certain acts',
  'other acts',
  'related acts',
  'fourth act',
  'pro forma act',
]);

export function computeBillStageProgress(bill: BillItem): StageProgress {
  if (bill.enactedDate) {
    return {
      stepIndex: 4,
      totalSteps: PIPELINE_STAGES.length,
      labels: PIPELINE_STAGES,
      currentLabel: PIPELINE_STAGES[4],
      isEnacted: true,
    };
  }

  const text = `${bill.stage} ${bill.status}`.toLowerCase();
  let stepIndex = 0;
  if (text.includes('royal assent') || text.includes('law')) {
    stepIndex = 4;
  } else if (text.includes('third reading') || text.includes('3rd reading')) {
    stepIndex = 3;
  } else if (
    text.includes('committee') ||
    text.includes('report stage') ||
    text.includes('consideration in committee')
  ) {
    stepIndex = 2;
  } else if (text.includes('second reading') || text.includes('2nd reading')) {
    stepIndex = 1;
  }

  return {
    stepIndex,
    totalSteps: PIPELINE_STAGES.length,
    labels: PIPELINE_STAGES,
    currentLabel: PIPELINE_STAGES[stepIndex],
    isEnacted: stepIndex === 4,
  };
}

export function computeLobbyingWindow(bill: BillItem): LobbyingWindow {
  const statusAndStage = `${bill.stage} ${bill.status}`.toLowerCase();

  if (
    bill.enactedDate ||
    statusAndStage.includes('royal assent') ||
    statusAndStage.includes('received royal assent')
  ) {
    return {
      level: 'enacted',
      label: 'Enacted Law',
      guidance: 'In-force & regulatory compliance tracking',
    };
  }

  if (statusAndStage.includes('committee') || statusAndStage.includes('report stage')) {
    return {
      level: 'committee',
      label: 'Committee Window',
      guidance: 'Peak amendment & witness testimony leverage',
    };
  }

  if (statusAndStage.includes('senate')) {
    return {
      level: 'senate',
      label: 'Senate Review',
      guidance: 'Second-chamber review & amendment window',
    };
  }

  if (
    statusAndStage.includes('second reading') ||
    statusAndStage.includes('2nd reading') ||
    statusAndStage.includes('third reading') ||
    statusAndStage.includes('3rd reading')
  ) {
    return {
      level: 'debate',
      label: 'Active Debate',
      guidance: 'Chamber debate — pre-committee / floor positioning',
    };
  }

  return {
    level: 'early',
    label: 'Early Monitoring',
    guidance: 'Introduced — early stakeholder & brief prep',
  };
}

function cleanStatuteMatch(raw: string): string | null {
  let cleaned = raw
    .replace(/^(?:An\s+Act\s+to\s+amend\s+|An\s+Act\s+respecting\s+|A\s+\w+\s+Act\s+to\s+harmonize\s+)/i, '')
    .replace(/^(?:the\s+)/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned.length < 5) return null;
  if (GENERIC_STATUTE_PHRASES.has(cleaned.toLowerCase())) return null;
  if (/^amend\s+/i.test(cleaned)) {
    cleaned = cleaned.replace(/^amend\s+(?:the\s+)?/i, '').trim();
  }
  if (!cleaned || GENERIC_STATUTE_PHRASES.has(cleaned.toLowerCase())) return null;
  return cleaned;
}

export function extractAmendedStatutes(bill: BillItem): string[] {
  const source = bill.longTitle ?? bill.summary ?? bill.title;
  if (!source) return [];

  const pattern = /\b(?:the\s+)?([A-Z][A-Za-z0-9'’–\-\s]{2,70}?\b(?:Act|Code|Regulations))\b/g;
  const seen = new Set<string>();
  const results: string[] = [];

  for (const match of source.matchAll(pattern)) {
    const candidate = cleanStatuteMatch(match[1] ?? '');
    if (!candidate) continue;
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(candidate);
    if (results.length >= 4) break;
  }

  return results;
}

function seededScore(id: string, seed: number): number {
  let hash = (seed * 2654435761) >>> 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = ((hash ^ id.charCodeAt(i)) * 16777619) >>> 0;
  }
  return hash;
}

function interleaveByTopic(bills: BillItem[], shuffleSeed: number = 0): BillItem[] {
  const buckets = new Map<string, BillItem[]>();
  for (const bill of bills) {
    const key = bill.topics?.[0] ?? 'other';
    const list = buckets.get(key) ?? [];
    list.push(bill);
    buckets.set(key, list);
  }

  const rawQueues = Array.from(buckets.values());
  const shift = rawQueues.length > 0 ? shuffleSeed % rawQueues.length : 0;
  const queues =
    shift > 0 ? [...rawQueues.slice(shift), ...rawQueues.slice(0, shift)] : rawQueues;

  const result: BillItem[] = [];
  let idx = 0;
  while (result.length < bills.length) {
    let added = false;
    for (const queue of queues) {
      if (idx < queue.length) {
        result.push(queue[idx]);
        added = true;
      }
    }
    if (!added) break;
    idx += 1;
  }
  return result;
}

export function buildCivicFeed(
  bills: BillItem[],
  opts: {
    tab: CivicFeedTab;
    topicFilter: TopicId | 'all';
    watchedTopics: Set<TopicId>;
    searchQuery: string;
    followedIds: Set<string>;
    reviewedIds: Set<string>;
    unreadOnly: boolean;
    sessionKeepIds?: Set<string>;
    shuffleSeed: number;
  }
): BillItem[] {
  const q = opts.searchQuery.trim().toLowerCase();

  const topicAndSearchFiltered = bills.filter((bill) => {
    if (opts.topicFilter !== 'all' && !bill.topics?.includes(opts.topicFilter)) {
      return false;
    }
    if (q) {
      const haystack = [
        bill.number,
        bill.title,
        bill.longTitle ?? '',
        bill.summary ?? '',
        bill.sponsorName ?? '',
        bill.sponsorRole ?? '',
        bill.status,
        bill.stage,
        bill.billType ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  let scoped: BillItem[];
  if (opts.tab === 'committee') {
    scoped = topicAndSearchFiltered.filter(
      (b) => computeLobbyingWindow(b).level === 'committee'
    );
  } else if (opts.tab === 'cabinet') {
    scoped = topicAndSearchFiltered.filter((b) => Boolean(b.isGovernmentBill));
  } else if (opts.tab === 'votes') {
    scoped = topicAndSearchFiltered.filter((b) => Boolean(b.supporters?.latestVote));
  } else if (opts.tab === 'watchlist') {
    const hasWatchCriteria = opts.watchedTopics.size > 0 || opts.followedIds.size > 0;
    scoped = hasWatchCriteria
      ? topicAndSearchFiltered.filter(
          (b) =>
            opts.followedIds.has(b.id) ||
            Boolean(b.topics?.some((t) => opts.watchedTopics.has(t)))
        )
      : topicAndSearchFiltered;
  } else {
    scoped = topicAndSearchFiltered;
  }

  let finalScope = scoped;
  if (opts.unreadOnly) {
    const unread = scoped.filter(
      (b) => opts.sessionKeepIds?.has(b.id) || !opts.reviewedIds.has(b.id)
    );
    if (unread.length > 0) {
      finalScope = unread;
    }
  }

  const baseSorted = [...finalScope].sort((a, b) => {
    if (opts.shuffleSeed > 0) {
      const aScore = seededScore(a.id, opts.shuffleSeed);
      const bScore = seededScore(b.id, opts.shuffleSeed);
      if (aScore !== bScore) return aScore - bScore;
    }

    const aWindow = computeLobbyingWindow(a).level === 'committee' ? 35 : 0;
    const bWindow = computeLobbyingWindow(b).level === 'committee' ? 35 : 0;
    const aWeight =
      aWindow +
      (a.supporters?.latestVote ? 30 : 0) +
      (a.isGovernmentBill ? 25 : 0) +
      (a.popularityScore ?? 0);
    const bWeight =
      bWindow +
      (b.supporters?.latestVote ? 30 : 0) +
      (b.isGovernmentBill ? 25 : 0) +
      (b.popularityScore ?? 0);
    if (bWeight !== aWeight) return bWeight - aWeight;

    const dateDiff = b.lastUpdated.localeCompare(a.lastUpdated);
    if (dateDiff !== 0) return dateDiff;
    return compareBillNumbers(a.number, b.number);
  });

  if (opts.tab === 'watchlist' || opts.shuffleSeed > 0) {
    return interleaveByTopic(baseSorted, opts.shuffleSeed);
  }

  return baseSorted;
}

export function getInitials(name: string): string {
  const cleaned = name
    .replace(/\b(Right\s+Hon\.|Hon\.|The\s+Hon\.|Sen\.|Dr\.|Mr\.|Ms\.|Mrs\.)\s*/gi, '')
    .trim();
  if (!cleaned) return 'CA';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}
