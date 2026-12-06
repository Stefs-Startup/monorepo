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
.pill:focus-visible, .btn:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible {
  outline: 3px solid #1d4ed8;
  outline-offset: 2px;
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483001;
  background: rgba(15, 23, 42, 0.56);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.backdrop[hidden] { display: none; }
.dialog {
  width: 100%;
  max-width: 480px;
  max-height: 90vh;
  overflow-y: auto;
  background: #ffffff;
  color: #0f172a;
  border-radius: 12px;
  padding: 20px;
  box-shadow: 0 20px 48px rgba(15, 23, 42, 0.35);
}
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.title { margin: 0; font-size: 18px; font-weight: 700; color: #0f172a; }
.desc { margin: 0 0 14px; font-size: 13px; color: #334155; }
.field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
label { font-size: 13px; font-weight: 600; color: #0f172a; }
textarea, input, select {
  font: inherit;
  font-size: 14px;
  color: #0f172a;
  background: #ffffff;
  border: 1px solid #64748b;
  border-radius: 8px;
  padding: 10px;
}
textarea { min-height: 96px; resize: vertical; }
.row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.meta {
  font-size: 12px;
  color: #334155;
  background: #f1f5f9;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  padding: 8px 10px;
  margin-bottom: 12px;
  word-break: break-word;
}
.status {
  min-height: 20px;
  font-size: 13px;
  margin-bottom: 10px;
  color: #0f172a;
}
.status[data-state="error"] { color: #b91c1c; background: #fef2f2; padding: 8px; border-radius: 6px; }
.status[data-state="success"] { color: #166534; background: #f0fdf4; padding: 8px; border-radius: 6px; }
.actions { display: flex; justify-content: flex-end; gap: 10px; }
.btn {
  min-width: 44px;
  min-height: 44px;
  padding: 8px 16px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.btn-secondary { background: #f8fafc; color: #0f172a; border: 1px solid #64748b; }
.btn-primary { background: #1d4ed8; color: #ffffff; border: 1px solid #1d4ed8; }
.btn-primary:hover { background: #1e40af; }
.btn-primary:disabled { opacity: 0.6; cursor: not-allowed; }
`;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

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
  private restoreConsole: (() => void) | null = null;
  private isOpen = false;
  private lastFocused: HTMLElement | null = null;
  private activeContext: FeedbackContext | null = null;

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
  }

  disconnectedCallback(): void {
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

  get featureId(): string {
    return this.getAttribute?.("feature-id") || "default";
  }

  get consoleErrors() {
    return this.errorRing.entries();
  }

  /**
   * Programmatically attaches any host DOM element as a trigger for this widget.
   * Returns a cleanup function to detach the listener.
   */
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
    // Always clear ephemeral BYOK key on close.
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
    const label = escapeHtml(this.getAttribute?.("label") || "Beta Feedback");
    this.shadow.innerHTML = `
      <style>${WIDGET_STYLES}</style>
      <div class="pill-wrap">
        <slot name="trigger">
          <button id="efw-default-trigger" part="trigger-pill" type="button" class="pill" aria-haspopup="dialog">
            ${label}
          </button>
        </slot>
      </div>
      <div id="efw-backdrop" class="backdrop" hidden>
        <div id="efw-dialog" class="dialog" role="dialog" aria-modal="true" aria-labelledby="efw-title" aria-describedby="efw-desc">
          <div class="header">
            <h2 id="efw-title" class="title">Suggest a Beta Refinement</h2>
            <button id="efw-close" type="button" class="btn btn-secondary" aria-label="Close feedback dialog">Close</button>
          </div>
          <p id="efw-desc" class="desc">Your prompt generates an isolated preview artifact without touching Git until reviewed.</p>
          <div id="efw-meta" class="meta" aria-label="Captured context"></div>
          <form id="efw-form">
            <div class="field">
              <label for="efw-prompt">What should change?</label>
              <textarea id="efw-prompt" name="prompt" required placeholder="Describe the UI or behavior refinement..."></textarea>
            </div>
            <div class="row">
              <div class="field">
                <label for="efw-mode">Model Mode</label>
                <select id="efw-mode" name="mode">
                  <option value="pool">Server Pool</option>
                  <option value="byok">BYOK (In-Memory)</option>
                </select>
              </div>
              <div class="field">
                <label for="efw-provider">Provider</label>
                <select id="efw-provider" name="provider">
                  <option value="ollama">Ollama (Local)</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="gemini">Gemini</option>
                </select>
              </div>
            </div>
            <div class="field">
              <label for="efw-model">Model</label>
              <input id="efw-model" name="model" type="text" value="qwen2.5-coder:7b" />
            </div>
            <div id="efw-apikey-wrap" class="field" hidden>
              <label for="efw-apikey">API Key (ephemeral, never stored)</label>
              <input id="efw-apikey" name="apiKey" type="password" autocomplete="off" spellcheck="false" />
            </div>
            <div id="efw-status" class="status" role="status" aria-live="polite"></div>
            <div class="actions">
              <button id="efw-cancel" type="button" class="btn btn-secondary">Cancel</button>
              <button id="efw-submit" type="submit" class="btn btn-primary">Generate Preview</button>
            </div>
          </form>
        </div>
      </div>
    `;

    const slot = this.shadow.querySelector('slot[name="trigger"]') as HTMLSlotElement | null;
    slot?.addEventListener("click", (ev) => {
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      this.open(target);
    });

    const closeBtn = this.shadow.getElementById("efw-close");
    const cancelBtn = this.shadow.getElementById("efw-cancel");
    const backdrop = this.shadow.getElementById("efw-backdrop");
    const dialog = this.shadow.getElementById("efw-dialog");
    const modeSelect = this.shadow.getElementById("efw-mode") as HTMLSelectElement | null;
    const form = this.shadow.getElementById("efw-form") as HTMLFormElement | null;

    closeBtn?.addEventListener("click", () => this.close());
    cancelBtn?.addEventListener("click", () => this.close());
    backdrop?.addEventListener("click", (ev) => {
      if (ev.target === backdrop) {
        this.close();
      }
    });

    dialog?.addEventListener("keydown", (ev) => this.handleDialogKeydown(ev));
    modeSelect?.addEventListener("change", () => this.toggleByokVisibility());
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
    const mode = (this.shadow.getElementById("efw-mode") as HTMLSelectElement | null)?.value;
    const wrap = this.shadow.getElementById("efw-apikey-wrap");
    if (wrap) {
      wrap.hidden = mode !== "byok";
    }
  }

  private syncAttributesToForm(): void {
    if (!this.shadow) {
      return;
    }
    const mode = this.getAttribute?.("mode");
    const provider = this.getAttribute?.("provider");
    const model = this.getAttribute?.("model");
    const label = this.getAttribute?.("label");

    const modeEl = this.shadow.getElementById("efw-mode") as HTMLSelectElement | null;
    const providerEl = this.shadow.getElementById("efw-provider") as HTMLSelectElement | null;
    const modelEl = this.shadow.getElementById("efw-model") as HTMLInputElement | null;
    const triggerEl = this.shadow.getElementById("efw-default-trigger");

    if (mode && modeEl) modeEl.value = mode;
    if (provider && providerEl) providerEl.value = provider;
    if (model && modelEl) modelEl.value = model;
    if (label && triggerEl) triggerEl.textContent = label;
    this.toggleByokVisibility();
  }

  private updateContextSummary(): void {
    if (!this.shadow || !this.activeContext) {
      return;
    }
    const metaEl = this.shadow.getElementById("efw-meta");
    if (!metaEl) {
      return;
    }
    const { featureId, route, selector, consoleErrors } = this.activeContext;
    metaEl.textContent = `Feature: ${featureId} | Route: ${route} | Target: ${selector} | Console Errors: ${consoleErrors.length}`;
  }

  private async handleSubmit(): Promise<void> {
    if (!this.shadow) {
      return;
    }
    const promptEl = this.shadow.getElementById("efw-prompt") as HTMLTextAreaElement | null;
    const modeEl = this.shadow.getElementById("efw-mode") as HTMLSelectElement | null;
    const providerEl = this.shadow.getElementById("efw-provider") as HTMLSelectElement | null;
    const modelEl = this.shadow.getElementById("efw-model") as HTMLInputElement | null;
    const apiKeyEl = this.shadow.getElementById("efw-apikey") as HTMLInputElement | null;
    const submitBtn = this.shadow.getElementById("efw-submit") as HTMLButtonElement | null;
    const statusEl = this.shadow.getElementById("efw-status");

    const prompt = scrubSecrets(promptEl?.value.trim() || "");
    if (!prompt) {
      this.setStatus(statusEl, "error", "Please describe the refinement before submitting.");
      promptEl?.focus();
      return;
    }

    const mode = (modeEl?.value === "byok" ? "byok" : "pool") as ModelAuthMode;
    const provider = (providerEl?.value || "ollama") as ModelProvider;
    const model = modelEl?.value.trim() || "qwen2.5-coder:7b";
    const apiKey = mode === "byok" ? apiKeyEl?.value.trim() || undefined : undefined;

    const modelConfig: ModelConfig = {
      provider,
      model,
      mode,
      ...(apiKey ? { apiKey } : {}),
    };

    const payload: FeedbackSubmission = {
      prompt,
      context:
        this.activeContext ||
        captureFeedbackContext({
          fallbackFeatureId: this.featureId,
          consoleErrors: this.errorRing.entries(),
        }),
      modelConfig,
    };

    if (submitBtn) submitBtn.disabled = true;
    this.setStatus(statusEl, "pending", "Generating isolated runtime artifact...");

    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        this.setStatus(
          statusEl,
          "error",
          `Submission failed (HTTP ${response.status})${errBody ? `: ${scrubSecrets(errBody.slice(0, 160))}` : ""}`,
        );
        return;
      }
      const data = (await response.json().catch(() => ({}))) as { id?: string; reviewUrl?: string };
      if (promptEl) promptEl.value = "";
      this.setStatus(
        statusEl,
        "success",
        `Preview artifact created${data.id ? ` (${data.id})` : ""}. Ready for triage.`,
      );
      this.dispatchEvent?.(
        new CustomEvent("exp-feedback-submitted", {
          detail: { id: data.id, reviewUrl: data.reviewUrl },
          bubbles: true,
          composed: true,
        }),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus(statusEl, "error", `Network error: ${scrubSecrets(msg)}`);
    } finally {
      // Ephemeral BYOK key is wiped immediately after request completion.
      if (apiKeyEl) apiKeyEl.value = "";
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  private setStatus(el: HTMLElement | null, state: string, message: string): void {
    if (!el) return;
    el.dataset.state = state;
    el.textContent = message;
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

/**
 * Attaches an external host element to an existing `<exp-feedback-widget>` or `<cmp-feedback>` element
 * (or queries the first matching widget in the document).
 */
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
