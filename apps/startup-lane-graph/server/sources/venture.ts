/**
 * Venture & builder demand adapters:
 * - SEC EDGAR EFTS Form D filings
 * - Hacker News Algolia story search
 * - TechCrunch Venture RSS feed
 */

import type { EvidenceLink, FilingEvidence } from '../../src/shared/types.js';
import {
  DEFAULT_USER_AGENT,
  fetchJsonWithConditionalCache,
  fetchWithConditionalCache,
  parseRssItems,
  type RssItem,
} from '../http.js';
import { rateLimiter } from '../rate-limiter.js';
import {
  formatIsoDate,
  makeProvenance,
  normalizeKeywords,
  textMatchesKeywords,
  type SourceFetchDeps,
  type SourceFetchResult,
} from './shared.js';

export interface SecEdgarHitSource {
  display_names?: string[];
  form?: string;
  file_date?: string;
  adsh?: string;
  ciks?: string[];
  biz_locations?: string[];
}

export interface SecEdgarHit {
  _id?: string;
  _source?: SecEdgarHitSource;
}

export interface SecEdgarResponse {
  hits?: {
    total?: { value?: number } | number;
    hits?: SecEdgarHit[];
  };
}

export interface ParsedSecEdgarResult {
  formDCount90d: number;
  filings: FilingEvidence[];
  links: EvidenceLink[];
}

function buildSecFilingUrl(hit: SecEdgarHit): string {
  const src = hit._source;
  const cikRaw = src?.ciks?.[0];
  const adsh = src?.adsh;
  if (cikRaw && adsh) {
    const cikNumeric = String(Number.parseInt(cikRaw, 10));
    if (cikNumeric !== 'NaN') {
      return `https://www.sec.gov/Archives/edgar/data/${cikNumeric}/${adsh.replace(/-/g, '')}/primary_doc.xml`;
    }
  }
  if (cikRaw) {
    return `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(cikRaw)}&type=D`;
  }
  return `https://www.sec.gov/edgar/search/#/forms=D`;
}

export function parseSecEdgarFormDResponse(
  payload: SecEdgarResponse
): ParsedSecEdgarResult {
  const totalRaw = payload.hits?.total;
  const formDCount90d =
    typeof totalRaw === 'number'
      ? Math.max(0, Math.round(totalRaw))
      : typeof totalRaw?.value === 'number' && Number.isFinite(totalRaw.value)
        ? Math.max(0, Math.round(totalRaw.value))
        : 0;

  const hits = Array.isArray(payload.hits?.hits) ? payload.hits.hits : [];
  const filings: FilingEvidence[] = [];
  const links: EvidenceLink[] = [];

  for (const hit of hits.slice(0, 6)) {
    const src = hit._source;
    const entityName = (src?.display_names?.[0] ?? 'Unnamed Issuer')
      .replace(/\s*\(CIK\s+\d+\)\s*/i, '')
      .trim();
    const formType = src?.form ?? 'D';
    const filedAt = src?.file_date ?? '';
    const location = src?.biz_locations?.[0];
    const url = buildSecFilingUrl(hit);

    filings.push({
      entityName,
      formType,
      filedAt,
      url,
      location: location || undefined,
    });
    links.push({
      title: `${entityName} (Form ${formType})`,
      url,
      source: 'sec_edgar',
      publishedAt: filedAt || undefined,
      subtitle: location || 'SEC EDGAR Form D',
      metric: `Form ${formType}`,
    });
  }

  return { formDCount90d, filings, links };
}

export interface HnAlgoliaHit {
  objectID?: string;
  title?: string | null;
  url?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at?: string | null;
  author?: string | null;
}

export interface HnAlgoliaResponse {
  nbHits?: number;
  hits?: HnAlgoliaHit[];
}

export interface ParsedHnAlgoliaResult {
  mentions: number;
  links: EvidenceLink[];
}

export function parseHnAlgoliaResponse(
  payload: HnAlgoliaResponse
): ParsedHnAlgoliaResult {
  const hits = Array.isArray(payload.hits) ? payload.hits : [];
  const mentions =
    typeof payload.nbHits === 'number' && Number.isFinite(payload.nbHits)
      ? Math.max(0, Math.round(payload.nbHits))
      : hits.length;

  const links: EvidenceLink[] = [];
  for (const hit of hits.slice(0, 5)) {
    const title = (hit.title ?? '').trim();
    if (!title) continue;
    const hnUrl = hit.objectID
      ? `https://news.ycombinator.com/item?id=${hit.objectID}`
      : '';
    const url = (hit.url || hnUrl).trim();
    if (!url) continue;
    const points =
      typeof hit.points === 'number' && Number.isFinite(hit.points)
        ? hit.points
        : undefined;
    const comments =
      typeof hit.num_comments === 'number' && Number.isFinite(hit.num_comments)
        ? hit.num_comments
        : undefined;
    links.push({
      title,
      url,
      source: 'hn_algolia',
      publishedAt: hit.created_at ?? undefined,
      subtitle:
        hit.author
          ? `by ${hit.author}${comments !== undefined ? ` · ${comments} comments` : ''}`
          : 'Hacker News story',
      metric: points !== undefined ? `${points} pts` : undefined,
    });
  }

  return { mentions, links };
}

export interface ParsedTechCrunchFeed {
  items: RssItem[];
  matchedLinks(keywords: ReadonlyArray<string>): EvidenceLink[];
}

export function parseTechCrunchRss(xml: string, limit = 30): ParsedTechCrunchFeed {
  const items = parseRssItems(xml, limit);
  return {
    items,
    matchedLinks(keywords: ReadonlyArray<string>): EvidenceLink[] {
      const normalized = normalizeKeywords(keywords);
      if (normalized.length === 0) return [];
      const matches: EvidenceLink[] = [];
      for (const item of items) {
        if (textMatchesKeywords(`${item.title} ${item.description}`, normalized)) {
          matches.push({
            title: item.title,
            url: item.link,
            source: 'techcrunch_rss',
            publishedAt: item.pubDate || undefined,
            subtitle: 'TechCrunch Venture',
          });
        }
      }
      return matches.slice(0, 5);
    },
  };
}

export async function fetchSecEdgarFormD(
  phrase: string,
  deps: SourceFetchDeps = {}
): Promise<SourceFetchResult> {
  const nowMs = (deps.now ?? Date.now)();
  const startdt = formatIsoDate(nowMs - 90 * 24 * 60 * 60 * 1000);
  const enddt = formatIsoDate(nowMs);
  const url = `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(`"${phrase}"`)}&dateRange=custom&startdt=${startdt}&enddt=${enddt}&forms=D`;
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 6 * 3600;

  return limiter.schedule('sec_edgar', 'efts.sec.gov', async () => {
    const res = await fetchJsonWithConditionalCache<SecEdgarResponse>(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
      },
    });
    const parsed = parseSecEdgarFormDResponse(res.data);
    const cacheHit = res.cacheStatus !== 'fresh';

    return {
      value: {
        source: 'sec_edgar',
        url,
        payload: {
          secFormDCount90d: parsed.formDCount90d,
          recentFilings: parsed.filings,
          recentLinks: parsed.links,
        },
        provenance: makeProvenance({
          source: 'sec_edgar',
          cacheStatus: res.cacheStatus,
          fetchedAt: res.fetchedAt,
          url,
          etag: res.etag,
          ttlSeconds,
          note: `${parsed.formDCount90d} Form D filings (${startdt}..${enddt})`,
        }),
        cacheHit,
        itemsFetched: parsed.filings.length,
      },
      meta: {
        cacheHit,
        itemsFetched: parsed.filings.length,
        rateLimitRemaining: res.rateLimitRemaining,
      },
    };
  });
}

export async function fetchHnAlgoliaStories(
  query: string,
  deps: SourceFetchDeps = {}
): Promise<SourceFetchResult> {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=5`;
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 1800;

  return limiter.schedule('hn_algolia', 'hn.algolia.com', async () => {
    const res = await fetchJsonWithConditionalCache<HnAlgoliaResponse>(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
    });
    const parsed = parseHnAlgoliaResponse(res.data);
    const cacheHit = res.cacheStatus !== 'fresh';

    return {
      value: {
        source: 'hn_algolia',
        url,
        payload: {
          hnMentions30d: parsed.mentions,
          recentLinks: parsed.links,
        },
        provenance: makeProvenance({
          source: 'hn_algolia',
          cacheStatus: res.cacheStatus,
          fetchedAt: res.fetchedAt,
          url,
          etag: res.etag,
          ttlSeconds,
          note: `${parsed.mentions} HN story hits`,
        }),
        cacheHit,
        itemsFetched: parsed.links.length,
      },
      meta: {
        cacheHit,
        itemsFetched: parsed.links.length,
        rateLimitRemaining: res.rateLimitRemaining,
      },
    };
  });
}

export interface SharedFeedResult<T> {
  parsed: T;
  url: string;
  fetchedAt: string;
  cacheStatus: 'fresh' | 'not_modified' | 'cached_ttl';
  etag: string | null;
  cacheHit: boolean;
}

export async function fetchTechCrunchVentureFeed(
  deps: SourceFetchDeps = {}
): Promise<SharedFeedResult<ParsedTechCrunchFeed>> {
  const url = 'https://techcrunch.com/category/venture/feed/';
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 3600;

  return limiter.schedule('techcrunch_rss', 'techcrunch.com', async () => {
    const res = await fetchWithConditionalCache(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
      headers: { Accept: 'application/rss+xml, application/xml, text/xml' },
    });
    const parsed = parseTechCrunchRss(res.body);
    const cacheHit = res.cacheStatus !== 'fresh';

    return {
      value: {
        parsed,
        url,
        fetchedAt: res.fetchedAt,
        cacheStatus: res.cacheStatus,
        etag: res.etag,
        cacheHit,
      },
      meta: {
        cacheHit,
        itemsFetched: parsed.items.length,
        rateLimitRemaining: res.rateLimitRemaining,
      },
    };
  });
}
