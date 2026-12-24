/**
 * Core domain, signal provenance, scored graph, and layout types for
 * @cmp/startup-lane-graph (REQ-SLG-01, REQ-SLG-02, REQ-SLG-03).
 *
 * Pure module: zero Node built-ins, zero DOM runtime usage, zero Three.js imports.
 */

export type NodeKind = 'continent' | 'country' | 'city' | 'frontier';

export type EdgeKind = 'road' | 'frontier_bridge';

export type BottleneckSeverity = 'low' | 'moderate' | 'high' | 'critical';

export type SignalSourceId =
  | 'baseline'
  | 'world_bank'
  | 'openalex'
  | 'sec_edgar'
  | 'hn_algolia'
  | 'techcrunch_rss'
  | 'github'
  | 'npm'
  | 'wikimedia'
  | 'google_trends'
  | 'arxiv'
  | 'google_patents'
  | 'crossref'
  | 'hf_papers'
  | 'mit_news_rss';

export type ProvenanceStatus = 'baseline' | 'live' | 'cached' | 'stale' | 'error';

export type SourceHealthStatus =
  | 'healthy'
  | 'degraded'
  | 'idle'
  | 'rate_limited'
  | 'error';

export interface SignalProvenance {
  source: SignalSourceId;
  status: ProvenanceStatus;
  fetchedAt: string;
  url?: string;
  note?: string;
  etag?: string;
  ttlSeconds?: number;
}

export interface MonthlyPoint {
  /** Calendar month in YYYYMM format, e.g. "202611". */
  period: string;
  value: number;
}

export interface EvidenceLink {
  title: string;
  url: string;
  source: SignalSourceId;
  publishedAt?: string;
  subtitle?: string;
  metric?: string;
}

export interface RepoEvidence {
  fullName: string;
  url: string;
  stars: number;
  forks?: number;
  pushedAt?: string;
  description?: string;
  language?: string;
  license?: string;
}

export interface FilingEvidence {
  entityName: string;
  formType: string;
  filedAt: string;
  url: string;
  amountRaisedUsd?: number;
  location?: string;
}

export interface PaperEvidence {
  title: string;
  url: string;
  source:
    | 'arxiv'
    | 'openalex'
    | 'crossref'
    | 'hf_papers'
    | 'google_patents'
    | 'mit_news_rss';
  publishedAt?: string;
  authors?: string;
  venueOrCode?: string;
  citations?: number;
}

export interface NodeQuerySpec {
  worldBankIndicator?: string;
  openAlexQuery?: string;
  secEdgarPhrase?: string;
  hnAlgoliaQuery?: string;
  techCrunchKeywords?: string[];
  githubQuery?: string;
  npmPackage?: string;
  wikimediaArticle?: string;
  googleTrendsKeyword?: string;
  arxivQuery?: string;
  googlePatentsQuery?: string;
  crossrefQuery?: string;
  hfPapersKeyword?: string;
  mitNewsKeywords?: string[];
}

export interface NodeRawSignals {
  wikimediaMonthly: MonthlyPoint[];
  googleTrendsScore: number;
  hnMentions30d: number;
  techCrunchMentions30d: number;
  worldBankValue: number;
  secFormDCount90d: number;
  secCapitalFrictionIndex: number;
  githubRepos: number;
  githubStarsTop10: number;
  githubActiveRatio: number;
  npmWeeklyDownloads: number;
  openAlexWorksPerYear: number;
  arxivPapers90d: number;
  patentCount: number;
  crossrefWorks: number;
  hfDailyPaperHits: number;
  mitNewsHits: number;
  labBreakthroughIndex: number;
  recentRepos?: RepoEvidence[];
  recentFilings?: FilingEvidence[];
  recentPapers?: PaperEvidence[];
  recentLinks?: EvidenceLink[];
  provenance: Record<string, SignalProvenance>;
  updatedAt: string;
}

export interface RoadRawSignals {
  trafficVolume: number;
  githubRepos: number;
  githubStarsTop10: number;
  npmWeeklyDownloads: number;
  hnMentions30d: number;
  growthPct30d: number;
  latencyRisk: number;
  recentRepos?: RepoEvidence[];
  recentLinks?: EvidenceLink[];
  provenance: Record<string, SignalProvenance>;
  updatedAt: string;
}

export interface NodeSignalOverride extends Partial<Omit<NodeRawSignals, 'provenance'>> {
  provenance?: Record<string, SignalProvenance>;
}

export interface RoadSignalOverride extends Partial<Omit<RoadRawSignals, 'provenance'>> {
  provenance?: Record<string, SignalProvenance>;
}

export interface SignalOverrideMap {
  nodes?: Record<string, NodeSignalOverride>;
  roads?: Record<string, RoadSignalOverride>;
  sources?: SourceHealthSummary[];
}

export interface ContinentDef {
  id: string;
  kind: 'continent';
  name: string;
  shortName: string;
  description: string;
  color: string;
  accentColor: string;
  regionIndex: number;
  queries: NodeQuerySpec;
  baselineSignals: NodeRawSignals;
}

export interface CountryDef {
  id: string;
  kind: 'country';
  continentId: string;
  name: string;
  shortName: string;
  description: string;
  color: string;
  queries: NodeQuerySpec;
  baselineSignals: NodeRawSignals;
}

export interface CityDef {
  id: string;
  kind: 'city';
  continentId: string;
  countryId: string;
  name: string;
  shortName: string;
  description: string;
  tags: string[];
  queries: NodeQuerySpec;
  baselineSignals: NodeRawSignals;
}

export interface RoadDef {
  id: string;
  kind: 'road';
  sourceId: string;
  targetId: string;
  name: string;
  techStack: string;
  description: string;
  isCrossCountry: boolean;
  isCrossContinent: boolean;
  queries: NodeQuerySpec;
  baselineSignals: RoadRawSignals;
}

export interface FrontierNodeDef {
  id: string;
  kind: 'frontier';
  name: string;
  shortName: string;
  description: string;
  primaryContinentId: string;
  targetDomain: string;
  baselineTrl: number;
  horizonYears: number;
  tags: string[];
  queries: NodeQuerySpec;
  baselineSignals: NodeRawSignals;
}

export interface FrontierBridgeDef {
  id: string;
  kind: 'frontier_bridge';
  frontierId: string;
  targetCityId: string;
  name: string;
  mechanism: string;
  catalystStrength: number;
  etaYears: number;
}

export interface TaxonomyDataset {
  version: string;
  generatedAt: string;
  continents: ContinentDef[];
  countries: CountryDef[];
  cities: CityDef[];
  roads: RoadDef[];
  frontierNodes: FrontierNodeDef[];
  frontierBridges: FrontierBridgeDef[];
}

export interface TrendVelocity {
  momPct: number | null;
  yoyPct: number | null;
  latestCompletePeriod: string | null;
  latestCompleteValue: number | null;
  droppedIncompletePeriods: string[];
}

export interface BottleneckBreakdown {
  demandPressure: number;
  solutionDeficit: number;
  frontierCatalyst: number;
  capitalFriction: number;
}

export type BottleneckDriver = keyof BottleneckBreakdown;

export interface BottleneckAssessment {
  score: number;
  severity: BottleneckSeverity;
  breakdown: BottleneckBreakdown;
  dominantDriver: BottleneckDriver;
  thesis: string;
}

export interface NodeScores {
  demandIndex: number;
  supplyIndex: number;
  researchVelocity: number;
  capitalActivity: number;
  momentum: number;
  trl: number;
  trlLabel: string;
  trlConfidence: number;
  bottleneck: BottleneckAssessment;
  trend: TrendVelocity;
  completeMonthlySeries: MonthlyPoint[];
}

export interface GraphNode {
  id: string;
  kind: NodeKind;
  name: string;
  shortName: string;
  description: string;
  color: string;
  accentColor: string;
  continentId: string;
  countryId?: string;
  parentId?: string;
  tags: string[];
  queries: NodeQuerySpec;
  signals: NodeRawSignals;
  scores: NodeScores;
  connectedRoadIds: string[];
  connectedFrontierIds: string[];
  horizonYears?: number;
  targetDomain?: string;
  freshness: ProvenanceStatus;
  signalCoveragePct: number;
}

export interface GraphEdge {
  id: string;
  kind: EdgeKind;
  name: string;
  description: string;
  sourceId: string;
  targetId: string;
  techStack?: string;
  mechanism?: string;
  isCrossCountry: boolean;
  isCrossContinent: boolean;
  trafficScore: number;
  trafficVolume: number;
  growthPct30d: number;
  congestionScore: number;
  catalystStrength?: number;
  etaYears?: number;
  queries?: NodeQuerySpec;
  signals?: RoadRawSignals;
  freshness: ProvenanceStatus;
}

export interface BottleneckLeaderboardEntry {
  nodeId: string;
  name: string;
  kind: NodeKind;
  continentId: string;
  continentName: string;
  countryId?: string;
  score: number;
  severity: BottleneckSeverity;
  dominantDriver: BottleneckDriver;
  thesis: string;
  trl: number;
  demandIndex: number;
  supplyIndex: number;
  frontierCatalystCount: number;
}

export interface SourceHealthSummary {
  source: SignalSourceId;
  label: string;
  status: SourceHealthStatus;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  cacheHitRate: number;
  itemsFetched: number;
  errorCount: number;
  lastError?: string;
  quotaHint?: string;
}

export interface GraphKpis {
  continentCount: number;
  countryCount: number;
  cityCount: number;
  roadCount: number;
  frontierNodeCount: number;
  frontierBridgeCount: number;
  criticalBottlenecks: number;
  highBottlenecks: number;
  avgTrlFrontier: number;
  avgBottleneckScore: number;
  liveSignalPct: number;
  totalTrafficVolume: number;
  topContinentByDemand: {
    id: string;
    name: string;
    score: number;
  };
}

export type CacheMode = 'baseline' | 'sqlite_live' | 'sqlite_warm';

export interface GraphSnapshotMeta {
  schemaVersion: string;
  taxonomyVersion: string;
  generatedAt: string;
  lastRefreshedAt: string | null;
  cacheMode: CacheMode;
  ingestionRunning: boolean;
  referenceDateIso: string;
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PolygonRegion {
  nodeId: string;
  kind: 'continent' | 'country';
  continentId: string;
  center: Vec3;
  vertices: Vec2[];
  radius: number;
  color: string;
  accentColor: string;
}

export interface NodePlacement {
  nodeId: string;
  kind: NodeKind;
  position: Vec3;
  radius: number;
  elevation: number;
  labelOffsetY: number;
  color: string;
}

export interface EdgeCurve {
  edgeId: string;
  kind: EdgeKind;
  sourceId: string;
  targetId: string;
  start: Vec3;
  control1: Vec3;
  control2: Vec3;
  end: Vec3;
  isCrossContinent: boolean;
  isCrossCountry: boolean;
}

export interface LayoutBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

export interface AtlasLayout {
  version: string;
  seed: number;
  bounds: LayoutBounds;
  continentPolygons: PolygonRegion[];
  countryPolygons: PolygonRegion[];
  nodePositions: Record<string, NodePlacement>;
  edgeCurves: Record<string, EdgeCurve>;
}

export interface GraphSnapshot {
  meta: GraphSnapshotMeta;
  nodes: GraphNode[];
  edges: GraphEdge[];
  bottlenecks: BottleneckLeaderboardEntry[];
  kpis: GraphKpis;
  sources: SourceHealthSummary[];
  layout?: AtlasLayout;
}
