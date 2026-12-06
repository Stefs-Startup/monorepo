import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiServer } from './index.js';

describe('gov-org-chart /__feedback runtime artifact endpoints', () => {
  let tmpDir: string;
  let prevArtifactsDir: string | undefined;
  let prevGeminiKey: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-feedback-test-'));
    prevArtifactsDir = process.env.FEEDBACK_ARTIFACTS_DIR;
    prevGeminiKey = process.env.GEMINI_API_KEY;
    process.env.FEEDBACK_ARTIFACTS_DIR = tmpDir;
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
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
  });

  it('creates scrubbed runtime artifact, serves sandboxed preview & triage UI, and enforces terminal 409 guards', async () => {
    const server = createApiServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Submit valid feedback containing simulated secrets -> scrubbed, 201 Created
      const submitRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Make the cabinet cards crimson with sk-proj-supersecret123456 and user@example.com',
          history: [
            { role: 'user', text: 'Previous turn with Bearer secret_hist_token' },
          ],
          context: {
            featureId: 'gov-org-view',
            route: '/?Bearer=secret_tok_999',
            cssSelector: 'main.main-workspace',
          },
          modelConfig: {
            mode: 'pool',
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
          },
        }),
      });
      expect(submitRes.status).toBe(201);
      const created = (await submitRes.json()) as {
        id: string;
        reply: string;
        model: string;
        liveModelUsed: boolean;
        status: string;
        featureId: string;
        previewUrl: string;
        reviewUrl: string;
      };
      expect(created.featureId).toBe('gov-org-view');
      expect(created.status).toBe('pending_review');
      expect(created.model).toBe('gemini-3.5-flash-lite');
      expect(created.liveModelUsed).toBe(false);
      expect(created.reply).toContain('GEMINI_API_KEY');

      // Ensure 0 leaked secrets on disk
      const metaRaw = fs.readFileSync(path.join(tmpDir, created.id, 'meta.json'), 'utf8');
      expect(metaRaw).not.toContain('sk-proj-supersecret123456');
      expect(metaRaw).not.toContain('sk-ant-never-persist-9999');
      expect(metaRaw).not.toContain('user@example.com');
      expect(metaRaw).toContain('[REDACTED_API_KEY]');
      expect(metaRaw).toContain('[REDACTED_EMAIL]');

      // 2. Preview HTML loads 200 OK
      const previewRes = await fetch(`${baseUrl}${created.previewUrl}`);
      expect(previewRes.status).toBe(200);
      const previewHtml = await previewRes.text();
      expect(previewHtml).toContain('Canadian Gov Org Chart');

      // 3. Triage UI renders sandbox="allow-scripts" iframe
      const reviewRes = await fetch(`${baseUrl}${created.reviewUrl}`);
      expect(reviewRes.status).toBe(200);
      const reviewHtml = await reviewRes.text();
      expect(reviewHtml).toContain('sandbox="allow-scripts"');
      expect(reviewHtml).toContain(created.id);

      // 4. Unknown featureId -> 422 fence_violation
      const badFeatureRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Edit auth config',
          context: { featureId: '../../etc/passwd' },
        }),
      });
      expect(badFeatureRes.status).toBe(422);

      // 5. Invalid artifact ID -> 400 Bad Request
      const badIdRes = await fetch(`${baseUrl}/__feedback/artifacts/bad!id`);
      expect(badIdRes.status).toBe(400);

      // 6. Accept transitions cleanly, then Reject fails closed with 409 Conflict
      const acceptRes = await fetch(`${baseUrl}/__feedback/artifacts/${created.id}/accept`, {
        method: 'POST',
      });
      expect(acceptRes.status).toBe(200);
      const rejectAfterAccept = await fetch(`${baseUrl}/__feedback/artifacts/${created.id}/reject`, {
        method: 'POST',
      });
      expect(rejectAfterAccept.status).toBe(409);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
