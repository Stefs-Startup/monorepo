import { calculateTenureMetrics } from '../shared/tenure.js';
import { TOPIC_OPTIONS, type TopicId } from '../shared/topics.js';

const TOPIC_LABEL_MAP: Record<TopicId, string> = Object.fromEntries(
  TOPIC_OPTIONS.map((t) => [t.id, t.label])
) as Record<TopicId, string>;

export function getTopicLabel(topicId: TopicId): string {
  return TOPIC_LABEL_MAP[topicId] ?? topicId;
}
import type {
  BillItem,
  GovEvent,
  GovNode,
  NewsItem,
  RoleType,
} from '../shared/types.js';

export type BranchFilter = 'all' | 'executive' | 'parliament' | 'judiciary';
export type BranchKey = Exclude<BranchFilter, 'all'>;

export interface BranchOption {
  id: BranchFilter;
  label: string;
}

export const BRANCH_OPTIONS: BranchOption[] = [
  { id: 'all', label: 'All Branches' },
  { id: 'executive', label: 'Executive & Cabinet' },
  { id: 'parliament', label: 'Parliament — House & Senate' },
  { id: 'judiciary', label: 'Judiciary' },
];

const BRANCH_ROLE_MAP: Record<BranchKey, Set<RoleType>> = {
  executive: new Set<RoleType>(['head_of_state', 'executive', 'cabinet', 'agency']),
  parliament: new Set<RoleType>(['legislature_upper', 'legislature_lower']),
  judiciary: new Set<RoleType>(['judiciary']),
};

const BRANCH_COLUMN_ROLES: Record<BranchKey, Set<RoleType>> = {
  executive: new Set<RoleType>(['executive', 'cabinet', 'agency']),
  parliament: new Set<RoleType>(['legislature_upper', 'legislature_lower']),
  judiciary: new Set<RoleType>(['judiciary']),
};

const BRANCH_COLUMN_META: Array<{ key: BranchKey; label: string; subtitle: string }> = [
  { key: 'executive', label: 'Executive Branch', subtitle: 'PM, Cabinet & Agencies' },
  { key: 'parliament', label: 'Legislative Branch', subtitle: 'Senate & House of Commons' },
  { key: 'judiciary', label: 'Judicial Branch', subtitle: 'Supreme Court & Judiciary' },
];

export const ROLE_LABELS: Record<RoleType, string> = {
  head_of_state: 'Head of State',
  executive: 'Executive',
  cabinet: 'Cabinet',
  legislature_upper: 'Senate',
  legislature_lower: 'House of Commons',
  judiciary: 'Judiciary',
  agency: 'Agency',
};

export interface TreeNode {
  node: GovNode;
  children: TreeNode[];
  depth: number;
  matched: boolean;
  descendantMatched: boolean;
}

export interface OrgTreeResult {
  roots: TreeNode[];
  totalCount: number;
  matchedCount: number;
  hasActiveFilter: boolean;
}

export interface BranchTreeSection {
  key: BranchKey;
  label: string;
  subtitle: string;
  tree: OrgTreeResult;
}

export interface PartitionedOrgTrees {
  headOfStateNodes: GovNode[];
  branches: BranchTreeSection[];
  totalCount: number;
  matchedCount: number;
  hasActiveFilter: boolean;
}

export function getPartyClass(party?: string): string {
  if (!party) return '';
  const p = party.toLowerCase();
  if (p.includes('liberal')) return 'party-liberal';
  if (p.includes('conservative')) return 'party-conservative';
  if (p.includes('ndp') || p.includes('new democratic')) return 'party-ndp';
  if (p.includes('bloc')) return 'party-bloc';
  if (p.includes('green')) return 'party-green';
  if (p.includes('governing')) return 'party-governing';
  return 'party-other';
}

export function normalizePersonName(name: string): string {
  return name
    .replace(/^(Right Hon\.|Rt\. Hon\.|Hon\.|His Majesty|Her Excellency|His Excellency|Dr\.|Mr\.|Ms\.|Mrs\.)\s+/gi, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesNodeFilter(
  node: GovNode,
  searchQuery: string,
  branchFilter: BranchFilter,
  topicFilter: TopicId | 'all' = 'all',
  onlyWithBills: boolean = false
): boolean {
  if (onlyWithBills && (!node.billsSponsoredIds || node.billsSponsoredIds.length === 0)) {
    return false;
  }

  if (branchFilter !== 'all') {
    const allowedRoles = BRANCH_ROLE_MAP[branchFilter];
    if (!allowedRoles.has(node.roleType)) {
      return false;
    }
  }

  if (topicFilter !== 'all') {
    if (!node.topics?.includes(topicFilter)) {
      return false;
    }
  }

  const q = searchQuery.trim().toLowerCase();
  if (!q) return true;

  const haystack = [
    node.name,
    node.title,
    node.party ?? '',
    node.ridingOrRegion ?? '',
    node.bio ?? '',
    ROLE_LABELS[node.roleType],
  ]
    .join(' ')
    .toLowerCase();

  return haystack.includes(q);
}

export type MemberSortOption = 'default' | 'bills' | 'remaining' | 'tenure' | 'name';

export interface MemberSortConfig {
  id: MemberSortOption;
  label: string;
}

export const MEMBER_SORT_OPTIONS: MemberSortConfig[] = [
  { id: 'default', label: 'Default Hierarchy' },
  { id: 'bills', label: 'Most Bills Sponsored' },
  { id: 'remaining', label: 'Shortest Time Remaining' },
  { id: 'tenure', label: 'Longest Tenure' },
  { id: 'name', label: 'Name (A–Z)' },
];

export function compareBillNumbers(a: string, b: string): number {
  const parse = (raw: string) => {
    const trimmed = raw.trim();
    const match = /^([A-Za-z]+)\s*-?\s*(\d+)(.*)$/.exec(trimmed);
    if (!match) return null;
    return {
      prefix: match[1].toUpperCase(),
      num: Number(match[2]),
      suffix: match[3].trim(),
    };
  };

  const pa = parse(a);
  const pb = parse(b);

  if (pa && pb) {
    const prefixCmp = pa.prefix.localeCompare(pb.prefix, 'en', { sensitivity: 'base' });
    if (prefixCmp !== 0) return prefixCmp;
    if (pa.num !== pb.num) return pa.num - pb.num;
    if (pa.suffix !== pb.suffix) {
      return pa.suffix.localeCompare(pb.suffix, 'en', { numeric: true, sensitivity: 'base' });
    }
    return 0;
  }

  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
}

export function sortTreeNodes(
  nodes: TreeNode[],
  sortBy: MemberSortOption,
  referenceDate?: Date
): TreeNode[] {
  if (sortBy === 'default') {
    return nodes;
  }

  const compareNodes = (a: TreeNode, b: TreeNode): number => {
    if (sortBy === 'bills') {
      const diff = (b.node.billsSponsoredIds?.length ?? 0) - (a.node.billsSponsoredIds?.length ?? 0);
      if (diff !== 0) return diff;
    } else if (sortBy === 'remaining') {
      const remA = calculateTenureMetrics(a.node.tenure, referenceDate).remainingDays;
      const remB = calculateTenureMetrics(b.node.tenure, referenceDate).remainingDays;
      const valA = remA === null ? Number.POSITIVE_INFINITY : remA;
      const valB = remB === null ? Number.POSITIVE_INFINITY : remB;
      if (valA !== valB) return valA - valB;
    } else if (sortBy === 'tenure') {
      const elA = calculateTenureMetrics(a.node.tenure, referenceDate).elapsedDays;
      const elB = calculateTenureMetrics(b.node.tenure, referenceDate).elapsedDays;
      if (elB !== elA) return elB - elA;
    }

    return a.node.name.localeCompare(b.node.name, 'en', { sensitivity: 'base' });
  };

  return [...nodes]
    .map((item) => ({
      ...item,
      children: item.children.length > 0 ? sortTreeNodes(item.children, sortBy, referenceDate) : [],
    }))
    .sort(compareNodes);
}

export function buildOrgTree(
  nodes: GovNode[],
  searchQuery: string = '',
  branchFilter: BranchFilter = 'all',
  topicFilter: TopicId | 'all' = 'all',
  onlyWithBills: boolean = false,
  memberSort: MemberSortOption = 'default'
): OrgTreeResult {
  const byId = new Map<string, GovNode>();
  for (const node of nodes) {
    byId.set(node.id, node);
  }

  const childrenMap = new Map<string, GovNode[]>();
  const rootNodes: GovNode[] = [];

  for (const node of nodes) {
    if (node.parentId && byId.has(node.parentId)) {
      const list = childrenMap.get(node.parentId) ?? [];
      list.push(node);
      childrenMap.set(node.parentId, list);
    } else {
      rootNodes.push(node);
    }
  }

  const hasActiveFilter =
    searchQuery.trim().length > 0 ||
    branchFilter !== 'all' ||
    topicFilter !== 'all' ||
    onlyWithBills;
  let matchedCount = 0;

  function buildSubtree(node: GovNode, depth: number): TreeNode | null {
    const rawChildren = childrenMap.get(node.id) ?? [];
    const builtChildren: TreeNode[] = [];
    let anyDescendantMatched = false;

    for (const child of rawChildren) {
      const childTree = buildSubtree(child, depth + 1);
      if (childTree) {
        builtChildren.push(childTree);
        if (childTree.matched || childTree.descendantMatched) {
          anyDescendantMatched = true;
        }
      }
    }

    const selfMatched = matchesNodeFilter(
      node,
      searchQuery,
      branchFilter,
      topicFilter,
      onlyWithBills
    );
    if (selfMatched) {
      matchedCount += 1;
    }

    if (hasActiveFilter && !selfMatched && !anyDescendantMatched) {
      return null;
    }

    return {
      node,
      children: builtChildren,
      depth,
      matched: selfMatched,
      descendantMatched: anyDescendantMatched,
    };
  }

  const roots: TreeNode[] = [];
  for (const root of rootNodes) {
    const built = buildSubtree(root, 0);
    if (built) {
      roots.push(built);
    }
  }

  const sortedRoots = memberSort === 'default' ? roots : sortTreeNodes(roots, memberSort);

  return {
    roots: sortedRoots,
    totalCount: nodes.length,
    matchedCount,
    hasActiveFilter,
  };
}

export function collectExpandableIds(roots: TreeNode[], maxDepth: number = Infinity): Set<string> {
  const ids = new Set<string>();
  function walk(items: TreeNode[]) {
    for (const item of items) {
      if (item.children.length > 0 && item.depth < maxDepth) {
        ids.add(item.node.id);
      }
      walk(item.children);
    }
  }
  walk(roots);
  return ids;
}

/**
 * Partition government nodes into the constitutional head-of-state banner
 * and 3 independent branch sub-trees (Executive, Legislative, Judicial).
 */
export function partitionOrgTrees(
  nodes: GovNode[],
  searchQuery: string = '',
  branchFilter: BranchFilter = 'all',
  topicFilter: TopicId | 'all' = 'all',
  onlyWithBills: boolean = false,
  memberSort: MemberSortOption = 'default'
): PartitionedOrgTrees {
  const headOfStateNodes = nodes.filter((n) => n.roleType === 'head_of_state');
  const hasNarrowingFilter =
    searchQuery.trim().length > 0 ||
    topicFilter !== 'all' ||
    onlyWithBills;

  const visibleMeta =
    branchFilter === 'all'
      ? BRANCH_COLUMN_META
      : BRANCH_COLUMN_META.filter((m) => m.key === branchFilter);

  const branches: BranchTreeSection[] = visibleMeta.map((meta) => {
    const allowedRoles = BRANCH_COLUMN_ROLES[meta.key];
    const branchNodes = nodes.filter((n) => allowedRoles.has(n.roleType));
    const tree = buildOrgTree(
      branchNodes,
      searchQuery,
      'all',
      topicFilter,
      onlyWithBills,
      memberSort
    );
    return {
      key: meta.key,
      label: meta.label,
      subtitle: meta.subtitle,
      tree: {
        ...tree,
        hasActiveFilter: hasNarrowingFilter,
      },
    };
  });

  const headMatchedCount =
    branchFilter === 'all' || branchFilter === 'executive'
      ? headOfStateNodes.filter((n) =>
          matchesNodeFilter(n, searchQuery, branchFilter, topicFilter, onlyWithBills)
        ).length
      : 0;

  const matchedCount =
    headMatchedCount + branches.reduce((sum, b) => sum + b.tree.matchedCount, 0);

  return {
    headOfStateNodes,
    branches,
    totalCount: nodes.length,
    matchedCount,
    hasActiveFilter: hasNarrowingFilter || branchFilter !== 'all',
  };
}

export function isTreeNodeExpanded(
  nodeId: string,
  hasChildren: boolean,
  expandedIds: Set<string>,
  collapsedIds: Set<string>,
  hasActiveFilter: boolean,
  descendantMatched: boolean
): boolean {
  if (!hasChildren) return false;
  if (collapsedIds.has(nodeId)) return false;
  if (expandedIds.has(nodeId)) return true;
  return hasActiveFilter && descendantMatched;
}

export function toggleTreeNodeExpansion(
  nodeId: string,
  currentlyExpanded: boolean,
  expandedIds: Set<string>,
  collapsedIds: Set<string>
): { expandedIds: Set<string>; collapsedIds: Set<string> } {
  const nextExpanded = new Set(expandedIds);
  const nextCollapsed = new Set(collapsedIds);
  if (currentlyExpanded) {
    nextExpanded.delete(nodeId);
    nextCollapsed.add(nodeId);
  } else {
    nextCollapsed.delete(nodeId);
    nextExpanded.add(nodeId);
  }
  return { expandedIds: nextExpanded, collapsedIds: nextCollapsed };
}

export function collectPartitionedExpandableIds(
  partitioned: PartitionedOrgTrees,
  maxDepth: number = Infinity
): Set<string> {
  const ids = new Set<string>();
  for (const branch of partitioned.branches) {
    for (const id of collectExpandableIds(branch.tree.roots, maxDepth)) {
      ids.add(id);
    }
  }
  return ids;
}

export function countTreeNodes(roots: TreeNode[]): number {
  let count = 0;
  function walk(items: TreeNode[]) {
    for (const item of items) {
      count += 1;
      walk(item.children);
    }
  }
  walk(roots);
  return count;
}

export function findRelatedBills(node: GovNode, bills: BillItem[]): BillItem[] {
  const sponsoredSet = new Set(node.billsSponsoredIds ?? []);
  const normalizedNodeName = normalizePersonName(node.name);

  return bills.filter((bill) => {
    if (sponsoredSet.has(bill.id) || sponsoredSet.has(bill.number)) {
      return true;
    }
    if (!bill.sponsorName || !normalizedNodeName) {
      return false;
    }
    const normalizedSponsor = normalizePersonName(bill.sponsorName);
    if (!normalizedSponsor) return false;
    return (
      normalizedSponsor === normalizedNodeName ||
      normalizedSponsor.includes(normalizedNodeName) ||
      normalizedNodeName.includes(normalizedSponsor)
    );
  });
}

export function filterBills(bills: BillItem[], query: string): BillItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return bills;
  return bills.filter((bill) =>
    [
      bill.number,
      bill.title,
      bill.status,
      bill.stage,
      bill.sponsorName ?? '',
      bill.sponsorParty ?? '',
      bill.billType ?? '',
      bill.originatingChamber ?? '',
      bill.draftedBy ?? '',
      bill.enactedBy ?? '',
      bill.summary ?? '',
    ]
      .join(' ')
      .toLowerCase()
      .includes(q)
  );
}

export function filterEvents(events: GovEvent[], query: string): GovEvent[] {
  const q = query.trim().toLowerCase();
  if (!q) return events;
  return events.filter((ev) =>
    [ev.title, ev.category, ev.description, ev.date]
      .join(' ')
      .toLowerCase()
      .includes(q)
  );
}

export function filterNews(news: NewsItem[], query: string): NewsItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return news;
  return news.filter((item) =>
    [item.title, item.source, item.summary ?? '', item.publishedAt]
      .join(' ')
      .toLowerCase()
      .includes(q)
  );
}

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatShortDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return isoDate;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const monthName = MONTH_NAMES[monthIdx] ?? match[2];
  return `${monthName} ${day}, ${year}`;
}

export function formatRelativeTime(isoTimestamp: string, nowMs: number = Date.now()): string {
  const parsed = Date.parse(isoTimestamp);
  if (Number.isNaN(parsed)) return isoTimestamp;
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export type BillImportanceFilter = 'key' | 'government' | 'enacted' | 'voted' | 'all';

export function isKeyBill(bill: BillItem): boolean {
  return Boolean(
    bill.isGovernmentBill ||
      bill.enactedDate ||
      bill.supporters?.latestVote ||
      (bill.milestones?.length ?? 0) > 1
  );
}

export function filterBillsByImportance(
  bills: BillItem[],
  filter: BillImportanceFilter
): BillItem[] {
  if (filter === 'all') return bills;
  if (filter === 'key') return bills.filter(isKeyBill);
  if (filter === 'government') return bills.filter((b) => Boolean(b.isGovernmentBill));
  if (filter === 'enacted') return bills.filter((b) => Boolean(b.enactedDate));
  if (filter === 'voted') return bills.filter((b) => Boolean(b.supporters?.latestVote));
  return bills;
}

export function getBillHierarchyWeight(
  bill: BillItem,
  nodesById?: Map<string, GovNode>
): number {
  const sponsorNode = bill.sponsorNodeId ? nodesById?.get(bill.sponsorNodeId) : undefined;
  if (sponsorNode?.roleType === 'executive') return 30;
  if (sponsorNode?.roleType === 'cabinet' || bill.isGovernmentBill) return 20;
  if (
    sponsorNode?.roleType === 'legislature_lower' ||
    sponsorNode?.roleType === 'legislature_upper'
  ) {
    return 5;
  }
  return 0;
}

export function countSubtreeBills(treeNode: TreeNode): number {
  const uniqueIds = new Set<string>();
  function walk(item: TreeNode): void {
    for (const id of item.node.billsSponsoredIds ?? []) {
      uniqueIds.add(id);
    }
    for (const child of item.children) {
      walk(child);
    }
  }
  walk(treeNode);
  return uniqueIds.size;
}
