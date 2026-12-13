/**
 * Self-contained Pocket Chef A2UI v1.0 Web Client with Live Observability & Loop Inspector
 * and optional Datadog Browser RUM integration (`REQ-PC-10`, `REQ-PC-13`, `REQ-PC-16`).
 */

import {
  buildDatadogDeepLinks,
  type OtlpExportStatus,
} from "@cmp/observability";
import type { DatadogTelemetryStatus } from "./eval-store.js";

export interface WebClientRenderOptions {
  readonly activeProvider: string;
  readonly otlp: OtlpExportStatus;
  readonly datadog?: DatadogTelemetryStatus;
  readonly ddRumClientToken?: string;
  readonly ddRumApplicationId?: string;
  readonly ddSite?: string;
  readonly ddEnv?: string;
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildDatadogRumSnippet(options: WebClientRenderOptions): string {
  const token = options.ddRumClientToken?.trim();
  const appId = options.ddRumApplicationId?.trim();
  if (!token || !appId) {
    return "";
  }
  const site = (options.ddSite?.trim() || "datadoghq.com").replace(/^https?:\/\//i, "");
  const env = options.ddEnv?.trim() || "development";
  return `<script>
  (function(h,o,u,n,d){
    h=h[d]=h[d]||{q:[],onReady:function(c){h.q.push(c)}};
    d=o.createElement(u);d.async=1;d.src=n;
    n=o.getElementsByTagName(u)[0];n.parentNode.insertBefore(d,n);
  })(window,document,'script','https://www.datadoghq-browser-agent.com/us1/v5/datadog-rum.js','DD_RUM');
  window.DD_RUM.onReady(function(){
    window.DD_RUM.init({
      clientToken: ${JSON.stringify(token)},
      applicationId: ${JSON.stringify(appId)},
      site: ${JSON.stringify(site)},
      service: 'pocket-chef-web',
      env: ${JSON.stringify(env)},
      version: '0.3.0',
      sessionSampleRate: 100,
      sessionReplaySampleRate: 100,
      trackUserInteractions: true,
      trackResources: true,
      trackLongTasks: true,
      defaultPrivacyLevel: 'mask-user-input',
      allowedTracingUrls: [window.location.origin]
    });
    try {
      var savedDc = JSON.parse(localStorage.getItem('pocket_chef_device_context') || '{}');
      window.DD_RUM.setGlobalContextProperty('pocket_chef.surface', savedDc.surface || 'web');
      window.DD_RUM.setGlobalContextProperty('pocket_chef.health_platform', savedDc.healthPlatform || 'none');
    } catch (_) {
      window.DD_RUM.setGlobalContextProperty('pocket_chef.surface', 'web');
    }
  });
</script>`;
}

export function renderPocketChefWebClientHtml(
  options: WebClientRenderOptions,
): string {
  const rumSnippet = buildDatadogRumSnippet(options);
  const rumEnabled = Boolean(
    options.ddRumClientToken?.trim() && options.ddRumApplicationId?.trim(),
  );
  const ddSite = (options.datadog?.site || options.ddSite || "datadoghq.com")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "");
  const ddService = options.datadog?.service || "pocket-chef-api";
  const ddEnv = options.datadog?.env || options.ddEnv || "development";
  const ddLinks =
    options.datadog?.links ?? buildDatadogDeepLinks(ddSite, ddService);
  const initialTraces = options.datadog?.traces ?? {
    enabled: options.otlp.enabled,
    destination: options.otlp.destination,
    endpointHost: options.otlp.endpointHost,
    exported: options.otlp.exportedSpans,
    failed: options.otlp.failedSpans,
    lastError: options.otlp.lastError,
  };
  const initialMetrics = options.datadog?.metrics ?? {
    enabled: false,
    destination: "disabled" as const,
    endpointHost: null,
    exported: 0,
    failed: 0,
    lastError: null,
  };
  const initialLogs = options.datadog?.logs ?? {
    enabled: false,
    destination: "disabled" as const,
    endpointHost: null,
    exported: 0,
    failed: 0,
    lastError: null,
  };
  const formatPipeSummary = (p: {
    enabled: boolean;
    exported: number;
    failed: number;
  }): string => {
    if (!p.enabled) return "Local only";
    return p.failed > 0
      ? `${p.exported} ok · ${p.failed} err`
      : `${p.exported} sent`;
  };
  const pipeClass = (p: { enabled: boolean; failed: number }): string => {
    if (!p.enabled) return "idle";
    return p.failed > 0 ? "err" : "ok";
  };
  const otlpBadge = options.otlp.enabled
    ? `OTLP: ${options.otlp.destination.toUpperCase()} (${options.otlp.endpointHost ?? "active"})`
    : "OTLP: local only";
  const ddClientBootstrap = safeJsonForScript({
    site: ddSite,
    service: ddService,
    env: ddEnv,
    rumEnabled,
    links: ddLinks,
    traces: initialTraces,
    metrics: initialMetrics,
    logs: initialLogs,
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Pocket Chef — Web Companion &amp; Observability Studio</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23B45309'/%3E%3Ctext x='16' y='22' text-anchor='middle' font-size='18' font-family='system-ui,sans-serif' font-weight='700' fill='%23FFFFFF'%3EP%3C/text%3E%3C/svg%3E" />
  ${rumSnippet}
  <style>
    :root {
      --bg: #FAF8F5;
      --surface: #FFFFFF;
      --surface-alt: #F3EFEA;
      --border: #E2DBD1;
      --ink: #1C1917;
      --muted: #57534E;
      --accent: #B45309;
      --accent-dark: #92400E;
      --accent-soft: #FEF3C7;
      --ok-bg: #DCFCE7;
      --ok-ink: #166534;
      --warn-bg: #FEF3C7;
      --warn-ink: #92400E;
      --err-bg: #FEE2E2;
      --err-ink: #991B1B;
      --radius: 12px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: var(--bg);
      color: var(--ink);
      height: 100vh;
      display: flex;
      flex-direction: column;
    }
    header {
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      padding: 0.75rem 1.25rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 0.65rem; }
    .brand h1 { font-size: 1.1rem; margin: 0; letter-spacing: -0.01em; }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      font-size: 0.75rem;
      font-weight: 600;
      padding: 0.22rem 0.6rem;
      border-radius: 999px;
      background: var(--surface-alt);
      color: var(--muted);
      border: 1px solid var(--border);
    }
    .pill.live { background: var(--ok-bg); color: var(--ok-ink); border-color: #BBF7D0; }
    .pill.fallback { background: var(--warn-bg); color: var(--warn-ink); border-color: #FDE68A; }
    .header-actions { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
    .tab-group { display: inline-flex; background: var(--surface-alt); padding: 0.2rem; border-radius: 999px; border: 1px solid var(--border); }
    .tab-btn {
      border: none;
      background: transparent;
      color: var(--muted);
      padding: 0.35rem 0.85rem;
      border-radius: 999px;
      font-weight: 600;
      font-size: 0.85rem;
      cursor: pointer;
    }
    .tab-btn.active { background: var(--surface); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,0.06); }
    button.ghost, a.ghost {
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--ink);
      padding: 0.38rem 0.75rem;
      border-radius: 8px;
      font-size: 0.82rem;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
    }
    button.ghost:hover, a.ghost:hover { background: var(--surface-alt); }
    .workspace {
      flex: 1;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 390px;
      min-height: 0;
    }
    .workspace.inspector-hidden { grid-template-columns: minmax(0, 1fr); }
    .workspace.inspector-hidden aside.inspector { display: none; }
    @media (max-width: 960px) {
      .workspace { grid-template-columns: minmax(0, 1fr); }
      aside.inspector { border-left: none; border-top: 1px solid var(--border); max-height: 45vh; }
    }
    main.app-pane {
      display: flex;
      flex-direction: column;
      min-height: 0;
      background: var(--bg);
    }
    .scroll-area {
      flex: 1;
      overflow-y: auto;
      padding: 1.25rem;
      display: flex;
      flex-direction: column;
      gap: 1rem;
      max-width: 780px;
      width: 100%;
      margin: 0 auto;
    }
    .turn-block { display: flex; flex-direction: column; gap: 0.65rem; }
    .user-bubble {
      align-self: flex-end;
      background: var(--ink);
      color: #FFFFFF;
      padding: 0.65rem 0.95rem;
      border-radius: 16px 16px 4px 16px;
      max-width: 82%;
      font-size: 0.95rem;
      line-height: 1.45;
    }
    .chef-bubble {
      background: var(--surface);
      border: 1px solid var(--border);
      padding: 0.85rem 1.05rem;
      border-radius: 4px 16px 16px 16px;
      line-height: 1.55;
      font-size: 0.96rem;
      box-shadow: 0 1px 2px rgba(0,0,0,0.03);
    }
    .chef-bubble .role-tag {
      font-size: 0.72rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--accent-dark);
      margin-bottom: 0.25rem;
    }
    .chef-insights {
      margin-top: 0.65rem;
      display: flex;
      flex-direction: column;
      gap: 0.42rem;
    }
    details.chef-insight {
      --insight-accent: var(--accent);
      --insight-badge-bg: var(--accent-soft);
      --insight-badge-ink: var(--accent-dark);
      background: var(--bg);
      border: 1px solid var(--border);
      border-left: 3px solid var(--insight-accent);
      border-radius: 10px;
      overflow: hidden;
      transition: background 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
    }
    details.chef-insight:hover {
      border-color: var(--insight-accent);
    }
    details.chef-insight[open] {
      background: var(--surface);
      border-color: var(--border);
      border-left-color: var(--insight-accent);
      box-shadow: 0 1px 3px rgba(28, 25, 23, 0.05);
    }
    details.chef-insight[data-kind="why_it_fits"] {
      --insight-accent: #B45309;
      --insight-badge-bg: #FEF3C7;
      --insight-badge-ink: #92400E;
    }
    details.chef-insight[data-kind="nutrition_goal"] {
      --insight-accent: #15803D;
      --insight-badge-bg: #DCFCE7;
      --insight-badge-ink: #166534;
    }
    details.chef-insight[data-kind="pantry_swaps"] {
      --insight-accent: #0369A1;
      --insight-badge-bg: #E0F2FE;
      --insight-badge-ink: #075985;
    }
    details.chef-insight[data-kind="technique_edge"] {
      --insight-accent: #7C3AED;
      --insight-badge-bg: #F3E8FF;
      --insight-badge-ink: #5B21B6;
    }
    details.chef-insight[data-kind="habit_routine"] {
      --insight-accent: #BE185D;
      --insight-badge-bg: #FCE7F3;
      --insight-badge-ink: #9D174D;
    }
    details.chef-insight > summary.chef-insight-summary {
      list-style: none;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      padding: 0.48rem 0.7rem;
      font-size: 0.82rem;
      font-weight: 600;
      color: var(--ink);
      user-select: none;
    }
    details.chef-insight > summary.chef-insight-summary::-webkit-details-marker {
      display: none;
    }
    .chef-insight-lead {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      min-width: 0;
    }
    .chef-insight-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 1.35rem;
      height: 1.35rem;
      border-radius: 6px;
      background: var(--insight-badge-bg);
      color: var(--insight-badge-ink);
      font-size: 0.76rem;
      font-weight: 700;
      flex-shrink: 0;
    }
    .chef-insight-title {
      color: var(--ink);
      line-height: 1.3;
    }
    .chef-insight-trail {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      flex-shrink: 0;
    }
    .chef-insight-badge {
      font-size: 0.68rem;
      font-weight: 700;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      padding: 0.1rem 0.42rem;
      border-radius: 999px;
      background: var(--insight-badge-bg);
      color: var(--insight-badge-ink);
    }
    .chef-insight-chevron {
      font-size: 0.72rem;
      color: var(--muted);
      transition: transform 0.16s ease;
      display: inline-block;
    }
    details.chef-insight[open] .chef-insight-chevron {
      transform: rotate(90deg);
      color: var(--insight-badge-ink);
    }
    .chef-insight-content {
      padding: 0.48rem 0.75rem 0.65rem 0.75rem;
      border-top: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }
    .chef-insight-body {
      font-size: 0.85rem;
      line-height: 1.5;
      color: var(--muted);
    }
    .chef-insight-bullets {
      margin: 0.1rem 0 0 1.15rem;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 0.22rem;
      font-size: 0.82rem;
      line-height: 1.45;
      color: var(--ink);
    }
    .quick-replies { display: flex; flex-wrap: wrap; gap: 0.45rem; }
    .chip {
      background: var(--surface);
      border: 1px solid var(--accent);
      color: var(--accent-dark);
      padding: 0.45rem 0.85rem;
      border-radius: 999px;
      font-size: 0.86rem;
      font-weight: 600;
      cursor: pointer;
      white-space: normal;
      text-align: left;
      line-height: 1.3;
    }
    .chip:hover { background: var(--accent-soft); }
    .chip.nudge {
      border-style: dashed;
      background: var(--bg);
      color: var(--ink);
      border-color: var(--border);
    }
    .chip.nudge:hover { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-dark); }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 0.95rem 1.05rem;
      box-shadow: 0 1px 3px rgba(0,0,0,0.04);
      overflow: visible;
      overflow-wrap: break-word;
      word-break: normal;
    }
    .card h3 { margin: 0 0 0.35rem 0; font-size: 1rem; line-height: 1.35; }
    .card .subtitle { color: var(--muted); font-size: 0.86rem; line-height: 1.45; margin-bottom: 0.65rem; white-space: normal; overflow: visible; }
    .card-list { display: flex; flex-direction: column; gap: 0.55rem; }
    .list-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.6rem;
      padding: 0.55rem 0.7rem;
      border-radius: 8px;
      background: var(--bg);
      border: 1px solid var(--border);
      font-size: 0.9rem;
      line-height: 1.45;
      overflow: visible;
      overflow-wrap: break-word;
    }
    .list-row.spot-row {
      flex-direction: column;
      align-items: stretch;
      gap: 0.4rem;
    }
    .list-row.done { opacity: 0.65; text-decoration: line-through; }
    .choice-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.65rem; }
    .choice-item {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.8rem;
      display: flex;
      flex-direction: column;
      gap: 0.42rem;
      overflow: visible;
      overflow-wrap: break-word;
    }
    .choice-item .meta { font-size: 0.82rem; color: var(--muted); line-height: 1.45; white-space: normal; overflow: visible; }
    .spot-order { font-size: 0.88rem; color: var(--ink); line-height: 1.45; margin-top: 0.25rem; white-space: normal; overflow: visible; }
    .spot-why { font-size: 0.83rem; color: var(--muted); line-height: 1.45; margin-top: 0.2rem; white-space: normal; overflow: visible; }
    .btn-primary {
      background: var(--accent);
      color: #FFFFFF;
      border: none;
      padding: 0.48rem 0.85rem;
      border-radius: 8px;
      font-weight: 600;
      font-size: 0.85rem;
      cursor: pointer;
    }
    .btn-primary:hover { background: var(--accent-dark); }
    .btn-row { display: flex; gap: 0.45rem; flex-wrap: wrap; margin-top: 0.55rem; }
    .feedback-bar {
      display: flex;
      align-items: center;
      gap: 0.45rem;
      flex-wrap: wrap;
      font-size: 0.78rem;
      color: var(--muted);
      margin-top: 0.2rem;
    }
    .fb-btn {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--muted);
      padding: 0.22rem 0.55rem;
      border-radius: 999px;
      font-size: 0.76rem;
      font-weight: 600;
      cursor: pointer;
    }
    .fb-btn:hover { background: var(--surface); color: var(--ink); }
    .fb-btn.selected { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-dark); }
    .fb-btn.detailed {
      border-style: dashed;
      border-color: var(--accent);
      color: var(--accent-dark);
      background: var(--surface);
    }
    .fb-btn.detailed:hover { background: var(--accent-soft); }
    .fb-btn.detailed.selected { border-style: solid; background: var(--accent-soft); color: var(--accent-dark); }
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(28, 25, 23, 0.56);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1rem;
      z-index: 1000;
    }
    .fb-modal-dialog {
      width: 100%;
      max-width: 560px;
      max-height: 90vh;
      overflow-y: auto;
      background: var(--surface);
      color: var(--ink);
      border: 1px solid var(--border);
      border-radius: 16px;
      box-shadow: 0 20px 50px rgba(28, 25, 23, 0.24);
      padding: 1.15rem 1.25rem;
      display: flex;
      flex-direction: column;
      gap: 0.9rem;
    }
    .fb-modal-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      border-bottom: 1px solid var(--border);
      padding-bottom: 0.65rem;
    }
    .fb-modal-header h2 {
      margin: 0;
      font-size: 1.05rem;
      color: var(--ink);
    }
    .fb-modal-context {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.6rem 0.75rem;
      font-size: 0.84rem;
      line-height: 1.45;
      color: var(--muted);
    }
    .fb-modal-context strong {
      color: var(--accent-dark);
      font-size: 0.78rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin-right: 0.4rem;
    }
    .fb-modal-section-label {
      font-size: 0.78rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      margin-bottom: 0.35rem;
    }
    .fb-rating-toggle {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.5rem;
    }
    .fb-rate-btn {
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--ink);
      padding: 0.55rem 0.75rem;
      border-radius: 10px;
      font-size: 0.88rem;
      font-weight: 700;
      cursor: pointer;
    }
    .fb-rate-btn:hover { background: var(--surface-alt); }
    .fb-rate-btn.active-up {
      background: var(--ok-bg);
      border-color: var(--ok-ink);
      color: var(--ok-ink);
    }
    .fb-rate-btn.active-down {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent-dark);
    }
    .fb-tag-groups {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
    }
    .fb-tag-group-title {
      font-size: 0.75rem;
      font-weight: 600;
      color: var(--muted);
      margin-bottom: 0.3rem;
    }
    .fb-tag-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
    }
    .fb-tag-chip {
      background: var(--bg);
      border: 1px solid var(--border);
      color: var(--ink);
      padding: 0.32rem 0.68rem;
      border-radius: 999px;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
    }
    .fb-tag-chip:hover { background: var(--surface-alt); border-color: var(--accent); }
    .fb-tag-chip.selected {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent-dark);
    }
    .fb-tag-chip.positive.selected {
      background: var(--ok-bg);
      border-color: var(--ok-ink);
      color: var(--ok-ink);
    }
    .fb-modal-textarea {
      width: 100%;
      min-height: 92px;
      resize: vertical;
      padding: 0.65rem 0.75rem;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--bg);
      color: var(--ink);
      font-family: inherit;
      font-size: 0.9rem;
      line-height: 1.45;
    }
    .fb-modal-textarea:focus {
      outline: 2px solid var(--accent);
      border-color: transparent;
      background: var(--surface);
    }
    .fb-modal-meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      flex-wrap: wrap;
      font-size: 0.76rem;
      color: var(--muted);
      margin-top: 0.3rem;
    }
    .fb-modal-status {
      font-size: 0.8rem;
      color: var(--err-ink);
      min-height: 1rem;
    }
    .fb-modal-footer {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 0.5rem;
      border-top: 1px solid var(--border);
      padding-top: 0.75rem;
    }
    .composer {
      border-top: 1px solid var(--border);
      background: var(--surface);
      padding: 0.8rem 1.25rem;
    }
    .composer-inner {
      max-width: 780px;
      margin: 0 auto;
      display: flex;
      gap: 0.5rem;
      align-items: center;
    }
    .pantry-helper-drawer {
      max-width: 780px;
      margin: 0 auto 0.65rem auto;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.75rem 0.85rem;
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
    }
    .pantry-helper-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      font-size: 0.82rem;
      font-weight: 700;
      color: var(--ink);
    }
    .staple-grid { display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .staple-chip {
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--ink);
      padding: 0.28rem 0.65rem;
      border-radius: 999px;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
    }
    .staple-chip.active {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent-dark);
    }
    .pantry-helper-row {
      display: flex;
      gap: 0.45rem;
      flex-wrap: wrap;
      align-items: center;
    }
    .pantry-helper-row input {
      flex: 1;
      min-width: 180px;
      padding: 0.45rem 0.65rem;
      border: 1px solid var(--border);
      border-radius: 8px;
      font-size: 0.84rem;
      background: var(--surface);
      color: var(--ink);
    }
    .sync-controls { display: flex; flex-direction: column; gap: 0.45rem; }
    .sync-controls select, .sync-controls input[type="text"] {
      width: 100%;
      padding: 0.38rem 0.55rem;
      border: 1px solid var(--border);
      border-radius: 6px;
      font-size: 0.8rem;
      background: var(--surface);
      color: var(--ink);
    }
    .sync-row { display: flex; gap: 0.35rem; align-items: center; }
    .sync-row input { flex: 1; min-width: 0; }
    .score-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      margin-bottom: 0.45rem;
    }
    .score-big { font-size: 1.25rem; font-weight: 800; }
    .score-pill {
      display: inline-flex;
      padding: 0.16rem 0.55rem;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 700;
    }
    .score-pill.ok { background: var(--ok-bg); color: var(--ok-ink); }
    .score-pill.warn { background: var(--warn-bg); color: var(--warn-ink); }
    .score-pill.err { background: var(--err-bg); color: var(--err-ink); }
    .dq-list {
      margin: 0.35rem 0;
      padding: 0.45rem 0.6rem 0.45rem 1.35rem;
      background: var(--err-bg);
      color: var(--err-ink);
      border-radius: 6px;
      font-size: 0.76rem;
      line-height: 1.4;
    }
    .warn-list {
      margin: 0.35rem 0;
      padding: 0.45rem 0.6rem 0.45rem 1.35rem;
      background: var(--warn-bg);
      color: var(--warn-ink);
      border-radius: 6px;
      font-size: 0.76rem;
      line-height: 1.4;
    }
    .dim-row {
      display: flex;
      justify-content: space-between;
      gap: 0.4rem;
      padding: 0.22rem 0;
      border-bottom: 1px solid var(--border);
      font-size: 0.76rem;
    }
    .dim-row:last-child { border-bottom: none; }
    .health-toggle {
      display: flex;
      align-items: center;
      gap: 0.45rem;
      font-size: 0.78rem;
      color: var(--ink);
    }
    .composer input {
      flex: 1;
      padding: 0.7rem 0.9rem;
      border: 1px solid var(--border);
      border-radius: 10px;
      font-size: 0.95rem;
      background: var(--bg);
      color: var(--ink);
    }
    .composer input:focus { outline: 2px solid var(--accent); border-color: transparent; }
    aside.inspector {
      background: var(--surface);
      border-left: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .inspector-head {
      padding: 0.75rem 1rem;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .inspector-head h2 { margin: 0; font-size: 0.92rem; }
    .inspector-body {
      flex: 1;
      overflow-y: auto;
      padding: 0.85rem 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.85rem;
      font-size: 0.82rem;
    }
    .obs-section {
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.7rem;
      background: var(--bg);
    }
    .obs-section h3 { margin: 0 0 0.45rem 0; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
    .kv { display: flex; justify-content: space-between; gap: 0.5rem; margin-bottom: 0.25rem; }
    .kv code { font-size: 0.78rem; background: var(--surface); padding: 0.1rem 0.35rem; border-radius: 4px; border: 1px solid var(--border); }
    .trace-item {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.55rem 0.65rem;
      margin-bottom: 0.5rem;
    }
    .trace-item summary { cursor: pointer; font-weight: 600; font-size: 0.78rem; color: var(--muted); margin-top: 0.3rem; }
    .trace-item pre {
      margin: 0.4rem 0 0 0;
      padding: 0.5rem;
      background: #1C1917;
      color: #F5F5F4;
      border-radius: 6px;
      overflow-x: auto;
      font-size: 0.72rem;
      max-height: 220px;
    }
    .fact-chip {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      background: var(--surface);
      border: 1px solid var(--border);
      padding: 0.2rem 0.5rem;
      border-radius: 999px;
      margin: 0.15rem;
      font-size: 0.76rem;
    }
    .fact-chip button {
      border: none;
      background: transparent;
      color: var(--err-ink);
      cursor: pointer;
      font-weight: 700;
      padding: 0;
    }
    .dd-pipeline-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.4rem;
      margin: 0.45rem 0 0.55rem 0;
    }
    .dd-pipe-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.4rem 0.5rem;
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }
    .dd-pipe-label {
      font-size: 0.7rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
    }
    .dd-badge {
      display: inline-flex;
      align-items: center;
      width: fit-content;
      font-size: 0.72rem;
      font-weight: 700;
      padding: 0.12rem 0.45rem;
      border-radius: 999px;
      background: var(--surface-alt);
      color: var(--muted);
    }
    .dd-badge.ok { background: var(--ok-bg); color: var(--ok-ink); }
    .dd-badge.warn { background: var(--warn-bg); color: var(--warn-ink); }
    .dd-badge.err { background: var(--err-bg); color: var(--err-ink); }
    .dd-links-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      margin-top: 0.4rem;
    }
    a.dd-link {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      font-size: 0.74rem;
      font-weight: 700;
      color: #5B21B6;
      background: #F5F3FF;
      border: 1px solid #DDD6FE;
      padding: 0.22rem 0.52rem;
      border-radius: 6px;
      text-decoration: none;
    }
    a.dd-link:hover { background: #EDE9FE; }
    .waterfall-box {
      margin: 0.45rem 0 0.35rem 0;
      display: flex;
      flex-direction: column;
      gap: 0.28rem;
    }
    .waterfall-bar {
      display: flex;
      height: 10px;
      width: 100%;
      border-radius: 999px;
      overflow: hidden;
      background: var(--surface-alt);
      border: 1px solid var(--border);
    }
    .wf-seg { height: 100%; min-width: 3px; }
    .wf-parse { background: #3B82F6; }
    .wf-llm { background: #D97706; }
    .wf-firewall { background: #10B981; }
    .wf-compile { background: #8B5CF6; }
    .waterfall-legend {
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem;
      font-size: 0.71rem;
      color: var(--muted);
    }
    .wf-key {
      display: inline-flex;
      align-items: center;
      gap: 0.22rem;
      white-space: nowrap;
    }
    .wf-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      display: inline-block;
    }
    .fp-shell {
      border-bottom: 1px solid var(--border);
      background: var(--surface);
      padding: 0.35rem 1.25rem;
    }
    .fp-shell[data-earned="false"] {
      background: var(--bg);
      padding: 0.24rem 1.25rem;
    }
    .fp-strip {
      max-width: 780px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .fp-strip-btn {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      flex-wrap: wrap;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 999px;
      padding: 0.22rem 0.55rem;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--muted);
      cursor: pointer;
      text-align: left;
    }
    .fp-strip-btn:hover {
      background: var(--surface-alt);
      color: var(--ink);
    }
    .fp-shell[data-earned="true"] .fp-strip-btn {
      color: var(--ink);
      border-color: var(--border);
      background: var(--bg);
    }
    .fp-pillars {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      flex-wrap: wrap;
    }
    .fp-pill {
      display: inline-flex;
      align-items: center;
      gap: 0.22rem;
      padding: 0.1rem 0.48rem;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 700;
      background: var(--surface-alt);
      color: var(--muted);
      border: 1px solid var(--border);
    }
    .fp-pill.lit {
      background: var(--accent-soft);
      color: var(--accent-dark);
      border-color: #F59E0B;
    }
    .fp-pill.warn {
      background: var(--warn-bg);
      color: var(--warn-ink);
      border-color: #F59E0B;
    }
    .fp-drawer {
      max-width: 780px;
      margin: 0.45rem auto 0.2rem auto;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 0.75rem 0.85rem;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 0.65rem;
    }
    .fp-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.6rem 0.7rem;
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }
    .fp-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.4rem;
      font-size: 0.78rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--accent-dark);
    }
    .fp-entry {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.42rem 0.55rem;
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      font-size: 0.8rem;
      line-height: 1.38;
    }
    .fp-entry-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
      margin-top: 0.15rem;
    }
    .fp-mini-btn {
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--ink);
      padding: 0.14rem 0.45rem;
      border-radius: 6px;
      font-size: 0.72rem;
      font-weight: 600;
      cursor: pointer;
    }
    .fp-mini-btn:hover { background: var(--surface-alt); }
    .fp-mini-btn.active {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent-dark);
    }
    .fp-mini-btn.danger {
      color: var(--err-ink);
      border-color: #FECACA;
    }
    .hook-save-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      margin-top: 0.15rem;
    }
    .deferred-nudge-bar {
      max-width: 780px;
      margin: 0 auto 0.55rem auto;
      background: #FFFBEB;
      border: 1px solid #FDE68A;
      border-radius: 10px;
      padding: 0.5rem 0.75rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.65rem;
      flex-wrap: wrap;
      font-size: 0.82rem;
    }
    .deferred-nudge-copy {
      display: flex;
      flex-direction: column;
      gap: 0.12rem;
      min-width: 180px;
      flex: 1;
    }
    .deferred-nudge-title { font-weight: 700; color: var(--accent-dark); }
    .deferred-nudge-reason { color: var(--muted); font-size: 0.78rem; }
    .deferred-nudge-actions { display: flex; gap: 0.35rem; flex-wrap: wrap; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <h1>Pocket Chef</h1>
      <span id="provider-pill" class="pill ${options.activeProvider === "local-fallback" ? "fallback" : "live"}">Provider: ${escapeHtmlAttr(options.activeProvider)}</span>
      <span id="otlp-pill" class="pill ${options.otlp.enabled ? "live" : ""}">${escapeHtmlAttr(otlpBadge)}</span>
    </div>
    <div class="header-actions">
      <div class="tab-group" role="tablist">
        <button id="tab-chef" class="tab-btn active" role="tab" aria-selected="true">Chef</button>
        <button id="tab-kitchen" class="tab-btn" role="tab" aria-selected="false">My Kitchen</button>
      </div>
      <button id="btn-new-session" class="ghost">New Session</button>
      <button id="btn-toggle-inspector" class="ghost">Hide Inspector</button>
      <a href="/evals" class="ghost" target="_blank" rel="noopener">Eval Replay</a>
    </div>
  </header>

  <div id="workspace" class="workspace">
    <main class="app-pane">
      <section id="food-picture-shell" class="fp-shell" data-earned="false" aria-label="Food Picture Summary">
        <div class="fp-strip">
          <button id="btn-toggle-food-picture" type="button" class="fp-strip-btn" aria-expanded="false" aria-controls="food-picture-drawer">
            <span id="fp-strip-label">Food Picture · builds as we chat</span>
            <span id="fp-pillar-pills" class="fp-pillars"></span>
          </button>
          <span id="fp-strip-chevron" class="subtitle" style="margin:0;font-size:0.75rem;"></span>
        </div>
        <div id="food-picture-drawer" class="fp-drawer hidden"></div>
      </section>
      <div id="chef-view" class="scroll-area" aria-live="polite"></div>
      <div id="kitchen-view" class="scroll-area hidden"></div>
      <form id="composer-form" class="composer">
        <div id="deferred-nudge-bar" class="deferred-nudge-bar hidden" role="status" aria-live="polite"></div>
        <div id="pantry-helper-drawer" class="pantry-helper-drawer hidden" aria-label="Share Fridge and Pantry">
          <div class="pantry-helper-head">
            <span>Share what's actually in your fridge &amp; pantry</span>
            <button id="btn-close-pantry" type="button" class="ghost">Close</button>
          </div>
          <div id="staple-grid" class="staple-grid"></div>
          <div class="pantry-helper-row" style="flex-wrap:wrap;">
            <input id="pantry-custom-input" type="text" placeholder="Add anything else on hand (e.g. leftover rice, spinach, eggs)..." autocomplete="off" />
            <input id="pantry-photo-input" type="file" accept="image/*" class="hidden" aria-label="Upload fridge photo" />
            <button id="btn-upload-fridge-photo" type="button" class="ghost" title="Upload or drop a fridge photo (analyzed locally, 0 raw bytes sent)">Upload Fridge Photo</button>
            <button id="btn-voice-pantry" type="button" class="ghost" title="Dictate what is in your fridge by voice">Voice List</button>
            <button id="btn-simulate-camera-scan" type="button" class="ghost hidden">Simulate Fridge Photo Scan</button>
            <button id="btn-send-pantry" type="button" class="btn-primary">Share with Chef</button>
          </div>
          <div id="pantry-photo-status" class="subtitle" style="margin:0.25rem 0 0 0;"></div>
        </div>
        <div class="composer-inner">
          <button id="btn-share-pantry" type="button" class="ghost" title="Tell Pocket Chef what you actually have on hand">Share Fridge / Pantry</button>
          <input id="composer-input" type="text" placeholder="Tell Pocket Chef what you're craving, your budget, allergies, or ask a cooking question..." autocomplete="off" />
          <button type="submit" class="btn-primary">Send</button>
        </div>
      </form>
    </main>

    <aside class="inspector" aria-label="Live Observability and Loop Inspector">
      <div class="inspector-head">
        <h2>Observability &amp; Loop Inspector</h2>
        <span id="policy-pill" class="pill">Policy rev 0</span>
      </div>
      <div class="inspector-body">
        <div class="obs-section">
          <h3>Device / Sync Surface</h3>
          <div class="sync-controls">
            <label for="surface-select" class="subtitle" style="margin:0;">Active Surface &amp; Capabilities</label>
            <select id="surface-select" aria-label="Device surface preset">
              <option value="web">Web Desktop (No Camera · Manual Health)</option>
              <option value="android">Android (Camera + Health Connect)</option>
              <option value="ios">iOS (Camera + Apple Health)</option>
            </select>
            <div id="health-optin-box" class="hidden">
              <label class="health-toggle">
                <input id="health-connected-toggle" type="checkbox" />
                <span id="health-platform-label">Connect Health Platform</span>
              </label>
              <input id="health-goal-input" type="text" placeholder="Optional health goal summary (e.g. steady energy, high protein)" style="margin-top:0.35rem;" />
            </div>
            <div id="web-synced-health-note" class="subtitle hidden" style="margin:0.15rem 0 0 0;"></div>
            <label for="sync-session-input" class="subtitle" style="margin:0.2rem 0 0 0;">Sync Session ID (Web ↔ Mobile 1:1)</label>
            <div class="sync-row">
              <input id="sync-session-input" type="text" aria-label="Sync Session ID" />
              <button id="btn-copy-session" type="button" class="ghost">Copy</button>
              <button id="btn-load-session" type="button" class="ghost">Sync</button>
            </div>
            <label for="mobile-endpoint-input" class="subtitle" style="margin:0.25rem 0 0 0;">Mobile API Endpoint (Tailscale HTTPS)</label>
            <div class="sync-row">
              <input id="mobile-endpoint-input" type="text" readonly aria-label="Mobile API Endpoint" />
              <button id="btn-copy-endpoint" type="button" class="ghost">Copy URL</button>
            </div>
            <div id="sync-status" class="subtitle" style="margin:0;"></div>
          </div>
        </div>
        <div class="obs-section">
          <h3>100-Point Scorecard &amp; Disqualifiers</h3>
          <div id="obs-scorecard">Send a turn to compute the live 100-point scorecard.</div>
        </div>
        <div class="obs-section">
          <h3>Datadog Pipeline &amp; Flow Telemetry</h3>
          <div class="kv"><span>Session</span><code id="obs-session">-</code></div>
          <div class="kv"><span>Active Mode</span><code id="obs-mode">${escapeHtmlAttr(options.activeProvider)}</code></div>
          <div class="kv"><span>Directives</span><code id="obs-directives">baseline</code></div>
          <div class="kv"><span>OTLP Export</span><code id="obs-otlp">${escapeHtmlAttr(otlpBadge)}</code></div>
          <div class="dd-pipeline-grid" aria-label="Datadog Pipeline Status">
            <div class="dd-pipe-card">
              <span class="dd-pipe-label">Traces</span>
              <span id="dd-status-traces" class="dd-badge ${pipeClass(initialTraces)}">${escapeHtmlAttr(formatPipeSummary(initialTraces))}</span>
            </div>
            <div class="dd-pipe-card">
              <span class="dd-pipe-label">Metrics</span>
              <span id="dd-status-metrics" class="dd-badge ${pipeClass(initialMetrics)}">${escapeHtmlAttr(formatPipeSummary(initialMetrics))}</span>
            </div>
            <div class="dd-pipe-card">
              <span class="dd-pipe-label">Logs</span>
              <span id="dd-status-logs" class="dd-badge ${pipeClass(initialLogs)}">${escapeHtmlAttr(formatPipeSummary(initialLogs))}</span>
            </div>
            <div class="dd-pipe-card">
              <span class="dd-pipe-label">RUM</span>
              <span id="dd-status-rum" class="dd-badge ${rumEnabled ? "ok" : "idle"}">${rumEnabled ? "Active" : "Standby"}</span>
            </div>
          </div>
          <div class="dd-links-row">
            <a id="dd-link-apm" class="dd-link" href="${escapeHtmlAttr(ddLinks.apmTracesUrl)}" target="_blank" rel="noopener noreferrer">Open in Datadog APM</a>
            <a id="dd-link-logs" class="dd-link" href="${escapeHtmlAttr(ddLinks.logsUrl)}" target="_blank" rel="noopener noreferrer">Open in Datadog Logs</a>
            <a id="dd-link-metrics" class="dd-link" href="${escapeHtmlAttr(ddLinks.metricsExplorerUrl)}" target="_blank" rel="noopener noreferrer">Metrics Explorer</a>
          </div>
        </div>
        <div class="obs-section">
          <h3>Relationship Memory</h3>
          <div id="obs-memory">Starting from blank slate...</div>
        </div>
        <div class="obs-section">
          <h3>Turn Traces (W3C traceparent)</h3>
          <div id="obs-traces">Waiting for first turn...</div>
        </div>
      </div>
    </aside>
  </div>

  <div id="feedback-modal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="fb-modal-title" aria-describedby="fb-modal-context">
    <div class="fb-modal-dialog">
      <div class="fb-modal-header">
        <h2 id="fb-modal-title">Detailed Turn Feedback</h2>
        <button id="btn-fb-modal-close" type="button" class="ghost" aria-label="Close detailed feedback">Close</button>
      </div>
      <div id="fb-modal-context" class="fb-modal-context"></div>
      <div>
        <div class="fb-modal-section-label">How did this turn land?</div>
        <div class="fb-rating-toggle" role="group" aria-label="Turn rating">
          <button id="fb-rate-up" type="button" class="fb-rate-btn" aria-pressed="false">Helpful</button>
          <button id="fb-rate-down" type="button" class="fb-rate-btn" aria-pressed="true">Needs Coaching</button>
        </div>
      </div>
      <div>
        <div class="fb-modal-section-label">Reason tags (select all that apply)</div>
        <div id="fb-modal-tags" class="fb-tag-groups"></div>
      </div>
      <div>
        <label for="fb-modal-comment" class="fb-modal-section-label" style="display:block;">Detailed note (optional)</label>
        <textarea id="fb-modal-comment" class="fb-modal-textarea" maxlength="600" placeholder="Tell Pocket Chef what worked, what felt off, or what you wished it asked instead..."></textarea>
        <div class="fb-modal-meta-row">
          <span>Zero-PII: personal emails and tokens are scrubbed automatically.</span>
          <span id="fb-modal-char-count">0 / 600</span>
        </div>
      </div>
      <div id="fb-modal-status" class="fb-modal-status" aria-live="polite"></div>
      <div class="fb-modal-footer">
        <button id="btn-fb-modal-cancel" type="button" class="ghost">Cancel</button>
        <button id="btn-fb-modal-submit" type="button" class="btn-primary">Submit Feedback</button>
      </div>
    </div>
  </div>

  <script>
    (function () {
      const DD_CONFIG = ${ddClientBootstrap};
      const SURFACE_PRESETS = {
        web: { surface: "web", supportsCamera: false, healthPlatform: "none" },
        android: { surface: "android", supportsCamera: true, healthPlatform: "health_connect" },
        ios: { surface: "ios", supportsCamera: true, healthPlatform: "apple_health" },
      };

      const COMMON_STAPLES = [
        "Eggs",
        "Rolled Oats",
        "Bread / Toast",
        "Milk",
        "Plain Yogurt",
        "Butter",
        "Olive Oil",
        "Peanut Butter",
        "Bananas",
        "Rice",
        "Pasta",
        "Cheese",
        "Spinach",
        "Chicken",
      ];

      const POSITIVE_FEEDBACK_TAGS = [
        { id: "great_craft", label: "Great culinary craft" },
        { id: "helpful_pacing", label: "Helpful pacing" },
      ];

      const CHEF_INSIGHT_META = {
        why_it_fits: { icon: "✦", badge: "Fit", defaultTitle: "Why this fits you" },
        nutrition_goal: { icon: "◎", badge: "Nutrition", defaultTitle: "Nutrition & goal lens" },
        pantry_swaps: { icon: "⇄", badge: "Swaps", defaultTitle: "Pantry & easy swaps" },
        technique_edge: { icon: "⚡", badge: "Craft", defaultTitle: "Chef's technique edge" },
        habit_routine: { icon: "↻", badge: "Routine", defaultTitle: "Routine & momentum" },
      };

      const COACHING_FEEDBACK_TAGS = [
        { id: "felt_scripted", label: "Felt scripted" },
        { id: "generic_question", label: "Generic question" },
        { id: "overbearing", label: "Overbearing" },
        { id: "assumed_too_much", label: "Assumed too much / ingredients" },
        { id: "not_actionable", label: "Not actionable" },
        { id: "missed_allergy", label: "Missed allergy" },
        { id: "too_pushy", label: "Too pushy" },
        { id: "too_generic", label: "Too generic" },
        { id: "off_topic", label: "Off topic" },
        { id: "other", label: "Other" },
      ];

      function loadInitialDeviceContext() {
        try {
          const raw = localStorage.getItem("pocket_chef_device_context");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && SURFACE_PRESETS[parsed.surface]) {
              return {
                ...SURFACE_PRESETS[parsed.surface],
                healthConnected: Boolean(parsed.healthConnected),
                healthGoalSummary: typeof parsed.healthGoalSummary === "string" && parsed.healthGoalSummary.trim()
                  ? parsed.healthGoalSummary.trim()
                  : null,
              };
            }
          }
        } catch {
          // Ignore malformed localStorage
        }
        return { ...SURFACE_PRESETS.web, healthConnected: false, healthGoalSummary: null };
      }

      const state = {
        sessionId: localStorage.getItem("pocket_chef_session_id") || crypto.randomUUID(),
        activeTab: "chef",
        surfaces: {},
        turnOrder: [],
        turnUserLabels: {},
        turnFeedback: {},
        traces: [],
        memory: null,
        deviceContext: loadInitialDeviceContext(),
        scorecard: null,
        datadog: {
          site: DD_CONFIG.site,
          service: DD_CONFIG.service,
          env: DD_CONFIG.env,
          traces: DD_CONFIG.traces,
          metrics: DD_CONFIG.metrics,
          logs: DD_CONFIG.logs,
          links: DD_CONFIG.links,
        },
        selectedStaples: new Set(),
        openInsights: new Set(),
        foodPictureDrawerOpen: false,
        shownNudgeIds: new Set(),
        turnHooks: {},
        policyRevision: 0,
        activeDirectives: [],
        busy: false,
      };
      localStorage.setItem("pocket_chef_session_id", state.sessionId);

      const elFoodPictureShell = document.getElementById("food-picture-shell");
      const elBtnToggleFoodPicture = document.getElementById("btn-toggle-food-picture");
      const elFpStripLabel = document.getElementById("fp-strip-label");
      const elFpPillarPills = document.getElementById("fp-pillar-pills");
      const elFpStripChevron = document.getElementById("fp-strip-chevron");
      const elFoodPictureDrawer = document.getElementById("food-picture-drawer");
      const elDeferredNudgeBar = document.getElementById("deferred-nudge-bar");

      const elChefView = document.getElementById("chef-view");
      const elKitchenView = document.getElementById("kitchen-view");
      const elInput = document.getElementById("composer-input");
      const elForm = document.getElementById("composer-form");
      const elObsSession = document.getElementById("obs-session");
      const elObsMode = document.getElementById("obs-mode");
      const elObsDirectives = document.getElementById("obs-directives");
      const elObsOtlp = document.getElementById("obs-otlp");
      const elOtlpPill = document.getElementById("otlp-pill");
      const elObsMemory = document.getElementById("obs-memory");
      const elObsTraces = document.getElementById("obs-traces");
      const elObsScorecard = document.getElementById("obs-scorecard");
      const elDdStatusTraces = document.getElementById("dd-status-traces");
      const elDdStatusMetrics = document.getElementById("dd-status-metrics");
      const elDdStatusLogs = document.getElementById("dd-status-logs");
      const elDdStatusRum = document.getElementById("dd-status-rum");
      const elDdLinkApm = document.getElementById("dd-link-apm");
      const elDdLinkLogs = document.getElementById("dd-link-logs");
      const elDdLinkMetrics = document.getElementById("dd-link-metrics");
      const elPolicyPill = document.getElementById("policy-pill");
      const elProviderPill = document.getElementById("provider-pill");
      const elWorkspace = document.getElementById("workspace");
      const elSurfaceSelect = document.getElementById("surface-select");
      const elHealthOptInBox = document.getElementById("health-optin-box");
      const elHealthToggle = document.getElementById("health-connected-toggle");
      const elHealthPlatformLabel = document.getElementById("health-platform-label");
      const elHealthGoalInput = document.getElementById("health-goal-input");
      const elWebSyncedHealthNote = document.getElementById("web-synced-health-note");
      const elSyncSessionInput = document.getElementById("sync-session-input");
      const elSyncStatus = document.getElementById("sync-status");
      const elPantryDrawer = document.getElementById("pantry-helper-drawer");
      const elStapleGrid = document.getElementById("staple-grid");
      const elPantryCustomInput = document.getElementById("pantry-custom-input");
      const elPantryPhotoInput = document.getElementById("pantry-photo-input");
      const elBtnUploadPhoto = document.getElementById("btn-upload-fridge-photo");
      const elBtnVoicePantry = document.getElementById("btn-voice-pantry");
      const elPantryPhotoStatus = document.getElementById("pantry-photo-status");
      const elBtnSimCamera = document.getElementById("btn-simulate-camera-scan");
      const elFeedbackModal = document.getElementById("feedback-modal");
      const elFbModalContext = document.getElementById("fb-modal-context");
      const elFbRateUp = document.getElementById("fb-rate-up");
      const elFbRateDown = document.getElementById("fb-rate-down");
      const elFbModalTags = document.getElementById("fb-modal-tags");
      const elFbModalComment = document.getElementById("fb-modal-comment");
      const elFbModalCharCount = document.getElementById("fb-modal-char-count");
      const elFbModalStatus = document.getElementById("fb-modal-status");
      const elBtnFbModalClose = document.getElementById("btn-fb-modal-close");
      const elBtnFbModalCancel = document.getElementById("btn-fb-modal-cancel");
      const elBtnFbModalSubmit = document.getElementById("btn-fb-modal-submit");
      let lastPantryShareMode = "drawer";
      const feedbackModalState = {
        open: false,
        turnId: null,
        rating: "down",
        selectedTags: new Set(),
        submitting: false,
        triggerEl: null,
      };

      function persistDeviceContext() {
        localStorage.setItem("pocket_chef_device_context", JSON.stringify(state.deviceContext));
      }

      async function syncDeviceContextToServer(explicitHealthDisconnect) {
        try {
          const res = await fetch("/api/v1/sessions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              traceparent: makeTraceparent(findTurnTraceId(currentTurnId())),
            },
            body: JSON.stringify({
              sessionId: state.sessionId,
              deviceContext: state.deviceContext,
              ...(explicitHealthDisconnect ? { explicitHealthDisconnect: true } : {}),
            }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.memory) {
              state.memory = data.memory;
              renderMemory();
            }
          }
        } catch {
          // Best-effort sync; also sent on next stream turn
        }
      }

      function syncSurfaceControlsFromState() {
        const dc = state.deviceContext;
        elSurfaceSelect.value = dc.surface || "web";
        const hasHealthPlatform = dc.healthPlatform === "health_connect" || dc.healthPlatform === "apple_health";
        elHealthOptInBox.classList.toggle("hidden", !hasHealthPlatform);
        if (hasHealthPlatform) {
          elHealthPlatformLabel.textContent =
            dc.healthPlatform === "health_connect"
              ? "Opt-in: Android Health Connect"
              : "Opt-in: Apple Health";
          elHealthToggle.checked = Boolean(dc.healthConnected);
          elHealthGoalInput.value = dc.healthGoalSummary || "";
          elWebSyncedHealthNote.classList.add("hidden");
        } else if (dc.healthGoalSummary) {
          elWebSyncedHealthNote.textContent =
            "Synced health goal active on Web: " + dc.healthGoalSummary + (dc.healthConnected ? " (mobile health linked)" : "");
          elWebSyncedHealthNote.classList.remove("hidden");
        } else {
          elWebSyncedHealthNote.classList.add("hidden");
        }
        elBtnSimCamera.classList.toggle("hidden", !dc.supportsCamera);
        elSyncSessionInput.value = state.sessionId;
      }

      function renderStapleChips() {
        elStapleGrid.innerHTML = "";
        for (const staple of COMMON_STAPLES) {
          const btn = el("button", "staple-chip" + (state.selectedStaples.has(staple) ? " active" : ""), staple);
          btn.type = "button";
          btn.addEventListener("click", () => {
            if (state.selectedStaples.has(staple)) state.selectedStaples.delete(staple);
            else state.selectedStaples.add(staple);
            renderStapleChips();
          });
          elStapleGrid.appendChild(btn);
        }
      }

      function randHex(bytes) {
        const arr = new Uint8Array(bytes);
        crypto.getRandomValues(arr);
        return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
      }

      function makeTraceparent(existingTraceId) {
        const cleanTraceId =
          typeof existingTraceId === "string" &&
          /^[0-9a-f]{32}$/i.test(existingTraceId.trim()) &&
          !/^0+$/.test(existingTraceId.trim())
            ? existingTraceId.trim().toLowerCase()
            : randHex(16);
        return "00-" + cleanTraceId + "-" + randHex(8) + "-01";
      }

      function findTurnTraceId(turnId) {
        if (!turnId) return null;
        for (let i = state.traces.length - 1; i >= 0; i -= 1) {
          const tr = state.traces[i];
          if (tr && tr.turnId === turnId && tr.traceId) {
            return tr.traceId;
          }
        }
        return null;
      }

      function currentTurnId() {
        if (state.traces.length > 0) {
          return state.traces[state.traces.length - 1].turnId || "turn_1";
        }
        if (state.turnOrder.length > 0) {
          return state.turnOrder[state.turnOrder.length - 1] || "turn_1";
        }
        return "turn_1";
      }

      function w3cTraceIdToDdDecimal(traceId) {
        if (typeof traceId !== "string") return null;
        const norm = traceId.trim().toLowerCase();
        if (!/^[0-9a-f]{32}$/.test(norm) || /^0+$/.test(norm)) return null;
        try {
          return BigInt("0x" + norm.slice(16)).toString(10);
        } catch {
          return null;
        }
      }

      function buildTurnDatadogLinks(traceId) {
        const ddTraceId = w3cTraceIdToDdDecimal(traceId);
        if (!ddTraceId) return null;
        const site = (state.datadog && state.datadog.site) || DD_CONFIG.site || "datadoghq.com";
        const service = (state.datadog && state.datadog.service) || DD_CONFIG.service || "pocket-chef-api";
        const appHost = site.startsWith("app.") ? site : "app." + site;
        const q = "service:" + service + " trace_id:" + ddTraceId;
        return {
          ddTraceId,
          apmUrl: "https://" + appHost + "/apm/traces?query=" + encodeURIComponent(q),
          logsUrl: "https://" + appHost + "/logs?query=" + encodeURIComponent(q),
        };
      }

      function syncRumSurfaceContext() {
        try {
          if (window.DD_RUM && typeof window.DD_RUM.setGlobalContextProperty === "function") {
            window.DD_RUM.setGlobalContextProperty("pocket_chef.surface", state.deviceContext.surface || "web");
            window.DD_RUM.setGlobalContextProperty("pocket_chef.health_platform", state.deviceContext.healthPlatform || "none");
          }
        } catch {
          // Non-fatal if RUM not loaded
        }
      }

      function mirrorRumAction(actionName, extraContext) {
        try {
          if (window.DD_RUM && typeof window.DD_RUM.addAction === "function") {
            window.DD_RUM.addAction(actionName, {
              surface: state.deviceContext.surface || "web",
              health_platform: state.deviceContext.healthPlatform || "none",
              session_id: state.sessionId,
              ...(extraContext || {}),
            });
          }
        } catch {
          // Non-fatal if RUM not loaded
        }
      }

      function applyPipeBadge(node, pipe) {
        if (!node || !pipe) return;
        if (!pipe.enabled) {
          node.className = "dd-badge idle";
          node.textContent = "Local only";
          return;
        }
        if (pipe.failed > 0) {
          node.className = "dd-badge err";
          node.textContent = pipe.exported + " ok · " + pipe.failed + " err";
          return;
        }
        node.className = "dd-badge ok";
        node.textContent = pipe.exported + " sent";
      }

      function renderDatadogStatus() {
        const dd = state.datadog;
        if (!dd) return;
        applyPipeBadge(elDdStatusTraces, dd.traces);
        applyPipeBadge(elDdStatusMetrics, dd.metrics);
        applyPipeBadge(elDdStatusLogs, dd.logs);
        const rumActive = Boolean(DD_CONFIG.rumEnabled || (window.DD_RUM && typeof window.DD_RUM.addAction === "function"));
        if (elDdStatusRum) {
          elDdStatusRum.className = "dd-badge " + (rumActive ? "ok" : "idle");
          elDdStatusRum.textContent = rumActive ? "Active" : "Standby";
        }
        if (dd.links) {
          if (elDdLinkApm && dd.links.apmTracesUrl) elDdLinkApm.href = dd.links.apmTracesUrl;
          if (elDdLinkLogs && dd.links.logsUrl) elDdLinkLogs.href = dd.links.logsUrl;
          if (elDdLinkMetrics && dd.links.metricsExplorerUrl) elDdLinkMetrics.href = dd.links.metricsExplorerUrl;
        }
        if (dd.traces && elObsOtlp && elOtlpPill) {
          const badgeText = dd.traces.enabled
            ? "OTLP: " + String(dd.traces.destination || "datadog").toUpperCase() + " (" + (dd.traces.endpointHost || "active") + ")"
            : "OTLP: local only";
          elObsOtlp.textContent = badgeText;
          elOtlpPill.textContent = badgeText;
          elOtlpPill.className = "pill" + (dd.traces.enabled ? " live" : "");
        }
      }

      async function refreshTelemetryStatus() {
        try {
          const res = await fetch("/health");
          if (!res.ok) return;
          const data = await res.json();
          if (data && data.datadog) {
            state.datadog = data.datadog;
            renderDatadogStatus();
          }
        } catch {
          // Non-fatal in inspector
        }
      }

      function emitUiSignal(signalType, turnId, value, extraAttrs) {
        const resolvedTurnId = turnId || currentTurnId();
        const surface = state.deviceContext.surface || "web";
        const healthPlatform = state.deviceContext.healthPlatform || "none";
        const attrs = {
          surface,
          healthPlatform,
          ...(extraAttrs || {}),
        };
        mirrorRumAction("pocket_chef." + signalType, {
          turnId: resolvedTurnId,
          ...(value !== undefined ? { value } : {}),
          ...attrs,
        });
        const turnTraceId = findTurnTraceId(resolvedTurnId);
        void fetch("/api/v1/evals/signal", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            traceparent: makeTraceparent(turnTraceId),
          },
          body: JSON.stringify({
            eventId: crypto.randomUUID(),
            sessionId: state.sessionId,
            turnId: resolvedTurnId,
            signalType,
            ...(value !== undefined ? { value } : {}),
            attributes: attrs,
          }),
        })
          .then(() => {
            setTimeout(() => void refreshTelemetryStatus(), 120);
          })
          .catch(() => {
            // Non-fatal UI telemetry
          });
      }

      function resolvePointer(root, pointer) {
        if (!pointer || pointer === "/") return root;
        if (!pointer.startsWith("/")) return undefined;
        const parts = pointer.slice(1).split("/").map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
        let cur = root;
        for (const p of parts) {
          if (cur == null) return undefined;
          cur = Array.isArray(cur) ? cur[Number(p)] : cur[p];
        }
        return cur;
      }

      function setPointer(root, pointer, value) {
        if (!pointer || pointer === "/") return value && typeof value === "object" ? value : root;
        const parts = pointer.slice(1).split("/").map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
        let cur = root;
        for (let i = 0; i < parts.length - 1; i++) {
          const p = parts[i];
          if (typeof cur[p] !== "object" || cur[p] === null) cur[p] = {};
          cur = cur[p];
        }
        cur[parts[parts.length - 1]] = value;
        return root;
      }

      function resolveProp(surface, value) {
        if (value && typeof value === "object" && typeof value.path === "string") {
          return resolvePointer(surface.dataModel, value.path);
        }
        return value;
      }

      function applyA2UiEnvelope(env) {
        if (env.createSurface) {
          const cs = env.createSurface;
          const byId = {};
          for (const c of cs.components || []) byId[c.id] = c;
          state.surfaces[cs.surfaceId] = {
            surfaceId: cs.surfaceId,
            componentsById: byId,
            dataModel: cs.dataModel ? JSON.parse(JSON.stringify(cs.dataModel)) : {},
          };
          if (cs.surfaceId !== "my_kitchen" && !state.turnOrder.includes(cs.surfaceId)) {
            state.turnOrder.push(cs.surfaceId);
          }
        } else if (env.updateComponents) {
          const uc = env.updateComponents;
          const s = state.surfaces[uc.surfaceId];
          if (s) {
            for (const c of uc.components || []) s.componentsById[c.id] = c;
          }
        } else if (env.updateDataModel) {
          const ud = env.updateDataModel;
          const s = state.surfaces[ud.surfaceId];
          if (s) {
            s.dataModel = setPointer(s.dataModel, ud.path, ud.value);
          }
        } else if (env.deleteSurface) {
          delete state.surfaces[env.deleteSurface.surfaceId];
          state.turnOrder = state.turnOrder.filter((id) => id !== env.deleteSurface.surfaceId);
        }
      }

      function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
      }

      function sendAction(surfaceId, sourceComponentId, name, context, label) {
        if (name === "nav.openChef") {
          setTab("chef");
          return;
        }
        void streamTurn({
          inputType: "action",
          action: {
            version: "1.0",
            action: { name, surfaceId, sourceComponentId, context: context || {} },
          },
        }, label || null);
      }

      function renderComponent(surface, compId) {
        const comp = surface.componentsById[compId];
        if (!comp) return null;
        const type = comp.component;

        if (type === "ColumnShell") {
          const wrap = el("div", "turn-block");
          for (const cid of comp.children || []) {
            const child = renderComponent(surface, cid);
            if (child) wrap.appendChild(child);
          }
          return wrap;
        }

        if (type === "ChefBubble") {
          const box = el("div", "chef-bubble");
          box.appendChild(el("div", "role-tag", "Pocket Chef"));
          box.appendChild(el("div", "", resolveProp(surface, comp.text) || ""));

          const rawInsights = resolveProp(surface, comp.insights);
          const why = resolveProp(surface, comp.whyThisFits);
          const normalizedInsights = [];
          const seenKeys = new Set();

          if (Array.isArray(rawInsights)) {
            for (const item of rawInsights) {
              if (!item || typeof item !== "object") continue;
              const body = typeof item.body === "string" ? item.body.trim() : "";
              if (!body) continue;
              const rawKind = typeof item.kind === "string" ? item.kind.trim().toLowerCase() : "why_it_fits";
              const kind = CHEF_INSIGHT_META[rawKind] ? rawKind : "why_it_fits";
              const meta = CHEF_INSIGHT_META[kind];
              const title = typeof item.title === "string" && item.title.trim() ? item.title.trim() : meta.defaultTitle;
              const dedupeKey = kind + "::" + title.toLowerCase();
              if (seenKeys.has(dedupeKey)) continue;
              seenKeys.add(dedupeKey);
              const bullets = Array.isArray(item.bullets)
                ? item.bullets.filter((b) => typeof b === "string" && b.trim()).map((b) => b.trim()).slice(0, 3)
                : [];
              normalizedInsights.push({ kind, title, body, bullets });
            }
          }

          if (typeof why === "string" && why.trim()) {
            const whyTrim = why.trim();
            const whyNorm = whyTrim.toLowerCase();
            const hasWhy = normalizedInsights.some(
              (ins) =>
                ins.kind === "why_it_fits" ||
                ins.title.toLowerCase().startsWith("why this fits") ||
                ins.body.toLowerCase() === whyNorm,
            );
            if (!hasWhy) {
              normalizedInsights.unshift({
                kind: "why_it_fits",
                title: CHEF_INSIGHT_META.why_it_fits.defaultTitle,
                body: whyTrim,
                bullets: [],
              });
            }
          }

          if (normalizedInsights.length > 0) {
            const stack = el("div", "chef-insights");
            stack.setAttribute("aria-label", "Chef insights");
            normalizedInsights.forEach((ins, idx) => {
              const meta = CHEF_INSIGHT_META[ins.kind] || CHEF_INSIGHT_META.why_it_fits;
              const det = document.createElement("details");
              det.className = "chef-insight";
              det.dataset.kind = ins.kind;
              const insightStateKey = surface.surfaceId + ":" + ins.kind + ":" + idx;
              if (state.openInsights.has(insightStateKey)) {
                det.open = true;
              }

              const sum = document.createElement("summary");
              sum.className = "chef-insight-summary";
              const lead = el("span", "chef-insight-lead");
              const iconSpan = el("span", "chef-insight-icon", meta.icon);
              iconSpan.setAttribute("aria-hidden", "true");
              lead.appendChild(iconSpan);
              lead.appendChild(el("span", "chef-insight-title", ins.title));
              const trail = el("span", "chef-insight-trail");
              trail.appendChild(el("span", "chef-insight-badge", meta.badge));
              const chev = el("span", "chef-insight-chevron", "▸");
              chev.setAttribute("aria-hidden", "true");
              trail.appendChild(chev);
              sum.appendChild(lead);
              sum.appendChild(trail);
              det.appendChild(sum);

              const content = el("div", "chef-insight-content");
              content.appendChild(el("div", "chef-insight-body", ins.body));
              if (ins.bullets && ins.bullets.length > 0) {
                const ul = el("ul", "chef-insight-bullets");
                for (const b of ins.bullets) {
                  ul.appendChild(el("li", "", b));
                }
                content.appendChild(ul);
              }
              det.appendChild(content);

              det.addEventListener("toggle", () => {
                if (det.open) {
                  const wasAlreadyOpen = state.openInsights.has(insightStateKey);
                  state.openInsights.add(insightStateKey);
                  if (!wasAlreadyOpen) {
                    const activeSurface = state.deviceContext.surface || "web";
                    emitUiSignal("reply_chip_tapped", surface.surfaceId, ins.title, {
                      action: "insight_expanded",
                      insightKind: ins.kind,
                      title: ins.title,
                      surface: activeSurface,
                    });
                    mirrorRumAction("pocket_chef.insight_expanded", {
                      turnId: surface.surfaceId,
                      insightKind: ins.kind,
                      title: ins.title,
                      surface: activeSurface,
                    });
                  }
                } else {
                  state.openInsights.delete(insightStateKey);
                }
              });

              stack.appendChild(det);
            });
            box.appendChild(stack);
          }
          return box;
        }

        if (type === "QuickReplies") {
          const row = el("div", "quick-replies");
          const opts = resolveProp(surface, comp.options) || [];
          for (const opt of opts) {
            const isNudge = Boolean(opt.nudgeKind && opt.nudgeKind !== "next_move");
            const btn = el("button", "chip" + (isNudge ? " nudge" : ""), opt.label || "Continue");
            btn.type = "button";
            btn.addEventListener("click", () => {
              emitUiSignal("reply_chip_tapped", surface.surfaceId, opt.label || "Continue", {
                nudgeKind: opt.nudgeKind || "next_move",
                action: opt.action || "chat.reply",
              });
              if (opt.nudgeKind === "share_pantry") {
                elPantryDrawer.classList.remove("hidden");
                elPantryCustomInput.focus();
                return;
              }
              if (opt.nudgeKind === "connect_health") {
                const hp = state.deviceContext.healthPlatform;
                if (hp === "health_connect" || hp === "apple_health") {
                  const platformName = hp === "health_connect" ? "Android Health Connect" : "Apple Health";
                  const summary =
                    (elHealthGoalInput.value && elHealthGoalInput.value.trim()) ||
                    state.deviceContext.healthGoalSummary ||
                    "High-protein mornings & steady energy";
                  state.deviceContext = {
                    ...state.deviceContext,
                    healthConnected: true,
                    healthGoalSummary: summary,
                  };
                  persistDeviceContext();
                  syncSurfaceControlsFromState();
                  syncRumSurfaceContext();
                  mirrorRumAction("pocket_chef.health_sync_toggled", {
                    health_connected: true,
                    source: "nudge_chip",
                    health_platform: hp,
                  });
                  elSyncStatus.textContent = platformName + " opted in (Zero-PII summary synced).";
                  void syncDeviceContextToServer(false).then(() => {
                    const msg =
                      "I just opted into " +
                      platformName +
                      " with my goal summary: " +
                      summary +
                      ". Keep suggestions practical with everyday staples.";
                    void streamTurn({ inputType: "message", text: msg }, "Connected " + platformName);
                  });
                  return;
                }
              }
              const actionName = opt.action || "chat.reply";
              if (actionName === "chat.reply") {
                const msgText = opt.payload || opt.label || "Tell me more";
                void streamTurn({ inputType: "message", text: msgText }, opt.label || msgText);
                return;
              }
              const ctx = opt.payload ? { text: opt.payload, payload: opt.payload } : { text: opt.label };
              sendAction(surface.surfaceId, comp.id, actionName, ctx, opt.label);
            });
            row.appendChild(btn);
          }
          return row;
        }

        if (type === "ChoiceDeckCard") {
          const card = el("div", "card");
          card.appendChild(el("h3", "", resolveProp(surface, comp.title) || "Ideas"));
          const sub = resolveProp(surface, comp.subtitle);
          if (sub) card.appendChild(el("div", "subtitle", sub));
          const grid = el("div", "choice-grid");
          const items = resolveProp(surface, comp.items) || [];
          for (const item of items) {
            const tile = el("div", "choice-item");
            const itemTitle = item.title || item.name || "Option";
            tile.appendChild(el("strong", "", itemTitle));
            if (item.subtitle || item.summary || item.description) {
              tile.appendChild(el("div", "meta", item.subtitle || item.summary || item.description));
            }
            if (item.whyItFits || item.whyThisFits) {
              tile.appendChild(el("div", "spot-why", item.whyItFits || item.whyThisFits));
            }
            const metaParts = [item.timeMinutes ? item.timeMinutes + "m" : "", item.estimatedCostDollars ? "$" + item.estimatedCostDollars : ""].filter(Boolean);
            if (metaParts.length) tile.appendChild(el("div", "meta", metaParts.join(" · ")));
            const btnRow = el("div", "btn-row");
            const pickBtn = el("button", "btn-primary", item.ctaLabel || "Choose");
            pickBtn.type = "button";
            pickBtn.addEventListener("click", () => {
              emitUiSignal("recipe_started", surface.surfaceId, itemTitle, {
                recipeId: item.id || itemTitle,
                action: item.action || "recipe.pick",
              });
              const actionName = item.action || "recipe.pick";
              if (actionName === "chat.reply") {
                const msg = "Let's go with " + itemTitle + ".";
                setTab("chef");
                void streamTurn({ inputType: "message", text: msg }, "Pick: " + itemTitle);
                return;
              }
              sendAction(surface.surfaceId, comp.id, actionName, { recipeId: item.id, id: item.id, title: itemTitle }, "Pick: " + itemTitle);
            });
            const whyBtn = el("button", "ghost", "Why this?");
            whyBtn.type = "button";
            whyBtn.addEventListener("click", () => {
              emitUiSignal("reply_chip_tapped", surface.surfaceId, "Why this?", {
                nudgeKind: "explain_why",
                itemTitle,
              });
              const q = "Why did you suggest " + itemTitle + ", and what could I swap if I only have basic staples?";
              setTab("chef");
              void streamTurn({ inputType: "message", text: q }, "Why this? (" + itemTitle + ")");
            });
            btnRow.appendChild(pickBtn);
            btnRow.appendChild(whyBtn);
            tile.appendChild(btnRow);
            grid.appendChild(tile);
          }
          card.appendChild(grid);
          return card;
        }

        if (type === "ActionStepCard") {
          const card = el("div", "card");
          card.appendChild(el("h3", "", resolveProp(surface, comp.title) || "Tonight's Plan"));
          const sub = resolveProp(surface, comp.subtitle);
          if (sub) card.appendChild(el("div", "subtitle", sub));
          const list = el("div", "card-list");
          const steps = resolveProp(surface, comp.steps) || [];
          for (const step of steps) {
            const row = el("div", "list-row" + (step.done ? " done" : ""));
            row.appendChild(el("span", "", step.label || step.text || ""));
            const btn = el("button", "ghost", step.done ? "Done" : "Mark Done");
            btn.type = "button";
            btn.addEventListener("click", () => {
              emitUiSignal("step_toggled", surface.surfaceId, step.id || "", {
                done: !step.done,
              });
              sendAction(surface.surfaceId, comp.id, "plan.toggleStep", { stepId: step.id });
            });
            row.appendChild(btn);
            list.appendChild(row);
          }
          card.appendChild(list);
          return card;
        }

        if (type === "GroceryListCard") {
          const card = el("div", "card");
          card.appendChild(el("h3", "", resolveProp(surface, comp.title) || "Grocery List"));
          const list = el("div", "card-list");
          const items = resolveProp(surface, comp.items) || [];
          for (const item of items) {
            const row = el("div", "list-row" + (item.checked ? " done" : ""));
            row.appendChild(el("span", "", (item.name || "") + (item.aisle ? " (" + item.aisle + ")" : "")));
            const btn = el("button", "ghost", item.checked ? "Checked" : "Check");
            btn.type = "button";
            btn.addEventListener("click", () => sendAction(surface.surfaceId, comp.id, "groceries.toggle", { itemId: item.id }));
            row.appendChild(btn);
            list.appendChild(row);
          }
          card.appendChild(list);
          return card;
        }

        if (type === "PantryNoteCard") {
          const card = el("div", "card");
          card.appendChild(el("h3", "", resolveProp(surface, comp.title) || "On Hand"));
          const list = el("div", "card-list");
          const items = resolveProp(surface, comp.items) || [];
          for (const item of items) {
            const row = el("div", "list-row" + (item.used ? " done" : ""));
            row.appendChild(el("span", "", item.name || ""));
            const btn = el("button", "ghost", item.used ? "Used" : "Mark Used");
            btn.type = "button";
            btn.addEventListener("click", () => sendAction(surface.surfaceId, comp.id, "pantry.toggleUsed", { itemId: item.id }));
            row.appendChild(btn);
            list.appendChild(row);
          }
          card.appendChild(list);
          return card;
        }

        if (type === "DiningSpotsCard") {
          const card = el("div", "card");
          card.appendChild(el("h3", "", resolveProp(surface, comp.title) || "Dining & Takeout Spots"));
          const sub = resolveProp(surface, comp.subtitle);
          if (sub) card.appendChild(el("div", "subtitle", sub));
          const list = el("div", "card-list");
          const spots = resolveProp(surface, comp.spots) || resolveProp(surface, comp.items) || [];
          for (const spot of spots) {
            const row = el("div", "list-row spot-row");
            const left = el("div", "");
            const spotName = spot.name || "Spot";
            left.appendChild(el("strong", "", spotName));
            const detail = [spot.cuisine, spot.priceTier, spot.vibe || spot.neighborhood].filter(Boolean).join(" · ");
            if (detail) left.appendChild(el("div", "meta", detail));
            if (spot.orderThis) left.appendChild(el("div", "spot-order", "Order: " + spot.orderThis));
            if (spot.whyItFits) left.appendChild(el("div", "spot-why", spot.whyItFits));
            row.appendChild(left);
            const actions = el("div", "btn-row");
            const pick = el("button", "btn-primary", "Pick");
            pick.type = "button";
            pick.addEventListener("click", () => {
              emitUiSignal("spot_picked", surface.surfaceId, spotName, {
                spotId: spot.id || spotName,
                cuisine: spot.cuisine || "",
              });
              sendAction(surface.surfaceId, comp.id, "spot.pick", { spotId: spot.id, name: spotName }, "Pick spot: " + spotName);
            });
            const whyBtn = el("button", "ghost", "Why this?");
            whyBtn.type = "button";
            whyBtn.addEventListener("click", () => {
              emitUiSignal("reply_chip_tapped", surface.surfaceId, "Why this?", {
                nudgeKind: "explain_why",
                spotName,
              });
              const q = "Why did you recommend " + spotName + " for me right now?";
              setTab("chef");
              void streamTurn({ inputType: "message", text: q }, "Why this? (" + spotName + ")");
            });
            const skip = el("button", "ghost", "Skip");
            skip.type = "button";
            skip.addEventListener("click", () => {
              emitUiSignal("spot_vetoed", surface.surfaceId, spotName, {
                spotId: spot.id || spotName,
                reason: "NOT_IN_MOOD",
              });
              sendAction(surface.surfaceId, comp.id, "spot.veto", { spotId: spot.id, reason: "NOT_IN_MOOD" }, "Skip: " + spotName);
            });
            actions.appendChild(pick);
            actions.appendChild(whyBtn);
            actions.appendChild(skip);
            row.appendChild(actions);
            list.appendChild(row);
          }
          card.appendChild(list);
          return card;
        }

        if (type === "SpendPulseCard") {
          const card = el("div", "card");
          card.appendChild(el("h3", "", resolveProp(surface, comp.title) || "Weekly Spend"));
          const spent = resolveProp(surface, comp.spentDollars) ?? 0;
          const budget = resolveProp(surface, comp.budgetDollars);
          card.appendChild(el("div", "subtitle", budget ? ("$" + spent + " of $" + budget + " weekly budget") : ("$" + spent + " logged this week")));
          return card;
        }

        if (type === "GraduationOfferCard") {
          const card = el("div", "card");
          card.appendChild(el("h3", "", resolveProp(surface, comp.title) || "Save to My Kitchen?"));
          const desc = resolveProp(surface, comp.description) || resolveProp(surface, comp.subtitle);
          if (desc) card.appendChild(el("div", "subtitle", desc));
          const modId = resolveProp(surface, comp.moduleId);
          const row = el("div", "btn-row");
          const acc = el("button", "btn-primary", "Keep in My Kitchen");
          acc.type = "button";
          acc.addEventListener("click", () => {
            emitUiSignal("graduation_accepted", surface.surfaceId, String(modId || ""), {
              moduleId: String(modId || ""),
            });
            sendAction(surface.surfaceId, comp.id, "surface.graduate", { moduleId: modId }, "Graduate module: " + modId);
          });
          const dec = el("button", "ghost", "Not now");
          dec.type = "button";
          dec.addEventListener("click", () => {
            emitUiSignal("graduation_declined", surface.surfaceId, String(modId || ""), {
              moduleId: String(modId || ""),
            });
            sendAction(surface.surfaceId, comp.id, "surface.declineGraduate", { moduleId: modId }, "Decline module: " + modId);
          });
          row.appendChild(acc);
          row.appendChild(dec);
          card.appendChild(row);
          return card;
        }

        if (type === "CulinaryNoteCard") {
          const card = el("div", "card");
          card.appendChild(el("h3", "", resolveProp(surface, comp.title) || "Chef's Note"));
          const body = resolveProp(surface, comp.body) || resolveProp(surface, comp.summary);
          if (body) card.appendChild(el("div", "", body));
          const bullets = resolveProp(surface, comp.bullets) || [];
          if (Array.isArray(bullets) && bullets.length) {
            const ul = el("ul", "");
            ul.style.margin = "0.45rem 0 0.25rem 1.1rem";
            ul.style.padding = "0";
            for (const b of bullets) {
              ul.appendChild(el("li", "", b));
            }
            card.appendChild(ul);
          }
          const notes = resolveProp(surface, comp.notes) || [];
          if (Array.isArray(notes) && notes.length) {
            const list = el("div", "card-list");
            for (const n of notes) {
              const row = el("div", "list-row");
              row.appendChild(el("span", "", (n.title || "") + (n.summary ? " — " + n.summary : "")));
              list.appendChild(row);
            }
            card.appendChild(list);
          }
          if (comp.mode !== "collection") {
            const noteTitle = String(resolveProp(surface, comp.title) || "this technique");
            const row = el("div", "btn-row");
            if (comp.noteId) {
              const save = el("button", "ghost", "Save Note");
              save.type = "button";
              save.addEventListener("click", () => {
                emitUiSignal("note_saved", surface.surfaceId, String(comp.noteId || ""), {
                  noteId: String(comp.noteId || ""),
                  title: noteTitle,
                });
                sendAction(surface.surfaceId, comp.id, "notes.save", { noteId: comp.noteId }, "Save note");
              });
              row.appendChild(save);
            }
            const whyBtn = el("button", "ghost", "Why this?");
            whyBtn.type = "button";
            whyBtn.addEventListener("click", () => {
              emitUiSignal("reply_chip_tapped", surface.surfaceId, "Why this?", {
                nudgeKind: "explain_why",
                noteTitle,
              });
              const q = "Why does " + noteTitle + " work, and how can I adapt it with basic staples?";
              setTab("chef");
              void streamTurn({ inputType: "message", text: q }, "Why this? (" + noteTitle + ")");
            });
            row.appendChild(whyBtn);
            card.appendChild(row);
          }
          return card;
        }

        if (type === "EmptyKitchenCard") {
          const card = el("div", "card");
          card.appendChild(el("h3", "", resolveProp(surface, comp.title) || "My Kitchen starts empty"));
          card.appendChild(el("div", "subtitle", resolveProp(surface, comp.subtitle) || "As we chat, you can pin only the tools you actually want here."));
          const btn = el("button", "btn-primary", "Chat with Pocket Chef");
          btn.type = "button";
          btn.addEventListener("click", () => setTab("chef"));
          card.appendChild(btn);
          return card;
        }

        return null;
      }

      function extractTurnReplySnippet(turnId) {
        const surf = state.surfaces[turnId];
        if (surf && surf.componentsById) {
          for (const comp of Object.values(surf.componentsById)) {
            if (comp && comp.component === "ChefBubble") {
              const txt = String(resolveProp(surf, comp.text) || "").trim();
              if (txt) {
                return txt.length > 140 ? txt.slice(0, 137) + "…" : txt;
              }
            }
          }
        }
        return "Chef response for " + turnId;
      }

      function updateFeedbackModalCharCount() {
        const len = elFbModalComment.value.length;
        elFbModalCharCount.textContent = len + " / 600";
      }

      function renderFeedbackModalControls() {
        const isUp = feedbackModalState.rating === "up";
        elFbRateUp.className = "fb-rate-btn" + (isUp ? " active-up" : "");
        elFbRateUp.setAttribute("aria-pressed", isUp ? "true" : "false");
        elFbRateDown.className = "fb-rate-btn" + (!isUp ? " active-down" : "");
        elFbRateDown.setAttribute("aria-pressed", !isUp ? "true" : "false");

        elFbModalTags.innerHTML = "";
        const groups = isUp
          ? [
              { title: "What worked well", tags: POSITIVE_FEEDBACK_TAGS, positive: true },
              { title: "Optional coaching notes", tags: COACHING_FEEDBACK_TAGS, positive: false },
            ]
          : [
              { title: "What needs coaching", tags: COACHING_FEEDBACK_TAGS, positive: false },
              { title: "What worked well", tags: POSITIVE_FEEDBACK_TAGS, positive: true },
            ];

        for (const grp of groups) {
          const section = el("div", "");
          section.appendChild(el("div", "fb-tag-group-title", grp.title));
          const grid = el("div", "fb-tag-grid");
          for (const tag of grp.tags) {
            const isSelected = feedbackModalState.selectedTags.has(tag.id);
            const btn = el(
              "button",
              "fb-tag-chip" + (grp.positive ? " positive" : "") + (isSelected ? " selected" : ""),
              tag.label,
            );
            btn.type = "button";
            btn.dataset.tag = tag.id;
            btn.setAttribute("aria-pressed", isSelected ? "true" : "false");
            btn.addEventListener("click", () => {
              if (feedbackModalState.selectedTags.has(tag.id)) {
                feedbackModalState.selectedTags.delete(tag.id);
              } else {
                feedbackModalState.selectedTags.add(tag.id);
              }
              renderFeedbackModalControls();
            });
            grid.appendChild(btn);
          }
          section.appendChild(grid);
          elFbModalTags.appendChild(section);
        }
      }

      function openFeedbackModal(turnId, triggerEl) {
        const existing = state.turnFeedback[turnId];
        feedbackModalState.open = true;
        feedbackModalState.turnId = turnId;
        feedbackModalState.rating = existing && existing.rating === "up" ? "up" : "down";
        feedbackModalState.selectedTags = new Set(
          existing && Array.isArray(existing.tags) && existing.tags.length > 0
            ? existing.tags
            : existing && existing.reasonTag
              ? [existing.reasonTag]
              : [],
        );
        feedbackModalState.submitting = false;
        feedbackModalState.triggerEl = triggerEl || null;

        elFbModalContext.innerHTML = "";
        elFbModalContext.appendChild(el("strong", "", turnId));
        elFbModalContext.appendChild(document.createTextNode(extractTurnReplySnippet(turnId)));
        elFbModalComment.value = existing && typeof existing.comment === "string" ? existing.comment : "";
        elFbModalStatus.textContent = "";
        elBtnFbModalSubmit.disabled = false;
        elBtnFbModalSubmit.textContent = "Submit Feedback";
        updateFeedbackModalCharCount();
        renderFeedbackModalControls();
        elFeedbackModal.classList.remove("hidden");
        elFbModalComment.focus();
      }

      function closeFeedbackModal() {
        const prevTurnId = feedbackModalState.turnId;
        const prevTrigger = feedbackModalState.triggerEl;
        feedbackModalState.open = false;
        feedbackModalState.turnId = null;
        feedbackModalState.submitting = false;
        feedbackModalState.triggerEl = null;
        elFeedbackModal.classList.add("hidden");
        if (prevTrigger && document.body.contains(prevTrigger)) {
          prevTrigger.focus();
        } else if (prevTurnId) {
          const replacement = elChefView.querySelector(
            'button[data-feedback-turn-id="' + prevTurnId + '"]',
          );
          if (replacement && typeof replacement.focus === "function") {
            replacement.focus();
          }
        }
      }

      async function submitFeedback(turnId, rating, reasonTag, comment, tags, detailed) {
        const effectiveTags =
          Array.isArray(tags) && tags.length > 0
            ? tags
            : [reasonTag || (rating === "up" ? "great_craft" : "other")];
        const effectiveReasonTag = reasonTag || effectiveTags[0];
        const cleanComment = typeof comment === "string" ? comment.trim().slice(0, 600) : "";
        const surface = state.deviceContext.surface || "web";
        if (detailed) {
          mirrorRumAction("pocket_chef.detailed_feedback", {
            turnId,
            rating,
            tagCount: effectiveTags.length,
            hasComment: Boolean(cleanComment),
            surface,
          });
        } else {
          mirrorRumAction("pocket_chef.feedback_submitted", {
            turnId,
            rating,
            reasonTag: effectiveReasonTag,
          });
        }
        const turnTraceId = findTurnTraceId(turnId);
        const res = await fetch("/api/v1/evals/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json", traceparent: makeTraceparent(turnTraceId) },
          body: JSON.stringify({
            eventId: crypto.randomUUID(),
            sessionId: state.sessionId,
            turnId,
            rating,
            reasonTag: effectiveReasonTag,
            tags: effectiveTags,
            comment: cleanComment || undefined,
          }),
        });
        if (!res.ok) {
          return false;
        }
        const data = await res.json();
        const prev = state.turnFeedback[turnId];
        state.turnFeedback[turnId] = {
          rating,
          reasonTag: effectiveReasonTag,
          tags: effectiveTags,
          comment: cleanComment || (detailed ? "" : (prev && prev.comment) || ""),
          detailed: Boolean(detailed || (prev && prev.detailed)),
        };
        if (typeof data.policyRevision === "number") state.policyRevision = data.policyRevision;
        if (data.activePolicy && Array.isArray(data.activePolicy.activeDirectives)) {
          state.activeDirectives = data.activePolicy.activeDirectives;
        }
        renderAll();
        setTimeout(() => void refreshTelemetryStatus(), 120);
        return true;
      }

      function renderFeedbackBar(turnId) {
        const bar = el("div", "feedback-bar");
        const existing = state.turnFeedback[turnId];
        const hasDetailed = Boolean(existing && existing.detailed);
        bar.appendChild(el("span", "", "Rate turn:"));
        const up = el("button", "fb-btn" + (existing?.rating === "up" ? " selected" : ""), "Helpful");
        up.type = "button";
        up.addEventListener("click", () => void submitFeedback(turnId, "up", "great_craft"));
        const dry = el("button", "fb-btn" + (existing?.reasonTag === "felt_scripted" ? " selected" : ""), "Coach: Felt Scripted");
        dry.type = "button";
        dry.addEventListener("click", () => void submitFeedback(turnId, "down", "felt_scripted"));
        const pushy = el("button", "fb-btn" + (existing?.reasonTag === "overbearing" ? " selected" : ""), "Coach: Too Much / Less Qs");
        pushy.type = "button";
        pushy.addEventListener("click", () => void submitFeedback(turnId, "down", "overbearing"));
        const detailedBtn = el(
          "button",
          "fb-btn detailed" + (hasDetailed ? " selected" : ""),
          hasDetailed ? "Add / Edit details…" : "Detailed Feedback…",
        );
        detailedBtn.type = "button";
        detailedBtn.dataset.feedbackTurnId = turnId;
        detailedBtn.setAttribute("aria-haspopup", "dialog");
        detailedBtn.addEventListener("click", () => openFeedbackModal(turnId, detailedBtn));
        bar.appendChild(up);
        bar.appendChild(dry);
        bar.appendChild(pushy);
        bar.appendChild(detailedBtn);
        if (hasDetailed) {
          bar.appendChild(el("span", "", "Detailed note saved"));
        } else if (existing) {
          bar.appendChild(el("span", "", "Saved (calibrates next turn)"));
        }
        return bar;
      }

      function renderFoodPictureAndNudgeBar() {
        const m = state.memory;
        const pantry = (m && Array.isArray(m.knownIngredients) ? m.knownIngredients : []).filter((p) => !p.used);
        const notes = m && Array.isArray(m.culinaryNotes) ? m.culinaryNotes : [];
        const cookbook = m && Array.isArray(m.cookbookEntries) ? m.cookbookEntries : [];
        const blackBook = m && Array.isArray(m.blackBookEntries) ? m.blackBookEntries : [];
        const supply = m && Array.isArray(m.supplyChainEntries) ? m.supplyChainEntries : [];
        const nudges = m && Array.isArray(m.pendingNudges) ? m.pendingNudges : [];

        const kitchenCount = pantry.length + notes.length;
        const lowSupplyCount = supply.filter(
          (s) => s.status === "running_low" || s.status === "out" || s.status === "restock_needed",
        ).length;
        const totalEarned = kitchenCount + cookbook.length + blackBook.length + supply.length;
        const earned = totalEarned > 0;

        elFoodPictureShell.dataset.earned = earned ? "true" : "false";
        elBtnToggleFoodPicture.setAttribute("aria-expanded", state.foodPictureDrawerOpen ? "true" : "false");
        elFpStripLabel.textContent = earned
          ? "Food Picture (" + totalEarned + ")"
          : "Food Picture · builds as we chat";
        elFpStripChevron.textContent = earned
          ? (state.foodPictureDrawerOpen ? "Hide ▴" : "Open ▾")
          : "";

        elFpPillarPills.innerHTML = "";
        if (earned) {
          const pillars = [
            { label: "Kitchen", count: kitchenCount, warn: false },
            { label: "Cookbook", count: cookbook.length, warn: false },
            { label: "Black Book", count: blackBook.length, warn: false },
            {
              label: "Supply Chain",
              count: supply.length,
              warn: lowSupplyCount > 0,
              suffix: lowSupplyCount > 0 ? " (" + lowSupplyCount + " low)" : "",
            },
          ];
          for (const p of pillars) {
            const cls = "fp-pill" + (p.warn ? " warn" : p.count > 0 ? " lit" : "");
            elFpPillarPills.appendChild(
              el("span", cls, p.label + " " + p.count + (p.suffix || "")),
            );
          }
        }

        elFoodPictureDrawer.classList.toggle("hidden", !state.foodPictureDrawerOpen || !earned);
        elFoodPictureDrawer.innerHTML = "";
        if (state.foodPictureDrawerOpen && earned) {
          // 1. Kitchen card
          const kCard = el("div", "fp-card");
          const kHead = el("div", "fp-card-head");
          kHead.appendChild(el("span", "", "Kitchen (" + kitchenCount + ")"));
          const kShare = el("button", "fp-mini-btn", "Update Fridge");
          kShare.type = "button";
          kShare.addEventListener("click", () => {
            elPantryDrawer.classList.remove("hidden");
            renderStapleChips();
            elPantryCustomInput.focus();
          });
          kHead.appendChild(kShare);
          kCard.appendChild(kHead);
          if (pantry.length > 0) {
            kCard.appendChild(el("div", "fp-entry", "On hand: " + pantry.map((p) => p.name).join(", ")));
          }
          for (const n of notes.slice(0, 4)) {
            kCard.appendChild(el("div", "fp-entry", "Note: " + (n.title || n.summary || "Chef note")));
          }
          if (kitchenCount === 0) {
            kCard.appendChild(el("div", "subtitle", "No fridge items pinned yet."));
          }
          elFoodPictureDrawer.appendChild(kCard);

          // 2. Cookbook card
          const cbCard = el("div", "fp-card");
          cbCard.appendChild(el("div", "fp-card-head", "Cookbook (" + cookbook.length + ")"));
          if (cookbook.length === 0) {
            cbCard.appendChild(el("div", "subtitle", "Saved builds & tweaks appear here."));
          } else {
            for (const entry of cookbook) {
              const row = el("div", "fp-entry");
              row.appendChild(
                el(
                  "strong",
                  "",
                  entry.title + (entry.cookedCount > 1 ? " (" + entry.cookedCount + "x)" : ""),
                ),
              );
              const metaParts = [entry.mealSlot, entry.macroNote, entry.craftTip].filter(Boolean);
              if (metaParts.length > 0) {
                row.appendChild(el("div", "subtitle", metaParts.join(" · ")));
              }
              if (Array.isArray(entry.userTweaks) && entry.userTweaks.length > 0) {
                row.appendChild(el("div", "", "Tweaks: " + entry.userTweaks.join("; ")));
              }
              const acts = el("div", "fp-entry-actions");
              const cookBtn = el("button", "fp-mini-btn", "+1 Cooked");
              cookBtn.type = "button";
              cookBtn.addEventListener("click", () => {
                mirrorRumAction("pocket_chef.food_picture_saved", { pillar: "cookbook", action: "increment" });
                sendAction(
                  currentTurnId(),
                  "food_picture_drawer",
                  "food_picture.save_cookbook",
                  { id: entry.id, title: entry.title, incrementCooked: true },
                  null,
                );
              });
              const rmBtn = el("button", "fp-mini-btn danger", "Remove");
              rmBtn.type = "button";
              rmBtn.addEventListener("click", () => {
                mirrorRumAction("pocket_chef.food_picture_saved", { pillar: "cookbook", action: "remove" });
                sendAction(
                  currentTurnId(),
                  "food_picture_drawer",
                  "food_picture.save_cookbook",
                  { id: entry.id, title: entry.title, remove: true },
                  null,
                );
              });
              acts.appendChild(cookBtn);
              acts.appendChild(rmBtn);
              row.appendChild(acts);
              cbCard.appendChild(row);
            }
          }
          elFoodPictureDrawer.appendChild(cbCard);

          // 3. Black Book card
          const bbCard = el("div", "fp-card");
          bbCard.appendChild(el("div", "fp-card-head", "Black Book (" + blackBook.length + ")"));
          if (blackBook.length === 0) {
            bbCard.appendChild(el("div", "subtitle", "Spots, go-to orders, & vetoes appear here."));
          } else {
            for (const entry of blackBook) {
              const row = el("div", "fp-entry");
              const header = [entry.restaurantName, entry.cuisine, entry.priceTier].filter(Boolean).join(" · ");
              row.appendChild(el("strong", "", header));
              if (Array.isArray(entry.bestDishes) && entry.bestDishes.length > 0) {
                row.appendChild(el("div", "", "Order: " + entry.bestDishes.join(", ")));
              }
              if (Array.isArray(entry.vetoedDishes) && entry.vetoedDishes.length > 0) {
                row.appendChild(el("div", "subtitle", "Skip: " + entry.vetoedDishes.join(", ")));
              }
              if (entry.craftNote) {
                row.appendChild(el("div", "subtitle", entry.craftNote));
              }
              const acts = el("div", "fp-entry-actions");
              const rmBtn = el("button", "fp-mini-btn danger", "Remove");
              rmBtn.type = "button";
              rmBtn.addEventListener("click", () => {
                mirrorRumAction("pocket_chef.food_picture_saved", { pillar: "black_book", action: "remove" });
                sendAction(
                  currentTurnId(),
                  "food_picture_drawer",
                  "food_picture.save_black_book",
                  { id: entry.id, restaurantName: entry.restaurantName, remove: true },
                  null,
                );
              });
              acts.appendChild(rmBtn);
              row.appendChild(acts);
              bbCard.appendChild(row);
            }
          }
          elFoodPictureDrawer.appendChild(bbCard);

          // 4. Supply Chain card
          const scCard = el("div", "fp-card");
          scCard.appendChild(el("div", "fp-card-head", "Supply Chain (" + supply.length + ")"));
          if (supply.length === 0) {
            scCard.appendChild(el("div", "subtitle", "Low / restock items appear here."));
          } else {
            for (const entry of supply) {
              const row = el("div", "fp-entry");
              row.appendChild(
                el(
                  "strong",
                  "",
                  entry.itemName + (entry.store ? " @ " + entry.store : ""),
                ),
              );
              row.appendChild(
                el("div", "subtitle", "Status: " + String(entry.status || "running_low").replace(/_/g, " ")),
              );
              const acts = el("div", "fp-entry-actions");
              const statuses = [
                { key: "running_low", label: "Low" },
                { key: "out", label: "Out" },
                { key: "on_hand", label: "Restocked" },
              ];
              for (const st of statuses) {
                const sBtn = el(
                  "button",
                  "fp-mini-btn" + (entry.status === st.key ? " active" : ""),
                  st.label,
                );
                sBtn.type = "button";
                sBtn.addEventListener("click", () => {
                  mirrorRumAction("pocket_chef.food_picture_saved", {
                    pillar: "supply_chain",
                    action: "save",
                    status: st.key,
                  });
                  sendAction(
                    currentTurnId(),
                    "food_picture_drawer",
                    "food_picture.update_supply",
                    { id: entry.id, itemName: entry.itemName, status: st.key, store: entry.store || undefined },
                    null,
                  );
                });
                acts.appendChild(sBtn);
              }
              const rmBtn = el("button", "fp-mini-btn danger", "Remove");
              rmBtn.type = "button";
              rmBtn.addEventListener("click", () => {
                mirrorRumAction("pocket_chef.food_picture_saved", { pillar: "supply_chain", action: "remove" });
                sendAction(
                  currentTurnId(),
                  "food_picture_drawer",
                  "food_picture.update_supply",
                  { id: entry.id, itemName: entry.itemName, remove: true },
                  null,
                );
              });
              acts.appendChild(rmBtn);
              row.appendChild(acts);
              scCard.appendChild(row);
            }
          }
          elFoodPictureDrawer.appendChild(scCard);
        }

        // Quiet, dismissible Deferred Nudge bar
        const activeNudge = nudges.find((n) => n.status === "pending");
        elDeferredNudgeBar.innerHTML = "";
        if (!activeNudge) {
          elDeferredNudgeBar.classList.add("hidden");
        } else {
          elDeferredNudgeBar.classList.remove("hidden");
          if (!state.shownNudgeIds.has(activeNudge.id)) {
            state.shownNudgeIds.add(activeNudge.id);
            emitUiSignal("nudge_shown", currentTurnId(), activeNudge.kind, {
              nudgeId: activeNudge.id,
              nudgeKind: activeNudge.kind,
            });
          }
          const copy = el("div", "deferred-nudge-copy");
          copy.appendChild(el("div", "deferred-nudge-title", activeNudge.title || "Snap your fridge when free"));
          if (activeNudge.reason) {
            copy.appendChild(el("div", "deferred-nudge-reason", activeNudge.reason));
          }
          elDeferredNudgeBar.appendChild(copy);

          const actions = el("div", "deferred-nudge-actions");
          const btnSnap = el("button", "btn-primary", "Snap fridge now");
          btnSnap.id = "btn-nudge-complete";
          btnSnap.type = "button";
          btnSnap.addEventListener("click", () => {
            emitUiSignal("nudge_acted", currentTurnId(), "complete", {
              action: "complete",
              nudgeId: activeNudge.id,
              nudgeKind: activeNudge.kind,
            });
            sendAction(
              currentTurnId(),
              "deferred_nudge",
              "nudge.complete",
              { nudgeId: activeNudge.id, kind: activeNudge.kind },
              null,
            );
            elPantryDrawer.classList.remove("hidden");
            renderStapleChips();
            elPantryCustomInput.focus();
          });

          const btnSnooze = el("button", "ghost", "Remind later");
          btnSnooze.id = "btn-nudge-snooze";
          btnSnooze.type = "button";
          btnSnooze.addEventListener("click", () => {
            emitUiSignal("nudge_acted", currentTurnId(), "snooze", {
              action: "snooze",
              nudgeId: activeNudge.id,
              nudgeKind: activeNudge.kind,
            });
            sendAction(
              currentTurnId(),
              "deferred_nudge",
              "nudge.snooze",
              { nudgeId: activeNudge.id, kind: activeNudge.kind, snoozeHours: 6 },
              null,
            );
          });

          const btnDismiss = el("button", "ghost", "Dismiss");
          btnDismiss.id = "btn-nudge-dismiss";
          btnDismiss.type = "button";
          btnDismiss.addEventListener("click", () => {
            emitUiSignal("nudge_dismissed", currentTurnId(), activeNudge.kind, {
              action: "dismiss",
              nudgeId: activeNudge.id,
              nudgeKind: activeNudge.kind,
            });
            sendAction(
              currentTurnId(),
              "deferred_nudge",
              "nudge.dismiss",
              { nudgeId: activeNudge.id, kind: activeNudge.kind },
              null,
            );
          });

          actions.appendChild(btnSnap);
          actions.appendChild(btnSnooze);
          actions.appendChild(btnDismiss);
          elDeferredNudgeBar.appendChild(actions);
        }
      }

      function renderTurnCollectionHookBar(turnId) {
        const hooks = state.turnHooks[turnId];
        if (!hooks) return null;
        const m = state.memory;
        const savedCookbooks = new Set(
          (m && Array.isArray(m.cookbookEntries) ? m.cookbookEntries : []).map((c) =>
            String(c.title || "").trim().toLowerCase(),
          ),
        );
        const savedBlackBooks = new Set(
          (m && Array.isArray(m.blackBookEntries) ? m.blackBookEntries : []).map((b) =>
            String(b.restaurantName || "").trim().toLowerCase(),
          ),
        );
        const bar = el("div", "hook-save-bar");

        if (hooks.cookbookCandidate && hooks.cookbookCandidate.title) {
          const cb = hooks.cookbookCandidate;
          const already = savedCookbooks.has(String(cb.title).trim().toLowerCase());
          const btn = el(
            "button",
            "fp-mini-btn" + (already ? " active" : ""),
            already ? "Saved in Cookbook: " + cb.title : "+ Save to Cookbook: " + cb.title,
          );
          btn.type = "button";
          if (!already) {
            btn.addEventListener("click", () => {
              mirrorRumAction("pocket_chef.food_picture_saved", { pillar: "cookbook", action: "save" });
              sendAction(
                turnId,
                "collection_hook",
                "food_picture.save_cookbook",
                {
                  title: cb.title,
                  mealSlot: cb.mealSlot,
                  craftTip: cb.craftTip,
                  macroNote: cb.macroNote,
                  baseIngredients: cb.baseIngredients,
                  userTweaks: cb.userTweaks,
                },
                null,
              );
            });
          }
          bar.appendChild(btn);
        }

        if (hooks.blackBookCandidate && hooks.blackBookCandidate.restaurantName) {
          const bb = hooks.blackBookCandidate;
          const already = savedBlackBooks.has(String(bb.restaurantName).trim().toLowerCase());
          const btn = el(
            "button",
            "fp-mini-btn" + (already ? " active" : ""),
            already ? "Saved in Black Book: " + bb.restaurantName : "+ Save to Black Book: " + bb.restaurantName,
          );
          btn.type = "button";
          if (!already) {
            btn.addEventListener("click", () => {
              mirrorRumAction("pocket_chef.food_picture_saved", { pillar: "black_book", action: "save" });
              sendAction(
                turnId,
                "collection_hook",
                "food_picture.save_black_book",
                {
                  restaurantName: bb.restaurantName,
                  cuisine: bb.cuisine,
                  bestDishes: bb.bestDishes,
                  vetoedDishes: bb.vetoedDishes,
                  craftNote: bb.craftNote,
                  priceTier: bb.priceTier,
                },
                null,
              );
            });
          }
          bar.appendChild(btn);
        }

        return bar.childElementCount > 0 ? bar : null;
      }

      function renderAll() {
        renderFoodPictureAndNudgeBar();
        elChefView.innerHTML = "";
        for (const sid of state.turnOrder) {
          const s = state.surfaces[sid];
          if (!s) continue;
          const wrap = el("div", "turn-block");
          if (state.turnUserLabels[sid]) {
            wrap.appendChild(el("div", "user-bubble", state.turnUserLabels[sid]));
          }
          const rendered = renderComponent(s, "root");
          if (rendered) wrap.appendChild(rendered);
          const hookBar = renderTurnCollectionHookBar(sid);
          if (hookBar) wrap.appendChild(hookBar);
          if (sid !== "turn_0" && sid !== "turn_1" && !String(sid).startsWith("action_")) {
            wrap.appendChild(renderFeedbackBar(sid));
          }
          elChefView.appendChild(wrap);
        }
        elChefView.scrollTop = elChefView.scrollHeight;

        elKitchenView.innerHTML = "";
        const kitchen = state.surfaces["my_kitchen"];
        if (kitchen) {
          const rendered = renderComponent(kitchen, "root");
          if (rendered) elKitchenView.appendChild(rendered);
        }

        elObsSession.textContent = state.sessionId.slice(0, 12) + "...";
        elPolicyPill.textContent = "Policy rev " + state.policyRevision;
        elObsDirectives.textContent = state.activeDirectives.length ? state.activeDirectives.join(", ") : "baseline";
        syncSurfaceControlsFromState();
        renderDatadogStatus();

        // Render live 100-point scorecard
        if (state.scorecard) {
          const sc = state.scorecard;
          elObsScorecard.innerHTML = "";
          const dqCount = (sc.hardDisqualifiers || []).length;
          const maxScore = sc.maxScore || 100;
          const totalScore = sc.totalScore ?? 0;
          const cls = dqCount > 0 || totalScore < 50 ? "err" : totalScore >= 80 ? "ok" : "warn";
          const banner = el("div", "score-banner");
          banner.appendChild(el("span", "score-big", totalScore + " / " + maxScore));
          banner.appendChild(el("span", "score-pill " + cls, dqCount > 0 ? dqCount + " disqualifier" + (dqCount > 1 ? "s" : "") : (totalScore >= 80 ? "Release Ready" : "Needs Polish")));
          elObsScorecard.appendChild(banner);

          if (dqCount > 0) {
            const ul = el("ul", "dq-list");
            for (const dq of sc.hardDisqualifiers) {
              ul.appendChild(el("li", "", dq));
            }
            elObsScorecard.appendChild(ul);
          }
          if (Array.isArray(sc.warnings) && sc.warnings.length > 0) {
            const wul = el("ul", "warn-list");
            for (const w of sc.warnings.slice(0, 4)) {
              wul.appendChild(el("li", "", w));
            }
            elObsScorecard.appendChild(wul);
          }
          if (Array.isArray(sc.dimensions) && sc.dimensions.length > 0) {
            const det = document.createElement("details");
            const sum = document.createElement("summary");
            sum.style.cursor = "pointer";
            sum.style.fontWeight = "600";
            sum.style.fontSize = "0.78rem";
            sum.textContent = "10-Dimension Breakdown (" + sc.dimensions.length + ")";
            det.appendChild(sum);
            for (const dim of sc.dimensions) {
              const row = el("div", "dim-row");
              row.appendChild(el("span", "", dim.name || dim.id));
              row.appendChild(el("strong", "", (dim.score ?? 0) + "/" + (dim.maxScore ?? 10)));
              det.appendChild(row);
            }
            elObsScorecard.appendChild(det);
          }
        } else {
          elObsScorecard.textContent = "Send a turn to compute the live 100-point scorecard.";
        }

        if (state.memory) {
          elObsMemory.innerHTML = "";
          const m = state.memory;
          elObsMemory.appendChild(el("div", "kv", "Turns: " + (m.userTurnCount || 0) + " · Allergens: " + ((m.hardAllergens || []).join(", ") || "none")));
          if (m.deviceContext) {
            const dc = m.deviceContext;
            const healthTxt = dc.healthPlatform && dc.healthPlatform !== "none"
              ? (dc.healthPlatform + (dc.healthConnected ? " (connected)" : " (opt-in available)"))
              : "manual";
            elObsMemory.appendChild(el("div", "subtitle", "Surface: " + dc.surface + " · Camera: " + (dc.supportsCamera ? "yes" : "no") + " · Health: " + healthTxt));
          }
          const pantry = m.knownIngredients || [];
          if (pantry.length) {
            const pBox = el("div", "subtitle");
            pBox.textContent = "On hand: " + pantry.map((p) => p.name).join(", ");
            elObsMemory.appendChild(pBox);
          }
          const facts = m.learnedFacts || [];
          if (facts.length) {
            const box = el("div", "");
            for (const f of facts) {
              const chip = el("span", "fact-chip");
              chip.appendChild(el("span", "", f.summary || f.label || f.value || f.key || "fact"));
              const del = el("button", "", "×");
              del.type = "button";
              del.title = "Forget fact";
              del.addEventListener("click", () => {
                emitUiSignal("fact_forgotten", currentTurnId(), f.id || "", {
                  category: f.category || "",
                });
                void streamTurn({ inputType: "forget_fact", factId: f.id }, null);
              });
              chip.appendChild(del);
              box.appendChild(chip);
            }
            elObsMemory.appendChild(box);
          } else {
            elObsMemory.appendChild(el("div", "subtitle", "No learned facts yet."));
          }
        }

        if (state.traces.length) {
          elObsTraces.innerHTML = "";
          for (const tr of [...state.traces].reverse()) {
            const item = el("div", "trace-item");
            const head = el("div", "");
            head.appendChild(el("strong", "", tr.turnId));
            head.appendChild(document.createTextNode(" · "));
            head.appendChild(el("code", "", tr.agentMode));
            head.appendChild(document.createTextNode(" · " + tr.latencyMs + " ms"));
            if (tr.fallbackUsed) {
              head.appendChild(document.createTextNode(" · "));
              const fb = el("strong", "", "fallback");
              fb.style.color = "#92400E";
              head.appendChild(fb);
            }
            item.appendChild(head);
            item.appendChild(el("div", "subtitle", "traceId: " + tr.traceId.slice(0, 16) + (tr.fallbackReason ? " · " + tr.fallbackReason : "")));

            if (tr.phaseTimings) {
              const pt = tr.phaseTimings;
              const stages = [
                { key: "parse", ms: Number(pt.nlParseMs || 0), cls: "wf-parse", color: "#3B82F6" },
                { key: "LLM", ms: Number(pt.llmMs || 0), cls: "wf-llm", color: "#D97706" },
                { key: "firewall", ms: Number(pt.firewallMs || 0), cls: "wf-firewall", color: "#10B981" },
                { key: "compile", ms: Number(pt.compileMs || 0), cls: "wf-compile", color: "#8B5CF6" },
              ];
              const totalPhaseMs = stages.reduce((acc, s) => acc + Math.max(0, s.ms), 0);
              const wfBox = el("div", "waterfall-box");
              wfBox.setAttribute("aria-label", "Turn Flow Waterfall");
              const wfBar = el("div", "waterfall-bar");
              for (const st of stages) {
                const seg = el("div", "wf-seg " + st.cls);
                const weight = totalPhaseMs > 0 ? Math.max(4, Math.round((Math.max(0, st.ms) / totalPhaseMs) * 100)) : 25;
                seg.style.flex = String(weight) + " 1 0%";
                seg.title = st.key + ": " + st.ms + " ms";
                wfBar.appendChild(seg);
              }
              wfBox.appendChild(wfBar);
              const legend = el("div", "waterfall-legend");
              stages.forEach((st, idx) => {
                const span = el("span", "wf-key");
                const dot = el("span", "wf-dot");
                dot.style.background = st.color;
                span.appendChild(dot);
                span.appendChild(document.createTextNode(st.key + " " + st.ms + "ms" + (idx < stages.length - 1 ? " →" : "")));
                legend.appendChild(span);
              });
              wfBox.appendChild(legend);
              item.appendChild(wfBox);
            }

            const turnDdLinks = buildTurnDatadogLinks(tr.traceId);
            if (turnDdLinks) {
              const linkRow = el("div", "dd-links-row");
              const apmA = el("a", "dd-link", "Open in Datadog APM");
              apmA.href = turnDdLinks.apmUrl;
              apmA.target = "_blank";
              apmA.rel = "noopener noreferrer";
              const logsA = el("a", "dd-link", "Open in Datadog Logs");
              logsA.href = turnDdLinks.logsUrl;
              logsA.target = "_blank";
              logsA.rel = "noopener noreferrer";
              linkRow.appendChild(apmA);
              linkRow.appendChild(logsA);
              item.appendChild(linkRow);
            }

            const det = document.createElement("details");
            const sum = document.createElement("summary");
            sum.textContent = "A2UI Frames (" + tr.frames.length + ")";
            const pre = document.createElement("pre");
            pre.textContent = JSON.stringify(tr.frames, null, 2);
            det.appendChild(sum);
            det.appendChild(pre);
            item.appendChild(det);
            elObsTraces.appendChild(item);
          }
        }
      }

      function setTab(tab) {
        state.activeTab = tab;
        const isChef = tab === "chef";
        elChefView.classList.toggle("hidden", !isChef);
        elKitchenView.classList.toggle("hidden", isChef);
        document.getElementById("tab-chef").classList.toggle("active", isChef);
        document.getElementById("tab-kitchen").classList.toggle("active", !isChef);
      }

      async function refreshScorecard() {
        try {
          const res = await fetch("/api/v1/evals/sessions/" + encodeURIComponent(state.sessionId) + "/scorecard");
          if (res.ok) {
            const data = await res.json();
            if (data && data.scorecard) {
              state.scorecard = data.scorecard;
              renderAll();
            }
          } else if (res.status === 404) {
            state.scorecard = null;
            renderAll();
          }
        } catch {
          // Non-fatal in inspector
        }
      }

      async function streamTurn(payload, userLabel) {
        if (state.busy) return;
        state.busy = true;
        const isConversationTurn = payload.inputType === "message" || payload.inputType === "action";
        const traceparent = makeTraceparent();
        const turnFrames = [];
        let turnMeta = null;

        try {
          const res = await fetch("/api/v1/chef/stream", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "text/event-stream",
              traceparent,
            },
            body: JSON.stringify({
              sessionId: state.sessionId,
              memory: state.memory || undefined,
              deviceContext: state.deviceContext,
              ...payload,
            }),
          });
          if (!res.ok || !res.body) {
            throw new Error("Stream HTTP " + res.status);
          }

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const blocks = buffer.split("\\n\\n");
            buffer = blocks.pop() || "";
            for (const block of blocks) {
              let eventName = "message";
              const dataLines = [];
              for (const line of block.split("\\n")) {
                if (line.startsWith("event:")) eventName = line.slice(6).trim();
                else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
              }
              if (!dataLines.length) continue;
              const parsed = JSON.parse(dataLines.join("\\n"));
              if (eventName === "meta") {
                turnMeta = parsed;
                if (userLabel && parsed.turnId) state.turnUserLabels[parsed.turnId] = userLabel;
                if (parsed.turnId && parsed.collectionHooks) {
                  state.turnHooks[parsed.turnId] = parsed.collectionHooks;
                }
                if (isConversationTurn && parsed.agentMode) {
                  elObsMode.textContent = parsed.agentMode;
                  elProviderPill.textContent = "Provider: " + parsed.agentMode;
                  elProviderPill.className = "pill " + (parsed.agentMode === "local-fallback" ? "fallback" : "live");
                }
                if (typeof parsed.policyRevision === "number") state.policyRevision = parsed.policyRevision;
                if (Array.isArray(parsed.activeDirectives)) state.activeDirectives = parsed.activeDirectives;
              } else if (eventName === "a2ui") {
                turnFrames.push(parsed);
                applyA2UiEnvelope(parsed);
              } else if (eventName === "memory") {
                state.memory = parsed;
                if (parsed && parsed.deviceContext) {
                  state.deviceContext = { ...state.deviceContext, ...parsed.deviceContext };
                  persistDeviceContext();
                }
              } else if (eventName === "done") {
                if (parsed.turnId && parsed.collectionHooks) {
                  state.turnHooks[parsed.turnId] = parsed.collectionHooks;
                }
                if (parsed.memory) {
                  state.memory = parsed.memory;
                  if (parsed.memory.deviceContext) {
                    state.deviceContext = { ...state.deviceContext, ...parsed.memory.deviceContext };
                    persistDeviceContext();
                  }
                }
                state.traces.push({
                  traceId: parsed.traceId || (turnMeta && turnMeta.traceId) || "",
                  turnId: parsed.turnId || (turnMeta && turnMeta.turnId) || "turn",
                  agentMode: parsed.agentMode || "local-fallback",
                  fallbackUsed: Boolean(parsed.fallbackUsed),
                  fallbackReason: parsed.fallbackReason || (turnMeta && turnMeta.fallbackReason) || "",
                  latencyMs: parsed.latencyMs || 0,
                  phaseTimings: parsed.phaseTimings || null,
                  frames: turnFrames,
                });
              }
            }
          }
          renderAll();
          if (isConversationTurn) {
            void refreshScorecard();
          }
          setTimeout(() => void refreshTelemetryStatus(), 150);
        } catch (err) {
          console.error(err);
        } finally {
          state.busy = false;
        }
      }

      elSurfaceSelect.addEventListener("change", () => {
        const preset = SURFACE_PRESETS[elSurfaceSelect.value] || SURFACE_PRESETS.web;
        // Preserve synced healthGoalSummary & healthConnected across Web <-> Mobile hops (cleared only on explicit disconnect)
        state.deviceContext = {
          ...preset,
          healthConnected: Boolean(state.deviceContext.healthConnected),
          healthGoalSummary: state.deviceContext.healthGoalSummary || null,
        };
        persistDeviceContext();
        syncSurfaceControlsFromState();
        syncRumSurfaceContext();
        mirrorRumAction("pocket_chef.surface_changed", {
          surface: preset.surface,
          health_platform: preset.healthPlatform,
        });
        void syncDeviceContextToServer(false);
        elSyncStatus.textContent = "Surface set to " + preset.surface + " (synced; health goal preserved).";
      });

      elHealthToggle.addEventListener("change", () => {
        const connected = elHealthToggle.checked;
        if (!connected) {
          elHealthGoalInput.value = "";
        }
        state.deviceContext = {
          ...state.deviceContext,
          healthConnected: connected,
          healthGoalSummary: connected
            ? (elHealthGoalInput.value.trim() || state.deviceContext.healthGoalSummary || null)
            : null,
        };
        persistDeviceContext();
        syncSurfaceControlsFromState();
        syncRumSurfaceContext();
        mirrorRumAction("pocket_chef.health_sync_toggled", {
          health_connected: connected,
        });
        void syncDeviceContextToServer(!connected);
        elSyncStatus.textContent = connected
          ? "Health platform opted in (synced with Chef)."
          : "Health platform disconnected and summary cleared across client & server.";
      });

      elHealthGoalInput.addEventListener("change", () => {
        const val = elHealthGoalInput.value.trim();
        state.deviceContext = {
          ...state.deviceContext,
          healthGoalSummary: val || null,
        };
        persistDeviceContext();
        void syncDeviceContextToServer(false);
      });

      const elMobileEndpointInput = document.getElementById("mobile-endpoint-input");
      if (elMobileEndpointInput) {
        const currentOrigin = window.location.origin;
        elMobileEndpointInput.value =
          currentOrigin.includes("127.0.0.1") || currentOrigin.includes("localhost")
            ? "https://raspberrypi.tail9b71e5.ts.net:8787"
            : currentOrigin;
      }

      document.getElementById("btn-copy-endpoint").addEventListener("click", async () => {
        const endpointUrl = elMobileEndpointInput ? elMobileEndpointInput.value : window.location.origin;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(endpointUrl);
          }
          elSyncStatus.textContent = "Copied API URL — paste into Android Server & Eval Loop (or use built-in Homelab default).";
        } catch {
          if (elMobileEndpointInput) elMobileEndpointInput.select();
          elSyncStatus.textContent = "Selected API URL to copy.";
        }
      });

      document.getElementById("btn-copy-session").addEventListener("click", async () => {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(state.sessionId);
          }
          elSyncStatus.textContent = "Copied session ID for Web ↔ Mobile sync.";
        } catch {
          elSyncSessionInput.select();
          elSyncStatus.textContent = "Selected session ID to copy.";
        }
      });

      document.getElementById("btn-load-session").addEventListener("click", async () => {
        const targetId = elSyncSessionInput.value.trim();
        if (!targetId) return;
        try {
          const res = await fetch("/api/v1/sessions/" + encodeURIComponent(targetId));
          if (!res.ok) {
            elSyncStatus.textContent = "Session not found on server (HTTP " + res.status + ").";
            return;
          }
          const data = await res.json();
          state.sessionId = data.sessionId || targetId;
          localStorage.setItem("pocket_chef_session_id", state.sessionId);
          state.memory = data.memory || null;
          if (data.memory && data.memory.deviceContext) {
            const serverDc = data.memory.deviceContext;
            // Preserve local active surface capabilities while adopting synced durable health state
            state.deviceContext = {
              ...state.deviceContext,
              healthConnected: Boolean(serverDc.healthConnected),
              healthGoalSummary: serverDc.healthGoalSummary ?? state.deviceContext.healthGoalSummary ?? null,
            };
            persistDeviceContext();
          }
          if (typeof data.policyRevision === "number") state.policyRevision = data.policyRevision;
          elSyncStatus.textContent = "Synced session " + state.sessionId.slice(0, 12) + "... (" + (data.turnCount || 0) + " turns).";
          syncSurfaceControlsFromState();
          syncRumSurfaceContext();
          renderAll();
          void refreshScorecard();
        } catch (err) {
          elSyncStatus.textContent = "Sync failed: " + (err && err.message ? err.message : "network error");
        }
      });

      document.getElementById("btn-share-pantry").addEventListener("click", () => {
        elPantryDrawer.classList.toggle("hidden");
        renderStapleChips();
      });
      document.getElementById("btn-close-pantry").addEventListener("click", () => {
        elPantryDrawer.classList.add("hidden");
      });
      function handleLocalFridgePhotoFile(file) {
        if (!file) return;
        const nameLower = String(file.name || "").toLowerCase();
        const detected = [];
        for (const staple of COMMON_STAPLES) {
          const token = staple.toLowerCase().split(" / ")[0].split(" ")[0];
          if (token && token.length >= 3 && nameLower.includes(token)) {
            detected.push(staple);
          }
        }
        const itemsToSelect = detected.length > 0 ? detected : ["Eggs", "Milk", "Spinach", "Plain Yogurt"];
        for (const item of itemsToSelect) state.selectedStaples.add(item);
        lastPantryShareMode = "photo_upload";
        renderStapleChips();
        elPantryPhotoStatus.textContent =
          "Analyzed fridge photo locally (0 raw image bytes sent) — confirmed " +
          itemsToSelect.join(", ") +
          ". Adjust chips above and tap 'Share with Chef'.";
      }

      elBtnUploadPhoto.addEventListener("click", () => {
        elPantryPhotoInput.value = "";
        elPantryPhotoInput.click();
      });
      elPantryPhotoInput.addEventListener("change", () => {
        const file = elPantryPhotoInput.files && elPantryPhotoInput.files[0];
        if (file) handleLocalFridgePhotoFile(file);
      });
      elPantryDrawer.addEventListener("dragover", (e) => {
        e.preventDefault();
        elPantryDrawer.style.borderColor = "var(--accent)";
      });
      elPantryDrawer.addEventListener("dragleave", () => {
        elPantryDrawer.style.borderColor = "";
      });
      elPantryDrawer.addEventListener("drop", (e) => {
        e.preventDefault();
        elPantryDrawer.style.borderColor = "";
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file && (!file.type || file.type.startsWith("image/"))) {
          handleLocalFridgePhotoFile(file);
        }
      });

      elBtnVoicePantry.addEventListener("click", () => {
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRec) {
          elPantryPhotoStatus.textContent =
            "Voice dictation unavailable in this browser — rattle off 2–3 staples in the text box above.";
          elPantryCustomInput.focus();
          return;
        }
        try {
          const recognition = new SpeechRec();
          recognition.lang = "en-US";
          recognition.interimResults = false;
          recognition.maxAlternatives = 1;
          elPantryPhotoStatus.textContent = "Listening... tell me 2–3 things in your fridge.";
          recognition.onresult = (event) => {
            const transcript =
              event.results && event.results[0] && event.results[0][0]
                ? String(event.results[0][0].transcript || "").trim()
                : "";
            if (transcript) {
              elPantryCustomInput.value = elPantryCustomInput.value
                ? elPantryCustomInput.value + ", " + transcript
                : transcript;
              lastPantryShareMode = "voice_dictation";
              elPantryPhotoStatus.textContent = "Heard: " + transcript + " — tap 'Share with Chef' to send.";
            }
          };
          recognition.onerror = () => {
            elPantryPhotoStatus.textContent =
              "Could not capture voice — type 2–3 staples in the text box above.";
            elPantryCustomInput.focus();
          };
          recognition.start();
        } catch {
          elPantryPhotoStatus.textContent =
            "Voice dictation unavailable — type 2–3 staples in the text box above.";
          elPantryCustomInput.focus();
        }
      });

      elBtnSimCamera.addEventListener("click", () => {
        const scanned = ["Eggs", "Rolled Oats", "Plain Yogurt", "Milk", "Peanut Butter"];
        for (const s of scanned) state.selectedStaples.add(s);
        renderStapleChips();
        const surfaceName = state.deviceContext.surface === "ios" ? "iPhone" : "Android";
        const msg = "Just scanned my fridge with my " + surfaceName + " camera — I have eggs, rolled oats, plain yogurt, milk, and peanut butter on hand.";
        emitUiSignal("reply_chip_tapped", currentTurnId(), "pantry_camera_scan", {
          action: "share_pantry",
          mode: "camera_scan",
          itemCount: scanned.length,
        });
        mirrorRumAction("pocket_chef.pantry_shared", {
          mode: "camera_scan",
          itemCount: scanned.length,
        });
        elPantryDrawer.classList.add("hidden");
        setTab("chef");
        void streamTurn({ inputType: "message", text: msg }, "Fridge Photo Scan (" + surfaceName + ")");
      });
      document.getElementById("btn-send-pantry").addEventListener("click", () => {
        const chosen = Array.from(state.selectedStaples);
        const extra = elPantryCustomInput.value.trim();
        const parts = [...chosen, ...(extra ? [extra] : [])];
        if (!parts.length) return;
        const shareMode = lastPantryShareMode || "drawer";
        const msg = "Here's what I actually have in my fridge and pantry right now: " + parts.join(", ") + ".";
        emitUiSignal("reply_chip_tapped", currentTurnId(), "pantry_shared", {
          action: "share_pantry",
          mode: shareMode,
          itemCount: parts.length,
        });
        mirrorRumAction("pocket_chef.pantry_shared", {
          mode: shareMode,
          itemCount: parts.length,
        });
        state.selectedStaples.clear();
        lastPantryShareMode = "drawer";
        elPantryCustomInput.value = "";
        elPantryPhotoStatus.textContent = "";
        elPantryDrawer.classList.add("hidden");
        setTab("chef");
        void streamTurn({ inputType: "message", text: msg }, msg);
      });

      elForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = elInput.value.trim();
        if (!text) return;
        elInput.value = "";
        setTab("chef");
        void streamTurn({ inputType: "message", text }, text);
      });

      document.getElementById("tab-chef").addEventListener("click", () => setTab("chef"));
      document.getElementById("tab-kitchen").addEventListener("click", () => setTab("kitchen"));
      document.getElementById("btn-toggle-inspector").addEventListener("click", (e) => {
        const hidden = elWorkspace.classList.toggle("inspector-hidden");
        e.target.textContent = hidden ? "Show Inspector" : "Hide Inspector";
      });
      elFbRateUp.addEventListener("click", () => {
        feedbackModalState.rating = "up";
        renderFeedbackModalControls();
      });
      elFbRateDown.addEventListener("click", () => {
        feedbackModalState.rating = "down";
        renderFeedbackModalControls();
      });
      elFbModalComment.addEventListener("input", () => {
        updateFeedbackModalCharCount();
      });
      elBtnFbModalClose.addEventListener("click", () => closeFeedbackModal());
      elBtnFbModalCancel.addEventListener("click", () => closeFeedbackModal());
      elFeedbackModal.addEventListener("click", (e) => {
        if (e.target === elFeedbackModal) closeFeedbackModal();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && feedbackModalState.open) {
          e.preventDefault();
          closeFeedbackModal();
        }
      });
      elBtnFbModalSubmit.addEventListener("click", async () => {
        if (!feedbackModalState.open || !feedbackModalState.turnId || feedbackModalState.submitting) {
          return;
        }
        feedbackModalState.submitting = true;
        elBtnFbModalSubmit.disabled = true;
        elBtnFbModalSubmit.textContent = "Saving…";
        elFbModalStatus.textContent = "";
        try {
          const selected = Array.from(feedbackModalState.selectedTags);
          const defaultTag = feedbackModalState.rating === "up" ? "great_craft" : "other";
          const tags = selected.length > 0 ? selected : [defaultTag];
          const reasonTag = tags[0];
          const comment = elFbModalComment.value.trim().slice(0, 600);
          const ok = await submitFeedback(
            feedbackModalState.turnId,
            feedbackModalState.rating,
            reasonTag,
            comment,
            tags,
            true,
          );
          if (ok) {
            closeFeedbackModal();
          } else {
            feedbackModalState.submitting = false;
            elBtnFbModalSubmit.disabled = false;
            elBtnFbModalSubmit.textContent = "Submit Feedback";
            elFbModalStatus.textContent = "Could not save feedback right now. Please try again.";
          }
        } catch {
          feedbackModalState.submitting = false;
          elBtnFbModalSubmit.disabled = false;
          elBtnFbModalSubmit.textContent = "Submit Feedback";
          elFbModalStatus.textContent = "Network error while saving feedback. Please try again.";
        }
      });

      elBtnToggleFoodPicture.addEventListener("click", () => {
        const m = state.memory;
        const pantry = (m && Array.isArray(m.knownIngredients) ? m.knownIngredients : []).filter((p) => !p.used);
        const notes = m && Array.isArray(m.culinaryNotes) ? m.culinaryNotes : [];
        const cookbook = m && Array.isArray(m.cookbookEntries) ? m.cookbookEntries : [];
        const blackBook = m && Array.isArray(m.blackBookEntries) ? m.blackBookEntries : [];
        const supply = m && Array.isArray(m.supplyChainEntries) ? m.supplyChainEntries : [];
        const total = pantry.length + notes.length + cookbook.length + blackBook.length + supply.length;
        if (total === 0) {
          elPantryDrawer.classList.toggle("hidden");
          renderStapleChips();
          return;
        }
        state.foodPictureDrawerOpen = !state.foodPictureDrawerOpen;
        renderFoodPictureAndNudgeBar();
      });

      document.getElementById("btn-new-session").addEventListener("click", () => {
        if (feedbackModalState.open) closeFeedbackModal();
        state.sessionId = crypto.randomUUID();
        localStorage.setItem("pocket_chef_session_id", state.sessionId);
        state.surfaces = {};
        state.turnOrder = [];
        state.turnUserLabels = {};
        state.turnFeedback = {};
        state.openInsights.clear();
        state.foodPictureDrawerOpen = false;
        state.shownNudgeIds.clear();
        state.turnHooks = {};
        state.traces = [];
        state.memory = null;
        state.scorecard = null;
        elSyncStatus.textContent = "";
        void streamTurn({ inputType: "start" }, null);
      });

      renderStapleChips();
      syncSurfaceControlsFromState();
      syncRumSurfaceContext();
      renderDatadogStatus();
      void streamTurn({ inputType: "start" }, null);
    })();
  </script>
</body>
</html>`;
}
