import { describe, expect, it } from 'vitest';
import { filterCompleteMonthlySeries } from '../src/shared/scoring.js';
import type { CacheAdapter } from './http.js';
import type { SaveSourceCacheInput, SourceCacheRecord } from './db.js';
import { SourceRateLimiter } from './rate-limiter.js';
import {
  fetchGithubRepoSearch,
  parseGithubSearchResponse,
  parseNpmDownloadsResponse,
} from './sources/github.js';
import { parseOpenAlexResponse, parseWorldBankResponse } from './sources/market.js';
import {
  fetchSecEdgarFormD,
  parseHnAlgoliaResponse,
  parseSecEdgarFormDResponse,
  parseTechCrunchRss,
} from './sources/venture.js';
import { parseGoogleTrendsRss, parseWikimediaPageviews } from './sources/trends.js';
import {
  parseArxivAtomFeed,
  parseCrossrefResponse,
  parseGooglePatentsXhr,
  parseHfDailyPapers,
  parseMitNewsRss,
} from './sources/frontier.js';

function createCache(): CacheAdapter {
  const store = new Map<string, SourceCacheRecord>();
  return {
    get: (url) => store.get(url),
    set: (entry: SaveSourceCacheInput) => {
      store.set(entry.url, {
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

describe('server/sources parsers & adapters', () => {
  it('parses World Bank v2 picking latest non-null observation', () => {
    const fixture = [
      { page: 1, pages: 1, total: 10 },
      [
        { date: '2026', value: null, indicator: { id: 'GB.XPD.RSDV.GD.ZS', value: 'R&D % GDP' } },
        { date: '2025', value: 2.714, indicator: { id: 'GB.XPD.RSDV.GD.ZS', value: 'R&D % GDP' } },
        { date: '2024', value: 2.61, indicator: { id: 'GB.XPD.RSDV.GD.ZS', value: 'R&D % GDP' } },
      ],
    ];
    const parsed = parseWorldBankResponse(fixture);
    expect(parsed.value).toBe(2.71);
    expect(parsed.year).toBe('2025');
    expect(parsed.indicatorLabel).toBe('R&D % GDP');
    expect(parsed.observations).toBe(2);
  });

  it('parses OpenAlex works response', () => {
    const parsed = parseOpenAlexResponse({
      meta: { count: 14820 },
      results: [
        {
          id: 'https://openalex.org/W123',
          doi: 'https://doi.org/10.1000/xyz',
          title: 'Efficient Sparse Inference Kernels',
          publication_date: '2026-11-12',
          cited_by_count: 19,
          authorships: [{ author: { display_name: 'Ada Lovelace' } }],
          primary_location: { source: { display_name: 'NeurIPS' } },
        },
      ],
    });
    expect(parsed.totalWorks).toBe(14820);
    expect(parsed.papers[0].source).toBe('openalex');
    expect(parsed.papers[0].citations).toBe(19);
    expect(parsed.papers[0].venueOrCode).toBe('NeurIPS');
  });

  it('parses SEC EDGAR Form D and sends required User-Agent header', async () => {
    let seenUa = '';
    const limiter = new SourceRateLimiter({ sleep: async () => undefined });
    const cache = createCache();
    const res = await fetchSecEdgarFormD('agent observability', {
      cache,
      limiter,
      now: () => Date.parse('2026-12-24T12:00:00.000Z'),
      fetchImpl: async (_url, init) => {
        seenUa = (init?.headers as Record<string, string>)['User-Agent'] ?? '';
        return new Response(
          JSON.stringify({
            hits: {
              total: { value: 47 },
              hits: [
                {
                  _source: {
                    display_names: ['TraceFlow Inc. (CIK 0001999123)'],
                    form: 'D',
                    file_date: '2026-12-10',
                    adsh: '0001999123-26-000004',
                    ciks: ['0001999123'],
                    biz_locations: ['San Francisco, CA'],
                  },
                },
              ],
            },
          }),
          { status: 200 }
        );
      },
    });

    expect(seenUa).toBe('StartupLaneGraph/0.1 (research@stefs-startup.com)');
    expect(res.payload.secFormDCount90d).toBe(47);
    expect(res.payload.recentFilings?.[0].entityName).toBe('TraceFlow Inc.');
    expect(res.payload.recentFilings?.[0].url).toContain(
      'https://www.sec.gov/Archives/edgar/data/1999123/000199912326000004/primary_doc.xml'
    );

    expect(parseSecEdgarFormDResponse({ hits: { total: 12, hits: [] } }).formDCount90d).toBe(12);
  });

  it('parses HN Algolia and TechCrunch Venture RSS', () => {
    const hn = parseHnAlgoliaResponse({
      nbHits: 312,
      hits: [
        {
          objectID: '44001234',
          title: 'Show HN: Deterministic Agent Replay',
          url: null,
          points: 245,
          num_comments: 92,
          author: 'pg_fan',
          created_at: '2026-12-20T15:00:00Z',
        },
      ],
    });
    expect(hn.mentions).toBe(312);
    expect(hn.links[0].url).toBe('https://news.ycombinator.com/item?id=44001234');
    expect(hn.links[0].metric).toBe('245 pts');

    const tc = parseTechCrunchRss(`
      <rss><channel>
        <item>
          <title>Agent Observability Startup Raises $30M Series A</title>
          <link>https://techcrunch.com/2026/12/agent-ops/</link>
          <pubDate>Wed, 23 Dec 2026 14:00:00 +0000</pubDate>
          <description>Tracing and sandboxes for production agents.</description>
        </item>
      </channel></rss>`);
    expect(tc.matchedLinks(['agent', 'observability'])).toHaveLength(1);
    expect(tc.matchedLinks(['geothermal'])).toHaveLength(0);
  });

  it('parses GitHub search with ETag caching and npm weekly downloads', async () => {
    const cache = createCache();
    const limiter = new SourceRateLimiter({ sleep: async () => undefined });
    const nowMs = Date.parse('2026-12-24T12:00:00.000Z');
    const prevToken = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'ghp_test_token';
    let seenAuth = '';
    try {
      const result = await fetchGithubRepoSearch('llm observability', {
        cache,
        limiter,
        now: () => nowMs,
        fetchImpl: async (_url, init) => {
          seenAuth = (init?.headers as Record<string, string>).Authorization ?? '';
          return new Response(
            JSON.stringify({
              total_count: 8420,
              items: [
                {
                  full_name: 'langfuse/langfuse',
                  html_url: 'https://github.com/langfuse/langfuse',
                  stargazers_count: 14000,
                  forks_count: 1200,
                  pushed_at: '2026-12-22T00:00:00Z',
                  language: 'TypeScript',
                  license: { spdx_id: 'MIT' },
                },
                {
                  full_name: 'old/inactive',
                  html_url: 'https://github.com/old/inactive',
                  stargazers_count: 1000,
                  pushed_at: '2025-01-01T00:00:00Z',
                },
              ],
            }),
            { status: 200, headers: { ETag: '"gh-1"', 'X-RateLimit-Remaining': '29' } }
          );
        },
      });
      expect(seenAuth).toBe('Bearer ghp_test_token');
      expect(result.payload.githubRepos).toBe(8420);
      expect(result.payload.githubStarsTop10).toBe(15000);
      expect(result.payload.githubActiveRatio).toBe(0.5);
    } finally {
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
    }

    const parsedGh = parseGithubSearchResponse({ total_count: 5, items: [] }, nowMs);
    expect(parsedGh.githubActiveRatio).toBe(0);

    const npm = parseNpmDownloadsResponse(
      {
        package: '@opentelemetry/api',
        start: '2026-11-24',
        end: '2026-12-23',
        downloads: [
          { day: '2026-12-22', downloads: 100000 },
          { day: '2026-12-23', downloads: 200000 },
        ],
      },
      '@opentelemetry/api'
    );
    expect(npm.monthlyDownloads).toBe(300000);
    expect(npm.weeklyDownloads).toBe(1050000);
  });

  it('preserves raw Wikimedia current month so scoring filters it cleanly', () => {
    const raw = parseWikimediaPageviews({
      items: [
        { timestamp: '2026110100', views: 54000 },
        { timestamp: '2026120100', views: 21000 },
        { timestamp: '2026100100', views: 48000 },
      ],
    });
    expect(raw.map((p) => p.period)).toEqual(['202610', '202611', '202612']);

    const filtered = filterCompleteMonthlySeries(raw, '2026-12-24T12:00:00.000Z');
    expect(filtered.complete.map((p) => p.period)).toEqual(['202610', '202611']);
    expect(filtered.dropped).toEqual(['202612']);

    const trends = parseGoogleTrendsRss(`
      <rss xmlns:ht="https://trends.google.com/trending/rss"><channel>
        <item>
          <title>Artificial intelligence chips</title>
          <link>https://trends.google.com/trending/item/1</link>
          <description>Semiconductor demand spike</description>
          <ht:approx_traffic>200K+</ht:approx_traffic>
        </item>
      </channel></rss>`);
    const matches = trends.matchedLinks(['artificial intelligence']);
    expect(matches).toHaveLength(1);
    expect(matches[0].metric).toBe('200K+');
  });

  it('parses arXiv, Google Patents (stripping <b> tags), Crossref, HF Papers, and MIT News', () => {
    const arxiv = parseArxivAtomFeed(
      `<?xml version="1.0" encoding="UTF-8"?>
       <feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">
         <opensearch:totalResults>214</opensearch:totalResults>
         <entry>
           <id>http://arxiv.org/abs/2612.99999v1</id>
           <published>2026-12-15T00:00:00Z</published>
           <title>Post-Quantum Lattice Signatures</title>
           <author><name>Dana Kim</name></author>
           <link href="http://arxiv.org/abs/2612.99999v1" rel="alternate"/>
           <category term="cs.CR"/>
         </entry>
       </feed>`,
      Date.parse('2026-12-24T12:00:00.000Z')
    );
    expect(arxiv.papers90d).toBe(214);
    expect(arxiv.papers[0].authors).toBe('Dana Kim');

    const patents = parseGooglePatentsXhr({
      results: {
        total_num_results: 3421,
        cluster: [
          {
            result: [
              {
                patent: {
                  title: '<b>Solid-State</b> Sulfide &amp; Electrolyte Cell',
                  snippet: 'High conductivity <b>solid</b> membrane for storage.',
                  publication_number: 'US20260123456A1',
                  assignee: '<b>IonCorp</b>',
                  publication_date: '2026-08-19',
                },
              },
            ],
          },
        ],
      },
    });
    expect(patents.patentCount).toBe(3421);
    expect(patents.papers[0].title).toBe('Solid-State Sulfide & Electrolyte Cell');
    expect(patents.links[0].subtitle).toBe('High conductivity solid membrane for storage.');
    expect(patents.papers[0].authors).toBe('IonCorp');

    const crossref = parseCrossrefResponse({
      message: {
        'total-results': 890,
        items: [
          {
            DOI: '10.1145/123456',
            title: ['<b>Formal</b> Theorem Proving with Search'],
            author: [{ given: 'Grace', family: 'Hopper' }],
            'is-referenced-by-count': 31,
            'container-title': ['POPL'],
            issued: { 'date-parts': [[2026, 6, 1]] },
          },
        ],
      },
    });
    expect(crossref.crossrefWorks).toBe(890);
    expect(crossref.papers[0].title).toBe('Formal Theorem Proving with Search');
    expect(crossref.papers[0].publishedAt).toBe('2026-06-01');

    const hf = parseHfDailyPapers([
      {
        paper: {
          id: '2612.00500',
          title: 'Causal World Models for Tactile Robotics',
          summary: 'Sim-to-real physics planning with video diffusion.',
          upvotes: 88,
          authors: [{ name: 'Kai Li' }],
          publishedAt: '2026-12-23T08:00:00Z',
        },
      },
    ]);
    const hfMatch = hf.matchKeywords(['world-models', 'tactile']);
    expect(hfMatch.hits).toBe(1);
    expect(hfMatch.papers[0].url).toBe('https://huggingface.co/papers/2612.00500');

    const mit = parseMitNewsRss(`
      <rss><channel>
        <item>
          <title>New quantum error correction code slashes overhead</title>
          <link>https://news.mit.edu/2026/quantum-qec</link>
          <pubDate>Tue, 22 Dec 2026 12:00:00 +0000</pubDate>
          <description>MIT researchers improve logical qubit fidelity.</description>
        </item>
      </channel></rss>`);
    expect(mit.matchKeywords(['quantum']).hits).toBe(1);
  });
});
