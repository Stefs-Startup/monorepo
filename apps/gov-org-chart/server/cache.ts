export interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class TtlCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();

  constructor(private readonly defaultTtlMs: number = 10 * 60 * 1000) {}

  get(key: string, now: number = Date.now()): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (now >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number = this.defaultTtlMs, now: number = Date.now()): void {
    this.store.set(key, {
      value,
      expiresAt: now + ttlMs,
    });
  }

  /**
   * Returns a cached value if still valid, or deduplicates concurrent
   * upstream fetches under a single in-flight Promise.
   */
  async getOrFetch(
    key: string,
    fetcher: () => Promise<T>,
    shouldCache: (value: T) => boolean = () => true,
    ttlMs: number = this.defaultTtlMs,
    now: number = Date.now()
  ): Promise<T> {
    const cached = this.get(key, now);
    if (cached !== undefined) {
      return cached;
    }

    const existing = this.inflight.get(key);
    if (existing) {
      return existing;
    }

    const promise = fetcher()
      .then((value) => {
        if (shouldCache(value)) {
          this.set(key, value, ttlMs);
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === promise) {
          this.inflight.delete(key);
        }
      });

    this.inflight.set(key, promise);
    return promise;
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
    this.inflight.clear();
  }
}

export interface SwrEntry<T> {
  value: T;
  freshUntil: number;
  staleUntil: number;
}

export type SwrLookupResult<T> =
  | { state: 'fresh'; value: T }
  | { state: 'stale'; value: T }
  | { state: 'miss' };

export interface SwrRevalidateOptions {
  forceRefresh?: boolean;
  now?: number;
  onRevalidateError?: (err: unknown) => void;
}

/**
 * Stale-While-Revalidate cache with in-flight Promise deduplication.
 * - [0, freshTtlMs): fresh hit (returned immediately, no upstream fetch)
 * - [freshTtlMs, staleTtlMs): stale hit (returned immediately, background revalidation triggered)
 * - >= staleTtlMs or empty: miss (awaits deduplicated upstream fetch)
 */
export class SwrCache<T> {
  private readonly store = new Map<string, SwrEntry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();
  private readonly staleTtlMs: number;

  constructor(
    private readonly freshTtlMs: number = 5 * 60 * 1000,
    staleTtlMs: number = 60 * 60 * 1000
  ) {
    this.staleTtlMs = Math.max(freshTtlMs, staleTtlMs);
  }

  getStatus(key: string, now: number = Date.now()): SwrLookupResult<T> {
    const entry = this.store.get(key);
    if (!entry) return { state: 'miss' };
    if (now >= entry.staleUntil) {
      this.store.delete(key);
      return { state: 'miss' };
    }
    if (now < entry.freshUntil) {
      return { state: 'fresh', value: entry.value };
    }
    return { state: 'stale', value: entry.value };
  }

  set(key: string, value: T, now: number = Date.now()): void {
    this.store.set(key, {
      value,
      freshUntil: now + this.freshTtlMs,
      staleUntil: now + this.staleTtlMs,
    });
  }

  hasInflight(key: string): boolean {
    return this.inflight.has(key);
  }

  private startInflight(key: string, fetcher: () => Promise<T>, nowProvider?: () => number): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) {
      return existing;
    }

    const promise = fetcher()
      .then((value) => {
        this.set(key, value, nowProvider ? nowProvider() : Date.now());
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === promise) {
          this.inflight.delete(key);
        }
      });

    this.inflight.set(key, promise);
    return promise;
  }

  async getOrRevalidate(
    key: string,
    fetcher: () => Promise<T>,
    options: SwrRevalidateOptions = {}
  ): Promise<{ value: T; cacheState: 'fresh' | 'stale' | 'miss' }> {
    const { forceRefresh = false, now = Date.now(), onRevalidateError } = options;

    if (forceRefresh) {
      this.store.delete(key);
      this.inflight.delete(key);
      const value = await this.startInflight(key, fetcher);
      return { value, cacheState: 'miss' };
    }

    const lookup = this.getStatus(key, now);
    if (lookup.state === 'fresh') {
      return { value: lookup.value, cacheState: 'fresh' };
    }

    if (lookup.state === 'stale') {
      // Trigger deduplicated background revalidation without blocking the caller.
      this.startInflight(key, fetcher).catch((err) => {
        onRevalidateError?.(err);
      });
      return { value: lookup.value, cacheState: 'stale' };
    }

    const value = await this.startInflight(key, fetcher);
    return { value, cacheState: 'miss' };
  }

  delete(key: string): void {
    this.store.delete(key);
    this.inflight.delete(key);
  }

  clear(): void {
    this.store.clear();
    this.inflight.clear();
  }
}
