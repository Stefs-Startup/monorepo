/**
 * Zero-runtime-dependency Node 22+ HTTP + SSE server for @cmp/startup-lane-graph
 * (REQ-SLG-04, REQ-SLG-05).
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  API_PATHS,
  type ApiErrorResponse,
  type BottlenecksResponse,
  type ConnectedNodeRef,
  type FrontierCatalystRef,
  type GraphResponse,
  type HealthResponse,
  type InfoResponse,
  type IngestRefreshRequest,
  type IngestScope,
  type IngestSseEvent,
  type NodeDetailResponse,
  type NodeSummaryRef,
  type ReadyResponse,
  type SourcesStatusResponse,
} from '../src/shared/api-contract.js';
import {
  filterGraph,
  findLanePath,
  getTopBottlenecks,
} from '../src/shared/graph-query.js';
import { STARTUP_LANE_TAXONOMY } from '../src/shared/taxonomy.js';
import type {
  BottleneckSeverity,
  NodeKind,
  ProvenanceStatus,
} from '../src/shared/types.js';
import { checkDbReady, closeDb, initDb } from './db.js';
import {
  IngestOrchestrator,
  orchestrator as defaultOrchestrator,
} from './sources/orchestrator.js';

const DEFAULT_PORT = 3040;
const MAX_JSON_BODY_BYTES = 64 * 1024;
const VALID_SCOPES = new Set<IngestScope>([
  'quick',
  'all',
  'frontier',
  'continent',
  'node',
]);
const VALID_SEVERITIES = new Set<BottleneckSeverity>([
  'low',
  'moderate',
  'high',
  'critical',
]);
const VALID_NODE_KINDS = new Set<NodeKind>([
  'continent',
  'country',
  'city',
  'frontier',
]);
const VALID_FRESHNESS = new Set<ProvenanceStatus>([
  'baseline',
  'live',
  'cached',
  'stale',
  'error',
]);

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
};

export interface ApiServerOptions {
  staticDir?: string;
  orchestrator?: IngestOrchestrator;
  sseHeartbeatMs?: number;
  port?: number;
}

const startedAtMs = Date.now();

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendError(
  res: http.ServerResponse,
  statusCode: number,
  code: string,
  error: string,
  reqPath?: string,
  extraHeaders?: Record<string, string>
): void {
  const payload: ApiErrorResponse = {
    error,
    code,
    statusCode,
    path: reqPath,
    timestamp: new Date().toISOString(),
  };
  sendJson(res, statusCode, payload, extraHeaders);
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

function hasUnsafePathSequence(rawPath: string): boolean {
  const lower = rawPath.toLowerCase();
  if (
    lower.includes('%2f') ||
    lower.includes('%5c') ||
    lower.includes('%00') ||
    lower.includes('..') ||
    rawPath.includes('\\') ||
    rawPath.includes('\0')
  ) {
    return true;
  }
  return false;
}

async function tryServeStatic(
  reqMethod: string,
  rawPathname: string,
  staticRoot: string,
  res: http.ServerResponse
): Promise<boolean> {
  if (reqMethod !== 'GET' && reqMethod !== 'HEAD') {
    return false;
  }

  if (hasUnsafePathSequence(rawPathname)) {
    sendError(res, 403, 'FORBIDDEN', 'Path traversal rejected.', rawPathname);
    return true;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPathname);
  } catch {
    sendError(res, 400, 'BAD_REQUEST', 'Malformed URL path.', rawPathname);
    return true;
  }

  if (
    decodedPath.includes('\0') ||
    decodedPath.includes('\\') ||
    decodedPath.split('/').some((seg) => seg === '..')
  ) {
    sendError(res, 403, 'FORBIDDEN', 'Path traversal rejected.', rawPathname);
    return true;
  }

  const relPath = decodedPath.replace(/^\/+/, '');
  const candidate = path.resolve(staticRoot, relPath === '' ? 'index.html' : relPath);
  if (candidate !== staticRoot && !candidate.startsWith(staticRoot + path.sep)) {
    sendError(res, 403, 'FORBIDDEN', 'Path traversal rejected.', rawPathname);
    return true;
  }

  let fileToServe: string | null = null;
  try {
    const stat = await fs.promises.stat(candidate);
    if (stat.isFile()) {
      fileToServe = candidate;
    }
  } catch {
    // Fall through to SPA fallback check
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
  const cacheControl =
    relServed === 'index.html'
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

class BodyTooLargeError extends Error {}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const declaredLen = req.headers['content-length'];
  if (declaredLen !== undefined) {
    const parsedLen = Number(declaredLen);
    if (Number.isFinite(parsedLen) && parsedLen > MAX_JSON_BODY_BYTES) {
      req.resume();
      throw new BodyTooLargeError('Request payload exceeds 64 KiB limit.');
    }
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.byteLength;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        settled = true;
        chunks.length = 0;
        req.resume();
        reject(new BodyTooLargeError('Request payload exceeds 64 KiB limit.'));
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        reject(new SyntaxError('Empty JSON body.'));
        return;
      }
      try {
        resolve(JSON.parse(raw) as unknown);
      } catch (err) {
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function parseOptionalNumber(raw: string | null): number | undefined | 'invalid' {
  if (raw === null || raw.trim() === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) return 'invalid';
  return num;
}

function writeSseEvent(res: http.ServerResponse, event: IngestSseEvent): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

function buildNodeDetail(
  snapshot: GraphResponse,
  nodeId: string
): NodeDetailResponse | null {
  const nodeById = new Map(snapshot.nodes.map((n) => [n.id, n]));
  const node = nodeById.get(nodeId);
  if (!node) return null;

  const placement = snapshot.layout.nodePositions[nodeId];
  const parentNode = node.parentId ? nodeById.get(node.parentId) : undefined;

  const children: NodeSummaryRef[] = snapshot.nodes
    .filter((n) => n.parentId === nodeId)
    .map((child) => ({
      id: child.id,
      name: child.name,
      kind: child.kind,
      color: child.color,
      bottleneckScore: child.scores.bottleneck.score,
      trl: child.scores.trl,
    }));

  const incomingEdges = snapshot.edges.filter((e) => e.targetId === nodeId);
  const outgoingEdges = snapshot.edges.filter((e) => e.sourceId === nodeId);

  const connectedNodes: ConnectedNodeRef[] = [];
  for (const edge of incomingEdges) {
    const src = nodeById.get(edge.sourceId);
    if (!src) continue;
    connectedNodes.push({
      id: src.id,
      name: src.name,
      kind: src.kind,
      color: src.color,
      bottleneckScore: src.scores.bottleneck.score,
      trl: src.scores.trl,
      edgeId: edge.id,
      edgeKind: edge.kind,
      direction: 'in',
      trafficScore: edge.trafficScore,
    });
  }
  for (const edge of outgoingEdges) {
    const dst = nodeById.get(edge.targetId);
    if (!dst) continue;
    connectedNodes.push({
      id: dst.id,
      name: dst.name,
      kind: dst.kind,
      color: dst.color,
      bottleneckScore: dst.scores.bottleneck.score,
      trl: dst.scores.trl,
      edgeId: edge.id,
      edgeKind: edge.kind,
      direction: 'out',
      trafficScore: edge.trafficScore,
    });
  }

  const frontierCatalysts: FrontierCatalystRef[] = [];
  for (const edge of snapshot.edges) {
    if (edge.kind !== 'frontier_bridge') continue;
    if (edge.targetId === nodeId) {
      const front = nodeById.get(edge.sourceId);
      if (!front) continue;
      frontierCatalysts.push({
        id: front.id,
        name: front.name,
        trl: front.scores.trl,
        bridgeId: edge.id,
        mechanism: edge.mechanism ?? edge.description,
        etaYears: edge.etaYears ?? front.horizonYears ?? 5,
        catalystStrength: edge.catalystStrength ?? edge.trafficScore / 100,
      });
    } else if (edge.sourceId === nodeId) {
      const city = nodeById.get(edge.targetId);
      if (!city) continue;
      frontierCatalysts.push({
        id: city.id,
        name: city.name,
        trl: city.scores.trl,
        bridgeId: edge.id,
        mechanism: edge.mechanism ?? edge.description,
        etaYears: edge.etaYears ?? node.horizonYears ?? 5,
        catalystStrength: edge.catalystStrength ?? edge.trafficScore / 100,
      });
    }
  }

  return {
    node,
    placement,
    parent: parentNode
      ? { id: parentNode.id, name: parentNode.name, kind: parentNode.kind }
      : undefined,
    children,
    incomingEdges,
    outgoingEdges,
    connectedNodes,
    frontierCatalysts,
    provenanceSummary: node.signals.provenance,
    generatedAt: snapshot.meta.generatedAt,
  };
}

export interface ApiAppHandle {
  server: http.Server;
  orchestrator: IngestOrchestrator;
  closeSseClients: () => void;
}

export function createApiApp(options: ApiServerOptions = {}): ApiAppHandle {
  initDb();
  const staticRoot = resolveStaticDir(options.staticDir);
  const activeOrchestrator = options.orchestrator ?? defaultOrchestrator;
  const heartbeatMs = options.sseHeartbeatMs ?? 15_000;
  const serverPort = options.port ?? Number(process.env.PORT ?? DEFAULT_PORT);

  // Warm snapshot immediately on boot so cold GET /api/graph responds <100ms
  activeOrchestrator.loadInitialSnapshot();

  const sseClients = new Set<http.ServerResponse>();
  const unsubscribeOrchestrator = activeOrchestrator.subscribe((event) => {
    for (const client of sseClients) {
      writeSseEvent(client, event);
    }
  });

  const heartbeatTimer = setInterval(() => {
    if (sseClients.size === 0) return;
    const heartbeat: IngestSseEvent = {
      type: 'heartbeat',
      timestamp: new Date().toISOString(),
      ingestionRunning: activeOrchestrator.isRunning(),
    };
    for (const client of sseClients) {
      writeSseEvent(client, heartbeat);
    }
  }, heartbeatMs);
  heartbeatTimer.unref();

  const closeSseClients = () => {
    for (const client of sseClients) {
      if (!client.writableEnded) {
        client.end();
      }
    }
    sseClients.clear();
  };

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const rawUrl = req.url ?? '/';
    const rawPathname = rawUrl.split('?')[0] ?? '/';
    const url = new URL(rawUrl, 'http://localhost');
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
      // Liveness probe
      if (method === 'GET' && pathname === API_PATHS.health) {
        const payload: HealthResponse = {
          ok: true,
          status: 'ok',
          uptimeSec: Math.round((Date.now() - startedAtMs) / 1000),
          timestamp: new Date().toISOString(),
        };
        sendJson(res, 200, payload);
        return;
      }

      // Readiness probe
      if (method === 'GET' && pathname === API_PATHS.ready) {
        if (process.env.SLG_SIMULATE_UNHEALTHY_READINESS === 'true') {
          const payload: ReadyResponse = {
            ok: false,
            status: 'not_ready',
            dbReady: false,
            graphLoaded: false,
            nodeCount: 0,
            timestamp: new Date().toISOString(),
            reason: 'Simulated readiness failure (SLG_SIMULATE_UNHEALTHY_READINESS=true).',
          };
          sendJson(res, 503, payload);
          return;
        }
        const dbReady = checkDbReady();
        const snap = activeOrchestrator.getSnapshot();
        const graphLoaded = snap.nodes.length > 0;
        const ok = dbReady && graphLoaded;
        const payload: ReadyResponse = {
          ok,
          status: ok ? 'ready' : 'not_ready',
          dbReady,
          graphLoaded,
          nodeCount: snap.nodes.length,
          timestamp: new Date().toISOString(),
          reason: ok ? undefined : !dbReady ? 'SQLite readiness check failed.' : 'Graph snapshot not loaded.',
        };
        sendJson(res, ok ? 200 : 503, payload);
        return;
      }

      // Service metadata
      if (method === 'GET' && pathname === API_PATHS.info) {
        const payload: InfoResponse = {
          service: '@cmp/startup-lane-graph',
          version: process.env.APP_VERSION ?? '0.1.0',
          revision: process.env.K_REVISION ?? process.env.APP_REVISION ?? 'local-dev',
          environment: process.env.APP_ENV ?? process.env.NODE_ENV ?? 'development',
          nodeVersion: process.version,
          taxonomyVersion: STARTUP_LANE_TAXONOMY.version,
          port: serverPort,
          zeroRuntimeDeps: true,
          timestamp: new Date().toISOString(),
        };
        sendJson(res, 200, payload);
        return;
      }

      // Cached scored graph + layout
      if (method === 'GET' && pathname === API_PATHS.graph) {
        const snap = activeOrchestrator.getSnapshot();
        const continentId = url.searchParams.get('continentId') || undefined;
        const countryId = url.searchParams.get('countryId') || undefined;
        const minBottleneck = parseOptionalNumber(url.searchParams.get('minBottleneck'));
        const minTrl = parseOptionalNumber(url.searchParams.get('minTrl'));
        const maxTrl = parseOptionalNumber(url.searchParams.get('maxTrl'));
        const freshnessRaw = url.searchParams.get('freshness') || undefined;
        const includeLayout = url.searchParams.get('includeLayout') !== 'false';

        if (minBottleneck === 'invalid' || minTrl === 'invalid' || maxTrl === 'invalid') {
          sendError(res, 400, 'BAD_REQUEST', 'Numeric filter parameters must be finite numbers.', pathname);
          return;
        }
        if (
          freshnessRaw &&
          freshnessRaw !== 'all' &&
          !VALID_FRESHNESS.has(freshnessRaw as ProvenanceStatus)
        ) {
          sendError(res, 400, 'BAD_REQUEST', `Invalid freshness filter: ${freshnessRaw}`, pathname);
          return;
        }

        const hasFilter = Boolean(
          continentId ||
            countryId ||
            minBottleneck !== undefined ||
            minTrl !== undefined ||
            maxTrl !== undefined ||
            (freshnessRaw && freshnessRaw !== 'all')
        );

        if (!hasFilter) {
          if (includeLayout) {
            sendJson(res, 200, snap);
          } else {
            const { layout: _layout, ...withoutLayout } = snap;
            void _layout;
            sendJson(res, 200, withoutLayout);
          }
          return;
        }

        const filtered = filterGraph(snap, {
          continentIds: continentId ? [continentId] : undefined,
          countryIds: countryId ? [countryId] : undefined,
          minBottleneck,
          minTrl,
          maxTrl,
          freshness: freshnessRaw as 'all' | ProvenanceStatus | undefined,
        });

        const basePayload = {
          ...snap,
          nodes: filtered.nodes,
          edges: filtered.edges,
        };
        if (includeLayout) {
          sendJson(res, 200, basePayload);
        } else {
          const { layout: _layout, ...withoutLayout } = basePayload;
          void _layout;
          sendJson(res, 200, withoutLayout);
        }
        return;
      }

      // Single node detail
      const nodeMatch = /^\/api\/graph\/node\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && nodeMatch) {
        let nodeId: string;
        try {
          nodeId = decodeURIComponent(nodeMatch[1]).trim();
        } catch {
          sendError(res, 400, 'BAD_REQUEST', 'Malformed node ID encoding.', pathname);
          return;
        }
        if (!nodeId) {
          sendError(res, 400, 'BAD_REQUEST', 'Node ID is required.', pathname);
          return;
        }
        const snap = activeOrchestrator.getSnapshot();
        const detail = buildNodeDetail(snap, nodeId);
        if (!detail) {
          sendError(res, 404, 'NOT_FOUND', `Node not found: ${nodeId}`, pathname);
          return;
        }
        sendJson(res, 200, detail);
        return;
      }

      // Bottleneck leaderboard
      if (method === 'GET' && pathname === API_PATHS.bottlenecks) {
        const snap = activeOrchestrator.getSnapshot();
        const limitRaw = parseOptionalNumber(url.searchParams.get('limit'));
        const minScoreRaw = parseOptionalNumber(url.searchParams.get('minScore'));
        if (limitRaw === 'invalid' || minScoreRaw === 'invalid') {
          sendError(res, 400, 'BAD_REQUEST', 'limit and minScore must be valid numbers.', pathname);
          return;
        }
        const continentId = url.searchParams.get('continentId') || undefined;
        const severityRaw = url.searchParams.get('severity') || undefined;
        const kindRaw = url.searchParams.get('kind') || undefined;

        if (severityRaw && !VALID_SEVERITIES.has(severityRaw as BottleneckSeverity)) {
          sendError(res, 400, 'BAD_REQUEST', `Invalid severity: ${severityRaw}`, pathname);
          return;
        }
        if (kindRaw && !VALID_NODE_KINDS.has(kindRaw as NodeKind)) {
          sendError(res, 400, 'BAD_REQUEST', `Invalid kind: ${kindRaw}`, pathname);
          return;
        }

        const limit = Math.max(1, Math.min(200, Math.round(limitRaw ?? 20)));
        const severity = severityRaw as BottleneckSeverity | undefined;
        const kind = kindRaw as NodeKind | undefined;
        const result = getTopBottlenecks(snap.bottlenecks, {
          continentId,
          kind,
          minScore: minScoreRaw,
          severity,
          limit,
        });

        const payload: BottlenecksResponse = {
          items: result.items,
          total: result.total,
          filters: {
            continentId,
            kind,
            minScore: minScoreRaw,
            severity,
            limit,
          },
          generatedAt: snap.meta.generatedAt,
        };
        sendJson(res, 200, payload);
        return;
      }

      // Shortest lane path
      if (method === 'GET' && pathname === API_PATHS.path) {
        const fromId = (url.searchParams.get('from') ?? '').trim();
        const toId = (url.searchParams.get('to') ?? '').trim();
        if (!fromId || !toId) {
          sendError(
            res,
            400,
            'BAD_REQUEST',
            'Query parameters "from" and "to" are required.',
            pathname
          );
          return;
        }
        const includeFrontier = url.searchParams.get('includeFrontier') !== 'false';
        const snap = activeOrchestrator.getSnapshot();
        const nodeIds = new Set(snap.nodes.map((n) => n.id));
        if (!nodeIds.has(fromId) || !nodeIds.has(toId)) {
          sendError(
            res,
            404,
            'NOT_FOUND',
            `Unknown node ID in path query (from="${fromId}", to="${toId}").`,
            pathname
          );
          return;
        }
        const pathResult = findLanePath(snap, fromId, toId, {
          includeFrontier,
          generatedAt: snap.meta.generatedAt,
        });
        sendJson(res, 200, pathResult);
        return;
      }

      // Data sources health status
      if (method === 'GET' && pathname === API_PATHS.sourcesStatus) {
        const status: SourcesStatusResponse = activeOrchestrator.getSourcesStatus();
        sendJson(res, 200, status);
        return;
      }

      // Trigger ingestion refresh (202 Accepted)
      if (method === 'POST' && pathname === API_PATHS.ingestRefresh) {
        let body: unknown;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          if (err instanceof BodyTooLargeError) {
            sendError(res, 413, 'PAYLOAD_TOO_LARGE', err.message, pathname, {
              Connection: 'close',
            });
            return;
          }
          sendError(res, 400, 'BAD_REQUEST', 'Request body must be valid JSON.', pathname);
          return;
        }

        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendError(res, 400, 'BAD_REQUEST', 'Request body must be a JSON object.', pathname);
          return;
        }

        const raw = body as Partial<IngestRefreshRequest>;
        if (typeof raw.scope !== 'string' || !VALID_SCOPES.has(raw.scope as IngestScope)) {
          sendError(
            res,
            400,
            'BAD_REQUEST',
            'Field "scope" must be one of: quick, all, frontier, continent, node.',
            pathname
          );
          return;
        }

        const scope = raw.scope as IngestScope;
        const targetId =
          typeof raw.targetId === 'string' && raw.targetId.trim().length > 0
            ? raw.targetId.trim()
            : undefined;

        if (raw.targetId !== undefined && typeof raw.targetId !== 'string') {
          sendError(res, 400, 'BAD_REQUEST', 'Field "targetId" must be a string.', pathname);
          return;
        }
        if (scope === 'continent') {
          if (!targetId) {
            sendError(
              res,
              400,
              'BAD_REQUEST',
              'Field "targetId" is required for scope "continent".',
              pathname
            );
            return;
          }
          if (!activeOrchestrator.hasContinent(targetId)) {
            sendError(res, 404, 'NOT_FOUND', `Unknown continent: ${targetId}`, pathname);
            return;
          }
        }
        if (scope === 'node') {
          if (!targetId) {
            sendError(
              res,
              400,
              'BAD_REQUEST',
              'Field "targetId" is required for scope "node".',
              pathname
            );
            return;
          }
          if (!activeOrchestrator.hasNode(targetId)) {
            sendError(res, 404, 'NOT_FOUND', `Unknown node: ${targetId}`, pathname);
            return;
          }
        }

        const accepted = activeOrchestrator.startRefresh({
          scope,
          targetId,
          force: Boolean(raw.force),
        });
        sendJson(res, 202, accepted);
        return;
      }

      // Real-time SSE ingestion stream
      if (method === 'GET' && pathname === API_PATHS.ingestStream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          'Access-Control-Allow-Origin': '*',
        });
        res.flushHeaders();
        sseClients.add(res);

        writeSseEvent(res, {
          type: 'heartbeat',
          timestamp: new Date().toISOString(),
          ingestionRunning: activeOrchestrator.isRunning(),
        });

        for (const event of activeOrchestrator.getReplayEvents()) {
          writeSseEvent(res, event);
        }

        req.on('close', () => {
          sseClients.delete(res);
        });
        res.on('error', () => {
          sseClients.delete(res);
        });
        return;
      }

      // Unknown /api/* routes return JSON 404
      if (pathname === '/api' || pathname.startsWith('/api/')) {
        sendError(res, 404, 'NOT_FOUND', `Endpoint not found: ${pathname}`, pathname);
        return;
      }

      // Static client serving with strict traversal protection
      if (staticRoot) {
        const served = await tryServeStatic(method, rawPathname, staticRoot, res);
        if (served) {
          return;
        }
      } else if (hasUnsafePathSequence(rawPathname)) {
        sendError(res, 403, 'FORBIDDEN', 'Path traversal rejected.', rawPathname);
        return;
      }

      sendError(res, 404, 'NOT_FOUND', `Not found: ${pathname}`, pathname);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      sendError(res, 500, 'INTERNAL_ERROR', msg, pathname);
    }
  });

  server.once('close', () => {
    clearInterval(heartbeatTimer);
    unsubscribeOrchestrator();
    closeSseClients();
  });

  return { server, orchestrator: activeOrchestrator, closeSseClients };
}

export function createApiServer(options: ApiServerOptions = {}): http.Server {
  return createApiApp(options).server;
}

const isMainModule =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule && !process.env.VITEST) {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  const host = process.env.HOST ?? '127.0.0.1';
  const app = createApiApp({ port });

  app.server.listen(port, host, () => {
    console.log(`[@cmp/startup-lane-graph] API server listening on http://${host}:${port}`);
  });

  const shutdown = (signal: string) => {
    console.log(`[@cmp/startup-lane-graph] Received ${signal}, draining connections...`);
    app.closeSseClients();
    const forceTimer = setTimeout(() => {
      closeDb();
      process.exit(1);
    }, 15_000);
    forceTimer.unref();
    app.server.close(() => {
      clearTimeout(forceTimer);
      closeDb();
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
