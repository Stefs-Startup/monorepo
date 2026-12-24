import { describe, expect, it } from 'vitest';
import {
  HttpError,
  fetchTextWithTimeout,
  fetchWithConditionalCache,
  parseAtomEntries,
  parseRateLimitRemaining,
  parseRetryAfterMs,
  parseRssItems,
  stripHtmlTags,
  type CacheAdapter,
} from './http.js';
import type { SaveSourceCacheInput, SourceCacheRecord } from './db.js';

function createMemoryCache(): CacheAdapter {
  const map = new Map<string, SourceCacheRecord>();
  return {
    get(url: string) {
      return map.get(url);
    },
    set(entry: SaveSourceCacheInput) {
      map.set(entry.url, {
        url: entry.url,
        etag: entry.etag ?? null,
        lastModified: entry.lastModified ?? null,
        body: entry.body,
        contentHash: entry.contentHash ?? null,
        fetchedAt: entry.fetchedAt,
        expiresAt: entry.expiresAt,
      });
    },
  };
}

describe('server/http', () => {
  it('parses Retry-After seconds and HTTP dates plus rate-limit headers', () => {
    const baseMs = Date.parse('2026-12-24T12:00:00.000Z');
    expect(parseRetryAfterMs('12', baseMs)).toBe(12_000);
    expect(parseRetryAfterMs('Thu, 24 Dec 2026 12:00:30 GMT', baseMs)).toBe(30_000);
    expect(parseRetryAfterMs('invalid', baseMs)).toBeNull();
    const headers = new Headers({ 'X-RateLimit-Remaining': '42' });
    expect(parseRateLimitRemaining(headers)).toBe(42);
  });

  it('captures HttpError metadata on non-2xx responses and aborts on timeout', async () => {
    const fetch429: typeof fetch = async () =>
      new Response('slow down', {
        status: 429,
        statusText: 'Too Many Requests',
        headers: {
          'Retry-After': '5',
          'X-RateLimit-Remaining': '0',
        },
      });

    await expect(
      fetchTextWithTimeout('https://api.example.com/data', { fetchImpl: fetch429 })
    ).rejects.toMatchObject({
      name: 'HttpError',
      status: 429,
      retryAfterMs: 5000,
      rateLimitRemaining: 0,
    } satisfies Partial<HttpError>);

    const slowFetch: typeof fetch = async (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });

    await expect(
      fetchTextWithTimeout('https://api.example.com/slow', {
        timeoutMs: 25,
        fetchImpl: slowFetch,
      })
    ).rejects.toThrow();
  });

  it('supports TTL cache hits, ETag If-None-Match, 304 reuse, and force refresh', async () => {
    const cache = createMemoryCache();
    let clockMs = Date.parse('2026-12-24T12:00:00.000Z');
    const seenHeaders: Array<Record<string, string>> = [];
    let callCount = 0;

    const mockFetch: typeof fetch = async (_url, init) => {
      callCount += 1;
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      if (callCount === 1) {
        return new Response(JSON.stringify({ total_count: 100 }), {
          status: 200,
          headers: {
            ETag: '"etag-v1"',
            'Last-Modified': 'Thu, 24 Dec 2026 11:00:00 GMT',
          },
        });
      }
      if (callCount === 2) {
        expect((init?.headers as Record<string, string>)['If-None-Match']).toBe('"etag-v1"');
        return new Response(null, {
          status: 304,
          headers: { ETag: '"etag-v1"' },
        });
      }
      return new Response(JSON.stringify({ total_count: 150 }), {
        status: 200,
        headers: { ETag: '"etag-v2"' },
      });
    };

    const first = await fetchWithConditionalCache('https://api.github.com/test', {
      cache,
      fetchImpl: mockFetch,
      now: () => clockMs,
      ttlSeconds: 60,
    });
    expect(first.cacheStatus).toBe('fresh');
    expect(first.etag).toBe('"etag-v1"');
    expect(callCount).toBe(1);

    // Within TTL -> zero network requests
    clockMs += 30_000;
    const second = await fetchWithConditionalCache('https://api.github.com/test', {
      cache,
      fetchImpl: mockFetch,
      now: () => clockMs,
      ttlSeconds: 60,
    });
    expect(second.cacheStatus).toBe('cached_ttl');
    expect(second.body).toBe('{"total_count":100}');
    expect(callCount).toBe(1);

    // Expired TTL -> sends If-None-Match, gets 304, reuses body
    clockMs += 60_000;
    const third = await fetchWithConditionalCache('https://api.github.com/test', {
      cache,
      fetchImpl: mockFetch,
      now: () => clockMs,
      ttlSeconds: 60,
    });
    expect(third.cacheStatus).toBe('not_modified');
    expect(third.body).toBe('{"total_count":100}');
    expect(callCount).toBe(2);

    // Force refresh -> omits If-None-Match and fetches fresh body
    const fourth = await fetchWithConditionalCache('https://api.github.com/test', {
      cache,
      fetchImpl: mockFetch,
      now: () => clockMs,
      ttlSeconds: 60,
      force: true,
    });
    expect(fourth.cacheStatus).toBe('fresh');
    expect(fourth.body).toBe('{"total_count":150}');
    expect(seenHeaders[2]['If-None-Match']).toBeUndefined();
  });

  it('parses RSS items with CDATA, entities, HTML stripping, and approx_traffic', () => {
    const rss = `<?xml version="1.0"?>
      <rss version="2.0" xmlns:ht="https://trends.google.com/trending/rss">
        <channel>
          <item>
            <title><![CDATA[AI Agents &amp; Sandboxes &#x2014; Rise]]></title>
            <link>https://techcrunch.com/2026/12/24/agents/</link>
            <pubDate>Thu, 24 Dec 2026 09:00:00 +0000</pubDate>
            <description><![CDATA[<p>Startup raises <b>$40M</b> for &quot;microVM&quot; sandboxes.</p>]]></description>
            <ht:approx_traffic>50000+</ht:approx_traffic>
          </item>
        </channel>
      </rss>`;

    const items = parseRssItems(rss, 10);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('AI Agents & Sandboxes — Rise');
    expect(items[0].description).toBe('Startup raises $40M for "microVM" sandboxes.');
    expect(items[0].approxTraffic).toBe('50000+');
    expect(stripHtmlTags('<b>Solid-State</b> &amp; Electrolyte')).toBe('Solid-State & Electrolyte');
  });

  it('parses Atom entries preferring alternate link, authors, and categories', () => {
    const atom = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <id>http://arxiv.org/abs/2612.01234v1</id>
          <published>2026-12-20T18:00:00Z</published>
          <updated>2026-12-21T10:00:00Z</updated>
          <title>Causal <b>World</b> Models &amp; Simulation</title>
          <summary>Action-conditioned video synthesis for &lt;b&gt;robotics&lt;/b&gt;.</summary>
          <author><name>Alice Chen</name></author>
          <author><name>Bob Patel</name></author>
          <link title="pdf" href="http://arxiv.org/pdf/2612.01234v1" rel="related" type="application/pdf"/>
          <link href="http://arxiv.org/abs/2612.01234v1" rel="alternate" type="text/html"/>
          <category term="cs.AI"/>
          <category term="cs.RO"/>
        </entry>
      </feed>`;

    const entries = parseAtomEntries(atom, 5);
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe('Causal World Models & Simulation');
    expect(entries[0].link).toBe('http://arxiv.org/abs/2612.01234v1');
    expect(entries[0].authors).toEqual(['Alice Chen', 'Bob Patel']);
    expect(entries[0].categories).toEqual(['cs.AI', 'cs.RO']);
  });
});
