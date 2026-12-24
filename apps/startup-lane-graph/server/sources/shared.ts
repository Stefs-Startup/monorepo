/**
 * Shared types and pure helpers for live source adapters.
 */

import type {
  NodeSignalOverride,
  ProvenanceStatus,
  SignalProvenance,
  SignalSourceId,
} from '../../src/shared/types.js';
import type { CacheAdapter } from '../http.js';
import type { SourceRateLimiter } from '../rate-limiter.js';

export interface SourceFetchDeps {
  fetchImpl?: typeof fetch;
  cache?: CacheAdapter;
  limiter?: SourceRateLimiter;
  now?: () => number;
  force?: boolean;
  timeoutMs?: number;
}

export interface SourceFetchResult {
  source: SignalSourceId;
  url: string;
  payload: NodeSignalOverride;
  provenance: SignalProvenance;
  cacheHit: boolean;
  itemsFetched: number;
}

export function cacheStatusToProvenance(
  cacheStatus: 'fresh' | 'not_modified' | 'cached_ttl'
): ProvenanceStatus {
  return cacheStatus === 'fresh' ? 'live' : 'cached';
}

export function formatIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function formatYyyymmdd(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function normalizeKeywords(raw: ReadonlyArray<string> | undefined): string[] {
  if (!raw) return [];
  const out = new Set<string>();
  for (const kw of raw) {
    const cleaned = kw.trim().toLowerCase();
    if (cleaned.length >= 2) {
      out.add(cleaned);
    }
  }
  return [...out];
}

export function textMatchesKeywords(
  text: string,
  keywords: ReadonlyArray<string>
): boolean {
  if (keywords.length === 0) return false;
  const hay = text.toLowerCase();
  return keywords.some((kw) => hay.includes(kw));
}

export function makeProvenance(params: {
  source: SignalSourceId;
  cacheStatus: 'fresh' | 'not_modified' | 'cached_ttl';
  fetchedAt: string;
  url: string;
  etag?: string | null;
  ttlSeconds?: number;
  note?: string;
}): SignalProvenance {
  return {
    source: params.source,
    status: cacheStatusToProvenance(params.cacheStatus),
    fetchedAt: params.fetchedAt,
    url: params.url,
    etag: params.etag ?? undefined,
    ttlSeconds: params.ttlSeconds,
    note: params.note,
  };
}
