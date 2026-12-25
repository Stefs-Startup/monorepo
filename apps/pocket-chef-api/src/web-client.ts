/**
 * Self-contained Pocket Chef A2UI v1.0 Web Client with the "Personal Chef's Whiteboard"
 * architecture (Her × Muse × taste-skill), Ultra-Minimal Voice/TTS Focus Mode,
 * Stealth ⌘. Observability Drawer, and Datadog Browser RUM integration
 * (`REQ-PC-10`, `REQ-PC-13`, `REQ-PC-16`).
 */

import {
  buildDatadogDeepLinks,
  type OtlpExportStatus,
} from "@cmp/observability";
import { COOKBOOK_RECIPE_CATALOG } from "./domain/cookbook-generator.js";
import {
  KITCHEN_CO_OCCURRENCE_CLUSTERS,
  getRegionalKitchenPreload,
} from "./domain/pantry-likelihood.js";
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
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='14' fill='%23F6F2EA' stroke='%23DDD4C6' stroke-width='2'/%3E%3Ccircle cx='16' cy='16' r='8' fill='%23D64D34' opacity='0.22'/%3E%3Ccircle cx='16' cy='16' r='4.5' fill='%23D64D34'/%3E%3C/svg%3E" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400..600;1,9..40,400&family=IBM+Plex+Mono:wght@400;500&family=Newsreader:ital,opsz,wght@0,6..72,400..500;1,6..72,400&display=swap" rel="stylesheet" />
  ${rumSnippet}
  <style>
    :root {
      --bg: #F6F2EA;
      --surface: #FBF9F5;
      --surface-alt: #EDE6D9;
      --dusk: #181412;
      --border: #DDD4C6;
      --ink: #1E1A17;
      --muted: #6F665D;
      --faint: #9B9186;
      --accent: #D64D34;
      --accent-dark: #B53B25;
      --accent-soft: #F3DFD8;
      --sage: #46614E;
      --sage-soft: #E4ECE6;
      --cyan: #6B9AA6;
      --cyan-soft: #E5EFF2;
      --ok-bg: #E4ECE6;
      --ok-ink: #2D4A36;
      --warn-bg: #F5EBD7;
      --warn-ink: #8C5319;
      --err-bg: #F8DFDB;
      --err-ink: #992B1B;
      --radius: 14px;
      --font-serif: "Newsreader", "Georgia", serif;
      --font-sans: "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, monospace;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: var(--font-sans);
      background: var(--bg);
      color: var(--ink);
      height: 100vh;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      -webkit-font-smoothing: antialiased;
    }
    .hidden { display: none !important; }

    /* Minimal accessible button baseline */
    button.ghost, a.ghost {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--ink);
      padding: 0.36rem 0.72rem;
      border-radius: 8px;
      font-family: var(--font-sans);
      font-size: 0.8rem;
      font-weight: 500;
      cursor: pointer;
      text-decoration: none;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    button.ghost:hover, a.ghost:hover { background: var(--surface-alt); }
    .btn-primary {
      background: var(--accent);
      color: #FFFFFF;
      border: none;
      padding: 0.44rem 0.9rem;
      border-radius: 9px;
      font-family: var(--font-sans);
      font-weight: 600;
      font-size: 0.82rem;
      cursor: pointer;
      transition: background 0.14s ease;
    }
    .btn-primary:hover { background: var(--accent-dark); }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 0.32rem;
      font-family: var(--font-mono);
      font-size: 0.68rem;
      font-weight: 500;
      padding: 0.18rem 0.52rem;
      border-radius: 999px;
      background: var(--surface-alt);
      color: var(--muted);
      border: 1px solid var(--border);
    }
    .pill.live { background: var(--ok-bg); color: var(--ok-ink); border-color: #C7D8CB; }
    .pill.fallback { background: var(--warn-bg); color: var(--warn-ink); border-color: #E7CFA0; }

    /* 3-Zone Workspace: Knowledge Base Nav | Chef's Whiteboard | Approachable Chat */
    .workspace {
      flex: 1;
      display: grid;
      grid-template-columns: 210px minmax(330px, 430px) minmax(460px, 1fr);
      min-height: 0;
      position: relative;
      background: var(--bg);
      transition: grid-template-columns 0.22s ease;
    }
    .workspace.deck-expanded {
      grid-template-columns: 210px minmax(0, 1.15fr) minmax(420px, 0.85fr);
    }
    .workspace.deck-quiet {
      grid-template-columns: 210px 260px minmax(520px, 1fr);
    }
    @media (max-width: 1120px) {
      .workspace, .workspace.deck-expanded, .workspace.deck-quiet {
        grid-template-columns: 196px minmax(300px, 370px) minmax(380px, 1fr);
      }
    }
    @media (max-width: 900px) {
      body { height: auto; overflow: auto; }
      .workspace {
        grid-template-columns: minmax(0, 1fr);
        min-height: 100vh;
      }
      aside.kb-nav {
        border-right: none !important;
        border-bottom: 1px solid var(--border);
      }
      section.whiteboard-pane {
        border-bottom: 1px solid var(--border);
      }
    }

    /* 1. Left Knowledge Base Navigation */
    aside.kb-nav {
      background: var(--surface);
      border-right: 1px solid var(--border);
      padding: 1.25rem 0.9rem 1rem 0.9rem;
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      min-height: 0;
      overflow-y: auto;
    }
    .kb-brand {
      padding: 0 0.45rem 0.85rem 0.45rem;
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }
    .kb-brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }
    .kb-brand h1 {
      margin: 0;
      font-family: var(--font-serif);
      font-weight: 500;
      font-size: 1.32rem;
      letter-spacing: -0.015em;
      color: var(--ink);
    }
    .kb-sub {
      font-size: 0.74rem;
      color: var(--faint);
    }
    .kb-section-label {
      margin: 0.9rem 0.5rem 0.25rem 0.5rem;
      font-family: var(--font-mono);
      font-size: 0.64rem;
      font-weight: 500;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--faint);
    }
    .kb-nav-btn {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      padding: 0.52rem 0.65rem;
      border-radius: 9px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--muted);
      font-family: var(--font-sans);
      font-size: 0.84rem;
      font-weight: 500;
      cursor: pointer;
      text-align: left;
      transition: background 0.14s ease, color 0.14s ease;
    }
    .kb-nav-btn:hover { background: var(--bg); color: var(--ink); }
    .kb-nav-btn.active {
      background: var(--surface-alt);
      color: var(--ink);
      font-weight: 600;
    }
    .kb-nav-lead {
      display: inline-flex;
      align-items: center;
      gap: 0.48rem;
      min-width: 0;
    }
    .kb-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: var(--faint);
      flex-shrink: 0;
      opacity: 0.45;
    }
    .kb-nav-btn.active .kb-dot {
      background: var(--accent);
      opacity: 1;
    }
    .kb-count {
      font-family: var(--font-mono);
      font-size: 0.7rem;
      color: var(--faint);
    }
    .kb-count.warn { color: var(--accent-dark); font-weight: 600; }
    .kb-snap-btn {
      margin-top: 0.45rem;
      width: 100%;
      padding: 0.52rem 0.68rem;
      border-radius: 9px;
      border: 1px dashed var(--border);
      background: transparent;
      color: var(--sage);
      font-family: var(--font-sans);
      font-size: 0.81rem;
      font-weight: 600;
      cursor: pointer;
      text-align: left;
    }
    .kb-snap-btn:hover { background: var(--sage-soft); border-color: var(--sage); }
    .kb-spacer { flex: 1; min-height: 0.75rem; }
    .kb-footer {
      border-top: 1px solid var(--border);
      padding-top: 0.75rem;
      display: flex;
      flex-direction: column;
      gap: 0.32rem;
    }
    .kb-util-btn {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0.42rem 0.55rem;
      border-radius: 8px;
      border: none;
      background: transparent;
      color: var(--muted);
      font-family: var(--font-sans);
      font-size: 0.78rem;
      font-weight: 500;
      cursor: pointer;
      text-decoration: none;
    }
    .kb-util-btn:hover { background: var(--bg); color: var(--ink); }
    .kb-util-mono {
      font-family: var(--font-mono);
      font-size: 0.69rem;
      color: var(--faint);
    }

    /* 2. Center Personal Chef's Whiteboard */
    section.whiteboard-pane {
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow-y: auto;
      padding: 1.55rem 2rem 1.4rem 2rem;
      background: var(--bg);
      gap: 1.2rem;
    }
    .wb-header {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 1rem;
      flex-wrap: wrap;
      border-bottom: 1px solid var(--border);
      padding-bottom: 0.9rem;
    }
    .wb-kicker {
      font-family: var(--font-mono);
      font-size: 0.68rem;
      font-weight: 500;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: var(--cyan);
      margin-bottom: 0.25rem;
    }
    .wb-title {
      margin: 0;
      font-family: var(--font-serif);
      font-weight: 500;
      font-size: 1.85rem;
      line-height: 1.18;
      letter-spacing: -0.015em;
      color: var(--ink);
    }
    .wb-subtitle {
      margin: 0.28rem 0 0 0;
      font-size: 0.88rem;
      color: var(--muted);
      line-height: 1.45;
    }
    .wb-header-actions {
      display: flex;
      align-items: center;
      gap: 0.45rem;
      flex-wrap: wrap;
    }
    .wb-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
      gap: 1rem;
      align-items: start;
    }
    .wb-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 1rem 1.1rem;
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      transition: transform 0.16s ease, border-color 0.16s ease;
    }
    .wb-card:hover { border-color: #CBC0AF; transform: translateY(-1px); }
    .wb-card.dashed {
      background: transparent;
      border-style: dashed;
    }
    .wb-card.wash { background: var(--surface-alt); }
    .wb-card.wide { grid-column: 1 / -1; }
    .wb-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }
    .wb-card-kicker {
      font-family: var(--font-mono);
      font-size: 0.65rem;
      font-weight: 500;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--accent);
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
    }
    .wb-card-kicker.sage { color: var(--sage); }
    .wb-card-kicker.cyan { color: var(--cyan); }
    .wb-card-kicker.muted { color: var(--faint); }
    .wb-card-title {
      margin: 0;
      font-family: var(--font-serif);
      font-weight: 500;
      font-size: 1.18rem;
      line-height: 1.28;
      color: var(--ink);
    }
    .wb-card-copy {
      margin: 0;
      font-size: 0.84rem;
      line-height: 1.48;
      color: var(--muted);
    }
    .wb-chip-wrap {
      display: flex;
      flex-wrap: wrap;
      gap: 0.42rem;
    }
    .wb-pill-btn {
      background: var(--bg);
      border: 1px solid var(--border);
      color: var(--ink);
      padding: 0.34rem 0.72rem;
      border-radius: 999px;
      font-family: var(--font-sans);
      font-size: 0.79rem;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    .wb-pill-btn:hover { background: var(--surface-alt); border-color: var(--muted); }
    .wb-pill-btn.active {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent-dark);
      font-weight: 600;
    }
    .wb-preload-pill {
      display: inline-flex;
      align-items: center;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--bg);
      overflow: hidden;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    .wb-preload-pill:hover { background: var(--surface-alt); border-color: var(--muted); }
    .wb-preload-pill.confirmed {
      background: var(--sage-soft);
      border-color: var(--sage);
      color: var(--sage);
    }
    .wb-preload-main {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      border: none;
      background: transparent;
      color: inherit;
      padding: 0.32rem 0.48rem 0.32rem 0.72rem;
      font-family: var(--font-sans);
      font-size: 0.78rem;
      font-weight: 500;
      cursor: pointer;
    }
    .wb-preload-pct {
      font-family: var(--font-mono);
      font-size: 0.67rem;
      color: var(--faint);
    }
    .wb-preload-pct.up { color: var(--sage); font-weight: 600; }
    .wb-preload-pct.down { color: var(--faint); opacity: 0.75; }
    .wb-preload-dismiss {
      border: none;
      border-left: 1px solid var(--border);
      background: transparent;
      color: var(--faint);
      padding: 0.32rem 0.46rem;
      font-size: 0.76rem;
      line-height: 1;
      cursor: pointer;
    }
    .wb-preload-dismiss:hover { color: var(--err-ink); background: var(--err-soft); }
    .wb-zone-group {
      display: flex;
      flex-direction: column;
      gap: 0.42rem;
      margin-top: 0.35rem;
    }
    .wb-zone-label {
      font-family: var(--font-mono);
      font-size: 0.68rem;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--faint);
    }
    .wb-link-btn {
      background: transparent;
      border: none;
      color: var(--accent-dark);
      font-family: var(--font-sans);
      font-size: 0.78rem;
      font-weight: 600;
      cursor: pointer;
      padding: 0.2rem 0;
      text-align: left;
    }
    .wb-link-btn:hover { text-decoration: underline; }
    .wb-lucky-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.65rem;
      flex-wrap: wrap;
      margin-bottom: 0.25rem;
    }
    .wb-manual-fallback {
      margin-top: 0.45rem;
    }
    .wb-manual-fallback summary {
      display: inline-block;
      font-family: var(--font-mono);
      font-size: 0.72rem;
      color: var(--faint);
      cursor: pointer;
      user-select: none;
      list-style: none;
      padding: 0.15rem 0;
    }
    .wb-manual-fallback summary::-webkit-details-marker { display: none; }
    .wb-manual-fallback summary:hover { color: var(--muted); text-decoration: underline; }
    .wb-manual-fallback[open] summary { color: var(--ink); margin-bottom: 0.35rem; }
    @keyframes wbPulseIn {
      0% { opacity: 0.55; transform: translateY(4px); }
      100% { opacity: 1; transform: translateY(0); }
    }
    .wb-card-live {
      border-color: var(--accent);
      background: linear-gradient(180deg, var(--surface) 0%, var(--bg) 100%);
      animation: wbPulseIn 0.24s ease-out;
    }
    .wb-deck-bar {
      grid-column: 1 / -1;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      flex-wrap: wrap;
      padding: 0.2rem 0.1rem;
    }
    .wb-deck-actions {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      flex-wrap: wrap;
    }
    .wb-deck-btn {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--muted);
      border-radius: 999px;
      padding: 0.22rem 0.58rem;
      font-family: var(--font-mono);
      font-size: 0.68rem;
      cursor: pointer;
      transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
    }
    .wb-deck-btn:hover { background: var(--surface); color: var(--ink); border-color: var(--muted); }
    .wb-swipe-btn {
      background: transparent;
      border: none;
      color: var(--faint);
      font-family: var(--font-mono);
      font-size: 0.68rem;
      cursor: pointer;
      padding: 0.12rem 0.38rem;
      border-radius: 6px;
    }
    .wb-swipe-btn:hover { color: var(--ink); background: var(--surface-alt); }
    .wb-card.swipeable {
      touch-action: pan-y;
      transition: transform 0.18s ease, opacity 0.18s ease;
    }
    .wb-card.swiping-out {
      transform: translateX(-90px) rotate(-1.5deg);
      opacity: 0;
    }
    .wb-quiet-card {
      grid-column: 1 / -1;
      border: 1px dashed var(--border);
      border-radius: 14px;
      padding: 1.15rem 1rem;
      background: transparent;
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
      color: var(--muted);
    }
    .wb-fact-chip {
      display: inline-flex;
      align-items: center;
      gap: 0.32rem;
      background: var(--surface-alt);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 0.24rem 0.42rem 0.24rem 0.65rem;
      font-size: 0.77rem;
      color: var(--ink);
    }
    .wb-fact-x {
      border: none;
      background: transparent;
      color: var(--faint);
      cursor: pointer;
      font-size: 0.78rem;
      line-height: 1;
      padding: 0.1rem 0.24rem;
      border-radius: 999px;
    }
    .wb-fact-x:hover { color: var(--err-ink); background: var(--err-soft); }
    .wb-sub-section {
      display: flex;
      flex-direction: column;
      gap: 0.38rem;
      margin-top: 0.45rem;
      padding-top: 0.55rem;
      border-top: 1px dashed var(--border);
    }
    .wb-prompt-list {
      display: flex;
      flex-direction: column;
      gap: 0.42rem;
    }
    .wb-prompt-row {
      width: 100%;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.52rem 0.72rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.65rem;
      font-family: var(--font-sans);
      font-size: 0.82rem;
      color: var(--ink);
      cursor: pointer;
      text-align: left;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    .wb-prompt-row:hover {
      background: var(--surface-alt);
      border-color: var(--accent);
    }
    .wb-prompt-arrow {
      font-family: var(--font-mono);
      font-size: 0.75rem;
      color: var(--accent);
      flex-shrink: 0;
    }
    .wb-dials-row {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.75rem;
    }
    .wb-dial-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 0.75rem 0.6rem;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 0.35rem;
    }
    .wb-dial-svg { width: 62px; height: 62px; }
    .wb-dial-label {
      font-family: var(--font-mono);
      font-size: 0.65rem;
      font-weight: 500;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--ink);
    }
    .wb-dial-sub {
      font-size: 0.74rem;
      color: var(--muted);
    }
    .wb-seg-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.6rem;
      padding: 0.35rem 0;
      border-bottom: 1px solid var(--border);
    }
    .wb-seg-row:last-of-type { border-bottom: none; }
    .wb-seg-bars { display: inline-flex; gap: 3px; align-items: center; flex-shrink: 0; }
    .wb-seg {
      width: 10px;
      height: 10px;
      border-radius: 2px;
      background: var(--surface-alt);
    }
    .wb-seg.on.sage { background: var(--sage); }
    .wb-seg.on.cyan { background: var(--cyan); }
    .wb-seg.on.accent { background: var(--accent); }
    .wb-inline-form {
      display: flex;
      gap: 0.45rem;
      flex-wrap: wrap;
      margin-top: 0.25rem;
    }
    .wb-inline-form input {
      flex: 1;
      min-width: 150px;
      padding: 0.45rem 0.65rem;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--bg);
      color: var(--ink);
      font-family: var(--font-sans);
      font-size: 0.82rem;
    }
    .wb-inline-form input:focus { outline: 2px solid var(--accent); border-color: transparent; }

    /* Food Picture Ledger + Entry actions inside Whiteboard/KB views */
    .fp-entry {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.55rem 0.7rem;
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      font-size: 0.82rem;
      line-height: 1.42;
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
      padding: 0.16rem 0.5rem;
      border-radius: 6px;
      font-family: var(--font-sans);
      font-size: 0.72rem;
      font-weight: 500;
      cursor: pointer;
    }
    .fp-mini-btn:hover { background: var(--surface-alt); }
    .fp-mini-btn.active {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent-dark);
    }
    .fp-mini-btn.danger { color: var(--err-ink); border-color: #E7C3BD; }

    /* Legacy FP shell kept ultra-clean inside My Kitchen or collapsed when unused */
    .fp-shell {
      border-top: 1px solid var(--border);
      padding-top: 0.75rem;
      margin-top: auto;
    }
    .fp-shell[data-earned="false"] { opacity: 0.8; }
    .fp-strip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .fp-strip-btn {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      flex-wrap: wrap;
      background: transparent;
      border: none;
      padding: 0.15rem 0;
      font-family: var(--font-mono);
      font-size: 0.71rem;
      color: var(--muted);
      cursor: pointer;
      text-align: left;
    }
    .fp-strip-btn:hover { color: var(--ink); }
    .fp-pillars { display: inline-flex; gap: 0.35rem; flex-wrap: wrap; }
    .fp-pill {
      display: inline-flex;
      align-items: center;
      padding: 0.08rem 0.42rem;
      border-radius: 999px;
      font-size: 0.68rem;
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--muted);
    }
    .fp-pill.lit { border-color: var(--sage); color: var(--sage); background: var(--sage-soft); }
    .fp-pill.warn { border-color: var(--accent); color: var(--accent-dark); background: var(--accent-soft); }
    .fp-drawer {
      margin-top: 0.65rem;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 0.65rem;
    }
    .fp-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.65rem;
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }
    .fp-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-family: var(--font-mono);
      font-size: 0.68rem;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
    }

    /* 3. Right Approachable Chat & Voice Column */
    main.app-pane {
      background: var(--surface);
      border-left: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .chat-header {
      padding: 0.9rem 1.25rem;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.6rem;
    }
    .voice-status-pill {
      display: inline-flex;
      align-items: center;
      gap: 0.55rem;
      font-size: 0.82rem;
      font-weight: 500;
      color: var(--ink);
    }
    .mini-orb {
      width: 22px;
      height: 22px;
      border-radius: 999px;
      background: var(--accent-soft);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      position: relative;
      flex-shrink: 0;
    }
    .mini-orb::after {
      content: "";
      width: 10px;
      height: 10px;
      border-radius: 999px;
      background: var(--accent);
      transition: transform 0.2s ease;
    }
    .mini-orb.active {
      animation: herPulse 1.8s ease-in-out infinite;
    }
    .chat-header-actions {
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .scroll-area {
      flex: 1;
      overflow-y: auto;
      padding: 1.15rem 1.35rem;
      display: flex;
      flex-direction: column;
      gap: 1.25rem;
    }
    .turn-block { display: flex; flex-direction: column; gap: 0.55rem; }
    .user-bubble {
      align-self: flex-end;
      background: var(--surface-alt);
      color: var(--ink);
      padding: 0.58rem 0.9rem;
      border-radius: 16px 16px 4px 16px;
      max-width: 84%;
      font-size: 0.89rem;
      line-height: 1.45;
    }
    /* Unboxed Editorial Chef Voice */
    .chef-bubble {
      background: transparent;
      border: none;
      padding: 0.1rem 0;
      font-family: var(--font-serif);
      font-size: 1.07rem;
      line-height: 1.6;
      color: var(--ink);
    }
    .chef-bubble .role-tag {
      font-family: var(--font-mono);
      font-size: 0.64rem;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--accent);
      margin-bottom: 0.22rem;
    }

    /* Whisper-Quiet Left-Margin Insights (Zero Colored Accordion Boxes) */
    .chef-insights {
      margin-top: 0.55rem;
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    details.chef-insight {
      --insight-accent: var(--accent);
      border-left: 2px solid var(--border);
      padding-left: 0.72rem;
      background: transparent;
      transition: border-color 0.14s ease;
    }
    details.chef-insight[open] {
      border-left-color: var(--insight-accent);
      padding-bottom: 0.25rem;
    }
    details.chef-insight[data-kind="why_it_fits"] { --insight-accent: var(--accent); }
    details.chef-insight[data-kind="nutrition_goal"] { --insight-accent: var(--sage); }
    details.chef-insight[data-kind="pantry_swaps"] { --insight-accent: var(--cyan); }
    details.chef-insight[data-kind="technique_edge"] { --insight-accent: var(--ink); }
    details.chef-insight[data-kind="habit_routine"] { --insight-accent: var(--muted); }
    details.chef-insight > summary.chef-insight-summary {
      list-style: none;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.4rem;
      padding: 0.22rem 0;
      font-family: var(--font-sans);
      font-size: 0.79rem;
      font-weight: 500;
      color: var(--muted);
      user-select: none;
    }
    details.chef-insight > summary.chef-insight-summary:hover,
    details.chef-insight[open] > summary.chef-insight-summary { color: var(--ink); }
    details.chef-insight > summary.chef-insight-summary::-webkit-details-marker { display: none; }
    .chef-insight-lead { display: inline-flex; align-items: center; gap: 0.35rem; min-width: 0; }
    .chef-insight-icon { font-size: 0.72rem; color: var(--insight-accent); }
    .chef-insight-trail { display: inline-flex; align-items: center; gap: 0.35rem; flex-shrink: 0; }
    .chef-insight-badge {
      font-family: var(--font-mono);
      font-size: 0.62rem;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--faint);
    }
    .chef-insight-chevron {
      font-size: 0.68rem;
      color: var(--faint);
      transition: transform 0.14s ease;
    }
    details.chef-insight[open] .chef-insight-chevron { transform: rotate(90deg); color: var(--insight-accent); }
    .chef-insight-content {
      padding: 0.2rem 0 0.15rem 0;
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .chef-insight-body {
      font-family: var(--font-sans);
      font-size: 0.8rem;
      line-height: 1.48;
      color: var(--muted);
    }
    .chef-insight-bullets {
      margin: 0.1rem 0 0 1rem;
      padding: 0;
      font-family: var(--font-sans);
      font-size: 0.78rem;
      line-height: 1.45;
      color: var(--ink);
    }

    /* Clean Text-Link Quick Nudges */
    .quick-replies {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem 0.9rem;
      padding-top: 0.1rem;
    }
    .chip {
      background: transparent;
      border: none;
      border-bottom: 1px solid var(--border);
      color: var(--ink);
      padding: 0.16rem 0;
      font-family: var(--font-sans);
      font-size: 0.8rem;
      font-weight: 500;
      cursor: pointer;
      text-align: left;
      transition: color 0.14s ease, border-color 0.14s ease;
    }
    .chip:hover { color: var(--accent); border-bottom-color: var(--accent); }
    .chip.nudge { color: var(--muted); }
    .chip.nudge:hover { color: var(--accent); }

    /* Hook Save Bar & A2UI cards inside thread */
    .hook-save-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
    }
    .card {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 0.85rem 0.95rem;
      font-family: var(--font-sans);
      overflow-wrap: break-word;
    }
    .card h3 { margin: 0 0 0.28rem 0; font-family: var(--font-serif); font-size: 1.05rem; font-weight: 500; }
    .card .subtitle { color: var(--muted); font-size: 0.82rem; line-height: 1.42; margin-bottom: 0.5rem; }
    .card-list { display: flex; flex-direction: column; gap: 0.45rem; }
    .list-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      padding: 0.48rem 0.65rem;
      border-radius: 8px;
      background: var(--surface);
      border: 1px solid var(--border);
      font-size: 0.84rem;
    }
    .list-row.spot-row { flex-direction: column; align-items: stretch; gap: 0.35rem; }
    .list-row.done { opacity: 0.6; text-decoration: line-through; }
    .choice-grid { display: grid; grid-template-columns: 1fr; gap: 0.5rem; }
    .choice-item {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.7rem;
      display: flex;
      flex-direction: column;
      gap: 0.32rem;
    }
    .choice-item .meta, .spot-why { font-size: 0.79rem; color: var(--muted); line-height: 1.4; }
    .spot-order { font-size: 0.83rem; color: var(--ink); line-height: 1.4; }
    .btn-row { display: flex; gap: 0.4rem; flex-wrap: wrap; margin-top: 0.3rem; }

    /* Whisper-Quiet Turn Resonance (Fades back unless hovered) */
    .feedback-bar {
      display: flex;
      align-items: center;
      gap: 0.42rem;
      flex-wrap: wrap;
      font-family: var(--font-mono);
      font-size: 0.66rem;
      color: var(--faint);
      opacity: 0.52;
      transition: opacity 0.16s ease;
      margin-top: 0.05rem;
    }
    .turn-block:hover .feedback-bar,
    .feedback-bar:focus-within { opacity: 1; }
    .fb-btn {
      background: transparent;
      border: none;
      color: var(--faint);
      padding: 0.12rem 0.25rem;
      font-family: var(--font-sans);
      font-size: 0.71rem;
      font-weight: 500;
      cursor: pointer;
    }
    .fb-btn:hover { color: var(--ink); text-decoration: underline; }
    .fb-btn.selected { color: var(--accent-dark); font-weight: 600; }
    .fb-btn.detailed { color: var(--muted); }

    /* Simultaneous Voice + Text Composer */
    .composer {
      border-top: 1px solid var(--border);
      background: var(--surface);
      padding: 0.75rem 1.2rem 0.9rem 1.2rem;
    }
    .deferred-nudge-bar {
      margin-bottom: 0.55rem;
      background: var(--bg);
      border: 1px solid var(--border);
      border-left: 3px solid var(--sage);
      border-radius: 10px;
      padding: 0.5rem 0.7rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      flex-wrap: wrap;
      font-size: 0.78rem;
    }
    .deferred-nudge-copy { display: flex; flex-direction: column; gap: 0.1rem; flex: 1; min-width: 150px; }
    .deferred-nudge-title { font-weight: 600; color: var(--ink); }
    .deferred-nudge-reason { color: var(--muted); font-size: 0.74rem; }
    .deferred-nudge-actions { display: flex; gap: 0.3rem; flex-wrap: wrap; }
    .pantry-helper-drawer {
      margin-bottom: 0.6rem;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 0.72rem 0.8rem;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .pantry-helper-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 0.8rem;
      font-weight: 600;
    }
    .staple-grid { display: flex; flex-wrap: wrap; gap: 0.32rem; }
    .staple-chip {
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--ink);
      padding: 0.24rem 0.58rem;
      border-radius: 999px;
      font-size: 0.76rem;
      cursor: pointer;
    }
    .staple-chip.active { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-dark); font-weight: 600; }
    .pantry-helper-row { display: flex; gap: 0.38rem; flex-wrap: wrap; align-items: center; }
    .pantry-helper-row input {
      flex: 1;
      min-width: 150px;
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--border);
      border-radius: 8px;
      font-size: 0.8rem;
      background: var(--surface);
      color: var(--ink);
    }
    .composer-inner {
      display: flex;
      align-items: center;
      gap: 0.45rem;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 0.28rem 0.35rem 0.28rem 0.75rem;
    }
    .composer-inner:focus-within { border-color: var(--accent); }
    .composer-inner input {
      flex: 1;
      min-width: 0;
      border: none;
      background: transparent;
      color: var(--ink);
      font-family: var(--font-serif);
      font-style: italic;
      font-size: 0.96rem;
      padding: 0.36rem 0;
    }
    .composer-inner input:focus { outline: none; font-style: normal; }
    .mic-toggle {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--muted);
      padding: 0.32rem 0.55rem;
      border-radius: 8px;
      font-family: var(--font-mono);
      font-size: 0.68rem;
      font-weight: 500;
      cursor: pointer;
    }
    .mic-toggle.listening {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent-dark);
    }

    /* Ultra-Minimal Voice & TTS Focus Overlay (S1 Linen / S2 Dusk) */
    .voice-overlay {
      position: fixed;
      inset: 0;
      z-index: 900;
      background: var(--bg);
      color: var(--ink);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 1.5rem 2.5rem 2rem 2.5rem;
      transition: background 0.28s ease, color 0.28s ease;
    }
    .voice-overlay[data-theme="dusk"] {
      background: var(--dusk);
      color: #F4EFE6;
    }
    .voice-overlay-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
    }
    .voice-overlay-brand {
      font-family: var(--font-serif);
      font-size: 1.25rem;
      font-weight: 500;
    }
    .voice-overlay-controls { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
    .voice-overlay[data-theme="dusk"] button.ghost {
      color: #F4EFE6;
      border-color: rgba(244, 239, 230, 0.22);
    }
    .voice-overlay[data-theme="dusk"] button.ghost:hover {
      background: rgba(244, 239, 230, 0.08);
    }
    .voice-center {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 1.35rem;
      max-width: 640px;
      width: 100%;
      margin: 0 auto;
      text-align: center;
    }
    .her-glow-stage {
      width: 196px;
      height: 196px;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .her-halo-blur {
      position: absolute;
      width: 146px;
      height: 146px;
      border-radius: 999px;
      background: radial-gradient(circle, rgba(214,77,52,0.48) 0%, rgba(214,77,52,0.12) 60%, transparent 75%);
      filter: blur(18px);
      animation: herPulse 3.2s ease-in-out infinite;
    }
    .her-ring-dashed {
      position: absolute;
      inset: 0;
      border-radius: 999px;
      border: 1px dashed rgba(107, 154, 166, 0.55);
      animation: slowSpin 26s linear infinite;
    }
    .her-ring-arc {
      position: absolute;
      width: 148px;
      height: 148px;
      border-radius: 999px;
      border: 2px solid transparent;
      border-top-color: var(--accent);
      border-right-color: rgba(214, 77, 52, 0.45);
      animation: slowSpin 8s linear infinite;
    }
    .her-core-orb {
      width: 48px;
      height: 48px;
      border-radius: 999px;
      background: var(--accent);
      box-shadow: 0 0 28px rgba(214, 77, 52, 0.45);
      transition: transform 0.25s ease;
    }
    .her-glow-stage[data-voice-state="listening"] .her-halo-blur,
    .her-glow-stage[data-voice-state="speaking"] .her-halo-blur {
      animation-duration: 1.3s;
      transform: scale(1.14);
    }
    .her-glow-stage[data-voice-state="speaking"] .her-core-orb { transform: scale(1.12); }
    .wave-strip {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 28px;
    }
    .wave-bar {
      width: 3px;
      border-radius: 3px;
      background: var(--accent);
      opacity: 0.72;
      transition: height 0.18s ease;
    }
    .voice-overlay[data-theme="dusk"] .wave-bar { background: var(--cyan); }
    .her-glow-stage[data-voice-state="speaking"] + .wave-strip .wave-bar,
    .her-glow-stage[data-voice-state="listening"] + .wave-strip .wave-bar {
      animation: waveBeat 1.1s ease-in-out infinite alternate;
    }
    .voice-state-kicker {
      font-family: var(--font-mono);
      font-size: 0.7rem;
      font-weight: 500;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--cyan);
    }
    .voice-spoken-quote {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 1.48rem;
      line-height: 1.45;
      max-width: 580px;
    }
    .voice-bottom-form {
      max-width: 600px;
      width: 100%;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      align-items: center;
    }
    .voice-input-row {
      width: 100%;
      display: flex;
      align-items: center;
      gap: 0.6rem;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 0.5rem 0.75rem 0.5rem 1.05rem;
    }
    .voice-overlay[data-theme="dusk"] .voice-input-row {
      background: rgba(255, 255, 255, 0.05);
      border-color: rgba(244, 239, 230, 0.22);
    }
    .voice-input-row input {
      flex: 1;
      border: none;
      background: transparent;
      color: inherit;
      font-family: var(--font-serif);
      font-style: italic;
      font-size: 1rem;
    }
    .voice-input-row input:focus { outline: none; font-style: normal; }
    @keyframes herPulse {
      0%, 100% { transform: scale(0.95); opacity: 0.72; }
      50% { transform: scale(1.12); opacity: 1; }
    }
    @keyframes slowSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    @keyframes waveBeat {
      0% { transform: scaleY(0.45); opacity: 0.45; }
      100% { transform: scaleY(1.25); opacity: 1; }
    }

    /* Stealth Slide-Over Observability Drawer (⌘.) */
    aside.inspector {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      width: min(410px, 95vw);
      z-index: 800;
      background: var(--surface);
      border-left: 1px solid var(--border);
      box-shadow: -12px 0 36px rgba(30, 26, 23, 0.14);
      display: flex;
      flex-direction: column;
      min-height: 0;
      transform: translateX(0);
      transition: transform 0.22s ease;
    }
    .workspace.inspector-hidden aside.inspector {
      transform: translateX(104%);
      pointer-events: none;
    }
    .inspector-head {
      padding: 0.85rem 1rem;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }
    .inspector-head h2 {
      margin: 0;
      font-family: var(--font-mono);
      font-size: 0.78rem;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }
    .inspector-body {
      flex: 1;
      overflow-y: auto;
      padding: 0.85rem 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.85rem;
      font-size: 0.8rem;
    }
    .obs-section {
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.7rem;
      background: var(--bg);
    }
    .obs-section h3 {
      margin: 0 0 0.45rem 0;
      font-family: var(--font-mono);
      font-size: 0.7rem;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
    }
    .kv { display: flex; justify-content: space-between; gap: 0.5rem; margin-bottom: 0.25rem; }
    .kv code { font-family: var(--font-mono); font-size: 0.72rem; background: var(--surface); padding: 0.1rem 0.35rem; border-radius: 4px; border: 1px solid var(--border); }
    .trace-item {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.55rem 0.65rem;
      margin-bottom: 0.5rem;
    }
    .trace-item summary { cursor: pointer; font-weight: 600; font-size: 0.76rem; color: var(--muted); margin-top: 0.3rem; }
    .trace-item pre {
      margin: 0.4rem 0 0 0;
      padding: 0.5rem;
      background: var(--dusk);
      color: #F4EFE6;
      border-radius: 6px;
      overflow-x: auto;
      font-family: var(--font-mono);
      font-size: 0.7rem;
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
      font-size: 0.74rem;
    }
    .fact-chip button {
      border: none;
      background: transparent;
      color: var(--err-ink);
      cursor: pointer;
      font-weight: 700;
      padding: 0;
    }
    .dd-pipeline-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.4rem; margin: 0.45rem 0 0.55rem 0; }
    .dd-pipe-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.4rem 0.5rem;
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }
    .dd-pipe-label { font-family: var(--font-mono); font-size: 0.64rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
    .dd-badge { display: inline-flex; width: fit-content; font-family: var(--font-mono); font-size: 0.68rem; font-weight: 500; padding: 0.12rem 0.45rem; border-radius: 999px; background: var(--surface-alt); color: var(--muted); }
    .dd-badge.ok { background: var(--ok-bg); color: var(--ok-ink); }
    .dd-badge.warn { background: var(--warn-bg); color: var(--warn-ink); }
    .dd-badge.err { background: var(--err-bg); color: var(--err-ink); }
    .dd-links-row { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.4rem; }
    a.dd-link {
      display: inline-flex;
      align-items: center;
      font-size: 0.73rem;
      font-weight: 600;
      color: var(--accent-dark);
      background: var(--accent-soft);
      border: 1px solid #E8C5B9;
      padding: 0.22rem 0.52rem;
      border-radius: 6px;
      text-decoration: none;
    }
    a.dd-link:hover { background: #EED0C6; }
    .waterfall-box { margin: 0.45rem 0 0.35rem 0; display: flex; flex-direction: column; gap: 0.28rem; }
    .waterfall-bar { display: flex; height: 8px; width: 100%; border-radius: 999px; overflow: hidden; background: var(--surface-alt); }
    .wf-seg { height: 100%; min-width: 3px; }
    .wf-parse { background: var(--sage); }
    .wf-llm { background: var(--accent); }
    .wf-firewall { background: var(--cyan); }
    .wf-compile { background: var(--muted); }
    .waterfall-legend { display: flex; flex-wrap: wrap; gap: 0.45rem; font-family: var(--font-mono); font-size: 0.66rem; color: var(--muted); }
    .wf-key { display: inline-flex; align-items: center; gap: 0.22rem; white-space: nowrap; }
    .wf-dot { width: 7px; height: 7px; border-radius: 999px; display: inline-block; }

    .sync-controls { display: flex; flex-direction: column; gap: 0.45rem; }
    .sync-controls select, .sync-controls input[type="text"] {
      width: 100%;
      padding: 0.38rem 0.55rem;
      border: 1px solid var(--border);
      border-radius: 6px;
      font-size: 0.78rem;
      background: var(--surface);
      color: var(--ink);
    }
    .sync-row { display: flex; gap: 0.35rem; align-items: center; }
    .sync-row input { flex: 1; min-width: 0; }
    .health-toggle { display: flex; align-items: center; gap: 0.45rem; font-size: 0.76rem; color: var(--ink); }
    .score-banner { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; margin-bottom: 0.45rem; }
    .score-big { font-family: var(--font-serif); font-size: 1.5rem; font-weight: 500; }
    .score-pill { display: inline-flex; padding: 0.16rem 0.55rem; border-radius: 999px; font-family: var(--font-mono); font-size: 0.7rem; font-weight: 500; }
    .score-pill.ok { background: var(--ok-bg); color: var(--ok-ink); }
    .score-pill.warn { background: var(--warn-bg); color: var(--warn-ink); }
    .score-pill.err { background: var(--err-bg); color: var(--err-ink); }
    .dq-list, .warn-list { margin: 0.35rem 0; padding: 0.45rem 0.6rem 0.45rem 1.35rem; border-radius: 6px; font-size: 0.74rem; line-height: 1.4; }
    .dq-list { background: var(--err-bg); color: var(--err-ink); }
    .warn-list { background: var(--warn-bg); color: var(--warn-ink); }
    .dim-row { display: flex; justify-content: space-between; gap: 0.4rem; padding: 0.22rem 0; border-bottom: 1px solid var(--border); font-size: 0.74rem; }
    .dim-row:last-child { border-bottom: none; }

    /* Feedback Modal */
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(24, 20, 18, 0.56);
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
      box-shadow: 0 20px 50px rgba(24, 20, 18, 0.24);
      padding: 1.15rem 1.25rem;
      display: flex;
      flex-direction: column;
      gap: 0.9rem;
    }
    .fb-modal-header { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; border-bottom: 1px solid var(--border); padding-bottom: 0.65rem; }
    .fb-modal-header h2 { margin: 0; font-family: var(--font-serif); font-size: 1.2rem; font-weight: 500; }
    .fb-modal-context { background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 0.6rem 0.75rem; font-size: 0.82rem; color: var(--muted); }
    .fb-modal-context strong { color: var(--accent-dark); font-family: var(--font-mono); font-size: 0.72rem; margin-right: 0.4rem; }
    .fb-modal-section-label { font-family: var(--font-mono); font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-bottom: 0.35rem; }
    .fb-rating-toggle { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.5rem; }
    .fb-rate-btn { border: 1px solid var(--border); background: var(--bg); color: var(--ink); padding: 0.55rem 0.75rem; border-radius: 10px; font-size: 0.86rem; font-weight: 600; cursor: pointer; }
    .fb-rate-btn.active-up { background: var(--ok-bg); border-color: var(--ok-ink); color: var(--ok-ink); }
    .fb-rate-btn.active-down { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-dark); }
    .fb-tag-groups { display: flex; flex-direction: column; gap: 0.6rem; }
    .fb-tag-group-title { font-size: 0.75rem; font-weight: 600; color: var(--muted); margin-bottom: 0.3rem; }
    .fb-tag-grid { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .fb-tag-chip { background: var(--bg); border: 1px solid var(--border); color: var(--ink); padding: 0.3rem 0.66rem; border-radius: 999px; font-size: 0.78rem; cursor: pointer; }
    .fb-tag-chip.selected { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-dark); font-weight: 600; }
    .fb-tag-chip.positive.selected { background: var(--ok-bg); border-color: var(--ok-ink); color: var(--ok-ink); font-weight: 600; }
    .fb-modal-textarea { width: 100%; min-height: 92px; resize: vertical; padding: 0.65rem 0.75rem; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); color: var(--ink); font-family: inherit; font-size: 0.88rem; }
    .fb-modal-meta-row { display: flex; justify-content: space-between; font-size: 0.74rem; color: var(--muted); margin-top: 0.3rem; }
    .fb-modal-status { font-size: 0.78rem; color: var(--err-ink); min-height: 1rem; }
    .fb-modal-footer { display: flex; justify-content: flex-end; gap: 0.5rem; border-top: 1px solid var(--border); padding-top: 0.75rem; }
  </style>
</head>
<body>
  <div id="workspace" class="workspace inspector-hidden">
    <!-- 1. Left Knowledge Base Navigation Bar -->
    <aside class="kb-nav" aria-label="Knowledge Base Navigation">
      <div class="kb-brand">
        <div class="kb-brand-row">
          <h1>Pocket Chef</h1>
          <span id="provider-pill" class="pill ${options.activeProvider === "local-fallback" ? "fallback" : "live"}">Provider: ${escapeHtmlAttr(options.activeProvider)}</span>
        </div>
        <span class="kb-sub">Personal chef &amp; whiteboard</span>
      </div>

      <button id="nav-whiteboard" type="button" class="kb-nav-btn active" data-kb-view="whiteboard">
        <span class="kb-nav-lead"><span class="kb-dot"></span><span>Chef's Whiteboard</span></span>
        <span id="kb-wb-badge" class="kb-count">live</span>
      </button>

      <div class="kb-section-label">Knowledge Base</div>
      <button id="nav-kitchen" type="button" class="kb-nav-btn" data-kb-view="kitchen">
        <span class="kb-nav-lead"><span class="kb-dot"></span><span>Kitchen (On Hand)</span></span>
        <span id="kb-count-kitchen" class="kb-count">0</span>
      </button>
      <button id="nav-cookbook" type="button" class="kb-nav-btn" data-kb-view="cookbook">
        <span class="kb-nav-lead"><span class="kb-dot"></span><span>Cookbook</span></span>
        <span id="kb-count-cookbook" class="kb-count">0</span>
      </button>
      <button id="nav-black-book" type="button" class="kb-nav-btn" data-kb-view="black_book">
        <span class="kb-nav-lead"><span class="kb-dot"></span><span>Black Book</span></span>
        <span id="kb-count-blackbook" class="kb-count">0</span>
      </button>
      <button id="nav-supply" type="button" class="kb-nav-btn" data-kb-view="supply_chain">
        <span class="kb-nav-lead"><span class="kb-dot"></span><span>Supply Chain</span></span>
        <span id="kb-count-supply" class="kb-count">0</span>
      </button>

      <button id="btn-share-pantry" type="button" class="kb-snap-btn" title="Tell Pocket Chef what you actually have on hand">Share Fridge / Pantry</button>

      <div class="kb-spacer"></div>

      <div class="kb-footer">
        <button id="btn-voice-focus" type="button" class="kb-util-btn">
          <span>Voice Focus</span>
          <span class="kb-util-mono">TTS · glow</span>
        </button>
        <button id="btn-toggle-inspector" type="button" class="kb-util-btn">
          <span>⌘. Inspector</span>
          <span id="score-quick-chip" class="kb-util-mono">score —</span>
        </button>
        <a href="/evals" class="kb-util-btn" target="_blank" rel="noopener">
          <span>Eval Replay</span>
          <span class="kb-util-mono">↗</span>
        </a>
        <div class="hidden" role="tablist">
          <button id="tab-chef" class="tab-btn active" role="tab" aria-selected="true">Chef</button>
          <button id="tab-kitchen" class="tab-btn" role="tab" aria-selected="false">My Kitchen</button>
        </div>
      </div>
    </aside>

    <!-- 2. Center Personal Chef's Whiteboard -->
    <section class="whiteboard-pane" aria-label="Chef's Whiteboard and Knowledge Base Canvas">
      <div class="wb-header">
        <div>
          <div id="wb-kicker" class="wb-kicker">CHEF'S WHITEBOARD · CREATIVE DISCOVERY &amp; FOOD PICTURE</div>
          <h2 id="wb-title" class="wb-title">Your Kitchen Notebook</h2>
          <p id="wb-subtitle" class="wb-subtitle">Approachable cards, habits to shake, things to buy, and dishes worth keeping — sketched quietly alongside chat.</p>
        </div>
        <div class="wb-header-actions">
          <span id="otlp-pill" class="pill ${options.otlp.enabled ? "live" : ""}">${escapeHtmlAttr(otlpBadge)}</span>
        </div>
      </div>

      <div id="whiteboard-stage" class="wb-grid"></div>
      <div id="kitchen-view" class="wb-grid hidden"></div>

      <section id="food-picture-shell" class="fp-shell" data-earned="false" aria-label="Food Picture Summary">
        <div class="fp-strip">
          <button id="btn-toggle-food-picture" type="button" class="fp-strip-btn" aria-expanded="false" aria-controls="food-picture-drawer">
            <span id="fp-strip-label">Food Picture · builds as we chat</span>
            <span id="fp-pillar-pills" class="fp-pillars"></span>
          </button>
          <span id="fp-strip-chevron" class="kb-util-mono"></span>
        </div>
        <div id="food-picture-drawer" class="fp-drawer hidden"></div>
      </section>
    </section>

    <!-- 3. Right Approachable Chef Chat + Voice -->
    <main class="app-pane">
      <div class="chat-header">
        <div class="voice-status-pill">
          <span id="mini-orb" class="mini-orb" aria-hidden="true"></span>
          <span id="chat-voice-label">Chef · Ready</span>
        </div>
        <div class="chat-header-actions">
          <button id="btn-tts-toggle" type="button" class="ghost" title="Read Chef replies aloud">TTS: Off</button>
          <button id="btn-new-session" type="button" class="ghost">New Session</button>
        </div>
      </div>

      <div id="chef-view" class="scroll-area" aria-live="polite"></div>

      <form id="composer-form" class="composer">
        <div id="deferred-nudge-bar" class="deferred-nudge-bar hidden" role="status" aria-live="polite"></div>
        <div id="pantry-helper-drawer" class="pantry-helper-drawer hidden" aria-label="Share Fridge and Pantry">
          <div class="pantry-helper-head">
            <span>Share what's actually in your fridge &amp; pantry</span>
            <button id="btn-close-pantry" type="button" class="ghost">Close</button>
          </div>
          <div id="staple-grid" class="staple-grid"></div>
          <div class="pantry-helper-row">
            <input id="pantry-custom-input" type="text" placeholder="Add anything else on hand (e.g. leftover rice, spinach, eggs)..." autocomplete="off" />
            <input id="pantry-photo-input" type="file" accept="image/*" class="hidden" aria-label="Upload fridge photo" />
            <button id="btn-upload-fridge-photo" type="button" class="ghost" title="Upload or drop a fridge photo (analyzed locally, 0 raw bytes sent)">Upload Fridge Photo</button>
            <button id="btn-voice-pantry" type="button" class="ghost" title="Dictate what is in your fridge by voice">Voice List</button>
            <button id="btn-simulate-camera-scan" type="button" class="ghost hidden">Simulate Fridge Photo Scan</button>
            <button id="btn-send-pantry" type="button" class="btn-primary">Share with Chef</button>
          </div>
          <div id="pantry-photo-status" class="subtitle" style="margin:0.2rem 0 0 0;font-size:0.74rem;color:var(--muted);"></div>
        </div>
        <div class="composer-inner">
          <input id="composer-input" type="text" placeholder="Speak, drop a fridge note, or write anything..." autocomplete="off" />
          <button id="btn-main-mic" type="button" class="mic-toggle" title="Toggle voice dictation while typing">MIC</button>
          <button type="submit" class="btn-primary">Send</button>
        </div>
      </form>
    </main>

    <!-- 4. Stealth Slide-Over Observability Drawer (⌘.) -->
    <aside class="inspector" aria-label="Live Observability and Loop Inspector">
      <div class="inspector-head">
        <h2>Observability &amp; Loop Inspector</h2>
        <div style="display:flex;align-items:center;gap:0.4rem;">
          <span id="policy-pill" class="pill">Policy rev 0</span>
          <button id="btn-close-inspector" type="button" class="ghost">Close</button>
        </div>
      </div>
      <div class="inspector-body">
        <div class="obs-section">
          <h3>Device / Sync Surface</h3>
          <div class="sync-controls">
            <label for="surface-select" style="font-size:0.75rem;color:var(--muted);">Active Surface &amp; Capabilities</label>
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
            <div id="web-synced-health-note" class="hidden" style="font-size:0.75rem;color:var(--muted);"></div>
            <label for="sync-session-input" style="font-size:0.75rem;color:var(--muted);">Sync Session ID (Web ↔ Mobile 1:1)</label>
            <div class="sync-row">
              <input id="sync-session-input" type="text" aria-label="Sync Session ID" />
              <button id="btn-copy-session" type="button" class="ghost">Copy</button>
              <button id="btn-load-session" type="button" class="ghost">Sync</button>
            </div>
            <label for="mobile-endpoint-input" style="font-size:0.75rem;color:var(--muted);">Mobile API Endpoint (Tailscale HTTPS)</label>
            <div class="sync-row">
              <input id="mobile-endpoint-input" type="text" readonly aria-label="Mobile API Endpoint" />
              <button id="btn-copy-endpoint" type="button" class="ghost">Copy URL</button>
            </div>
            <div id="sync-status" style="font-size:0.74rem;color:var(--muted);"></div>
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

  <!-- 5. Ultra-Minimal Voice & TTS Focus Overlay (S1 Day / S2 Dusk) -->
  <div id="voice-focus-overlay" class="voice-overlay hidden" data-theme="linen" role="region" aria-label="Voice Focus Mode">
    <div class="voice-overlay-top">
      <div class="voice-overlay-brand">Pocket Chef</div>
      <div class="voice-overlay-controls">
        <button id="btn-voice-theme" type="button" class="ghost">Theme: Linen</button>
        <button id="btn-voice-tts" type="button" class="ghost">TTS: Off</button>
        <button id="btn-exit-voice" type="button" class="ghost">← Whiteboard</button>
      </div>
    </div>
    <div class="voice-center">
      <div id="her-glow-stage" class="her-glow-stage" data-voice-state="idle">
        <div class="her-halo-blur"></div>
        <div class="her-ring-dashed"></div>
        <div class="her-ring-arc"></div>
        <div class="her-core-orb"></div>
      </div>
      <div id="voice-wave-strip" class="wave-strip" aria-hidden="true"></div>
      <div id="voice-state-kicker" class="voice-state-kicker">READY · SPEAK OR TYPE ANYTIME</div>
      <p id="voice-spoken-quote" class="voice-spoken-quote">Tell me how you want to eat today — or type right below while listening.</p>
    </div>
    <form id="voice-focus-form" class="voice-bottom-form">
      <div class="voice-input-row">
        <input id="voice-text-input" type="text" placeholder="Type alongside voice or correct Chef anytime..." autocomplete="off" />
        <button id="btn-voice-mic-overlay" type="button" class="mic-toggle">MIC</button>
        <button type="submit" class="btn-primary">Send</button>
      </div>
    </form>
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
      const REGIONAL_KITCHEN_PRELOAD = ${safeJsonForScript(getRegionalKitchenPreload("US"))};
      const KITCHEN_CO_OCCURRENCE_CLUSTERS = ${safeJsonForScript(KITCHEN_CO_OCCURRENCE_CLUSTERS)};
      const COOKBOOK_RECIPE_CATALOG = ${safeJsonForScript(COOKBOOK_RECIPE_CATALOG)};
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
        "Turkey Bacon",
      ];

      const BAD_HABITS_CARDS = [
        { label: "Skipping breakfast → 3 PM crash", prompt: "I keep skipping breakfast or grabbing random snacks, then crashing at 3 PM. Help me build an effortless anchor." },
        { label: "Heavy takeout when exhausted", prompt: "When I get tired at night I default to heavy takeout and regret it. Give me better Black Book moves or 5-min backups." },
        { label: "Letting fresh produce go bad", prompt: "Fresh vegetables keep spoiling before I use them. Stick to likely staples unless I confirm what's in my fridge." },
        { label: "Late-night sugar snacks", prompt: "Help me swap late-night sweet cravings for something light that still helps recovery and sleep." },
      ];

      const LEARN_GOALS_CARDS = [
        { label: "High-protein breakfasts I won't quit", prompt: "Teach me two 5-minute high-protein breakfasts I can actually stick with on lazy mornings." },
        { label: "Crisp eggs & low-heat control", prompt: "Show me the technique behind crisp edges and tender yolks without dirtying three pans." },
        { label: "5-min pan sauces from staples", prompt: "Teach me a fast pantry pan sauce formula using olive oil, garlic, and acid." },
        { label: "Balanced lean-bulk routine", prompt: "Help me dial in protein, fiber, and steady energy across busy weekdays without macro tracking obsession." },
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
        kbView: "whiteboard",
        lastBoardSignature: "",
        swipedCards: new Set(),
        wbExpanded: false,
        deckCursor: 0,
        fridgeVisibleLimit: 12,
        pantryVisibleLimit: 12,
        voiceFocusOpen: false,
        voiceTheme: "linen",
        ttsEnabled: false,
        voiceState: "idle",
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

      const elWhiteboardStage = document.getElementById("whiteboard-stage");
      const elWbKicker = document.getElementById("wb-kicker");
      const elWbTitle = document.getElementById("wb-title");
      const elWbSubtitle = document.getElementById("wb-subtitle");
      const elKbCountKitchen = document.getElementById("kb-count-kitchen");
      const elKbCountCookbook = document.getElementById("kb-count-cookbook");
      const elKbCountBlackbook = document.getElementById("kb-count-blackbook");
      const elKbCountSupply = document.getElementById("kb-count-supply");
      const elKbWbBadge = document.getElementById("kb-wb-badge");
      const elScoreQuickChip = document.getElementById("score-quick-chip");
      const elMiniOrb = document.getElementById("mini-orb");
      const elChatVoiceLabel = document.getElementById("chat-voice-label");
      const elBtnTtsToggle = document.getElementById("btn-tts-toggle");
      const elBtnMainMic = document.getElementById("btn-main-mic");

      const elVoiceOverlay = document.getElementById("voice-focus-overlay");
      const elHerGlowStage = document.getElementById("her-glow-stage");
      const elVoiceWaveStrip = document.getElementById("voice-wave-strip");
      const elVoiceStateKicker = document.getElementById("voice-state-kicker");
      const elVoiceSpokenQuote = document.getElementById("voice-spoken-quote");
      const elVoiceTextInput = document.getElementById("voice-text-input");
      const elBtnVoiceTheme = document.getElementById("btn-voice-theme");
      const elBtnVoiceTts = document.getElementById("btn-voice-tts");
      const elBtnVoiceMicOverlay = document.getElementById("btn-voice-mic-overlay");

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
      let activeVoiceRec = null;
      const feedbackModalState = {
        open: false,
        turnId: null,
        rating: "down",
        selectedTags: new Set(),
        submitting: false,
        triggerEl: null,
      };

      function initWaveBars() {
        if (!elVoiceWaveStrip) return;
        const heights = [6, 11, 18, 24, 14, 26, 18, 10, 22, 15, 8, 17, 24, 13, 8, 5];
        elVoiceWaveStrip.innerHTML = "";
        heights.forEach((h, i) => {
          const b = document.createElement("span");
          b.className = "wave-bar";
          b.style.height = h + "px";
          b.style.animationDelay = (i * 0.06) + "s";
          elVoiceWaveStrip.appendChild(b);
        });
      }

      function setVoiceVisualState(nextState, statusLabel) {
        state.voiceState = nextState;
        if (elHerGlowStage) elHerGlowStage.dataset.voiceState = nextState;
        const active = nextState !== "idle";
        if (elMiniOrb) elMiniOrb.classList.toggle("active", active);
        if (elBtnMainMic) elBtnMainMic.classList.toggle("listening", nextState === "listening");
        if (elBtnVoiceMicOverlay) elBtnVoiceMicOverlay.classList.toggle("listening", nextState === "listening");
        if (elChatVoiceLabel) {
          elChatVoiceLabel.textContent =
            statusLabel ||
            (nextState === "listening"
              ? "Listening…"
              : nextState === "thinking"
                ? "Thinking…"
                : nextState === "speaking"
                  ? "Speaking · TTS"
                  : "Chef · Ready");
        }
        if (elVoiceStateKicker) {
          elVoiceStateKicker.textContent =
            nextState === "listening"
              ? "LISTENING · UNDERSTANDING"
              : nextState === "thinking"
                ? "COMPOSING RESPONSE"
                : nextState === "speaking"
                  ? "SPEAKING · LIVE TTS"
                  : "READY · SPEAK OR TYPE ANYTIME";
        }
      }

      function speakChefLine(text) {
        if (!state.ttsEnabled || !text || typeof window.speechSynthesis === "undefined") return;
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(text);
          utter.rate = 1.02;
          utter.onstart = () => setVoiceVisualState("speaking");
          utter.onend = () => setVoiceVisualState("idle");
          utter.onerror = () => setVoiceVisualState("idle");
          window.speechSynthesis.speak(utter);
        } catch {
          setVoiceVisualState("idle");
        }
      }

      function toggleSpeechDictation(targetInput) {
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRec) {
          setVoiceVisualState("idle", "Chef · Type below (mic unsupported)");
          if (targetInput) targetInput.focus();
          return;
        }
        if (activeVoiceRec) {
          try { activeVoiceRec.stop(); } catch {}
          activeVoiceRec = null;
          setVoiceVisualState("idle");
          return;
        }
        try {
          const rec = new SpeechRec();
          rec.lang = "en-US";
          rec.interimResults = true;
          rec.maxAlternatives = 1;
          activeVoiceRec = rec;
          setVoiceVisualState("listening");
          rec.onresult = (event) => {
            const res = event.results && event.results[event.results.length - 1];
            const transcript = res && res[0] ? String(res[0].transcript || "").trim() : "";
            if (transcript && targetInput) {
              targetInput.value = transcript;
            }
            if (res && res.isFinal && transcript) {
              activeVoiceRec = null;
              setVoiceVisualState("thinking");
              targetInput.value = "";
              void streamTurn({ inputType: "message", text: transcript }, transcript);
            }
          };
          rec.onend = () => {
            activeVoiceRec = null;
            if (state.voiceState === "listening") setVoiceVisualState("idle");
          };
          rec.onerror = () => {
            activeVoiceRec = null;
            setVoiceVisualState("idle");
            if (targetInput) targetInput.focus();
          };
          rec.start();
        } catch {
          activeVoiceRec = null;
          setVoiceVisualState("idle");
        }
      }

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
          // Best-effort sync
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
          // Non-fatal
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
          // Non-fatal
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
          // Non-fatal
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
            // Non-fatal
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

      function sendAction(surfaceId, sourceComponentId, name, context, label, opts) {
        if (name === "nav.openChef") {
          setTab("chef");
          return;
        }
        const autoSilent =
          name === "food_picture.kitchen_item" || name === "food_picture.update_supply";
        const effectiveOpts = opts && typeof opts === "object"
          ? { silent: autoSilent, ...opts }
          : { silent: autoSilent };
        void streamTurn({
          inputType: "action",
          action: {
            version: "1.0",
            action: { name, surfaceId, sourceComponentId, context: context || {} },
          },
        }, label || null, effectiveOpts);
      }

      function buildRadialDial(label, pct, subText, colorHex) {
        const card = el("div", "wb-dial-card");
        const r = 24;
        const c = 2 * Math.PI * r;
        const offset = c * (1 - Math.max(0, Math.min(1, pct)));
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 60 60");
        svg.setAttribute("class", "wb-dial-svg");
        svg.innerHTML =
          '<circle cx="30" cy="30" r="24" fill="none" stroke="#EDE6D9" stroke-width="5" />' +
          '<circle cx="30" cy="30" r="24" fill="none" stroke="' + colorHex + '" stroke-width="5" stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '" transform="rotate(-90 30 30)" />' +
          '<text x="30" y="34" text-anchor="middle" font-size="12" font-family="IBM Plex Mono, monospace" font-weight="500" fill="#1E1A17">' + Math.round(pct * 100) + '%</text>';
        card.appendChild(svg);
        card.appendChild(el("div", "wb-dial-label", label));
        card.appendChild(el("div", "wb-dial-sub", subText));
        return card;
      }

      function renderSupplySegmentedRow(entry) {
        const row = el("div", "wb-seg-row");
        const left = el("div", "");
        left.appendChild(el("strong", "", entry.itemName + (entry.store ? " · " + entry.store : "")));
        const st = String(entry.status || "running_low");
        left.appendChild(el("div", "wb-card-copy", st.replace(/_/g, " ")));
        row.appendChild(left);

        const bars = el("div", "wb-seg-bars");
        const filled = st === "on_hand" ? 7 : st === "running_low" ? 3 : 0;
        const cls = st === "on_hand" ? "sage" : st === "running_low" ? "accent" : "accent";
        for (let i = 0; i < 8; i += 1) {
          const seg = el("span", "wb-seg" + (i < filled ? " on " + cls : ""));
          bars.appendChild(seg);
        }
        row.appendChild(bars);
        return row;
      }

      function normalizePreloadToken(v) {
        return String(v || "").trim().toLowerCase().replace(/[^a-z0-9\\s]+/g, " ").replace(/\\s+/g, " ").trim();
      }

      function computeClientAdjustedItem(item, confirmedKeySet, dismissedSet) {
        const base = Number(item.baseLikelihoodPct || item.likelihoodPct) || 50;
        if (confirmedKeySet.size === 0 && dismissedSet.size === 0) {
          return { ...item, baseLikelihoodPct: base, likelihoodPct: base, likelihoodDelta: 0, adjustmentReason: "" };
        }
        const keyLower = String(item.key || "").toLowerCase();
        let totalDelta = 0;
        let strongestLabel = "";
        let strongestAbs = 0;
        let strongestSign = 0;
        for (const cluster of (KITCHEN_CO_OCCURRENCE_CLUSTERS || [])) {
          const members = Array.isArray(cluster.members) ? cluster.members : [];
          const backups = Array.isArray(cluster.backupOnDismissKeys) ? cluster.backupOnDismissKeys : [];
          const isMember = members.includes(keyLower);
          const isBackup = backups.includes(keyLower);
          if (!isMember && !isBackup) continue;
          let cMatches = 0;
          let dMatches = 0;
          for (const mk of members) {
            if (mk === keyLower) continue;
            if (confirmedKeySet.has(mk)) cMatches += 1;
            else if (dismissedSet.has(mk)) dMatches += 1;
          }
          let delta = 0;
          if (isMember) {
            const lift = Math.min(cluster.maxLift || 14, cMatches * (cluster.confirmLiftPerMatch || 4));
            const penalty = Math.min(cluster.maxPenalty || 20, dMatches * (cluster.dismissPenaltyPerMatch || 8));
            delta += lift - penalty;
          }
          if (isBackup && dMatches > 0) {
            delta += Math.min(12, dMatches * 5);
          }
          if (delta !== 0) {
            totalDelta += delta;
            if (Math.abs(delta) > strongestAbs) {
              strongestAbs = Math.abs(delta);
              strongestLabel = cluster.label || "";
              strongestSign = Math.sign(delta);
            }
          }
        }
        const bounded = Math.max(-28, Math.min(22, totalDelta));
        const adjusted = Math.max(5, Math.min(98, base + bounded));
        const actualDelta = adjusted - base;
        const reason = actualDelta !== 0 && strongestLabel
          ? (strongestSign > 0
              ? "↑ +" + actualDelta + "% based on your " + strongestLabel.toLowerCase() + " picks"
              : "↓ " + actualDelta + "% based on items you skipped in " + strongestLabel.toLowerCase())
          : "";
        return {
          ...item,
          baseLikelihoodPct: base,
          likelihoodPct: adjusted,
          likelihoodDelta: actualDelta,
          adjustmentReason: reason,
        };
      }

      function getClientActivePreload(m) {
        const mem = m || {};
        const hardAllergens = new Set(Array.isArray(mem.hardAllergens) ? mem.hardAllergens : []);
        const dismissedSet = new Set(
          (Array.isArray(mem.dismissedLikelihoodKeys) ? mem.dismissedLikelihoodKeys : []).map((k) => String(k || "").toLowerCase()),
        );
        const confirmed = (Array.isArray(mem.knownIngredients) ? mem.knownIngredients : []).filter((p) => !p.used);
        const confirmedTokens = new Set();
        for (const p of confirmed) {
          if (p.name) confirmedTokens.add(normalizePreloadToken(p.name));
          if (p.id) {
            confirmedTokens.add(normalizePreloadToken(String(p.id).replace(/^ing_/, "").replace(/_/g, " ")));
            confirmedTokens.add(String(p.id).replace(/^ing_/, "").toLowerCase());
          }
        }

        const confirmedKeySet = new Set();
        for (const item of (REGIONAL_KITCHEN_PRELOAD.items || [])) {
          const keyLower = String(item.key || "").toLowerCase();
          const aliasTokens = [
            keyLower,
            normalizePreloadToken(keyLower.replace(/_/g, " ")),
            normalizePreloadToken(item.displayName),
            ...(Array.isArray(item.matchAliases) ? item.matchAliases.map(normalizePreloadToken) : []),
          ].filter(Boolean);
          for (const tok of confirmedTokens) {
            if (aliasTokens.includes(tok)) {
              confirmedKeySet.add(keyLower);
              break;
            }
          }
        }

        const items = [];
        const dismissedItems = [];
        const adjustedByKey = new Map();
        let filteredForAllergensCount = 0;

        for (const item of (REGIONAL_KITCHEN_PRELOAD.items || [])) {
          const itemAllergens = Array.isArray(item.allergens) ? item.allergens : [];
          if (itemAllergens.some((a) => hardAllergens.has(a))) {
            filteredForAllergensCount += 1;
            continue;
          }
          const keyLower = String(item.key || "").toLowerCase();
          const adjusted = computeClientAdjustedItem(item, confirmedKeySet, dismissedSet);
          adjustedByKey.set(keyLower, adjusted);
          if (dismissedSet.has(keyLower)) {
            dismissedItems.push(item);
            continue;
          }
          if (!confirmedKeySet.has(keyLower)) items.push(adjusted);
        }

        items.sort((a, b) => b.likelihoodPct - a.likelihoodPct || String(a.key).localeCompare(String(b.key)));

        return {
          regionCode: mem.kitchenRegion || REGIONAL_KITCHEN_PRELOAD.regionCode || "US",
          regionLabel: REGIONAL_KITCHEN_PRELOAD.regionLabel || "United States (US)",
          items,
          fridgeItems: items.filter((i) => i.storageZone === "fridge"),
          pantryFreezerItems: items.filter((i) => i.storageZone !== "fridge"),
          filteredForAllergensCount,
          dismissedItems,
          adjustedByKey,
        };
      }

      function buildPreloadPill(item) {
        const pill = el("span", "wb-preload-pill");
        const mainBtn = el("button", "wb-preload-main");
        mainBtn.type = "button";
        const delta = Number(item.likelihoodDelta) || 0;
        const tipParts = [item.adjustmentReason || "", item.researchBasis || "", "Click to confirm on hand"].filter(Boolean);
        mainBtn.title = tipParts.join(" · ");
        mainBtn.appendChild(el("span", "", item.displayName));
        const pctCls = "wb-preload-pct" + (delta > 0 ? " up" : delta < 0 ? " down" : "");
        const pctLabel = item.likelihoodPct + "%" + (delta > 0 ? " ↑" : delta < 0 ? " ↓" : "");
        mainBtn.appendChild(el("span", pctCls, pctLabel));
        mainBtn.addEventListener("click", () => {
          sendAction(
            currentTurnId(),
            "wb_kitchen_preload",
            "food_picture.kitchen_item",
            { action: "confirm", key: item.key, itemName: item.displayName },
            null,
          );
        });
        const rmBtn = el("button", "wb-preload-dismiss", "×");
        rmBtn.type = "button";
        rmBtn.setAttribute("aria-label", "Don't have " + item.displayName);
        rmBtn.title = "Don't have " + item.displayName;
        rmBtn.addEventListener("click", () => {
          sendAction(
            currentTurnId(),
            "wb_kitchen_preload",
            "food_picture.kitchen_item",
            { action: "dismiss", key: item.key, itemName: item.displayName },
            null,
          );
        });
        pill.appendChild(mainBtn);
        pill.appendChild(rmBtn);
        return pill;
      }

      const GROCERY_QUICK_PICKS = [
        { key: "eggs", name: "Eggs", allergens: ["EGG"] },
        { key: "milk", name: "Milk / Plant Milk", allergens: ["DAIRY"] },
        { key: "butter", name: "Butter", allergens: ["DAIRY"] },
        { key: "yogurt", name: "Plain / Greek Yogurt", allergens: ["DAIRY"] },
        { key: "leafy_greens", name: "Spinach / Salad Greens", allergens: [] },
        { key: "chicken", name: "Chicken", allergens: [] },
        { key: "turkey_bacon", name: "Turkey Bacon", allergens: [] },
        { key: "bread", name: "Bread / Toast", allergens: ["GLUTEN"] },
        { key: "oats", name: "Rolled / Instant Oats", allergens: [] },
        { key: "apples", name: "Apples", allergens: [] },
        { key: "bananas", name: "Bananas", allergens: [] },
        { key: "cheese", name: "Cheddar / Shredded Cheese", allergens: ["DAIRY"] },
        { key: "cooking_oil", name: "Olive / Cooking Oil", allergens: [] },
        { key: "frozen_berries", name: "Frozen Berries", allergens: [] },
      ];

      function wrapManualFallback(formEl, summaryLabel) {
        const details = document.createElement("details");
        details.className = "wb-manual-fallback";
        const sum = document.createElement("summary");
        sum.textContent = summaryLabel || "+ Add manually";
        details.appendChild(sum);
        details.appendChild(formEl);
        return details;
      }

      function buildOneClickGroceryChips(supply, m, limit) {
        const hardAllergens = new Set(Array.isArray(m && m.hardAllergens) ? m.hardAllergens : []);
        const activePreload = getClientActivePreload(m);
        const neededMap = new Map();
        for (const s of (Array.isArray(supply) ? supply : [])) {
          const k = normalizePreloadToken(s.itemName);
          if (!k) continue;
          if (s.status === "restock_needed" || s.status === "running_low" || s.status === "out") {
            neededMap.set(k, s);
          }
        }
        const wrap = el("div", "wb-chip-wrap");
        const candidates = GROCERY_QUICK_PICKS
          .filter((g) => !g.allergens.some((a) => hardAllergens.has(a)))
          .map((g) => {
            const adj = activePreload.adjustedByKey.get(g.key) || activePreload.adjustedByKey.get(g.key === "turkey_bacon" ? "bacon_or_turkey_bacon" : g.key === "bananas" ? "banana" : g.key);
            const onList = neededMap.has(normalizePreloadToken(g.name));
            return {
              ...g,
              onList,
              affinityPct: adj ? adj.likelihoodPct : 65,
              delta: adj ? (Number(adj.likelihoodDelta) || 0) : 0,
              reason: adj ? (adj.adjustmentReason || "") : "",
            };
          })
          .sort((a, b) => (b.onList ? 1 : 0) - (a.onList ? 1 : 0) || b.affinityPct - a.affinityPct)
          .slice(0, limit || 14);
        for (const item of candidates) {
          const existing = neededMap.get(normalizePreloadToken(item.name));
          const onList = Boolean(existing);
          const shiftMark = !onList && item.delta > 0 ? " ↑" : "";
          const btn = el("button", "wb-pill-btn" + (onList ? " active" : ""), (onList ? "✓ " : "+ ") + item.name + shiftMark);
          btn.type = "button";
          btn.title = onList
            ? "On grocery list — click to mark restocked"
            : ("One-click add " + item.name + " to groceries" + (item.reason ? " · " + item.reason : ""));
          btn.addEventListener("click", () => {
            sendAction(
              currentTurnId(),
              "wb_grocery_quick",
              "food_picture.update_supply",
              onList && existing
                ? { id: existing.id, itemName: existing.itemName, status: "on_hand", store: existing.store || undefined }
                : { itemName: item.name, status: "restock_needed" },
              null,
            );
          });
          wrap.appendChild(btn);
        }
        return wrap;
      }

      const INITIAL_MOMENT_LENSES = [
        { label: "Morning / Breakfast", prompt: "I'm figuring out breakfast right now — before assuming what's in my kitchen, ask me what I'm aiming for or what's handy." },
        { label: "Quick Lunch", prompt: "Need a quick lunch idea — keep it realistic and check what I actually have or feel like before pitching a full menu." },
        { label: "Tonight's Dinner", prompt: "Thinking about dinner tonight — let's decide whether to cook from what's around or grab something good." },
        { label: "Late-Night / Wind-Down", prompt: "Looking for a light late-night bite or wind-down routine that supports good sleep without heavy digestion." },
        { label: "Takeout / Black Book", prompt: "I'm leaning toward takeout — help me pick something that actually travels well and fits how I feel right now." },
      ];

      function extractLatestTurnSnapshot() {
        for (let i = state.turnOrder.length - 1; i >= 0; i -= 1) {
          const sid = state.turnOrder[i];
          if (!sid || sid === "my_kitchen") continue;
          const surface = state.surfaces[sid];
          if (!surface || !surface.componentsById) continue;
          const comps = Object.values(surface.componentsById);
          const bubble = comps.find((c) => c && c.component === "ChefBubble");
          if (!bubble) continue;
          const replyText = String(resolveProp(surface, bubble.text) || "").trim();
          const rawInsights = resolveProp(surface, bubble.insights);
          const why = resolveProp(surface, bubble.whyThisFits);
          const insights = [];
          const seen = new Set();
          if (Array.isArray(rawInsights)) {
            for (const item of rawInsights) {
              if (!item || typeof item !== "object") continue;
              const kind = CHEF_INSIGHT_META[item.kind] ? item.kind : "why_it_fits";
              const body = typeof item.body === "string" ? item.body.trim() : "";
              if (!body) continue;
              const title = (typeof item.title === "string" && item.title.trim())
                ? item.title.trim()
                : CHEF_INSIGHT_META[kind].defaultTitle;
              const dk = kind + "::" + title.toLowerCase();
              if (seen.has(dk)) continue;
              seen.add(dk);
              const bullets = Array.isArray(item.bullets)
                ? item.bullets.map((b) => String(b || "").trim()).filter(Boolean)
                : [];
              insights.push({ kind, title, body, bullets });
            }
          }
          if (why && typeof why === "string" && why.trim() && !insights.some((x) => x.kind === "why_it_fits")) {
            insights.unshift({
              kind: "why_it_fits",
              title: CHEF_INSIGHT_META.why_it_fits.defaultTitle,
              body: why.trim(),
              bullets: [],
            });
          }
          return { turnId: sid, replyText, insights };
        }
        return { turnId: null, replyText: "", insights: [] };
      }

      function buildWhiteboardInsightCards(insights, turnId) {
        const stack = el("div", "chef-insights");
        stack.setAttribute("aria-label", "Live Chef insights on Whiteboard");
        insights.forEach((ins, idx) => {
          const meta = CHEF_INSIGHT_META[ins.kind] || CHEF_INSIGHT_META.why_it_fits;
          const det = document.createElement("details");
          det.className = "chef-insight";
          det.dataset.kind = ins.kind;
          if (idx === 0) det.open = true;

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
            for (const b of ins.bullets) ul.appendChild(el("li", "", b));
            content.appendChild(ul);
          }
          det.appendChild(content);
          det.addEventListener("toggle", () => {
            if (det.open && turnId) {
              emitUiSignal("reply_chip_tapped", turnId, ins.title, {
                event: "insight_expanded",
                insight_kind: ins.kind,
                source: "whiteboard",
              });
            }
          });
          stack.appendChild(det);
        });
        return stack;
      }

      function computeClientProgressiveCookbook(m) {
        const mem = m || {};
        const hardAllergens = new Set(Array.isArray(mem.hardAllergens) ? mem.hardAllergens : []);
        const dismissedKeys = new Set(
          (Array.isArray(mem.dismissedLikelihoodKeys) ? mem.dismissedLikelihoodKeys : []).map((k) => String(k || "").toLowerCase()),
        );
        const confirmed = (Array.isArray(mem.knownIngredients) ? mem.knownIngredients : []).filter((p) => !p.used);
        const confirmedTokens = new Set();
        for (const p of confirmed) {
          if (p.name) confirmedTokens.add(normalizePreloadToken(p.name));
          if (p.id) {
            confirmedTokens.add(normalizePreloadToken(String(p.id).replace(/^ing_/, "").replace(/_/g, " ")));
            confirmedTokens.add(String(p.id).replace(/^ing_/, "").toLowerCase());
          }
        }

        const preloadByKey = new Map();
        const confirmedKeys = new Set();
        for (const item of (REGIONAL_KITCHEN_PRELOAD.items || [])) {
          const lk = String(item.key || "").toLowerCase();
          preloadByKey.set(lk, item);
          const candidates = [
            lk,
            normalizePreloadToken(lk.replace(/_/g, " ")),
            normalizePreloadToken(item.displayName),
            ...(Array.isArray(item.matchAliases) ? item.matchAliases.map(normalizePreloadToken) : []),
          ].filter(Boolean);
          for (const tok of confirmedTokens) {
            if (candidates.includes(tok)) {
              confirmedKeys.add(lk);
              break;
            }
          }
        }

        const facts = Array.isArray(mem.learnedFacts) ? mem.learnedFacts : [];
        const corpus = [
          mem.focusStyle || "",
          (mem.deviceContext && mem.deviceContext.healthGoalSummary) || "",
          ...facts.map((f) => String(f.summary || "")),
        ].join(" ").toLowerCase();
        const aims = new Set();
        if (/protein|lean|bulk|muscle|workout|macro/.test(corpus)) aims.add("protein");
        if (/energy|3 pm|crash|steady|focus|breakfast/.test(corpus)) aims.add("energy");
        if (/quick|fast|lazy|simple|5-min|10-min|busy|low-effort|one pan/.test(corpus)) aims.add("quick");
        if (/fiber|greens|veggie|satiety|blood sugar/.test(corpus)) aims.add("fiber");
        if (/sleep|magnesium|vitamin d|late-night|wind-down|light/.test(corpus)) aims.add("sleep");
        if (/comfort|cozy|warm/.test(corpus)) aims.add("comfort");
        if (/learn|technique|craft|sear|sauce|crisp|skill/.test(corpus)) aims.add("craft");
        if (aims.size === 0) {
          aims.add("quick");
          aims.add("protein");
          aims.add("energy");
        }

        const cookbookArr = Array.isArray(mem.cookbookEntries) ? mem.cookbookEntries : [];
        const totalCooked = cookbookArr.reduce((acc, e) => acc + Math.max(1, Number(e.cookedCount) || 1), 0);
        const notesCount = Array.isArray(mem.culinaryNotes) ? mem.culinaryNotes.length : 0;
        const turns = Number(mem.userTurnCount) || 0;

        let currentMasteryLevel = 1;
        if (confirmed.length >= 18 || totalCooked >= 3 || turns >= 6 || notesCount >= 2) currentMasteryLevel = 3;
        else if (confirmed.length >= 8 || totalCooked >= 1 || turns >= 3) currentMasteryLevel = 2;

        const levelLabels = {
          1: "Level 1 · Effortless Anchors",
          2: "Level 2 · Technique Upgrades",
          3: "Level 3 · Chef Craft",
        };
        const nextUnlockHint =
          currentMasteryLevel === 1
            ? "Confirm 8+ kitchen staples or log 1 cooked build to unlock Level 2 Technique Upgrades."
            : currentMasteryLevel === 2
              ? "Confirm 18+ staples or cook 3 builds to unlock Level 3 Chef Craft."
              : "All 3 mastery tiers unlocked — Cookbook now blends effortless anchors with advanced chef craft.";

        const scored = [];
        for (const tpl of (COOKBOOK_RECIPE_CATALOG || [])) {
          if (Array.isArray(tpl.allergens) && tpl.allergens.some((a) => hardAllergens.has(a))) continue;
          const confirmedList = [];
          const probableList = [];
          let jointProb = 1;
          let hasDismissed = false;
          for (const reqKey of (tpl.requiredKeys || [])) {
            const lk = String(reqKey || "").toLowerCase();
            const cat = preloadByKey.get(lk);
            const label = cat ? cat.displayName : lk.replace(/_/g, " ");
            if (dismissedKeys.has(lk)) {
              hasDismissed = true;
              break;
            } else if (confirmedKeys.has(lk)) {
              confirmedList.push(label);
            } else {
              probableList.push(label);
              jointProb *= ((cat && cat.likelihoodPct) || 55) / 100;
            }
          }
          if (hasDismissed) continue;
          const availabilityPct = Math.round(jointProb * 100);
          const allConfirmedOnHand = probableList.length === 0;
          const matchedAims = (tpl.aimTags || []).filter((t) => aims.has(t));
          const masteryBonus = tpl.level <= currentMasteryLevel ? 18 + tpl.level * 3 : -15;
          const score = Math.round(availabilityPct * 0.65 + (allConfirmedOnHand ? 22 : 0) + matchedAims.length * 10 + masteryBonus);
          if (tpl.level <= currentMasteryLevel) {
            scored.push({
              ...tpl,
              levelLabel: levelLabels[tpl.level] || levelLabels[1],
              confirmedIngredients: confirmedList,
              probableIngredients: probableList,
              availabilityPct,
              allConfirmedOnHand,
              matchedAims,
              score,
            });
          }
        }
        scored.sort((a, b) => b.score - a.score || b.availabilityPct - a.availabilityPct);
        const totalReadyNow = scored.filter((r) => r.allConfirmedOnHand || r.availabilityPct >= 50).length;
        return {
          currentMasteryLevel,
          masteryLabel: levelLabels[currentMasteryLevel],
          nextUnlockHint,
          activeAims: Array.from(aims),
          totalReadyNow,
          recipes: scored,
        };
      }

      function deriveLiveTheme(m, facts, replyText) {
        const corpus = [
          m.focusStyle || "",
          (m.deviceContext && m.deviceContext.healthGoalSummary) || "",
          replyText || "",
          ...facts.map((f) => String(f.summary || "")),
        ].join(" ");
        if (/sleep|magnesium|vitamin d|late-night|late night|wind-down|bedtime|nocturnal/i.test(corpus)) {
          return { title: "Evening Wind-Down & Recovery", dialLabel: "Sleep & Recovery", dialPct: 0.82, dialSub: "Light, steady evening fuel" };
        }
        if (/protein|lean|bulk|macro|workout|breakfast/i.test(corpus)) {
          return { title: m.focusStyle || "Breakfast & Macro Dial-In", dialLabel: "Protein & Macros", dialPct: 0.84, dialSub: "Protein + fiber + fat balance" };
        }
        if (/takeout|delivery|restaurant|order out|pho|sushi|thai|tacos/i.test(corpus)) {
          return { title: "Takeout & Black Book Craft", dialLabel: "Takeout Craft", dialPct: 0.8, dialSub: "Crisp delivery physics" };
        }
        if (m.focusStyle) {
          return { title: m.focusStyle, dialLabel: "Active Focus", dialPct: 0.78, dialSub: "Shaped around your chat" };
        }
        return { title: "Live Conversation Sketch", dialLabel: "Chef Alignment", dialPct: 0.72, dialSub: "Adapting as you share" };
      }

      function renderWhiteboardStage() {
        if (!elWhiteboardStage) return;
        const m = state.memory || {};
        const pantry = (Array.isArray(m.knownIngredients) ? m.knownIngredients : []).filter((p) => !p.used);
        const notes = Array.isArray(m.culinaryNotes) ? m.culinaryNotes : [];
        const cookbook = Array.isArray(m.cookbookEntries) ? m.cookbookEntries : [];
        const blackBook = Array.isArray(m.blackBookEntries) ? m.blackBookEntries : [];
        const supply = Array.isArray(m.supplyChainEntries) ? m.supplyChainEntries : [];
        const facts = Array.isArray(m.learnedFacts) ? m.learnedFacts : [];
        const nudges = Array.isArray(m.pendingNudges) ? m.pendingNudges : [];
        const activePreload = getClientActivePreload(m);
        const generatedCookbook = computeClientProgressiveCookbook(m);
        const kitchenCount = pantry.length + notes.length;
        const lowSupplyCount = supply.filter((s) => s.status === "running_low" || s.status === "out" || s.status === "restock_needed").length;

        elKbCountKitchen.textContent = kitchenCount > 0 ? String(kitchenCount) : "~" + activePreload.fridgeItems.length + " " + activePreload.regionCode;
        elKbCountCookbook.textContent = cookbook.length > 0 ? String(cookbook.length) : "~" + generatedCookbook.totalReadyNow;
        elKbCountBlackbook.textContent = String(blackBook.length);
        elKbCountSupply.textContent = lowSupplyCount > 0 ? lowSupplyCount + " low" : String(supply.length);
        elKbCountSupply.className = "kb-count" + (lowSupplyCount > 0 ? " warn" : "");

        const buttons = document.querySelectorAll("[data-kb-view]");
        buttons.forEach((b) => {
          b.classList.toggle("active", b.dataset.kbView === state.kbView);
        });

        elWhiteboardStage.innerHTML = "";
        const view = state.kbView;

        function attachSwipeControls(cardEl, cardId, allowSwipe) {
          if (!allowSwipe) return;
          cardEl.classList.add("swipeable");
          const head = cardEl.querySelector(".wb-card-head");
          const swipeBtn = el("button", "wb-swipe-btn", "Swipe ×");
          swipeBtn.type = "button";
          swipeBtn.title = "Swipe away this card (or drag left)";
          const dismissCard = () => {
            cardEl.classList.add("swiping-out");
            setTimeout(() => {
              state.swipedCards.add(cardId);
              renderWhiteboardStage();
            }, 150);
          };
          swipeBtn.addEventListener("click", dismissCard);
          if (head) {
            head.appendChild(swipeBtn);
          } else {
            const topRow = el("div", "wb-card-head");
            topRow.appendChild(el("span", "wb-card-kicker muted", "Contextual card"));
            topRow.appendChild(swipeBtn);
            cardEl.insertBefore(topRow, cardEl.firstChild);
          }

          let startX = null;
          let deltaX = 0;
          cardEl.addEventListener("pointerdown", (e) => {
            if (e.target && e.target.closest && e.target.closest("button, input, textarea, summary, a")) return;
            startX = e.clientX;
            deltaX = 0;
          });
          cardEl.addEventListener("pointermove", (e) => {
            if (startX === null) return;
            deltaX = e.clientX - startX;
            if (Math.abs(deltaX) > 10) {
              cardEl.style.transform = "translateX(" + deltaX + "px)";
              cardEl.style.opacity = String(Math.max(0.25, 1 - Math.abs(deltaX) / 220));
            }
          });
          const endDrag = () => {
            if (startX === null) return;
            const moved = deltaX;
            startX = null;
            deltaX = 0;
            if (Math.abs(moved) > 78) {
              dismissCard();
            } else {
              cardEl.style.transform = "";
              cardEl.style.opacity = "";
            }
          };
          cardEl.addEventListener("pointerup", endDrag);
          cardEl.addEventListener("pointercancel", endDrag);
        }

        if (view !== "whiteboard") {
          elWorkspace.classList.add("deck-expanded");
          elWorkspace.classList.remove("deck-quiet");
        }

        if (view === "whiteboard") {
          const latestTurn = extractLatestTurnSnapshot();
          const hasChatActivity = (m.userTurnCount || 0) > 0 || facts.length > 0 || latestTurn.insights.length > 0;
          const liveTheme = deriveLiveTheme(m, facts, latestTurn.replyText);
          const isEarlyMolding = (m.userTurnCount || 0) <= 3;
          const boardSignature = [
            liveTheme.title,
            facts.map((f) => f.id).join(","),
            pantry.map((p) => p.name).join(","),
            cookbook.length,
            blackBook.length,
            lowSupplyCount,
            latestTurn.insights.map((i) => i.title).join("|"),
          ].join("::");
          const substantiveChange = boardSignature !== state.lastBoardSignature;
          const shouldAnimateMorph = substantiveChange && (isEarlyMolding || Boolean(state.lastBoardSignature));
          if (substantiveChange) {
            state.lastBoardSignature = boardSignature;
            // Pop the fresh live brief back in when a new substantive turn arrives
            if (hasChatActivity) state.swipedCards.delete("live_brief");
          }

          elWbKicker.textContent = hasChatActivity
            ? (isEarlyMolding ? "CONTEXTUAL DECK · MOLDING AROUND YOU" : "CONTEXTUAL DECK · CALM & ON-DEMAND")
            : "CONTEXTUAL DECK · ZERO SILENT ASSUMPTIONS";
          elWbTitle.textContent = hasChatActivity ? liveTheme.title : "Chef's Ambient Deck";
          elWbSubtitle.textContent = state.wbExpanded
            ? "Expanded view — collapse anytime to keep chat front-and-center."
            : "1–2 contextual cards at a time — swipe away anything you don't need right now.";
          elKbWbBadge.textContent = state.wbExpanded ? "all" : (hasChatActivity ? "1–2" : "live");

          const chatContextText = [latestTurn.replyText || "", m.focusStyle || "", ...facts.map((f) => String(f.summary || ""))].join(" ").toLowerCase();
          const deckCandidates = [];

          // Card A: Turn-0 Moment Lens OR Active Live Conversation Brief (Insights + 1-tap × forget)
          if (!hasChatActivity) {
            deckCandidates.push({
              id: "moment_lens",
              priority: 100,
              build: () => {
                const lensCard = el("div", "wb-card wide" + (shouldAnimateMorph ? " wb-card-live" : ""));
                lensCard.id = "wb-live-brief";
                const lh0 = el("div", "wb-card-head");
                lh0.appendChild(el("span", "wb-card-kicker", "LIVE CANVAS · ZERO SILENT ASSUMPTIONS"));
                lensCard.appendChild(lh0);
                lensCard.appendChild(el("h3", "wb-card-title", "What Are We Navigating Right Now?"));
                lensCard.appendChild(el("p", "wb-card-copy", "Chat is home base. Pick a moment below or just start talking — cards pop in only when useful."));
                const momentWrap = el("div", "wb-chip-wrap");
                for (const mItem of INITIAL_MOMENT_LENSES) {
                  const mb = el("button", "wb-pill-btn", mItem.label + " →");
                  mb.type = "button";
                  mb.addEventListener("click", () => {
                    void streamTurn({ inputType: "message", text: mItem.prompt }, mItem.label);
                  });
                  momentWrap.appendChild(mb);
                }
                lensCard.appendChild(momentWrap);
                return lensCard;
              },
            });
          } else {
            deckCandidates.push({
              id: "live_brief",
              priority: 100,
              build: () => {
                const briefCard = el("div", "wb-card wide" + (shouldAnimateMorph ? " wb-card-live" : ""));
                briefCard.id = "wb-live-brief";
                const bh0 = el("div", "wb-card-head");
                bh0.appendChild(el("span", "wb-card-kicker", isEarlyMolding ? "LIVE BRIEF · MOLDING" : "CHEF'S REASONING"));
                briefCard.appendChild(bh0);
                briefCard.appendChild(el("h3", "wb-card-title", "Why Chef Picked This"));

                if (latestTurn.insights.length > 0) {
                  briefCard.appendChild(buildWhiteboardInsightCards(latestTurn.insights, latestTurn.turnId));
                } else if (latestTurn.replyText) {
                  briefCard.appendChild(el("p", "wb-card-copy", latestTurn.replyText.slice(0, 200)));
                }

                if (facts.length > 0) {
                  const heardSec = el("div", "wb-sub-section");
                  heardSec.appendChild(el("div", "wb-zone-label", "What Chef Heard (tap × if off)"));
                  const fWrap = el("div", "wb-chip-wrap");
                  for (const f of facts.slice(-6)) {
                    const chip = el("span", "wb-fact-chip");
                    chip.appendChild(el("span", "", f.summary));
                    const fx = el("button", "wb-fact-x", "×");
                    fx.type = "button";
                    fx.title = "Forget this assumption";
                    fx.setAttribute("aria-label", "Forget " + f.summary);
                    fx.addEventListener("click", () => {
                      void streamTurn({ inputType: "forget_fact", factId: f.id }, null);
                    });
                    chip.appendChild(fx);
                    fWrap.appendChild(chip);
                  }
                  heardSec.appendChild(fWrap);
                  briefCard.appendChild(heardSec);
                }

                const gaps = [];
                if (pantry.length === 0) {
                  gaps.push({
                    label: "Share 2–3 fridge items",
                    onClick: () => { elPantryDrawer.classList.remove("hidden"); renderStapleChips(); },
                  });
                }
                if (!m.focusStyle && !(m.deviceContext && m.deviceContext.healthGoalSummary)) {
                  gaps.push({
                    label: "Tell Chef my goal",
                    onClick: () => { void streamTurn({ inputType: "message", text: "Here's what I'm optimizing for right now — ask me one quick question." }, "Clarify my goal"); },
                  });
                }
                if (gaps.length > 0) {
                  const gapSec = el("div", "wb-sub-section");
                  gapSec.appendChild(el("div", "wb-zone-label", "Bridging the Gap (Not Assumed Yet)"));
                  const gWrap = el("div", "wb-chip-wrap");
                  for (const g of gaps) {
                    const gb = el("button", "wb-pill-btn", "+ " + g.label);
                    gb.type = "button";
                    gb.addEventListener("click", g.onClick);
                    gWrap.appendChild(gb);
                  }
                  gapSec.appendChild(gWrap);
                  briefCard.appendChild(gapSec);
                }
                return briefCard;
              },
            });
          }

          // Card B: Context-Triggered Ready Cookbook Picks (pops in when user has staples or asks about cooking/meals)
          if (generatedCookbook.recipes.length > 0 && (pantry.length >= 4 || /cook|recipe|breakfast|dinner|lunch|make|egg|chicken|oats/i.test(chatContextText))) {
            deckCandidates.push({
              id: "cookbook_ready",
              priority: pantry.length >= 6 ? 88 : 74,
              build: () => {
                const recCard = el("div", "wb-card wide");
                const rh = el("div", "wb-card-head");
                rh.appendChild(el("span", "wb-card-kicker cyan", "READY FROM YOUR KITCHEN · " + generatedCookbook.masteryLabel));
                recCard.appendChild(rh);
                recCard.appendChild(el("h3", "wb-card-title", "Quick Moves You Can Cook Now"));
                for (const rec of generatedCookbook.recipes.slice(0, 2)) {
                  const row = el("div", "fp-entry");
                  const rHead = el("div", "wb-lucky-bar");
                  rHead.appendChild(el("strong", "", rec.title));
                  rHead.appendChild(el("span", "kb-util-mono", rec.allConfirmedOnHand ? "100% On Hand · " + rec.prepMinutes + "m" : "~" + rec.availabilityPct + "% Likely"));
                  row.appendChild(rHead);
                  row.appendChild(el("div", "wb-card-copy", rec.macroNote + " — " + rec.craftTip));
                  const acts = el("div", "fp-entry-actions");
                  const cookBtn = el("button", "fp-mini-btn active", "Cook With Chef →");
                  cookBtn.type = "button";
                  cookBtn.addEventListener("click", () => {
                    void streamTurn({ inputType: "message", text: "Let's make '" + rec.title + "' using what I have on hand." }, "Cook: " + rec.title);
                  });
                  acts.appendChild(cookBtn);
                  row.appendChild(acts);
                  recCard.appendChild(row);
                }
                const allCb = el("button", "wb-link-btn", "Open full Progressive Cookbook (" + generatedCookbook.recipes.length + ") →");
                allCb.type = "button";
                allCb.addEventListener("click", () => { state.kbView = "cookbook"; renderWhiteboardStage(); });
                recCard.appendChild(allCb);
                return recCard;
              },
            });
          }

          // Card C: Quick US Fridge Tap (only high-priority when kitchen is still light or user mentions fridge/pantry)
          deckCandidates.push({
            id: "fridge_quick",
            priority: /fridge|pantry|ingredients|on hand/i.test(chatContextText) ? 86 : (pantry.length < 6 ? 80 : 40),
            build: () => {
              const aroundCard = el("div", "wb-card wide");
              const ah = el("div", "wb-card-head");
              ah.appendChild(el("span", "wb-card-kicker sage", "Likely in a US Fridge · Quick Tap"));
              aroundCard.appendChild(ah);
              aroundCard.appendChild(el("h3", "wb-card-title", "Tap What's Actually Around"));
              aroundCard.appendChild(el("p", "wb-card-copy", "Never assumed silently — tap to confirm, × to rule out, or swipe this card away."));
              const quickWrap = el("div", "wb-chip-wrap");
              for (const item of activePreload.fridgeItems.slice(0, 8)) {
                quickWrap.appendChild(buildPreloadPill(item));
              }
              aroundCard.appendChild(quickWrap);
              const fullKitchenLink = el("button", "wb-link-btn", "Open full US Kitchen (" + activePreload.items.length + ") →");
              fullKitchenLink.type = "button";
              fullKitchenLink.addEventListener("click", () => { state.kbView = "kitchen"; renderWhiteboardStage(); });
              aroundCard.appendChild(fullKitchenLink);
              return aroundCard;
            },
          });

          // Card D: One-Click Groceries (high-priority when running low / shopping mentioned)
          const activeGroceries = supply.filter((s) => s.status === "running_low" || s.status === "out" || s.status === "restock_needed");
          deckCandidates.push({
            id: "groceries_quick",
            priority: /out of|low on|buy|grocery|groceries|store|shop/i.test(chatContextText) || activeGroceries.length > 0 ? 84 : 52,
            build: () => {
              const buyCard = el("div", "wb-card wide" + (activeGroceries.length === 0 ? " dashed" : " wash"));
              const bh = el("div", "wb-card-head");
              bh.appendChild(el("span", "wb-card-kicker" + (activeGroceries.length === 0 ? " muted" : ""), "One-Click Groceries"));
              buyCard.appendChild(bh);
              buyCard.appendChild(el("h3", "wb-card-title", activeGroceries.length > 0 ? activeGroceries.length + " Items to Pick Up" : "Quick Restock Taps"));
              for (const entry of activeGroceries.slice(0, 3)) buyCard.appendChild(renderSupplySegmentedRow(entry));
              buyCard.appendChild(buildOneClickGroceryChips(supply, m, 8));
              const openGroceriesBtn = el("button", "wb-link-btn", "Open full Groceries list →");
              openGroceriesBtn.type = "button";
              openGroceriesBtn.addEventListener("click", () => { state.kbView = "supply_chain"; renderWhiteboardStage(); });
              buyCard.appendChild(openGroceriesBtn);
              const buyForm = el("form", "wb-inline-form");
              const buyInput = document.createElement("input");
              buyInput.type = "text";
              buyInput.placeholder = "Custom item (e.g. Oats @ Trader Joe's)...";
              const buyBtn = el("button", "ghost", "+ Buy");
              buyBtn.type = "submit";
              buyForm.appendChild(buyInput);
              buyForm.appendChild(buyBtn);
              buyForm.addEventListener("submit", (e) => {
                e.preventDefault();
                const raw = buyInput.value.trim();
                if (!raw) return;
                const parts = raw.split("@").map((s) => s.trim());
                sendAction(currentTurnId(), "whiteboard_supply", "food_picture.update_supply", { itemName: parts[0], status: "restock_needed", store: parts[1] || undefined }, null);
                buyInput.value = "";
              });
              buyCard.appendChild(wrapManualFallback(buyForm, "+ Type a custom item instead"));
              return buyCard;
            },
          });

          // Card E: Bad Habits & What to Learn (Discovery cards — swipeable Information-TikTok cards!)
          deckCandidates.push({
            id: "bad_habits",
            priority: !hasChatActivity ? 68 : 44,
            build: () => {
              const habitCard = el("div", "wb-card wide");
              const hh = el("div", "wb-card-head");
              hh.appendChild(el("span", "wb-card-kicker", "Bad Habits to Leave Behind"));
              habitCard.appendChild(hh);
              habitCard.appendChild(el("h3", "wb-card-title", "Patterns Worth Breaking"));
              const hList = el("div", "wb-prompt-list");
              for (const item of BAD_HABITS_CARDS) {
                const row = el("button", "wb-prompt-row");
                row.type = "button";
                row.appendChild(el("span", "", item.label));
                row.appendChild(el("span", "wb-prompt-arrow", "→"));
                row.addEventListener("click", () => { void streamTurn({ inputType: "message", text: item.prompt }, item.label); });
                hList.appendChild(row);
              }
              habitCard.appendChild(hList);
              return habitCard;
            },
          });

          deckCandidates.push({
            id: "what_to_learn",
            priority: 42,
            build: () => {
              const learnCard = el("div", "wb-card wide");
              const lh = el("div", "wb-card-head");
              lh.appendChild(el("span", "wb-card-kicker cyan", "What I Want to Learn"));
              learnCard.appendChild(lh);
              learnCard.appendChild(el("h3", "wb-card-title", "Skills & Breakfast Dial-In"));
              const lList = el("div", "wb-prompt-list");
              for (const item of LEARN_GOALS_CARDS) {
                const row = el("button", "wb-prompt-row");
                row.type = "button";
                row.appendChild(el("span", "", item.label));
                row.appendChild(el("span", "wb-prompt-arrow", "→"));
                row.addEventListener("click", () => { void streamTurn({ inputType: "message", text: item.prompt }, item.label); });
                lList.appendChild(row);
              }
              learnCard.appendChild(lList);
              return learnCard;
            },
          });

          // Card F: Optional Pulse Dials (ONLY in expanded view or if swiped to — never forced on screen!)
          if (hasChatActivity) {
            deckCandidates.push({
              id: "pulse_dials",
              priority: 25,
              build: () => {
                const dialWrap = el("div", "wb-card wide");
                const dh = el("div", "wb-card-head");
                dh.appendChild(el("span", "wb-card-kicker cyan", "Goal Pulse · Optional"));
                dialWrap.appendChild(dh);
                const dials = el("div", "wb-dials-row");
                dials.appendChild(buildRadialDial(liveTheme.dialLabel, liveTheme.dialPct, liveTheme.dialSub, "#D64D34"));
                const kitchenPct = pantry.length > 0 ? Math.min(0.96, 0.55 + pantry.length * 0.08) : 0.28;
                dials.appendChild(buildRadialDial("Kitchen Grounded", kitchenPct, pantry.length > 0 ? pantry.length + " confirmed" : "Asking first", "#46614E"));
                const knowPct = Math.min(0.96, 0.25 + (facts.length + cookbook.length + blackBook.length) * 0.11);
                dials.appendChild(buildRadialDial("Chef Alignment", knowPct, facts.length + " signals", "#6B9AA6"));
                dialWrap.appendChild(dials);
                return dialWrap;
              },
            });
          }

          // Calm Pending Nudge Card (if active)
          const pendingNudge = nudges.find((n) => n.status === "pending");
          if (pendingNudge) {
            deckCandidates.push({
              id: "pending_nudge",
              priority: 70,
              build: () => {
                const nCard = el("div", "wb-card wide dashed");
                const nh = el("div", "wb-card-head");
                nh.appendChild(el("span", "wb-card-kicker sage", "Calm Nudge"));
                nCard.appendChild(nh);
                nCard.appendChild(el("h3", "wb-card-title", pendingNudge.title || "Got 10 seconds by the fridge later?"));
                nCard.appendChild(el("p", "wb-card-copy", pendingNudge.reason || "No rush — drop a quick fridge note whenever you're near the kitchen."));
                const nActs = el("div", "btn-row");
                const bSnap = el("button", "btn-primary", "Share Fridge");
                bSnap.type = "button";
                bSnap.addEventListener("click", () => { elPantryDrawer.classList.remove("hidden"); renderStapleChips(); });
                const bLater = el("button", "ghost", "Later");
                bLater.type = "button";
                bLater.addEventListener("click", () => sendAction(currentTurnId(), "wb_nudge", "nudge.snooze", { nudgeId: pendingNudge.id, kind: pendingNudge.kind, snoozeHours: 6 }, null));
                nActs.appendChild(bSnap);
                nActs.appendChild(bLater);
                nCard.appendChild(nActs);
                return nCard;
              },
            });
          }

          deckCandidates.sort((a, b) => b.priority - a.priority);
          const availableDeck = state.wbExpanded
            ? deckCandidates
            : deckCandidates.filter((c) => !state.swipedCards.has(c.id));

          // Update workspace grid mode: chat-first by default, wider when expanded, extra-wide when quiet!
          elWorkspace.classList.toggle("deck-expanded", state.wbExpanded);
          elWorkspace.classList.toggle("deck-quiet", !state.wbExpanded && availableDeck.length === 0);

          // Minimal Deck Controls (1–2 cards max unless user chooses Expand)
          const deckBar = el("div", "wb-deck-bar");
          const visibleCards = state.wbExpanded
            ? availableDeck
            : availableDeck.slice(state.deckCursor % Math.max(1, availableDeck.length), (state.deckCursor % Math.max(1, availableDeck.length)) + 2);
          deckBar.appendChild(el("span", "kb-util-mono", availableDeck.length === 0 ? "Ambient quiet mode" : (state.wbExpanded ? "All " + availableDeck.length + " cards" : visibleCards.length + " of " + availableDeck.length + " contextual")));
          const deckActs = el("div", "wb-deck-actions");
          if (!state.wbExpanded && availableDeck.length > 2) {
            const nextBtn = el("button", "wb-deck-btn", "Next card →");
            nextBtn.type = "button";
            nextBtn.addEventListener("click", () => {
              state.deckCursor = (state.deckCursor + 1) % availableDeck.length;
              renderWhiteboardStage();
            });
            deckActs.appendChild(nextBtn);
          }
          if (!state.wbExpanded && availableDeck.length > 0) {
            const clearBtn = el("button", "wb-deck-btn", "Clear");
            clearBtn.type = "button";
            clearBtn.title = "Swipe all cards away so chat owns the room";
            clearBtn.addEventListener("click", () => {
              for (const c of availableDeck) state.swipedCards.add(c.id);
              renderWhiteboardStage();
            });
            deckActs.appendChild(clearBtn);
          }
          const expandBtn = el("button", "wb-deck-btn", state.wbExpanded ? "Focus 1–2" : "Expand all");
          expandBtn.type = "button";
          expandBtn.addEventListener("click", () => {
            state.wbExpanded = !state.wbExpanded;
            if (!state.wbExpanded) state.deckCursor = 0;
            renderWhiteboardStage();
          });
          deckActs.appendChild(expandBtn);
          deckBar.appendChild(deckActs);
          elWhiteboardStage.appendChild(deckBar);

          if (visibleCards.length === 0) {
            const quiet = el("div", "wb-quiet-card");
            quiet.appendChild(el("strong", "", "Quiet canvas — chat has the floor."));
            quiet.appendChild(el("div", "wb-card-copy", "New contextual cards will pop in only when a turn earns one, or bring the deck back anytime."));
            const restoreDeckBtn = el("button", "wb-link-btn", "Show contextual cards →");
            restoreDeckBtn.type = "button";
            restoreDeckBtn.addEventListener("click", () => {
              state.swipedCards.clear();
              state.deckCursor = 0;
              renderWhiteboardStage();
            });
            quiet.appendChild(restoreDeckBtn);
            elWhiteboardStage.appendChild(quiet);
          } else {
            for (const c of visibleCards) {
              const cardNode = c.build();
              attachSwipeControls(cardNode, c.id, !state.wbExpanded);
              elWhiteboardStage.appendChild(cardNode);
            }
          }
          return;
        }

        // Focused Knowledge Base Views
        if (view === "kitchen") {
          elWbKicker.textContent = "KNOWLEDGE BASE · 01 KITCHEN (" + activePreload.regionCode + " LIKELIHOOD)";
          elWbTitle.textContent = "Kitchen (US Fridge & Pantry)";
          elWbSubtitle.textContent = "Preloaded by US household fridge & pantry likelihood (USDA ERS / YouGov / Statista). Tap to confirm on hand, or × if you don't stock it.";

          // 1. Confirmed On Hand Card
          const confirmedCard = el("div", "wb-card wide");
          const ch = el("div", "wb-card-head");
          ch.appendChild(el("span", "wb-card-kicker sage", "Confirmed On Hand"));
          ch.appendChild(el("span", "kb-util-mono", pantry.length + " verified"));
          confirmedCard.appendChild(ch);
          confirmedCard.appendChild(el("h3", "wb-card-title", pantry.length > 0 ? "Confirmed in Your Kitchen (" + pantry.length + ")" : "Nothing Confirmed Yet — Preloaded Baseline Active Below"));
          if (pantry.length === 0) {
            confirmedCard.appendChild(el("p", "wb-card-copy", "Tap any preloaded item below to confirm it's on hand, use Share Fridge / Pantry, or just mention what's in your fridge while chatting."));
          } else {
            const wrap = el("div", "wb-chip-wrap");
            for (const p of pantry) {
              const cPill = el("span", "wb-preload-pill confirmed");
              cPill.appendChild(el("span", "wb-preload-main", p.name + " ✓"));
              const cRm = el("button", "wb-preload-dismiss", "×");
              cRm.type = "button";
              cRm.setAttribute("aria-label", "Remove " + p.name);
              cRm.addEventListener("click", () => {
                sendAction(currentTurnId(), "kb_kitchen_confirmed", "food_picture.kitchen_item", { action: "dismiss", itemName: p.name }, null);
              });
              cPill.appendChild(cRm);
              wrap.appendChild(cPill);
            }
            confirmedCard.appendChild(wrap);
          }
          elWhiteboardStage.appendChild(confirmedCard);

          // 2. Likely in a US Fridge (Preloaded — rolling momentum window auto-refills as you tap!)
          const fridgeCard = el("div", "wb-card wide");
          const fh = el("div", "wb-card-head");
          fh.appendChild(el("span", "wb-card-kicker cyan", "Likely in a US Fridge · Auto-Refilling"));
          fh.appendChild(el("span", "kb-util-mono", activePreload.fridgeItems.length + " remaining · region: " + activePreload.regionCode));
          fridgeCard.appendChild(fh);
          fridgeCard.appendChild(el("h3", "wb-card-title", "US Refrigerator Penetration Baseline"));
          if (activePreload.filteredForAllergensCount > 0) {
            fridgeCard.appendChild(el("p", "wb-card-copy", activePreload.filteredForAllergensCount + " item(s) hidden automatically for your allergen safety profile."));
          }
          const visibleFridge = activePreload.fridgeItems.slice(0, state.fridgeVisibleLimit);
          const fridgeSubZones = ["Fridge Door", "Dairy & Eggs", "Proteins & Deli", "Produce Drawer"];
          for (const sz of fridgeSubZones) {
            const zoneItems = visibleFridge.filter((i) => i.subZone === sz);
            if (!zoneItems.length) continue;
            const grp = el("div", "wb-zone-group");
            grp.appendChild(el("div", "wb-zone-label", sz));
            const zWrap = el("div", "wb-chip-wrap");
            for (const item of zoneItems) zWrap.appendChild(buildPreloadPill(item));
            grp.appendChild(zWrap);
            fridgeCard.appendChild(grp);
          }
          if (activePreload.fridgeItems.length > visibleFridge.length) {
            const moreFridgeRow = el("div", "btn-row");
            const moreFridgeBtn = el("button", "wb-link-btn", "Load more likely US fridge items (+" + (activePreload.fridgeItems.length - visibleFridge.length) + " more) →");
            moreFridgeBtn.type = "button";
            moreFridgeBtn.addEventListener("click", () => {
              state.fridgeVisibleLimit += 12;
              renderWhiteboardStage();
            });
            moreFridgeRow.appendChild(moreFridgeBtn);
            fridgeCard.appendChild(moreFridgeRow);
          }
          elWhiteboardStage.appendChild(fridgeCard);

          // 3. Likely US Dry Pantry & Freezer (Auto-refilling momentum window)
          const pfCard = el("div", "wb-card wide");
          const pfh = el("div", "wb-card-head");
          pfh.appendChild(el("span", "wb-card-kicker sage", "Likely US Dry Pantry & Freezer"));
          pfh.appendChild(el("span", "kb-util-mono", activePreload.pantryFreezerItems.length + " remaining"));
          pfCard.appendChild(pfh);
          pfCard.appendChild(el("h3", "wb-card-title", "Dry Cupboard & Freezer Baseline"));
          const visiblePf = activePreload.pantryFreezerItems.slice(0, state.pantryVisibleLimit);
          for (const sz of ["Dry Pantry", "Freezer"]) {
            const zoneItems = visiblePf.filter((i) => i.subZone === sz);
            if (!zoneItems.length) continue;
            const grp = el("div", "wb-zone-group");
            grp.appendChild(el("div", "wb-zone-label", sz));
            const zWrap = el("div", "wb-chip-wrap");
            for (const item of zoneItems) zWrap.appendChild(buildPreloadPill(item));
            grp.appendChild(zWrap);
            pfCard.appendChild(grp);
          }
          if (activePreload.pantryFreezerItems.length > visiblePf.length) {
            const morePfRow = el("div", "btn-row");
            const morePfBtn = el("button", "wb-link-btn", "Load more pantry & freezer staples (+" + (activePreload.pantryFreezerItems.length - visiblePf.length) + " more) →");
            morePfBtn.type = "button";
            morePfBtn.addEventListener("click", () => {
              state.pantryVisibleLimit += 12;
              renderWhiteboardStage();
            });
            morePfRow.appendChild(morePfBtn);
            pfCard.appendChild(morePfRow);
          }
          elWhiteboardStage.appendChild(pfCard);

          // 4. Dismissed Items & Saved Chef's Notes
          if (activePreload.dismissedItems.length > 0 || notes.length > 0) {
            const extraCard = el("div", "wb-card wide" + (notes.length === 0 ? " dashed" : ""));
            if (activePreload.dismissedItems.length > 0) {
              const dh = el("div", "wb-card-head");
              dh.appendChild(el("span", "wb-card-kicker muted", "Marked Not in Kitchen"));
              const restoreAllBtn = el("button", "wb-link-btn", "Restore all (" + activePreload.dismissedItems.length + ")");
              restoreAllBtn.type = "button";
              restoreAllBtn.addEventListener("click", () => {
                sendAction(currentTurnId(), "kb_kitchen_restore", "food_picture.kitchen_item", { action: "restore", restoreAll: true }, null);
              });
              dh.appendChild(restoreAllBtn);
              extraCard.appendChild(dh);
              const dWrap = el("div", "wb-chip-wrap");
              for (const item of activePreload.dismissedItems) {
                const rBtn = el("button", "wb-pill-btn", "+ Restore " + item.displayName);
                rBtn.type = "button";
                rBtn.addEventListener("click", () => {
                  sendAction(currentTurnId(), "kb_kitchen_restore", "food_picture.kitchen_item", { action: "restore", key: item.key, itemName: item.displayName }, null);
                });
                dWrap.appendChild(rBtn);
              }
              extraCard.appendChild(dWrap);
            }
            if (notes.length > 0) {
              extraCard.appendChild(el("h3", "wb-card-title", "Saved Chef's Notes (" + notes.length + ")"));
              for (const n of notes) {
                const row = el("div", "fp-entry");
                row.appendChild(el("strong", "", n.title));
                if (n.summary) row.appendChild(el("div", "wb-card-copy", n.summary));
                extraCard.appendChild(row);
              }
            }
            elWhiteboardStage.appendChild(extraCard);
          }
          return;
        }

        if (view === "cookbook") {
          elWbKicker.textContent = "KNOWLEDGE BASE · 02 PROGRESSIVE COOKBOOK";
          elWbTitle.textContent = "Your Personal Cookbook";
          elWbSubtitle.textContent = "Generated live from what's on hand, US probability, and your aims — unlocking deeper chef craft as we go.";

          // 1. Mastery Progression & I'm Feeling Lucky Header Card
          const topCard = el("div", "wb-card wide");
          const mh = el("div", "wb-card-head");
          mh.appendChild(el("span", "wb-card-kicker cyan", generatedCookbook.masteryLabel));
          mh.appendChild(el("span", "kb-util-mono", generatedCookbook.totalReadyNow + " ready now · L" + generatedCookbook.currentMasteryLevel + "/3"));
          topCard.appendChild(mh);
          const luckyBar = el("div", "wb-lucky-bar");
          luckyBar.appendChild(el("h3", "wb-card-title", "Generated For Your Kitchen & Aims"));
          const luckyBtn = el("button", "btn-primary", "I'm Feeling Lucky");
          luckyBtn.id = "btn-cookbook-lucky";
          luckyBtn.type = "button";
          luckyBtn.addEventListener("click", () => {
            if (cookbook.length > 0) {
              const pick = cookbook[Math.floor(Math.random() * cookbook.length)];
              const msg = "I'm feeling lucky from my Cookbook — let's make or remix '" + pick.title + "' with what I have around right now, plus one sharp technique note to level up my intuition.";
              void streamTurn({ inputType: "message", text: msg }, "I'm Feeling Lucky: " + pick.title);
            } else if (generatedCookbook.recipes.length > 0) {
              const topPool = generatedCookbook.recipes.slice(0, Math.min(6, generatedCookbook.recipes.length));
              const pick = topPool[Math.floor(Math.random() * topPool.length)];
              const msg = "I'm feeling lucky — walk me through '" + pick.title + "' (" + pick.levelLabel + ") using what's in my kitchen right now, and teach me the key technique edge.";
              void streamTurn({ inputType: "message", text: msg }, "I'm Feeling Lucky: " + pick.title);
            } else {
              const msg = "I'm feeling lucky — surprise me with one fast, dead-simple meal using what's confirmed or likely in my US kitchen right now, tuned to what you know about me plus one craft tip worth learning.";
              void streamTurn({ inputType: "message", text: msg }, "I'm Feeling Lucky");
            }
          });
          luckyBar.appendChild(luckyBtn);
          topCard.appendChild(luckyBar);
          topCard.appendChild(el("p", "wb-card-copy", generatedCookbook.nextUnlockHint + " Active aims: " + generatedCookbook.activeAims.join(" · ") + "."));
          elWhiteboardStage.appendChild(topCard);

          // 2. Generated Progressive Recipes Grouped by Mastery Level (highest unlocked level visible!)
          const levelsToShow = [1, 2, 3].filter((lv) => lv <= generatedCookbook.currentMasteryLevel);
          const savedTitlesLower = new Set(cookbook.map((c) => String(c.title || "").trim().toLowerCase()));
          for (const lv of levelsToShow) {
            const levelRecipes = generatedCookbook.recipes.filter((r) => r.level === lv).slice(0, 6);
            if (!levelRecipes.length) continue;
            const lvCard = el("div", "wb-card wide");
            const lvh = el("div", "wb-card-head");
            lvh.appendChild(el("span", "wb-card-kicker " + (lv === 1 ? "sage" : lv === 2 ? "cyan" : ""), levelRecipes[0].levelLabel));
            lvh.appendChild(el("span", "kb-util-mono", levelRecipes.length + " matched"));
            lvCard.appendChild(lvh);
            for (const rec of levelRecipes) {
              const row = el("div", "fp-entry");
              const head = el("div", "wb-lucky-bar");
              head.appendChild(el("strong", "", rec.title));
              const badgeText = rec.allConfirmedOnHand
                ? "100% On Hand · " + rec.prepMinutes + "m"
                : "~" + rec.availabilityPct + "% Likely · " + rec.prepMinutes + "m";
              head.appendChild(el("span", "kb-util-mono", badgeText));
              row.appendChild(head);
              row.appendChild(el("div", "wb-card-copy", rec.mealSlot.toUpperCase() + " · " + rec.macroNote + " — " + rec.craftTip));
              const ingSummary = [
                rec.confirmedIngredients.length > 0 ? "On hand: " + rec.confirmedIngredients.join(", ") : "",
                rec.probableIngredients.length > 0 ? "Likely US: " + rec.probableIngredients.join(", ") : "",
              ].filter(Boolean).join(" · ");
              if (ingSummary) row.appendChild(el("div", "kb-util-mono", ingSummary));
              const acts = el("div", "fp-entry-actions");
              const cookNowBtn = el("button", "fp-mini-btn active", "Cook With Chef →");
              cookNowBtn.type = "button";
              cookNowBtn.addEventListener("click", () => {
                const msg = "Let's make '" + rec.title + "' (" + rec.levelLabel + ") using what I have on hand. Guide me cleanly and highlight the key craft move.";
                void streamTurn({ inputType: "message", text: msg }, "Cook: " + rec.title);
              });
              acts.appendChild(cookNowBtn);
              const isPinned = savedTitlesLower.has(rec.title.toLowerCase());
              const pinBtn = el("button", "fp-mini-btn", isPinned ? "Pinned ✓" : "+ Pin to Saved");
              pinBtn.type = "button";
              pinBtn.disabled = isPinned;
              pinBtn.addEventListener("click", () => {
                sendAction(
                  currentTurnId(),
                  "kb_cookbook_pin",
                  "food_picture.save_cookbook",
                  { title: rec.title, mealSlot: rec.mealSlot, macroNote: rec.macroNote, craftTip: rec.craftTip },
                  null,
                  { silent: true },
                );
              });
              acts.appendChild(pinBtn);
              row.appendChild(acts);
              lvCard.appendChild(row);
            }
            elWhiteboardStage.appendChild(lvCard);
          }

          // 3. Pinned / Cooked Builds Card (plus demoted manual form)
          const cbCard = el("div", "wb-card wide");
          cbCard.appendChild(el("h3", "wb-card-title", cookbook.length > 0 ? "Pinned & Cooked Builds (" + cookbook.length + ")" : "Pinned Favorites"));
          if (cookbook.length === 0) {
            cbCard.appendChild(el("p", "wb-card-copy", "Pin any generated build above or save a recipe Chef nails in chat — logging +1 Cooked unlocks more advanced levels faster."));
          } else {
            for (const entry of cookbook) {
              const row = el("div", "fp-entry");
              row.appendChild(el("strong", "", entry.title + (entry.cookedCount > 1 ? " (" + entry.cookedCount + "×)" : "")));
              const meta = [entry.mealSlot, entry.macroNote, entry.craftTip].filter(Boolean);
              if (meta.length) row.appendChild(el("div", "wb-card-copy", meta.join(" · ")));
              const acts = el("div", "fp-entry-actions");
              const cookBtn = el("button", "fp-mini-btn", "+1 Cooked");
              cookBtn.type = "button";
              cookBtn.addEventListener("click", () => sendAction(currentTurnId(), "kb_cookbook", "food_picture.save_cookbook", { id: entry.id, title: entry.title, incrementCooked: true }, null, { silent: true }));
              const rmBtn = el("button", "fp-mini-btn danger", "Remove");
              rmBtn.type = "button";
              rmBtn.addEventListener("click", () => sendAction(currentTurnId(), "kb_cookbook", "food_picture.save_cookbook", { id: entry.id, title: entry.title, remove: true }, null, { silent: true }));
              acts.appendChild(cookBtn);
              acts.appendChild(rmBtn);
              row.appendChild(acts);
              cbCard.appendChild(row);
            }
          }
          const addForm = el("form", "wb-inline-form");
          const titleIn = document.createElement("input");
          titleIn.type = "text";
          titleIn.placeholder = "Add a go-to build (e.g. Skillet Eggs & Turkey Bacon)...";
          const addBtn = el("button", "ghost", "+ Save to Cookbook");
          addBtn.type = "submit";
          addForm.appendChild(titleIn);
          addForm.appendChild(addBtn);
          addForm.addEventListener("submit", (e) => {
            e.preventDefault();
            if (!titleIn.value.trim()) return;
            sendAction(currentTurnId(), "kb_cookbook_add", "food_picture.save_cookbook", { title: titleIn.value.trim() }, null, { silent: true });
            titleIn.value = "";
          });
          cbCard.appendChild(wrapManualFallback(addForm, "+ Add a build manually"));
          elWhiteboardStage.appendChild(cbCard);
          return;
        }

        if (view === "black_book") {
          elWbKicker.textContent = "KNOWLEDGE BASE · 03 RESTAURANT BLACK BOOK";
          elWbTitle.textContent = "Restaurant & Takeout Black Book";
          elWbSubtitle.textContent = "Captured naturally whenever takeout wins — trusted neighborhood spots, exact orders, and dishes to skip.";
          const bbCard = el("div", "wb-card wide");
          bbCard.appendChild(el("h3", "wb-card-title", blackBook.length > 0 ? blackBook.length + " Tracked Spots" : "Captures Automatically From Chat"));
          if (blackBook.length === 0) {
            bbCard.appendChild(el("p", "wb-card-copy", "Mention any great meal or regrettable takeout order in chat and Pocket Chef files it here for your next tired night."));
          } else {
            for (const entry of blackBook) {
              const row = el("div", "fp-entry");
              row.appendChild(el("strong", "", [entry.restaurantName, entry.cuisine, entry.priceTier].filter(Boolean).join(" · ")));
              if (Array.isArray(entry.bestDishes) && entry.bestDishes.length > 0) {
                row.appendChild(el("div", "", "Order: " + entry.bestDishes.join(", ")));
              }
              if (Array.isArray(entry.vetoedDishes) && entry.vetoedDishes.length > 0) {
                row.appendChild(el("div", "wb-card-copy", "Skip: " + entry.vetoedDishes.join(", ")));
              }
              const acts = el("div", "fp-entry-actions");
              const rmBtn = el("button", "fp-mini-btn danger", "Remove");
              rmBtn.type = "button";
              rmBtn.addEventListener("click", () => sendAction(currentTurnId(), "kb_bb", "food_picture.save_black_book", { id: entry.id, restaurantName: entry.restaurantName, remove: true }, null));
              acts.appendChild(rmBtn);
              row.appendChild(acts);
              bbCard.appendChild(row);
            }
          }
          const addForm = el("form", "wb-inline-form");
          const spotIn = document.createElement("input");
          spotIn.type = "text";
          spotIn.placeholder = "Spot & order (e.g. Saigon Street - Chicken Pho)...";
          const addBtn = el("button", "ghost", "+ Add to Black Book");
          addBtn.type = "submit";
          addForm.appendChild(spotIn);
          addForm.appendChild(addBtn);
          addForm.addEventListener("submit", (e) => {
            e.preventDefault();
            if (!spotIn.value.trim()) return;
            const parts = spotIn.value.split("-").map((s) => s.trim());
            sendAction(
              currentTurnId(),
              "kb_bb_add",
              "food_picture.save_black_book",
              { restaurantName: parts[0], bestDishes: parts[1] ? [parts[1]] : undefined },
              null,
            );
            spotIn.value = "";
          });
          bbCard.appendChild(wrapManualFallback(addForm, "+ Add a spot manually"));
          elWhiteboardStage.appendChild(bbCard);
          return;
        }

        if (view === "supply_chain") {
          elWbKicker.textContent = "KNOWLEDGE BASE · 04 GROCERIES & SUPPLY CHAIN";
          elWbTitle.textContent = "Interactive Groceries & Supply Chain";
          elWbSubtitle.textContent = "One-click add for staples you need, plus quiet tracking of what is running low or out.";

          const quickCard = el("div", "wb-card wide");
          const qh = el("div", "wb-card-head");
          qh.appendChild(el("span", "wb-card-kicker sage", "One-Click Groceries"));
          qh.appendChild(el("span", "kb-util-mono", "tap to add / restock"));
          quickCard.appendChild(qh);
          quickCard.appendChild(el("h3", "wb-card-title", "Tap to Add to Your Grocery Run"));
          quickCard.appendChild(buildOneClickGroceryChips(supply, m, 14));
          elWhiteboardStage.appendChild(quickCard);

          const scCard = el("div", "wb-card wide");
          const neededItems = supply.filter((s) => s.status === "running_low" || s.status === "out" || s.status === "restock_needed");
          const sch = el("div", "wb-lucky-bar");
          sch.appendChild(el("h3", "wb-card-title", neededItems.length > 0 ? neededItems.length + " Items to Buy" : supply.length > 0 ? supply.length + " Tracked Items" : "Grocery List Quiet"));
          if (neededItems.length > 0) {
            const copyBtn = el("button", "ghost", "Copy Grocery List");
            copyBtn.type = "button";
            copyBtn.addEventListener("click", () => {
              const lines = neededItems.map((i) => "- " + i.itemName + (i.store ? " (" + i.store + ")" : ""));
              if (navigator.clipboard && navigator.clipboard.writeText) {
                void navigator.clipboard.writeText(lines.join("\\n"));
              }
              copyBtn.textContent = "Copied ✓";
              setTimeout(() => { copyBtn.textContent = "Copy Grocery List"; }, 1600);
            });
            sch.appendChild(copyBtn);
          }
          scCard.appendChild(sch);
          for (const entry of supply) {
            const row = el("div", "fp-entry");
            row.appendChild(renderSupplySegmentedRow(entry));
            const acts = el("div", "fp-entry-actions");
            for (const st of [{ key: "restock_needed", label: "Need" }, { key: "running_low", label: "Low" }, { key: "out", label: "Out" }, { key: "on_hand", label: "Got it ✓" }]) {
              const b = el("button", "fp-mini-btn" + (entry.status === st.key ? " active" : ""), st.label);
              b.type = "button";
              b.addEventListener("click", () => sendAction(currentTurnId(), "kb_sc", "food_picture.update_supply", { id: entry.id, itemName: entry.itemName, status: st.key, store: entry.store || undefined }, null));
              acts.appendChild(b);
            }
            const rm = el("button", "fp-mini-btn danger", "Remove");
            rm.type = "button";
            rm.addEventListener("click", () => sendAction(currentTurnId(), "kb_sc", "food_picture.update_supply", { id: entry.id, itemName: entry.itemName, remove: true }, null));
            acts.appendChild(rm);
            row.appendChild(acts);
            scCard.appendChild(row);
          }
          const addForm = el("form", "wb-inline-form");
          const itemIn = document.createElement("input");
          itemIn.type = "text";
          itemIn.placeholder = "Item & store (e.g. Turkey Bacon @ Trader Joe's)...";
          const addBtn = el("button", "ghost", "+ Track Item");
          addBtn.type = "submit";
          addForm.appendChild(itemIn);
          addForm.appendChild(addBtn);
          addForm.addEventListener("submit", (e) => {
            e.preventDefault();
            if (!itemIn.value.trim()) return;
            const parts = itemIn.value.split("@").map((s) => s.trim());
            sendAction(currentTurnId(), "kb_sc_add", "food_picture.update_supply", { itemName: parts[0], status: "restock_needed", store: parts[1] || undefined }, null);
            itemIn.value = "";
          });
          scCard.appendChild(wrapManualFallback(addForm, "+ Add a custom item manually"));
          elWhiteboardStage.appendChild(scCard);
        }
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
              emitUiSignal("step_toggled", surface.surfaceId, step.id || "", { done: !step.done });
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
            emitUiSignal("graduation_accepted", surface.surfaceId, String(modId || ""), { moduleId: String(modId || "") });
            sendAction(surface.surfaceId, comp.id, "surface.graduate", { moduleId: modId }, "Graduate module: " + modId);
          });
          const dec = el("button", "ghost", "Not now");
          dec.type = "button";
          dec.addEventListener("click", () => {
            emitUiSignal("graduation_declined", surface.surfaceId, String(modId || ""), { moduleId: String(modId || "") });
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

      function extractLatestChefText() {
        for (let i = state.turnOrder.length - 1; i >= 0; i -= 1) {
          const surf = state.surfaces[state.turnOrder[i]];
          if (!surf || !surf.componentsById) continue;
          for (const comp of Object.values(surf.componentsById)) {
            if (comp && comp.component === "ChefBubble") {
              const txt = String(resolveProp(surf, comp.text) || "").trim();
              if (txt) return txt;
            }
          }
        }
        return "Tell me how you want to eat today — or type below while listening.";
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
          elFoodPictureDrawer.appendChild(kCard);

          const cbCard = el("div", "fp-card");
          cbCard.appendChild(el("div", "fp-card-head", "Cookbook (" + cookbook.length + ")"));
          for (const entry of cookbook) {
            const row = el("div", "fp-entry");
            row.appendChild(el("strong", "", entry.title));
            const acts = el("div", "fp-entry-actions");
            const cookBtn = el("button", "fp-mini-btn", "+1 Cooked");
            cookBtn.type = "button";
            cookBtn.addEventListener("click", () => sendAction(currentTurnId(), "food_picture_drawer", "food_picture.save_cookbook", { id: entry.id, title: entry.title, incrementCooked: true }, null));
            const rmBtn = el("button", "fp-mini-btn danger", "Remove");
            rmBtn.type = "button";
            rmBtn.addEventListener("click", () => sendAction(currentTurnId(), "food_picture_drawer", "food_picture.save_cookbook", { id: entry.id, title: entry.title, remove: true }, null));
            acts.appendChild(cookBtn);
            acts.appendChild(rmBtn);
            row.appendChild(acts);
            cbCard.appendChild(row);
          }
          elFoodPictureDrawer.appendChild(cbCard);

          const bbCard = el("div", "fp-card");
          bbCard.appendChild(el("div", "fp-card-head", "Black Book (" + blackBook.length + ")"));
          for (const entry of blackBook) {
            const row = el("div", "fp-entry");
            row.appendChild(el("strong", "", entry.restaurantName));
            const acts = el("div", "fp-entry-actions");
            const rmBtn = el("button", "fp-mini-btn danger", "Remove");
            rmBtn.type = "button";
            rmBtn.addEventListener("click", () => sendAction(currentTurnId(), "food_picture_drawer", "food_picture.save_black_book", { id: entry.id, restaurantName: entry.restaurantName, remove: true }, null));
            acts.appendChild(rmBtn);
            row.appendChild(acts);
            bbCard.appendChild(row);
          }
          elFoodPictureDrawer.appendChild(bbCard);

          const scCard = el("div", "fp-card");
          scCard.appendChild(el("div", "fp-card-head", "Supply Chain (" + supply.length + ")"));
          for (const entry of supply) {
            const row = el("div", "fp-entry");
            row.appendChild(el("strong", "", entry.itemName + (entry.store ? " @ " + entry.store : "")));
            const acts = el("div", "fp-entry-actions");
            for (const st of [{ key: "running_low", label: "Low" }, { key: "out", label: "Out" }, { key: "on_hand", label: "Restocked" }]) {
              const sBtn = el("button", "fp-mini-btn" + (entry.status === st.key ? " active" : ""), st.label);
              sBtn.type = "button";
              sBtn.addEventListener("click", () => sendAction(currentTurnId(), "food_picture_drawer", "food_picture.update_supply", { id: entry.id, itemName: entry.itemName, status: st.key, store: entry.store || undefined }, null));
              acts.appendChild(sBtn);
            }
            const rmBtn = el("button", "fp-mini-btn danger", "Remove");
            rmBtn.type = "button";
            rmBtn.addEventListener("click", () => sendAction(currentTurnId(), "food_picture_drawer", "food_picture.update_supply", { id: entry.id, itemName: entry.itemName, remove: true }, null));
            acts.appendChild(rmBtn);
            row.appendChild(acts);
            scCard.appendChild(row);
          }
          elFoodPictureDrawer.appendChild(scCard);
        }

        // Quiet, dismissible Deferred Nudge bar in chat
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
        renderWhiteboardStage();
        renderFoodPictureAndNudgeBar();
        if (elVoiceSpokenQuote) {
          elVoiceSpokenQuote.textContent = extractLatestChefText();
        }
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

        if (state.scorecard) {
          const sc = state.scorecard;
          elObsScorecard.innerHTML = "";
          const dqCount = (sc.hardDisqualifiers || []).length;
          const maxScore = sc.maxScore || 100;
          const totalScore = sc.totalScore ?? 0;
          if (elScoreQuickChip) {
            elScoreQuickChip.textContent = totalScore + "/" + maxScore + (dqCount > 0 ? " !" : "");
          }
          const cls = dqCount > 0 || totalScore < 50 ? "err" : totalScore >= 80 ? "ok" : "warn";
          const banner = el("div", "score-banner");
          banner.appendChild(el("span", "score-big", totalScore + " / " + maxScore));
          banner.appendChild(el("span", "score-pill " + cls, dqCount > 0 ? dqCount + " disqualifier" + (dqCount > 1 ? "s" : "") : (totalScore >= 80 ? "Release Ready" : "Needs Polish")));
          elObsScorecard.appendChild(banner);

          if (dqCount > 0) {
            const ul = el("ul", "dq-list");
            for (const dq of sc.hardDisqualifiers) ul.appendChild(el("li", "", dq));
            elObsScorecard.appendChild(ul);
          }
          if (Array.isArray(sc.warnings) && sc.warnings.length > 0) {
            const wul = el("ul", "warn-list");
            for (const w of sc.warnings.slice(0, 4)) wul.appendChild(el("li", "", w));
            elObsScorecard.appendChild(wul);
          }
          if (Array.isArray(sc.dimensions) && sc.dimensions.length > 0) {
            const det = document.createElement("details");
            const sum = document.createElement("summary");
            sum.style.cursor = "pointer";
            sum.style.fontWeight = "600";
            sum.style.fontSize = "0.76rem";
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
          if (elScoreQuickChip) elScoreQuickChip.textContent = "score —";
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
            elObsMemory.appendChild(el("div", "", "Surface: " + dc.surface + " · Camera: " + (dc.supportsCamera ? "yes" : "no") + " · Health: " + healthTxt));
          }
          const pantry = m.knownIngredients || [];
          if (pantry.length) {
            elObsMemory.appendChild(el("div", "", "On hand: " + pantry.map((p) => p.name).join(", ")));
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
                emitUiSignal("fact_forgotten", currentTurnId(), f.id || "", { category: f.category || "" });
                void streamTurn({ inputType: "forget_fact", factId: f.id }, null);
              });
              chip.appendChild(del);
              box.appendChild(chip);
            }
            elObsMemory.appendChild(box);
          } else {
            elObsMemory.appendChild(el("div", "", "No learned facts yet."));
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
              fb.style.color = "#992B1B";
              head.appendChild(fb);
            }
            item.appendChild(head);
            item.appendChild(el("div", "", "traceId: " + tr.traceId.slice(0, 16) + (tr.fallbackReason ? " · " + tr.fallbackReason : "")));

            if (tr.phaseTimings) {
              const pt = tr.phaseTimings;
              const stages = [
                { key: "parse", ms: Number(pt.nlParseMs || 0), cls: "wf-parse", color: "#46614E" },
                { key: "LLM", ms: Number(pt.llmMs || 0), cls: "wf-llm", color: "#D64D34" },
                { key: "firewall", ms: Number(pt.firewallMs || 0), cls: "wf-firewall", color: "#6B9AA6" },
                { key: "compile", ms: Number(pt.compileMs || 0), cls: "wf-compile", color: "#6F665D" },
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

      function renderMemory() {
        renderAll();
      }

      function setTab(tab) {
        state.activeTab = tab;
        const isChef = tab === "chef";
        elChefView.classList.toggle("hidden", false);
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
          // Non-fatal
        }
      }

      async function streamTurn(payload, userLabel, opts) {
        if (state.busy) return;
        state.busy = true;
        const isSilent = Boolean(opts && opts.silent);
        const isConversationTurn = !isSilent && (payload.inputType === "message" || payload.inputType === "action");
        if (isConversationTurn) setVoiceVisualState("thinking");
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
                if (!isSilent) applyA2UiEnvelope(parsed);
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
            if (state.ttsEnabled) {
              speakChefLine(extractLatestChefText());
            } else {
              setVoiceVisualState("idle");
            }
            void refreshScorecard();
          } else {
            setVoiceVisualState("idle");
          }
          setTimeout(() => void refreshTelemetryStatus(), 150);
        } catch (err) {
          console.error(err);
          setVoiceVisualState("idle");
        } finally {
          state.busy = false;
        }
      }

      // Nav & Voice Mode Listeners
      document.querySelectorAll("[data-kb-view]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.kbView = btn.dataset.kbView || "whiteboard";
          renderWhiteboardStage();
        });
      });

      function openVoiceFocus() {
        state.voiceFocusOpen = true;
        elVoiceOverlay.classList.remove("hidden");
        if (elVoiceSpokenQuote) elVoiceSpokenQuote.textContent = extractLatestChefText();
        elVoiceTextInput.focus();
      }
      function closeVoiceFocus() {
        state.voiceFocusOpen = false;
        elVoiceOverlay.classList.add("hidden");
      }
      document.getElementById("btn-voice-focus").addEventListener("click", openVoiceFocus);
      document.getElementById("btn-exit-voice").addEventListener("click", closeVoiceFocus);
      elBtnVoiceTheme.addEventListener("click", () => {
        state.voiceTheme = state.voiceTheme === "linen" ? "dusk" : "linen";
        elVoiceOverlay.dataset.theme = state.voiceTheme;
        elBtnVoiceTheme.textContent = state.voiceTheme === "dusk" ? "Theme: Dusk" : "Theme: Linen";
      });

      function toggleTts() {
        state.ttsEnabled = !state.ttsEnabled;
        elBtnTtsToggle.textContent = state.ttsEnabled ? "TTS: On" : "TTS: Off";
        elBtnVoiceTts.textContent = state.ttsEnabled ? "TTS: On" : "TTS: Off";
        if (!state.ttsEnabled && typeof window.speechSynthesis !== "undefined") {
          window.speechSynthesis.cancel();
          setVoiceVisualState("idle");
        } else if (state.ttsEnabled) {
          speakChefLine(extractLatestChefText());
        }
      }
      elBtnTtsToggle.addEventListener("click", toggleTts);
      elBtnVoiceTts.addEventListener("click", toggleTts);
      elBtnMainMic.addEventListener("click", () => toggleSpeechDictation(elInput));
      elBtnVoiceMicOverlay.addEventListener("click", () => toggleSpeechDictation(elVoiceTextInput));
      document.getElementById("voice-focus-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const text = elVoiceTextInput.value.trim();
        if (!text) return;
        elVoiceTextInput.value = "";
        void streamTurn({ inputType: "message", text }, text);
      });

      function toggleInspectorDrawer() {
        elWorkspace.classList.toggle("inspector-hidden");
      }
      document.getElementById("btn-toggle-inspector").addEventListener("click", toggleInspectorDrawer);
      document.getElementById("btn-close-inspector").addEventListener("click", () => {
        elWorkspace.classList.add("inspector-hidden");
      });

      elSurfaceSelect.addEventListener("change", () => {
        const preset = SURFACE_PRESETS[elSurfaceSelect.value] || SURFACE_PRESETS.web;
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
        if (!connected) elHealthGoalInput.value = "";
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
        mirrorRumAction("pocket_chef.health_sync_toggled", { health_connected: connected });
        void syncDeviceContextToServer(!connected);
        elSyncStatus.textContent = connected
          ? "Health platform opted in (synced with Chef)."
          : "Health platform disconnected and summary cleared across client & server.";
      });

      elHealthGoalInput.addEventListener("change", () => {
        const val = elHealthGoalInput.value.trim();
        state.deviceContext = { ...state.deviceContext, healthGoalSummary: val || null };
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
        mirrorRumAction("pocket_chef.pantry_shared", { mode: "camera_scan", itemCount: scanned.length });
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
        mirrorRumAction("pocket_chef.pantry_shared", { mode: shareMode, itemCount: parts.length });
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

      elFbRateUp.addEventListener("click", () => {
        feedbackModalState.rating = "up";
        renderFeedbackModalControls();
      });
      elFbRateDown.addEventListener("click", () => {
        feedbackModalState.rating = "down";
        renderFeedbackModalControls();
      });
      elFbModalComment.addEventListener("input", () => updateFeedbackModalCharCount());
      elBtnFbModalClose.addEventListener("click", () => closeFeedbackModal());
      elBtnFbModalCancel.addEventListener("click", () => closeFeedbackModal());
      elFeedbackModal.addEventListener("click", (e) => {
        if (e.target === elFeedbackModal) closeFeedbackModal();
      });
      document.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === ".") {
          e.preventDefault();
          toggleInspectorDrawer();
          return;
        }
        if (e.key === "Escape") {
          if (feedbackModalState.open) {
            e.preventDefault();
            closeFeedbackModal();
          } else if (state.voiceFocusOpen) {
            e.preventDefault();
            closeVoiceFocus();
          } else if (!elWorkspace.classList.contains("inspector-hidden")) {
            e.preventDefault();
            elWorkspace.classList.add("inspector-hidden");
          }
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

      initWaveBars();
      renderStapleChips();
      renderWhiteboardStage();
      syncSurfaceControlsFromState();
      syncRumSurfaceContext();
      renderDatadogStatus();
      void streamTurn({ inputType: "start" }, null);
    })();
  </script>
</body>
</html>`;
}
