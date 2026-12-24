/**
 * Engineering supply adapters:
 * - GitHub Search Repositories API (<= 8 req/min unauth, ETag If-None-Match cache)
 * - npm Registry Downloads API (range/last-month)
 */

import type { EvidenceLink, RepoEvidence } from '../../src/shared/types.js';
import { fetchJsonWithConditionalCache } from '../http.js';
import { rateLimiter } from '../rate-limiter.js';
import {
  makeProvenance,
  type SourceFetchDeps,
  type SourceFetchResult,
} from './shared.js';

export interface GithubRepoItem {
  full_name?: string;
  html_url?: string;
  stargazers_count?: number;
  forks_count?: number;
  pushed_at?: string;
  description?: string | null;
  language?: string | null;
  license?: { spdx_id?: string | null } | null;
}

export interface GithubSearchResponse {
  total_count?: number;
  items?: GithubRepoItem[];
}

export interface ParsedGithubResult {
  githubRepos: number;
  githubStarsTop10: number;
  githubActiveRatio: number;
  repos: RepoEvidence[];
  links: EvidenceLink[];
}

export function parseGithubSearchResponse(
  payload: GithubSearchResponse,
  nowMs: number = Date.now()
): ParsedGithubResult {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const githubRepos =
    typeof payload.total_count === 'number' && Number.isFinite(payload.total_count)
      ? Math.max(0, Math.round(payload.total_count))
      : items.length;

  let starsSum = 0;
  let activeCount = 0;
  const activeCutoffMs = nowMs - 180 * 24 * 60 * 60 * 1000;
  const repos: RepoEvidence[] = [];
  const links: EvidenceLink[] = [];

  for (const item of items.slice(0, 5)) {
    const fullName = (item.full_name ?? '').trim();
    const url = (item.html_url ?? '').trim();
    const stars =
      typeof item.stargazers_count === 'number' && Number.isFinite(item.stargazers_count)
        ? Math.max(0, Math.round(item.stargazers_count))
        : 0;
    starsSum += stars;

    const pushedMs = item.pushed_at ? Date.parse(item.pushed_at) : Number.NaN;
    if (!Number.isNaN(pushedMs) && pushedMs >= activeCutoffMs) {
      activeCount += 1;
    }

    if (!fullName || !url) continue;
    repos.push({
      fullName,
      url,
      stars,
      forks:
        typeof item.forks_count === 'number' && Number.isFinite(item.forks_count)
          ? item.forks_count
          : undefined,
      pushedAt: item.pushed_at ?? undefined,
      description: item.description ?? undefined,
      language: item.language ?? undefined,
      license: item.license?.spdx_id ?? undefined,
    });
    links.push({
      title: fullName,
      url,
      source: 'github',
      publishedAt: item.pushed_at ?? undefined,
      subtitle: item.description ?? item.language ?? 'GitHub repository',
      metric: `${stars.toLocaleString('en-US')} ★`,
    });
  }

  const githubActiveRatio =
    items.length > 0
      ? Math.round((activeCount / Math.min(items.length, 5)) * 100) / 100
      : 0;

  return {
    githubRepos,
    githubStarsTop10: starsSum,
    githubActiveRatio,
    repos,
    links,
  };
}

export interface NpmDownloadDay {
  day?: string;
  downloads?: number;
}

export interface NpmDownloadsResponse {
  package?: string;
  start?: string;
  end?: string;
  downloads?: NpmDownloadDay[];
}

export interface ParsedNpmResult {
  packageName: string;
  weeklyDownloads: number;
  monthlyDownloads: number;
  links: EvidenceLink[];
}

export function parseNpmDownloadsResponse(
  payload: NpmDownloadsResponse,
  fallbackPackageName: string
): ParsedNpmResult {
  const pkg = payload.package ?? fallbackPackageName;
  const days = Array.isArray(payload.downloads) ? payload.downloads : [];
  const monthlyDownloads = days.reduce((sum, d) => {
    const val = typeof d.downloads === 'number' && Number.isFinite(d.downloads) ? d.downloads : 0;
    return sum + Math.max(0, val);
  }, 0);
  const weeklyDownloads =
    days.length > 0 ? Math.round((monthlyDownloads * 7) / days.length) : 0;

  const url = `https://www.npmjs.com/package/${encodeURIComponent(pkg)}`;
  const links: EvidenceLink[] = [
    {
      title: `npm: ${pkg}`,
      url,
      source: 'npm',
      publishedAt: payload.end ?? undefined,
      subtitle: `${monthlyDownloads.toLocaleString('en-US')} downloads last month`,
      metric: `${weeklyDownloads.toLocaleString('en-US')}/wk`,
    },
  ];

  return {
    packageName: pkg,
    weeklyDownloads,
    monthlyDownloads,
    links,
  };
}

export async function fetchGithubRepoSearch(
  query: string,
  deps: SourceFetchDeps = {}
): Promise<SourceFetchResult> {
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&per_page=5`;
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 3600;
  const token = process.env.GITHUB_TOKEN?.trim();

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return limiter.schedule('github', 'api.github.com', async () => {
    const res = await fetchJsonWithConditionalCache<GithubSearchResponse>(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
      headers,
    });
    const parsed = parseGithubSearchResponse(res.data, (deps.now ?? Date.now)());
    const cacheHit = res.cacheStatus !== 'fresh';

    return {
      value: {
        source: 'github',
        url,
        payload: {
          githubRepos: parsed.githubRepos,
          githubStarsTop10: parsed.githubStarsTop10,
          githubActiveRatio: parsed.githubActiveRatio,
          recentRepos: parsed.repos,
          recentLinks: parsed.links,
        },
        provenance: makeProvenance({
          source: 'github',
          cacheStatus: res.cacheStatus,
          fetchedAt: res.fetchedAt,
          url,
          etag: res.etag,
          ttlSeconds,
          note: `${parsed.githubRepos.toLocaleString('en-US')} repos (${parsed.githubStarsTop10.toLocaleString('en-US')} top stars)`,
        }),
        cacheHit,
        itemsFetched: parsed.repos.length,
      },
      meta: {
        cacheHit,
        itemsFetched: parsed.repos.length,
        rateLimitRemaining: res.rateLimitRemaining,
      },
    };
  });
}

export async function fetchNpmWeeklyDownloads(
  pkg: string,
  deps: SourceFetchDeps = {}
): Promise<SourceFetchResult> {
  const url = `https://api.npmjs.org/downloads/range/last-month/${encodeURIComponent(pkg)}`;
  const limiter = deps.limiter ?? rateLimiter;
  const ttlSeconds = 6 * 3600;

  return limiter.schedule('npm', 'api.npmjs.org', async () => {
    const res = await fetchJsonWithConditionalCache<NpmDownloadsResponse>(url, {
      fetchImpl: deps.fetchImpl,
      cache: deps.cache,
      now: deps.now,
      force: deps.force,
      timeoutMs: deps.timeoutMs,
      ttlSeconds,
    });
    const parsed = parseNpmDownloadsResponse(res.data, pkg);
    const cacheHit = res.cacheStatus !== 'fresh';

    return {
      value: {
        source: 'npm',
        url,
        payload: {
          npmWeeklyDownloads: parsed.weeklyDownloads,
          recentLinks: parsed.links,
        },
        provenance: makeProvenance({
          source: 'npm',
          cacheStatus: res.cacheStatus,
          fetchedAt: res.fetchedAt,
          url,
          etag: res.etag,
          ttlSeconds,
          note: `${parsed.weeklyDownloads.toLocaleString('en-US')} weekly npm downloads (${parsed.packageName})`,
        }),
        cacheHit,
        itemsFetched: 1,
      },
      meta: {
        cacheHit,
        itemsFetched: 1,
        rateLimitRemaining: res.rateLimitRemaining,
      },
    };
  });
}
