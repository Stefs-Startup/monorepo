import { getCountrySnapshot } from './db.js';
import {
  getAvailableCountries,
  SNAPSHOT_MAX_AGE_MS,
  syncCountryConditional,
} from './registry.js';

export const DAILY_INTERVAL_MS = SNAPSHOT_MAX_AGE_MS;

export interface CountrySyncSummary {
  countryCode: string;
  updated: boolean;
  skipped?: boolean;
  error?: string;
}

export async function checkAndSyncAllCountries(
  maxAgeMs: number = DAILY_INTERVAL_MS
): Promise<CountrySyncSummary[]> {
  const countries = getAvailableCountries().filter((c) => c.available);
  const results: CountrySyncSummary[] = [];

  for (const country of countries) {
    try {
      const snapshot = getCountrySnapshot(country.countryCode);
      if (snapshot) {
        const lastCheckedMs = Date.parse(snapshot.lastCheckedAt || snapshot.fetchedAt);
        if (!Number.isNaN(lastCheckedMs) && Date.now() - lastCheckedMs < maxAgeMs) {
          results.push({
            countryCode: country.countryCode,
            updated: false,
            skipped: true,
          });
          continue;
        }
      }

      const syncResult = await syncCountryConditional(country.countryCode);
      results.push({
        countryCode: country.countryCode,
        updated: syncResult.updated,
      });
    } catch (err) {
      results.push({
        countryCode: country.countryCode,
        updated: false,
        error: err instanceof Error ? err.message : 'Sync failed',
      });
    }
  }

  return results;
}

export function startDailyScheduler(
  intervalMs: number = DAILY_INTERVAL_MS
): ReturnType<typeof setInterval> | null {
  if (process.env.VITEST || process.env.GOV_DISABLE_STARTUP_SYNC === 'true') {
    return null;
  }

  void checkAndSyncAllCountries(intervalMs).catch((err) => {
    console.error('Startup country sync check failed:', err);
  });

  const timer = setInterval(() => {
    void checkAndSyncAllCountries(intervalMs).catch((err) => {
      console.error('Scheduled daily country sync failed:', err);
    });
  }, intervalMs);

  timer.unref();
  return timer;
}
