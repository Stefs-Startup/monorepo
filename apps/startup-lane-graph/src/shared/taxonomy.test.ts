import { describe, expect, it } from 'vitest';
import {
  BASELINE_GENERATED_AT,
  STARTUP_LANE_TAXONOMY,
  getTaxonomyCounts,
} from './taxonomy.js';

describe('STARTUP_LANE_TAXONOMY (REQ-SLG-01, REQ-SLG-09)', () => {
  it('matches exact structural counts required by REQ-SLG-01', () => {
    const counts = getTaxonomyCounts();
    expect(counts.continents).toBe(8);
    expect(counts.countries).toBe(24);
    expect(counts.cities).toBe(72);
    expect(counts.roads).toBeGreaterThanOrEqual(60);
    expect(counts.roads).toBe(76);
    expect(counts.frontierNodes).toBe(24);
    expect(counts.frontierBridges).toBe(48);
  });

  it('assigns unique URL-safe slug IDs across every node and edge entity', () => {
    const allIds = [
      ...STARTUP_LANE_TAXONOMY.continents.map((x) => x.id),
      ...STARTUP_LANE_TAXONOMY.countries.map((x) => x.id),
      ...STARTUP_LANE_TAXONOMY.cities.map((x) => x.id),
      ...STARTUP_LANE_TAXONOMY.roads.map((x) => x.id),
      ...STARTUP_LANE_TAXONOMY.frontierNodes.map((x) => x.id),
      ...STARTUP_LANE_TAXONOMY.frontierBridges.map((x) => x.id),
    ];
    const unique = new Set(allIds);
    expect(unique.size).toBe(allIds.length);
    for (const id of allIds) {
      expect(id).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it('maintains complete referential integrity across continents, countries, cities, roads, and bridges', () => {
    const continentIds = new Set(STARTUP_LANE_TAXONOMY.continents.map((c) => c.id));
    const countryIds = new Set(STARTUP_LANE_TAXONOMY.countries.map((c) => c.id));
    const cityIds = new Set(STARTUP_LANE_TAXONOMY.cities.map((c) => c.id));
    const frontierIds = new Set(STARTUP_LANE_TAXONOMY.frontierNodes.map((f) => f.id));

    for (const cont of STARTUP_LANE_TAXONOMY.continents) {
      const childCountries = STARTUP_LANE_TAXONOMY.countries.filter(
        (c) => c.continentId === cont.id
      );
      expect(childCountries).toHaveLength(3);
      expect(cont.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(cont.queries.worldBankIndicator).toBeTruthy();
      expect(cont.queries.wikimediaArticle).toMatch(/^[A-Za-z0-9_()–-]+$/);
    }

    for (const ctry of STARTUP_LANE_TAXONOMY.countries) {
      expect(continentIds.has(ctry.continentId)).toBe(true);
      const childCities = STARTUP_LANE_TAXONOMY.cities.filter(
        (c) => c.countryId === ctry.id
      );
      expect(childCities).toHaveLength(3);
    }

    for (const city of STARTUP_LANE_TAXONOMY.cities) {
      expect(continentIds.has(city.continentId)).toBe(true);
      expect(countryIds.has(city.countryId)).toBe(true);
      expect(city.baselineSignals.updatedAt).toBe(BASELINE_GENERATED_AT);
      expect(city.baselineSignals.wikimediaMonthly.length).toBeGreaterThanOrEqual(15);
    }

    const connectedCities = new Set<string>();
    for (const road of STARTUP_LANE_TAXONOMY.roads) {
      expect(cityIds.has(road.sourceId)).toBe(true);
      expect(cityIds.has(road.targetId)).toBe(true);
      expect(road.sourceId).not.toBe(road.targetId);
      connectedCities.add(road.sourceId);
      connectedCities.add(road.targetId);
    }
    expect(connectedCities.size).toBe(72);

    for (const front of STARTUP_LANE_TAXONOMY.frontierNodes) {
      expect(continentIds.has(front.primaryContinentId)).toBe(true);
      expect(front.baselineTrl).toBeGreaterThanOrEqual(1);
      expect(front.baselineTrl).toBeLessThanOrEqual(9);
      expect(front.queries.arxivQuery).toBeTruthy();
      expect(front.queries.googlePatentsQuery).toBeTruthy();
    }

    const trlsCovered = new Set(STARTUP_LANE_TAXONOMY.frontierNodes.map((f) => f.baselineTrl));
    for (let trl = 1; trl <= 9; trl++) {
      expect(trlsCovered.has(trl)).toBe(true);
    }

    for (const bridge of STARTUP_LANE_TAXONOMY.frontierBridges) {
      expect(frontierIds.has(bridge.frontierId)).toBe(true);
      expect(cityIds.has(bridge.targetCityId)).toBe(true);
      expect(bridge.catalystStrength).toBeGreaterThan(0);
      expect(bridge.catalystStrength).toBeLessThanOrEqual(1);
    }
  });

  it('includes both cross-country and cross-continent road lanes in one connected network', () => {
    const crossCountry = STARTUP_LANE_TAXONOMY.roads.filter((r) => r.isCrossCountry).length;
    const crossContinent = STARTUP_LANE_TAXONOMY.roads.filter((r) => r.isCrossContinent).length;
    expect(crossCountry).toBeGreaterThanOrEqual(20);
    expect(crossContinent).toBeGreaterThanOrEqual(10);

    // Verify all 72 cities form a single connected component via roads
    const adj = new Map<string, string[]>();
    for (const r of STARTUP_LANE_TAXONOMY.roads) {
      adj.set(r.sourceId, [...(adj.get(r.sourceId) ?? []), r.targetId]);
      adj.set(r.targetId, [...(adj.get(r.targetId) ?? []), r.sourceId]);
    }
    const start = STARTUP_LANE_TAXONOMY.cities[0].id;
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const next of adj.get(cur) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    expect(seen.size).toBe(STARTUP_LANE_TAXONOMY.cities.length);
  });
});
