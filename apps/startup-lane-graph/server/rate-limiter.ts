/**
 * Per-domain token-bucket rate limiter, concurrency cap, exponential backoff
 * on HTTP 429/5xx, and per-source health tracking.
 */

import { ALL_SIGNAL_SOURCES } from '../src/shared/scoring.js';
import type {
  SignalSourceId,
  SourceHealthStatus,
  SourceHealthSummary,
} from '../src/shared/types.js';
import { HttpError } from './http.js';

export interface DomainPolicy {
  requestsPerMinute: number;
  burst: number;
  minIntervalMs: number;
  maxConcurrency: number;
  maxRetries?: number;
  baseBackoffMs?: number;
}

export interface SourceHealthRecord {
  source: SignalSourceId;
  label: string;
  quotaHint?: string;
  status: SourceHealthStatus;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastError?: string;
  latencyMs: number | null;
  itemsFetched: number;
  rateLimitRemaining: number | null;
  cacheHits: number;
  requestsTotal: number;
  errorCount: number;
}

interface DomainBucketState {
  tokens: number;
  lastRefillMs: number;
  nextAllowedMs: number;
  inFlight: number;
  waiters: Array<() => void>;
}

export interface RateLimiterOptions {
  policies?: Partial<Record<string, DomainPolicy>>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  hasGithubToken?: () => boolean;
}

const DEFAULT_FALLBACK_POLICY: DomainPolicy = {
  requestsPerMinute: 30,
  burst: 3,
  minIntervalMs: 250,
  maxConcurrency: 2,
  maxRetries: 2,
  baseBackoffMs: 400,
};

function defaultPolicies(hasGithubToken: boolean): Record<string, DomainPolicy> {
  return {
    'api.github.com': hasGithubToken
      ? {
          requestsPerMinute: 25,
          burst: 3,
          minIntervalMs: 1200,
          maxConcurrency: 2,
          maxRetries: 2,
          baseBackoffMs: 1000,
        }
      : {
          // Strictly <= 8 req/min unauthenticated
          requestsPerMinute: 8,
          burst: 2,
          minIntervalMs: 7600,
          maxConcurrency: 1,
          maxRetries: 1,
          baseBackoffMs: 2000,
        },
    'export.arxiv.org': {
      requestsPerMinute: 20,
      burst: 1,
      minIntervalMs: 400,
      maxConcurrency: 1,
      maxRetries: 2,
      baseBackoffMs: 800,
    },
    'efts.sec.gov': {
      requestsPerMinute: 120,
      burst: 3,
      minIntervalMs: 150,
      maxConcurrency: 2,
      maxRetries: 2,
      baseBackoffMs: 500,
    },
    'api.worldbank.org': {
      requestsPerMinute: 60,
      burst: 3,
      minIntervalMs: 120,
      maxConcurrency: 2,
      maxRetries: 2,
      baseBackoffMs: 400,
    },
    'api.openalex.org': {
      requestsPerMinute: 60,
      burst: 3,
      minIntervalMs: 150,
      maxConcurrency: 2,
      maxRetries: 2,
      baseBackoffMs: 400,
    },
    'hn.algolia.com': {
      requestsPerMinute: 60,
      burst: 3,
      minIntervalMs: 120,
      maxConcurrency: 2,
      maxRetries: 2,
      baseBackoffMs: 400,
    },
    'api.npmjs.org': {
      requestsPerMinute: 60,
      burst: 3,
      minIntervalMs: 120,
      maxConcurrency: 2,
      maxRetries: 2,
      baseBackoffMs: 400,
    },
    'wikimedia.org': {
      requestsPerMinute: 60,
      burst: 3,
      minIntervalMs: 120,
      maxConcurrency: 2,
      maxRetries: 2,
      baseBackoffMs: 400,
    },
    'patents.google.com': {
      requestsPerMinute: 20,
      burst: 1,
      minIntervalMs: 300,
      maxConcurrency: 1,
      maxRetries: 1,
      baseBackoffMs: 600,
    },
    'api.crossref.org': {
      requestsPerMinute: 40,
      burst: 2,
      minIntervalMs: 150,
      maxConcurrency: 2,
      maxRetries: 2,
      baseBackoffMs: 500,
    },
    'huggingface.co': {
      requestsPerMinute: 30,
      burst: 2,
      minIntervalMs: 150,
      maxConcurrency: 1,
      maxRetries: 2,
      baseBackoffMs: 500,
    },
    'techcrunch.com': {
      requestsPerMinute: 20,
      burst: 1,
      minIntervalMs: 250,
      maxConcurrency: 1,
      maxRetries: 1,
      baseBackoffMs: 500,
    },
    'trends.google.com': {
      requestsPerMinute: 20,
      burst: 1,
      minIntervalMs: 250,
      maxConcurrency: 1,
      maxRetries: 1,
      baseBackoffMs: 500,
    },
    'news.mit.edu': {
      requestsPerMinute: 20,
      burst: 1,
      minIntervalMs: 250,
      maxConcurrency: 1,
      maxRetries: 1,
      baseBackoffMs: 500,
    },
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableError(err: unknown): {
  retryable: boolean;
  status: number | null;
  retryAfterMs: number | null;
} {
  if (err instanceof HttpError) {
    const retryable = err.status === 429 || (err.status >= 500 && err.status < 600);
    return {
      retryable,
      status: err.status,
      retryAfterMs: err.retryAfterMs,
    };
  }
  return { retryable: false, status: null, retryAfterMs: null };
}

export interface ExecuteResultMeta {
  itemsFetched?: number;
  cacheHit?: boolean;
  rateLimitRemaining?: number | null;
}

export class SourceRateLimiter {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly customPolicies: Partial<Record<string, DomainPolicy>>;
  private readonly hasGithubToken: () => boolean;
  private readonly buckets = new Map<string, DomainBucketState>();
  private readonly health = new Map<SignalSourceId, SourceHealthRecord>();

  constructor(options: RateLimiterOptions = {}) {
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
    this.customPolicies = options.policies ?? {};
    this.hasGithubToken =
      options.hasGithubToken ?? (() => Boolean(process.env.GITHUB_TOKEN?.trim()));

    for (const def of ALL_SIGNAL_SOURCES) {
      this.health.set(def.source, {
        source: def.source,
        label: def.label,
        quotaHint: def.quotaHint,
        status: 'idle',
        lastSuccessAt: null,
        lastAttemptAt: null,
        latencyMs: null,
        itemsFetched: 0,
        rateLimitRemaining: null,
        cacheHits: 0,
        requestsTotal: 0,
        errorCount: 0,
      });
    }
  }

  getPolicy(domain: string): DomainPolicy {
    const normalized = domain.toLowerCase();
    const override = this.customPolicies[normalized];
    if (override) return override;
    const defaults = defaultPolicies(this.hasGithubToken());
    return defaults[normalized] ?? DEFAULT_FALLBACK_POLICY;
  }

  private getBucket(domain: string): DomainBucketState {
    const normalized = domain.toLowerCase();
    let bucket = this.buckets.get(normalized);
    if (!bucket) {
      const policy = this.getPolicy(normalized);
      bucket = {
        tokens: policy.burst,
        lastRefillMs: this.now(),
        nextAllowedMs: 0,
        inFlight: 0,
        waiters: [],
      };
      this.buckets.set(normalized, bucket);
    }
    return bucket;
  }

  private refillBucket(bucket: DomainBucketState, policy: DomainPolicy, nowMs: number): void {
    const elapsedMs = Math.max(0, nowMs - bucket.lastRefillMs);
    if (elapsedMs > 0) {
      const refillPerMs = policy.requestsPerMinute / 60_000;
      bucket.tokens = Math.min(policy.burst, bucket.tokens + elapsedMs * refillPerMs);
      bucket.lastRefillMs = nowMs;
    }
  }

  private async acquireSlot(domain: string): Promise<void> {
    const policy = this.getPolicy(domain);
    const bucket = this.getBucket(domain);

    while (bucket.inFlight >= policy.maxConcurrency) {
      await new Promise<void>((resolve) => {
        bucket.waiters.push(resolve);
      });
    }

    bucket.inFlight += 1;

    while (true) {
      const nowMs = this.now();
      this.refillBucket(bucket, policy, nowMs);

      const waitInterval = Math.max(0, bucket.nextAllowedMs - nowMs);
      const waitToken =
        bucket.tokens >= 1
          ? 0
          : Math.ceil(((1 - bucket.tokens) / policy.requestsPerMinute) * 60_000);
      const waitMs = Math.max(waitInterval, waitToken);

      if (waitMs <= 0) {
        bucket.tokens = Math.max(0, bucket.tokens - 1);
        bucket.nextAllowedMs = nowMs + policy.minIntervalMs;
        return;
      }

      await this.sleep(waitMs);
    }
  }

  private releaseSlot(domain: string): void {
    const bucket = this.getBucket(domain);
    bucket.inFlight = Math.max(0, bucket.inFlight - 1);
    const next = bucket.waiters.shift();
    if (next) {
      next();
    }
  }

  async schedule<T>(
    sourceId: SignalSourceId,
    domain: string,
    fn: () => Promise<{ value: T; meta?: ExecuteResultMeta }>
  ): Promise<T> {
    const policy = this.getPolicy(domain);
    const maxRetries = policy.maxRetries ?? 2;
    const baseBackoffMs = policy.baseBackoffMs ?? 400;
    const startMs = this.now();
    const record = this.getOrCreateHealth(sourceId);
    record.lastAttemptAt = new Date(startMs).toISOString();
    record.requestsTotal += 1;

    let attempt = 0;
    while (true) {
      await this.acquireSlot(domain);
      let released = false;
      const releaseOnce = () => {
        if (!released) {
          released = true;
          this.releaseSlot(domain);
        }
      };

      try {
        const { value, meta } = await fn();
        const doneMs = this.now();
        record.lastSuccessAt = new Date(doneMs).toISOString();
        record.latencyMs = Math.max(0, doneMs - startMs);
        record.status = 'healthy';
        record.lastError = undefined;
        if (meta?.cacheHit) {
          record.cacheHits += 1;
        }
        if (meta?.itemsFetched !== undefined) {
          record.itemsFetched += meta.itemsFetched;
        }
        if (meta?.rateLimitRemaining !== undefined && meta.rateLimitRemaining !== null) {
          record.rateLimitRemaining = meta.rateLimitRemaining;
        }
        return value;
      } catch (err) {
        const { retryable, status, retryAfterMs } = isRetryableError(err);
        const message = err instanceof Error ? err.message : String(err);

        if (status === 429) {
          record.status = 'rate_limited';
          if (err instanceof HttpError && err.rateLimitRemaining !== null) {
            record.rateLimitRemaining = err.rateLimitRemaining;
          }
        }

        if (retryable && attempt < maxRetries) {
          attempt += 1;
          const exponential = baseBackoffMs * Math.pow(2, attempt - 1);
          const delayMs = Math.min(
            retryAfterMs !== null ? Math.max(retryAfterMs, 50) : exponential,
            15_000
          );
          record.lastError = message;
          releaseOnce();
          await this.sleep(delayMs);
          continue;
        }

        record.errorCount += 1;
        record.lastError = message;
        record.latencyMs = Math.max(0, this.now() - startMs);
        if (status !== 429) {
          record.status = record.lastSuccessAt ? 'degraded' : 'error';
        }
        throw err;
      } finally {
        releaseOnce();
      }
    }
  }

  private getOrCreateHealth(sourceId: SignalSourceId): SourceHealthRecord {
    let rec = this.health.get(sourceId);
    if (!rec) {
      rec = {
        source: sourceId,
        label: sourceId,
        status: 'idle',
        lastSuccessAt: null,
        lastAttemptAt: null,
        latencyMs: null,
        itemsFetched: 0,
        rateLimitRemaining: null,
        cacheHits: 0,
        requestsTotal: 0,
        errorCount: 0,
      };
      this.health.set(sourceId, rec);
    }
    return rec;
  }

  getSourceHealth(sourceId: SignalSourceId): SourceHealthRecord {
    const rec = this.getOrCreateHealth(sourceId);
    return { ...rec };
  }

  getAllHealthRecords(): SourceHealthRecord[] {
    return [...this.health.values()].map((rec) => ({ ...rec }));
  }

  getAllSummaries(): SourceHealthSummary[] {
    return [...this.health.values()].map((rec) => ({
      source: rec.source,
      label: rec.label,
      status: rec.status,
      lastSuccessAt: rec.lastSuccessAt,
      lastAttemptAt: rec.lastAttemptAt,
      cacheHitRate:
        rec.requestsTotal > 0
          ? Math.round((rec.cacheHits / rec.requestsTotal) * 1000) / 1000
          : 0,
      itemsFetched: rec.itemsFetched,
      errorCount: rec.errorCount,
      lastError: rec.lastError,
      quotaHint: rec.quotaHint,
    }));
  }

  resetHealth(): void {
    for (const rec of this.health.values()) {
      rec.status = 'idle';
      rec.lastSuccessAt = null;
      rec.lastAttemptAt = null;
      rec.lastError = undefined;
      rec.latencyMs = null;
      rec.itemsFetched = 0;
      rec.rateLimitRemaining = null;
      rec.cacheHits = 0;
      rec.requestsTotal = 0;
      rec.errorCount = 0;
    }
    this.buckets.clear();
  }
}

export const rateLimiter = new SourceRateLimiter();
