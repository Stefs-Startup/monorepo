/**
 * Zero-dependency HTTP fetch helpers with timeouts, ETag/If-None-Match conditional
 * caching backed by SQLite `source_cache`, Retry-After capture, and RSS/Atom XML parsers.
 */

import crypto from 'node:crypto';
import {
  getSourceCache,
  saveSourceCache,
  type SaveSourceCacheInput,
  type SourceCacheRecord,
} from './db.js';

export const DEFAULT_USER_AGENT =
  'StartupLaneGraph/0.1 (research@stefs-startup.com)';

export interface FetchOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

export class HttpError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly url: string;
  readonly retryAfterMs: number | null;
  readonly rateLimitRemaining: number | null;

  constructor(params: {
    status: number;
    statusText: string;
    url: string;
    retryAfterMs?: number | null;
    rateLimitRemaining?: number | null;
    message?: string;
  }) {
    super(
      params.message ??
        `HTTP ${params.status} ${params.statusText} for ${params.url}`
    );
    this.name = 'HttpError';
    this.status = params.status;
    this.statusText = params.statusText;
    this.url = params.url;
    this.retryAfterMs = params.retryAfterMs ?? null;
    this.rateLimitRemaining = params.rateLimitRemaining ?? null;
  }
}

export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0
      ? Math.round(seconds * 1000)
      : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isNaN(dateMs)) return null;
  return Math.max(0, dateMs - nowMs);
}

export function parseRateLimitRemaining(
  headers: Pick<Headers, 'get'>
): number | null {
  const raw =
    headers.get('x-ratelimit-remaining') ??
    headers.get('ratelimit-remaining') ??
    headers.get('x-rate-limit-remaining');
  if (!raw) return null;
  const value = Number(raw.trim());
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

function sha256Hex(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

export async function fetchTextWithTimeout(
  url: string,
  options: FetchOptions = {}
): Promise<string> {
  const { timeoutMs = 8000, headers = {}, fetchImpl = fetch } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        ...headers,
      },
    });
    if (!response.ok) {
      throw new HttpError({
        status: response.status,
        statusText: response.statusText,
        url,
        retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
        rateLimitRemaining: parseRateLimitRemaining(response.headers),
      });
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  options: FetchOptions = {}
): Promise<T> {
  const text = await fetchTextWithTimeout(url, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...options.headers,
    },
  });
  return JSON.parse(text) as T;
}

export interface CacheAdapter {
  get(url: string): SourceCacheRecord | undefined;
  set(entry: SaveSourceCacheInput): void;
}

const defaultCacheAdapter: CacheAdapter = {
  get: getSourceCache,
  set: saveSourceCache,
};

export interface ConditionalFetchOptions extends FetchOptions {
  ttlSeconds?: number;
  force?: boolean;
  useTtlCache?: boolean;
  cache?: CacheAdapter;
  now?: () => number;
}

export interface ConditionalFetchResult {
  url: string;
  body: string;
  statusCode: number;
  cacheStatus: 'fresh' | 'not_modified' | 'cached_ttl';
  etag: string | null;
  lastModified: string | null;
  contentHash: string;
  fetchedAt: string;
  expiresAt: string;
  retryAfterMs: number | null;
  rateLimitRemaining: number | null;
}

export async function fetchWithConditionalCache(
  url: string,
  options: ConditionalFetchOptions = {}
): Promise<ConditionalFetchResult> {
  const {
    timeoutMs = 8000,
    headers = {},
    ttlSeconds = 3600,
    force = false,
    useTtlCache = true,
    cache = defaultCacheAdapter,
    fetchImpl = fetch,
    now = Date.now,
  } = options;

  const existing = cache.get(url);
  const currentMs = now();

  if (existing && useTtlCache && !force) {
    const expiresMs = Date.parse(existing.expiresAt);
    if (!Number.isNaN(expiresMs) && expiresMs > currentMs) {
      return {
        url,
        body: existing.body,
        statusCode: 304,
        cacheStatus: 'cached_ttl',
        etag: existing.etag,
        lastModified: existing.lastModified,
        contentHash: existing.contentHash ?? sha256Hex(existing.body),
        fetchedAt: existing.fetchedAt,
        expiresAt: existing.expiresAt,
        retryAfterMs: null,
        rateLimitRemaining: null,
      };
    }
  }

  const reqHeaders: Record<string, string> = {
    'User-Agent': DEFAULT_USER_AGENT,
    ...headers,
  };
  if (existing && !force) {
    if (existing.etag) {
      reqHeaders['If-None-Match'] = existing.etag;
    }
    if (existing.lastModified) {
      reqHeaders['If-Modified-Since'] = existing.lastModified;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: reqHeaders,
    });

    const retryAfterMs = parseRetryAfterMs(
      response.headers.get('retry-after'),
      currentMs
    );
    const rateLimitRemaining = parseRateLimitRemaining(response.headers);
    const fetchedAt = new Date(currentMs).toISOString();
    const expiresAt = new Date(currentMs + ttlSeconds * 1000).toISOString();

    if (response.status === 304 && existing) {
      const etag = response.headers.get('etag') ?? existing.etag;
      const lastModified =
        response.headers.get('last-modified') ?? existing.lastModified;
      const contentHash = existing.contentHash ?? sha256Hex(existing.body);
      cache.set({
        url,
        etag,
        lastModified,
        body: existing.body,
        contentHash,
        fetchedAt,
        expiresAt,
      });
      return {
        url,
        body: existing.body,
        statusCode: 304,
        cacheStatus: 'not_modified',
        etag,
        lastModified,
        contentHash,
        fetchedAt,
        expiresAt,
        retryAfterMs,
        rateLimitRemaining,
      };
    }

    if (!response.ok) {
      throw new HttpError({
        status: response.status,
        statusText: response.statusText,
        url,
        retryAfterMs,
        rateLimitRemaining,
      });
    }

    const body = await response.text();
    const etag = response.headers.get('etag');
    const lastModified = response.headers.get('last-modified');
    const contentHash = sha256Hex(body);

    cache.set({
      url,
      etag,
      lastModified,
      body,
      contentHash,
      fetchedAt,
      expiresAt,
    });

    return {
      url,
      body,
      statusCode: response.status,
      cacheStatus: 'fresh',
      etag,
      lastModified,
      contentHash,
      fetchedAt,
      expiresAt,
      retryAfterMs,
      rateLimitRemaining,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJsonWithConditionalCache<T>(
  url: string,
  options: ConditionalFetchOptions = {}
): Promise<Omit<ConditionalFetchResult, 'body'> & { data: T }> {
  const res = await fetchWithConditionalCache(url, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...options.headers,
    },
  });
  return {
    url: res.url,
    data: JSON.parse(res.body) as T,
    statusCode: res.statusCode,
    cacheStatus: res.cacheStatus,
    etag: res.etag,
    lastModified: res.lastModified,
    contentHash: res.contentHash,
    fetchedAt: res.fetchedAt,
    expiresAt: res.expiresAt,
    retryAfterMs: res.retryAfterMs,
    rateLimitRemaining: res.rateLimitRemaining,
  };
}

export interface RssItem {
  title: string;
  link: string;
  pubDate: string;
  description: string;
  guid?: string;
  approxTraffic?: string;
}

export interface AtomEntry {
  id: string;
  title: string;
  link: string;
  published: string;
  updated: string;
  summary: string;
  authors: string[];
  categories: string[];
}

export function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function stripHtmlTags(input: string): string {
  return decodeXmlEntities(input)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTagRaw(block: string, tagName: string): string {
  const regex = new RegExp(
    `<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`,
    'i'
  );
  const match = regex.exec(block);
  return match ? match[1] : '';
}

function extractTagText(block: string, tagName: string): string {
  const raw = extractTagRaw(block, tagName);
  return raw ? stripHtmlTags(raw) : '';
}

function extractAtomLink(block: string): string {
  const linkTags = block.match(/<link\b[^>]*\/?>/gi) ?? [];
  let fallbackHref = '';

  for (const tag of linkTags) {
    const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!hrefMatch) continue;
    const href = decodeXmlEntities(hrefMatch[1]).trim();
    const relMatch = /\brel\s*=\s*["']([^"']+)["']/i.exec(tag);
    const rel = relMatch ? relMatch[1].toLowerCase() : 'alternate';
    if (rel === 'alternate' && href) {
      return href;
    }
    if (!fallbackHref && href) {
      fallbackHref = href;
    }
  }

  return fallbackHref || extractTagText(block, 'id');
}

function extractAllTagTexts(block: string, tagName: string): string[] {
  const regex = new RegExp(
    `<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`,
    'gi'
  );
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(block)) !== null) {
    const text = stripHtmlTags(match[1]);
    if (text) results.push(text);
  }
  return results;
}

export function parseRssItems(xml: string, limit = 25): RssItem[] {
  const items: RssItem[] = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const title = extractTagText(block, 'title');
    const link =
      extractTagText(block, 'link') || extractTagText(block, 'guid');
    const pubDate =
      extractTagText(block, 'pubDate') ||
      extractTagText(block, 'dc:date') ||
      extractTagText(block, 'published');
    const description = extractTagText(block, 'description');
    const guid = extractTagText(block, 'guid');
    const approxTraffic = extractTagText(block, 'ht:approx_traffic');

    if (title && link) {
      items.push({
        title,
        link,
        pubDate,
        description,
        guid: guid || undefined,
        approxTraffic: approxTraffic || undefined,
      });
    }
  }

  return items;
}

export function parseAtomEntries(xml: string, limit = 25): AtomEntry[] {
  const entries: AtomEntry[] = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;

  while ((match = entryRegex.exec(xml)) !== null && entries.length < limit) {
    const block = match[1];
    const id = extractTagText(block, 'id');
    const title = extractTagText(block, 'title');
    const link = extractAtomLink(block);
    const published = extractTagText(block, 'published');
    const updated = extractTagText(block, 'updated');
    const summary =
      extractTagText(block, 'summary') || extractTagText(block, 'content');

    const authorBlocks = block.match(/<author\b[^>]*>[\s\S]*?<\/author>/gi) ?? [];
    const authors = authorBlocks
      .map((ab) => extractTagText(ab, 'name'))
      .filter((name) => name.length > 0);

    const categories: string[] = [];
    const catRegex = /<category\b[^>]*\bterm\s*=\s*["']([^"']+)["'][^>]*\/?>/gi;
    let catMatch: RegExpExecArray | null;
    while ((catMatch = catRegex.exec(block)) !== null) {
      categories.push(decodeXmlEntities(catMatch[1]));
    }
    if (categories.length === 0) {
      categories.push(...extractAllTagTexts(block, 'category'));
    }

    if (title && (link || id)) {
      entries.push({
        id: id || link,
        title,
        link: link || id,
        published: published || updated,
        updated: updated || published,
        summary,
        authors,
        categories,
      });
    }
  }

  return entries;
}
