import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type {
  CountryGovernmentData,
  GovChangeEvent,
  MemberCareerHistory,
} from '../src/shared/types.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
type DatabaseSync = DatabaseSyncType;

export interface CountrySnapshotRecord {
  countryCode: string;
  data: CountryGovernmentData;
  fetchedAt: string;
  lastCheckedAt: string;
}

export interface SourceValidatorRecord {
  url: string;
  etag: string | null;
  lastModified: string | null;
  contentHash: string | null;
  updatedAt: string;
}

export interface SourceValidatorInput {
  etag?: string | null;
  lastModified?: string | null;
  contentHash?: string | null;
  updatedAt?: string;
}

const DEFAULT_DB_PATH = fileURLToPath(new URL('../.data/gov.sqlite', import.meta.url));

let dbInstance: DatabaseSync | null = null;
let activeDbPath: string | null = null;

function resolveDefaultDbPath(): string {
  if (process.env.GOV_DB_PATH) {
    return process.env.GOV_DB_PATH;
  }
  if (process.env.VITEST) {
    return ':memory:';
  }
  return DEFAULT_DB_PATH;
}

function ensureSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS country_snapshots (
      country_code TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS source_validators (
      url TEXT PRIMARY KEY,
      etag TEXT,
      last_modified TEXT,
      content_hash TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS change_events (
      id TEXT PRIMARY KEY,
      country_code TEXT NOT NULL,
      event_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      detected_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS member_history_cache (
      person_id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL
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

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    activeDbPath = null;
  }
}

export function getCountrySnapshot(code: string): CountrySnapshotRecord | undefined {
  const normalized = code.trim().toUpperCase();
  const db = getDb();
  const row = db
    .prepare(
      `SELECT country_code, payload_json, fetched_at, last_checked_at
       FROM country_snapshots
       WHERE country_code = ?`
    )
    .get(normalized) as
    | {
        country_code: string;
        payload_json: string;
        fetched_at: string;
        last_checked_at: string;
      }
    | undefined;

  if (!row) {
    return undefined;
  }

  return {
    countryCode: row.country_code,
    data: JSON.parse(row.payload_json) as CountryGovernmentData,
    fetchedAt: row.fetched_at,
    lastCheckedAt: row.last_checked_at,
  };
}

export function saveCountrySnapshot(
  code: string,
  data: CountryGovernmentData,
  fetchedAt: string = new Date().toISOString()
): void {
  const normalized = code.trim().toUpperCase();
  const db = getDb();
  const payloadJson = JSON.stringify(data);
  db.prepare(
    `INSERT INTO country_snapshots (country_code, payload_json, fetched_at, last_checked_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(country_code) DO UPDATE SET
       payload_json = excluded.payload_json,
       fetched_at = excluded.fetched_at,
       last_checked_at = excluded.last_checked_at`
  ).run(normalized, payloadJson, fetchedAt, fetchedAt);
}

export function touchCountryCheckedAt(
  code: string,
  checkedAt: string = new Date().toISOString()
): void {
  const normalized = code.trim().toUpperCase();
  const db = getDb();
  db.prepare(
    `UPDATE country_snapshots
     SET last_checked_at = ?
     WHERE country_code = ?`
  ).run(checkedAt, normalized);
}

export function getSourceValidator(url: string): SourceValidatorRecord | undefined {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT url, etag, last_modified, content_hash, updated_at
       FROM source_validators
       WHERE url = ?`
    )
    .get(url) as
    | {
        url: string;
        etag: string | null;
        last_modified: string | null;
        content_hash: string | null;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    return undefined;
  }

  return {
    url: row.url,
    etag: row.etag,
    lastModified: row.last_modified,
    contentHash: row.content_hash,
    updatedAt: row.updated_at,
  };
}

export function saveSourceValidator(url: string, validator: SourceValidatorInput): void {
  const db = getDb();
  const updatedAt = validator.updatedAt ?? new Date().toISOString();
  db.prepare(
    `INSERT INTO source_validators (url, etag, last_modified, content_hash, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(url) DO UPDATE SET
       etag = excluded.etag,
       last_modified = excluded.last_modified,
       content_hash = excluded.content_hash,
       updated_at = excluded.updated_at`
  ).run(
    url,
    validator.etag ?? null,
    validator.lastModified ?? null,
    validator.contentHash ?? null,
    updatedAt
  );
}

export function saveChangeEvents(events: GovChangeEvent[]): void {
  if (events.length === 0) return;
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO change_events (id, country_code, event_type, entity_id, summary, payload_json, detected_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       payload_json = excluded.payload_json,
       detected_at = excluded.detected_at`
  );
  for (const event of events) {
    stmt.run(
      event.id,
      event.countryCode,
      event.eventType,
      event.entityId,
      event.summary,
      JSON.stringify(event),
      event.detectedAt
    );
  }
}

export function listChangeEvents(countryCode: string, limit: number = 50): GovChangeEvent[] {
  const normalized = countryCode.trim().toUpperCase();
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT payload_json
       FROM change_events
       WHERE country_code = ?
       ORDER BY detected_at DESC
       LIMIT ?`
    )
    .all(normalized, limit) as Array<{ payload_json: string }>;

  return rows.map((r) => JSON.parse(r.payload_json) as GovChangeEvent);
}

export function getMemberHistoryCache(
  personId: string,
  maxAgeMs: number = 24 * 60 * 60 * 1000
): MemberCareerHistory | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT payload_json, fetched_at
       FROM member_history_cache
       WHERE person_id = ?`
    )
    .get(personId) as { payload_json: string; fetched_at: string } | undefined;

  if (!row) return null;
  const fetchedMs = Date.parse(row.fetched_at);
  if (!Number.isNaN(fetchedMs) && Date.now() - fetchedMs > maxAgeMs) {
    return null;
  }

  return JSON.parse(row.payload_json) as MemberCareerHistory;
}

export function saveMemberHistoryCache(
  personId: string,
  payload: MemberCareerHistory
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO member_history_cache (person_id, payload_json, fetched_at)
     VALUES (?, ?, ?)
     ON CONFLICT(person_id) DO UPDATE SET
       payload_json = excluded.payload_json,
       fetched_at = excluded.fetched_at`
  ).run(personId, JSON.stringify(payload), payload.fetchedAt);
}
