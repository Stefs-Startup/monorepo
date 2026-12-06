import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFeedbackRequestHandler } from './feedback.js';
import {
  applyEditToContent,
  DEFAULT_MODEL,
  extractGeminiCandidateText,
  extractPatchedFilesFromDiff,
  extractPreviewArtifactId,
  FEATURE_MANIFESTS,
  isPathAllowedByManifest,
  parseFeatureAnalysisResponse,
  parseModelPatchResponse,
  scrubFeedbackText,
} from './feedback-core.js';
import { findRepoRoot } from './feedback-worktree.js';
import { createApiServer } from './index.js';

const execFileAsync = promisify(execFile);

async function listenServer(server: http.Server): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe('EXP-006 pure core unit tests', () => {
  it('enforces FeatureManifest path fences and blocks traversal/reserved paths', () => {
    const manifest = FEATURE_MANIFESTS['gov-top-bar'];
    expect(isPathAllowedByManifest('apps/gov-org-chart/src/components/TopBar.tsx', manifest)).toBe(true);
    expect(isPathAllowedByManifest('apps/gov-org-chart/src/styles.css', manifest)).toBe(true);

    const blocked = [
      'apps/gov-org-chart/server/index.ts',
      'apps/gov-org-chart/src/components/../server/index.ts',
      '../../etc/passwd',
      '/etc/passwd',
      '.git/HEAD',
      '.env',
      'apps/gov-org-chart/.env',
      '.feedback-artifacts/art-1/meta.json',
      'apps/gov-org-chart/src/%2e%2e/server/index.ts',
      'apps/gov-org-chart\\src\\components\\TopBar.tsx',
    ];
    for (const bad of blocked) {
      expect(isPathAllowedByManifest(bad, manifest)).toBe(false);
    }
  });

  it('scrubs AQ., AIza, sk-, Bearer, ghp_, api_key=, and email secrets', () => {
    const raw = [
      'gemini=AQ.Ab8RN6SuperSecretKeyValue12345',
      'old=AIzaSyDummyKeyValue1234567890abcdef',
      'openai=sk-proj-supersecret123456',
      'auth=Bearer tok_secret_abc_999',
      'pat=ghp_abcdef1234567890abcd',
      'mail=ceo@canada.example.org',
    ].join(' | ');
    const clean = scrubFeedbackText(raw);
    expect(clean).not.toContain('AQ.Ab8RN6Super');
    expect(clean).not.toContain('AIzaSyDummy');
    expect(clean).not.toContain('sk-proj-super');
    expect(clean).not.toContain('tok_secret_abc');
    expect(clean).not.toContain('ghp_abcdef');
    expect(clean).not.toContain('ceo@canada.example.org');
  });

  it('applies exact search/replace and CSS append edits deterministically', () => {
    const res1 = applyEditToContent('const a = 1;\n', {
      file: 'TopBar.tsx',
      search: 'const a = 1;',
      replace: 'const a = 2;',
    });
    expect(res1.ok).toBe(true);
    if (res1.ok) expect(res1.nextContent).toBe('const a = 2;\n');

    const res2 = applyEditToContent(':root { --x: 1; }', {
      file: 'styles.css',
      append: true,
      replace: '.topbar { border-top: 3px solid #b91c1c; }',
    });
    expect(res2.ok).toBe(true);
    if (res2.ok) expect(res2.nextContent).toContain('EXP-006 Refinement');

    const resFail = applyEditToContent('hello world', {
      file: 'TopBar.tsx',
      search: 'missing snippet',
      replace: 'x',
    });
    expect(resFail.ok).toBe(false);
  });

  it('parses raw and markdown-fenced Gemini JSON outputs and extracts diff filenames', () => {
    const fenced = '```json\n{"reasoning":"R1","reply":"Done","edits":[{"file":"apps/gov-org-chart/src/styles.css","append":true,"replace":"body{}"}]}\n```';
    const parsed = parseModelPatchResponse(fenced);
    expect(parsed?.reasoning).toBe('R1');
    expect(parsed?.edits.length).toBe(1);

    expect(extractPreviewArtifactId('foo=1; cmp_preview_artifact=art-1234abcd; path=/')).toBe('art-1234abcd');
    expect(extractPreviewArtifactId('cmp_preview_artifact=../bad')).toBeNull();

    const files = extractPatchedFilesFromDiff(
      'diff --git a/apps/gov-org-chart/src/components/TopBar.tsx b/apps/gov-org-chart/src/components/TopBar.tsx\n--- a/x\n+++ b/x\n'
    );
    expect(files).toEqual(['apps/gov-org-chart/src/components/TopBar.tsx']);
  });

  it('extracts Gemini candidate JSON text while ignoring thought parts and capturing token metadata', () => {
    const extracted = extractGeminiCandidateText({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [
              { thought: true, text: 'Internal thinking...' },
              { text: '{"reasoning":"Ok","reply":"Done","edits":[]}' },
            ],
          },
        },
      ],
      usageMetadata: {
        promptTokenCount: 1200,
        thoughtsTokenCount: 450,
        candidatesTokenCount: 180,
      },
    });
    expect(extracted.text).toBe('{"reasoning":"Ok","reply":"Done","edits":[]}');
    expect(extracted.finishReason).toBe('STOP');
    expect(extracted.promptTokens).toBe(1200);
    expect(extracted.thoughtsTokens).toBe(450);
    expect(extracted.outputTokens).toBe(180);
  });

  it('parses sentiment, retention strategy, synthesizedPrompt, and bugReportDraft while scrubbing secrets', () => {
    const raw = JSON.stringify({
      sentiment: {
        polarity: 'frustrated',
        score: -0.7,
        summary: 'User finds the live feed boring with Bearer secret_123.',
        signals: ['boring as hell'],
      },
      category: 'retention_opportunity',
      severity: 'high',
      retentionInsight: {
        problem: 'Static text density causes users to skim and bounce.',
        stickinessStrategy: 'Add color-coded vote margin bars and interactive stage filters.',
        expectedImpact: '+25% click-through into bills',
      },
      reply: 'Let us turn the feed into a live vote & bill radar.',
      synthesizedPrompt: 'Upgrade CabinetHubView feed with high-contrast chamber badges and stage bars.',
      bugReportDraft: {
        title: 'Live feed lacks scannable hierarchy',
        summary: 'Low visual signal in CabinetHubView',
        stepsOrContext: 'Open home workspace',
        recommendedFix: 'Add chamber pills and vote margin progress bars',
      },
    });
    const parsed = parseFeatureAnalysisResponse(
      raw,
      FEATURE_MANIFESTS['gov-org-view'],
      'The live feed is boring',
      'anl-1234',
      DEFAULT_MODEL
    );
    expect(parsed?.sentiment.polarity).toBe('frustrated');
    expect(parsed?.sentiment.summary).not.toContain('secret_123');
    expect(parsed?.retentionInsight.stickinessStrategy).toContain('vote margin bars');
    expect(parsed?.synthesizedPrompt).toContain('chamber badges');
    expect(parsed?.bugReportDraft.title).toBe('Live feed lacks scannable hierarchy');
  });
});

describe('gov-org-chart EXP-006 real-worktree MLP integration & security suite', () => {
  let tmpDir: string;
  let staticDir: string;
  let prevArtifactsDir: string | undefined;
  let prevGeminiKey: string | undefined;
  const branchesToCleanup: string[] = [];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-feedback-test-'));
    staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-static-test-'));
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body>ORIGINAL_APP</body></html>');
    prevArtifactsDir = process.env.FEEDBACK_ARTIFACTS_DIR;
    prevGeminiKey = process.env.GEMINI_API_KEY;
    process.env.FEEDBACK_ARTIFACTS_DIR = tmpDir;
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(async () => {
    const repoRoot = findRepoRoot();
    for (const branch of branchesToCleanup.splice(0)) {
      await execFileAsync('git', ['branch', '-D', branch], { cwd: repoRoot }).catch(() => undefined);
    }
    if (prevArtifactsDir === undefined) {
      delete process.env.FEEDBACK_ARTIFACTS_DIR;
    } else {
      process.env.FEEDBACK_ARTIFACTS_DIR = prevArtifactsDir;
    }
    if (prevGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prevGeminiKey;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(staticDir, { recursive: true, force: true });
  });

  it('compiles a real TSX+CSS refinement in an isolated worktree, serves it via in-place cookie, and promotes to a branch', async () => {
    let seenUserPrompt = '';
    const feedbackHandler = createFeedbackRequestHandler({
      modelCaller: async ({ userPrompt }) => {
        seenUserPrompt = userPrompt;
        return JSON.stringify({
          reasoning: 'Added a visible crimson beta refinement badge in TopBar and top border styling in styles.css.',
          reply: 'Added the Canadian crimson accent bar and live badge to TopBar.',
          edits: [
            {
              file: 'apps/gov-org-chart/src/components/TopBar.tsx',
              search: '<h1 className="brand-title">Government Org Chart</h1>',
              replace: '<h1 className="brand-title">Government Org Chart <span className="mlp-crimson-badge">CANADIAN-CRIMSON-TEST</span></h1>',
            },
            {
              file: 'apps/gov-org-chart/src/styles.css',
              append: true,
              replace: '.mlp-crimson-badge { background: #b91c1c; color: #fff; font-size: 11px; padding: 2px 6px; border-radius: 999px; }',
            },
          ],
        });
      },
    });

    const srv = await listenServer(createApiServer({ staticDir, feedbackHandler }));
    try {
      // 1. Default route serves ORIGINAL_APP
      const origRes = await fetch(`${srv.baseUrl}/`);
      expect(await origRes.text()).toContain('ORIGINAL_APP');

      // 2. Submit refinement with embedded secrets (must be scrubbed BEFORE LLM & disk)
      const submitRes = await fetch(`${srv.baseUrl}/__feedback/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Add a crimson badge. Debug info: AQ.Ab8RN6Secret9999999 and admin@canada.example.org',
          context: { featureId: 'gov-top-bar', route: '/', cssSelector: '.topbar' },
        }),
      });
      expect(submitRes.status).toBe(201);
      const created = (await submitRes.json()) as {
        id: string;
        model: string;
        liveModelUsed: boolean;
        healed: boolean;
        changedFiles: string[];
        diff: string;
      };
      expect(created.model).toBe(DEFAULT_MODEL);
      expect(created.liveModelUsed).toBe(true);
      expect(created.healed).toBe(false);
      expect(created.changedFiles).toContain('apps/gov-org-chart/src/components/TopBar.tsx');
      expect(created.changedFiles).toContain('apps/gov-org-chart/src/styles.css');
      expect(created.diff).toContain('CANADIAN-CRIMSON-TEST');

      // Verify pre-LLM + on-disk secret scrubbing
      expect(seenUserPrompt).not.toContain('AQ.Ab8RN6Secret9999999');
      expect(seenUserPrompt).not.toContain('admin@canada.example.org');
      const metaRaw = fs.readFileSync(path.join(tmpDir, created.id, 'meta.json'), 'utf8');
      expect(metaRaw).not.toContain('AQ.Ab8RN6Secret9999999');

      // Verify REAL Vite compiled client assets inside preview/ contain the rendered TSX string!
      const previewAssetsDir = path.join(tmpDir, created.id, 'preview', 'assets');
      const jsFiles = fs.readdirSync(previewAssetsDir).filter((f) => f.endsWith('.js'));
      expect(jsFiles.length).toBeGreaterThan(0);
      const builtBundle = fs.readFileSync(path.join(previewAssetsDir, jsFiles[0]), 'utf8');
      expect(builtBundle).toContain('CANADIAN-CRIMSON-TEST');

      // 3. Activate in-place preview cookie -> GET / serves compiled candidate index.html + JS
      const actRes = await fetch(`${srv.baseUrl}/__feedback/preview/activate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ artifactId: created.id }),
      });
      expect(actRes.status).toBe(200);
      const setCookie = actRes.headers.get('set-cookie') ?? '';
      expect(setCookie).toContain(`cmp_preview_artifact=${created.id}`);
      const cookiePair = setCookie.split(';')[0];

      const previewHomeRes = await fetch(`${srv.baseUrl}/`, { headers: { cookie: cookiePair } });
      expect(previewHomeRes.status).toBe(200);
      expect(previewHomeRes.headers.get('cache-control')).toBe('no-store');
      const previewHomeHtml = await previewHomeRes.text();
      expect(previewHomeHtml).not.toContain('ORIGINAL_APP');
      expect(previewHomeHtml).toContain('/assets/');

      const activeRes = await fetch(`${srv.baseUrl}/__feedback/preview/active`, {
        headers: { cookie: cookiePair },
      });
      const activeJson = (await activeRes.json()) as { activeArtifactId: string | null };
      expect(activeJson.activeArtifactId).toBe(created.id);

      // 4. Clear cookie reverts cleanly
      const clearRes = await fetch(`${srv.baseUrl}/__feedback/preview/clear`, { method: 'POST' });
      expect(clearRes.status).toBe(200);
      expect(clearRes.headers.get('set-cookie')).toContain('Max-Age=0');

      // 5. Accept promotes real patch.diff to clean git branch refine/gov-top-bar/<id>, then reject fails 409
      const branchName = `refine/gov-top-bar/${created.id}`;
      branchesToCleanup.push(branchName);
      const acceptRes = await fetch(`${srv.baseUrl}/__feedback/artifacts/${created.id}/accept`, {
        method: 'POST',
      });
      expect(acceptRes.status).toBe(200);
      const acceptJson = (await acceptRes.json()) as { branchName: string; commitSha: string };
      expect(acceptJson.branchName).toBe(branchName);
      expect(acceptJson.commitSha.length).toBeGreaterThan(4);

      const rejectAfterAccept = await fetch(`${srv.baseUrl}/__feedback/artifacts/${created.id}/reject`, {
        method: 'POST',
      });
      expect(rejectAfterAccept.status).toBe(409);

      // Verify zero leaked temp worktrees
      const repoRoot = findRepoRoot();
      const wtList = await execFileAsync('git', ['worktree', 'list'], { cwd: repoRoot });
      expect(wtList.stdout).not.toContain('gov-refine-wt-');
    } finally {
      await srv.close();
    }
  }, 45_000);

  it('self-heals a compiler error on retry and supports multi-turn chained refinement', async () => {
    let callCount = 0;
    const feedbackHandler = createFeedbackRequestHandler({
      modelCaller: async ({ userPrompt }) => {
        callCount += 1;
        if (callCount === 1) {
          // Turn 1 Attempt 1: introduce deliberate TS compile error
          return JSON.stringify({
            reasoning: 'Initial attempt with broken identifier.',
            reply: 'Updated subtitle.',
            edits: [
              {
                file: 'apps/gov-org-chart/src/components/TopBar.tsx',
                search: '<h1 className="brand-title">Government Org Chart</h1>',
                replace: '<h1 className="brand-title">{nonExistentSymbol}</h1>',
              },
            ],
          });
        }
        if (callCount === 2) {
          // Turn 1 Attempt 2: verify compilerError was fed back, now fix it
          expect(userPrompt).toContain('PREVIOUS PATCH FAILED');
          return JSON.stringify({
            reasoning: 'Self-healed missing symbol by rendering static TURN_ONE_TITLE.',
            reply: 'Fixed and applied Turn 1 title refinement.',
            edits: [
              {
                file: 'apps/gov-org-chart/src/components/TopBar.tsx',
                search: '<h1 className="brand-title">Government Org Chart</h1>',
                replace: '<h1 className="brand-title">TURN_ONE_TITLE</h1>',
              },
            ],
          });
        }
        // Turn 2: builds on top of Turn 1 (should see TURN_ONE_TITLE in prompt!)
        expect(userPrompt).toContain('TURN_ONE_TITLE');
        return JSON.stringify({
          reasoning: 'Chained Turn 2 edit on top of Turn 1.',
          reply: 'Stacked Turn 2 refinement.',
          edits: [
            {
              file: 'apps/gov-org-chart/src/components/TopBar.tsx',
              search: 'TURN_ONE_TITLE',
              replace: 'TURN_TWO_CHAINED_TITLE',
            },
          ],
        });
      },
      buildRunner: async ({ appDir }) => {
        const topBarContent = fs.readFileSync(
          path.join(appDir, 'src', 'components', 'TopBar.tsx'),
          'utf8'
        );
        if (topBarContent.includes('nonExistentSymbol')) {
          return { ok: false, output: "src/components/TopBar.tsx(57,41): error TS2304: Cannot find name 'nonExistentSymbol'." };
        }
        fs.mkdirSync(path.join(appDir, 'dist', 'client'), { recursive: true });
        fs.writeFileSync(path.join(appDir, 'dist', 'client', 'index.html'), '<html>ok</html>');
        return { ok: true };
      },
    });

    const srv = await listenServer(createApiServer({ staticDir, feedbackHandler }));
    try {
      // Test async job polling + self-healing
      const jobStartRes = await fetch(`${srv.baseUrl}/__feedback/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Rename title',
          context: { featureId: 'gov-top-bar' },
        }),
      });
      expect(jobStartRes.status).toBe(202);
      const { jobId } = (await jobStartRes.json()) as { jobId: string };

      let finalJob: { status: string; result?: { id: string; healed: boolean } } | null = null;
      for (let i = 0; i < 40; i += 1) {
        const pollRes = await fetch(`${srv.baseUrl}/__feedback/jobs/${jobId}`);
        finalJob = (await pollRes.json()) as typeof finalJob;
        if (finalJob?.status === 'completed' || finalJob?.status === 'failed') break;
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(finalJob?.status).toBe('completed');
      expect(finalJob?.result?.healed).toBe(true);
      const turn1Id = finalJob?.result?.id ?? '';
      expect(turn1Id).toMatch(/^art-/);

      // Turn 2 chained via baseArtifactId
      const turn2Res = await fetch(`${srv.baseUrl}/__feedback/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Update Turn 1 title to Turn 2',
          baseArtifactId: turn1Id,
          context: { featureId: 'gov-top-bar' },
        }),
      });
      expect(turn2Res.status).toBe(201);
      const turn2 = (await turn2Res.json()) as { diff: string };
      expect(turn2.diff).toContain('TURN_TWO_CHAINED_TITLE');
    } finally {
      await srv.close();
    }
  });

  it('rejects out-of-fence edits, unknown features, missing API key, and preview traversal', async () => {
    const feedbackHandler = createFeedbackRequestHandler({
      modelCaller: async () =>
        JSON.stringify({
          reasoning: 'Trying to edit server file',
          reply: 'Edited server/index.ts',
          edits: [
            {
              file: 'apps/gov-org-chart/server/index.ts',
              search: 'PORT',
              replace: 'PORT',
            },
          ],
        }),
    });

    const srv = await listenServer(createApiServer({ staticDir, feedbackHandler }));
    const srvDefault = await listenServer(createApiServer({ staticDir }));
    try {
      // Out-of-fence edit rejected 422
      const fenceRes = await fetch(`${srv.baseUrl}/__feedback/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Modify server auth', context: { featureId: 'gov-top-bar' } }),
      });
      expect(fenceRes.status).toBe(422);

      // Unknown feature rejected 422
      const badFeatureRes = await fetch(`${srv.baseUrl}/__feedback/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Hello', context: { featureId: '../../etc/passwd' } }),
      });
      expect(badFeatureRes.status).toBe(422);

      // Missing API key when using default Gemini caller -> 422 missing_api_key
      const missingKeyRes = await fetch(`${srvDefault.baseUrl}/__feedback/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Hello', context: { featureId: 'gov-top-bar' } }),
      });
      expect(missingKeyRes.status).toBe(422);
      const missingKeyJson = (await missingKeyRes.json()) as { error: string };
      expect(missingKeyJson.error).toBe('missing_api_key');

      // Preview path traversal -> 403
      const travRes = await fetch(`${srv.baseUrl}/__feedback/artifacts/art-1234/preview/..%2f..%2fetc%2fpasswd`);
      expect(travRes.status).toBe(403);
    } finally {
      await srv.close();
      await srvDefault.close();
    }
  });

  it('records telemetry, marks failed step cleanly on AbortError timeout, and serves /__feedback/jobs & /telemetry', async () => {
    const feedbackHandler = createFeedbackRequestHandler({
      llmTimeoutMs: 1200,
      modelCaller: async () => {
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      },
    });

    const srv = await listenServer(createApiServer({ staticDir, feedbackHandler }));
    try {
      const startRes = await fetch(`${srv.baseUrl}/__feedback/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Timeout diagnostic check with secret AQ.Ab8RN6SecretLeak123456',
          context: { featureId: 'gov-org-view', route: '/' },
        }),
      });
      expect(startRes.status).toBe(202);
      const { jobId } = (await startRes.json()) as { jobId: string };

      let failedJob: {
        status: string;
        errorCode?: string;
        error?: string;
        steps: Array<{ status: string }>;
        metrics?: { llmDurationMs: number; errorCode?: string };
      } | null = null;
      for (let i = 0; i < 40; i += 1) {
        const res = await fetch(`${srv.baseUrl}/__feedback/jobs/${jobId}`);
        failedJob = (await res.json()) as typeof failedJob;
        if (failedJob?.status === 'failed' || failedJob?.status === 'completed') break;
        await new Promise((r) => setTimeout(r, 30));
      }

      expect(failedJob?.status).toBe('failed');
      expect(failedJob?.errorCode).toBe('llm_timeout');
      expect(failedJob?.error).toContain('timed out');
      expect(failedJob?.steps.some((s) => s.status === 'running')).toBe(false);
      expect(failedJob?.steps.some((s) => s.status === 'failed')).toBe(true);

      const listRes = await fetch(`${srv.baseUrl}/__feedback/jobs`);
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { jobs: Array<{ jobId: string }> };
      expect(listJson.jobs.some((j) => j.jobId === jobId)).toBe(true);

      const telRes = await fetch(`${srv.baseUrl}/__feedback/telemetry`);
      expect(telRes.status).toBe(200);
      const telJson = (await telRes.json()) as {
        failedJobs: number;
        lastError: { jobId: string; errorCode: string } | null;
        recentEvents: Array<{ jobId: string; event: string }>;
      };
      expect(telJson.failedJobs).toBeGreaterThanOrEqual(1);
      expect(telJson.lastError?.errorCode).toBe('llm_timeout');
      expect(telJson.recentEvents.some((e) => e.jobId === jobId && e.event === 'job.failed')).toBe(true);

      const telemetryFile = fs.readFileSync(path.join(tmpDir, 'telemetry.jsonl'), 'utf8');
      expect(telemetryFile).toContain('job.failed');
      expect(telemetryFile).not.toContain('AQ.Ab8RN6SecretLeak123456');
    } finally {
      await srv.close();
    }
  });

  it('analyzes sentiment + retention strategy, submits scrubbed bug reports, and feeds synthesizedPrompt into generation', async () => {
    let seenGenPrompt = '';
    const feedbackHandler = createFeedbackRequestHandler({
      modelCaller: async ({ systemInstruction, userPrompt }) => {
        if (systemInstruction.includes('Principal Product Researcher')) {
          return JSON.stringify({
            sentiment: {
              polarity: 'confused',
              score: -0.4,
              summary: 'User wants clearer filtering and stickiness.',
              signals: ['hard to scan'],
            },
            category: 'ux_friction',
            severity: 'medium',
            retentionInsight: {
              problem: 'Users miss active chamber filters.',
              stickinessStrategy: 'Pin sticky quick-filter pills and show live matching counts.',
              expectedImpact: 'Boosts repeat filter engagement',
            },
            reply: 'I can add sticky quick-filter pills with counts, or log this as a report.',
            synthesizedPrompt: 'Add sticky quick-filter pills with match count in TopBar.tsx',
            bugReportDraft: {
              title: 'Quick filter discoverability gap',
              summary: 'Filters lack count indicators',
              stepsOrContext: 'Top bar filter row',
              recommendedFix: 'Display live matching counts',
            },
          });
        }
        seenGenPrompt = userPrompt;
        return JSON.stringify({
          reasoning: 'Added synthesized count hint.',
          reply: 'Updated TopBar using synthesized retention strategy.',
          edits: [
            {
              file: 'apps/gov-org-chart/src/components/TopBar.tsx',
              search: '<h1 className="brand-title">Government Org Chart</h1>',
              replace: '<h1 className="brand-title">Government Org Chart · Sticky</h1>',
            },
          ],
        });
      },
      buildRunner: async ({ appDir }) => {
        fs.mkdirSync(path.join(appDir, 'dist', 'client'), { recursive: true });
        fs.writeFileSync(path.join(appDir, 'dist', 'client', 'index.html'), '<html>ok</html>');
        return { ok: true };
      },
    });

    const srv = await listenServer(createApiServer({ staticDir, feedbackHandler }));
    try {
      // 0. Discover customizable feature manifests via /__feedback/features
      const featuresRes = await fetch(`${srv.baseUrl}/__feedback/features`);
      expect(featuresRes.status).toBe(200);
      const featuresJson = (await featuresRes.json()) as {
        features: Array<{
          featureId: string;
          customizability: { level: string; guardrails: string[]; suggestedPrompts: string[] };
        }>;
      };
      expect(featuresJson.features.length).toBe(3);
      const topBarFeat = featuresJson.features.find((f) => f.featureId === 'gov-top-bar');
      expect(topBarFeat?.customizability.level).toBe('full_prototype');
      expect(topBarFeat?.customizability.guardrails.length).toBeGreaterThan(0);
      expect(topBarFeat?.customizability.suggestedPrompts.length).toBeGreaterThan(0);

      // 1. Analyze sentiment & retention
      const analyzeRes = await fetch(`${srv.baseUrl}/__feedback/analyze`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Hard to scan top filters with sk-proj-secretkey999',
          context: { featureId: 'gov-top-bar', route: '/', cssSelector: '.topbar' },
        }),
      });
      expect(analyzeRes.status).toBe(200);
      const analysis = (await analyzeRes.json()) as {
        sentiment: { polarity: string };
        retentionInsight: { stickinessStrategy: string };
        synthesizedPrompt: string;
        bugReportDraft: { title: string };
      };
      expect(analysis.sentiment.polarity).toBe('confused');
      expect(analysis.retentionInsight.stickinessStrategy).toContain('quick-filter pills');

      // 2. Submit detailed bug report without generating
      const reportRes = await fetch(`${srv.baseUrl}/__feedback/reports`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Hard to scan top filters with sk-proj-secretkey999',
          context: { featureId: 'gov-top-bar', route: '/' },
          analysis,
        }),
      });
      expect(reportRes.status).toBe(201);
      const repJson = (await reportRes.json()) as { id: string; status: string };
      expect(repJson.id).toMatch(/^rep-/);
      expect(repJson.status).toBe('submitted');

      const reportFile = fs.readFileSync(path.join(tmpDir, 'reports', `${repJson.id}.json`), 'utf8');
      expect(reportFile).not.toContain('sk-proj-secretkey999');

      const listRepRes = await fetch(`${srv.baseUrl}/__feedback/reports`);
      expect(listRepRes.status).toBe(200);
      const listRep = (await listRepRes.json()) as { reports: Array<{ id: string }> };
      expect(listRep.reports.some((r) => r.id === repJson.id)).toBe(true);

      // 3. Submit generation job using synthesizedPrompt & retentionStrategy
      const jobRes = await fetch(`${srv.baseUrl}/__feedback/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Hard to scan top filters',
          synthesizedPrompt: analysis.synthesizedPrompt,
          retentionStrategy: analysis.retentionInsight.stickinessStrategy,
          context: { featureId: 'gov-top-bar', route: '/' },
        }),
      });
      expect(jobRes.status).toBe(201);
      expect(seenGenPrompt).toContain('Synthesized generation brief');
      expect(seenGenPrompt).toContain('Pin sticky quick-filter pills');
      expect(seenGenPrompt).toContain('Developer customizability contract');
      expect(seenGenPrompt).toContain('Preserve TopBarProps signature');
    } finally {
      await srv.close();
    }
  });
});
