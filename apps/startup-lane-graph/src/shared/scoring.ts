/**
 * Pure multi-source signal normalization, Wikimedia incomplete-month filtering,
 * TRL estimation, bottleneck scoring, and GraphSnapshot builder (REQ-SLG-03).
 *
 * Pure module: zero Node built-ins, zero DOM usage, zero Three.js imports.
 */

import type {
  BottleneckAssessment,
  BottleneckBreakdown,
  BottleneckDriver,
  BottleneckLeaderboardEntry,
  BottleneckSeverity,
  GraphEdge,
  GraphKpis,
  GraphNode,
  GraphSnapshot,
  GraphSnapshotMeta,
  MonthlyPoint,
  NodeRawSignals,
  NodeScores,
  ProvenanceStatus,
  RoadRawSignals,
  SignalOverrideMap,
  SignalProvenance,
  SignalSourceId,
  SourceHealthSummary,
  TaxonomyDataset,
  TrendVelocity,
} from './types.js';

export const SCHEMA_VERSION = '1.0.0';

export const BOTTLENECK_WEIGHTS = {
  demandPressure: 0.35,
  solutionDeficit: 0.3,
  frontierCatalyst: 0.2,
  capitalFriction: 0.15,
} as const;

export const TRL_LABELS: Readonly<Record<number, string>> = {
  1: 'Basic Principles Observed',
  2: 'Technology Concept Formulated',
  3: 'Experimental Proof of Concept',
  4: 'Lab Validation',
  5: 'Relevant Environment Validation',
  6: 'Relevant Environment Prototype',
  7: 'Operational Environment Demo',
  8: 'System Complete & Qualified',
  9: 'Flight-Proven Production',
};

export const ALL_SIGNAL_SOURCES: ReadonlyArray<{
  source: SignalSourceId;
  label: string;
  quotaHint?: string;
}> = [
  { source: 'world_bank', label: 'World Bank v2 Indicators', quotaHint: 'Open JSON API' },
  { source: 'openalex', label: 'OpenAlex Scholarly Graph', quotaHint: 'Polite pool mailto' },
  { source: 'sec_edgar', label: 'SEC EDGAR EFTS Form D', quotaHint: 'Custom User-Agent <=10 rps' },
  { source: 'hn_algolia', label: 'Hacker News Algolia', quotaHint: 'Public search API' },
  { source: 'techcrunch_rss', label: 'TechCrunch Venture RSS', quotaHint: 'Cached XML feed' },
  { source: 'github', label: 'GitHub Search API', quotaHint: '<=8 req/min unauth + ETag' },
  { source: 'npm', label: 'npm Registry Downloads', quotaHint: 'Bulk/point weekly stats' },
  { source: 'wikimedia', label: 'Wikimedia Pageviews', quotaHint: 'Complete months only' },
  { source: 'google_trends', label: 'Google Trends RSS', quotaHint: 'Regional trend RSS' },
  { source: 'arxiv', label: 'arXiv Atom API', quotaHint: '<=1 req/3s' },
  { source: 'google_patents', label: 'Google Patents XHR', quotaHint: 'Rate-limited query' },
  { source: 'crossref', label: 'Crossref Works API', quotaHint: 'Polite pool' },
  { source: 'hf_papers', label: 'Hugging Face Daily Papers', quotaHint: 'Daily JSON feed' },
  { source: 'mit_news_rss', label: 'MIT News Research RSS', quotaHint: 'Cached XML feed' },
];

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Normalizes a numeric value onto [0, 100] with strict NaN and range safety.
 */
export function normalizeSignal(value: number, min: number, max: number): number {
  if (
    !Number.isFinite(value) ||
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    max <= min
  ) {
    return 0;
  }
  return round2(clamp(((value - min) / (max - min)) * 100, 0, 100));
}

function logNormalize(value: number, maxRef: number): number {
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(maxRef) || maxRef <= 0) {
    return 0;
  }
  return round2(clamp((Math.log10(1 + value) / Math.log10(1 + maxRef)) * 100, 0, 100));
}

function utcYearMonth(referenceDateIso?: string): string {
  const date = referenceDateIso ? new Date(referenceDateIso) : new Date();
  const validDate = Number.isNaN(date.getTime()) ? new Date('2026-12-24T00:00:00.000Z') : date;
  const year = validDate.getUTCFullYear();
  const month = String(validDate.getUTCMonth() + 1).padStart(2, '0');
  return `${year}${month}`;
}

function shiftYearMonth(period: string, deltaMonths: number): string {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(4, 6));
  const total = year * 12 + (month - 1) + deltaMonths;
  const targetYear = Math.floor(total / 12);
  const targetMonth = (total % 12 + 12) % 12;
  return `${targetYear}${String(targetMonth + 1).padStart(2, '0')}`;
}

export interface FilteredMonthlySeries {
  complete: MonthlyPoint[];
  dropped: string[];
  cutoffPeriod: string;
}

/**
 * Excludes incomplete current (and any future) UTC calendar month entries from
 * Wikimedia monthly pageview series before MoM/YoY computation (REQ-SLG-03).
 */
export function filterCompleteMonthlySeries(
  series: ReadonlyArray<MonthlyPoint>,
  referenceDateIso?: string
): FilteredMonthlySeries {
  const cutoffPeriod = utcYearMonth(referenceDateIso);
  const dedup = new Map<string, number>();
  const dropped: string[] = [];

  for (const point of series) {
    if (!/^\d{6}$/.test(point.period)) {
      dropped.push(point.period);
      continue;
    }
    const monthNum = Number(point.period.slice(4, 6));
    if (monthNum < 1 || monthNum > 12 || !Number.isFinite(point.value) || point.value < 0) {
      dropped.push(point.period);
      continue;
    }
    if (point.period >= cutoffPeriod) {
      dropped.push(point.period);
      continue;
    }
    dedup.set(point.period, point.value);
  }

  const complete = [...dedup.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, value]) => ({ period, value }));

  return { complete, dropped, cutoffPeriod };
}

/**
 * Computes MoM and YoY percentage velocity strictly from complete calendar months.
 */
export function computeTrendVelocity(
  series: ReadonlyArray<MonthlyPoint>,
  referenceDateIso?: string
): TrendVelocity & { completeSeries: MonthlyPoint[] } {
  const { complete, dropped } = filterCompleteMonthlySeries(series, referenceDateIso);
  if (complete.length === 0) {
    return {
      momPct: null,
      yoyPct: null,
      latestCompletePeriod: null,
      latestCompleteValue: null,
      droppedIncompletePeriods: dropped,
      completeSeries: [],
    };
  }

  const latest = complete[complete.length - 1];
  const byPeriod = new Map(complete.map((p) => [p.period, p.value]));
  const prevValue = byPeriod.get(shiftYearMonth(latest.period, -1));
  const yearAgoValue = byPeriod.get(shiftYearMonth(latest.period, -12));

  const momPct =
    prevValue !== undefined && prevValue > 0
      ? round2(((latest.value - prevValue) / prevValue) * 100)
      : null;
  const yoyPct =
    yearAgoValue !== undefined && yearAgoValue > 0
      ? round2(((latest.value - yearAgoValue) / yearAgoValue) * 100)
      : null;

  return {
    momPct,
    yoyPct,
    latestCompletePeriod: latest.period,
    latestCompleteValue: latest.value,
    droppedIncompletePeriods: dropped,
    completeSeries: complete,
  };
}

export interface TrlEstimate {
  trl: number;
  label: string;
  confidence: number;
}

/**
 * Estimates Technology Readiness Level (integer 1..9) from patent volume,
 * paper velocity, GitHub engineering maturity, npm adoption, and breakthrough cues.
 * Strictly monotonic in engineering, patent, and npm maturity inputs.
 */
export function estimateTrl(
  signals: Pick<
    NodeRawSignals,
    | 'arxivPapers90d'
    | 'openAlexWorksPerYear'
    | 'labBreakthroughIndex'
    | 'patentCount'
    | 'crossrefWorks'
    | 'githubRepos'
    | 'githubStarsTop10'
    | 'githubActiveRatio'
    | 'npmWeeklyDownloads'
  >,
  baselineTrl?: number
): TrlEstimate {
  const labScore = clamp(
    (logNormalize(signals.arxivPapers90d, 600) * 0.4 +
      logNormalize(signals.openAlexWorksPerYear, 5000) * 0.3 +
      clamp(signals.labBreakthroughIndex, 0, 100) * 0.3) /
      100,
    0,
    1
  );
  const ipScore = clamp(
    (logNormalize(signals.patentCount, 4000) * 0.65 +
      logNormalize(signals.crossrefWorks, 8000) * 0.35) /
      100,
    0,
    1
  );
  const engScore = clamp(
    (logNormalize(signals.githubRepos, 20000) / 100) * 0.3 +
      (logNormalize(signals.githubStarsTop10, 250000) / 100) * 0.35 +
      clamp(signals.githubActiveRatio, 0, 1) * 0.2 +
      (logNormalize(signals.npmWeeklyDownloads, 5000000) / 100) * 0.15,
    0,
    1
  );

  const signalMaturity = 1 + 8 * (0.12 * labScore + 0.33 * ipScore + 0.55 * engScore);
  const blended =
    baselineTrl !== undefined && Number.isFinite(baselineTrl)
      ? 0.6 * clamp(baselineTrl, 1, 9) + 0.4 * signalMaturity
      : signalMaturity;
  const trl = Math.round(clamp(blended, 1, 9));

  const populatedBuckets =
    (signals.arxivPapers90d > 0 || signals.openAlexWorksPerYear > 0 ? 1 : 0) +
    (signals.patentCount > 0 || signals.crossrefWorks > 0 ? 1 : 0) +
    (signals.githubRepos > 0 || signals.npmWeeklyDownloads > 0 ? 1 : 0) +
    (signals.labBreakthroughIndex > 0 ? 1 : 0);
  const confidence = round2(clamp(0.35 + populatedBuckets * 0.15, 0.35, 0.95));

  return {
    trl,
    label: TRL_LABELS[trl] ?? 'Unknown TRL',
    confidence,
  };
}

export interface BottleneckInputs {
  demandPressure: number;
  solutionDeficit: number;
  frontierCatalyst: number;
  capitalFriction: number;
  contextLabel?: string;
}

export function classifyBottleneckSeverity(score: number): BottleneckSeverity {
  if (score >= 75) return 'critical';
  if (score >= 58) return 'high';
  if (score >= 40) return 'moderate';
  return 'low';
}

/**
 * Computes weighted bottleneck score:
 * 35% Demand Pressure + 30% Solution Deficit + 20% Frontier Catalyst + 15% Capital Friction.
 * Always returns score in [0, 100], severity band, dominant driver, and numeric thesis.
 */
export function computeBottleneckScore(inputs: BottleneckInputs): BottleneckAssessment {
  const breakdown: BottleneckBreakdown = {
    demandPressure: round1(clamp(inputs.demandPressure, 0, 100)),
    solutionDeficit: round1(clamp(inputs.solutionDeficit, 0, 100)),
    frontierCatalyst: round1(clamp(inputs.frontierCatalyst, 0, 100)),
    capitalFriction: round1(clamp(inputs.capitalFriction, 0, 100)),
  };

  const rawScore =
    breakdown.demandPressure * BOTTLENECK_WEIGHTS.demandPressure +
    breakdown.solutionDeficit * BOTTLENECK_WEIGHTS.solutionDeficit +
    breakdown.frontierCatalyst * BOTTLENECK_WEIGHTS.frontierCatalyst +
    breakdown.capitalFriction * BOTTLENECK_WEIGHTS.capitalFriction;
  const score = round1(clamp(rawScore, 0, 100));
  const severity = classifyBottleneckSeverity(score);

  const weightedEntries: Array<[BottleneckDriver, number]> = [
    ['demandPressure', breakdown.demandPressure * BOTTLENECK_WEIGHTS.demandPressure],
    ['solutionDeficit', breakdown.solutionDeficit * BOTTLENECK_WEIGHTS.solutionDeficit],
    ['frontierCatalyst', breakdown.frontierCatalyst * BOTTLENECK_WEIGHTS.frontierCatalyst],
    ['capitalFriction', breakdown.capitalFriction * BOTTLENECK_WEIGHTS.capitalFriction],
  ];
  weightedEntries.sort((a, b) => b[1] - a[1]);
  const dominantDriver = weightedEntries[0][0];

  const driverLabel: Record<BottleneckDriver, string> = {
    demandPressure: 'demand pressure',
    solutionDeficit: 'solution deficit',
    frontierCatalyst: 'frontier catalyst',
    capitalFriction: 'capital friction',
  };

  const prefix = inputs.contextLabel ? `${inputs.contextLabel}: ` : '';
  const thesis = `${prefix}Bottleneck ${score.toFixed(1)}/100 (${severity}) led by ${driverLabel[dominantDriver]} — Demand ${breakdown.demandPressure.toFixed(0)} (35%), Deficit ${breakdown.solutionDeficit.toFixed(0)} (30%), Frontier ${breakdown.frontierCatalyst.toFixed(0)} (20%), Capital Friction ${breakdown.capitalFriction.toFixed(0)} (15%).`;

  return {
    score,
    severity,
    breakdown,
    dominantDriver,
    thesis,
  };
}

function mergeNodeSignals(
  base: NodeRawSignals,
  override?: Partial<Omit<NodeRawSignals, 'provenance'>> & {
    provenance?: Record<string, SignalProvenance>;
  }
): NodeRawSignals {
  if (!override) return base;
  return {
    ...base,
    ...override,
    wikimediaMonthly: override.wikimediaMonthly ?? base.wikimediaMonthly,
    recentRepos: override.recentRepos ?? base.recentRepos,
    recentFilings: override.recentFilings ?? base.recentFilings,
    recentPapers: override.recentPapers ?? base.recentPapers,
    recentLinks: override.recentLinks ?? base.recentLinks,
    provenance: {
      ...base.provenance,
      ...(override.provenance ?? {}),
    },
    updatedAt: override.updatedAt ?? base.updatedAt,
  };
}

function mergeRoadSignals(
  base: RoadRawSignals,
  override?: Partial<Omit<RoadRawSignals, 'provenance'>> & {
    provenance?: Record<string, SignalProvenance>;
  }
): RoadRawSignals {
  if (!override) return base;
  return {
    ...base,
    ...override,
    recentRepos: override.recentRepos ?? base.recentRepos,
    recentLinks: override.recentLinks ?? base.recentLinks,
    provenance: {
      ...base.provenance,
      ...(override.provenance ?? {}),
    },
    updatedAt: override.updatedAt ?? base.updatedAt,
  };
}

function deriveFreshness(provenance: Record<string, SignalProvenance>): {
  freshness: ProvenanceStatus;
  coveragePct: number;
} {
  const entries = Object.values(provenance);
  if (entries.length === 0) return { freshness: 'baseline', coveragePct: 0 };

  const liveCount = entries.filter((p) => p.status === 'live').length;
  const cachedCount = entries.filter((p) => p.status === 'cached').length;
  const staleCount = entries.filter((p) => p.status === 'stale').length;
  const coveragePct = round1(((liveCount + cachedCount) / entries.length) * 100);

  if (liveCount > 0) return { freshness: 'live', coveragePct };
  if (cachedCount > 0) return { freshness: 'cached', coveragePct };
  if (staleCount > 0) return { freshness: 'stale', coveragePct };
  return { freshness: 'baseline', coveragePct };
}

function computeNodeScores(
  signals: NodeRawSignals,
  frontierCatalystStrength: number,
  referenceDateIso: string,
  contextLabel: string,
  baselineTrl?: number
): NodeScores {
  const trendResult = computeTrendVelocity(signals.wikimediaMonthly, referenceDateIso);
  const wikiNorm = logNormalize(trendResult.latestCompleteValue ?? 0, 250000);
  const trendsNorm = clamp(signals.googleTrendsScore, 0, 100);
  const hnNorm = logNormalize(signals.hnMentions30d, 600);
  const tcNorm = logNormalize(signals.techCrunchMentions30d, 80);
  const demandIndex = round1(
    clamp(trendsNorm * 0.4 + wikiNorm * 0.25 + hnNorm * 0.23 + tcNorm * 0.12, 0, 100)
  );

  const repoNorm = logNormalize(signals.githubRepos, 30000);
  const starsNorm = logNormalize(signals.githubStarsTop10, 350000);
  const activeNorm = clamp(signals.githubActiveRatio, 0, 1) * 100;
  const npmNorm = logNormalize(signals.npmWeeklyDownloads, 4000000);
  const supplyIndex = round1(
    clamp(repoNorm * 0.3 + starsNorm * 0.3 + activeNorm * 0.25 + npmNorm * 0.15, 0, 100)
  );

  const openAlexNorm = logNormalize(signals.openAlexWorksPerYear, 6000);
  const arxivNorm = logNormalize(signals.arxivPapers90d, 550);
  const hfNorm = logNormalize(signals.hfDailyPaperHits, 60);
  const mitNorm = logNormalize(signals.mitNewsHits, 15);
  const researchVelocity = round1(
    clamp(arxivNorm * 0.35 + openAlexNorm * 0.3 + hfNorm * 0.2 + mitNorm * 0.15, 0, 100)
  );

  const secNorm = logNormalize(signals.secFormDCount90d, 200);
  const capitalActivity = round1(clamp(secNorm * 0.65 + tcNorm * 0.35, 0, 100));

  const momRaw =
    trendResult.momPct !== null
      ? clamp(50 + trendResult.momPct * 3.5, 0, 100)
      : 50;
  const momentum = round1(
    clamp(momRaw * 0.35 + demandIndex * 0.35 + researchVelocity * 0.3, 0, 100)
  );

  const trlEstimate = estimateTrl(signals, baselineTrl);

  const solutionDeficit = clamp(100 - supplyIndex, 0, 100);
  const frontierCatalyst = clamp(
    frontierCatalystStrength * 65 +
      clamp(signals.labBreakthroughIndex, 0, 100) * 0.2 +
      researchVelocity * 0.15,
    0,
    100
  );
  const capitalFriction = clamp(
    signals.secCapitalFrictionIndex * 0.78 + (100 - capitalActivity) * 0.22,
    0,
    100
  );

  const bottleneck = computeBottleneckScore({
    demandPressure: demandIndex,
    solutionDeficit,
    frontierCatalyst,
    capitalFriction,
    contextLabel,
  });

  return {
    demandIndex,
    supplyIndex,
    researchVelocity,
    capitalActivity,
    momentum,
    trl: trlEstimate.trl,
    trlLabel: trlEstimate.label,
    trlConfidence: trlEstimate.confidence,
    bottleneck,
    trend: {
      momPct: trendResult.momPct,
      yoyPct: trendResult.yoyPct,
      latestCompletePeriod: trendResult.latestCompletePeriod,
      latestCompleteValue: trendResult.latestCompleteValue,
      droppedIncompletePeriods: trendResult.droppedIncompletePeriods,
    },
    completeMonthlySeries: trendResult.completeSeries,
  };
}

export function createDefaultSourceHealth(): SourceHealthSummary[] {
  return ALL_SIGNAL_SOURCES.map(({ source, label, quotaHint }) => ({
    source,
    label,
    status: 'idle',
    lastSuccessAt: null,
    lastAttemptAt: null,
    cacheHitRate: 0,
    itemsFetched: 0,
    errorCount: 0,
    quotaHint,
  }));
}

export interface BuildScoredGraphOptions {
  referenceDateIso?: string;
  lastRefreshedAt?: string | null;
  cacheMode?: GraphSnapshotMeta['cacheMode'];
  ingestionRunning?: boolean;
}

/**
 * Pure end-to-end graph scoring pipeline turning TaxonomyDataset + optional live
 * signal overrides into a complete GraphSnapshot (without layout to prevent cycles).
 */
export function buildScoredGraph(
  taxonomy: TaxonomyDataset,
  signalOverrides?: SignalOverrideMap,
  options?: BuildScoredGraphOptions
): GraphSnapshot {
  const referenceDateIso = options?.referenceDateIso ?? '2026-12-24T12:00:00.000Z';
  const generatedAt = options?.referenceDateIso ?? new Date().toISOString();

  const continentMap = new Map(taxonomy.continents.map((c) => [c.id, c]));
  const cityToRoads = new Map<string, string[]>();
  const cityToBridges = new Map<string, Array<{ frontierId: string; strength: number }>>();
  const frontierToBridges = new Map<string, string[]>();

  for (const road of taxonomy.roads) {
    const srcList = cityToRoads.get(road.sourceId) ?? [];
    srcList.push(road.id);
    cityToRoads.set(road.sourceId, srcList);
    const dstList = cityToRoads.get(road.targetId) ?? [];
    dstList.push(road.id);
    cityToRoads.set(road.targetId, dstList);
  }

  for (const bridge of taxonomy.frontierBridges) {
    const cityList = cityToBridges.get(bridge.targetCityId) ?? [];
    cityList.push({ frontierId: bridge.frontierId, strength: bridge.catalystStrength });
    cityToBridges.set(bridge.targetCityId, cityList);

    const frontList = frontierToBridges.get(bridge.frontierId) ?? [];
    frontList.push(bridge.targetCityId);
    frontierToBridges.set(bridge.frontierId, frontList);
  }

  const cityById = new Map(taxonomy.cities.map((c) => [c.id, c]));
  const countryBridgeStrength = new Map<string, number>();
  const continentBridgeStrength = new Map<string, number>();

  for (const bridge of taxonomy.frontierBridges) {
    const city = cityById.get(bridge.targetCityId);
    if (!city) continue;
    countryBridgeStrength.set(
      city.countryId,
      Math.max(countryBridgeStrength.get(city.countryId) ?? 0, bridge.catalystStrength)
    );
    continentBridgeStrength.set(
      city.continentId,
      Math.max(continentBridgeStrength.get(city.continentId) ?? 0, bridge.catalystStrength)
    );
  }

  const nodes: GraphNode[] = [];

  for (const cont of taxonomy.continents) {
    const merged = mergeNodeSignals(cont.baselineSignals, signalOverrides?.nodes?.[cont.id]);
    const { freshness, coveragePct } = deriveFreshness(merged.provenance);
    const scores = computeNodeScores(
      merged,
      continentBridgeStrength.get(cont.id) ?? 0.55,
      referenceDateIso,
      cont.shortName
    );
    nodes.push({
      id: cont.id,
      kind: 'continent',
      name: cont.name,
      shortName: cont.shortName,
      description: cont.description,
      color: cont.color,
      accentColor: cont.accentColor,
      continentId: cont.id,
      tags: ['continent', cont.shortName.toLowerCase()],
      queries: cont.queries,
      signals: merged,
      scores,
      connectedRoadIds: [],
      connectedFrontierIds: taxonomy.frontierNodes
        .filter((f) => f.primaryContinentId === cont.id)
        .map((f) => f.id),
      freshness,
      signalCoveragePct: coveragePct,
    });
  }

  for (const ctry of taxonomy.countries) {
    const cont = continentMap.get(ctry.continentId);
    const merged = mergeNodeSignals(ctry.baselineSignals, signalOverrides?.nodes?.[ctry.id]);
    const { freshness, coveragePct } = deriveFreshness(merged.provenance);
    const scores = computeNodeScores(
      merged,
      countryBridgeStrength.get(ctry.id) ?? 0.45,
      referenceDateIso,
      ctry.shortName
    );
    nodes.push({
      id: ctry.id,
      kind: 'country',
      name: ctry.name,
      shortName: ctry.shortName,
      description: ctry.description,
      color: ctry.color,
      accentColor: cont?.accentColor ?? ctry.color,
      continentId: ctry.continentId,
      countryId: ctry.id,
      parentId: ctry.continentId,
      tags: ['country', ctry.shortName.toLowerCase()],
      queries: ctry.queries,
      signals: merged,
      scores,
      connectedRoadIds: [],
      connectedFrontierIds: [],
      freshness,
      signalCoveragePct: coveragePct,
    });
  }

  for (const city of taxonomy.cities) {
    const cont = continentMap.get(city.continentId);
    const merged = mergeNodeSignals(city.baselineSignals, signalOverrides?.nodes?.[city.id]);
    const { freshness, coveragePct } = deriveFreshness(merged.provenance);
    const bridges = cityToBridges.get(city.id) ?? [];
    const maxStrength = bridges.reduce((m, b) => Math.max(m, b.strength), 0.25);
    const scores = computeNodeScores(
      merged,
      maxStrength,
      referenceDateIso,
      city.shortName
    );
    nodes.push({
      id: city.id,
      kind: 'city',
      name: city.name,
      shortName: city.shortName,
      description: city.description,
      color: cont?.color ?? '#38BDF8',
      accentColor: cont?.accentColor ?? '#7DD3FC',
      continentId: city.continentId,
      countryId: city.countryId,
      parentId: city.countryId,
      tags: city.tags,
      queries: city.queries,
      signals: merged,
      scores,
      connectedRoadIds: cityToRoads.get(city.id) ?? [],
      connectedFrontierIds: bridges.map((b) => b.frontierId),
      freshness,
      signalCoveragePct: coveragePct,
    });
  }

  for (const front of taxonomy.frontierNodes) {
    const cont = continentMap.get(front.primaryContinentId);
    const merged = mergeNodeSignals(front.baselineSignals, signalOverrides?.nodes?.[front.id]);
    const { freshness, coveragePct } = deriveFreshness(merged.provenance);
    const scores = computeNodeScores(
      merged,
      0.85,
      referenceDateIso,
      front.shortName,
      front.baselineTrl
    );
    nodes.push({
      id: front.id,
      kind: 'frontier',
      name: front.name,
      shortName: front.shortName,
      description: front.description,
      color: cont?.accentColor ?? '#C4B5FD',
      accentColor: '#F8FAFC',
      continentId: front.primaryContinentId,
      parentId: front.primaryContinentId,
      tags: front.tags,
      queries: front.queries,
      signals: merged,
      scores,
      connectedRoadIds: [],
      connectedFrontierIds: frontierToBridges.get(front.id) ?? [],
      horizonYears: front.horizonYears,
      targetDomain: front.targetDomain,
      freshness,
      signalCoveragePct: coveragePct,
    });
  }

  const edges: GraphEdge[] = [];
  const maxRoadTraffic = Math.max(
    1,
    ...taxonomy.roads.map((r) => {
      const m = mergeRoadSignals(r.baselineSignals, signalOverrides?.roads?.[r.id]);
      return m.trafficVolume;
    })
  );

  for (const road of taxonomy.roads) {
    const merged = mergeRoadSignals(road.baselineSignals, signalOverrides?.roads?.[road.id]);
    const { freshness } = deriveFreshness(merged.provenance);
    edges.push({
      id: road.id,
      kind: 'road',
      name: road.name,
      description: road.description,
      sourceId: road.sourceId,
      targetId: road.targetId,
      techStack: road.techStack,
      isCrossCountry: road.isCrossCountry,
      isCrossContinent: road.isCrossContinent,
      trafficScore: normalizeSignal(merged.trafficVolume, 0, maxRoadTraffic),
      trafficVolume: merged.trafficVolume,
      growthPct30d: round1(merged.growthPct30d),
      congestionScore: round1(clamp(merged.latencyRisk, 0, 100)),
      queries: road.queries,
      signals: merged,
      freshness,
    });
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  for (const bridge of taxonomy.frontierBridges) {
    const front = nodeById.get(bridge.frontierId);
    const city = nodeById.get(bridge.targetCityId);
    const isCrossContinent =
      front !== undefined && city !== undefined && front.continentId !== city.continentId;
    edges.push({
      id: bridge.id,
      kind: 'frontier_bridge',
      name: bridge.name,
      description: bridge.mechanism,
      sourceId: bridge.frontierId,
      targetId: bridge.targetCityId,
      mechanism: bridge.mechanism,
      isCrossCountry: true,
      isCrossContinent,
      trafficScore: round1(clamp(bridge.catalystStrength * 100, 0, 100)),
      trafficVolume: Math.round(bridge.catalystStrength * 5000),
      growthPct30d: round1(clamp((10 - bridge.etaYears) * 2.5, 5, 45)),
      congestionScore: round1(clamp(bridge.etaYears * 5.2, 5, 95)),
      catalystStrength: bridge.catalystStrength,
      etaYears: bridge.etaYears,
      freshness: front?.freshness ?? 'baseline',
    });
  }

  const bottlenecks: BottleneckLeaderboardEntry[] = nodes
    .filter((n) => n.kind === 'city' || n.kind === 'country')
    .map((n) => ({
      nodeId: n.id,
      name: n.name,
      kind: n.kind,
      continentId: n.continentId,
      continentName: continentMap.get(n.continentId)?.name ?? n.continentId,
      countryId: n.countryId,
      score: n.scores.bottleneck.score,
      severity: n.scores.bottleneck.severity,
      dominantDriver: n.scores.bottleneck.dominantDriver,
      thesis: n.scores.bottleneck.thesis,
      trl: n.scores.trl,
      demandIndex: n.scores.demandIndex,
      supplyIndex: n.scores.supplyIndex,
      frontierCatalystCount: n.connectedFrontierIds.length,
    }))
    .sort((a, b) => b.score - a.score || a.nodeId.localeCompare(b.nodeId));

  const cityNodes = nodes.filter((n) => n.kind === 'city');
  const frontierNodes = nodes.filter((n) => n.kind === 'frontier');
  const continentNodes = nodes.filter((n) => n.kind === 'continent');
  const topCont = [...continentNodes].sort(
    (a, b) => b.scores.demandIndex - a.scores.demandIndex
  )[0];
  const liveNodes = nodes.filter(
    (n) => n.freshness === 'live' || n.freshness === 'cached'
  ).length;

  const kpis: GraphKpis = {
    continentCount: taxonomy.continents.length,
    countryCount: taxonomy.countries.length,
    cityCount: taxonomy.cities.length,
    roadCount: taxonomy.roads.length,
    frontierNodeCount: taxonomy.frontierNodes.length,
    frontierBridgeCount: taxonomy.frontierBridges.length,
    criticalBottlenecks: cityNodes.filter((n) => n.scores.bottleneck.severity === 'critical').length,
    highBottlenecks: cityNodes.filter((n) => n.scores.bottleneck.severity === 'high').length,
    avgTrlFrontier: frontierNodes.length
      ? round2(frontierNodes.reduce((sum, f) => sum + f.scores.trl, 0) / frontierNodes.length)
      : 0,
    avgBottleneckScore: cityNodes.length
      ? round1(cityNodes.reduce((sum, c) => sum + c.scores.bottleneck.score, 0) / cityNodes.length)
      : 0,
    liveSignalPct: nodes.length ? round1((liveNodes / nodes.length) * 100) : 0,
    totalTrafficVolume: edges
      .filter((e) => e.kind === 'road')
      .reduce((sum, e) => sum + e.trafficVolume, 0),
    topContinentByDemand: topCont
      ? { id: topCont.id, name: topCont.name, score: topCont.scores.demandIndex }
      : { id: '', name: 'N/A', score: 0 },
  };

  return {
    meta: {
      schemaVersion: SCHEMA_VERSION,
      taxonomyVersion: taxonomy.version,
      generatedAt,
      lastRefreshedAt: options?.lastRefreshedAt ?? null,
      cacheMode: options?.cacheMode ?? 'baseline',
      ingestionRunning: options?.ingestionRunning ?? false,
      referenceDateIso,
    },
    nodes,
    edges,
    bottlenecks,
    kpis,
    sources: signalOverrides?.sources ?? createDefaultSourceHealth(),
  };
}
