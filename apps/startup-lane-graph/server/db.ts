/**
 * SQLite WAL persistence layer for @cmp/startup-lane-graph using Node 22+
 * built-in `node:sqlite` via `createRequire(import.meta.url)` (zero runtime deps).
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type {
  EvidenceLink,
  FilingEvidence,
  NodeSignalOverride,
  PaperEvidence,
  RepoEvidence,
  SignalOverrideMap,
  SignalProvenance,
  SignalSourceId,
} from '../src/shared/types.js';
import type { GraphResponse, IngestScope } from '../src/shared/api-contract.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
type DatabaseSync = DatabaseSyncType;

const DEFAULT_DB_PATH = fileURLToPath(
  new URL('../.data/startup-lane.sqlite', import.meta.url)
);

export interface SourceCacheRecord {
  url: string;
  etag: string | null;
  lastModified: string | null;
  body: string;
  contentHash: string | null;
  fetchedAt: string;
  expiresAt: string;
}

export interface SaveSourceCacheInput {
  url: string;
  etag?: string | null;
  lastModified?: string | null;
  body: string;
  contentHash?: string | null;
  fetchedAt: string;
  expiresAt: string;
}

export interface NodeSignalRecord {
  nodeId: string;
  sourceId: SignalSourceId;
  payload: NodeSignalOverride;
  provenance: SignalProvenance;
  updatedAt: string;
}

export interface GraphSnapshotRecord {
  id: string;
  snapshot: GraphResponse;
  generatedAt: string;
}

export type IngestRunStatus = 'running' | 'completed' | 'failed';

export interface IngestRunSummary {
  totalTasks?: number;
  completedTasks?: number;
  updatedNodes?: number;
  cacheHits?: number;
  errors?: number;
  durationMs?: number;
  message?: string;
}

export interface IngestRunRecord {
  runId: string;
  scope: IngestScope;
  targetId: string | null;
  status: IngestRunStatus;
  summary: IngestRunSummary;
  startedAt: string;
  finishedAt: string | null;
}

let dbInstance: DatabaseSync | null = null;
let activeDbPath: string | null = null;

function resolveDefaultDbPath(): string {
  if (process.env.SLG_DB_PATH && process.env.SLG_DB_PATH.trim().length > 0) {
    return process.env.SLG_DB_PATH.trim();
  }
  if (process.env.VITEST) {
    return ':memory:';
  }
  return DEFAULT_DB_PATH;
}

function ensureSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS source_cache (
      url TEXT PRIMARY KEY,
      etag TEXT,
      last_modified TEXT,
      body_json TEXT NOT NULL,
      content_hash TEXT,
      fetched_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS node_signals (
      node_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      provenance_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (node_id, source_id)
    );

    CREATE TABLE IF NOT EXISTS graph_snapshots (
      id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      generated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ingest_runs (
      run_id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      target_id TEXT,
      status TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );
  `);
}

export function initDb(dbPath: string = resolveDefaultDbPath()): DatabaseSync {
  if (dbInstance && activeDbPath === dbPath) {
    return dbInstance;
  }
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    activeDbPath = null;
  }

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  ensureSchema(db);

  dbInstance = db;
  activeDbPath = dbPath;
  return db;
}

function getDb(): DatabaseSync {
  if (!dbInstance) {
    return initDb();
  }
  return dbInstance;
}

export function getActiveDbPath(): string | null {
  return activeDbPath;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    activeDbPath = null;
  }
}

export function checkDbReady(): boolean {
  try {
    const db = getDb();
    const row = db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
    return row?.ok === 1;
  } catch {
    return false;
  }
}

function unwrapCachedBody(bodyJson: string): string {
  try {
    const parsed: unknown = JSON.parse(bodyJson);
    if (typeof parsed === 'string') {
      return parsed;
    }
    return bodyJson;
  } catch {
    return bodyJson;
  }
}

export function getSourceCache(url: string): SourceCacheRecord | undefined {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT url, etag, last_modified, body_json, content_hash, fetched_at, expires_at
       FROM source_cache
       WHERE url = ?`
    )
    .get(url) as
    | {
        url: string;
        etag: string | null;
        last_modified: string | null;
        body_json: string;
        content_hash: string | null;
        fetched_at: string;
        expires_at: string;
      }
    | undefined;

  if (!row) {
    return undefined;
  }

  return {
    url: row.url,
    etag: row.etag,
    lastModified: row.last_modified,
    body: unwrapCachedBody(row.body_json),
    contentHash: row.content_hash,
    fetchedAt: row.fetched_at,
    expiresAt: row.expires_at,
  };
}

export function saveSourceCache(entry: SaveSourceCacheInput): void {
  const db = getDb();
  const bodyJson = JSON.stringify(entry.body);
  db.prepare(
    `INSERT INTO source_cache (
       url, etag, last_modified, body_json, content_hash, fetched_at, expires_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(url) DO UPDATE SET
       etag = excluded.etag,
       last_modified = excluded.last_modified,
       body_json = excluded.body_json,
       content_hash = excluded.content_hash,
       fetched_at = excluded.fetched_at,
       expires_at = excluded.expires_at`
  ).run(
    entry.url,
    entry.etag ?? null,
    entry.lastModified ?? null,
    bodyJson,
    entry.contentHash ?? null,
    entry.fetchedAt,
    entry.expiresAt
  );
}

export function countSourceCacheEntries(): number {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM source_cache').get() as
    | { cnt?: number }
    | undefined;
  return Number(row?.cnt ?? 0);
}

export function upsertNodeSignal(
  nodeId: string,
  sourceId: SignalSourceId,
  payload: NodeSignalOverride,
  provenance: SignalProvenance,
  updatedAt: string = new Date().toISOString()
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO node_signals (node_id, source_id, payload_json, provenance_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(node_id, source_id) DO UPDATE SET
       payload_json = excluded.payload_json,
       provenance_json = excluded.provenance_json,
       updated_at = excluded.updated_at`
  ).run(
    nodeId,
    sourceId,
    JSON.stringify(payload),
    JSON.stringify(provenance),
    updatedAt
  );
}

export function getNodeSignals(nodeId?: string): NodeSignalRecord[] {
  const db = getDb();
  const rows = (
    nodeId
      ? db
          .prepare(
            `SELECT node_id, source_id, payload_json, provenance_json, updated_at
             FROM node_signals
             WHERE node_id = ?
             ORDER BY updated_at ASC`
          )
          .all(nodeId)
      : db
          .prepare(
            `SELECT node_id, source_id, payload_json, provenance_json, updated_at
             FROM node_signals
             ORDER BY updated_at ASC`
          )
          .all()
  ) as Array<{
    node_id: string;
    source_id: string;
    payload_json: string;
    provenance_json: string;
    updated_at: string;
  }>;

  return rows.map((row) => ({
    nodeId: row.node_id,
    sourceId: row.source_id as SignalSourceId,
    payload: JSON.parse(row.payload_json) as NodeSignalOverride,
    provenance: JSON.parse(row.provenance_json) as SignalProvenance,
    updatedAt: row.updated_at,
  }));
}

function sourceBucketKey(sourceId: SignalSourceId): string | null {
  switch (sourceId) {
    case 'world_bank':
      return 'macro';
    case 'sec_edgar':
    case 'techcrunch_rss':
      return 'capital';
    case 'github':
    case 'npm':
      return 'engineering';
    case 'wikimedia':
    case 'google_trends':
    case 'hn_algolia':
      return 'attention';
    case 'openalex':
    case 'arxiv':
    case 'google_patents':
    case 'crossref':
    case 'hf_papers':
    case 'mit_news_rss':
      return 'research';
    case 'baseline':
      return null;
  }
}

function dedupeByKey<T>(items: T[], keyOf: (item: T) => string, limit: number): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

export function mergeNodeSignalOverride(
  existing: NodeSignalOverride | undefined,
  incoming: NodeSignalOverride,
  sourceId: SignalSourceId,
  provenance: SignalProvenance,
  updatedAt: string
): NodeSignalOverride {
  const mergedProvenance: Record<string, SignalProvenance> = {
    ...(existing?.provenance ?? {}),
    ...(incoming.provenance ?? {}),
    [sourceId]: provenance,
  };
  const bucket = sourceBucketKey(sourceId);
  if (bucket) {
    mergedProvenance[bucket] = provenance;
  }

  const repos: RepoEvidence[] | undefined =
    incoming.recentRepos || existing?.recentRepos
      ? dedupeByKey(
          [...(incoming.recentRepos ?? []), ...(existing?.recentRepos ?? [])],
          (r) => r.url || r.fullName,
          12
        )
      : undefined;

  const filings: FilingEvidence[] | undefined =
    incoming.recentFilings || existing?.recentFilings
      ? dedupeByKey(
          [...(incoming.recentFilings ?? []), ...(existing?.recentFilings ?? [])],
          (f) => f.url || `${f.entityName}:${f.filedAt}`,
          12
        )
      : undefined;

  const papers: PaperEvidence[] | undefined =
    incoming.recentPapers || existing?.recentPapers
      ? dedupeByKey(
          [...(incoming.recentPapers ?? []), ...(existing?.recentPapers ?? [])],
          (p) => p.url || p.title,
          16
        )
      : undefined;

  const links: EvidenceLink[] | undefined =
    incoming.recentLinks || existing?.recentLinks
      ? dedupeByKey(
          [...(incoming.recentLinks ?? []), ...(existing?.recentLinks ?? [])],
          (l) => l.url || `${l.source}:${l.title}`,
          24
        )
      : undefined;

  return {
    ...(existing ?? {}),
    ...incoming,
    wikimediaMonthly: incoming.wikimediaMonthly ?? existing?.wikimediaMonthly,
    recentRepos: repos,
    recentFilings: filings,
    recentPapers: papers,
    recentLinks: links,
    provenance: mergedProvenance,
    updatedAt,
  };
}

export function getAllNodeSignalsAsOverrides(): SignalOverrideMap {
  const records = getNodeSignals();
  const nodes: Record<string, NodeSignalOverride> = {};

  for (const record of records) {
    nodes[record.nodeId] = mergeNodeSignalOverride(
      nodes[record.nodeId],
      record.payload,
      record.sourceId,
      record.provenance,
      record.updatedAt
    );
  }

  return { nodes };
}

export function saveGraphSnapshot(
  id: string,
  snapshot: GraphResponse,
  generatedAt: string = snapshot.meta.generatedAt
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO graph_snapshots (id, payload_json, generated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       payload_json = excluded.payload_json,
       generated_at = excluded.generated_at`
  ).run(id, JSON.stringify(snapshot), generatedAt);
}

export function getGraphSnapshotById(id: string): GraphSnapshotRecord | undefined {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, payload_json, generated_at
       FROM graph_snapshots
       WHERE id = ?`
    )
    .get(id) as
    | {
        id: string;
        payload_json: string;
        generated_at: string;
      }
    | undefined;

  if (!row) {
    return undefined;
  }

  return {
    id: row.id,
    snapshot: JSON.parse(row.payload_json) as GraphResponse,
    generatedAt: row.generated_at,
  };
}

export function getLatestGraphSnapshot(): GraphSnapshotRecord | undefined {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, payload_json, generated_at
       FROM graph_snapshots
       ORDER BY generated_at DESC
       LIMIT 1`
    )
    .get() as
    | {
        id: string;
        payload_json: string;
        generated_at: string;
      }
    | undefined;

  if (!row) {
    return undefined;
  }

  return {
    id: row.id,
    snapshot: JSON.parse(row.payload_json) as GraphResponse,
    generatedAt: row.generated_at,
  };
}

export function createIngestRun(run: {
  runId: string;
  scope: IngestScope;
  targetId?: string | null;
  status?: IngestRunStatus;
  summary?: IngestRunSummary;
  startedAt?: string;
}): IngestRunRecord {
  const db = getDb();
  const record: IngestRunRecord = {
    runId: run.runId,
    scope: run.scope,
    targetId: run.targetId ?? null,
    status: run.status ?? 'running',
    summary: run.summary ?? {},
    startedAt: run.startedAt ?? new Date().toISOString(),
    finishedAt: null,
  };
  db.prepare(
    `INSERT INTO ingest_runs (run_id, scope, target_id, status, summary_json, started_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.runId,
    record.scope,
    record.targetId,
    record.status,
    JSON.stringify(record.summary),
    record.startedAt,
    record.finishedAt
  );
  return record;
}

export function updateIngestRun(
  runId: string,
  patch: {
    status?: IngestRunStatus;
    summary?: IngestRunSummary;
    finishedAt?: string | null;
  }
): void {
  const existing = getIngestRun(runId);
  if (!existing) return;

  const status = patch.status ?? existing.status;
  const summary: IngestRunSummary = {
    ...existing.summary,
    ...(patch.summary ?? {}),
  };
  const finishedAt =
    patch.finishedAt !== undefined ? patch.finishedAt : existing.finishedAt;

  const db = getDb();
  db.prepare(
    `UPDATE ingest_runs
     SET status = ?, summary_json = ?, finished_at = ?
     WHERE run_id = ?`
  ).run(status, JSON.stringify(summary), finishedAt, runId);
}

export function getIngestRun(runId: string): IngestRunRecord | undefined {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT run_id, scope, target_id, status, summary_json, started_at, finished_at
       FROM ingest_runs
       WHERE run_id = ?`
    )
    .get(runId) as
    | {
        run_id: string;
        scope: string;
        target_id: string | null;
        status: string;
        summary_json: string;
        started_at: string;
        finished_at: string | null;
      }
    | undefined;

  if (!row) return undefined;
  return {
    runId: row.run_id,
    scope: row.scope as IngestScope,
    targetId: row.target_id,
    status: row.status as IngestRunStatus,
    summary: JSON.parse(row.summary_json) as IngestRunSummary,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

export function getLatestIngestRun(): IngestRunRecord | undefined {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT run_id, scope, target_id, status, summary_json, started_at, finished_at
       FROM ingest_runs
       ORDER BY started_at DESC
       LIMIT 1`
    )
    .get() as
    | {
        run_id: string;
        scope: string;
        target_id: string | null;
        status: string;
        summary_json: string;
        started_at: string;
        finished_at: string | null;
      }
    | undefined;

  if (!row) return undefined;
  return {
    runId: row.run_id,
    scope: row.scope as IngestScope,
    targetId: row.target_id,
    status: row.status as IngestRunStatus,
    summary: JSON.parse(row.summary_json) as IngestRunSummary,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

export function listIngestRuns(limit = 20): IngestRunRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT run_id, scope, target_id, status, summary_json, started_at, finished_at
       FROM ingest_runs
       ORDER BY started_at DESC
       LIMIT ?`
    )
    .all(Math.max(1, limit)) as Array<{
    run_id: string;
    scope: string;
    target_id: string | null;
    status: string;
    summary_json: string;
    started_at: string;
    finished_at: string | null;
  }>;

  return rows.map((row) => ({
    runId: row.run_id,
    scope: row.scope as IngestScope,
    targetId: row.target_id,
    status: row.status as IngestRunStatus,
    summary: JSON.parse(row.summary_json) as IngestRunSummary,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }));
}
