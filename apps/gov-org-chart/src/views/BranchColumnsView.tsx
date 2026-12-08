import { OrgTree } from '../components/OrgTree.js';
import type { GovViewProps } from './types.js';

export function BranchColumnsView({
  partitioned,
  branchFilter,
  billsById,
  expandedIds,
  collapsedIds,
  selectedNodeId,
  connectedNodeIds,
  onToggleExpand,
  onSelectNode,
  onSelectNodeById,
  onSelectBill,
  onExpandAll,
  onCollapseAll,
  onResetExpand,
}: GovViewProps) {
  return (
    <OrgTree
      partitioned={partitioned}
      branchFilter={branchFilter}
      billsById={billsById}
      expandedIds={expandedIds}
      collapsedIds={collapsedIds}
      selectedNodeId={selectedNodeId}
      connectedNodeIds={connectedNodeIds}
      onToggleExpand={onToggleExpand}
      onSelectNode={onSelectNode}
      onSelectNodeById={onSelectNodeById}
      onSelectBill={onSelectBill}
      onExpandAll={onExpandAll}
      onCollapseAll={onCollapseAll}
      onResetExpand={onResetExpand}
    />
  );
}
