/**
 * Market & scholarly macro adapters:
 * - World Bank Open Data v2 indicator series
 * - OpenAlex scholarly works graph
 */

import type { EvidenceLink, PaperEvidence } from '../../src/shared/types.js';
import { fetchJsonWithConditionalCache } from '../http.js';
import { rateLimiter } from '../rate-limiter.js';
import {
  makeProvenance,
  type SourceFetchDeps,
  type SourceFetchResult,
} from './shared.js';

export interface WorldBankRow {
  date?: string;
  value?: number | null;
  indicator?: { id?: string; value?: string };
  country?: { id?: string; value?: string };
}

export interface ParsedWorldBankResult {
  value: number | null;
  year: string | null;
  indicatorLabel: string | null;
  observations: number;
}

export function parseWorldBankResponse(payload: unknown): ParsedWorldBankResult {
  if (!Array.isArray(payload) || payload.length < 2 || !Array.isArray(payload[1])) {
    return { value: null, year: null, indicatorLabel: null, observations: 0 };
  }

  const rows = (payload[1] as WorldBankRow[])
    .filter(
      (row) =>
        row !== null &&
        typeof row === 'object' &&
        typeof row.value === 'number' &&
        Number.isFinite(row.value)
    )
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));

  if (rows.length === 0) {
    return { value: null, year: null, indicatorLabel: null, observations: 0 };
  }

  const latest = rows[0];
  return {
    value: Math.round((latest.value as number) * 100) / 100,
    year: latest.date ?? null,
    indicatorLabel: latest.indicator?.value ?? null,
    observations: rows.length,
  };
}

export interface OpenAlexAuthorShip {
  author?: { display_name?: string };
}

export interface OpenAlexWork {
  id?: string;
  doi?: string | null;
  title?: string | null;
  display_name?: string | null;
  publication_date?: string | null;
  publication_year?: number | null;
  cited_by_count?: number | null;
  authorships?: OpenAlexAuthorShip[];
  primary_location?: {
    source?: { display_name?: string | null } | null;
    landing_page_url?: string | null;
  } | null;
}

export interface OpenAlexResponse {
  meta?: { count?: number };
  results?: OpenAlexWork[];
}

export interface ParsedOpenAlexResult {
  totalWorks: number;
  papers: PaperEvidence[];
  links: EvidenceLink[];
}

export function parseOpenAlexResponse(payload: OpenAlexResponse): ParsedOpenAlexResult {
  const totalWorks =
    typeof payload.meta?.count === 'number' && Number.isFinite(payload.meta.count)
      ? Math.max(0, Math.round(payload.meta.count))
      : 0;
  const results = Array.isArray(payload.results) ? payload.results : [];

  const papers: PaperEvidence[] = [];
  const links: EvidenceLink[] = [];

  for (const work of results) {
    const title = (work.title ?? work.display_name ?? '').trim();
    const url = (
      work.doi ??
      work.primary_location?.landing_page_url ??
      work.id ??
      ''
    ).trim();
    if (!title || !url) continue;

    const authors = (work.authorships ?? [])
      .map((a) => a.author?.display_name?.trim() ?? '')
      .filter((name) => name.length > 0)
      .slice(0, 3)
      .join(', ');

    const publishedAt =
      work.publication_date ??
      (work.publication_year ? `${work.publication_year}` : undefined);
    const citations =
      typeof work.cited_by_count === 'number' && Number.isFinite(work.cited_by_count)
        ? work.cited_by_count
        : undefined;
    const venue = work.primary_location?.source?.display_name ?? undefined;

    papers.push({
      title,
      url,
      source: 'openalex',
      publishedAt,
      authors: authors || undefined,
      venueOrCode: venue ?? undefined,
      citations,
    });
    links.push({
      title,
      url,
      source: 'openalex',
      publishedAt,
      subtitle: authors || venue || 'OpenAlex scholarly work',
      metric: citations !== undefined ? `${citations} cites` : undefined,
    });
  }

  return { totalWorks, papers, links };
}

export async function fetchWorldBankIndicator(
  indicatorCode: string,
  deps: SourceFetchDeps = {}
): Promise<SourceFetchResult> {
  const url = `https://api.worldbank.org/v2/country/WLD/indicator/${encodeURIComponent(indicatorCode)}?format=json&per_page=10`;
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 24 * 3600;

  return limiter.schedule('world_bank', 'api.worldbank.org', async () => {
    const res = await fetchJsonWithConditionalCache<unknown>(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
    });
    const parsed = parseWorldBankResponse(res.data);
    const cacheHit = res.cacheStatus !== 'fresh';
    const note =
      parsed.value !== null
        ? `World Bank ${indicatorCode} (${parsed.year ?? 'latest'}): ${parsed.value}`
        : `No non-null observation for ${indicatorCode}`;

    const links: EvidenceLink[] =
      parsed.value !== null
        ? [
            {
              title: parsed.indicatorLabel ?? `World Bank ${indicatorCode}`,
              url: `https://data.worldbank.org/indicator/${encodeURIComponent(indicatorCode)}`,
              source: 'world_bank',
              publishedAt: parsed.year ?? undefined,
              subtitle: `Global (WLD) ${parsed.year ?? ''}`.trim(),
              metric: String(parsed.value),
            },
          ]
        : [];

    return {
      value: {
        source: 'world_bank',
        url,
        payload: {
          ...(parsed.value !== null ? { worldBankValue: parsed.value } : {}),
          recentLinks: links,
        },
        provenance: makeProvenance({
          source: 'world_bank',
          cacheStatus: res.cacheStatus,
          fetchedAt: res.fetchedAt,
          url,
          etag: res.etag,
          ttlSeconds,
          note,
        }),
        cacheHit,
        itemsFetched: parsed.observations,
      },
      meta: {
        cacheHit,
        itemsFetched: parsed.observations,
        rateLimitRemaining: res.rateLimitRemaining,
      },
    };
  });
}

export async function fetchOpenAlexWorks(
  query: string,
  deps: SourceFetchDeps = {}
): Promise<SourceFetchResult> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=3&sort=publication_date:desc`;
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 6 * 3600;

  return limiter.schedule('openalex', 'api.openalex.org', async () => {
    const res = await fetchJsonWithConditionalCache<OpenAlexResponse>(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
      headers: {
        'User-Agent': 'StartupLaneGraph/0.1 (mailto:research@stefs-startup.com)',
      },
    });
    const parsed = parseOpenAlexResponse(res.data);
    const cacheHit = res.cacheStatus !== 'fresh';

    return {
      value: {
        source: 'openalex',
        url,
        payload: {
          openAlexWorksPerYear: parsed.totalWorks,
          recentPapers: parsed.papers,
          recentLinks: parsed.links,
        },
        provenance: makeProvenance({
          source: 'openalex',
          cacheStatus: res.cacheStatus,
          fetchedAt: res.fetchedAt,
          url,
          etag: res.etag,
          ttlSeconds,
          note: `${parsed.totalWorks.toLocaleString('en-US')} indexed OpenAlex works`,
        }),
        cacheHit,
        itemsFetched: parsed.papers.length,
      },
      meta: {
        cacheHit,
        itemsFetched: parsed.papers.length,
        rateLimitRemaining: res.rateLimitRemaining,
      },
    };
  });
}
