/**
 * Frontier R&D, research papers, and patent adapters:
 * - arXiv Atom API (paced ~400ms via rateLimiter)
 * - Google Patents XHR (strips `<b>` tags from title/snippet)
 * - Crossref Works API
 * - Hugging Face Daily Papers
 * - MIT News AI RSS
 */

import type { EvidenceLink, PaperEvidence } from '../../src/shared/types.js';
import {
  fetchJsonWithConditionalCache,
  fetchWithConditionalCache,
  parseAtomEntries,
  parseRssItems,
  stripHtmlTags,
  type RssItem,
} from '../http.js';
import { rateLimiter } from '../rate-limiter.js';
import {
  makeProvenance,
  normalizeKeywords,
  textMatchesKeywords,
  type SourceFetchDeps,
  type SourceFetchResult,
} from './shared.js';
import type { SharedFeedResult } from './venture.js';

export interface ParsedArxivResult {
  papers90d: number;
  totalResults: number;
  papers: PaperEvidence[];
  links: EvidenceLink[];
}

export function parseArxivAtomFeed(
  xml: string,
  nowMs: number = Date.now()
): ParsedArxivResult {
  const entries = parseAtomEntries(xml, 5);
  const totalMatch = /<(?:opensearch|arxiv):totalResults\b[^>]*>(\d+)<\/(?:opensearch|arxiv):totalResults>/i.exec(
    xml
  );
  const totalResults = totalMatch ? Number.parseInt(totalMatch[1], 10) : entries.length;
  const cutoffMs = nowMs - 90 * 24 * 60 * 60 * 1000;

  let recentCount = 0;
  const papers: PaperEvidence[] = [];
  const links: EvidenceLink[] = [];

  for (const entry of entries) {
    const pubMs = entry.published ? Date.parse(entry.published) : Number.NaN;
    if (!Number.isNaN(pubMs) && pubMs >= cutoffMs) {
      recentCount += 1;
    }
    const authors = entry.authors.slice(0, 3).join(', ');
    const category = entry.categories[0];

    papers.push({
      title: entry.title,
      url: entry.link,
      source: 'arxiv',
      publishedAt: entry.published || undefined,
      authors: authors || undefined,
      venueOrCode: category || undefined,
    });
    links.push({
      title: entry.title,
      url: entry.link,
      source: 'arxiv',
      publishedAt: entry.published || undefined,
      subtitle: authors || category || 'arXiv preprint',
      metric: category || undefined,
    });
  }

  return {
    papers90d: totalResults > 0 ? totalResults : recentCount,
    totalResults,
    papers,
    links,
  };
}

export interface GooglePatentEntry {
  patent?: {
    title?: string;
    snippet?: string;
    publication_number?: string;
    assignee?: string;
    filing_date?: string;
    priority_date?: string;
    publication_date?: string;
  };
}

export interface GooglePatentsResponse {
  results?: {
    total_num_results?: number;
    cluster?: Array<{
      result?: GooglePatentEntry[];
    }>;
  };
}

export interface ParsedGooglePatentsResult {
  patentCount: number;
  papers: PaperEvidence[];
  links: EvidenceLink[];
}

export function parseGooglePatentsXhr(
  payload: GooglePatentsResponse
): ParsedGooglePatentsResult {
  const total =
    typeof payload.results?.total_num_results === 'number' &&
    Number.isFinite(payload.results.total_num_results)
      ? Math.max(0, Math.round(payload.results.total_num_results))
      : 0;

  const papers: PaperEvidence[] = [];
  const links: EvidenceLink[] = [];
  const clusters = Array.isArray(payload.results?.cluster)
    ? payload.results.cluster
    : [];

  for (const cluster of clusters) {
    const entries = Array.isArray(cluster.result) ? cluster.result : [];
    for (const entry of entries) {
      if (papers.length >= 5) break;
      const patent = entry.patent;
      if (!patent) continue;
      const title = stripHtmlTags(patent.title ?? '');
      const pubNum = (patent.publication_number ?? '').trim();
      const snippet = stripHtmlTags(patent.snippet ?? '');
      if (!title && !pubNum) continue;

      const url = pubNum
        ? `https://patents.google.com/patent/${encodeURIComponent(pubNum)}/en`
        : `https://patents.google.com/`;
      const publishedAt =
        patent.publication_date ?? patent.filing_date ?? patent.priority_date;
      const assignee = patent.assignee ? stripHtmlTags(patent.assignee) : undefined;

      papers.push({
        title: title || pubNum,
        url,
        source: 'google_patents',
        publishedAt: publishedAt || undefined,
        authors: assignee,
        venueOrCode: pubNum || undefined,
      });
      links.push({
        title: title || pubNum,
        url,
        source: 'google_patents',
        publishedAt: publishedAt || undefined,
        subtitle: snippet ? snippet.slice(0, 120) : assignee || 'Google Patents',
        metric: pubNum || undefined,
      });
    }
    if (papers.length >= 5) break;
  }

  return {
    patentCount: total > 0 ? total : papers.length,
    papers,
    links,
  };
}

export interface CrossrefAuthor {
  given?: string;
  family?: string;
}

export interface CrossrefItem {
  DOI?: string;
  URL?: string;
  title?: string[];
  author?: CrossrefAuthor[];
  'is-referenced-by-count'?: number;
  'container-title'?: string[];
  issued?: { 'date-parts'?: number[][] };
  created?: { 'date-time'?: string };
}

export interface CrossrefResponse {
  message?: {
    'total-results'?: number;
    items?: CrossrefItem[];
  };
}

export interface ParsedCrossrefResult {
  crossrefWorks: number;
  papers: PaperEvidence[];
  links: EvidenceLink[];
}

function formatCrossrefDate(item: CrossrefItem): string | undefined {
  const parts = item.issued?.['date-parts']?.[0];
  if (Array.isArray(parts) && parts.length > 0 && parts[0]) {
    const year = String(parts[0]);
    const month = parts[1] ? String(parts[1]).padStart(2, '0') : null;
    const day = parts[2] ? String(parts[2]).padStart(2, '0') : null;
    return [year, month, day].filter(Boolean).join('-');
  }
  return item.created?.['date-time']?.slice(0, 10);
}

export function parseCrossrefResponse(
  payload: CrossrefResponse
): ParsedCrossrefResult {
  const total =
    typeof payload.message?.['total-results'] === 'number' &&
    Number.isFinite(payload.message['total-results'])
      ? Math.max(0, Math.round(payload.message['total-results']))
      : 0;

  const items = Array.isArray(payload.message?.items) ? payload.message.items : [];
  const papers: PaperEvidence[] = [];
  const links: EvidenceLink[] = [];

  for (const item of items.slice(0, 3)) {
    const rawTitle = item.title?.[0] ?? '';
    const title = stripHtmlTags(rawTitle);
    const url = (item.URL ?? (item.DOI ? `https://doi.org/${item.DOI}` : '')).trim();
    if (!title || !url) continue;

    const authors = (item.author ?? [])
      .map((a) => [a.given, a.family].filter(Boolean).join(' ').trim())
      .filter((name) => name.length > 0)
      .slice(0, 3)
      .join(', ');
    const publishedAt = formatCrossrefDate(item);
    const venue = item['container-title']?.[0];
    const citations =
      typeof item['is-referenced-by-count'] === 'number' &&
      Number.isFinite(item['is-referenced-by-count'])
        ? item['is-referenced-by-count']
        : undefined;

    papers.push({
      title,
      url,
      source: 'crossref',
      publishedAt,
      authors: authors || undefined,
      venueOrCode: venue || undefined,
      citations,
    });
    links.push({
      title,
      url,
      source: 'crossref',
      publishedAt,
      subtitle: authors || venue || 'Crossref work',
      metric: citations !== undefined ? `${citations} cites` : undefined,
    });
  }

  return {
    crossrefWorks: total,
    papers,
    links,
  };
}

export interface HfDailyPaperItem {
  title?: string;
  publishedAt?: string;
  paper?: {
    id?: string;
    title?: string;
    summary?: string;
    publishedAt?: string;
    upvotes?: number;
    authors?: Array<{ name?: string }>;
  };
}

export interface ParsedHfDailyPapers {
  papers: Array<{
    id: string;
    title: string;
    summary: string;
    publishedAt?: string;
    authors?: string;
    upvotes?: number;
    url: string;
  }>;
  matchKeywords(keywords: ReadonlyArray<string>): {
    hits: number;
    papers: PaperEvidence[];
    links: EvidenceLink[];
  };
}

export function parseHfDailyPapers(payload: unknown): ParsedHfDailyPapers {
  const rawList = Array.isArray(payload) ? (payload as HfDailyPaperItem[]) : [];
  const papers = rawList
    .map((entry) => {
      const id = (entry.paper?.id ?? '').trim();
      const title = (entry.paper?.title ?? entry.title ?? '').trim();
      const summary = (entry.paper?.summary ?? '').trim();
      const publishedAt = entry.paper?.publishedAt ?? entry.publishedAt;
      const authors = (entry.paper?.authors ?? [])
        .map((a) => a.name?.trim() ?? '')
        .filter((n) => n.length > 0)
        .slice(0, 3)
        .join(', ');
      const upvotes =
        typeof entry.paper?.upvotes === 'number' ? entry.paper.upvotes : undefined;
      const url = id ? `https://huggingface.co/papers/${encodeURIComponent(id)}` : '';
      return { id, title, summary, publishedAt, authors: authors || undefined, upvotes, url };
    })
    .filter((p) => p.title.length > 0 && p.url.length > 0);

  return {
    papers,
    matchKeywords(keywords: ReadonlyArray<string>) {
      const normalized = normalizeKeywords(keywords);
      if (normalized.length === 0) {
        return { hits: 0, papers: [], links: [] };
      }
      const matched = papers.filter((p) =>
        textMatchesKeywords(`${p.title} ${p.summary}`, normalized)
      );
      return {
        hits: matched.length,
        papers: matched.slice(0, 4).map((p) => ({
          title: p.title,
          url: p.url,
          source: 'hf_papers' as const,
          publishedAt: p.publishedAt,
          authors: p.authors,
          venueOrCode: p.upvotes !== undefined ? `${p.upvotes} upvotes` : undefined,
        })),
        links: matched.slice(0, 4).map((p) => ({
          title: p.title,
          url: p.url,
          source: 'hf_papers' as const,
          publishedAt: p.publishedAt,
          subtitle: p.authors || 'Hugging Face Daily Papers',
          metric: p.upvotes !== undefined ? `${p.upvotes} ▲` : undefined,
        })),
      };
    },
  };
}

export interface ParsedMitNewsFeed {
  items: RssItem[];
  matchKeywords(keywords: ReadonlyArray<string>): {
    hits: number;
    papers: PaperEvidence[];
    links: EvidenceLink[];
  };
}

export function parseMitNewsRss(xml: string, limit = 30): ParsedMitNewsFeed {
  const items = parseRssItems(xml, limit);
  return {
    items,
    matchKeywords(keywords: ReadonlyArray<string>) {
      const normalized = normalizeKeywords(keywords);
      if (normalized.length === 0) {
        return { hits: 0, papers: [], links: [] };
      }
      const matched = items.filter((item) =>
        textMatchesKeywords(`${item.title} ${item.description}`, normalized)
      );
      return {
        hits: matched.length,
        papers: matched.slice(0, 4).map((item) => ({
          title: item.title,
          url: item.link,
          source: 'mit_news_rss' as const,
          publishedAt: item.pubDate || undefined,
          venueOrCode: 'MIT News',
        })),
        links: matched.slice(0, 4).map((item) => ({
          title: item.title,
          url: item.link,
          source: 'mit_news_rss' as const,
          publishedAt: item.pubDate || undefined,
          subtitle: 'MIT News AI',
        })),
      };
    },
  };
}

function normalizeArxivSearchQuery(query: string): string {
  const trimmed = query.trim();
  if (trimmed.includes('+AND+') || trimmed.includes('+OR+') || trimmed.includes(':')) {
    return trimmed.replace(/\s+/g, '+');
  }
  return `all:${encodeURIComponent(trimmed).replace(/%20/g, '+')}`;
}

export async function fetchArxivPapers(
  query: string,
  deps: SourceFetchDeps = {}
): Promise<SourceFetchResult> {
  const encodedQuery = normalizeArxivSearchQuery(query);
  const url = `https://export.arxiv.org/api/query?search_query=${encodedQuery}&start=0&max_results=5&sortBy=submittedDate&sortOrder=descending`;
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 6 * 3600;

  return limiter.schedule('arxiv', 'export.arxiv.org', async () => {
    const res = await fetchWithConditionalCache(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
      headers: { Accept: 'application/atom+xml, application/xml, text/xml' },
    });
    const parsed = parseArxivAtomFeed(res.body, (deps.now ?? Date.now)());
    const cacheHit = res.cacheStatus !== 'fresh';

    return {
      value: {
        source: 'arxiv',
        url,
        payload: {
          arxivPapers90d: parsed.papers90d,
          recentPapers: parsed.papers,
          recentLinks: parsed.links,
        },
        provenance: makeProvenance({
          source: 'arxiv',
          cacheStatus: res.cacheStatus,
          fetchedAt: res.fetchedAt,
          url,
          etag: res.etag,
          ttlSeconds,
          note: `${parsed.totalResults} arXiv matches (${parsed.papers.length} latest loaded)`,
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

export async function fetchGooglePatents(
  query: string,
  deps: SourceFetchDeps = {}
): Promise<SourceFetchResult> {
  const url = `https://patents.google.com/xhr/query?url=q%3D${encodeURIComponent(query)}&exp=`;
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 24 * 3600;

  return limiter.schedule('google_patents', 'patents.google.com', async () => {
    const res = await fetchJsonWithConditionalCache<GooglePatentsResponse>(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
    });
    const parsed = parseGooglePatentsXhr(res.data);
    const cacheHit = res.cacheStatus !== 'fresh';

    return {
      value: {
        source: 'google_patents',
        url,
        payload: {
          patentCount: parsed.patentCount,
          recentPapers: parsed.papers,
          recentLinks: parsed.links,
        },
        provenance: makeProvenance({
          source: 'google_patents',
          cacheStatus: res.cacheStatus,
          fetchedAt: res.fetchedAt,
          url,
          etag: res.etag,
          ttlSeconds,
          note: `${parsed.patentCount.toLocaleString('en-US')} patent hits`,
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

export async function fetchCrossrefWorks(
  query: string,
  deps: SourceFetchDeps = {}
): Promise<SourceFetchResult> {
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=3`;
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 12 * 3600;

  return limiter.schedule('crossref', 'api.crossref.org', async () => {
    const res = await fetchJsonWithConditionalCache<CrossrefResponse>(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
    });
    const parsed = parseCrossrefResponse(res.data);
    const cacheHit = res.cacheStatus !== 'fresh';

    return {
      value: {
        source: 'crossref',
        url,
        payload: {
          crossrefWorks: parsed.crossrefWorks,
          recentPapers: parsed.papers,
          recentLinks: parsed.links,
        },
        provenance: makeProvenance({
          source: 'crossref',
          cacheStatus: res.cacheStatus,
          fetchedAt: res.fetchedAt,
          url,
          etag: res.etag,
          ttlSeconds,
          note: `${parsed.crossrefWorks.toLocaleString('en-US')} Crossref works`,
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

export async function fetchHfDailyPapers(
  deps: SourceFetchDeps = {}
): Promise<SharedFeedResult<ParsedHfDailyPapers>> {
  const url = 'https://huggingface.co/api/daily_papers?limit=30';
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 3600;

  return limiter.schedule('hf_papers', 'huggingface.co', async () => {
    const res = await fetchJsonWithConditionalCache<unknown>(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
    });
    const parsed = parseHfDailyPapers(res.data);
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
        itemsFetched: parsed.papers.length,
        rateLimitRemaining: res.rateLimitRemaining,
      },
    };
  });
}

export async function fetchMitNewsFeed(
  deps: SourceFetchDeps = {}
): Promise<SharedFeedResult<ParsedMitNewsFeed>> {
  const url = 'https://news.mit.edu/rss/topic/artificial-intelligence2';
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 3600;

  return limiter.schedule('mit_news_rss', 'news.mit.edu', async () => {
    const res = await fetchWithConditionalCache(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
      headers: { Accept: 'application/rss+xml, application/xml, text/xml' },
    });
    const parsed = parseMitNewsRss(res.body);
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
