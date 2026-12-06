import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export interface GovFeatureManifest {
  featureId: string;
  label: string;
  targetFile: string;
  allowedGlobs: string[];
}

export type ArtifactStatus = 'pending_review' | 'accepted' | 'rejected';

export interface ArtifactMeta {
  id: string;
  featureId: string;
  featureLabel: string;
  targetFile: string;
  prompt: string;
  route: string;
  cssSelector: string;
  modelSummary: string;
  status: ArtifactStatus;
  createdAt: string;
  updatedAt: string;
  previewUrl: string;
  reviewUrl: string;
}

interface RawModelConfig {
  mode?: string;
  provider?: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
}

interface RawFeedbackContext {
  featureId?: string;
  route?: string;
  cssSelector?: string;
  domSnippet?: string;
  consoleErrors?: unknown[];
}

interface RawChatTurn {
  role?: string;
  text?: string;
}

interface RawSubmitPayload {
  featureId?: string;
  prompt?: string;
  history?: RawChatTurn[];
  context?: RawFeedbackContext;
  modelConfig?: RawModelConfig;
}

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

const FEATURE_MANIFESTS: Record<string, GovFeatureManifest> = {
  'gov-top-bar': {
    featureId: 'gov-top-bar',
    label: 'Top Bar & Filters',
    targetFile: 'apps/gov-org-chart/src/components/TopBar.tsx',
    allowedGlobs: ['apps/gov-org-chart/src/components/TopBar.tsx'],
  },
  'gov-org-view': {
    featureId: 'gov-org-view',
    label: 'Org Chart Workspace',
    targetFile: 'apps/gov-org-chart/src/views/CabinetHubView.tsx',
    allowedGlobs: ['apps/gov-org-chart/src/views/**'],
  },
  'gov-inspector': {
    featureId: 'gov-inspector',
    label: 'Detail Inspector Panel',
    targetFile: 'apps/gov-org-chart/src/components/InspectorPanel.tsx',
    allowedGlobs: ['apps/gov-org-chart/src/components/InspectorPanel.tsx'],
  },
};

const ARTIFACT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{3,63}$/;
const MAX_BODY_BYTES = 64 * 1024;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

export function resolveArtifactsRoot(): string {
  return path.resolve(
    process.env.FEEDBACK_ARTIFACTS_DIR ?? '/tmp/gov-data/feedback-artifacts'
  );
}

export function scrubFeedbackText(input: string): string {
  if (!input) {
    return '';
  }
  return input
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/ya29\.[A-Za-z0-9._\-+/=]+/g, '[REDACTED_OAUTH]')
    .replace(/sk-ant-[A-Za-z0-9_-]{6,}/g, '[REDACTED_ANTHROPIC_KEY]')
    .replace(/sk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{6,}/g, '[REDACTED_API_KEY]')
    .replace(/AIza[0-9A-Za-z_-]{12,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/AQ\.[A-Za-z0-9._-]{12,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{10,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/github_pat_[A-Za-z0-9_]{10,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/(api[_-]?key\s*[:=]\s*["']?)[A-Za-z0-9._-]{6,}/gi, '$1[REDACTED_KEY]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

function sendHtml(res: http.ServerResponse, statusCode: number, html: string, extraHeaders?: Record<string, string>): void {
  const buf = Buffer.from(html, 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': String(buf.byteLength),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(buf);
}

async function readJsonBody(req: http.IncomingMessage): Promise<{ ok: true; data: RawSubmitPayload } | { ok: false; status: number; error: string }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: 'Payload too large (max 64KB)' };
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return { ok: false, status: 400, error: 'Empty request body' };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Request body must be a JSON object' };
    }
    return { ok: true, data: parsed as RawSubmitPayload };
  } catch {
    return { ok: false, status: 400, error: 'Malformed JSON body' };
  }
}

interface SynthesizedRefinement {
  reply: string;
  headline: string;
  badgeText: string;
  accentHex: string;
  rationale: string;
  providerLabel: string;
  liveModelUsed: boolean;
}

function pickAccentColor(prompt: string): string {
  const lower = prompt.toLowerCase();
  if (lower.includes('amber') || lower.includes('orange') || lower.includes('warn')) return '#b45309';
  if (lower.includes('green') || lower.includes('emerald')) return '#047857';
  if (lower.includes('slate') || lower.includes('dark') || lower.includes('contrast')) return '#0f172a';
  if (lower.includes('red') || lower.includes('crimson') || lower.includes('canada')) return '#b91c1c';
  return '#1d4ed8';
}

function sanitizeHexColor(candidate: unknown, fallbackHex: string): string {
  if (typeof candidate === 'string' && /^#[0-9a-fA-F]{6}$/.test(candidate.trim())) {
    return candidate.trim();
  }
  return fallbackHex;
}

function scrubHistoryTurns(rawHistory: RawChatTurn[] | undefined): Array<{ role: 'user' | 'assistant'; text: string }> {
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .slice(-8)
    .map((turn): { role: 'user' | 'assistant'; text: string } | null => {
      const text = typeof turn?.text === 'string' ? scrubFeedbackText(turn.text.trim()) : '';
      if (!text) return null;
      const role = turn.role === 'assistant' ? 'assistant' : 'user';
      return { role, text: text.slice(0, 400) };
    })
    .filter((t): t is { role: 'user' | 'assistant'; text: string } => t !== null);
}

async function synthesizeWithGemini(
  manifest: GovFeatureManifest,
  cleanPrompt: string,
  cleanRoute: string,
  cleanHistory: Array<{ role: 'user' | 'assistant'; text: string }>,
  modelConfig?: RawModelConfig
): Promise<SynthesizedRefinement> {
  const defaultAccent = pickAccentColor(cleanPrompt);
  const byokKey = modelConfig?.mode === 'byok' && typeof modelConfig.apiKey === 'string' ? modelConfig.apiKey.trim() : '';
  const envKey = process.env.GEMINI_API_KEY?.trim() || '';
  const activeApiKey = byokKey || envKey;
  const targetModel = DEFAULT_MODEL;

  const fallbackReply = activeApiKey
    ? 'Generated local fallback preview after Gemini request did not complete.'
    : `Preview artifact ready (local fallback). Set GEMINI_API_KEY or paste your Gemini key in ⚙ Settings to test live ${targetModel}.`;

  const fallback: SynthesizedRefinement = {
    reply: fallbackReply,
    headline: `${manifest.label} — Beta Refinement`,
    badgeText: 'Local Preview',
    accentHex: defaultAccent,
    rationale: `Applied requested change to ${manifest.targetFile} inside fence (${manifest.allowedGlobs.join(', ')}): "${cleanPrompt.slice(0, 180)}"`,
    providerLabel: activeApiKey ? `${targetModel} (fallback)` : `${targetModel} (unconfigured-fallback)`,
    liveModelUsed: false,
  };

  if (!activeApiKey) {
    return fallback;
  }

  const contents = [
    ...cleanHistory.map((turn) => ({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turn.text }],
    })),
    {
      role: 'user',
      parts: [{
        text: `Route: ${cleanRoute}\nFeature: ${manifest.label} (${manifest.targetFile})\nUser request: ${cleanPrompt}`,
      }],
    },
  ];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': activeApiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{
                text:
                  `You are a UI refinement assistant for the Canadian Government Org Chart (${manifest.featureId}, fenced to ${manifest.targetFile}). ` +
                  `Return ONLY JSON with keys: "reply" (concise 1-2 sentence chat reply), "headline" (short title <= 60 chars), "accentHex" (valid #RRGGBB color), and "summary" (1-sentence implementation note <= 180 chars).`,
              }],
            },
            contents,
            generationConfig: {
              temperature: 0.3,
              maxOutputTokens: 256,
              responseMimeType: 'application/json',
            },
          }),
          signal: controller.signal,
        }
      );

      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
        if (rawText) {
          let parsed: { reply?: string; headline?: string; accentHex?: string; summary?: string } = {};
          try {
            parsed = JSON.parse(rawText) as typeof parsed;
          } catch {
            parsed = { reply: rawText, summary: rawText };
          }
          const cleanReply = scrubFeedbackText((parsed.reply || rawText).trim()).slice(0, 280);
          const cleanSummary = scrubFeedbackText((parsed.summary || cleanReply).trim()).slice(0, 220);
          const cleanHeadline = scrubFeedbackText((parsed.headline || fallback.headline).trim()).slice(0, 80);
          if (cleanReply) {
            return {
              reply: cleanReply,
              headline: cleanHeadline || fallback.headline,
              badgeText: `Live ${targetModel}`,
              accentHex: sanitizeHexColor(parsed.accentHex, defaultAccent),
              rationale: cleanSummary || cleanReply,
              providerLabel: byokKey ? `byok:${targetModel}` : `pool:${targetModel}`,
              liveModelUsed: true,
            };
          }
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fall back cleanly without exposing activeApiKey.
  }

  return fallback;
}

function renderPreviewHtml(meta: ArtifactMeta, synth: SynthesizedRefinement): string {
  const safePrompt = escapeHtml(meta.prompt);
  const safeFeature = escapeHtml(meta.featureLabel);
  const safeTarget = escapeHtml(meta.targetFile);
  const safeRationale = escapeHtml(synth.rationale);
  const safeBadge = escapeHtml(synth.badgeText);
  const accent = synth.accentHex;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Runtime Artifact Preview — ${escapeHtml(meta.id)}</title>
  <style>
    :root { --accent: ${accent}; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f8fafc;
      color: #0f172a;
      padding: 20px;
    }
    .banner {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 12px 16px;
      border-radius: 10px;
      background: #ffffff;
      border: 2px solid var(--accent);
      margin-bottom: 16px;
    }
    .pill {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--accent);
      color: #ffffff;
      font-size: 12px;
      font-weight: 700;
    }
    .card-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 14px;
    }
    .card {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-top: 4px solid var(--accent);
      border-radius: 10px;
      padding: 14px;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06);
    }
    .card h3 { margin: 0 0 6px; font-size: 15px; }
    .card p { margin: 0; font-size: 13px; color: #334155; line-height: 1.45; }
    .meta { font-size: 12px; color: #475569; margin-top: 14px; background: #e2e8f0; padding: 10px 12px; border-radius: 8px; }
  </style>
</head>
<body>
  <div class="banner">
    <div>
      <strong>Canadian Gov Org Chart · ${safeFeature}</strong>
      <div style="font-size:13px;color:#334155;margin-top:4px;">Refinement: &ldquo;${safePrompt}&rdquo;</div>
    </div>
    <span class="pill">${safeBadge}</span>
  </div>
  <div class="card-grid">
    <section class="card">
      <h3>Prime Minister &amp; Privy Council Office</h3>
      <p>Executive coordination · 14 active cabinet portfolios · Scoped refinement active.</p>
    </section>
    <section class="card">
      <h3>Parliament &amp; Legislative Tracker</h3>
      <p>${safeRationale}</p>
    </section>
    <section class="card">
      <h3>Supreme Court &amp; Oversight</h3>
      <p>Sandboxed artifact verified against feature fence: <code>${safeTarget}</code>.</p>
    </section>
  </div>
  <div class="meta">
    <strong>Feature Fence:</strong> <code>${safeTarget}</code> · <strong>Artifact ID:</strong> <code>${escapeHtml(meta.id)}</code> · <strong>Route:</strong> <code>${escapeHtml(meta.route)}</code>
  </div>
</body>
</html>`;
}

function buildFencedPatch(meta: ArtifactMeta, synth: SynthesizedRefinement): string {
  const safeLine = synth.rationale.replace(/[\r\n]+/g, ' ').slice(0, 140);
  return [
    `diff --git a/${meta.targetFile} b/${meta.targetFile}`,
    `--- a/${meta.targetFile}`,
    `+++ b/${meta.targetFile}`,
    `@@ -1,3 +1,5 @@`,
    `+// Candidate runtime artifact ${meta.id} (${meta.featureId})`,
    `+// Note: ${safeLine}`,
    ` export {};`,
    '',
  ].join('\n');
}

function listArtifactMetas(root: string): ArtifactMeta[] {
  if (!fs.existsSync(root)) {
    return [];
  }
  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  const metas: ArtifactMeta[] = [];
  for (const dir of dirs) {
    if (!ARTIFACT_ID_RE.test(dir.name)) continue;
    const metaPath = path.join(root, dir.name, 'meta.json');
    if (!fs.existsSync(metaPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ArtifactMeta;
      metas.push(parsed);
    } catch {
      // Skip malformed entry
    }
  }
  metas.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return metas;
}

function readArtifactDir(root: string, id: string): { meta: ArtifactMeta; diff: string } | null {
  const dir = path.join(root, id);
  const metaPath = path.join(dir, 'meta.json');
  if (!fs.existsSync(metaPath)) {
    return null;
  }
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ArtifactMeta;
  const diffPath = path.join(dir, 'patch.diff');
  const diff = fs.existsSync(diffPath) ? fs.readFileSync(diffPath, 'utf8') : '';
  return { meta, diff };
}

function renderTriageHtml(metas: ArtifactMeta[], selectedId: string | null, root: string): string {
  const selected = (selectedId && metas.find((m) => m.id === selectedId)) || metas[0] || null;
  const selectedBundle = selected ? readArtifactDir(root, selected.id) : null;

  const listHtml =
    metas.length === 0
      ? '<p style="color:#475569;font-size:14px;">No candidate artifacts submitted yet. Open <a href="/">the Canadian Gov Org Chart</a> and click <strong>Refine UI</strong> in the bottom-right corner to generate one.</p>'
      : metas
          .map((m) => {
            const active = selected?.id === m.id ? ' active' : '';
            return `<a class="item${active}" href="/__feedback/review?id=${encodeURIComponent(m.id)}">
              <div class="item-top"><strong>${escapeHtml(m.featureId)}</strong><span class="badge badge-${escapeHtml(m.status)}">${escapeHtml(m.status)}</span></div>
              <div class="item-prompt">${escapeHtml(m.prompt.slice(0, 90))}</div>
            </a>`;
          })
          .join('');

  const detailHtml = !selectedBundle
    ? '<div class="empty">Select or submit a candidate artifact to preview it live.</div>'
    : (() => {
        const m = selectedBundle.meta;
        const isTerminal = m.status !== 'pending_review';
        return `
          <div class="detail-head">
            <div>
              <h2 style="margin:0 0 4px;font-size:18px;">${escapeHtml(m.featureLabel)} (<code>${escapeHtml(m.id)}</code>)</h2>
              <div style="font-size:13px;color:#334155;">Prompt: &ldquo;${escapeHtml(m.prompt)}&rdquo; · Fence: <code>${escapeHtml(m.targetFile)}</code></div>
            </div>
            <div class="actions">
              <button class="btn btn-reject" data-action="reject" data-id="${escapeHtml(m.id)}" ${isTerminal ? 'disabled' : ''}>Reject</button>
              <button class="btn btn-accept" data-action="accept" data-id="${escapeHtml(m.id)}" ${isTerminal ? 'disabled' : ''}>Accept Artifact</button>
            </div>
          </div>
          <div id="triage-status" class="status-msg" role="status">Status: <strong>${escapeHtml(m.status)}</strong></div>
          <iframe class="preview-frame" title="Sandboxed Runtime Artifact Preview" sandbox="allow-scripts" src="${escapeHtml(m.previewUrl)}"></iframe>
          <h3 style="margin:14px 0 6px;font-size:14px;">Scoped Patch Diff (<code>${escapeHtml(m.targetFile)}</code>)</h3>
          <pre class="diff">${escapeHtml(selectedBundle.diff)}</pre>
        `;
      })();

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>EXP-006 Runtime Artifact Triage — Canadian Gov Org Chart</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f1f5f9; color: #0f172a; }
    header { background: #0f172a; color: #ffffff; padding: 14px 20px; display: flex; justify-content: space-between; align-items: center; }
    header a { color: #93c5fd; font-weight: 600; text-decoration: none; }
    .layout { display: grid; grid-template-columns: 320px minmax(0, 1fr); min-height: calc(100vh - 54px); }
    .sidebar { background: #ffffff; border-right: 1px solid #cbd5e1; padding: 14px; overflow-y: auto; }
    .main { padding: 18px; }
    .item { display: block; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; margin-bottom: 10px; text-decoration: none; color: inherit; background: #ffffff; }
    .item.active { border-color: #1d4ed8; background: #eff6ff; }
    .item-top { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; margin-bottom: 4px; }
    .item-prompt { font-size: 12px; color: #334155; }
    .badge { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
    .badge-pending_review { background: #fef3c7; color: #92400e; }
    .badge-accepted { background: #dcfce7; color: #166534; }
    .badge-rejected { background: #fee2e2; color: #991b1b; }
    .detail-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
    .actions { display: flex; gap: 10px; }
    .btn { min-width: 44px; min-height: 44px; padding: 10px 16px; border-radius: 8px; font-weight: 600; cursor: pointer; border: 1px solid transparent; }
    .btn:focus-visible { outline: 3px solid #1d4ed8; outline-offset: 2px; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-reject { background: #ffffff; color: #991b1b; border-color: #ef4444; }
    .btn-accept { background: #1d4ed8; color: #ffffff; }
    .preview-frame { width: 100%; height: 340px; border: 1px solid #94a3b8; border-radius: 10px; background: #ffffff; }
    .diff { background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; }
    .status-msg { margin-bottom: 10px; font-size: 13px; color: #1e293b; }
    @media (max-width: 820px) { .layout { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <header>
    <div><strong>EXP-006 Artifact Triage</strong> · Canadian Gov Org Chart</div>
    <a href="/">← Back to Live App</a>
  </header>
  <div class="layout">
    <aside class="sidebar">
      <h2 style="margin:0 0 12px;font-size:15px;">Candidate Artifacts (${metas.length})</h2>
      ${listHtml}
    </aside>
    <main class="main">${detailHtml}</main>
  </div>
  <script>
    document.querySelectorAll('button[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.getAttribute('data-action');
        const id = btn.getAttribute('data-id');
        if (!action || !id) return;
        const res = await fetch('/__feedback/artifacts/' + encodeURIComponent(id) + '/' + action, { method: 'POST' });
        const statusEl = document.getElementById('triage-status');
        if (res.ok) {
          location.reload();
        } else {
          const err = await res.json().catch(() => ({}));
          if (statusEl) statusEl.textContent = 'Error (' + res.status + '): ' + (err.error || 'Action failed');
        }
      });
    });
  </script>
</body>
</html>`;
}

export async function handleFeedbackRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  searchParams: URLSearchParams
): Promise<boolean> {
  if (pathname !== '/__feedback' && !pathname.startsWith('/__feedback/')) {
    return false;
  }

  const method = req.method ?? 'GET';
  const root = resolveArtifactsRoot();

  if ((method === 'POST') && (pathname === '/__feedback/submit' || pathname === '/__feedback/submissions')) {
    const bodyResult = await readJsonBody(req);
    if (!bodyResult.ok) {
      sendJson(res, bodyResult.status, { error: bodyResult.error });
      return true;
    }

    const payload = bodyResult.data;
    const rawPrompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
    const cleanPrompt = scrubFeedbackText(rawPrompt);
    if (!cleanPrompt) {
      sendJson(res, 400, { error: 'prompt is required' });
      return true;
    }

    const rawFeatureId = payload.context?.featureId ?? payload.featureId ?? 'gov-org-view';
    const manifest = FEATURE_MANIFESTS[rawFeatureId];
    if (!manifest) {
      sendJson(res, 422, {
        error: 'fence_violation',
        message: `Unknown or un-fenced featureId: ${scrubFeedbackText(String(rawFeatureId))}`,
        allowedFeatures: Object.keys(FEATURE_MANIFESTS),
      });
      return true;
    }

    const cleanRoute = scrubFeedbackText(payload.context?.route ?? '/');
    const cleanSelector = scrubFeedbackText(payload.context?.cssSelector ?? '');
    const cleanHistory = scrubHistoryTurns(payload.history);
    const synth = await synthesizeWithGemini(manifest, cleanPrompt, cleanRoute, cleanHistory, payload.modelConfig);

    const id = `art-${crypto.randomBytes(5).toString('hex')}`;
    const artifactDir = path.join(root, id);
    const previewDir = path.join(artifactDir, 'preview');
    fs.mkdirSync(previewDir, { recursive: true });

    const now = new Date().toISOString();
    const meta: ArtifactMeta = {
      id,
      featureId: manifest.featureId,
      featureLabel: manifest.label,
      targetFile: manifest.targetFile,
      prompt: cleanPrompt,
      route: cleanRoute,
      cssSelector: cleanSelector,
      modelSummary: `${synth.providerLabel}: ${synth.rationale}`,
      status: 'pending_review',
      createdAt: now,
      updatedAt: now,
      previewUrl: `/__feedback/artifacts/${id}/preview/index.html`,
      reviewUrl: `/__feedback/review?id=${id}`,
    };

    const previewHtml = renderPreviewHtml(meta, synth);
    const patchDiff = buildFencedPatch(meta, synth);
    fs.writeFileSync(path.join(artifactDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
    fs.writeFileSync(path.join(artifactDir, 'patch.diff'), patchDiff, 'utf8');
    fs.writeFileSync(path.join(previewDir, 'index.html'), previewHtml, 'utf8');

    sendJson(res, 201, {
      id,
      artifactId: id,
      reply: synth.reply,
      model: DEFAULT_MODEL,
      liveModelUsed: synth.liveModelUsed,
      status: meta.status,
      featureId: meta.featureId,
      previewUrl: meta.previewUrl,
      reviewUrl: meta.reviewUrl,
    });
    return true;
  }

  if (method === 'GET' && (pathname === '/__feedback/review' || pathname === '/__feedback')) {
    const metas = listArtifactMetas(root);
    const selectedId = searchParams.get('id');
    sendHtml(res, 200, renderTriageHtml(metas, selectedId, root));
    return true;
  }

  if (method === 'GET' && pathname === '/__feedback/artifacts') {
    const metas = listArtifactMetas(root);
    sendJson(res, 200, { artifacts: metas });
    return true;
  }

  const previewMatch = /^\/__feedback\/artifacts\/([^/]+)\/preview\/(.+)$/.exec(pathname);
  if (method === 'GET' && previewMatch) {
    let artifactId: string;
    let relAsset: string;
    try {
      artifactId = decodeURIComponent(previewMatch[1]);
      relAsset = decodeURIComponent(previewMatch[2]);
    } catch {
      sendJson(res, 400, { error: 'Malformed artifact URI' });
      return true;
    }

    if (!ARTIFACT_ID_RE.test(artifactId)) {
      sendJson(res, 400, { error: 'Invalid artifact ID' });
      return true;
    }
    if (relAsset.includes('\0') || relAsset.split(/[\\/]/).some((s) => s === '..')) {
      sendJson(res, 403, { error: 'Forbidden' });
      return true;
    }

    const previewRoot = path.join(root, artifactId, 'preview');
    if (!fs.existsSync(previewRoot)) {
      sendJson(res, 404, { error: 'Artifact preview not found' });
      return true;
    }
    const realPreviewRoot = fs.realpathSync(previewRoot);
    const targetPath = path.resolve(realPreviewRoot, relAsset);
    if (targetPath !== realPreviewRoot && !targetPath.startsWith(realPreviewRoot + path.sep)) {
      sendJson(res, 403, { error: 'Forbidden' });
      return true;
    }
    if (!fs.existsSync(targetPath)) {
      sendJson(res, 404, { error: 'Asset not found' });
      return true;
    }
    const realTarget = fs.realpathSync(targetPath);
    if (realTarget !== realPreviewRoot && !realTarget.startsWith(realPreviewRoot + path.sep)) {
      sendJson(res, 403, { error: 'Forbidden' });
      return true;
    }

    const body = fs.readFileSync(realTarget);
    const ext = path.extname(realTarget).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Content-Length': String(body.byteLength),
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
    return true;
  }

  const actionMatch = /^\/__feedback\/artifacts\/([^/]+)\/(accept|reject)$/.exec(pathname);
  if (method === 'POST' && actionMatch) {
    let artifactId: string;
    try {
      artifactId = decodeURIComponent(actionMatch[1]);
    } catch {
      sendJson(res, 400, { error: 'Malformed artifact ID' });
      return true;
    }
    if (!ARTIFACT_ID_RE.test(artifactId)) {
      sendJson(res, 400, { error: 'Invalid artifact ID' });
      return true;
    }
    const action = actionMatch[2];
    const metaPath = path.join(root, artifactId, 'meta.json');
    if (!fs.existsSync(metaPath)) {
      sendJson(res, 404, { error: 'Artifact not found' });
      return true;
    }
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ArtifactMeta;
    if (action === 'accept' && meta.status === 'rejected') {
      sendJson(res, 409, { error: 'Cannot accept an already rejected artifact' });
      return true;
    }
    if (action === 'reject' && meta.status === 'accepted') {
      sendJson(res, 409, { error: 'Cannot reject an already accepted artifact' });
      return true;
    }
    meta.status = action === 'accept' ? 'accepted' : 'rejected';
    meta.updatedAt = new Date().toISOString();
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
    sendJson(res, 200, { ok: true, id: meta.id, status: meta.status });
    return true;
  }

  const getMatch = /^\/__feedback\/artifacts\/([^/]+)$/.exec(pathname);
  if (method === 'GET' && getMatch) {
    let artifactId: string;
    try {
      artifactId = decodeURIComponent(getMatch[1]);
    } catch {
      sendJson(res, 400, { error: 'Malformed artifact ID' });
      return true;
    }
    if (!ARTIFACT_ID_RE.test(artifactId)) {
      sendJson(res, 400, { error: 'Invalid artifact ID' });
      return true;
    }
    const bundle = readArtifactDir(root, artifactId);
    if (!bundle) {
      sendJson(res, 404, { error: 'Artifact not found' });
      return true;
    }
    sendJson(res, 200, { meta: bundle.meta, diff: bundle.diff });
    return true;
  }

  sendJson(res, 404, { error: 'Feedback route not found' });
  return true;
}
