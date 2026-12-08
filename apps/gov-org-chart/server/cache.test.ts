import { describe, expect, it, vi } from 'vitest';
import { SwrCache, TtlCache } from './cache.js';

describe('TtlCache', () => {
  it('returns cached value before expiry and undefined after expiry', () => {
    const cache = new TtlCache<string>(1000);
    cache.set('k', 'v', 1000, 100);
    expect(cache.get('k', 500)).toBe('v');
    expect(cache.get('k', 1100)).toBeUndefined();
  });

  it('deduplicates concurrent getOrFetch calls under one upstream fetch', async () => {
    const cache = new TtlCache<number>(10_000);
    let resolveFetch!: (value: number) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          resolveFetch = resolve;
        })
    );

    const p1 = cache.getOrFetch('key', fetcher);
    const p2 = cache.getOrFetch('key', fetcher);
    const p3 = cache.getOrFetch('key', fetcher);

    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFetch(42);

    await expect(Promise.all([p1, p2, p3])).resolves.toEqual([42, 42, 42]);
    // Subsequent call uses cached value
    await expect(cache.getOrFetch('key', fetcher)).resolves.toBe(42);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not cache when shouldCache returns false and cleans up inflight on error', async () => {
    const cache = new TtlCache<string>(10_000);
    const fallbackFetcher = vi.fn(async () => 'fallback');
    await expect(
      cache.getOrFetch('k', fallbackFetcher, (v) => v !== 'fallback')
    ).resolves.toBe('fallback');
    expect(cache.get('k')).toBeUndefined();

    const failingFetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce('recovered');

    await expect(cache.getOrFetch('k2', failingFetcher)).rejects.toThrow('network error');
    await expect(cache.getOrFetch('k2', failingFetcher)).resolves.toBe('recovered');
    expect(failingFetcher).toHaveBeenCalledTimes(2);
  });
});

describe('SwrCache', () => {
  it('returns fresh hits without calling fetcher', async () => {
    const cache = new SwrCache<string>(5_000, 60_000);
    cache.set('CA', 'fresh-data', 1_000);

    const fetcher = vi.fn(async () => 'new-data');
    const res = await cache.getOrRevalidate('CA', fetcher, { now: 4_000 });

    expect(res).toEqual({ value: 'fresh-data', cacheState: 'fresh' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('returns stale data immediately and triggers a single background revalidation', async () => {
    const cache = new SwrCache<string>(5_000, 60_000);
    cache.set('CA', 'stale-data', 1_000);

    let resolveBg!: (value: string) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveBg = resolve;
        })
    );

    // At t=10_000, entry is past freshUntil (6_000) but before staleUntil (61_000)
    const r1 = await cache.getOrRevalidate('CA', fetcher, { now: 10_000 });
    const r2 = await cache.getOrRevalidate('CA', fetcher, { now: 10_050 });

    expect(r1).toEqual({ value: 'stale-data', cacheState: 'stale' });
    expect(r2).toEqual({ value: 'stale-data', cacheState: 'stale' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.hasInflight('CA')).toBe(true);

    resolveBg('revalidated-data');
    // Flush microtasks so background .then/.finally settle
    await new Promise((r) => setTimeout(r, 0));

    expect(cache.hasInflight('CA')).toBe(false);
    const r3 = await cache.getOrRevalidate('CA', fetcher);
    expect(r3).toEqual({ value: 'revalidated-data', cacheState: 'fresh' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('awaits deduplicated fetch when expired or empty', async () => {
    const cache = new SwrCache<string>(5_000, 60_000);
    cache.set('CA', 'old-data', 1_000);

    let resolveFetch!: (value: string) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveFetch = resolve;
        })
    );

    // At t=70_000, entry is past staleUntil (61_000) -> miss
    const p1 = cache.getOrRevalidate('CA', fetcher, { now: 70_000 });
    const p2 = cache.getOrRevalidate('CA', fetcher, { now: 70_000 });

    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFetch('fresh-after-expiry');

    const [res1, res2] = await Promise.all([p1, p2]);
    expect(res1).toEqual({ value: 'fresh-after-expiry', cacheState: 'miss' });
    expect(res2).toEqual({ value: 'fresh-after-expiry', cacheState: 'miss' });
  });

  it('bypasses cache on forceRefresh', async () => {
    const cache = new SwrCache<string>(5_000, 60_000);
    cache.set('CA', 'cached-data', 1_000);

    const fetcher = vi.fn(async () => 'forced-data');
    const res = await cache.getOrRevalidate('CA', fetcher, {
      forceRefresh: true,
      now: 2_000,
    });

    expect(res).toEqual({ value: 'forced-data', cacheState: 'miss' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('handles background revalidation errors gracefully without losing stale value', async () => {
    const cache = new SwrCache<string>(5_000, 60_000);
    cache.set('CA', 'stale-data', 1_000);

    const onRevalidateError = vi.fn();
    const fetcher = vi.fn(async () => {
      throw new Error('upstream 503');
    });

    const res = await cache.getOrRevalidate('CA', fetcher, {
      now: 10_000,
      onRevalidateError,
    });
    expect(res).toEqual({ value: 'stale-data', cacheState: 'stale' });

    await new Promise((r) => setTimeout(r, 0));
    expect(onRevalidateError).toHaveBeenCalledTimes(1);
    expect(cache.hasInflight('CA')).toBe(false);
    expect(cache.getStatus('CA', 10_100)).toEqual({ state: 'stale', value: 'stale-data' });
  });
});
