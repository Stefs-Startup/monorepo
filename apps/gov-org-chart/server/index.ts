import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb, initDb, listChangeEvents } from './db.js';
import { createFeedbackRequestHandler, handleFeedbackRequest, resolveActivePreviewStaticRoot } from './feedback.js';
import { getAvailableCountries, getCountryData } from './registry.js';
import { startDailyScheduler } from './scheduler.js';
import { fetchBillSupportersDetail, fetchMemberCareerHistory } from './sources/canada.js';

export interface ApiServerOptions {
  staticDir?: string;
  feedbackHandler?: ReturnType<typeof createFeedbackRequestHandler>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    ...extraHeaders,
  });
  res.end(payload);
}

function resolveStaticDir(explicitDir?: string): string | null {
  const candidates = [
    explicitDir,
    process.env.STATIC_DIR,
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client'),
    path.resolve(process.cwd(), 'dist/client'),
  ].filter((dir): dir is string => Boolean(dir));

  for (const dir of candidates) {
    const resolved = path.resolve(dir);
    if (fs.existsSync(path.join(resolved, 'index.html'))) {
      return resolved;
    }
  }
  return null;
}

async function tryServeStatic(
  reqMethod: string,
  pathname: string,
  staticRoot: string,
  res: http.ServerResponse,
  forceNoStore = false
): Promise<boolean> {
  if (reqMethod !== 'GET' && reqMethod !== 'HEAD') {
    return false;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { error: 'Malformed URL path' });
    return true;
  }

  if (
    decodedPath.includes('\0') ||
    decodedPath.split(/[\\/]/).some((segment) => segment === '..')
  ) {
    sendJson(res, 403, { error: 'Forbidden' });
    return true;
  }

  const relPath = decodedPath.replace(/^\/+/, '');
  const candidate = path.resolve(staticRoot, relPath === '' ? 'index.html' : relPath);
  if (candidate !== staticRoot && !candidate.startsWith(staticRoot + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return true;
  }

  let fileToServe: string | null = null;
  try {
    const stat = await fs.promises.stat(candidate);
    if (stat.isFile()) {
      fileToServe = candidate;
    }
  } catch {
    // Fall through to SPA fallback check below.
  }

  if (!fileToServe) {
    if (path.extname(relPath) !== '') {
      return false;
    }
    const indexPath = path.join(staticRoot, 'index.html');
    if (!fs.existsSync(indexPath)) {
      return false;
    }
    fileToServe = indexPath;
  }

  const ext = path.extname(fileToServe).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const relServed = path.relative(staticRoot, fileToServe).replace(/\\/g, '/');
  const cacheControl = forceNoStore
    ? 'no-store'
    : relServed === 'index.html' || relServed === 'cmp-feedback-widget.js'
      ? 'no-cache'
      : relServed.startsWith('assets/')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=300';

  const body = await fs.promises.readFile(fileToServe);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': String(body.byteLength),
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(reqMethod === 'HEAD' ? undefined : body);
  return true;
}

export function createApiServer(options: ApiServerOptions = {}): http.Server {
  const staticRoot = resolveStaticDir(options.staticDir);
  const activeFeedbackHandler = options.feedbackHandler ?? handleFeedbackRequest;

  return http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    try {
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(
          res,
          200,
          {
            ok: true,
            status: 'UP',
            surface: 'gov-org-chart',
            timestamp: new Date().toISOString(),
          },
          { 'Cache-Control': 'no-store' }
        );
        return;
      }

      if (method === 'GET' && pathname === '/api/ready') {
        if (process.env.GOV_SIMULATE_UNHEALTHY_READINESS === 'true') {
          sendJson(
            res,
            503,
            {
              ok: false,
              status: 'DOWN',
              surface: 'gov-org-chart',
              drillMode: 'simulated_readiness_failure',
            },
            { 'Cache-Control': 'no-store' }
          );
          return;
        }
        try {
          initDb().prepare('SELECT 1 AS ok').get();
          sendJson(
            res,
            200,
            { ok: true, status: 'UP', surface: 'gov-org-chart', db: 'ok' },
            { 'Cache-Control': 'no-store' }
          );
        } catch (dbErr) {
          sendJson(
            res,
            503,
            {
              ok: false,
              status: 'DOWN',
              surface: 'gov-org-chart',
              db: 'error',
              error: dbErr instanceof Error ? dbErr.message : 'Database readiness check failed',
            },
            { 'Cache-Control': 'no-store' }
          );
        }
        return;
      }

      if (method === 'GET' && pathname === '/api/info') {
        sendJson(
          res,
          200,
          {
            surface: 'gov-org-chart',
            version: process.env.APP_VERSION ?? '0.1.0',
            revision: process.env.K_REVISION ?? process.env.APP_REVISION ?? 'local',
            environment: process.env.APP_ENV ?? 'local',
          },
          { 'Cache-Control': 'no-store' }
        );
        return;
      }

      if (method === 'GET' && pathname === '/api/countries') {
        sendJson(res, 200, getAvailableCountries(), {
          'Cache-Control': 'public, max-age=300',
        });
        return;
      }

      const refreshMatch = /^\/api\/gov\/([a-zA-Z]+)\/refresh$/.exec(pathname);
      if ((method === 'POST' || method === 'GET') && refreshMatch) {
        const result = await getCountryData(refreshMatch[1], true);
        if (result.status === 'not_found') {
          sendJson(res, 404, { error: `Unknown country code: ${refreshMatch[1]}` }, { 'Cache-Control': 'no-store' });
          return;
        }
        if (result.status === 'unavailable') {
          sendJson(res, 501, { error: `${result.countryName} data adapter is not yet implemented` }, { 'Cache-Control': 'no-store' });
          return;
        }
        sendJson(res, 200, result.data, { 'Cache-Control': 'no-store' });
        return;
      }

      const govMatch = /^\/api\/gov\/([a-zA-Z]+)$/.exec(pathname);
      if (method === 'GET' && govMatch) {
        const result = await getCountryData(govMatch[1], false);
        if (result.status === 'not_found') {
          sendJson(res, 404, { error: `Unknown country code: ${govMatch[1]}` });
          return;
        }
        if (result.status === 'unavailable') {
          sendJson(res, 501, { error: `${result.countryName} data adapter is not yet implemented` });
          return;
        }
        sendJson(res, 200, result.data, {
          'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
        });
        return;
      }

      const govChangesMatch = /^\/api\/gov\/([a-zA-Z]+)\/changes$/.exec(pathname);
      if (method === 'GET' && govChangesMatch) {
        const result = await getCountryData(govChangesMatch[1], false);
        if (result.status === 'not_found') {
          sendJson(res, 404, { error: `Unknown country code: ${govChangesMatch[1]}` });
          return;
        }
        if (result.status === 'unavailable') {
          sendJson(res, 501, { error: `${result.countryName} data adapter is not yet implemented` });
          return;
        }
        const persisted = listChangeEvents(govChangesMatch[1], 50);
        const changes = result.data.changes ?? persisted;
        sendJson(res, 200, changes, {
          'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
        });
        return;
      }

      const memberHistoryMatch = /^\/api\/members\/([^/]+)\/history$/.exec(pathname);
      if (method === 'GET' && memberHistoryMatch) {
        const personId = decodeURIComponent(memberHistoryMatch[1]).trim();
        if (!/^\d+$/.test(personId)) {
          sendJson(res, 400, { error: 'Invalid personId' });
          return;
        }
        const govResult = await getCountryData('CA', false);
        const nodes = govResult.status === 'ok' ? govResult.data.nodes : [];
        const matchedNode = nodes.find(
          (n) =>
            n.id === `ca-mp-${personId}` ||
            n.id === `ca-cabinet-${personId}` ||
            n.officialUrl?.endsWith(`/members/en/${personId}`)
        );
        const history = await fetchMemberCareerHistory(
          personId,
          matchedNode?.name ?? `Member #${personId}`,
          matchedNode?.id
        );
        sendJson(res, 200, history, {
          'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
        });
        return;
      }

      const billSupportersMatch = /^\/api\/bills\/([^/]+)\/([^/]+)\/supporters$/.exec(pathname);
      if (method === 'GET' && billSupportersMatch) {
        const session = decodeURIComponent(billSupportersMatch[1]);
        const billNumber = decodeURIComponent(billSupportersMatch[2]);
        const govResult = await getCountryData('CA', false);
        const countryData = govResult.status === 'ok' ? govResult.data : undefined;
        if (countryData) {
          const found = countryData.bills.some(
            (b) =>
              b.parliamentSession.toLowerCase() === session.toLowerCase() &&
              b.number.toUpperCase() === billNumber.toUpperCase()
          );
          if (!found) {
            sendJson(res, 404, { error: `Bill ${session}/${billNumber} not found` });
            return;
          }
        }
        const detail = await fetchBillSupportersDetail(session, billNumber, countryData);
        sendJson(res, 200, detail, {
          'Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
        });
        return;
      }

      if (await activeFeedbackHandler(req, res, pathname, url.searchParams)) {
        return;
      }

      if (pathname !== '/api' && !pathname.startsWith('/api/')) {
        const previewOverride = resolveActivePreviewStaticRoot(req);
        if (previewOverride) {
          const servedPreview = await tryServeStatic(
            method,
            pathname,
            previewOverride.staticRoot,
            res,
            true
          );
          if (servedPreview) {
            return;
          }
        }
        if (staticRoot) {
          const served = await tryServeStatic(method, pathname, staticRoot, res, false);
          if (served) {
            return;
          }
        }
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, 500, { error: message });
    }
  });
}

const isDirectRun =
  process.argv[1]?.endsWith('server/index.ts') || process.argv[1]?.endsWith('server/index.js');

if (isDirectRun && !process.env.VITEST) {
  const port = Number(process.env.PORT ?? 3001);
  const server = createApiServer();
  server.listen(port, () => {
    console.log(`gov-org-chart server listening on http://localhost:${port}`);
    startDailyScheduler();
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, draining connections...`);
    const forceTimer = setTimeout(() => {
      closeDb();
      process.exit(1);
    }, 15_000);
    forceTimer.unref();
    server.close(() => {
      clearTimeout(forceTimer);
      closeDb();
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
