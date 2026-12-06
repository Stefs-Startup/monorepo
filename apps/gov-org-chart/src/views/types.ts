import type { TopicId } from '../shared/topics.js';
import type { BillItem, GovChangeEvent, GovNode, NewsItem } from '../shared/types.js';
import type {
  BranchFilter,
  BranchKey,
  PartitionedOrgTrees,
} from '../utils/orgTree.js';

export type ViewModeId = 'cabinet-hub' | 'visual-map' | 'branches';

export interface ViewRegistryEntry {
  id: ViewModeId;
  label: string;
  description: string;
}

export const VIEW_REGISTRY: ViewRegistryEntry[] = [
  {
    id: 'cabinet-hub',
    label: 'Civic Feed',
    description: 'Scrollable Cabinet & legislation feed with supporters, votes, and civic progress',
  },
  {
    id: 'visual-map',
    label: 'Visual Map',
    description: 'Constitutional overview, party breakdown, and connections',
  },
  {
    id: 'branches',
    label: 'Branches',
    description: 'Three-column hierarchical org chart by branch',
  },
];

export interface GovViewProps {
  partitioned: PartitionedOrgTrees;
  branchFilter: BranchFilter;
  topicFilter: TopicId | 'all';
  onTopicChange: (topic: TopicId | 'all') => void;
  searchQuery: string;
  nodes: GovNode[];
  bills: BillItem[];
  billsById: Record<string, BillItem>;
  news: NewsItem[];
  changes: GovChangeEvent[];
  followedIds: Set<string>;
  onToggleFollow: (billId: string) => void;
  expandedIds: Set<string>;
  collapsedIds: Set<string>;
  selectedNodeId: string | null;
  connectedNodeIds: Set<string>;
  onToggleExpand: (nodeId: string, currentlyExpanded: boolean) => void;
  onSelectNode: (node: GovNode) => void;
  onSelectNodeById: (nodeId: string) => void;
  onSelectBill: (node: GovNode, billId: string) => void;
  onSelectBillById: (billId: string) => void;
  onFocusBranch: (branch: BranchKey) => void;
  onOpenUpdatesTab: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onResetExpand: () => void;
}
