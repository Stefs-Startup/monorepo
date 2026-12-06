import {
  scrubSecrets,
  type FeedbackContext,
  type FeedbackSubmission,
  type ModelAuthMode,
  type ModelConfig,
  type ModelProvider,
} from "@cmp/exp-feedback-core";
import { captureFeedbackContext, ConsoleErrorRing } from "./context.js";

export const WIDGET_TAG_NAME = "exp-feedback-widget";
export const CMP_WIDGET_TAG_NAME = "cmp-feedback";
export const DEFAULT_MODEL_PROVIDER: ModelProvider = "gemini";
export const DEFAULT_MODEL_NAME = "gemini-3.8-flash";
const CHAT_STORAGE_KEY = "cmp_feedback_chat_v1";
const OPEN_STORAGE_KEY = "cmp_feedback_open_v1";
const DEV_MODE_STORAGE_KEY = "cmp_feedback_dev_mode_v1";

interface FeatureManifestMeta {
  featureId: string;
  label: string;
  description?: string;
  selector?: string;
  customizability?: {
    level?: string;
    allowSimulatedData?: boolean;
    guardrails?: string[];
    suggestedPrompts?: string[];
  };
}

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
}

interface JobMetrics {
  llmDurationMs?: number;
  buildDurationMs?: number;
  totalDurationMs?: number;
  promptTokens?: number;
  thoughtsTokens?: number;
  outputTokens?: number;
}

interface ArtifactBubbleData {
  id: string;
  jobId?: string;
  reasoning?: string;
  changedFiles?: string[];
  healed?: boolean;
  diff?: string;
  metrics?: JobMetrics;
  status?: string;
  branchName?: string;
}

interface AnalysisBubbleData {
  analysisId: string;
  featureId: string;
  featureLabel?: string;
  userPrompt: string;
  sentiment: { polarity: string; score?: number; summary: string; signals?: string[] };
  category: string;
  severity: string;
  retentionInsight: { problem: string; stickinessStrategy: string; expectedImpact?: string };
  reply: string;
  synthesizedPrompt: string;
  bugReportDraft: { title: string; summary: string; stepsOrContext?: string; recommendedFix?: string };
  reportedId?: string;
}

interface StoredTurn extends ChatMessage {
  isError?: boolean;
  retryPrompt?: string;
  failedSteps?: JobStep[];
  artifact?: ArtifactBubbleData;
  analysis?: AnalysisBubbleData;
}

interface JobStep {
  label: string;
  status: "pending" | "running" | "done" | "failed";
  durationMs?: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const WIDGET_STYLES = `
:host {
  all: initial;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  color: #0f172a;
}
.preview-bar {
  position: fixed;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147482999;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  background: #0f172a;
  color: #ffffff;
  font-size: 12px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.28);
  border: 1px solid #334155;
  max-width: 94vw;
}
.preview-bar[hidden] { display: none; }
.preview-bar strong { color: #93c5fd; }
.bar-btn {
  min-height: 28px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid #475569;
  background: #1e293b;
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.bar-btn:hover { background: #334155; }
.bar-btn-accept { background: #1d4ed8; border-color: #3b82f6; }
.bar-btn-accept:hover { background: #1e40af; }
.pill-wrap {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 2147483000;
}
.pill {
  min-width: 44px;
  min-height: 44px;
  padding: 10px 18px;
  border: 2px solid transparent;
  border-radius: 999px;
  background: #1d4ed8;
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.22);
}
.pill:hover { background: #1e40af; }
.pill:focus-visible, .btn:focus-visible, .mini-btn:focus-visible, .bar-btn:focus-visible, input:focus-visible, textarea:focus-visible {
  outline: 3px solid #1d4ed8;
  outline-offset: 2px;
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483001;
  background: transparent;
  pointer-events: none;
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  padding: 20px;
}
.backdrop[hidden] { display: none; }
.dialog {
  pointer-events: auto;
  width: 100%;
  max-width: 440px;
  height: min(640px, 86vh);
  display: flex;
  flex-direction: column;
  background: #ffffff;
  color: #0f172a;
  border-radius: 14px;
  border: 1px solid #cbd5e1;
  box-shadow: 0 20px 48px rgba(15, 23, 42, 0.22);
  overflow: hidden;
}
.dev-only { display: none; }
.dialog[data-dev-mode="true"] .dev-only,
.preview-bar[data-dev-mode="true"] .dev-only { display: inline-flex; }
.dialog[data-dev-mode="true"] .dev-only-block { display: block; }
.dev-only-block { display: none; }
.fence-select {
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  color: #1e293b;
  background: #e2e8f0;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 2px 6px;
  margin-top: 3px;
}
.fence-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 3px; }
.pick-btn {
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  color: #1d4ed8;
  background: #eff6ff;
  border: 1px solid #93c5fd;
  border-radius: 6px;
  padding: 2px 8px;
  cursor: pointer;
}
.pick-btn.is-picking { background: #1d4ed8; color: #ffffff; border-color: #1d4ed8; }
.fence-desc { font-size: 11px; color: #475569; padding: 6px 14px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
.chips-row { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 14px; background: #f8fafc; border-top: 1px solid #e2e8f0; }
.chips-row[hidden] { display: none; }
.chip {
  font: inherit;
  font-size: 11px;
  color: #1e293b;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 999px;
  padding: 4px 10px;
  cursor: pointer;
  text-align: left;
}
.chip:hover { border-color: #1d4ed8; background: #eff6ff; }
.highlight-box {
  position: fixed;
  z-index: 2147482998;
  pointer-events: none;
  border: 2px solid #2563eb;
  background: rgba(37, 99, 235, 0.1);
  border-radius: 8px;
  transition: all 80ms ease-out;
}
.highlight-box[hidden] { display: none; }
.highlight-tag {
  position: absolute;
  top: -22px;
  left: 0;
  padding: 2px 8px;
  border-radius: 6px;
  background: #1d4ed8;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px;
  background: #f8fafc;
  border-bottom: 1px solid #e2e8f0;
}
.title { margin: 0; font-size: 16px; font-weight: 700; color: #0f172a; }
.subtitle { font-size: 11px; color: #475569; margin-top: 2px; }
.header-actions { display: flex; align-items: center; gap: 6px; }
.settings {
  padding: 12px 16px;
  background: #f1f5f9;
  border-bottom: 1px solid #cbd5e1;
  font-size: 13px;
}
.settings[hidden] { display: none; }
.settings-meta { font-size: 12px; color: #334155; margin-bottom: 8px; }
.checkbox-row { display: flex; align-items: center; gap: 8px; font-weight: 600; cursor: pointer; min-height: 32px; }
.field { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.field[hidden] { display: none; }
.field label { font-size: 12px; font-weight: 600; color: #0f172a; }
input[type="password"], textarea {
  font: inherit;
  font-size: 14px;
  color: #0f172a;
  background: #ffffff;
  border: 1px solid #64748b;
  border-radius: 8px;
  padding: 8px 10px;
}
.messages {
  flex: 1;
  overflow-y: auto;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: #ffffff;
}
.msg {
  max-width: 92%;
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 13px;
  line-height: 1.45;
  word-break: break-word;
}
.msg-user {
  align-self: flex-end;
  background: #1d4ed8;
  color: #ffffff;
  border-bottom-right-radius: 4px;
}
.msg-assistant {
  align-self: flex-start;
  background: #f1f5f9;
  color: #0f172a;
  border: 1px solid #cbd5e1;
  border-bottom-left-radius: 4px;
}
.msg-error {
  background: #fef2f2;
  color: #991b1b;
  border-color: #fecaca;
}
.steps { margin: 6px 0 0; padding: 0; list-style: none; font-size: 12px; color: #334155; }
.steps li { display: flex; justify-content: space-between; gap: 8px; padding: 2px 0; }
.step-done { color: #166534; font-weight: 600; }
.step-running { color: #1d4ed8; font-weight: 600; }
.step-failed { color: #991b1b; font-weight: 600; }
.reasoning { margin-top: 8px; font-size: 12px; color: #334155; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px 8px; }
.reasoning summary { cursor: pointer; font-weight: 600; color: #0f172a; }
.sent-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 6px; }
.sent-badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
.sent-frustrated { background: #fee2e2; color: #991b1b; }
.sent-confused { background: #fef3c7; color: #92400e; }
.sent-positive { background: #dcfce7; color: #166534; }
.sent-neutral { background: #e2e8f0; color: #1e293b; }
.retention-card { margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: #ffffff; border: 1px solid #bfdbfe; border-left: 3px solid #1d4ed8; font-size: 12px; color: #1e293b; }
.files-line { margin-top: 6px; font-size: 11px; color: #475569; }
.actions-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.mini-btn {
  min-height: 32px;
  padding: 5px 10px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid #64748b;
  background: #ffffff;
  color: #0f172a;
}
.mini-btn-primary { background: #1d4ed8; color: #ffffff; border-color: #1d4ed8; }
.mini-btn-primary:hover { background: #1e40af; }
.mini-btn-accept { background: #166534; color: #ffffff; border-color: #166534; }
.mini-btn-danger { color: #991b1b; border-color: #ef4444; }
.mini-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.diff-box {
  margin: 8px 0 0;
  padding: 8px;
  border-radius: 8px;
  background: #0f172a;
  color: #e2e8f0;
  font-size: 11px;
  line-height: 1.4;
  max-height: 200px;
  overflow: auto;
  white-space: pre;
}
.status-note { margin-top: 6px; font-size: 12px; font-weight: 600; color: #166534; }
.composer {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 12px 14px;
  background: #f8fafc;
  border-top: 1px solid #e2e8f0;
}
.composer textarea {
  flex: 1;
  min-height: 44px;
  max-height: 120px;
  resize: none;
}
.btn {
  min-width: 44px;
  min-height: 44px;
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.btn-secondary { background: #ffffff; color: #0f172a; border: 1px solid #64748b; }
.btn-primary { background: #1d4ed8; color: #ffffff; border: 1px solid #1d4ed8; }
.btn-primary:hover { background: #1e40af; }
.btn-primary:disabled { opacity: 0.6; cursor: not-allowed; }
`;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined"
    ? HTMLElement
    : (class {} as unknown as typeof HTMLElement);

export class ExpFeedbackWidget extends BaseHTMLElement {
  static get observedAttributes(): string[] {
    return ["endpoint", "feature-id", "trigger", "mode", "provider", "model", "label"];
  }

  private readonly shadow: ShadowRoot | null = null;
  private readonly errorRing = new ConsoleErrorRing();
  private readonly externalTriggerCleanups: Array<() => void> = [];
  private selectorTriggerCleanups: Array<() => void> = [];
  private readonly history: StoredTurn[] = [];
  private restoreConsole: (() => void) | null = null;
  private isOpen = false;
  private lastFocused: HTMLElement | null = null;
  private activeContext: FeedbackContext | null = null;
  private activeArtifactId: string | null = null;
  private selectedFeatureId: string | null = null;
  private devMode = false;
  private features: FeatureManifestMeta[] = [];
  private pickCleanup: (() => void) | null = null;
  private highlightTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    super();
    if (typeof this.attachShadow === "function") {
      this.shadow = this.attachShadow({ mode: "open" });
      this.render();
    }
  }

  connectedCallback(): void {
    this.installConsoleCapture();
    this.bindSelectorTriggers();
    this.syncAttributesToForm();
    this.restoreDevMode();
    this.restoreSessionHistory();
    void this.syncFeatures();
    void this.syncActivePreviewBar();
    try {
      if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(OPEN_STORAGE_KEY) === "1") {
        this.open();
      }
    } catch {
      // Ignore storage access errors
    }
  }

  disconnectedCallback(): void {
    this.stopPickMode();
    if (this.highlightTimer) {
      clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
    this.restoreConsole?.();
    this.restoreConsole = null;
    this.clearSelectorTriggers();
    for (const cleanup of this.externalTriggerCleanups.splice(0)) {
      cleanup();
    }
  }

  attributeChangedCallback(name: string): void {
    if (name === "trigger") {
      this.bindSelectorTriggers();
    } else {
      this.syncAttributesToForm();
    }
  }

  get endpoint(): string {
    return this.getAttribute?.("endpoint") || "/__feedback/submit";
  }

  get jobsEndpoint(): string {
    return this.endpoint.endsWith("/submit")
      ? `${this.endpoint.slice(0, -"/submit".length)}/jobs`
      : "/__feedback/jobs";
  }

  get feedbackBasePath(): string {
    const idx = this.endpoint.indexOf("/__feedback");
    if (idx >= 0) {
      return `${this.endpoint.slice(0, idx)}/__feedback`;
    }
    return "/__feedback";
  }

  get featureId(): string {
    return this.getAttribute?.("feature-id") || "default";
  }

  get consoleErrors() {
    return this.errorRing.entries();
  }

  attachTrigger(el: HTMLElement): () => void {
    const handler = (ev: Event) => {
      ev.preventDefault();
      this.open(el);
    };
    el.addEventListener("click", handler);
    const cleanup = () => el.removeEventListener("click", handler);
    this.externalTriggerCleanups.push(cleanup);
    return cleanup;
  }

  open(triggerTarget?: HTMLElement | null): void {
    if (!this.shadow) {
      return;
    }
    this.lastFocused =
      triggerTarget ||
      (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);

    const route =
      typeof window !== "undefined" && window.location
        ? `${window.location.pathname}${window.location.search}${window.location.hash}`
        : "/";
    const viewport =
      typeof window !== "undefined"
        ? { width: window.innerWidth, height: window.innerHeight }
        : undefined;

    this.activeContext = captureFeedbackContext({
      target: triggerTarget || this.lastFocused || this,
      fallbackFeatureId: this.featureId,
      route,
      consoleErrors: this.errorRing.entries(),
      viewport,
    });

    this.isOpen = true;
    const backdrop = this.shadow.getElementById("efw-backdrop");
    if (backdrop) {
      backdrop.hidden = false;
    }
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(OPEN_STORAGE_KEY, "1");
      }
    } catch {
      // Ignore storage errors
    }
    this.updateContextSummary();
    const promptEl = this.shadow.getElementById("efw-prompt") as HTMLTextAreaElement | null;
    promptEl?.focus();
  }

  close(): void {
    if (!this.shadow) {
      return;
    }
    this.isOpen = false;
    const backdrop = this.shadow.getElementById("efw-backdrop");
    if (backdrop) {
      backdrop.hidden = true;
    }
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem(OPEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
    const apiKeyInput = this.shadow.getElementById("efw-apikey") as HTMLInputElement | null;
    if (apiKeyInput) {
      apiKeyInput.value = "";
    }
    this.lastFocused?.focus?.();
  }

  private render(): void {
    if (!this.shadow) {
      return;
    }
    const label = escapeHtml(this.getAttribute?.("label") || "Refine Feature");
    const activeModel = escapeHtml(this.getAttribute?.("model") || DEFAULT_MODEL_NAME);

    this.shadow.innerHTML = `
      <style>${WIDGET_STYLES}</style>
      <div id="efw-highlight-box" class="highlight-box" hidden>
        <span id="efw-highlight-tag" class="highlight-tag"></span>
      </div>
      <div id="efw-preview-bar" class="preview-bar" hidden>
        <span id="efw-preview-bar-label">Showing Live Prototype</span>
        <button id="efw-bar-chat" type="button" class="bar-btn">Keep Iterating</button>
        <button id="efw-bar-accept" type="button" class="bar-btn bar-btn-accept dev-only">Accept to Branch</button>
        <button id="efw-bar-revert" type="button" class="bar-btn">Reset to Original</button>
      </div>
      <div class="pill-wrap">
        <slot name="trigger">
          <button id="efw-default-trigger" part="trigger-pill" type="button" class="pill" aria-haspopup="dialog">
            ${label}
          </button>
        </slot>
      </div>
      <div id="efw-backdrop" class="backdrop" hidden>
        <div id="efw-dialog" class="dialog" role="dialog" aria-modal="false" aria-labelledby="efw-title">
          <div class="header">
            <div>
              <h2 id="efw-title" class="title">${label}</h2>
              <div id="efw-meta" class="fence-row">
                <select id="efw-feature-select" class="fence-select" aria-label="Fenced feature area">
                  <option value="${escapeHtml(this.featureId)}">${escapeHtml(this.featureId)}</option>
                </select>
                <button id="efw-pick-fence" type="button" class="pick-btn" title="Click a region on the page to target it">&#127919; Pick Area</button>
              </div>
            </div>
            <div class="header-actions">
              <button id="efw-clear-chat" type="button" class="btn btn-secondary" aria-label="Clear chat history">Clear</button>
              <button id="efw-settings-toggle" type="button" class="btn btn-secondary" aria-expanded="false" aria-controls="efw-settings" aria-label="Settings">&#9881;</button>
              <button id="efw-close" type="button" class="btn btn-secondary" aria-label="Close refinement chat">Close</button>
            </div>
          </div>

          <div id="efw-fence-desc" class="fence-desc" hidden></div>

          <div id="efw-settings" class="settings" hidden>
            <div id="efw-model-badge" class="settings-meta">Pre-configured model: <strong>${activeModel}</strong></div>
            <label class="checkbox-row" for="efw-dev-mode-toggle">
              <input id="efw-dev-mode-toggle" type="checkbox" />
              <span>Developer mode (diffs &amp; git branches)</span>
            </label>
            <label class="checkbox-row" for="efw-byok-toggle">
              <input id="efw-byok-toggle" type="checkbox" />
              <span>Use my own Gemini API key (BYOK)</span>
            </label>
            <div id="efw-apikey-wrap" class="field" hidden>
              <label for="efw-apikey">Gemini API Key (in-memory only)</label>
              <input id="efw-apikey" name="apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="AIza..." />
            </div>
          </div>

          <div id="efw-messages" class="messages" role="log" aria-live="polite" aria-label="Refinement conversation">
            <div class="msg msg-assistant">
              Tell me what feels frustrating, missing, or could make this feature awesome. I'll research the approach and let you build a live interactive prototype right here or file a detailed report.
            </div>
          </div>

          <div id="efw-chips" class="chips-row" hidden></div>

          <form id="efw-form" class="composer">
            <textarea id="efw-prompt" name="prompt" required placeholder="Describe an idea, friction, or new capability (Enter to send)..."></textarea>
            <button id="efw-submit" type="submit" class="btn btn-primary">Send</button>
          </form>
        </div>
      </div>
    `;

    const slot = this.shadow.querySelector('slot[name="trigger"]') as HTMLSlotElement | null;
    slot?.addEventListener("click", (ev) => {
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      this.open(target);
    });

    const settingsBtn = this.shadow.getElementById("efw-settings-toggle");
    const settingsPanel = this.shadow.getElementById("efw-settings");
    const devModeToggle = this.shadow.getElementById("efw-dev-mode-toggle") as HTMLInputElement | null;
    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const featureSelect = this.shadow.getElementById("efw-feature-select") as HTMLSelectElement | null;
    const clearBtn = this.shadow.getElementById("efw-clear-chat");
    const closeBtn = this.shadow.getElementById("efw-close");
    const dialog = this.shadow.getElementById("efw-dialog");
    const form = this.shadow.getElementById("efw-form") as HTMLFormElement | null;
    const promptEl = this.shadow.getElementById("efw-prompt") as HTMLTextAreaElement | null;

    this.shadow.getElementById("efw-bar-chat")?.addEventListener("click", () => this.open());
    this.shadow.getElementById("efw-bar-revert")?.addEventListener("click", () => void this.revertPreviewInPlace());
    this.shadow.getElementById("efw-bar-accept")?.addEventListener("click", () => {
      if (this.activeArtifactId) {
        void this.mutateArtifactStatus(this.activeArtifactId, "accept");
      }
    });

    featureSelect?.addEventListener("change", () => {
      this.selectedFeatureId = featureSelect.value || this.featureId;
      this.renderSelectedFeatureMeta();
      this.flashFeatureHighlight(this.selectedFeatureId);
    });

    this.shadow.getElementById("efw-pick-fence")?.addEventListener("click", () => {
      if (this.pickCleanup) {
        this.stopPickMode();
      } else {
        this.startPickMode();
      }
    });

    devModeToggle?.addEventListener("change", () => {
      this.setDevMode(Boolean(devModeToggle.checked));
    });

    clearBtn?.addEventListener("click", () => this.clearChatHistory());
    settingsBtn?.addEventListener("click", () => {
      if (!settingsPanel) return;
      const nextHidden = !settingsPanel.hidden;
      settingsPanel.hidden = nextHidden;
      settingsBtn.setAttribute("aria-expanded", String(!nextHidden));
    });

    byokToggle?.addEventListener("change", () => this.toggleByokVisibility());
    closeBtn?.addEventListener("click", () => this.close());

    dialog?.addEventListener("keydown", (ev) => this.handleDialogKeydown(ev));
    promptEl?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        void this.handleSubmit();
      }
    });
    form?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      void this.handleSubmit();
    });
  }

  private handleDialogKeydown(ev: KeyboardEvent): void {
    if (!this.isOpen || !this.shadow) {
      return;
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      this.close();
      return;
    }
    if (ev.key === "Tab") {
      const dialog = this.shadow.getElementById("efw-dialog");
      if (!dialog) {
        return;
      }
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => !el.closest("[hidden]"));
      if (focusables.length === 0) {
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = this.shadow.activeElement as HTMLElement | null;
      if (ev.shiftKey && active === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && active === last) {
        ev.preventDefault();
        first.focus();
      }
    }
  }

  private toggleByokVisibility(): void {
    if (!this.shadow) {
      return;
    }
    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const wrap = this.shadow.getElementById("efw-apikey-wrap");
    const apiKeyInput = this.shadow.getElementById("efw-apikey") as HTMLInputElement | null;
    const enabled = Boolean(byokToggle?.checked);
    if (wrap) {
      wrap.hidden = !enabled;
    }
    if (!enabled && apiKeyInput) {
      apiKeyInput.value = "";
    }
  }

  private syncAttributesToForm(): void {
    if (!this.shadow) {
      return;
    }
    const mode = this.getAttribute?.("mode");
    const model = this.getAttribute?.("model") || DEFAULT_MODEL_NAME;
    const label = this.getAttribute?.("label");

    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const badgeEl = this.shadow.getElementById("efw-model-badge");
    const triggerEl = this.shadow.getElementById("efw-default-trigger");
    const titleEl = this.shadow.getElementById("efw-title");

    if (byokToggle && mode) {
      byokToggle.checked = mode === "byok";
    }
    if (badgeEl) {
      badgeEl.innerHTML = `Pre-configured model: <strong>${escapeHtml(model)}</strong>`;
    }
    if (label && triggerEl) {
      triggerEl.textContent = label;
    }
    if (label && titleEl) {
      titleEl.textContent = label;
    }
    this.toggleByokVisibility();
  }

  private setDevMode(enabled: boolean): void {
    this.devMode = enabled;
    const dialog = this.shadow?.getElementById("efw-dialog");
    const bar = this.shadow?.getElementById("efw-preview-bar");
    const toggle = this.shadow?.getElementById("efw-dev-mode-toggle") as HTMLInputElement | null;
    if (dialog) dialog.setAttribute("data-dev-mode", String(enabled));
    if (bar) bar.setAttribute("data-dev-mode", String(enabled));
    if (toggle) toggle.checked = enabled;
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(DEV_MODE_STORAGE_KEY, enabled ? "1" : "0");
      }
    } catch {
      // Ignore storage errors
    }
  }

  private restoreDevMode(): void {
    try {
      const saved = typeof localStorage !== "undefined" ? localStorage.getItem(DEV_MODE_STORAGE_KEY) : null;
      this.setDevMode(saved === "1");
    } catch {
      this.setDevMode(false);
    }
  }

  private updateContextSummary(): void {
    if (!this.shadow || !this.activeContext) {
      return;
    }
    const select = this.shadow.getElementById("efw-feature-select") as HTMLSelectElement | null;
    const targetFeature = this.selectedFeatureId || this.activeContext.featureId || this.featureId;
    if (select && Array.from(select.options).some((o) => o.value === targetFeature)) {
      select.value = targetFeature;
    }
    this.renderSelectedFeatureMeta();
  }

  private getEffectiveElementRect(el: Element): DOMRect | null {
    const direct = el.getBoundingClientRect();
    if (direct.width > 0 && direct.height > 0) {
      return direct;
    }
    // Support wrapper elements with `display: contents`
    const first = el.firstElementChild;
    return first ? first.getBoundingClientRect() : null;
  }

  private highlightFeatureElement(featureId: string, el?: Element | null): void {
    if (!this.shadow || typeof document === "undefined") return;
    const box = this.shadow.getElementById("efw-highlight-box");
    const tag = this.shadow.getElementById("efw-highlight-tag");
    if (!box || !tag) return;
    const target = el || document.querySelector(`[data-feature-id="${featureId}"]`);
    if (!target) {
      box.hidden = true;
      return;
    }
    const rect = this.getEffectiveElementRect(target);
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      box.hidden = true;
      return;
    }
    const meta = this.features.find((f) => f.featureId === featureId);
    box.style.left = `${Math.max(2, rect.left)}px`;
    box.style.top = `${Math.max(2, rect.top)}px`;
    box.style.width = `${Math.max(20, rect.width)}px`;
    box.style.height = `${Math.max(20, rect.height)}px`;
    tag.textContent = meta ? `${meta.label} (${featureId})` : featureId;
    box.hidden = false;
  }

  private flashFeatureHighlight(featureId: string): void {
    this.highlightFeatureElement(featureId);
    if (this.highlightTimer) clearTimeout(this.highlightTimer);
    this.highlightTimer = setTimeout(() => {
      if (!this.pickCleanup && this.shadow) {
        const box = this.shadow.getElementById("efw-highlight-box");
        if (box) box.hidden = true;
      }
    }, 1200);
  }

  private resolveFeatureAtPoint(clientX: number, clientY: number, rawTarget: EventTarget | null): { featureId: string; el: Element } | null {
    if (rawTarget instanceof Element) {
      const closest = rawTarget.closest("[data-feature-id]");
      const fid = closest?.getAttribute("data-feature-id");
      if (closest && fid) {
        return { featureId: fid, el: closest };
      }
    }
    if (typeof document !== "undefined") {
      const candidates = Array.from(document.querySelectorAll("[data-feature-id]"));
      for (let i = candidates.length - 1; i >= 0; i -= 1) {
        const el = candidates[i];
        const fid = el.getAttribute("data-feature-id");
        if (!fid) continue;
        const rect = this.getEffectiveElementRect(el);
        if (rect && clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
          return { featureId: fid, el };
        }
      }
    }
    return null;
  }

  private startPickMode(): void {
    if (!this.shadow || typeof document === "undefined") return;
    this.stopPickMode();
    const pickBtn = this.shadow.getElementById("efw-pick-fence");
    if (pickBtn) {
      pickBtn.classList.add("is-picking");
      pickBtn.textContent = "Click a page area...";
    }

    const onMove = (ev: MouseEvent) => {
      const path = ev.composedPath?.() ?? [];
      if (path.includes(this)) return;
      const match = this.resolveFeatureAtPoint(ev.clientX, ev.clientY, ev.target);
      if (match) {
        this.highlightFeatureElement(match.featureId, match.el);
      }
    };

    const onClick = (ev: MouseEvent) => {
      const path = ev.composedPath?.() ?? [];
      if (path.includes(this)) return;
      const match = this.resolveFeatureAtPoint(ev.clientX, ev.clientY, ev.target);
      ev.preventDefault();
      ev.stopPropagation();
      this.stopPickMode();
      if (match) {
        this.selectedFeatureId = match.featureId;
        const select = this.shadow?.getElementById("efw-feature-select") as HTMLSelectElement | null;
        if (select) {
          if (!Array.from(select.options).some((o) => o.value === match.featureId)) {
            const opt = document.createElement("option");
            opt.value = match.featureId;
            opt.textContent = match.featureId;
            select.appendChild(opt);
          }
          select.value = match.featureId;
        }
        this.activeContext = captureFeedbackContext({
          target: ev.target instanceof HTMLElement ? ev.target : (match.el as HTMLElement),
          fallbackFeatureId: match.featureId,
          route: typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/",
          consoleErrors: this.errorRing.entries(),
        });
        this.renderSelectedFeatureMeta();
        this.flashFeatureHighlight(match.featureId);
      }
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        this.stopPickMode();
      }
    };

    document.addEventListener("mousemove", onMove, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    this.pickCleanup = () => {
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }

  private stopPickMode(): void {
    this.pickCleanup?.();
    this.pickCleanup = null;
    if (!this.shadow) return;
    const pickBtn = this.shadow.getElementById("efw-pick-fence");
    if (pickBtn) {
      pickBtn.classList.remove("is-picking");
      pickBtn.innerHTML = "&#127919; Pick Area";
    }
    const box = this.shadow.getElementById("efw-highlight-box");
    if (box) box.hidden = true;
  }

  private renderSelectedFeatureMeta(): void {
    if (!this.shadow) return;
    const activeId = this.selectedFeatureId || this.activeContext?.featureId || this.featureId;
    const meta = this.features.find((f) => f.featureId === activeId);
    const descEl = this.shadow.getElementById("efw-fence-desc");
    const chipsEl = this.shadow.getElementById("efw-chips");
    if (descEl) {
      if (meta?.description) {
        const level = meta.customizability?.level === "full_prototype" ? "Full Prototype + Demo Data" : (meta.customizability?.level || "Scoped");
        descEl.textContent = `${meta.description} (${level})`;
        descEl.hidden = false;
      } else {
        descEl.hidden = true;
      }
    }
    if (chipsEl) {
      chipsEl.innerHTML = "";
      const prompts = meta?.customizability?.suggestedPrompts ?? [];
      for (const p of prompts.slice(0, 2)) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip";
        btn.textContent = p;
        btn.addEventListener("click", () => {
          const promptInput = this.shadow?.getElementById("efw-prompt") as HTMLTextAreaElement | null;
          if (promptInput) {
            promptInput.value = p;
            promptInput.focus();
          }
        });
        chipsEl.appendChild(btn);
      }
      chipsEl.hidden = prompts.length === 0;
    }
  }

  private async syncFeatures(): Promise<void> {
    if (!this.shadow || typeof fetch !== "function") return;
    const found: FeatureManifestMeta[] = [];
    try {
      const res = await fetch(`${this.feedbackBasePath}/features`);
      if (res.ok) {
        const data = (await res.json()) as { features?: FeatureManifestMeta[] };
        if (Array.isArray(data.features)) {
          found.push(...data.features);
        }
      }
    } catch {
      // Fall back to DOM discovery below
    }
    if (found.length === 0 && typeof document !== "undefined") {
      const seen = new Set<string>();
      for (const el of Array.from(document.querySelectorAll("[data-feature-id]"))) {
        const fid = el.getAttribute("data-feature-id");
        if (fid && !seen.has(fid)) {
          seen.add(fid);
          found.push({ featureId: fid, label: fid });
        }
      }
    }
    if (found.length > 0) {
      this.features = found;
      const select = this.shadow.getElementById("efw-feature-select") as HTMLSelectElement | null;
      if (select) {
        const current = this.selectedFeatureId || this.activeContext?.featureId || this.featureId;
        select.innerHTML = "";
        for (const f of found) {
          const opt = document.createElement("option");
          opt.value = f.featureId;
          opt.textContent = f.label;
          select.appendChild(opt);
        }
        if (Array.from(select.options).some((o) => o.value === current)) {
          select.value = current;
        }
      }
      this.renderSelectedFeatureMeta();
    }
  }

  private saveSessionHistory(): void {
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(this.history.slice(-12)));
      }
    } catch {
      // Ignore storage errors
    }
  }

  private restoreSessionHistory(): void {
    try {
      if (typeof sessionStorage === "undefined") return;
      const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as StoredTurn[];
      if (!Array.isArray(parsed)) return;
      for (const turn of parsed) {
        if (!turn || typeof turn.text !== "string") continue;
        const cleanTurn: StoredTurn = {
          role: turn.role === "assistant" ? "assistant" : "user",
          text: scrubSecrets(turn.text),
          ...(turn.isError ? { isError: true } : {}),
          ...(turn.retryPrompt ? { retryPrompt: scrubSecrets(turn.retryPrompt) } : {}),
          ...(turn.failedSteps ? { failedSteps: turn.failedSteps } : {}),
          ...(turn.artifact ? { artifact: turn.artifact } : {}),
          ...(turn.analysis ? { analysis: turn.analysis } : {}),
        };
        this.history.push(cleanTurn);
        this.appendMessage(cleanTurn.role, cleanTurn.text, {
          isError: cleanTurn.isError,
          retryPrompt: cleanTurn.retryPrompt,
          failedSteps: cleanTurn.failedSteps,
          artifact: cleanTurn.artifact,
          analysis: cleanTurn.analysis,
        });
      }
    } catch {
      // Ignore malformed storage
    }
  }

  private clearChatHistory(): void {
    this.history.length = 0;
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem(CHAT_STORAGE_KEY);
      }
    } catch {
      // Ignore
    }
    const log = this.shadow?.getElementById("efw-messages");
    if (log) {
      log.innerHTML =
        '<div class="msg msg-assistant">Tell me what feels frustrating, missing, or could make this feature awesome. I\'ll research the approach and let you build a live interactive prototype right here or file a detailed report.</div>';
    }
  }

  private async syncActivePreviewBar(): Promise<void> {
    if (!this.shadow || typeof fetch !== "function") return;
    try {
      const res = await fetch(`${this.feedbackBasePath}/preview/active`);
      if (!res.ok) return;
      const data = (await res.json()) as { activeArtifactId?: string | null };
      const bar = this.shadow.getElementById("efw-preview-bar");
      const label = this.shadow.getElementById("efw-preview-bar-label");
      if (data.activeArtifactId) {
        this.activeArtifactId = data.activeArtifactId;
        if (label) {
          label.innerHTML = `Showing Live Prototype <strong>(${escapeHtml(data.activeArtifactId)})</strong>`;
        }
        if (bar) bar.hidden = false;
      } else {
        this.activeArtifactId = null;
        if (bar) bar.hidden = true;
      }
      this.updateContextSummary();
    } catch {
      // Ignore offline/unit test mode
    }
  }

  private async activatePreviewInPlace(artifactId: string): Promise<void> {
    const res = await fetch(`${this.feedbackBasePath}/preview/activate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ artifactId }),
    });
    if (res.ok && typeof window !== "undefined") {
      this.saveSessionHistory();
      window.location.reload();
    }
  }

  private async revertPreviewInPlace(): Promise<void> {
    const res = await fetch(`${this.feedbackBasePath}/preview/clear`, {
      method: "POST",
    });
    if (res.ok && typeof window !== "undefined") {
      this.saveSessionHistory();
      window.location.reload();
    }
  }

  private async mutateArtifactStatus(
    artifactId: string,
    action: "accept" | "reject",
    statusEl?: HTMLElement,
  ): Promise<void> {
    const res = await fetch(`${this.feedbackBasePath}/artifacts/${encodeURIComponent(artifactId)}/${action}`, {
      method: "POST",
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: string;
      branchName?: string;
      error?: string;
    };
    const msgText = res.ok
      ? body.branchName
        ? `Accepted -> promoted to branch ${body.branchName}`
        : `Artifact ${action}ed (${body.status || action})`
      : `Error (${res.status}): ${body.error || "Action failed"}`;
    if (statusEl) {
      statusEl.textContent = msgText;
      statusEl.hidden = false;
    } else {
      this.appendMessage("assistant", msgText, { isError: !res.ok });
    }
  }

  private renderStepsHtml(steps: JobStep[]): string {
    const items = steps
      .map((s) => {
        const icon = s.status === "done" ? "&#10003;" : s.status === "running" ? "&#8635;" : s.status === "failed" ? "&#10007;" : "&bull;";
        const cls = `step-${s.status}`;
        const ms = typeof s.durationMs === "number" ? `${(s.durationMs / 1000).toFixed(1)}s` : "";
        return `<li><span class="${cls}">${icon} ${escapeHtml(s.label)}</span><span>${ms}</span></li>`;
      })
      .join("");
    return `<ul class="steps">${items}</ul>`;
  }

  private renderProgressBubble(
    bubble: HTMLElement,
    phase: string,
    steps: JobStep[],
    meta?: { jobId?: string; elapsedMs?: number },
  ): void {
    const elapsedText =
      meta && typeof meta.elapsedMs === "number" ? ` (${(meta.elapsedMs / 1000).toFixed(1)}s)` : "";
    const jobTag = meta?.jobId ? ` <span class="files-line">[${escapeHtml(meta.jobId)}]</span>` : "";
    bubble.innerHTML = `<div><strong>${escapeHtml(phase)}${elapsedText}</strong>${jobTag}</div>${this.renderStepsHtml(steps)}`;
  }

  private appendMessage(
    role: "user" | "assistant",
    text: string,
    opts: {
      isError?: boolean;
      retryPrompt?: string;
      failedSteps?: JobStep[];
      artifact?: ArtifactBubbleData;
      analysis?: AnalysisBubbleData;
    } = {},
  ): HTMLElement | null {
    if (!this.shadow) return null;
    const log = this.shadow.getElementById("efw-messages");
    if (!log) return null;

    const bubble = document.createElement("div");
    bubble.className = `msg msg-${role}${opts.isError ? " msg-error" : ""}`;

    if (opts.analysis) {
      const an = opts.analysis;
      const badgeRow = document.createElement("div");
      badgeRow.className = "sent-row";
      const sentClass =
        an.sentiment.polarity === "frustrated" ||
        an.sentiment.polarity === "confused" ||
        an.sentiment.polarity === "positive"
          ? `sent-${an.sentiment.polarity}`
          : "sent-neutral";
      badgeRow.innerHTML = `<span class="sent-badge ${sentClass}">${escapeHtml(an.sentiment.polarity)}</span><span class="files-line" style="margin:0">${escapeHtml(an.category)} &middot; ${escapeHtml(an.severity)} priority</span>`;
      bubble.appendChild(badgeRow);
    }

    const textNode = document.createElement("div");
    textNode.textContent = text;
    bubble.appendChild(textNode);

    if (opts.analysis) {
      const an = opts.analysis;
      const retentionBox = document.createElement("div");
      retentionBox.className = "retention-card";
      retentionBox.innerHTML = `<strong>Retention &amp; Stickiness Approach</strong><div style="margin-top:4px">${escapeHtml(an.retentionInsight.stickinessStrategy)}</div><div class="files-line">Expected impact: ${escapeHtml(an.retentionInsight.expectedImpact || "Improved repeat engagement")}</div>`;
      bubble.appendChild(retentionBox);

      const devDetails = document.createElement("details");
      devDetails.className = "reasoning dev-only-block";
      devDetails.innerHTML = `<summary>Synthesized Prompt &amp; Report Draft</summary><div style="margin-top:6px"><strong>Build Prompt:</strong> ${escapeHtml(an.synthesizedPrompt)}</div><div class="files-line"><strong>Report:</strong> ${escapeHtml(an.bugReportDraft.title)} — ${escapeHtml(an.bugReportDraft.summary)}</div>`;
      bubble.appendChild(devDetails);

      const statusEl = document.createElement("div");
      statusEl.className = "status-note";
      statusEl.hidden = !an.reportedId;
      if (an.reportedId) {
        statusEl.textContent = `Report submitted (${an.reportedId})`;
      }

      const choiceRow = document.createElement("div");
      choiceRow.className = "actions-row";
      const createBtn = document.createElement("button");
      createBtn.type = "button";
      createBtn.className = "mini-btn mini-btn-primary";
      createBtn.textContent = "Build Live Prototype";
      createBtn.addEventListener("click", () => {
        createBtn.disabled = true;
        reportBtn.disabled = true;
        void this.startGeneration(an.userPrompt, {
          synthesizedPrompt: an.synthesizedPrompt,
          retentionStrategy: an.retentionInsight.stickinessStrategy,
          featureId: an.featureId,
        });
      });

      const reportBtn = document.createElement("button");
      reportBtn.type = "button";
      reportBtn.className = "mini-btn";
      reportBtn.textContent = an.reportedId ? "Submitted ✓" : "Submit Bug Report";
      reportBtn.disabled = Boolean(an.reportedId);
      reportBtn.addEventListener("click", () => {
        reportBtn.disabled = true;
        void this.submitBugReport(an, statusEl, reportBtn);
      });

      choiceRow.appendChild(createBtn);
      choiceRow.appendChild(reportBtn);
      bubble.appendChild(choiceRow);
      bubble.appendChild(statusEl);
    }

    if (opts.isError && opts.failedSteps && opts.failedSteps.length > 0) {
      const stepsWrap = document.createElement("div");
      stepsWrap.innerHTML = this.renderStepsHtml(opts.failedSteps);
      bubble.appendChild(stepsWrap);
    }

    if (opts.isError && opts.retryPrompt) {
      const retryRow = document.createElement("div");
      retryRow.className = "actions-row";
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "mini-btn mini-btn-primary";
      retryBtn.textContent = "Retry";
      retryBtn.addEventListener("click", () => {
        const promptEl = this.shadow?.getElementById("efw-prompt") as HTMLTextAreaElement | null;
        if (promptEl) {
          promptEl.value = opts.retryPrompt ?? "";
          void this.handleSubmit();
        }
      });
      retryRow.appendChild(retryBtn);
      bubble.appendChild(retryRow);
    }

    if (opts.artifact) {
      const art = opts.artifact;
      if (art.reasoning || (art.changedFiles && art.changedFiles.length > 0) || art.metrics) {
        const details = document.createElement("details");
        details.className = "reasoning";
        const summary = document.createElement("summary");
        summary.textContent = `What changed${art.healed ? " · self-fixed" : ""}`;
        details.appendChild(summary);
        if (art.reasoning) {
          const p = document.createElement("div");
          p.style.marginTop = "6px";
          p.textContent = art.reasoning;
          details.appendChild(p);
        }
        if (art.changedFiles && art.changedFiles.length > 0) {
          const filesEl = document.createElement("div");
          filesEl.className = "files-line dev-only-block";
          filesEl.textContent = `Files: ${art.changedFiles.join(", ")}`;
          details.appendChild(filesEl);
        }
        if (art.metrics || art.jobId) {
          const diagParts: string[] = [];
          if (art.jobId) diagParts.push(`Job: ${art.jobId}`);
          if (typeof art.metrics?.llmDurationMs === "number") {
            diagParts.push(`LLM: ${(art.metrics.llmDurationMs / 1000).toFixed(1)}s`);
          }
          if (typeof art.metrics?.buildDurationMs === "number") {
            diagParts.push(`Build: ${(art.metrics.buildDurationMs / 1000).toFixed(1)}s`);
          }
          if (typeof art.metrics?.outputTokens === "number") {
            const thoughtPart =
              typeof art.metrics.thoughtsTokens === "number" ? `+${art.metrics.thoughtsTokens}th` : "";
            diagParts.push(`Tokens: ${art.metrics.promptTokens ?? 0}in / ${art.metrics.outputTokens}out${thoughtPart}`);
          }
          if (diagParts.length > 0) {
            const diagEl = document.createElement("div");
            diagEl.className = "files-line dev-only-block";
            diagEl.textContent = diagParts.join(" · ");
            details.appendChild(diagEl);
          }
        }
        bubble.appendChild(details);
      }

      const actionsRow = document.createElement("div");
      actionsRow.className = "actions-row";

      const previewBtn = document.createElement("button");
      previewBtn.type = "button";
      previewBtn.className = "mini-btn mini-btn-primary";
      previewBtn.textContent = this.activeArtifactId === art.id ? "Live Now ✓" : "Switch to This Version";
      previewBtn.addEventListener("click", () => void this.activatePreviewInPlace(art.id));
      actionsRow.appendChild(previewBtn);

      const diffEl = document.createElement("pre");
      diffEl.className = "diff-box dev-only-block";
      diffEl.hidden = true;
      diffEl.textContent = art.diff || "";

      const statusNote = document.createElement("div");
      statusNote.className = "status-note";
      statusNote.hidden = true;

      const diffBtn = document.createElement("button");
      diffBtn.type = "button";
      diffBtn.className = "mini-btn dev-only";
      diffBtn.textContent = "View Diff";
      diffBtn.addEventListener("click", async () => {
        if (!diffEl.textContent) {
          const res = await fetch(`${this.feedbackBasePath}/artifacts/${encodeURIComponent(art.id)}`);
          if (res.ok) {
            const detail = (await res.json()) as { diff?: string };
            diffEl.textContent = detail.diff || "(empty diff)";
            art.diff = diffEl.textContent;
          }
        }
        diffEl.hidden = !diffEl.hidden;
        diffBtn.textContent = diffEl.hidden ? "View Diff" : "Hide Diff";
      });
      actionsRow.appendChild(diffBtn);

      const acceptBtn = document.createElement("button");
      acceptBtn.type = "button";
      acceptBtn.className = "mini-btn mini-btn-accept dev-only";
      acceptBtn.textContent = "Accept to Branch";
      acceptBtn.addEventListener("click", () => void this.mutateArtifactStatus(art.id, "accept", statusNote));
      actionsRow.appendChild(acceptBtn);

      const rejectBtn = document.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "mini-btn mini-btn-danger dev-only";
      rejectBtn.textContent = "Reject";
      rejectBtn.addEventListener("click", () => void this.mutateArtifactStatus(art.id, "reject", statusNote));
      actionsRow.appendChild(rejectBtn);

      bubble.appendChild(actionsRow);
      bubble.appendChild(diffEl);
      bubble.appendChild(statusNote);
    }

    log.appendChild(bubble);
    log.scrollTop = log.scrollHeight;
    return bubble;
  }

  private async pollJobUntilDone(
    jobId: string,
    pendingBubble: HTMLElement | null,
  ): Promise<{
    jobId?: string;
    id?: string;
    reply?: string;
    reasoning?: string;
    changedFiles?: string[];
    healed?: boolean;
    diff?: string;
    metrics?: JobMetrics;
    failedSteps?: JobStep[];
    errorCode?: string;
    error?: string;
  }> {
    const start = Date.now();
    while (Date.now() - start < 150_000) {
      await new Promise((r) => setTimeout(r, 350));
      const res = await fetch(`${this.feedbackBasePath}/jobs/${encodeURIComponent(jobId)}`);
      if (!res.ok) {
        return { jobId, error: `Job status HTTP ${res.status}` };
      }
      const state = (await res.json()) as {
        status?: string;
        phase?: string;
        steps?: JobStep[];
        metrics?: JobMetrics;
        errorCode?: string;
        result?: {
          jobId?: string;
          id?: string;
          reply?: string;
          reasoning?: string;
          changedFiles?: string[];
          healed?: boolean;
          diff?: string;
          metrics?: JobMetrics;
        };
        error?: string;
      };
      if (pendingBubble && state.phase && Array.isArray(state.steps)) {
        this.renderProgressBubble(pendingBubble, state.phase, state.steps, {
          jobId,
          elapsedMs: Date.now() - start,
        });
      }
      if (state.status === "completed" && state.result) {
        return { ...state.result, jobId };
      }
      if (state.status === "failed") {
        return {
          jobId,
          errorCode: state.errorCode,
          failedSteps: state.steps,
          error: state.error || "Refinement job failed",
        };
      }
    }
    return { jobId, errorCode: "poll_timeout", error: `Timed out polling job ${jobId} after 150s.` };
  }

  private buildModelConfigAndContext(overrideFeatureId?: string): {
    model: string;
    modelConfig: ModelConfig;
    fencedContext: FeedbackContext;
  } {
    const byokToggle = this.shadow?.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const apiKeyEl = this.shadow?.getElementById("efw-apikey") as HTMLInputElement | null;
    const byokEnabled = Boolean(byokToggle?.checked);
    const mode: ModelAuthMode = byokEnabled ? "byok" : "pool";
    const provider = (this.getAttribute?.("provider") || DEFAULT_MODEL_PROVIDER) as ModelProvider;
    const model = this.getAttribute?.("model") || DEFAULT_MODEL_NAME;
    const apiKey = byokEnabled ? apiKeyEl?.value.trim() || undefined : undefined;

    const baseContext =
      this.activeContext ||
      captureFeedbackContext({
        fallbackFeatureId: this.featureId,
        consoleErrors: this.errorRing.entries(),
      });
    const fencedContext: FeedbackContext = {
      ...baseContext,
      featureId: overrideFeatureId || this.selectedFeatureId || baseContext.featureId || this.featureId,
    };

    return {
      model,
      modelConfig: {
        provider,
        model,
        mode,
        ...(apiKey ? { apiKey } : {}),
      },
      fencedContext,
    };
  }

  private async submitBugReport(
    analysis: AnalysisBubbleData,
    statusEl: HTMLElement,
    reportBtn: HTMLButtonElement,
  ): Promise<void> {
    const { modelConfig, fencedContext } = this.buildModelConfigAndContext(analysis.featureId);
    try {
      const res = await fetch(`${this.feedbackBasePath}/reports`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: analysis.userPrompt,
          context: fencedContext,
          analysis,
          modelConfig,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string; message?: string };
      if (!res.ok) {
        statusEl.textContent = `Report failed (${res.status}): ${body.message || body.error || "Error"}`;
        statusEl.hidden = false;
        reportBtn.disabled = false;
        return;
      }
      analysis.reportedId = body.id || "submitted";
      reportBtn.textContent = "Submitted ✓";
      statusEl.textContent = `Detailed bug report submitted (${analysis.reportedId})`;
      statusEl.hidden = false;
      this.saveSessionHistory();
    } catch (err) {
      statusEl.textContent = `Report failed: ${err instanceof Error ? err.message : String(err)}`;
      statusEl.hidden = false;
      reportBtn.disabled = false;
    }
  }

  private async startGeneration(
    prompt: string,
    extras: { synthesizedPrompt?: string; retentionStrategy?: string; featureId?: string } = {},
  ): Promise<void> {
    if (!this.shadow) return;
    const submitBtn = this.shadow.getElementById("efw-submit") as HTMLButtonElement | null;
    const { model, modelConfig, fencedContext } = this.buildModelConfigAndContext(extras.featureId);

    const payload: FeedbackSubmission & {
      history?: ChatMessage[];
      baseArtifactId?: string;
      synthesizedPrompt?: string;
      retentionStrategy?: string;
    } = {
      prompt,
      history: this.history.slice(-8).map((t) => ({ role: t.role, text: t.text })),
      ...(this.activeArtifactId ? { baseArtifactId: this.activeArtifactId } : {}),
      ...(extras.synthesizedPrompt ? { synthesizedPrompt: extras.synthesizedPrompt } : {}),
      ...(extras.retentionStrategy ? { retentionStrategy: extras.retentionStrategy } : {}),
      context: fencedContext,
      modelConfig,
    };

    const pendingBubble = this.appendMessage("assistant", "Building refinement...");
    if (pendingBubble) {
      this.renderProgressBubble(pendingBubble, "Inspecting fenced source files", [
        { label: "Inspecting fenced source files", status: "running" },
        { label: `Reasoning & planning patch (${model})`, status: "pending" },
        { label: "Compiling & verifying in isolated git worktree", status: "pending" },
        { label: "Packaging live in-place preview", status: "pending" },
      ]);
    }
    if (submitBtn) submitBtn.disabled = true;

    try {
      const response = await fetch(this.jobsEndpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        pendingBubble?.remove();
        const errMsg = `Request failed (HTTP ${response.status})${errBody ? `: ${scrubSecrets(errBody.slice(0, 180))}` : ""}`;
        this.appendMessage("assistant", errMsg, { isError: true });
        this.history.push({ role: "assistant", text: errMsg, isError: true });
        this.saveSessionHistory();
        return;
      }

      const startJson = (await response.json().catch(() => ({}))) as {
        jobId?: string;
        id?: string;
        reply?: string;
        reasoning?: string;
        changedFiles?: string[];
        healed?: boolean;
        diff?: string;
        metrics?: JobMetrics;
        failedSteps?: JobStep[];
        errorCode?: string;
        error?: string;
      };

      const data = startJson.jobId
        ? await this.pollJobUntilDone(startJson.jobId, pendingBubble)
        : startJson;

      pendingBubble?.remove();
      if ("error" in data && data.error) {
        const prefix = data.errorCode ? `[${data.errorCode}] ` : "";
        const jobSuffix = data.jobId ? ` (job ${data.jobId})` : "";
        const cleanErr = scrubSecrets(`${prefix}${data.error}${jobSuffix}`);
        this.appendMessage("assistant", cleanErr, {
          isError: true,
          retryPrompt: prompt,
          failedSteps: data.failedSteps,
        });
        this.history.push({
          role: "assistant",
          text: cleanErr,
          isError: true,
          retryPrompt: prompt,
          failedSteps: data.failedSteps,
        });
        this.saveSessionHistory();
        return;
      }

      const replyText = scrubSecrets(
        data.reply?.trim() || `Compiled refinement ready${data.id ? ` (${data.id})` : ""}.`,
      );
      const artifactData: ArtifactBubbleData | undefined = data.id
        ? {
            id: data.id,
            jobId: data.jobId,
            reasoning: data.reasoning ? scrubSecrets(data.reasoning) : undefined,
            changedFiles: data.changedFiles,
            healed: data.healed,
            diff: data.diff ? scrubSecrets(data.diff) : undefined,
            metrics: data.metrics,
          }
        : undefined;

      this.appendMessage("assistant", replyText, { artifact: artifactData });
      this.history.push({ role: "assistant", text: replyText, artifact: artifactData });
      this.saveSessionHistory();

      this.dispatchEvent?.(
        new CustomEvent("exp-feedback-submitted", {
          detail: { id: data.id },
          bubbles: true,
          composed: true,
        }),
      );

      if (data.id) {
        try {
          if (typeof sessionStorage !== "undefined") {
            sessionStorage.setItem(OPEN_STORAGE_KEY, "1");
          }
        } catch {
          // Ignore storage errors
        }
        await this.activatePreviewInPlace(data.id);
      }
    } catch (err) {
      pendingBubble?.remove();
      const msg = err instanceof Error ? err.message : String(err);
      const cleanErr = `Network error: ${scrubSecrets(msg)}`;
      this.appendMessage("assistant", cleanErr, { isError: true });
      this.history.push({ role: "assistant", text: cleanErr, isError: true });
      this.saveSessionHistory();
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  private async handleSubmit(): Promise<void> {
    if (!this.shadow) {
      return;
    }
    const promptEl = this.shadow.getElementById("efw-prompt") as HTMLTextAreaElement | null;
    const submitBtn = this.shadow.getElementById("efw-submit") as HTMLButtonElement | null;

    const prompt = scrubSecrets(promptEl?.value.trim() || "");
    if (!prompt) {
      promptEl?.focus();
      return;
    }

    const { modelConfig, fencedContext } = this.buildModelConfigAndContext();

    this.appendMessage("user", prompt);
    this.history.push({ role: "user", text: prompt });
    this.saveSessionHistory();
    if (promptEl) promptEl.value = "";

    const analyzingBubble = this.appendMessage("assistant", "Understanding sentiment & researching retention approach...");
    if (submitBtn) submitBtn.disabled = true;

    try {
      const res = await fetch(`${this.feedbackBasePath}/analyze`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt,
          history: this.history.slice(-8).map((t) => ({ role: t.role, text: t.text })),
          ...(this.activeArtifactId ? { baseArtifactId: this.activeArtifactId } : {}),
          context: fencedContext,
          modelConfig,
        }),
      });

      analyzingBubble?.remove();

      if (res.status === 404) {
        await this.startGeneration(prompt);
        return;
      }

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
        const errMsg = `Analysis failed (HTTP ${res.status}): ${scrubSecrets(errBody.message || errBody.error || "Unknown error")}`;
        this.appendMessage("assistant", errMsg, { isError: true, retryPrompt: prompt });
        this.history.push({ role: "assistant", text: errMsg, isError: true, retryPrompt: prompt });
        this.saveSessionHistory();
        return;
      }

      const rawAnalysis = (await res.json()) as AnalysisBubbleData;
      const analysis: AnalysisBubbleData = {
        ...rawAnalysis,
        userPrompt: prompt,
      };
      const cleanReply = scrubSecrets(analysis.reply || analysis.retentionInsight.stickinessStrategy);
      this.appendMessage("assistant", cleanReply, { analysis });
      this.history.push({ role: "assistant", text: cleanReply, analysis });
      this.saveSessionHistory();
    } catch (err) {
      analyzingBubble?.remove();
      const msg = err instanceof Error ? err.message : String(err);
      const cleanErr = `Network error: ${scrubSecrets(msg)}`;
      this.appendMessage("assistant", cleanErr, { isError: true, retryPrompt: prompt });
      this.history.push({ role: "assistant", text: cleanErr, isError: true, retryPrompt: prompt });
      this.saveSessionHistory();
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  private bindSelectorTriggers(): void {
    this.clearSelectorTriggers();
    const selector = this.getAttribute?.("trigger");
    if (!selector || typeof document === "undefined") {
      return;
    }
    try {
      const elements = document.querySelectorAll<HTMLElement>(selector);
      elements.forEach((el) => {
        const handler = (ev: Event) => {
          ev.preventDefault();
          this.open(el);
        };
        el.addEventListener("click", handler);
        this.selectorTriggerCleanups.push(() => el.removeEventListener("click", handler));
      });
    } catch {
      // Ignore invalid CSS selector gracefully.
    }
  }

  private clearSelectorTriggers(): void {
    for (const cleanup of this.selectorTriggerCleanups.splice(0)) {
      cleanup();
    }
  }

  private installConsoleCapture(): void {
    if (this.restoreConsole || typeof console === "undefined") {
      return;
    }
    const origError = console.error;
    const origWarn = console.warn;
    const safeToString = (val: unknown): string => {
      try {
        return String(val);
      } catch {
        return "[Unserializable]";
      }
    };

    console.error = (...args: unknown[]) => {
      this.errorRing.push("error", args.map(safeToString).join(" "));
      origError.apply(console, args);
    };
    console.warn = (...args: unknown[]) => {
      this.errorRing.push("warn", args.map(safeToString).join(" "));
      origWarn.apply(console, args);
    };

    const onError = (ev: ErrorEvent) => {
      this.errorRing.push("error", ev.message || "Unhandled window error");
    };
    const onRejection = (ev: PromiseRejectionEvent) => {
      this.errorRing.push("error", safeToString(ev.reason ?? "Unhandled promise rejection"));
    };

    if (typeof window !== "undefined") {
      window.addEventListener("error", onError);
      window.addEventListener("unhandledrejection", onRejection);
    }

    this.restoreConsole = () => {
      console.error = origError;
      console.warn = origWarn;
      if (typeof window !== "undefined") {
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
      }
    };
  }
}

export class CmpFeedbackElement extends ExpFeedbackWidget {}

export function registerFeedbackWidget(tagName = WIDGET_TAG_NAME): void {
  if (typeof customElements !== "undefined") {
    if (!customElements.get(tagName)) {
      customElements.define(tagName, ExpFeedbackWidget);
    }
    if (tagName === WIDGET_TAG_NAME && !customElements.get(CMP_WIDGET_TAG_NAME)) {
      customElements.define(CMP_WIDGET_TAG_NAME, CmpFeedbackElement);
    }
  }
}

export function attachFeedbackTrigger(
  el: HTMLElement,
  widgetOrSelector?: ExpFeedbackWidget | string,
): () => void {
  let widget: ExpFeedbackWidget | null = null;
  if (typeof widgetOrSelector === "string") {
    widget =
      typeof document !== "undefined"
        ? (document.querySelector(widgetOrSelector) as ExpFeedbackWidget | null)
        : null;
  } else if (widgetOrSelector) {
    widget = widgetOrSelector;
  } else if (typeof document !== "undefined") {
    widget = document.querySelector(
      `${WIDGET_TAG_NAME}, ${CMP_WIDGET_TAG_NAME}`,
    ) as ExpFeedbackWidget | null;
  }

  if (!widget || typeof widget.attachTrigger !== "function") {
    throw new Error(
      `Unable to locate <${WIDGET_TAG_NAME}> or <${CMP_WIDGET_TAG_NAME}> instance to attach trigger.`,
    );
  }
  return widget.attachTrigger(el);
}
