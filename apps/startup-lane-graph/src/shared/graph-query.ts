/**
 * Pure graph search, filtering, bottleneck leaderboard ranking, and weighted
 * shortest-path engine (supporting Frontier -> Market bridges) for
 * @cmp/startup-lane-graph (REQ-SLG-05, REQ-SLG-07).
 *
 * Pure module: zero Node built-ins, zero DOM usage, zero Three.js imports.
 */

import type {
  BottleneckLeaderboardEntry,
  BottleneckSeverity,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  NodeKind,
  ProvenanceStatus,
} from './types.js';
import type { PathResponse, PathStep } from './api-contract.js';

export interface SearchMatch {
  node: GraphNode;
  score: number;
  matchedField: 'id' | 'name' | 'shortName' | 'tag' | 'description';
}

function subsequenceScore(query: string, target: string): number {
  let qi = 0;
  let consecutive = 0;
  let score = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) {
      consecutive += 1;
      score += 4 + consecutive * 2;
      if (ti === 0 || target[ti - 1] === ' ' || target[ti - 1] === '-') {
        score += 5;
      }
      qi += 1;
    } else {
      consecutive = 0;
    }
  }
  return qi === query.length ? score : 0;
}

function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[-_/+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic fuzzy node search across name, shortName, id, tags, and description.
 */
export function fuzzySearchNodes(
  nodes: ReadonlyArray<GraphNode>,
  rawQuery: string,
  limit = 16
): SearchMatch[] {
  const query = normalizeSearchText(rawQuery);
  if (!query) {
    return [...nodes]
      .sort((a, b) => b.scores.bottleneck.score - a.scores.bottleneck.score)
      .slice(0, limit)
      .map((node) => ({
        node,
        score: node.scores.bottleneck.score,
        matchedField: 'name' as const,
      }));
  }

  const matches: SearchMatch[] = [];
  for (const node of nodes) {
    const nameL = normalizeSearchText(node.name);
    const shortL = normalizeSearchText(node.shortName);
    const idL = normalizeSearchText(node.id);
    const descL = normalizeSearchText(node.description);
    const tagsL = node.tags.map((t) => normalizeSearchText(t));

    let bestScore = 0;
    let matchedField: SearchMatch['matchedField'] = 'name';

    const consider = (field: SearchMatch['matchedField'], s: number) => {
      if (s > bestScore) {
        bestScore = s;
        matchedField = field;
      }
    };

    if (nameL === query) consider('name', 200);
    else if (nameL.startsWith(query)) consider('name', 160);
    else if (nameL.includes(query)) consider('name', 130);
    else consider('name', subsequenceScore(query, nameL));

    if (shortL === query) consider('shortName', 190);
    else if (shortL.startsWith(query)) consider('shortName', 150);
    else if (shortL.includes(query)) consider('shortName', 120);
    else consider('shortName', subsequenceScore(query, shortL) * 0.9);

    if (idL.includes(query)) consider('id', 110);

    for (const tag of tagsL) {
      if (tag === query) consider('tag', 125);
      else if (tag.includes(query)) consider('tag', 95);
    }

    if (descL.includes(query)) consider('description', 55);

    if (bestScore > 0) {
      // Slight tie-break boost for higher bottleneck score
      const boosted = bestScore + node.scores.bottleneck.score * 0.05;
      matches.push({ node, score: Math.round(boosted * 100) / 100, matchedField });
    }
  }

  matches.sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id));
  return matches.slice(0, Math.max(1, limit));
}

export interface GraphFilterCriteria {
  continentIds?: ReadonlyArray<string>;
  countryIds?: ReadonlyArray<string>;
  kinds?: ReadonlyArray<NodeKind>;
  minBottleneck?: number;
  minTrl?: number;
  maxTrl?: number;
  severity?: BottleneckSeverity;
  freshness?: 'all' | ProvenanceStatus;
  includeFrontier?: boolean;
}

export interface FilteredGraphResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  nodeIds: Set<string>;
}

/**
 * Pure graph filter returning matching nodes and induced edges.
 */
export function filterGraph(
  snapshot: Pick<GraphSnapshot, 'nodes' | 'edges'>,
  criteria: GraphFilterCriteria
): FilteredGraphResult {
  const continentSet =
    criteria.continentIds && criteria.continentIds.length > 0
      ? new Set(criteria.continentIds)
      : null;
  const countrySet =
    criteria.countryIds && criteria.countryIds.length > 0
      ? new Set(criteria.countryIds)
      : null;
  const kindSet =
    criteria.kinds && criteria.kinds.length > 0 ? new Set(criteria.kinds) : null;
  const minBottleneck = criteria.minBottleneck ?? 0;
  const minTrl = criteria.minTrl ?? 1;
  const maxTrl = criteria.maxTrl ?? 9;
  const includeFrontier = criteria.includeFrontier ?? true;

  const nodes = snapshot.nodes.filter((node) => {
    if (!includeFrontier && node.kind === 'frontier') return false;
    if (kindSet && !kindSet.has(node.kind)) return false;
    if (continentSet && !continentSet.has(node.continentId)) return false;
    if (countrySet && node.kind === 'city' && (!node.countryId || !countrySet.has(node.countryId))) {
      return false;
    }
    if (node.scores.bottleneck.score < minBottleneck) return false;
    if (node.scores.trl < minTrl || node.scores.trl > maxTrl) return false;
    if (criteria.severity && node.scores.bottleneck.severity !== criteria.severity) return false;
    if (
      criteria.freshness &&
      criteria.freshness !== 'all' &&
      node.freshness !== criteria.freshness
    ) {
      return false;
    }
    return true;
  });

  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges = snapshot.edges.filter((edge) => {
    if (!includeFrontier && edge.kind === 'frontier_bridge') return false;
    return nodeIds.has(edge.sourceId) && nodeIds.has(edge.targetId);
  });

  return { nodes, edges, nodeIds };
}

export interface TopBottleneckOptions {
  continentId?: string;
  kind?: NodeKind;
  minScore?: number;
  severity?: BottleneckSeverity;
  limit?: number;
}

/**
 * Returns top ranked bottleneck leaderboard entries matching optional filters.
 */
export function getTopBottlenecks(
  entries: ReadonlyArray<BottleneckLeaderboardEntry>,
  options: TopBottleneckOptions = {}
): { items: BottleneckLeaderboardEntry[]; total: number } {
  const minScore = options.minScore ?? 0;
  const limit = Math.max(1, Math.min(200, options.limit ?? 20));

  const filtered = entries.filter((item) => {
    if (options.continentId && item.continentId !== options.continentId) return false;
    if (options.kind && item.kind !== options.kind) return false;
    if (item.score < minScore) return false;
    if (options.severity && item.severity !== options.severity) return false;
    return true;
  });

  filtered.sort((a, b) => b.score - a.score || a.nodeId.localeCompare(b.nodeId));
  return {
    items: filtered.slice(0, limit),
    total: filtered.length,
  };
}

interface AdjacencyEdge {
  edge: GraphEdge;
  toId: string;
  weight: number;
}

function edgeTraversalWeight(edge: GraphEdge): number {
  if (edge.kind === 'frontier_bridge') {
    const strength = Math.max(0.1, edge.catalystStrength ?? edge.trafficScore / 100);
    const etaPenalty = (edge.etaYears ?? 5) * 0.14;
    return Math.round((1.8 / strength + etaPenalty) * 1000) / 1000;
  }
  const trafficFactor = Math.max(0.15, edge.trafficScore / 100);
  const congestionPenalty = edge.congestionScore / 100;
  return Math.round((1.2 + congestionPenalty * 1.4 + (1 - trafficFactor) * 1.1) * 1000) / 1000;
}

/**
 * Finds the weighted shortest undirected path between two nodes using Dijkstra's
 * algorithm, optionally traversing Frontier -> Market bridge edges.
 */
export function findLanePath(
  snapshot: Pick<GraphSnapshot, 'nodes' | 'edges'>,
  fromId: string,
  toId: string,
  options?: { includeFrontier?: boolean; generatedAt?: string }
): PathResponse {
  const includeFrontier = options?.includeFrontier ?? true;
  const generatedAt = options?.generatedAt ?? new Date().toISOString();
  const nodeById = new Map(snapshot.nodes.map((n) => [n.id, n]));

  if (!nodeById.has(fromId) || !nodeById.has(toId)) {
    return {
      fromId,
      toId,
      found: false,
      includeFrontier,
      totalCost: 0,
      hopCount: 0,
      usesFrontierBridge: false,
      steps: [],
      edgeIds: [],
      nodeIds: [],
      reason: 'Source or target node ID not found in graph snapshot.',
      generatedAt,
    };
  }

  if (fromId === toId) {
    const node = nodeById.get(fromId)!;
    return {
      fromId,
      toId,
      found: true,
      includeFrontier,
      totalCost: 0,
      hopCount: 0,
      usesFrontierBridge: false,
      steps: [
        {
          nodeId: node.id,
          nodeName: node.name,
          nodeKind: node.kind,
          cost: 0,
          cumulativeCost: 0,
        },
      ],
      edgeIds: [],
      nodeIds: [fromId],
      generatedAt,
    };
  }

  const adj = new Map<string, AdjacencyEdge[]>();
  for (const edge of snapshot.edges) {
    if (!includeFrontier && edge.kind === 'frontier_bridge') continue;
    const weight = edgeTraversalWeight(edge);
    const listA = adj.get(edge.sourceId) ?? [];
    listA.push({ edge, toId: edge.targetId, weight });
    adj.set(edge.sourceId, listA);

    const listB = adj.get(edge.targetId) ?? [];
    listB.push({ edge, toId: edge.sourceId, weight });
    adj.set(edge.targetId, listB);
  }

  const dist = new Map<string, number>([[fromId, 0]]);
  const prev = new Map<string, { from: string; edge: GraphEdge; stepCost: number }>();
  const visited = new Set<string>();

  while (true) {
    let current: string | null = null;
    let bestDist = Infinity;
    for (const [id, d] of dist.entries()) {
      if (!visited.has(id) && d < bestDist) {
        bestDist = d;
        current = id;
      }
    }
    if (current === null || current === toId) break;
    visited.add(current);

    for (const neighbor of adj.get(current) ?? []) {
      if (visited.has(neighbor.toId)) continue;
      const candidate = bestDist + neighbor.weight;
      if (candidate < (dist.get(neighbor.toId) ?? Infinity)) {
        dist.set(neighbor.toId, candidate);
        prev.set(neighbor.toId, {
          from: current,
          edge: neighbor.edge,
          stepCost: neighbor.weight,
        });
      }
    }
  }

  if (!prev.has(toId)) {
    return {
      fromId,
      toId,
      found: false,
      includeFrontier,
      totalCost: 0,
      hopCount: 0,
      usesFrontierBridge: false,
      steps: [],
      edgeIds: [],
      nodeIds: [],
      reason: includeFrontier
        ? 'No connected path exists between these nodes.'
        : 'No road-only path exists; enable Frontier bridges to traverse emerging catalysts.',
      generatedAt,
    };
  }

  const revEdges: Array<{ nodeId: string; edge: GraphEdge; stepCost: number }> = [];
  let cursor = toId;
  while (cursor !== fromId) {
    const step = prev.get(cursor)!;
    revEdges.push({ nodeId: cursor, edge: step.edge, stepCost: step.stepCost });
    cursor = step.from;
  }
  revEdges.reverse();

  const startNode = nodeById.get(fromId)!;
  let cumulative = 0;
  let usesFrontierBridge = false;
  const steps: PathStep[] = [
    {
      nodeId: startNode.id,
      nodeName: startNode.name,
      nodeKind: startNode.kind,
      cost: 0,
      cumulativeCost: 0,
    },
  ];
  const edgeIds: string[] = [];
  const nodeIds: string[] = [fromId];

  for (const item of revEdges) {
    const node = nodeById.get(item.nodeId)!;
    cumulative = Math.round((cumulative + item.stepCost) * 1000) / 1000;
    if (item.edge.kind === 'frontier_bridge') {
      usesFrontierBridge = true;
    }
    edgeIds.push(item.edge.id);
    nodeIds.push(item.nodeId);
    steps.push({
      nodeId: node.id,
      nodeName: node.name,
      nodeKind: node.kind,
      edgeId: item.edge.id,
      edgeName: item.edge.name,
      edgeKind: item.edge.kind,
      cost: item.stepCost,
      cumulativeCost: cumulative,
      trafficScore: item.edge.trafficScore,
    });
  }

  return {
    fromId,
    toId,
    found: true,
    includeFrontier,
    totalCost: cumulative,
    hopCount: edgeIds.length,
    usesFrontierBridge,
    steps,
    edgeIds,
    nodeIds,
    generatedAt,
  };
}
