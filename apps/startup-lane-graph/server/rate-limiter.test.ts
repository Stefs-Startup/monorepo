import { describe, expect, it } from 'vitest';
import { HttpError } from './http.js';
import { SourceRateLimiter } from './rate-limiter.js';

describe('server/rate-limiter', () => {
  it('enforces unauthenticated GitHub <= 8 req/min policy', () => {
    const unauth = new SourceRateLimiter({ hasGithubToken: () => false });
    const auth = new SourceRateLimiter({ hasGithubToken: () => true });

    expect(unauth.getPolicy('api.github.com').requestsPerMinute).toBeLessThanOrEqual(8);
    expect(unauth.getPolicy('api.github.com').maxConcurrency).toBe(1);
    expect(auth.getPolicy('api.github.com').requestsPerMinute).toBeGreaterThan(8);
    expect(unauth.getPolicy('export.arxiv.org').minIntervalMs).toBe(400);
  });

  it('paces sequential requests with minIntervalMs and token bucket', async () => {
    let clockMs = 1_000;
    const sleeps: number[] = [];
    const limiter = new SourceRateLimiter({
      now: () => clockMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        clockMs += ms;
      },
      policies: {
        'test.example.com': {
          requestsPerMinute: 60,
          burst: 1,
          minIntervalMs: 400,
          maxConcurrency: 1,
          maxRetries: 0,
        },
      },
    });

    await limiter.schedule('arxiv', 'test.example.com', async () => ({
      value: 'first',
      meta: { itemsFetched: 3 },
    }));
    await limiter.schedule('arxiv', 'test.example.com', async () => ({
      value: 'second',
      meta: { itemsFetched: 2, cacheHit: true, rateLimitRemaining: 9 },
    }));

    expect(sleeps.length).toBeGreaterThanOrEqual(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(400);
    const health = limiter.getSourceHealth('arxiv');
    expect(health.status).toBe('healthy');
    expect(health.itemsFetched).toBe(5);
    expect(health.cacheHits).toBe(1);
    expect(health.rateLimitRemaining).toBe(9);
  });

  it('caps domain concurrency to maxConcurrency', async () => {
    let active = 0;
    let peak = 0;
    const limiter = new SourceRateLimiter({
      policies: {
        'serial.example.com': {
          requestsPerMinute: 600,
          burst: 10,
          minIntervalMs: 0,
          maxConcurrency: 1,
        },
      },
    });

    const job = () =>
      limiter.schedule('hn_algolia', 'serial.example.com', async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 15));
        active -= 1;
        return { value: true };
      });

    await Promise.all([job(), job(), job()]);
    expect(peak).toBe(1);
  });

  it('retries 429 and 5xx with exponential backoff and Retry-After capture', async () => {
    let clockMs = 10_000;
    const sleeps: number[] = [];
    const limiter = new SourceRateLimiter({
      now: () => clockMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        clockMs += ms;
      },
      policies: {
        'backoff.example.com': {
          requestsPerMinute: 600,
          burst: 5,
          minIntervalMs: 0,
          maxConcurrency: 1,
          maxRetries: 2,
          baseBackoffMs: 250,
        },
      },
    });

    let attempts = 0;
    const value = await limiter.schedule('sec_edgar', 'backoff.example.com', async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new HttpError({
          status: 429,
          statusText: 'Too Many Requests',
          url: 'https://backoff.example.com',
          retryAfterMs: 1200,
          rateLimitRemaining: 0,
        });
      }
      if (attempts === 2) {
        throw new HttpError({
          status: 503,
          statusText: 'Service Unavailable',
          url: 'https://backoff.example.com',
        });
      }
      return { value: 'recovered', meta: { itemsFetched: 4 } };
    });

    expect(value).toBe('recovered');
    expect(attempts).toBe(3);
    expect(sleeps).toEqual([1200, 500]);
    expect(limiter.getSourceHealth('sec_edgar').status).toBe('healthy');
  });

  it('marks source error or rate_limited when retries are exhausted', async () => {
    const limiter = new SourceRateLimiter({
      sleep: async () => undefined,
      policies: {
        'down.example.com': {
          requestsPerMinute: 600,
          burst: 5,
          minIntervalMs: 0,
          maxConcurrency: 1,
          maxRetries: 1,
          baseBackoffMs: 10,
        },
      },
    });

    await expect(
      limiter.schedule('crossref', 'down.example.com', async () => {
        throw new HttpError({
          status: 502,
          statusText: 'Bad Gateway',
          url: 'https://down.example.com',
        });
      })
    ).rejects.toThrow();

    const health = limiter.getSourceHealth('crossref');
    expect(health.status).toBe('error');
    expect(health.errorCount).toBe(1);
    expect(health.lastError).toContain('502');
  });
});
