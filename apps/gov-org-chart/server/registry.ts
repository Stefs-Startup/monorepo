import type {
  CountryCode,
  CountryGovernmentData,
  CountrySummary,
} from '../src/shared/types.js';
import { SwrCache } from './cache.js';
import { getCountrySnapshot, listChangeEvents, saveChangeEvents, saveCountrySnapshot } from './db.js';
import { computeSnapshotDiff, deriveHistoricalBillEvents } from './diff.js';
import {
  checkAndRefreshIfChanged,
  fetchCanadaGovernmentData,
  mergeChanges,
} from './sources/canada.js';

export interface CountryAdapter {
  countryCode: CountryCode;
  countryName: string;
  available: boolean;
  description: string;
  fetchData: () => Promise<CountryGovernmentData>;
  checkAndRefresh?: () => Promise<{ updated: boolean; data: CountryGovernmentData }>;
}

const ADAPTERS: CountryAdapter[] = [
  {
    countryCode: 'CA',
    countryName: 'Canada',
    available: true,
    description:
      'Federal parliamentary democracy & constitutional monarchy (Crown, Governor General, PM & Cabinet, Parliament, Supreme Court).',
    fetchData: fetchCanadaGovernmentData,
    checkAndRefresh: () => checkAndRefreshIfChanged('CA'),
  },
  {
    countryCode: 'US',
    countryName: 'United States',
    available: false,
    description: 'Federal presidential constitutional republic (coming soon).',
    fetchData: async () => {
      throw new Error('US adapter is not yet implemented');
    },
  },
  {
    countryCode: 'UK',
    countryName: 'United Kingdom',
    available: false,
    description: 'Parliamentary constitutional monarchy (coming soon).',
    fetchData: async () => {
      throw new Error('UK adapter is not yet implemented');
    },
  },
];

const FRESH_TTL_MS = 5 * 60 * 1000; // 5 minutes
const STALE_TTL_MS = 60 * 60 * 1000; // 60 minutes
export const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

const govDataCache = new SwrCache<CountryGovernmentData>(FRESH_TTL_MS, STALE_TTL_MS);
const inflightSync = new Map<string, Promise<{ updated: boolean; data: CountryGovernmentData }>>();

function markSourcesCached(data: CountryGovernmentData): CountryGovernmentData {
  return {
    ...data,
    dataSources: data.dataSources.map((s) =>
      s.status === 'live' ? { ...s, status: 'cached' } : s
    ),
  };
}

export function isDegradedFallbackSnapshot(data: CountryGovernmentData): boolean {
  const externalSources = data.dataSources.filter((s) => s.kind !== 'baseline');
  return externalSources.length > 0 && externalSources.every((s) => s.status === 'fallback');
}

export function getAvailableCountries(): CountrySummary[] {
  return ADAPTERS.map(({ countryCode, countryName, available, description }) => ({
    countryCode,
    countryName,
    available,
    description,
  }));
}

export function findCountryAdapter(code: string): CountryAdapter | undefined {
  const normalized = code.trim().toUpperCase();
  return ADAPTERS.find((a) => a.countryCode === normalized);
}

export function syncCountryConditional(
  code: string
): Promise<{ updated: boolean; data: CountryGovernmentData }> {
  const adapter = findCountryAdapter(code);
  if (!adapter || !adapter.available) {
    return Promise.reject(new Error(`No available adapter for country: ${code}`));
  }

  const cacheKey = adapter.countryCode;
  const existing = inflightSync.get(cacheKey);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    const result = adapter.checkAndRefresh
      ? await adapter.checkAndRefresh()
      : await (async () => {
          const data = await adapter.fetchData();
          saveCountrySnapshot(cacheKey, data, data.lastSyncedAt);
          return { updated: true, data };
        })();

    if (result.updated || govDataCache.getStatus(cacheKey).state === 'miss') {
      govDataCache.set(cacheKey, result.data);
    }
    return result;
  })().finally(() => {
    if (inflightSync.get(cacheKey) === promise) {
      inflightSync.delete(cacheKey);
    }
  });

  inflightSync.set(cacheKey, promise);
  return promise;
}

export async function getCountryData(
  code: string,
  forceRefresh: boolean = false
): Promise<
  | { status: 'ok'; data: CountryGovernmentData; cached: boolean }
  | { status: 'not_found' }
  | { status: 'unavailable'; countryName: string }
> {
  const adapter = findCountryAdapter(code);
  if (!adapter) {
    return { status: 'not_found' };
  }
  if (!adapter.available) {
    return { status: 'unavailable', countryName: adapter.countryName };
  }

  const cacheKey = adapter.countryCode;

  if (!forceRefresh && govDataCache.getStatus(cacheKey).state === 'miss') {
    const snapshot = getCountrySnapshot(cacheKey);
    if (snapshot) {
      if (isDegradedFallbackSnapshot(snapshot.data)) {
        try {
          const refreshed = await syncCountryConditional(cacheKey);
          if (!isDegradedFallbackSnapshot(refreshed.data)) {
            return {
              status: 'ok',
              cached: false,
              data: refreshed.data,
            };
          }
        } catch {
          // Fall through to cached snapshot if network is unreachable
        }
      }
      govDataCache.set(cacheKey, snapshot.data);
      const lastCheckedMs = Date.parse(snapshot.lastCheckedAt || snapshot.fetchedAt);
      if (Number.isNaN(lastCheckedMs) || Date.now() - lastCheckedMs >= SNAPSHOT_MAX_AGE_MS) {
        void syncCountryConditional(cacheKey).catch(() => {
          // Background conditional sync failures should not fail the request
        });
      }
      return {
        status: 'ok',
        cached: true,
        data: markSourcesCached(snapshot.data),
      };
    }
  }

  const { value, cacheState } = await govDataCache.getOrRevalidate(
    cacheKey,
    async () => {
      const prev = getCountrySnapshot(cacheKey)?.data;
      const data = await adapter.fetchData();
      if (prev) {
        const diffEvents = computeSnapshotDiff(prev, data, data.lastSyncedAt);
        if (diffEvents.length > 0) {
          saveChangeEvents(diffEvents);
        }
      }
      data.changes = mergeChanges(
        listChangeEvents(cacheKey, 50),
        deriveHistoricalBillEvents(adapter.countryCode, data.bills, 30)
      );
      saveCountrySnapshot(cacheKey, data, data.lastSyncedAt);
      return data;
    },
    { forceRefresh }
  );

  if (cacheState === 'fresh' || cacheState === 'stale') {
    return {
      status: 'ok',
      cached: true,
      data: markSourcesCached(value),
    };
  }

  return { status: 'ok', data: value, cached: false };
}

export function clearGovDataCache(): void {
  govDataCache.clear();
  inflightSync.clear();
}
