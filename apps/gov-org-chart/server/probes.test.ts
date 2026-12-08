import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb } from './db.js';
import { createApiServer } from './index.js';

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(staticDir: string): Promise<TestServer> {
  const server = createApiServer({ staticDir });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral test port');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('gov-org-chart deployment probes, static serving & drill mode', () => {
  let tmpRoot: string;
  let staticDir: string;
  let running: TestServer | null = null;
  const origDrill = process.env.GOV_SIMULATE_UNHEALTHY_READINESS;
  const origRevision = process.env.K_REVISION;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-probes-'));
    staticDir = path.join(tmpRoot, 'client');
    fs.mkdirSync(path.join(staticDir, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(staticDir, 'index.html'),
      '<!doctype html><html><body><div id="root"></div></body></html>'
    );
    fs.writeFileSync(path.join(staticDir, 'assets', 'app.js'), 'console.log("ok");');
    fs.writeFileSync(path.join(tmpRoot, 'secret.json'), '{"secret":"do-not-leak"}');
    delete process.env.GOV_SIMULATE_UNHEALTHY_READINESS;
    delete process.env.K_REVISION;
  });

  afterEach(async () => {
    if (running) {
      await running.close();
      running = null;
    }
    closeDb();
    if (origDrill === undefined) {
      delete process.env.GOV_SIMULATE_UNHEALTHY_READINESS;
    } else {
      process.env.GOV_SIMULATE_UNHEALTHY_READINESS = origDrill;
    }
    if (origRevision === undefined) {
      delete process.env.K_REVISION;
    } else {
      process.env.K_REVISION = origRevision;
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('serves liveness, readiness, and K_REVISION info probes', async () => {
    process.env.K_REVISION = 'gov-rev-42';
    running = await startTestServer(staticDir);

    const healthRes = await fetch(`${running.baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; status: string };
    expect(health.ok).toBe(true);
    expect(health.status).toBe('UP');

    const readyRes = await fetch(`${running.baseUrl}/api/ready`);
    expect(readyRes.status).toBe(200);
    const ready = (await readyRes.json()) as { ok: boolean; status: string; db: string };
    expect(ready.ok).toBe(true);
    expect(ready.status).toBe('UP');
    expect(ready.db).toBe('ok');

    const infoRes = await fetch(`${running.baseUrl}/api/info`);
    expect(infoRes.status).toBe(200);
    const info = (await infoRes.json()) as { surface: string; revision: string };
    expect(info.surface).toBe('gov-org-chart');
    expect(info.revision).toBe('gov-rev-42');
  });

  it('returns 503 on /api/ready while keeping /api/health 200 in drill mode', async () => {
    process.env.GOV_SIMULATE_UNHEALTHY_READINESS = 'true';
    running = await startTestServer(staticDir);

    const readyRes = await fetch(`${running.baseUrl}/api/ready`);
    expect(readyRes.status).toBe(503);
    const ready = (await readyRes.json()) as { ok: boolean; status: string; drillMode: string };
    expect(ready.ok).toBe(false);
    expect(ready.status).toBe('DOWN');
    expect(ready.drillMode).toBe('simulated_readiness_failure');

    const healthRes = await fetch(`${running.baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
  });

  it('serves static SPA assets, blocks path traversal, and preserves JSON 404s for unknown /api routes', async () => {
    running = await startTestServer(staticDir);

    const rootRes = await fetch(`${running.baseUrl}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('content-type')).toContain('text/html');
    expect(await rootRes.text()).toContain('id="root"');

    const assetRes = await fetch(`${running.baseUrl}/assets/app.js`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('cache-control')).toContain('immutable');

    const spaRouteRes = await fetch(`${running.baseUrl}/canada/bills`);
    expect(spaRouteRes.status).toBe(200);
    expect(await spaRouteRes.text()).toContain('id="root"');

    // Encoded traversal attempt must never escape staticDir
    const traversalStatus = await new Promise<number>((resolve, reject) => {
      const target = new URL(running!.baseUrl);
      const req = http.request(
        {
          hostname: target.hostname,
          port: Number(target.port),
          path: '/..%2Fsecret.json',
          method: 'GET',
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.end();
    });
    expect([403, 404]).toContain(traversalStatus);

    const apiMissingRes = await fetch(`${running.baseUrl}/api/does-not-exist`);
    expect(apiMissingRes.status).toBe(404);
    expect(apiMissingRes.headers.get('content-type')).toContain('application/json');
  });
});
