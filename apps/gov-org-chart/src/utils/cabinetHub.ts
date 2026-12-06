import { TOPIC_OPTIONS, type TopicId } from '../shared/topics.js';
import type { BillItem, GovChangeEvent, GovNode } from '../shared/types.js';
import { compareBillNumbers } from './orgTree.js';

export type CabinetBillScope = 'cabinet' | 'all' | 'enacted';

export interface TopicSummary {
  id: TopicId;
  label: string;
  totalBills: number;
  governmentBills: number;
  enactedBills: number;
  activeMinisters: GovNode[];
}

export interface CabinetSpotlight {
  governmentBillsCount: number;
  enactedGovernmentBillsCount: number;
  privateBillsCount: number;
  cabinetMembersCount: number;
  recentChangesCount: number;
}

export function buildTopicSummaries(bills: BillItem[], nodes: GovNode[]): TopicSummary[] {
  const executiveNodes = nodes.filter(
    (n) => n.roleType === 'cabinet' || n.roleType === 'executive'
  );

  const summaries: TopicSummary[] = TOPIC_OPTIONS.map((topic) => {
    let totalBills = 0;
    let governmentBills = 0;
    let enactedBills = 0;

    for (const bill of bills) {
      if (!bill.topics?.includes(topic.id)) continue;
      totalBills += 1;
      if (bill.isGovernmentBill) governmentBills += 1;
      if (bill.enactedDate) enactedBills += 1;
    }

    const activeMinisters = executiveNodes
      .filter((n) => n.topics?.includes(topic.id))
      .sort((a, b) => {
        const aRank = a.precedenceRank ?? Number.MAX_SAFE_INTEGER;
        const bRank = b.precedenceRank ?? Number.MAX_SAFE_INTEGER;
        if (aRank !== bRank) return aRank - bRank;
        const aBills = a.billsSponsoredIds?.length ?? 0;
        const bBills = b.billsSponsoredIds?.length ?? 0;
        if (bBills !== aBills) return bBills - aBills;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 3);

    return {
      id: topic.id,
      label: topic.label,
      totalBills,
      governmentBills,
      enactedBills,
      activeMinisters,
    };
  });

  return summaries.sort(
    (a, b) =>
      b.governmentBills - a.governmentBills ||
      b.totalBills - a.totalBills ||
      a.label.localeCompare(b.label)
  );
}

export function selectCabinetAgendaBills(
  bills: BillItem[],
  opts: {
    scope: CabinetBillScope;
    topicFilter: TopicId | 'all';
    searchQuery: string;
  }
): BillItem[] {
  const q = opts.searchQuery.trim().toLowerCase();

  const filtered = bills.filter((bill) => {
    if (opts.scope === 'cabinet' && !bill.isGovernmentBill) return false;
    if (opts.scope === 'enacted' && !bill.enactedDate) return false;

    if (opts.topicFilter !== 'all' && !bill.topics?.includes(opts.topicFilter)) {
      return false;
    }

    if (q) {
      const haystack = [
        bill.number,
        bill.title,
        bill.summary ?? '',
        bill.status,
        bill.stage,
        bill.sponsorName ?? '',
        bill.sponsorRole ?? '',
        bill.billType ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  return filtered.sort((a, b) => {
    const aGov = a.isGovernmentBill ? 1 : 0;
    const bGov = b.isGovernmentBill ? 1 : 0;
    if (bGov !== aGov) return bGov - aGov;

    const aPop = a.popularityScore ?? 0;
    const bPop = b.popularityScore ?? 0;
    if (bPop !== aPop) return bPop - aPop;

    const dateDiff = b.lastUpdated.localeCompare(a.lastUpdated);
    if (dateDiff !== 0) return dateDiff;

    return compareBillNumbers(a.number, b.number);
  });
}

export function buildCabinetSpotlight(
  bills: BillItem[],
  nodes: GovNode[],
  changes: GovChangeEvent[]
): CabinetSpotlight {
  let governmentBillsCount = 0;
  let enactedGovernmentBillsCount = 0;
  let privateBillsCount = 0;

  for (const bill of bills) {
    if (bill.isGovernmentBill) {
      governmentBillsCount += 1;
      if (bill.enactedDate) enactedGovernmentBillsCount += 1;
    } else {
      privateBillsCount += 1;
    }
  }

  const cabinetMembersCount = nodes.filter(
    (n) => n.roleType === 'cabinet' || n.roleType === 'executive'
  ).length;

  return {
    governmentBillsCount,
    enactedGovernmentBillsCount,
    privateBillsCount,
    cabinetMembersCount,
    recentChangesCount: changes.length,
  };
}
