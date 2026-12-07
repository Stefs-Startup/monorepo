import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, '..');
const serverEntry = path.join(appDir, 'dist', 'server', 'server', 'index.js');

if (!fs.existsSync(serverEntry)) {
  console.error(`Missing compiled server entrypoint: ${serverEntry}. Run "npm run build" first.`);
  process.exit(1);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function startGeminiSimulator() {
  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const isAnalysis = bodyText.includes('Principal Product Researcher');

    const payload = isAnalysis
      ? {
          sentiment: {
            polarity: 'frustrated',
            score: -0.7,
            summary: 'User wants clearer live pulse feedback in TopBar with simulated metric indicator.',
            signals: ['e2e real-env verification'],
          },
          category: 'retention_opportunity',
          severity: 'medium',
          retentionInsight: {
            problem: 'Users lack an immediate at-a-glance activity indicator.',
            stickinessStrategy: 'Add an interactive Demo Civic Pulse pill inside TopBar.',
            expectedImpact: 'Improves session exploration and repeat engagement.',
          },
          reply: 'Researched retention approach: ready to build an interactive Demo Civic Pulse pill in TopBar or file a detailed report.',
          synthesizedPrompt: 'Add a subtle E2E_SIM_REAL_ENV_BADGE indicator in TopBar brand header.',
          bugReportDraft: {
            title: '[gov-top-bar] Low visibility of live civic updates',
            summary: 'Header lacks visual indicator for fresh parliamentary data.',
            stepsOrContext: 'Open `/` and inspect TopBar.',
            recommendedFix: 'Add an accessible live status pill next to title.',
          },
        }
      : {
          reasoning: 'Added E2E_SIM_REAL_ENV_BADGE inside TopBar brand header and styled in CSS.',
          reply: 'Built live prototype with the new civic pulse badge in TopBar.',
          edits: [
            {
              file: 'apps/gov-org-chart/src/components/TopBar.tsx',
              search: '<h1 className="brand-title">Government Org Chart</h1>',
              replace:
                '<h1 className="brand-title">Government Org Chart <span className="e2e-sim-pill">E2E_SIM_REAL_ENV_BADGE</span></h1>',
            },
            {
              file: 'apps/gov-org-chart/src/styles.css',
              append: true,
              replace:
                '.e2e-sim-pill { display: inline-block; margin-left: 6px; padding: 2px 8px; border-radius: 999px; background: #b91c1c; color: #fff; font-size: 11px; }',
            },
          ],
        };

    const envelope = {
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [{ text: JSON.stringify(payload) }],
          },
        },
      ],
      usageMetadata: {
        promptTokenCount: 420,
        thoughtsTokenCount: 120,
        candidatesTokenCount: 160,
      },
    };
    const out = JSON.stringify(envelope);
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(out) });
    res.end(out);
  });

  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => srv.close(() => r())),
      });
    });
  });
}

async function waitForReady(baseUrl, child) {
  for (let i = 0; i < 60; i += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Production server exited prematurely with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/ready`);
      if (res.ok) return;
    } catch {
      // Wait for listen
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for production server /api/ready');
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-e2e-real-'));
  const dbPath = path.join(tmpDir, 'gov.sqlite');
  const artifactsDir = path.join(tmpDir, 'feedback-artifacts');
  const sim = process.env.LIVE_GEMINI === '1' && process.env.GEMINI_API_KEY
    ? null
    : await startGeminiSimulator();
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const childEnv = {
    ...process.env,
    PORT: String(port),
    GOV_DB_PATH: dbPath,
    FEEDBACK_ARTIFACTS_DIR: artifactsDir,
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
    ...(sim ? { GEMINI_API_KEY: 'sim-e2e-key-placeholder', GEMINI_API_BASE_URL: sim.url } : {}),
  };

  if (sim) {
    delete childEnv.HTTP_PROXY;
    delete childEnv.HTTPS_PROXY;
    delete childEnv.http_proxy;
    delete childEnv.https_proxy;
    delete childEnv.NODE_USE_ENV_PROXY;
  }

  const child = spawn(process.execPath, [serverEntry], {
    cwd: appDir,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverLogs = '';
  child.stdout?.on('data', (d) => { serverLogs += String(d); });
  child.stderr?.on('data', (d) => { serverLogs += String(d); });

  const prevProxy = process.env.HTTP_PROXY;
  delete process.env.HTTP_PROXY;
  delete process.env.HTTPS_PROXY;

  try {
    await waitForReady(baseUrl, child);

    // 1. Health + Static host + no-cache widget check
    const readyRes = await fetch(`${baseUrl}/api/ready`);
    assert.equal(readyRes.status, 200);
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes('<cmp-feedback'), 'Expected <cmp-feedback> in production index.html');

    const widgetRes = await fetch(`${baseUrl}/cmp-feedback-widget.js`);
    assert.equal(widgetRes.status, 200);
    assert.equal(widgetRes.headers.get('cache-control'), 'no-cache');

    // 2. Feature discovery API
    const featRes = await fetch(`${baseUrl}/__feedback/features`);
    assert.equal(featRes.status, 200);
    const featJson = await featRes.json();
    assert.ok(Array.isArray(featJson.features) && featJson.features.length >= 3);

    // 3. Sentiment & retention analysis (+ pre-LLM secret scrubbing)
    const analyzeRes = await fetch(`${baseUrl}/__feedback/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Header needs live pulse indicator (debug secret AQ.Ab8RN6Secret9999999)',
        context: { featureId: 'gov-top-bar', route: '/', cssSelector: '[data-feature-id="gov-top-bar"]' },
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const analysis = await analyzeRes.json();
    assert.equal(analysis.sentiment.polarity, 'frustrated');
    assert.ok(analysis.retentionInsight.stickinessStrategy.length > 10);
    assert.ok(!JSON.stringify(analysis).includes('AQ.Ab8RN6Secret9999999'));

    // 4. Bug report choice path (scrubbed persistence without code gen)
    const repRes = await fetch(`${baseUrl}/__feedback/reports`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Header needs live pulse indicator (AQ.Ab8RN6Secret9999999)',
        context: { featureId: 'gov-top-bar', route: '/' },
        analysis,
      }),
    });
    assert.equal(repRes.status, 201);
    const repJson = await repRes.json();
    assert.match(repJson.id, /^rep-/);

    // 5. Prototype build path inside real detached git worktree (tsc + vite build)
    const jobRes = await fetch(`${baseUrl}/__feedback/jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Add live civic pulse pill to TopBar',
        synthesizedPrompt: analysis.synthesizedPrompt,
        retentionStrategy: analysis.retentionInsight.stickinessStrategy,
        context: { featureId: 'gov-top-bar', route: '/' },
      }),
    });
    assert.equal(jobRes.status, 202);
    const { jobId } = await jobRes.json();

    let jobState = null;
    for (let i = 0; i < 90; i += 1) {
      const pollRes = await fetch(`${baseUrl}/__feedback/jobs/${jobId}`);
      jobState = await pollRes.json();
      if (jobState.status === 'completed' || jobState.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(jobState?.status, 'completed', `Job failed: ${jobState?.error}\nLogs:\n${serverLogs}`);
    const artifactId = jobState.result.id;
    assert.ok(jobState.result.diff.includes('E2E_SIM_REAL_ENV_BADGE'));

    // 6. Verify real compiled Vite bundle in preview/ + HttpOnly cookie switch + clear revert
    const previewAssets = fs.readdirSync(path.join(artifactsDir, artifactId, 'preview', 'assets'));
    const jsAsset = previewAssets.find((f) => f.endsWith('.js'));
    assert.ok(jsAsset, 'Expected compiled JS bundle in preview/assets');
    const jsContent = fs.readFileSync(path.join(artifactsDir, artifactId, 'preview', 'assets', jsAsset), 'utf8');
    assert.ok(jsContent.includes('E2E_SIM_REAL_ENV_BADGE'));

    const actRes = await fetch(`${baseUrl}/__feedback/preview/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ artifactId }),
    });
    assert.equal(actRes.status, 200);
    const cookiePair = (actRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookiePair.includes(`cmp_preview_artifact=${artifactId}`));

    const previewHomeRes = await fetch(`${baseUrl}/`, { headers: { cookie: cookiePair } });
    assert.equal(previewHomeRes.status, 200);
    assert.equal(previewHomeRes.headers.get('cache-control'), 'no-store');

    const clearRes = await fetch(`${baseUrl}/__feedback/preview/clear`, { method: 'POST' });
    assert.equal(clearRes.status, 200);

    // 7. Telemetry observability check
    const telRes = await fetch(`${baseUrl}/__feedback/telemetry`);
    assert.equal(telRes.status, 200);
    const telJson = await telRes.json();
    assert.equal(telJson.completedJobs, 1);
    assert.ok(telJson.recentEvents.some((e) => e.event === 'report.submitted'));
    assert.ok(telJson.recentEvents.some((e) => e.event === 'job.completed'));

    // 8. Verify zero leaked temp git worktrees
    const wtList = execFileSync('git', ['worktree', 'list'], { cwd: appDir, encoding: 'utf8' });
    assert.equal(wtList.includes('gov-refine-wt-'), false, 'Temp worktree leaked after build');

    console.log(`✓ Real-env E2E user flow passed (server binary -> analyze -> report ${repJson.id} -> worktree build ${artifactId} -> cookie preview/clear -> telemetry)`);
  } finally {
    if (prevProxy !== undefined) process.env.HTTP_PROXY = prevProxy;
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 100));
    if (child.exitCode === null) child.kill('SIGKILL');
    if (sim) await sim.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
