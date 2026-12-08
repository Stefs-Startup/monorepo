import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CountryGovernmentData } from '../src/shared/types.js';
import {
  closeDb,
  getCountrySnapshot,
  getSourceValidator,
  initDb,
  saveCountrySnapshot,
  saveSourceValidator,
  touchCountryCheckedAt,
} from './db.js';
import { clearGovDataCache, getCountryData } from './registry.js';
import { checkAndSyncAllCountries, startDailyScheduler } from './scheduler.js';
import {
  CANADA_ENDPOINTS,
  checkAndRefreshIfChanged,
  computeContentHash,
  fetchWithValidators,
} from './sources/canada.js';

function makeSampleData(syncedAt: string): CountryGovernmentData {
  return {
    countryCode: 'CA',
    countryName: 'Canada',
    lastSyncedAt: syncedAt,
    dataSources: [
      {
        id: 'ca-baseline',
        name: 'Baseline',
        url: 'https://example.com',
        kind: 'baseline',
        status: 'live',
        fetchedAt: syncedAt,
      },
    ],
    nodes: [],
    bills: [],
    events: [],
    news: [],
  };
}

describe('persistent SQLite DB & conditional fetching', () => {
  beforeEach(() => {
    initDb(':memory:');
    clearGovDataCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearGovDataCache();
    closeDb();
  });

  it('reads, writes, upserts, and touches country snapshots', () => {
    expect(getCountrySnapshot('CA')).toBeUndefined();

    const first = makeSampleData('2026-11-14T00:00:00.000Z');
    saveCountrySnapshot('ca', first, '2026-11-14T00:00:00.000Z');

    const loaded = getCountrySnapshot('CA');
    expect(loaded).toBeDefined();
    expect(loaded?.countryCode).toBe('CA');
    expect(loaded?.fetchedAt).toBe('2026-11-14T00:00:00.000Z');
    expect(loaded?.lastCheckedAt).toBe('2026-11-14T00:00:00.000Z');
    expect(loaded?.data.lastSyncedAt).toBe('2026-11-14T00:00:00.000Z');

    touchCountryCheckedAt('CA', '2026-11-14T12:00:00.000Z');
    const touched = getCountrySnapshot('CA');
    expect(touched?.fetchedAt).toBe('2026-11-14T00:00:00.000Z');
    expect(touched?.lastCheckedAt).toBe('2026-11-14T12:00:00.000Z');

    const updated = makeSampleData('2026-11-15T00:00:00.000Z');
    saveCountrySnapshot('CA', updated, '2026-11-15T00:00:00.000Z');
    const reloaded = getCountrySnapshot('CA');
    expect(reloaded?.fetchedAt).toBe('2026-11-15T00:00:00.000Z');
    expect(reloaded?.data.lastSyncedAt).toBe('2026-11-15T00:00:00.000Z');
  });

  it('reads and writes source validators', () => {
    const url = 'https://example.com/feed.xml';
    expect(getSourceValidator(url)).toBeUndefined();

    saveSourceValidator(url, {
      etag: '"v1"',
      lastModified: 'Sat, 14 Nov 2026 00:00:00 GMT',
      contentHash: 'abc123',
      updatedAt: '2026-11-14T00:00:00.000Z',
    });

    const saved = getSourceValidator(url);
    expect(saved).toEqual({
      url,
      etag: '"v1"',
      lastModified: 'Sat, 14 Nov 2026 00:00:00 GMT',
      contentHash: 'abc123',
      updatedAt: '2026-11-14T00:00:00.000Z',
    });

    saveSourceValidator(url, {
      etag: '"v2"',
      lastModified: null,
      contentHash: 'def456',
      updatedAt: '2026-11-15T00:00:00.000Z',
    });

    expect(getSourceValidator(url)?.etag).toBe('"v2"');
    expect(getSourceValidator(url)?.contentHash).toBe('def456');
  });

  it('sends If-None-Match / If-Modified-Since and handles 304 Not Modified', async () => {
    const url = 'https://example.com/ministry.xml';
    const body = '<Ministry><Member>PM</Member></Ministry>';
    const expectedHash = computeContentHash(body);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(body, {
          status: 200,
          headers: {
            ETag: '"etag-1"',
            'Last-Modified': 'Sat, 14 Nov 2026 01:00:00 GMT',
          },
        })
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 304,
          headers: {
            ETag: '"etag-1"',
          },
        })
      );

    vi.stubGlobal('fetch', fetchMock);

    // First fetch: 200 OK -> computes hash and saves validators
    const first = await fetchWithValidators(url);
    expect(first.status).toBe('ok');
    expect(first.changed).toBe(true);
    expect(first.contentHash).toBe(expectedHash);

    const stored = getSourceValidator(url);
    expect(stored?.etag).toBe('"etag-1"');
    expect(stored?.lastModified).toBe('Sat, 14 Nov 2026 01:00:00 GMT');
    expect(stored?.contentHash).toBe(expectedHash);

    // Second fetch: sends conditional headers and receives 304
    const second = await fetchWithValidators(url);
    expect(second.status).toBe('not_modified');
    expect(second.changed).toBe(false);

    const secondInit = fetchMock.mock.calls[1]?.[1] as RequestInit | undefined;
    const headers = secondInit?.headers as Record<string, string>;
    expect(headers['If-None-Match']).toBe('"etag-1"');
    expect(headers['If-Modified-Since']).toBe('Sat, 14 Nov 2026 01:00:00 GMT');
  });

  it('detects unchanged content via SHA-256 hash even when upstream returns 200', async () => {
    const url = 'https://example.com/bills.json';
    const body = JSON.stringify([{ BillNumber: 'C-1' }]);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => new Response(body, { status: 200 }))
    );

    const first = await fetchWithValidators(url);
    expect(first.changed).toBe(true);

    const second = await fetchWithValidators(url);
    expect(second.status).toBe('ok');
    expect(second.changed).toBe(false);
  });

  it('skips full rebuild in checkAndRefreshIfChanged when all feeds return 304', async () => {
    const initialFetchedAt = '2026-11-10T00:00:00.000Z';
    const existing = makeSampleData(initialFetchedAt);
    saveCountrySnapshot('CA', existing, initialFetchedAt);

    saveSourceValidator(CANADA_ENDPOINTS.ministryXml, {
      etag: '"m-1"',
      contentHash: 'hash-m',
    });

    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 304 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await checkAndRefreshIfChanged('CA');
    expect(result.updated).toBe(false);
    expect(result.data.lastSyncedAt).toBe(initialFetchedAt);

    const after = getCountrySnapshot('CA');
    expect(after?.fetchedAt).toBe(initialFetchedAt);
    expect(after?.lastCheckedAt).not.toBe(initialFetchedAt);
    expect(fetchMock).toHaveBeenCalledTimes(9);
  });

  it('hydrates getCountryData from DB snapshot immediately on cold start without upstream fetch', async () => {
    const recentIso = new Date().toISOString();
    saveCountrySnapshot('CA', makeSampleData(recentIso), recentIso);

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await getCountryData('CA', false);
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.cached).toBe(true);
      expect(result.data.lastSyncedAt).toBe(recentIso);
      expect(result.data.dataSources[0]?.status).toBe('cached');
    }
    expect(fetchMock).not.toHaveBeenCalled();

    const syncSummary = await checkAndSyncAllCountries();
    expect(syncSummary).toEqual([{ countryCode: 'CA', updated: false, skipped: true }]);
    expect(startDailyScheduler()).toBeNull();
  });
});
