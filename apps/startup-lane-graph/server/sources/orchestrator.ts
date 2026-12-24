/**
 * Priority-aware multi-source ingestion orchestrator with single-flight dedupe,
 * incremental SQLite `node_signals` merging, scored snapshot persistence in
 * `graph_snapshots`, and real-time SSE event streaming.
 */

import crypto from 'node:crypto';
import {
  API_PATHS,
  type GraphResponse,
  type IngestRefreshRequest,
  type IngestRefreshResponse,
  type IngestScope,
  type IngestSseEvent,
} from '../../src/shared/api-contract.js';
import { computeAtlasLayout } from '../../src/shared/layout.js';
import { buildScoredGraph } from '../../src/shared/scoring.js';
import { STARTUP_LANE_TAXONOMY } from '../../src/shared/taxonomy.js';
import type {
  GraphNode,
  NodeSignalOverride,
  SignalOverrideMap,
  SignalProvenance,
  SignalSourceId,
  TaxonomyDataset,
} from '../../src/shared/types.js';
import {
  countSourceCacheEntries,
  createIngestRun,
  getAllNodeSignalsAsOverrides,
  getLatestGraphSnapshot,
  getLatestIngestRun,
  mergeNodeSignalOverride,
  saveGraphSnapshot,
  updateIngestRun,
  upsertNodeSignal,
} from '../db.js';
import { rateLimiter, type SourceRateLimiter } from '../rate-limiter.js';
import {
  fetchArxivPapers,
  fetchCrossrefWorks,
  fetchGooglePatents,
  fetchHfDailyPapers,
  fetchMitNewsFeed,
  type ParsedHfDailyPapers,
  type ParsedMitNewsFeed,
} from './frontier.js';
import { fetchGithubRepoSearch, fetchNpmWeeklyDownloads } from './github.js';
import { fetchOpenAlexWorks, fetchWorldBankIndicator } from './market.js';
import {
  cacheStatusToProvenance,
  type SourceFetchDeps,
  type SourceFetchResult,
} from './shared.js';
import { fetchGoogleTrendsFeed, fetchWikimediaPageviews, type ParsedGoogleTrendsFeed } from './trends.js';
import {
  fetchHnAlgoliaStories,
  fetchSecEdgarFormD,
  fetchTechCrunchVentureFeed,
  type ParsedTechCrunchFeed,
  type SharedFeedResult,
} from './venture.js';

export interface OrchestratorAdapters {
  worldBank: (indicator: string, deps: SourceFetchDeps) => Promise<SourceFetchResult>;
  openAlex: (query: string, deps: SourceFetchDeps) => Promise<SourceFetchResult>;
  secEdgar: (phrase: string, deps: SourceFetchDeps) => Promise<SourceFetchResult>;
  hnAlgolia: (query: string, deps: SourceFetchDeps) => Promise<SourceFetchResult>;
  techCrunch: (deps: SourceFetchDeps) => Promise<SharedFeedResult<ParsedTechCrunchFeed>>;
  github: (query: string, deps: SourceFetchDeps) => Promise<SourceFetchResult>;
  npm: (pkg: string, deps: SourceFetchDeps) => Promise<SourceFetchResult>;
  wikimedia: (slug: string, deps: SourceFetchDeps) => Promise<SourceFetchResult>;
  googleTrends: (deps: SourceFetchDeps) => Promise<SharedFeedResult<ParsedGoogleTrendsFeed>>;
  arxiv: (query: string, deps: SourceFetchDeps) => Promise<SourceFetchResult>;
  googlePatents: (query: string, deps: SourceFetchDeps) => Promise<SourceFetchResult>;
  crossref: (query: string, deps: SourceFetchDeps) => Promise<SourceFetchResult>;
  hfPapers: (deps: SourceFetchDeps) => Promise<SharedFeedResult<ParsedHfDailyPapers>>;
  mitNews: (deps: SourceFetchDeps) => Promise<SharedFeedResult<ParsedMitNewsFeed>>;
}

const DEFAULT_ADAPTERS: OrchestratorAdapters = {
  worldBank: fetchWorldBankIndicator,
  openAlex: fetchOpenAlexWorks,
  secEdgar: fetchSecEdgarFormD,
  hnAlgolia: fetchHnAlgoliaStories,
  techCrunch: fetchTechCrunchVentureFeed,
  github: fetchGithubRepoSearch,
  npm: fetchNpmWeeklyDownloads,
  wikimedia: fetchWikimediaPageviews,
  googleTrends: fetchGoogleTrendsFeed,
  arxiv: fetchArxivPapers,
  googlePatents: fetchGooglePatents,
  crossref: fetchCrossrefWorks,
  hfPapers: fetchHfDailyPapers,
  mitNews: fetchMitNewsFeed,
};

interface IngestionTask {
  source: SignalSourceId;
  nodeId: string;
  label: string;
  run: (deps: SourceFetchDeps) => Promise<SourceFetchResult>;
}

interface ActiveRunState {
  jobId: string;
  scope: IngestScope;
  targetId?: string;
  startedAt: string;
  promise: Promise<void>;
  replayEvents: IngestSseEvent[];
}

export interface OrchestratorOptions {
  taxonomy?: TaxonomyDataset;
  adapters?: Partial<OrchestratorAdapters>;
  limiter?: SourceRateLimiter;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const LATEST_SNAPSHOT_ID = 'latest';
const MAX_REPLAY_EVENTS = 60;

export class IngestOrchestrator {
  private readonly taxonomy: TaxonomyDataset;
  private readonly adapters: OrchestratorAdapters;
  private readonly limiter: SourceRateLimiter;
  private readonly fetchImpl?: typeof fetch;
  private readonly now: () => number;

  private overrides: SignalOverrideMap = { nodes: {} };
  private cachedSnapshot: GraphResponse | null = null;
  private lastFullRefreshAt: string | null = null;
  private activeRun: ActiveRunState | null = null;
  private readonly listeners = new Set<(event: IngestSseEvent) => void>();

  constructor(options: OrchestratorOptions = {}) {
    this.taxonomy = options.taxonomy ?? STARTUP_LANE_TAXONOMY;
    this.adapters = { ...DEFAULT_ADAPTERS, ...(options.adapters ?? {}) };
    this.limiter = options.limiter ?? rateLimiter;
    this.fetchImpl = options.fetchImpl;
    this.now = options.now ?? Date.now;
  }

  /**
   * Loads the latest persisted snapshot from SQLite if present, or computes
   * and persists the initial baseline + persisted node_signals snapshot.
   */
  loadInitialSnapshot(): GraphResponse {
    const existingOverrides = getAllNodeSignalsAsOverrides();
    this.overrides = existingOverrides;
    const latestRun = getLatestIngestRun();
    if (latestRun?.status === 'completed' && latestRun.finishedAt) {
      this.lastFullRefreshAt = latestRun.finishedAt;
    }

    const warmRecord = getLatestGraphSnapshot();
    if (warmRecord && warmRecord.snapshot.meta.taxonomyVersion === this.taxonomy.version) {
      const hydrated: GraphResponse = {
        ...warmRecord.snapshot,
        meta: {
          ...warmRecord.snapshot.meta,
          cacheMode:
            warmRecord.snapshot.meta.cacheMode === 'baseline'
              ? 'sqlite_warm'
              : warmRecord.snapshot.meta.cacheMode,
          ingestionRunning: this.isRunning(),
        },
        sources: this.limiter.getAllSummaries(),
      };
      this.cachedSnapshot = hydrated;
      return hydrated;
    }

    const hasPersistedSignals = Object.keys(existingOverrides.nodes ?? {}).length > 0;
    const snapshot = this.rebuildSnapshot(
      hasPersistedSignals ? 'sqlite_warm' : 'baseline',
      true
    );
    return snapshot;
  }

  getSnapshot(): GraphResponse {
    if (!this.cachedSnapshot) {
      return this.loadInitialSnapshot();
    }
    if (this.cachedSnapshot.meta.ingestionRunning !== this.isRunning()) {
      this.cachedSnapshot = {
        ...this.cachedSnapshot,
        meta: {
          ...this.cachedSnapshot.meta,
          ingestionRunning: this.isRunning(),
        },
      };
    }
    return this.cachedSnapshot;
  }

  isRunning(): boolean {
    return this.activeRun !== null;
  }

  getActiveJobId(): string | null {
    return this.activeRun?.jobId ?? null;
  }

  getLastRefreshAt(): string | null {
    return this.lastFullRefreshAt;
  }

  getSourcesStatus() {
    const snap = this.getSnapshot();
    let totalLiveSignals = 0;
    let totalBaselineSignals = 0;
    for (const node of snap.nodes) {
      for (const prov of Object.values(node.signals.provenance)) {
        if (prov.status === 'live' || prov.status === 'cached') {
          totalLiveSignals += 1;
        } else {
          totalBaselineSignals += 1;
        }
      }
    }

    return {
      sources: this.limiter.getAllSummaries(),
      totalLiveSignals,
      totalBaselineSignals,
      cacheEntries: countSourceCacheEntries(),
      ingestionRunning: this.isRunning(),
      activeJobId: this.getActiveJobId(),
      lastFullRefreshAt: this.lastFullRefreshAt,
      generatedAt: new Date(this.now()).toISOString(),
    };
  }

  hasNode(nodeId: string): boolean {
    return this.getSnapshot().nodes.some((n) => n.id === nodeId);
  }

  hasContinent(continentId: string): boolean {
    return this.taxonomy.continents.some((c) => c.id === continentId);
  }

  subscribe(listener: (event: IngestSseEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getReplayEvents(): IngestSseEvent[] {
    if (!this.activeRun) return [];
    return [...this.activeRun.replayEvents];
  }

  private emit(event: IngestSseEvent): void {
    if (this.activeRun && event.type !== 'heartbeat') {
      this.activeRun.replayEvents.push(event);
      if (this.activeRun.replayEvents.length > MAX_REPLAY_EVENTS) {
        this.activeRun.replayEvents.splice(
          0,
          this.activeRun.replayEvents.length - MAX_REPLAY_EVENTS
        );
      }
    }
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors so ingestion never aborts
      }
    }
  }

  private rebuildSnapshot(
    cacheMode: 'baseline' | 'sqlite_live' | 'sqlite_warm',
    persist = true
  ): GraphResponse {
    const nowIso = new Date(this.now()).toISOString();
    const scored = buildScoredGraph(
      this.taxonomy,
      {
        ...this.overrides,
        sources: this.limiter.getAllSummaries(),
      },
      {
        referenceDateIso: nowIso,
        lastRefreshedAt: this.lastFullRefreshAt,
        cacheMode,
        ingestionRunning: this.isRunning(),
      }
    );
    const fullSnapshot: GraphResponse = {
      ...scored,
      layout: computeAtlasLayout(scored),
    };
    this.cachedSnapshot = fullSnapshot;
    if (persist) {
      saveGraphSnapshot(LATEST_SNAPSHOT_ID, fullSnapshot, nowIso);
    }
    return fullSnapshot;
  }

  private applyNodeSignal(
    nodeId: string,
    sourceId: SignalSourceId,
    payload: NodeSignalOverride,
    provenance: SignalProvenance,
    updatedAt: string
  ): GraphNode | undefined {
    upsertNodeSignal(nodeId, sourceId, payload, provenance, updatedAt);
    const nodeOverrides = this.overrides.nodes ?? {};
    nodeOverrides[nodeId] = mergeNodeSignalOverride(
      nodeOverrides[nodeId],
      payload,
      sourceId,
      provenance,
      updatedAt
    );
    this.overrides.nodes = nodeOverrides;

    const snap = this.rebuildSnapshot('sqlite_live', false);
    return snap.nodes.find((n) => n.id === nodeId);
  }

  private findNodeById(id: string): GraphNode | undefined {
    return this.getSnapshot().nodes.find((n) => n.id === id);
  }

  private nodeKeywords(node: GraphNode): string[] {
    const base = [
      node.shortName,
      ...node.tags,
      ...(node.queries.techCrunchKeywords ?? []),
      ...(node.queries.mitNewsKeywords ?? []),
      ...(node.queries.hfPapersKeyword ? [node.queries.hfPapersKeyword] : []),
      ...(node.queries.googleTrendsKeyword ? [node.queries.googleTrendsKeyword] : []),
    ];
    return [...new Set(base.map((s) => s.trim()).filter((s) => s.length >= 2))];
  }

  private buildTasksForNode(
    node: GraphNode,
    options: { includeGithub?: boolean; includeWorldBank?: boolean } = {}
  ): IngestionTask[] {
    const tasks: IngestionTask[] = [];
    const q = node.queries;

    if (options.includeWorldBank && q.worldBankIndicator) {
      const code = q.worldBankIndicator;
      tasks.push({
        source: 'world_bank',
        nodeId: node.id,
        label: `World Bank ${code}`,
        run: (deps) => this.adapters.worldBank(code, deps),
      });
    }
    if (q.openAlexQuery) {
      const query = q.openAlexQuery;
      tasks.push({
        source: 'openalex',
        nodeId: node.id,
        label: `OpenAlex "${query}"`,
        run: (deps) => this.adapters.openAlex(query, deps),
      });
    }
    if (q.secEdgarPhrase) {
      const phrase = q.secEdgarPhrase;
      tasks.push({
        source: 'sec_edgar',
        nodeId: node.id,
        label: `SEC Form D "${phrase}"`,
        run: (deps) => this.adapters.secEdgar(phrase, deps),
      });
    }
    if (q.hnAlgoliaQuery) {
      const query = q.hnAlgoliaQuery;
      tasks.push({
        source: 'hn_algolia',
        nodeId: node.id,
        label: `HN "${query}"`,
        run: (deps) => this.adapters.hnAlgolia(query, deps),
      });
    }
    if (options.includeGithub && q.githubQuery) {
      const query = q.githubQuery;
      tasks.push({
        source: 'github',
        nodeId: node.id,
        label: `GitHub "${query}"`,
        run: (deps) => this.adapters.github(query, deps),
      });
    }
    if (q.npmPackage) {
      const pkg = q.npmPackage;
      tasks.push({
        source: 'npm',
        nodeId: node.id,
        label: `npm ${pkg}`,
        run: (deps) => this.adapters.npm(pkg, deps),
      });
    }
    if (q.wikimediaArticle) {
      const slug = q.wikimediaArticle;
      tasks.push({
        source: 'wikimedia',
        nodeId: node.id,
        label: `Wikimedia ${slug}`,
        run: (deps) => this.adapters.wikimedia(slug, deps),
      });
    }
    if (q.arxivQuery) {
      const query = q.arxivQuery;
      tasks.push({
        source: 'arxiv',
        nodeId: node.id,
        label: `arXiv ${node.shortName}`,
        run: (deps) => this.adapters.arxiv(query, deps),
      });
    }
    if (q.googlePatentsQuery) {
      const query = q.googlePatentsQuery;
      tasks.push({
        source: 'google_patents',
        nodeId: node.id,
        label: `Patents "${node.shortName}"`,
        run: (deps) => this.adapters.googlePatents(query, deps),
      });
    }
    if (q.crossrefQuery) {
      const query = q.crossrefQuery;
      tasks.push({
        source: 'crossref',
        nodeId: node.id,
        label: `Crossref "${node.shortName}"`,
        run: (deps) => this.adapters.crossref(query, deps),
      });
    }

    return tasks;
  }

  private buildQuickPlan(): { tasks: IngestionTask[]; feedTargetIds: string[] } {
    const tasks: IngestionTask[] = [];
    const pick = (id: string) => this.findNodeById(id);

    const addTask = (
      nodeId: string,
      source: SignalSourceId,
      label: string,
      run: (deps: SourceFetchDeps) => Promise<SourceFetchResult>
    ) => {
      if (pick(nodeId)) {
        tasks.push({ source, nodeId, label, run });
      }
    };

    // Market (World Bank + OpenAlex)
    for (const id of ['cont-ai', 'cont-health']) {
      const node = pick(id);
      const code = node?.queries.worldBankIndicator;
      if (code) {
        addTask(id, 'world_bank', `World Bank ${code}`, (d) =>
          this.adapters.worldBank(code, d)
        );
      }
    }
    for (const id of ['cont-ai', 'city-agent-ops']) {
      const node = pick(id);
      const q = node?.queries.openAlexQuery;
      if (q) {
        addTask(id, 'openalex', `OpenAlex ${node.shortName}`, (d) =>
          this.adapters.openAlex(q, d)
        );
      }
    }

    // Venture (SEC EDGAR + HN Algolia)
    for (const id of ['city-agent-ops', 'city-long-context']) {
      const node = pick(id);
      const phrase = node?.queries.secEdgarPhrase;
      if (phrase) {
        addTask(id, 'sec_edgar', `SEC Form D ${node.shortName}`, (d) =>
          this.adapters.secEdgar(phrase, d)
        );
      }
    }
    for (const id of ['city-agent-ops', 'front-world-models']) {
      const node = pick(id);
      const q = node?.queries.hnAlgoliaQuery;
      if (q) {
        addTask(id, 'hn_algolia', `HN ${node.shortName}`, (d) =>
          this.adapters.hnAlgolia(q, d)
        );
      }
    }

    // Engineering (strictly 2 GitHub unauth queries + 3 npm packages)
    for (const id of ['city-agent-ops', 'front-world-models']) {
      const node = pick(id);
      const q = node?.queries.githubQuery;
      if (q) {
        addTask(id, 'github', `GitHub ${node.shortName}`, (d) =>
          this.adapters.github(q, d)
        );
      }
    }
    for (const id of ['city-agent-ops', 'city-multimodal-align', 'city-webgpu-atlases']) {
      const node = pick(id);
      const pkg = node?.queries.npmPackage;
      if (pkg) {
        addTask(id, 'npm', `npm ${pkg}`, (d) => this.adapters.npm(pkg, d));
      }
    }

    // Trends (Wikimedia monthly raw series)
    for (const id of ['cont-ai', 'city-agent-ops', 'front-world-models']) {
      const node = pick(id);
      const slug = node?.queries.wikimediaArticle;
      if (slug) {
        addTask(id, 'wikimedia', `Wikimedia ${slug}`, (d) =>
          this.adapters.wikimedia(slug, d)
        );
      }
    }

    // Frontier (arXiv + Google Patents + Crossref)
    for (const id of ['front-world-models', 'front-fault-tol-qec']) {
      const node = pick(id);
      const q = node?.queries.arxivQuery;
      if (q) {
        addTask(id, 'arxiv', `arXiv ${node.shortName}`, (d) =>
          this.adapters.arxiv(q, d)
        );
      }
    }
    const solidState = pick('front-solid-state-elec');
    if (solidState?.queries.googlePatentsQuery) {
      const q = solidState.queries.googlePatentsQuery;
      addTask('front-solid-state-elec', 'google_patents', `Patents ${solidState.shortName}`, (d) =>
        this.adapters.googlePatents(q, d)
      );
    }
    for (const id of ['front-world-models', 'front-formal-verif-ai']) {
      const node = pick(id);
      const q = node?.queries.crossrefQuery;
      if (q) {
        addTask(id, 'crossref', `Crossref ${node.shortName}`, (d) =>
          this.adapters.crossref(q, d)
        );
      }
    }

    const feedTargetIds = [
      'cont-ai',
      'cont-health',
      'city-agent-ops',
      'city-prompt-firewall',
      'front-world-models',
      'front-fault-tol-qec',
      'front-solid-state-elec',
      'front-formal-verif-ai',
    ].filter((id) => Boolean(pick(id)));

    return { tasks, feedTargetIds };
  }

  private buildPlan(
    scope: IngestScope,
    targetId?: string
  ): { tasks: IngestionTask[]; feedTargetIds: string[] } {
    const snap = this.getSnapshot();

    if (scope === 'quick') {
      return this.buildQuickPlan();
    }

    if (scope === 'node' && targetId) {
      const node = this.findNodeById(targetId);
      if (!node) return { tasks: [], feedTargetIds: [] };
      return {
        tasks: this.buildTasksForNode(node, {
          includeGithub: true,
          includeWorldBank: true,
        }),
        feedTargetIds: [node.id],
      };
    }

    if (scope === 'frontier') {
      const nodes = targetId
        ? snap.nodes.filter((n) => n.id === targetId && n.kind === 'frontier')
        : snap.nodes.filter((n) => n.kind === 'frontier');
      const tasks: IngestionTask[] = [];
      nodes.forEach((node, idx) => {
        tasks.push(
          ...this.buildTasksForNode(node, {
            includeGithub: idx < (process.env.GITHUB_TOKEN?.trim() ? 8 : 2),
            includeWorldBank: false,
          })
        );
      });
      return { tasks, feedTargetIds: nodes.map((n) => n.id) };
    }

    if (scope === 'continent' && targetId) {
      const nodes = snap.nodes.filter((n) => n.continentId === targetId);
      const tasks: IngestionTask[] = [];
      let githubBudget = process.env.GITHUB_TOKEN?.trim() ? 8 : 2;
      for (const node of nodes) {
        const allowGh = githubBudget > 0 && Boolean(node.queries.githubQuery);
        if (allowGh) githubBudget -= 1;
        tasks.push(
          ...this.buildTasksForNode(node, {
            includeGithub: allowGh,
            includeWorldBank: node.kind === 'continent',
          })
        );
      }
      return { tasks, feedTargetIds: nodes.map((n) => n.id) };
    }

    // scope === 'all': prioritized across continents, top bottleneck cities, and frontier nodes
    const continents = snap.nodes.filter((n) => n.kind === 'continent');
    const topCities = [...snap.nodes]
      .filter((n) => n.kind === 'city')
      .sort((a, b) => b.scores.bottleneck.score - a.scores.bottleneck.score)
      .slice(0, 12);
    const frontier = snap.nodes.filter((n) => n.kind === 'frontier').slice(0, 8);
    const selected = [...continents, ...topCities, ...frontier];

    const tasks: IngestionTask[] = [];
    let githubBudget = process.env.GITHUB_TOKEN?.trim() ? 10 : 2;
    for (const node of selected) {
      const allowGh = githubBudget > 0 && Boolean(node.queries.githubQuery);
      if (allowGh) githubBudget -= 1;
      tasks.push(
        ...this.buildTasksForNode(node, {
          includeGithub: allowGh,
          includeWorldBank: node.kind === 'continent',
        })
      );
    }
    return { tasks, feedTargetIds: selected.map((n) => n.id) };
  }

  startRefresh(request: IngestRefreshRequest): IngestRefreshResponse {
    if (this.activeRun) {
      return {
        accepted: true,
        jobId: this.activeRun.jobId,
        scope: this.activeRun.scope,
        targetId: this.activeRun.targetId,
        deduplicated: true,
        status: 'already_running',
        streamUrl: API_PATHS.ingestStream,
        message: `Ingestion job ${this.activeRun.jobId} is already running (${this.activeRun.scope}).`,
      };
    }

    const jobId = `ing-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const startedAt = new Date(this.now()).toISOString();
    const { tasks, feedTargetIds } = this.buildPlan(request.scope, request.targetId);
    const sharedFeedCount = feedTargetIds.length > 0 ? 4 : 0;
    const totalTasks = tasks.length + sharedFeedCount;

    createIngestRun({
      runId: jobId,
      scope: request.scope,
      targetId: request.targetId ?? null,
      status: 'running',
      summary: { totalTasks, completedTasks: 0, updatedNodes: 0, cacheHits: 0, errors: 0 },
      startedAt,
    });

    const state: ActiveRunState = {
      jobId,
      scope: request.scope,
      targetId: request.targetId,
      startedAt,
      promise: Promise.resolve(),
      replayEvents: [],
    };
    this.activeRun = state;

    this.emit({
      type: 'job_started',
      jobId,
      scope: request.scope,
      targetId: request.targetId,
      totalTasks,
      startedAt,
    });

    const runDeps: SourceFetchDeps = {
      fetchImpl: this.fetchImpl,
      limiter: this.limiter,
      now: this.now,
      force: request.force,
    };

    state.promise = this.executeRun(state, tasks, feedTargetIds, totalTasks, runDeps);

    return {
      accepted: true,
      jobId,
      scope: request.scope,
      targetId: request.targetId,
      deduplicated: false,
      status: 'started',
      streamUrl: API_PATHS.ingestStream,
      message: `Started ${request.scope} ingestion job ${jobId} with ${totalTasks} tasks.`,
    };
  }

  /**
   * Awaits the currently active ingestion run (useful for deterministic tests).
   */
  async waitForActiveRun(): Promise<void> {
    if (this.activeRun) {
      await this.activeRun.promise;
    }
  }

  private async executeRun(
    state: ActiveRunState,
    tasks: IngestionTask[],
    feedTargetIds: string[],
    totalTasks: number,
    deps: SourceFetchDeps
  ): Promise<void> {
    const startMs = this.now();
    let completed = 0;
    let cacheHits = 0;
    let errors = 0;
    const updatedNodeIds = new Set<string>();

    const recordProgress = (
      source: SignalSourceId,
      status: 'ok' | 'cached' | 'rate_limited' | 'error',
      message: string,
      elapsedMs: number,
      entityId?: string
    ) => {
      completed += 1;
      this.emit({
        type: 'source_progress',
        jobId: state.jobId,
        source,
        completed,
        total: totalTasks,
        status,
        message,
        elapsedMs,
        entityId,
      });
    };

    try {
      const feedJobs: Array<Promise<void>> = [];

      if (feedTargetIds.length > 0) {
        const applySharedFeed = <T>(
          source: SignalSourceId,
          label: string,
          fetcher: () => Promise<SharedFeedResult<T>>,
          matcher: (
            feed: SharedFeedResult<T>,
            node: GraphNode
          ) => { payload: NodeSignalOverride; note: string } | null
        ) => {
          const t0 = this.now();
          feedJobs.push(
            fetcher()
              .then((feed) => {
                if (feed.cacheHit) cacheHits += 1;
                let matchedNodes = 0;
                for (const nodeId of feedTargetIds) {
                  const node = this.findNodeById(nodeId);
                  if (!node) continue;
                  const match = matcher(feed, node);
                  if (!match) continue;
                  matchedNodes += 1;
                  const provenance: SignalProvenance = {
                    source,
                    status: cacheStatusToProvenance(feed.cacheStatus),
                    fetchedAt: feed.fetchedAt,
                    url: feed.url,
                    etag: feed.etag ?? undefined,
                    note: match.note,
                  };
                  const updated = this.applyNodeSignal(
                    nodeId,
                    source,
                    match.payload,
                    provenance,
                    feed.fetchedAt
                  );
                  if (updated) {
                    updatedNodeIds.add(nodeId);
                    this.emit({
                      type: 'node_updated',
                      jobId: state.jobId,
                      nodeId,
                      bottleneckScore: updated.scores.bottleneck.score,
                      trl: updated.scores.trl,
                      freshness: updated.freshness,
                      source,
                    });
                  }
                }
                recordProgress(
                  source,
                  feed.cacheHit ? 'cached' : 'ok',
                  `${label}: matched ${matchedNodes} nodes`,
                  Math.max(0, this.now() - t0)
                );
              })
              .catch((err: unknown) => {
                errors += 1;
                const msg = err instanceof Error ? err.message : String(err);
                recordProgress(
                  source,
                  msg.includes('429') ? 'rate_limited' : 'error',
                  `${label} failed: ${msg}`,
                  Math.max(0, this.now() - t0)
                );
              })
          );
        };

        applySharedFeed(
          'techcrunch_rss',
          'TechCrunch Venture RSS',
          () => this.adapters.techCrunch(deps),
          (feed, node) => {
            const links = feed.parsed.matchedLinks(this.nodeKeywords(node));
            if (links.length === 0 && node.kind !== 'continent') return null;
            return {
              payload: {
                techCrunchMentions30d: Math.max(links.length * 3, node.signals.techCrunchMentions30d),
                recentLinks: links,
              },
              note: `${links.length} matching TechCrunch articles`,
            };
          }
        );

        applySharedFeed(
          'google_trends',
          'Google Trends RSS',
          () => this.adapters.googleTrends(deps),
          (feed, node) => {
            const links = feed.parsed.matchedLinks(this.nodeKeywords(node));
            if (links.length === 0 && node.kind !== 'continent') return null;
            return {
              payload: {
                ...(links.length > 0
                  ? {
                      googleTrendsScore: Math.min(
                        100,
                        Math.max(node.signals.googleTrendsScore, 60 + links.length * 10)
                      ),
                    }
                  : {}),
                recentLinks: links,
              },
              note: `${links.length} matching Google Trends entries`,
            };
          }
        );

        applySharedFeed(
          'hf_papers',
          'Hugging Face Daily Papers',
          () => this.adapters.hfPapers(deps),
          (feed, node) => {
            const match = feed.parsed.matchKeywords(this.nodeKeywords(node));
            if (match.hits === 0 && node.kind !== 'frontier' && node.id !== 'cont-ai') {
              return null;
            }
            return {
              payload: {
                hfDailyPaperHits: Math.max(match.hits, 0),
                recentPapers: match.papers,
                recentLinks: match.links,
              },
              note: `${match.hits} matching HF Daily Papers`,
            };
          }
        );

        applySharedFeed(
          'mit_news_rss',
          'MIT News AI RSS',
          () => this.adapters.mitNews(deps),
          (feed, node) => {
            const match = feed.parsed.matchKeywords(this.nodeKeywords(node));
            if (match.hits === 0 && node.id !== 'cont-ai') return null;
            return {
              payload: {
                mitNewsHits: match.hits,
                recentPapers: match.papers,
                recentLinks: match.links,
              },
              note: `${match.hits} matching MIT News items`,
            };
          }
        );
      }

      const taskJobs = tasks.map(async (task) => {
        const t0 = this.now();
        try {
          const result = await task.run(deps);
          if (result.cacheHit) cacheHits += 1;
          const updated = this.applyNodeSignal(
            task.nodeId,
            result.source,
            result.payload,
            result.provenance,
            result.provenance.fetchedAt
          );
          if (updated) {
            updatedNodeIds.add(task.nodeId);
            this.emit({
              type: 'node_updated',
              jobId: state.jobId,
              nodeId: task.nodeId,
              bottleneckScore: updated.scores.bottleneck.score,
              trl: updated.scores.trl,
              freshness: updated.freshness,
              source: result.source,
            });
          }
          recordProgress(
            result.source,
            result.cacheHit ? 'cached' : 'ok',
            `${task.label}: ${result.provenance.note ?? 'updated'}`,
            Math.max(0, this.now() - t0),
            task.nodeId
          );
        } catch (err: unknown) {
          errors += 1;
          const msg = err instanceof Error ? err.message : String(err);
          recordProgress(
            task.source,
            msg.includes('429') ? 'rate_limited' : 'error',
            `${task.label} failed: ${msg}`,
            Math.max(0, this.now() - t0),
            task.nodeId
          );
        }
      });

      await Promise.allSettled([...feedJobs, ...taskJobs]);

      const durationMs = Math.max(0, this.now() - startMs);
      const finishedAt = new Date(this.now()).toISOString();
      this.lastFullRefreshAt = finishedAt;

      const finalSnapshot = this.rebuildSnapshot('sqlite_live', false);
      // Mark ingestionRunning false before persisting final snapshot
      this.activeRun = null;
      const persistedSnapshot: GraphResponse = {
        ...finalSnapshot,
        meta: {
          ...finalSnapshot.meta,
          lastRefreshedAt: finishedAt,
          ingestionRunning: false,
        },
        sources: this.limiter.getAllSummaries(),
      };
      this.cachedSnapshot = persistedSnapshot;
      saveGraphSnapshot(LATEST_SNAPSHOT_ID, persistedSnapshot, finishedAt);

      updateIngestRun(state.jobId, {
        status: 'completed',
        finishedAt,
        summary: {
          totalTasks,
          completedTasks: completed,
          updatedNodes: updatedNodeIds.size,
          cacheHits,
          errors,
          durationMs,
        },
      });

      this.emit({
        type: 'job_completed',
        jobId: state.jobId,
        scope: state.scope,
        durationMs,
        updatedNodes: updatedNodeIds.size,
        cacheHits,
        errors,
        snapshotUpdatedAt: finishedAt,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const finishedAt = new Date(this.now()).toISOString();
      this.activeRun = null;
      updateIngestRun(state.jobId, {
        status: 'failed',
        finishedAt,
        summary: {
          totalTasks,
          completedTasks: completed,
          updatedNodes: updatedNodeIds.size,
          cacheHits,
          errors: errors + 1,
          durationMs: Math.max(0, this.now() - startMs),
          message: msg,
        },
      });
      this.emit({
        type: 'job_error',
        jobId: state.jobId,
        message: msg,
        recoverable: true,
      });
    }
  }
}

export const orchestrator = new IngestOrchestrator();
