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
export const DEFAULT_MODEL_NAME = "gemini-3.5-flash-lite";

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeHref(rawUrl: string): string {
  if (rawUrl.startsWith("/")) {
    return escapeHtml(rawUrl);
  }
  return "";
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
.pill:focus-visible, .btn:focus-visible, input:focus-visible, textarea:focus-visible {
  outline: 3px solid #1d4ed8;
  outline-offset: 2px;
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483001;
  background: rgba(15, 23, 42, 0.42);
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  padding: 20px;
}
.backdrop[hidden] { display: none; }
.dialog {
  width: 100%;
  max-width: 420px;
  height: min(600px, 86vh);
  display: flex;
  flex-direction: column;
  background: #ffffff;
  color: #0f172a;
  border-radius: 14px;
  border: 1px solid #cbd5e1;
  box-shadow: 0 20px 48px rgba(15, 23, 42, 0.28);
  overflow: hidden;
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
  max-width: 88%;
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
.msg-link {
  display: inline-block;
  margin-top: 8px;
  color: #1d4ed8;
  font-weight: 600;
  text-decoration: underline;
}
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
  private readonly history: ChatMessage[] = [];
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
    const label = escapeHtml(this.getAttribute?.("label") || "Refine UI");
    const activeModel = escapeHtml(this.getAttribute?.("model") || DEFAULT_MODEL_NAME);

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
        <div id="efw-dialog" class="dialog" role="dialog" aria-modal="true" aria-labelledby="efw-title">
          <div class="header">
            <div>
              <h2 id="efw-title" class="title">${label}</h2>
              <div id="efw-meta" class="subtitle">Feature: ${escapeHtml(this.featureId)}</div>
            </div>
            <div class="header-actions">
              <button id="efw-settings-toggle" type="button" class="btn btn-secondary" aria-expanded="false" aria-controls="efw-settings" aria-label="Model settings">&#9881;</button>
              <button id="efw-close" type="button" class="btn btn-secondary" aria-label="Close refinement chat">Close</button>
            </div>
          </div>

          <div id="efw-settings" class="settings" hidden>
            <div id="efw-model-badge" class="settings-meta">Pre-configured model: <strong>${activeModel}</strong></div>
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
              Tell me what you'd like to refine on this screen. I'll generate an isolated preview artifact without touching main.
            </div>
          </div>

          <form id="efw-form" class="composer">
            <textarea id="efw-prompt" name="prompt" required placeholder="Describe a UI refinement (Enter to send)..."></textarea>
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
    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const closeBtn = this.shadow.getElementById("efw-close");
    const backdrop = this.shadow.getElementById("efw-backdrop");
    const dialog = this.shadow.getElementById("efw-dialog");
    const form = this.shadow.getElementById("efw-form") as HTMLFormElement | null;
    const promptEl = this.shadow.getElementById("efw-prompt") as HTMLTextAreaElement | null;

    settingsBtn?.addEventListener("click", () => {
      if (!settingsPanel) return;
      const nextHidden = !settingsPanel.hidden;
      settingsPanel.hidden = nextHidden;
      settingsBtn.setAttribute("aria-expanded", String(!nextHidden));
    });

    byokToggle?.addEventListener("change", () => this.toggleByokVisibility());
    closeBtn?.addEventListener("click", () => this.close());
    backdrop?.addEventListener("click", (ev) => {
      if (ev.target === backdrop) {
        this.close();
      }
    });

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

  private updateContextSummary(): void {
    if (!this.shadow || !this.activeContext) {
      return;
    }
    const metaEl = this.shadow.getElementById("efw-meta");
    if (!metaEl) {
      return;
    }
    const { featureId, route } = this.activeContext;
    metaEl.textContent = `Feature: ${featureId} · ${route}`;
  }

  private appendMessage(
    role: "user" | "assistant",
    text: string,
    opts: { isError?: boolean; reviewUrl?: string } = {},
  ): HTMLElement | null {
    if (!this.shadow) return null;
    const log = this.shadow.getElementById("efw-messages");
    if (!log) return null;

    const bubble = document.createElement("div");
    bubble.className = `msg msg-${role}${opts.isError ? " msg-error" : ""}`;
    bubble.textContent = text;

    if (opts.reviewUrl) {
      const safeUrl = sanitizeHref(opts.reviewUrl);
      if (safeUrl) {
        const br = document.createElement("br");
        const link = document.createElement("a");
        link.className = "msg-link";
        link.href = opts.reviewUrl;
        link.textContent = "Open Live Preview & Triage →";
        bubble.appendChild(br);
        bubble.appendChild(link);
      }
    }

    log.appendChild(bubble);
    log.scrollTop = log.scrollHeight;
    return bubble;
  }

  private async handleSubmit(): Promise<void> {
    if (!this.shadow) {
      return;
    }
    const promptEl = this.shadow.getElementById("efw-prompt") as HTMLTextAreaElement | null;
    const byokToggle = this.shadow.getElementById("efw-byok-toggle") as HTMLInputElement | null;
    const apiKeyEl = this.shadow.getElementById("efw-apikey") as HTMLInputElement | null;
    const submitBtn = this.shadow.getElementById("efw-submit") as HTMLButtonElement | null;

    const prompt = scrubSecrets(promptEl?.value.trim() || "");
    if (!prompt) {
      promptEl?.focus();
      return;
    }

    const byokEnabled = Boolean(byokToggle?.checked);
    const mode: ModelAuthMode = byokEnabled ? "byok" : "pool";
    const provider = (this.getAttribute?.("provider") || DEFAULT_MODEL_PROVIDER) as ModelProvider;
    const model = this.getAttribute?.("model") || DEFAULT_MODEL_NAME;
    const apiKey = byokEnabled ? apiKeyEl?.value.trim() || undefined : undefined;

    const modelConfig: ModelConfig = {
      provider,
      model,
      mode,
      ...(apiKey ? { apiKey } : {}),
    };

    const payload: FeedbackSubmission & { history?: ChatMessage[] } = {
      prompt,
      history: this.history.slice(-8),
      context:
        this.activeContext ||
        captureFeedbackContext({
          fallbackFeatureId: this.featureId,
          consoleErrors: this.errorRing.entries(),
        }),
      modelConfig,
    };

    this.appendMessage("user", prompt);
    this.history.push({ role: "user", text: prompt });
    if (promptEl) promptEl.value = "";
    const pendingBubble = this.appendMessage("assistant", "Generating isolated preview artifact...");
    if (submitBtn) submitBtn.disabled = true;

    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        pendingBubble?.remove();
        this.appendMessage(
          "assistant",
          `Request failed (HTTP ${response.status})${errBody ? `: ${scrubSecrets(errBody.slice(0, 160))}` : ""}`,
          { isError: true },
        );
        return;
      }
      const data = (await response.json().catch(() => ({}))) as {
        id?: string;
        reply?: string;
        reviewUrl?: string;
      };
      pendingBubble?.remove();
      const replyText = scrubSecrets(
        data.reply?.trim() ||
          `Preview artifact ready${data.id ? ` (${data.id})` : ""}.`,
      );
      this.appendMessage("assistant", replyText, { reviewUrl: data.reviewUrl });
      this.history.push({ role: "assistant", text: replyText });

      this.dispatchEvent?.(
        new CustomEvent("exp-feedback-submitted", {
          detail: { id: data.id, reviewUrl: data.reviewUrl },
          bubbles: true,
          composed: true,
        }),
      );
    } catch (err) {
      pendingBubble?.remove();
      const msg = err instanceof Error ? err.message : String(err);
      this.appendMessage("assistant", `Network error: ${scrubSecrets(msg)}`, { isError: true });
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
