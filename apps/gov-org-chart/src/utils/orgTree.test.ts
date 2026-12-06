import { describe, expect, it } from 'vitest';
import type { BillItem, GovEvent, GovNode, NewsItem } from '../shared/types.js';
import {
  buildOrgTree,
  collectExpandableIds,
  collectPartitionedExpandableIds,
  compareBillNumbers,
  countSubtreeBills,
  filterBills,
  filterBillsByImportance,
  filterEvents,
  filterNews,
  findRelatedBills,
  formatRelativeTime,
  formatShortDate,
  getBillHierarchyWeight,
  isKeyBill,
  isTreeNodeExpanded,
  matchesNodeFilter,
  partitionOrgTrees,
  sortTreeNodes,
  toggleTreeNodeExpansion,
  type TreeNode,
} from './orgTree.js';

const SAMPLE_NODES: GovNode[] = [
  {
    id: 'crown',
    name: 'King Charles III',
    title: 'Head of State',
    roleType: 'head_of_state',
    parentId: null,
    tenure: { startDate: '2022-09-08', termBasis: 'Life' },
  },
  {
    id: 'gg',
    name: 'Mary Simon',
    title: 'Governor General',
    roleType: 'head_of_state',
    parentId: 'crown',
    tenure: { startDate: '2021-07-26', maxTermYears: 5, termBasis: '5y' },
  },
  {
    id: 'pm',
    name: 'Right Hon. Mark Carney',
    title: 'Prime Minister',
    roleType: 'executive',
    parentId: 'gg',
    party: 'Liberal',
    ridingOrRegion: 'Nepean',
    billsSponsoredIds: ['bill-c-2'],
    topics: ['governance-parliament', 'economy-finance'],
    tenure: { startDate: '2025-03-14', maxTermYears: 5, termBasis: 'Parliament' },
  },
  {
    id: 'fin',
    name: 'Hon. Francois-Philippe Champagne',
    title: 'Minister of Finance',
    roleType: 'cabinet',
    parentId: 'pm',
    party: 'Liberal',
    topics: ['economy-finance'],
    tenure: { startDate: '2025-03-14', maxTermYears: 5, termBasis: 'Cabinet' },
  },
  {
    id: 'scc',
    name: 'Supreme Court of Canada',
    title: 'Highest Court',
    roleType: 'judiciary',
    parentId: 'gg',
    topics: ['justice-safety'],
    tenure: { startDate: '1875-04-08', termBasis: 'Judicial independence' },
  },
  {
    id: 'cj',
    name: 'Right Hon. Richard Wagner',
    title: 'Chief Justice of Canada',
    roleType: 'judiciary',
    parentId: 'scc',
    tenure: {
      startDate: '2017-12-18',
      birthDate: '1957-04-02',
      mandatoryRetirementAge: 75,
      termBasis: 'Age 75',
    },
  },
];

describe('buildOrgTree', () => {
  it('builds a hierarchy from parentId with depths', () => {
    const result = buildOrgTree(SAMPLE_NODES);
    expect(result.roots).toHaveLength(1);
    expect(result.roots[0].node.id).toBe('crown');
    expect(result.roots[0].depth).toBe(0);
    expect(result.roots[0].children[0].node.id).toBe('gg');
    expect(result.roots[0].children[0].depth).toBe(1);
    expect(result.roots[0].children[0].children).toHaveLength(2);
    expect(result.totalCount).toBe(6);
  });

  it('preserves ancestor path when searching for a deep node', () => {
    const result = buildOrgTree(SAMPLE_NODES, 'Wagner', 'all');
    expect(result.hasActiveFilter).toBe(true);
    expect(result.matchedCount).toBe(1);
    expect(result.roots).toHaveLength(1);
    const gg = result.roots[0].children[0];
    expect(gg.children).toHaveLength(1);
    expect(gg.children[0].node.id).toBe('scc');
    expect(gg.children[0].descendantMatched).toBe(true);
    expect(gg.children[0].children[0].node.id).toBe('cj');
    expect(gg.children[0].children[0].matched).toBe(true);
  });

  it('filters by branch while keeping parent chain', () => {
    const result = buildOrgTree(SAMPLE_NODES, '', 'judiciary');
    expect(result.matchedCount).toBe(2);
    const gg = result.roots[0].children[0];
    expect(gg.children.map((c) => c.node.id)).toEqual(['scc']);
  });

  it('filters by responsibility topic and marks hasActiveFilter', () => {
    const result = buildOrgTree(SAMPLE_NODES, '', 'all', 'economy-finance');
    expect(result.hasActiveFilter).toBe(true);
    expect(result.matchedCount).toBe(2);
    expect(result.roots).toHaveLength(1);
    const gg = result.roots[0].children[0];
    expect(gg.descendantMatched).toBe(true);
    expect(gg.children.map((c) => c.node.id)).toEqual(['pm']);
    expect(gg.children[0].matched).toBe(true);
    expect(gg.children[0].children.map((c) => c.node.id)).toEqual(['fin']);
  });

  it('matchesNodeFilter respects topicFilter alongside branchFilter and searchQuery', () => {
    const fin = SAMPLE_NODES[3];
    const scc = SAMPLE_NODES[4];
    expect(matchesNodeFilter(fin, '', 'all', 'economy-finance')).toBe(true);
    expect(matchesNodeFilter(fin, '', 'all', 'justice-safety')).toBe(false);
    expect(matchesNodeFilter(scc, '', 'judiciary', 'justice-safety')).toBe(true);
    expect(matchesNodeFilter(scc, '', 'executive', 'justice-safety')).toBe(false);
  });

  it('filters by onlyWithBills, marks hasActiveFilter, and preserves ancestor path', () => {
    const pm = SAMPLE_NODES[2];
    const fin = SAMPLE_NODES[3];
    expect(matchesNodeFilter(pm, '', 'all', 'all', true)).toBe(true);
    expect(matchesNodeFilter(fin, '', 'all', 'all', true)).toBe(false);

    const result = buildOrgTree(SAMPLE_NODES, '', 'all', 'all', true);
    expect(result.hasActiveFilter).toBe(true);
    expect(result.matchedCount).toBe(1);
    expect(result.roots).toHaveLength(1);
    const gg = result.roots[0].children[0];
    expect(gg.descendantMatched).toBe(true);
    expect(gg.children.map((c) => c.node.id)).toEqual(['pm']);
    expect(gg.children[0].matched).toBe(true);
    expect(gg.children[0].children).toHaveLength(0);
  });

  it('collects expandable IDs up to maxDepth', () => {
    const result = buildOrgTree(SAMPLE_NODES);
    const depth2 = collectExpandableIds(result.roots, 2);
    expect(depth2.has('crown')).toBe(true);
    expect(depth2.has('gg')).toBe(true);
    expect(depth2.has('pm')).toBe(false);
  });
});

describe('partitionOrgTrees', () => {
  const NODES_WITH_PARLIAMENT: GovNode[] = [
    ...SAMPLE_NODES,
    {
      id: 'house',
      name: 'House of Commons',
      title: 'Lower Chamber',
      roleType: 'legislature_lower',
      parentId: 'gg',
      tenure: { startDate: '2025-04-28', maxTermYears: 5, termBasis: 'Parliament' },
    },
    {
      id: 'mp-nepean',
      name: 'Right Hon. Mark Carney',
      title: 'Member of Parliament',
      roleType: 'legislature_lower',
      parentId: 'house',
      party: 'Liberal',
      ridingOrRegion: 'Nepean',
      linkedNodeId: 'pm',
      linkedRoleLabel: 'Executive: Prime Minister',
      tenure: { startDate: '2025-04-28', maxTermYears: 5, termBasis: 'Parliament' },
    },
  ];

  it('extracts head_of_state nodes and partitions remaining nodes into 3 branches', () => {
    const partitioned = partitionOrgTrees(NODES_WITH_PARLIAMENT);
    expect(partitioned.headOfStateNodes.map((n) => n.id)).toEqual(['crown', 'gg']);
    expect(partitioned.branches.map((b) => b.key)).toEqual([
      'executive',
      'parliament',
      'judiciary',
    ]);
    expect(partitioned.totalCount).toBe(8);
    expect(partitioned.hasActiveFilter).toBe(false);

    const exec = partitioned.branches[0];
    expect(exec.tree.roots.map((r) => r.node.id)).toEqual(['pm']);
    expect(exec.tree.roots[0].depth).toBe(0);
    expect(exec.tree.roots[0].children.map((c) => c.node.id)).toEqual(['fin']);

    const parl = partitioned.branches[1];
    expect(parl.tree.roots.map((r) => r.node.id)).toEqual(['house']);
    expect(parl.tree.roots[0].children.map((c) => c.node.id)).toEqual(['mp-nepean']);

    const jud = partitioned.branches[2];
    expect(jud.tree.roots.map((r) => r.node.id)).toEqual(['scc']);
    expect(jud.tree.roots[0].children.map((c) => c.node.id)).toEqual(['cj']);
  });

  it('returns only the selected branch when branchFilter is active', () => {
    const partitioned = partitionOrgTrees(NODES_WITH_PARLIAMENT, '', 'parliament');
    expect(partitioned.hasActiveFilter).toBe(true);
    expect(partitioned.branches).toHaveLength(1);
    expect(partitioned.branches[0].key).toBe('parliament');
    expect(partitioned.branches[0].tree.roots.map((r) => r.node.id)).toEqual(['house']);
  });

  it('filters across partitioned branches and collects expandable IDs', () => {
    const partitioned = partitionOrgTrees(
      NODES_WITH_PARLIAMENT,
      '',
      'all',
      'all',
      true
    );
    expect(partitioned.hasActiveFilter).toBe(true);
    expect(partitioned.matchedCount).toBe(1);
    expect(partitioned.branches[0].tree.roots.map((r) => r.node.id)).toEqual(['pm']);
    expect(partitioned.branches[1].tree.roots).toHaveLength(0);
    expect(partitioned.branches[2].tree.roots).toHaveLength(0);

    const full = partitionOrgTrees(NODES_WITH_PARLIAMENT);
    const expandable = collectPartitionedExpandableIds(full, 2);
    expect(expandable.has('pm')).toBe(true);
    expect(expandable.has('house')).toBe(true);
    expect(expandable.has('scc')).toBe(true);
  });
});

describe('findRelatedBills & filters', () => {
  const bills: BillItem[] = [
    {
      id: 'bill-c-2',
      number: 'C-2',
      title: 'Border Security Act',
      status: 'Second reading',
      stage: 'House of Commons',
      parliamentSession: '45-1',
      sponsorName: 'Minister of Public Safety',
      introducedDate: '2025-06-03',
      lastUpdated: '2025-10-01',
      officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-2',
    },
    {
      id: 'bill-c-5',
      number: 'C-5',
      title: 'Economic Growth Act',
      status: 'Royal Assent',
      stage: 'Royal Assent',
      parliamentSession: '45-1',
      sponsorName: 'Francois-Philippe Champagne',
      introducedDate: '2025-06-10',
      lastUpdated: '2025-11-01',
      officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-5',
    },
  ];

  it('matches bills by billsSponsoredIds and normalized sponsorName', () => {
    const pmBills = findRelatedBills(SAMPLE_NODES[2], bills);
    expect(pmBills.map((b) => b.number)).toEqual(['C-2']);

    const finBills = findRelatedBills(SAMPLE_NODES[3], bills);
    expect(finBills.map((b) => b.number)).toEqual(['C-5']);
  });

  it('filters bills, events, and news by query', () => {
    expect(filterBills(bills, 'border')).toHaveLength(1);
    const events: GovEvent[] = [
      {
        id: 'e1',
        title: '45th Parliament Resumes',
        date: '2026-01-26',
        category: 'sitting',
        description: 'House of Commons sitting',
      },
    ];
    expect(filterEvents(events, 'sitting')).toHaveLength(1);
    expect(filterEvents(events, 'senate')).toHaveLength(0);

    const news: NewsItem[] = [
      {
        id: 'n1',
        title: 'Canada announces infrastructure fund',
        source: 'Canada.ca',
        publishedAt: '2026-02-01',
        url: 'https://canada.ca',
      },
    ];
    expect(filterNews(news, 'infrastructure')).toHaveLength(1);
  });
});

describe('date formatting', () => {
  it('formats ISO dates cleanly in UTC', () => {
    expect(formatShortDate('2025-03-14')).toBe('Mar 14, 2025');
    expect(formatShortDate('2021-07-26')).toBe('Jul 26, 2021');
  });

  it('formats relative timestamps', () => {
    const base = Date.parse('2026-11-13T12:00:00Z');
    expect(formatRelativeTime('2026-11-13T11:59:45Z', base)).toBe('just now');
    expect(formatRelativeTime('2026-11-13T11:55:00Z', base)).toBe('5m ago');
    expect(formatRelativeTime('2026-11-13T09:00:00Z', base)).toBe('3h ago');
  });
});

describe('compareBillNumbers', () => {
  it('sorts bill numbers naturally by prefix then numeric value', () => {
    const unsorted = ['S-210', 'C-100', 'C-10', 'S-1', 'C-2'];
    const sorted = [...unsorted].sort(compareBillNumbers);
    expect(sorted).toEqual(['C-2', 'C-10', 'C-100', 'S-1', 'S-210']);
  });

  it('orders C-2 before C-10 and C-100 before S-1', () => {
    expect(compareBillNumbers('C-2', 'C-10')).toBeLessThan(0);
    expect(compareBillNumbers('C-100', 'S-1')).toBeLessThan(0);
    expect(compareBillNumbers('S-10', 'S-2')).toBeGreaterThan(0);
    expect(compareBillNumbers('c-2', 'C-2')).toBe(0);
  });
});

describe('sortTreeNodes', () => {
  const refDate = new Date('2026-06-01T00:00:00Z');
  const tree = buildOrgTree(SAMPLE_NODES);
  const flatTreeNodes = [
    {
      node: {
        id: 'a',
        name: 'Zara Vance',
        title: 'Senator',
        roleType: 'legislature_upper' as const,
        parentId: null,
        billsSponsoredIds: ['C-2', 'C-10', 'C-12'],
        tenure: { startDate: '2020-01-01', maxTermYears: 10, termBasis: '10y' },
      },
      children: [],
      depth: 0,
      matched: true,
      descendantMatched: false,
    },
    {
      node: {
        id: 'b',
        name: 'Alice Tremblay',
        title: 'MP',
        roleType: 'legislature_lower' as const,
        parentId: null,
        billsSponsoredIds: ['C-5'],
        tenure: { startDate: '2024-01-01', maxTermYears: 4, termBasis: '4y' },
      },
      children: [],
      depth: 0,
      matched: true,
      descendantMatched: false,
    },
    {
      node: {
        id: 'c',
        name: 'Marcus Chen',
        title: 'Justice',
        roleType: 'judiciary' as const,
        parentId: null,
        billsSponsoredIds: [],
        tenure: { startDate: '2015-01-01', termBasis: 'Life' },
      },
      children: [],
      depth: 0,
      matched: true,
      descendantMatched: false,
    },
  ];

  it('sorts by bills sponsored descending', () => {
    const sorted = sortTreeNodes(flatTreeNodes, 'bills', refDate);
    expect(sorted.map((n) => n.node.id)).toEqual(['a', 'b', 'c']);
  });

  it('sorts by remaining time ascending with continuous tenure last', () => {
    const sorted = sortTreeNodes(flatTreeNodes, 'remaining', refDate);
    expect(sorted.map((n) => n.node.id)).toEqual(['b', 'a', 'c']);
  });

  it('sorts by name A-Z', () => {
    const sorted = sortTreeNodes(flatTreeNodes, 'name', refDate);
    expect(sorted.map((n) => n.node.name)).toEqual([
      'Alice Tremblay',
      'Marcus Chen',
      'Zara Vance',
    ]);
  });

  it('sorts by longest tenure descending and recursively sorts children', () => {
    const sorted = sortTreeNodes(tree.roots, 'tenure', refDate);
    expect(sorted[0].node.id).toBe('crown');
    const ggChildren = sorted[0].children[0].children;
    expect(ggChildren.map((c) => c.node.id)).toEqual(['scc', 'pm']);
  });
});

describe('bill importance, hierarchy weight, and subtree bill rollup', () => {
  const sampleBills: BillItem[] = [
    {
      id: 'b-gov',
      number: 'C-2',
      title: 'Government Bill',
      status: 'Second reading',
      stage: 'Second reading',
      parliamentSession: '45-1',
      isGovernmentBill: true,
      sponsorNodeId: 'pm',
      introducedDate: '2025-06-01',
      lastUpdated: '2025-06-02',
      officialUrl: 'https://parl.ca/c-2',
    },
    {
      id: 'b-enacted',
      number: 'S-210',
      title: 'Enacted Bill',
      status: 'Royal Assent',
      stage: 'Royal Assent',
      parliamentSession: '45-1',
      enactedDate: '2026-06-18',
      introducedDate: '2025-05-01',
      lastUpdated: '2026-06-18',
      officialUrl: 'https://parl.ca/s-210',
    },
    {
      id: 'b-voted',
      number: 'C-243',
      title: 'Voted Private Bill',
      status: 'Second reading',
      stage: 'Second reading',
      parliamentSession: '45-1',
      sponsorNodeId: 'mp-1',
      supporters: {
        backingSummary: 'Passed',
        latestVote: {
          voteNumber: 12,
          date: '2026-05-01',
          description: '2nd reading',
          result: 'Passed',
          yeaTotal: 180,
          nayTotal: 130,
          pairedTotal: 0,
          officialVoteUrl: 'https://openparliament.ca/votes/45-1/12/',
        },
      },
      introducedDate: '2025-09-01',
      lastUpdated: '2026-05-01',
      officialUrl: 'https://parl.ca/c-243',
    },
    {
      id: 'b-minor',
      number: 'C-301',
      title: 'Unmoved First Reading Bill',
      status: 'First reading',
      stage: 'First reading',
      parliamentSession: '45-1',
      introducedDate: '2025-10-01',
      lastUpdated: '2025-10-01',
      officialUrl: 'https://parl.ca/c-301',
    },
  ];

  it('classifies key bills and filters across all 5 importance modes', () => {
    expect(sampleBills.map(isKeyBill)).toEqual([true, true, true, false]);
    expect(filterBillsByImportance(sampleBills, 'key').map((b) => b.id)).toEqual([
      'b-gov',
      'b-enacted',
      'b-voted',
    ]);
    expect(filterBillsByImportance(sampleBills, 'government').map((b) => b.id)).toEqual(['b-gov']);
    expect(filterBillsByImportance(sampleBills, 'enacted').map((b) => b.id)).toEqual(['b-enacted']);
    expect(filterBillsByImportance(sampleBills, 'voted').map((b) => b.id)).toEqual(['b-voted']);
    expect(filterBillsByImportance(sampleBills, 'all')).toHaveLength(4);
  });

  it('weights bills higher when owned further up the hierarchy', () => {
    const nodesById = new Map<string, GovNode>([
      [
        'pm',
        {
          id: 'pm',
          name: 'PM',
          title: 'Prime Minister',
          roleType: 'executive',
          parentId: null,
          tenure: { startDate: '2025-03-14', termBasis: '5y' },
        },
      ],
      [
        'mp-1',
        {
          id: 'mp-1',
          name: 'MP',
          title: 'MP',
          roleType: 'legislature_lower',
          parentId: null,
          tenure: { startDate: '2025-04-28', termBasis: '5y' },
        },
      ],
    ]);

    expect(getBillHierarchyWeight(sampleBills[0], nodesById)).toBe(30);
    expect(getBillHierarchyWeight(sampleBills[2], nodesById)).toBe(5);
    expect(getBillHierarchyWeight(sampleBills[3], nodesById)).toBe(0);
  });

  it('counts unique rolled-up bills across a parent node subtree', () => {
    const parentTree: TreeNode = {
      node: {
        id: 'pm',
        name: 'PM',
        title: 'Prime Minister',
        roleType: 'executive',
        parentId: null,
        billsSponsoredIds: ['b1'],
        tenure: { startDate: '2025-03-14', termBasis: '5y' },
      },
      depth: 0,
      matched: true,
      descendantMatched: true,
      children: [
        {
          node: {
            id: 'min-1',
            name: 'Minister 1',
            title: 'Justice',
            roleType: 'cabinet',
            parentId: 'pm',
            billsSponsoredIds: ['b1', 'b2', 'b3'],
            tenure: { startDate: '2025-03-14', termBasis: '5y' },
          },
          depth: 1,
          matched: true,
          descendantMatched: false,
          children: [],
        },
      ],
    };

    expect(countSubtreeBills(parentTree)).toBe(3);
  });
});

describe('caucus & tree expansion state machine', () => {
  it('does not treat branchFilter alone as an auto-expanding narrowing filter', () => {
    const nodes: GovNode[] = [
      {
        id: 'ca-house-of-commons',
        name: 'House of Commons',
        title: 'Lower Chamber',
        roleType: 'legislature_lower',
        parentId: null,
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
      {
        id: 'ca-caucus-liberal',
        name: 'Liberal Caucus',
        title: '173 seats',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
      {
        id: 'mp-1',
        name: 'MP One',
        title: 'MP',
        roleType: 'legislature_lower',
        parentId: 'ca-caucus-liberal',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
    ];

    const partitioned = partitionOrgTrees(nodes, '', 'parliament', 'all', false);
    expect(partitioned.branches).toHaveLength(1);
    expect(partitioned.branches[0].tree.hasActiveFilter).toBe(false);
  });

  it('toggles expansion cleanly under branch focus and overrides auto-expand during search', () => {
    const expanded = new Set<string>(['ca-house-of-commons', 'ca-caucus-liberal']);
    const collapsed = new Set<string>();

    expect(
      isTreeNodeExpanded('ca-caucus-liberal', true, expanded, collapsed, false, true)
    ).toBe(true);

    const afterCollapse = toggleTreeNodeExpansion(
      'ca-caucus-liberal',
      true,
      expanded,
      collapsed
    );
    expect(
      isTreeNodeExpanded(
        'ca-caucus-liberal',
        true,
        afterCollapse.expandedIds,
        afterCollapse.collapsedIds,
        false,
        true
      )
    ).toBe(false);

    // Even when a narrowing search filter is active and descendantMatched is true,
    // collapsing the caucus overrides auto-expand, and toggling again re-expands it.
    expect(
      isTreeNodeExpanded(
        'ca-caucus-liberal',
        true,
        afterCollapse.expandedIds,
        afterCollapse.collapsedIds,
        true,
        true
      )
    ).toBe(false);

    const afterReExpand = toggleTreeNodeExpansion(
      'ca-caucus-liberal',
      false,
      afterCollapse.expandedIds,
      afterCollapse.collapsedIds
    );
    expect(
      isTreeNodeExpanded(
        'ca-caucus-liberal',
        true,
        afterReExpand.expandedIds,
        afterReExpand.collapsedIds,
        true,
        true
      )
    ).toBe(true);
  });
});
