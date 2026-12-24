/**
 * Attention & trend adapters:
 * - Wikimedia Pageviews REST API (raw 18-month series; scoring.filterCompleteMonthlySeries
 *   handles excluding the incomplete current calendar month)
 * - Google Trends Daily RSS (US)
 */

import type { EvidenceLink, MonthlyPoint } from '../../src/shared/types.js';
import {
  fetchJsonWithConditionalCache,
  fetchWithConditionalCache,
  parseRssItems,
  type RssItem,
} from '../http.js';
import { rateLimiter } from '../rate-limiter.js';
import {
  formatYyyymmdd,
  makeProvenance,
  normalizeKeywords,
  textMatchesKeywords,
  type SourceFetchDeps,
  type SourceFetchResult,
} from './shared.js';
import type { SharedFeedResult } from './venture.js';

export interface WikimediaPageviewItem {
  project?: string;
  article?: string;
  granularity?: string;
  timestamp?: string;
  views?: number;
}

export interface WikimediaPageviewsResponse {
  items?: WikimediaPageviewItem[];
}

/**
 * Returns the raw chronological YYYYMM monthly series directly from Wikimedia
 * without pre-filtering incomplete current months so scoring.ts enforces the cutoff.
 */
export function parseWikimediaPageviews(
  payload: WikimediaPageviewsResponse
): MonthlyPoint[] {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const points: MonthlyPoint[] = [];

  for (const item of items) {
    const ts = item.timestamp ?? '';
    const period = ts.slice(0, 6);
    if (!/^\d{6}$/.test(period)) continue;
    if (typeof item.views !== 'number' || !Number.isFinite(item.views) || item.views < 0) {
      continue;
    }
    points.push({ period, value: Math.round(item.views) });
  }

  points.sort((a, b) => a.period.localeCompare(b.period));
  return points;
}

export interface ParsedGoogleTrendsFeed {
  items: RssItem[];
  matchedLinks(keywords: ReadonlyArray<string>): EvidenceLink[];
}

export function parseGoogleTrendsRss(
  xml: string,
  limit = 30
): ParsedGoogleTrendsFeed {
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
            source: 'google_trends',
            publishedAt: item.pubDate || undefined,
            subtitle: 'Google Trends Daily RSS',
            metric: item.approxTraffic || undefined,
          });
        }
      }
      return matches.slice(0, 5);
    },
  };
}

export async function fetchWikimediaPageviews(
  articleSlug: string,
  deps: SourceFetchDeps = {}
): Promise<SourceFetchResult> {
  const nowDate = new Date((deps.now ?? Date.now)());
  const startDate = new Date(
    Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - 17, 1)
  );
  const endDate = new Date(
    Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() + 1, 0)
  );
  const startStr = `${formatYyyymmdd(startDate)}00`;
  const endStr = `${formatYyyymmdd(endDate)}00`;
  const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(articleSlug)}/monthly/${startStr}/${endStr}`;
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 12 * 3600;

  return limiter.schedule('wikimedia', 'wikimedia.org', async () => {
    const res = await fetchJsonWithConditionalCache<WikimediaPageviewsResponse>(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
    });
    const series = parseWikimediaPageviews(res.data);
    const cacheHit = res.cacheStatus !== 'fresh';
    const wikiUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(articleSlug)}`;
    const latest = series.length > 0 ? series[series.length - 1] : null;

    const links: EvidenceLink[] = latest
      ? [
          {
            title: `Wikipedia: ${articleSlug.replace(/_/g, ' ')}`,
            url: wikiUrl,
            source: 'wikimedia',
            publishedAt: latest.period,
            subtitle: `${series.length} monthly points (raw; incomplete filtered in scoring)`,
            metric: `${latest.value.toLocaleString('en-US')} views`,
          },
        ]
      : [];

    return {
      value: {
        source: 'wikimedia',
        url,
        payload: {
          ...(series.length > 0 ? { wikimediaMonthly: series } : {}),
          recentLinks: links,
        },
        provenance: makeProvenance({
          source: 'wikimedia',
          cacheStatus: res.cacheStatus,
          fetchedAt: res.fetchedAt,
          url,
          etag: res.etag,
          ttlSeconds,
          note: `${series.length} monthly pageview points (${startStr.slice(0, 6)}..${endStr.slice(0, 6)})`,
        }),
        cacheHit,
        itemsFetched: series.length,
      },
      meta: {
        cacheHit,
        itemsFetched: series.length,
        rateLimitRemaining: res.rateLimitRemaining,
      },
    };
  });
}

export async function fetchGoogleTrendsFeed(
  deps: SourceFetchDeps = {}
): Promise<SharedFeedResult<ParsedGoogleTrendsFeed>> {
  const url = 'https://trends.google.com/trending/rss?geo=US';
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 1800;

  return limiter.schedule('google_trends', 'trends.google.com', async () => {
    const res = await fetchWithConditionalCache(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
      headers: { Accept: 'application/rss+xml, application/xml, text/xml' },
    });
    const parsed = parseGoogleTrendsRss(res.body);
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
