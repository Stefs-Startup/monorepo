import { describe, expect, it } from 'vitest';
import {
  filterGraph,
  findLanePath,
  fuzzySearchNodes,
  getTopBottlenecks,
} from './graph-query.js';
import { buildScoredGraph } from './scoring.js';
import { STARTUP_LANE_TAXONOMY } from './taxonomy.js';
import { API_PATHS } from './api-contract.js';

describe('graph-query engine (REQ-SLG-04, REQ-SLG-05, REQ-SLG-07)', () => {
  const snapshot = buildScoredGraph(STARTUP_LANE_TAXONOMY, undefined, {
    referenceDateIso: '2026-12-24T12:00:00.000Z',
  });

  it('exposes frozen REST/SSE endpoint paths matching REQ-SLG-05', () => {
    expect(API_PATHS.health).toBe('/api/health');
    expect(API_PATHS.ready).toBe('/api/ready');
    expect(API_PATHS.info).toBe('/api/info');
    expect(API_PATHS.graph).toBe('/api/graph');
    expect(API_PATHS.nodeById('city-agent-ops')).toBe('/api/graph/node/city-agent-ops');
    expect(API_PATHS.bottlenecks).toBe('/api/graph/bottlenecks');
    expect(API_PATHS.path).toBe('/api/graph/path');
    expect(API_PATHS.sourcesStatus).toBe('/api/sources/status');
    expect(API_PATHS.ingestRefresh).toBe('/api/ingest/refresh');
    expect(API_PATHS.ingestStream).toBe('/api/ingest/stream');
  });

  it('fuzzy-searches across names, slugs, and tags with relevant top matches', () => {
    const agentMatches = fuzzySearchNodes(snapshot.nodes, 'agent ops');
    expect(agentMatches.length).toBeGreaterThan(0);
    expect(agentMatches[0].node.id).toBe('city-agent-ops');

    const trlMatches = fuzzySearchNodes(snapshot.nodes, 'solid state');
    expect(trlMatches.some((m) => m.node.id === 'front-solid-state-elec')).toBe(true);

    const fuzzySubseq = fuzzySearchNodes(snapshot.nodes, 'pqc');
    expect(fuzzySubseq.some((m) => m.node.id === 'city-pqc-migration' || m.node.id === 'front-post-quantum-pqc')).toBe(true);
  });

  it('filters graph slices by continent, TRL range, bottleneck threshold, and frontier toggle', () => {
    const aiOnly = filterGraph(snapshot, { continentIds: ['cont-ai'], includeFrontier: false });
    expect(aiOnly.nodes.every((n) => n.continentId === 'cont-ai' && n.kind !== 'frontier')).toBe(true);
    expect(aiOnly.edges.every((e) => e.kind === 'road')).toBe(true);

    const highTrl = filterGraph(snapshot, { kinds: ['frontier'], minTrl: 7, maxTrl: 9 });
    expect(highTrl.nodes.length).toBeGreaterThan(0);
    expect(highTrl.nodes.every((n) => n.kind === 'frontier' && n.scores.trl >= 7)).toBe(true);
  });

  it('ranks bottleneck leaderboard entries deterministically', () => {
    const top = getTopBottlenecks(snapshot.bottlenecks, { kind: 'city', limit: 10 });
    expect(top.items).toHaveLength(10);
    for (let i = 1; i < top.items.length; i++) {
      expect(top.items[i].score).toBeLessThanOrEqual(top.items[i - 1].score);
    }
    const aiTop = getTopBottlenecks(snapshot.bottlenecks, { continentId: 'cont-ai', limit: 5 });
    expect(aiTop.items.every((e) => e.continentId === 'cont-ai')).toBe(true);
  });

  it('finds weighted shortest paths across roads and optional Frontier bridges', () => {
    // Direct Frontier -> Market bridge path
    const bridged = findLanePath(snapshot, 'front-world-models', 'city-long-context', {
      includeFrontier: true,
    });
    expect(bridged.found).toBe(true);
    expect(bridged.usesFrontierBridge).toBe(true);
    expect(bridged.nodeIds[0]).toBe('front-world-models');
    expect(bridged.nodeIds[bridged.nodeIds.length - 1]).toBe('city-long-context');
    expect(bridged.edgeIds.length).toBe(bridged.hopCount);
    expect(bridged.totalCost).toBeGreaterThan(0);

    // Disabling Frontier bridges makes a Frontier node unreachable
    const roadOnly = findLanePath(snapshot, 'front-world-models', 'city-long-context', {
      includeFrontier: false,
    });
    expect(roadOnly.found).toBe(false);

    // Cross-continent city-to-city path over roads
    const cross = findLanePath(snapshot, 'city-agent-ops', 'city-binder-design', {
      includeFrontier: false,
    });
    expect(cross.found).toBe(true);
    expect(cross.usesFrontierBridge).toBe(false);
    expect(cross.hopCount).toBeGreaterThanOrEqual(2);

    // Unknown node safely returns found=false
    const missing = findLanePath(snapshot, 'city-does-not-exist', 'city-agent-ops');
    expect(missing.found).toBe(false);
  });
});
