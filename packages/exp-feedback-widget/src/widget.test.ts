import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import zlib from "node:zlib";

import {
  attachFeedbackTrigger,
  buildCssSelector,
  captureFeedbackContext,
  ConsoleErrorRing,
  ExpFeedbackWidget,
  formatPrDryRunCommand,
  formatPreflightWarning,
  formatReviewerPrExplanation,
  isAuthFailure,
  LOCAL_OLLAMA_MODEL,
  LOCAL_OLLAMA_PROVIDER,
  normalizeConversationTurns,
  parseErrorResponseBody,
  resolveFeatureId,
  sanitizeDomSnippet,
  sanitizeSafeHttpUrl,
  type ElementLike,
} from "./index.js";

describe("@cmp/exp-feedback-widget context capture (REQ-EXP006-03)", () => {
  it("bounds ConsoleErrorRing to <= 20 entries and scrubs secrets", () => {
    const ring = new ConsoleErrorRing(20);
    for (let i = 0; i < 25; i += 1) {
      ring.push("error", `Error #${i} api_key=topsecret${i} user${i}@example.com`);
    }
    const entries = ring.entries();
    assert.equal(entries.length, 20);
    assert.ok(entries[0].message.includes("Error #5"));
    assert.equal(entries[0].message.includes("topsecret5"), false);
    assert.equal(entries[0].message.includes("example.com"), false);
  });

  it("resolves data-feature-id from nearest ancestor", () => {
    const section: ElementLike = {
      tagName: "SECTION",
      getAttribute: (name) => (name === "data-feature-id" ? "billing-card" : null),
    };
    const btn: ElementLike = {
      tagName: "BUTTON",
      id: "upgrade-btn",
      parentElement: section,
      getAttribute: () => null,
    };
    assert.equal(resolveFeatureId(btn, "fallback"), "billing-card");
    assert.equal(resolveFeatureId({ tagName: "DIV", getAttribute: () => null }, "fallback"), "fallback");
  });

  it("builds deterministic CSS selectors and scrubs DOM snippets", () => {
    const root: ElementLike = { tagName: "MAIN", id: "app-root" };
    const child: ElementLike = {
      tagName: "BUTTON",
      className: "primary cta extra-class",
      parentElement: root,
      outerHTML:
        '<button class="primary">Pay <script>alert(1)</script> Bearer eyJhbGciOiJIUzI1NiJ9.x.y</button>',
    };

    assert.equal(buildCssSelector(child), "main#app-root > button.primary.cta");
    const snippet = sanitizeDomSnippet(child.outerHTML ?? "");
    assert.equal(snippet.includes("<script>"), false);
    assert.equal(snippet.includes("eyJhbGci"), false);
    assert.ok(snippet.includes("[REDACTED]"));

    const ctx = captureFeedbackContext({
      target: child,
      fallbackFeatureId: "checkout",
      route: "/checkout?api_key=abc123",
      consoleErrors: [{ timestamp: "2026-12-06T00:00:00Z", level: "error", message: "Boom" }],
    });
    assert.equal(ctx.featureId, "checkout");
    assert.equal(ctx.route.includes("abc123"), false);
    assert.equal(ctx.consoleErrors.length, 1);
  });

  it("attaches and cleans up external trigger via attachFeedbackTrigger", () => {
    const widget = new ExpFeedbackWidget();
    let openedWith: unknown = null;
    widget.open = (target) => {
      openedWith = target;
    };

    const listeners = new Map<string, (ev: Event) => void>();
    const fakeButton = {
      addEventListener(type: string, fn: (ev: Event) => void) {
        listeners.set(type, fn);
      },
      removeEventListener(type: string) {
        listeners.delete(type);
      },
    } as unknown as HTMLElement;

    const detach = attachFeedbackTrigger(fakeButton, widget);
    assert.ok(listeners.has("click"));
    listeners.get("click")?.({ preventDefault() {} } as Event);
    assert.equal(openedWith, fakeButton);

    detach();
    assert.equal(listeners.has("click"), false);
  });

  it("handles null-prototype objects in console.error capture without throwing", () => {
    const widget = new ExpFeedbackWidget();
    widget.connectedCallback();
    try {
      const nullProto = Object.create(null) as unknown;
      assert.doesNotThrow(() => {
        console.error("null-proto-test", nullProto);
      });
      const entries = widget.consoleErrors;
      assert.ok(entries.some((e) => e.message.includes("[Unserializable]")));
    } finally {
      widget.disconnectedCallback();
    }
  });
});

describe("@cmp/exp-feedback-widget standalone bundle dist/widget.js", () => {
  it("is <= 25 KB gzipped, zero-framework, WCAG 2.2 AA ready, and valid ESM", async () => {
    const testDir = path.dirname(fileURLToPath(import.meta.url));
    const bundlePath = path.resolve(testDir, "../widget.js");
    assert.ok(fs.existsSync(bundlePath), `Missing bundle at ${bundlePath}`);

    const code = fs.readFileSync(bundlePath, "utf8");
    const gzipBytes = zlib.gzipSync(Buffer.from(code, "utf8"), { level: 9 }).length;
    assert.ok(
      gzipBytes <= 25 * 1024,
      `dist/widget.js gzipped size ${gzipBytes} exceeds 25 KB limit`,
    );

    // Zero framework or node:* imports
    assert.equal(/\bimport\s+/.test(code), false, "Standalone dist/widget.js must have 0 external imports");

    // Shadow DOM, slot trigger, WCAG 2.2 AA markers, chat drawer + hidden BYOK settings
    for (const marker of [
      "attachShadow",
      '<slot name="trigger">',
      'role="dialog"',
      'aria-modal="false"',
      'aria-labelledby="efw-title"',
      'aria-live="polite"',
      'ev.key === "Escape"',
      'ev.key === "Tab"',
      'id="efw-settings"',
      'id="efw-dev-mode-toggle"',
      'id="efw-byok-toggle"',
      'id="efw-apikey-wrap"',
      'id="efw-feature-select"',
      'id="efw-pick-fence"',
      'id="efw-chips"',
      'id="efw-messages"',
      'id="efw-preflight"',
      'class="header-top"',
      "/health",
      'id="efw-preview-bar"',
      'id="efw-bar-submit-pr"',
      "Submit PR",
      "PR Opened ✓",
      "Open PR on GitHub ↗",
      "Local Only (Not on GitHub)",
      "Not on GitHub (local branch)",
      "mini-btn-warn",
      "bar-btn-warn",
      "pr-cli-details",
      "Manual CLI commands",
      "Copy PR Command",
      "/open-pr",
      "sanitizeSafeHttpUrl",
      "Reset to Original",
      "Switch to This Version",
      "Keep Iterating",
      "Build Live Prototype",
      "Submit Bug Report",
      "/features",
      "/analyze",
      "/reports",
      "View Diff",
      "Accept to Branch",
      "gemini-3.8-flash",
      "Open Settings (BYOK)",
      "Switch to Local Ollama",
      "qwen2.5:0.5b",
      "parseErrorResponseBody",
      "attachFeedbackTrigger",
    ]) {
      assert.ok(code.includes(marker), `Expected dist/widget.js to include ${marker}`);
    }
    assert.equal(code.includes("PR Ready ✓"), false, "Must never ship misleading green PR Ready ✓ label");
    assert.equal(code.includes("PR Submitted ✓"), false, "Replaced by PR #N Opened ✓ / PR Opened ✓");

    // Verify valid ESM syntax by importing it in Node
    const mod = await import(pathToFileURL(bundlePath).href);
    assert.equal(typeof mod.ExpFeedbackWidget, "function");
    assert.equal(typeof mod.CmpFeedbackElement, "function");
    assert.equal(mod.CMP_WIDGET_TAG_NAME, "cmp-feedback");
    assert.equal(typeof mod.attachFeedbackTrigger, "function");
  });
});

interface FakeEl {
  tagName: string;
  id: string;
  className: string;
  type?: string;
  hidden: boolean;
  disabled: boolean;
  checked: boolean;
  value: string;
  textContent: string;
  innerHTML: string;
  scrollTop: number;
  scrollHeight: number;
  focused: boolean;
  attrs: Map<string, string>;
  children: FakeEl[];
  parent: FakeEl | null;
  listeners: Map<string, Array<(ev: unknown) => void>>;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  appendChild(child: FakeEl): FakeEl;
  remove(): void;
  addEventListener(type: string, fn: (ev: unknown) => void): void;
  click(): void;
  focus(): void;
  querySelectorAll(selector: string): FakeEl[];
}

function createFakeEl(tagName: string, id = ""): FakeEl {
  const el: FakeEl = {
    tagName: tagName.toUpperCase(),
    id,
    className: "",
    hidden: false,
    disabled: false,
    checked: false,
    value: "",
    textContent: "",
    innerHTML: "",
    scrollTop: 0,
    scrollHeight: 0,
    focused: false,
    attrs: new Map<string, string>(),
    children: [],
    parent: null,
    listeners: new Map<string, Array<(ev: unknown) => void>>(),
    setAttribute(k: string, v: string) {
      this.attrs.set(k, v);
      if (k === "id") this.id = v;
    },
    getAttribute(k: string) {
      return this.attrs.get(k) ?? null;
    },
    appendChild(child: FakeEl) {
      child.parent = this;
      this.children.push(child);
      return child;
    },
    remove() {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx >= 0) this.parent.children.splice(idx, 1);
      this.parent = null;
    },
    addEventListener(type: string, fn: (ev: unknown) => void) {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    },
    click() {
      if (this.disabled) return;
      for (const fn of this.listeners.get("click") ?? []) {
        fn({ preventDefault() {}, target: this });
      }
    },
    focus() {
      this.focused = true;
    },
    querySelectorAll(selector: string) {
      const results: FakeEl[] = [];
      const attrMatch = /^\[([^=\]]+)="([^"]+)"\]$/.exec(selector);
      const visit = (node: FakeEl) => {
        for (const c of node.children) {
          if (attrMatch) {
            if (c.getAttribute(attrMatch[1]) === attrMatch[2]) results.push(c);
          } else if (selector.startsWith(".")) {
            if (c.className.split(/\s+/).includes(selector.slice(1))) results.push(c);
          } else if (c.tagName === selector.toUpperCase()) {
            results.push(c);
          }
          visit(c);
        }
      };
      visit(this);
      return results;
    },
  };
  return el;
}

function createWidgetHarness() {
  const byId = new Map<string, FakeEl>();
  const register = (tag: string, id: string, init?: Partial<FakeEl>): FakeEl => {
    const el = createFakeEl(tag, id);
    if (init) Object.assign(el, init);
    byId.set(id, el);
    return el;
  };

  const backdrop = register("div", "efw-backdrop", { hidden: true });
  const dialog = register("div", "efw-dialog");
  const previewBar = register("div", "efw-preview-bar", { hidden: true });
  const previewBarLabel = register("span", "efw-preview-bar-label");
  const barSubmitPr = register("button", "efw-bar-submit-pr", { textContent: "Submit PR" });
  const barPrStatus = register("span", "efw-bar-pr-status", { hidden: true });
  const preflight = register("div", "efw-preflight", { hidden: true });
  const messages = register("div", "efw-messages");
  const prompt = register("textarea", "efw-prompt");
  const submit = register("button", "efw-submit");
  const settings = register("div", "efw-settings", { hidden: true });
  const settingsToggle = register("button", "efw-settings-toggle");
  const byokToggle = register("input", "efw-byok-toggle", { checked: false });
  const apiKeyWrap = register("div", "efw-apikey-wrap", { hidden: true });
  const apiKey = register("input", "efw-apikey");
  const modelBadge = register("div", "efw-model-badge");

  let renderedHtml = "";
  const shadow = {
    get innerHTML() {
      return renderedHtml;
    },
    set innerHTML(val: string) {
      renderedHtml = val;
    },
    getElementById(id: string) {
      return byId.get(id) ?? null;
    },
    querySelector() {
      return null;
    },
  };

  const widget = new ExpFeedbackWidget();
  const attrs = new Map<string, string>();
  Object.defineProperty(widget, "shadow", { value: shadow, configurable: true });
  Object.defineProperty(widget, "getAttribute", {
    value: (name: string) => attrs.get(name) ?? null,
    configurable: true,
  });
  Object.defineProperty(widget, "setAttribute", {
    value: (name: string, val: string) => {
      attrs.set(name, val);
    },
    configurable: true,
  });

  const prevDocument = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).document = {
    createElement(tag: string) {
      return createFakeEl(tag);
    },
    querySelectorAll() {
      return [];
    },
  };

  const restore = () => {
    if (prevDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  };

  return {
    widget,
    attrs,
    getRenderedHtml: () => renderedHtml,
    elements: {
      backdrop,
      dialog,
      previewBar,
      previewBarLabel,
      barSubmitPr,
      barPrStatus,
      preflight,
      messages,
      prompt,
      submit,
      settings,
      settingsToggle,
      byokToggle,
      apiKeyWrap,
      apiKey,
      modelBadge,
    },
    restore,
  };
}

describe("@cmp/exp-feedback-widget error UX & 401 recovery", () => {
  it("parses JSON error/message fields cleanly without escaped quotes and scrubs secrets", () => {
    const rawJson = JSON.stringify({
      error: 'Missing API key for provider "gemini". Pass api_key=sk-secret999 or set GEMINI_API_KEY.',
    });
    const parsed = parseErrorResponseBody(rawJson);
    assert.equal(parsed.includes('{"error"'), false);
    assert.equal(parsed.includes('\\"'), false);
    assert.equal(parsed.includes("sk-secret999"), false);
    assert.ok(parsed.includes('Missing API key for provider "gemini"'));
    assert.ok(parsed.includes("[REDACTED]"));

    assert.equal(parseErrorResponseBody(JSON.stringify({ message: "Quota exceeded" })), "Quota exceeded");
    assert.equal(
      parseErrorResponseBody(JSON.stringify({ error: { message: "Nested invalid key" } })),
      "Nested invalid key",
    );
    assert.equal(parseErrorResponseBody("502 Bad Gateway"), "502 Bad Gateway");
    assert.equal(parseErrorResponseBody("   ", "Fallback error"), "Fallback error");

    assert.equal(isAuthFailure(401, "Unauthorized"), true);
    assert.equal(isAuthFailure(400, 'Missing API key for provider "gemini"'), true);
    assert.equal(isAuthFailure(500, "Something failed", "missing_credentials"), true);
    assert.equal(isAuthFailure(500, "Internal server error"), false);
  });

  it("preserves draft prompt on failure without overwriting newly typed text", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    try {
      let resolveFetch!: (res: Response) => void;
      globalThis.fetch = (() =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })) as typeof fetch;

      // Case 1: textarea stays empty while request fails -> original prompt is restored
      harness.elements.prompt.value = "Make the cart button sticky";
      const run1 = (harness.widget as unknown as { handleSubmit(): Promise<void> }).handleSubmit();
      assert.equal(harness.elements.prompt.value, "");
      resolveFetch(
        new Response(JSON.stringify({ error: "Upstream unavailable" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      );
      await run1;
      assert.equal(harness.elements.prompt.value, "Make the cart button sticky");

      // Verify clean error message (no raw JSON)
      const errorBubbles = harness.elements.messages.querySelectorAll(".msg-error");
      assert.equal(errorBubbles.length, 1);
      const errText = errorBubbles[0].children[0]?.textContent ?? "";
      assert.ok(errText.includes("Analysis failed (HTTP 503): Upstream unavailable"));
      assert.equal(errText.includes('{"error"'), false);

      // Case 2: user starts typing something new before failure returns -> do not overwrite
      harness.elements.prompt.value = "Original draft";
      const run2 = (harness.widget as unknown as { handleSubmit(): Promise<void> }).handleSubmit();
      harness.elements.prompt.value = "User typed a new prompt";
      resolveFetch(
        new Response(JSON.stringify({ error: "Temporary outage" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
      );
      await run2;
      assert.equal(harness.elements.prompt.value, "User typed a new prompt");
    } finally {
      globalThis.fetch = prevFetch;
      harness.restore();
    }
  });

  it("renders 401 inline recovery buttons (BYOK settings, Local Ollama switch, Retry) on jobs failure", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    try {
      let callCount = 0;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        requests.push({ url, body });
        callCount += 1;

        // First submit: /analyze returns 404 -> falls back to POST /jobs which returns 401 JSON
        if (callCount === 1) {
          return new Response("Not Found", { status: 404 });
        }
        if (callCount === 2) {
          return new Response(
            JSON.stringify({
              error: 'Missing credentials for provider "gemini". Configure BYOK or local Ollama.',
            }),
            { status: 401, headers: { "content-type": "application/json" } },
          );
        }
        // Retry after switching to Local Ollama succeeds on /analyze
        return new Response(
          JSON.stringify({
            analysisId: "an-1",
            featureId: "default",
            sentiment: { polarity: "positive", summary: "Constructive" },
            category: "ux",
            severity: "low",
            retentionInsight: { problem: "p", stickinessStrategy: "Add quick filter" },
            reply: "Ready with local Ollama!",
            synthesizedPrompt: "Add quick filter",
            bugReportDraft: { title: "t", summary: "s" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch;

      harness.elements.prompt.value = "Add quick dietary filters";
      await (harness.widget as unknown as { handleSubmit(): Promise<void> }).handleSubmit();

      // Draft prompt is preserved on 401 jobs failure
      assert.equal(harness.elements.prompt.value, "Add quick dietary filters");

      const errorBubbles = harness.elements.messages.querySelectorAll(".msg-error");
      assert.equal(errorBubbles.length, 1);
      const errBubble = errorBubbles[0];
      const errText = errBubble.children[0]?.textContent ?? "";
      assert.ok(errText.includes('Missing credentials for provider "gemini"'));
      assert.equal(errText.includes('{"error"'), false);
      assert.equal(errText.includes('\\"'), false);

      // All 3 inline recovery buttons are present
      const byokBtn = errBubble.querySelectorAll('[data-action="open-byok"]')[0];
      const ollamaBtn = errBubble.querySelectorAll('[data-action="switch-ollama"]')[0];
      const retryBtn = errBubble.querySelectorAll('[data-action="retry"]')[0];
      assert.ok(byokBtn, "Expected Open Settings (BYOK) button");
      assert.ok(ollamaBtn, "Expected Switch to Local Ollama button");
      assert.ok(retryBtn, "Expected Retry button");
      assert.equal(byokBtn.textContent, "Open Settings (BYOK)");
      assert.equal(ollamaBtn.textContent, "Switch to Local Ollama");
      assert.equal(retryBtn.textContent, "Retry");

      // 1. Clicking Open Settings (BYOK) opens settings, enables BYOK, and focuses API key input
      byokBtn.click();
      assert.equal(harness.elements.settings.hidden, false);
      assert.equal(harness.elements.settingsToggle.getAttribute("aria-expanded"), "true");
      assert.equal(harness.elements.byokToggle.checked, true);
      assert.equal(harness.elements.apiKeyWrap.hidden, false);
      assert.equal(harness.elements.apiKey.focused, true);

      // 2. Clicking Switch to Local Ollama switches provider/model/mode and notifies user
      ollamaBtn.click();
      assert.equal(harness.attrs.get("provider"), LOCAL_OLLAMA_PROVIDER);
      assert.equal(harness.attrs.get("model"), LOCAL_OLLAMA_MODEL);
      assert.equal(harness.attrs.get("mode"), "pool");
      assert.equal(harness.elements.byokToggle.checked, false);
      assert.equal(harness.elements.apiKeyWrap.hidden, true);
      assert.equal(ollamaBtn.disabled, true);
      assert.ok(harness.elements.modelBadge.innerHTML.includes(LOCAL_OLLAMA_MODEL));

      // 3. Clicking Retry re-submits the failed prompt with the local Ollama config
      retryBtn.click();
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(requests.length, 3);
      const retryReq = requests[2];
      assert.equal(retryReq.url, "/__feedback/analyze");
      assert.equal(retryReq.body.prompt, "Add quick dietary filters");
      assert.deepEqual(retryReq.body.modelConfig, {
        provider: LOCAL_OLLAMA_PROVIDER,
        model: LOCAL_OLLAMA_MODEL,
        mode: "pool",
      });
    } finally {
      globalThis.fetch = prevFetch;
      harness.restore();
    }
  });
});

describe("@cmp/exp-feedback-widget proactive /__feedback/health preflight banner", () => {
  it("formats preflight warnings for missingDefaultKey and broken/degraded status", () => {
    assert.equal(formatPreflightWarning({ status: "ok", missingDefaultKey: false }), null);
    assert.equal(
      formatPreflightWarning({ status: "degraded", defaultProvider: "gemini", missingDefaultKey: true }),
      "Loop warning: No server API key configured for gemini. Add a BYOK key or switch to Local Ollama.",
    );
    assert.equal(
      formatPreflightWarning({ status: "broken", defaultProvider: "gemini", message: "Upstream key sk-secret12345 invalid" }),
      "Loop warning: Upstream key [REDACTED] invalid",
    );
    assert.equal(
      formatPreflightWarning({ status: "broken", defaultProvider: "openai" }),
      "Loop warning: Feedback backend is broken for openai. Add a BYOK key or switch to Local Ollama.",
    );
  });

  it("shows preflight warning banner on drawer open and hides it when switching to Local Ollama", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return new Response(
          JSON.stringify({
            status: "degraded",
            defaultProvider: "gemini",
            missingDefaultKey: true,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch;

      harness.widget.open();
      await new Promise((r) => setTimeout(r, 15));

      assert.deepEqual(requestedUrls, ["/__feedback/health"]);
      assert.equal(harness.elements.preflight.hidden, false);
      const textEl = harness.elements.preflight.querySelectorAll(".preflight-text")[0];
      assert.ok(textEl?.textContent.includes("No server API key configured for gemini"));

      const byokBtn = harness.elements.preflight.querySelectorAll('[data-action="open-byok"]')[0];
      const ollamaBtn = harness.elements.preflight.querySelectorAll('[data-action="switch-ollama"]')[0];
      assert.ok(byokBtn, "Expected preflight Open Settings (BYOK) button");
      assert.ok(ollamaBtn, "Expected preflight Switch to Local Ollama button");

      // Clicking Open Settings (BYOK) opens settings panel and focuses API key input
      byokBtn.click();
      assert.equal(harness.elements.settings.hidden, false);
      assert.equal(harness.elements.byokToggle.checked, true);
      assert.equal(harness.elements.apiKey.focused, true);

      // Clicking Switch to Local Ollama switches config and hides preflight banner
      ollamaBtn.click();
      assert.equal(harness.attrs.get("provider"), LOCAL_OLLAMA_PROVIDER);
      assert.equal(harness.attrs.get("model"), LOCAL_OLLAMA_MODEL);
      assert.equal(harness.attrs.get("mode"), "pool");
      assert.equal(harness.elements.preflight.hidden, true);

      // Re-opening after switching to Ollama keeps banner hidden and skips redundant fetch
      requestedUrls.length = 0;
      harness.widget.open();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(requestedUrls.length, 0);
      assert.equal(harness.elements.preflight.hidden, true);
    } finally {
      globalThis.fetch = prevFetch;
      harness.restore();
    }
  });

  it("silently ignores 404 and network errors from /__feedback/health", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () => new Response("Not Found", { status: 404 })) as typeof fetch;
      harness.widget.open();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(harness.elements.preflight.hidden, true);

      globalThis.fetch = (async () => {
        throw new Error("ECONNREFUSED");
      }) as typeof fetch;
      harness.widget.open();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(harness.elements.preflight.hidden, true);
    } finally {
      globalThis.fetch = prevFetch;
      harness.restore();
    }
  });

  it("hides preflight banner once user enters a BYOK key", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ status: "broken", missingDefaultKey: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch;

      harness.widget.open();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(harness.elements.preflight.hidden, false);

      harness.elements.byokToggle.checked = true;
      harness.elements.apiKey.value = ["AIzaSy", "TestKey123456"].join("");
      (harness.widget as unknown as { syncPreflightBannerForAuth(): void }).syncPreflightBannerForAuth();
      assert.equal(harness.elements.preflight.hidden, true);
    } finally {
      globalThis.fetch = prevFetch;
      harness.restore();
    }
  });
});

describe("@cmp/exp-feedback-widget reviewer PR context preload (Guest Mode)", () => {
  it("includes reviewer-artifact in observedAttributes and formats PR explanation with secret scrubbing", () => {
    assert.ok(ExpFeedbackWidget.observedAttributes.includes("reviewer-artifact"));

    const formatted = formatReviewerPrExplanation(
      {
        id: "art_pr_01",
        featureId: "checkout",
        status: "pending_review",
        prompt: "Add express pay button with key api_key=sk-secret999",
        baseRef: "main",
        promotedBranch: "refine/checkout/art_pr_01",
        touchedFiles: ["apps/web/src/checkout.ts", "apps/web/src/cta.ts"],
        patchDiff: "--- a/apps/web/src/checkout.ts\n+++ b/apps/web/src/checkout.ts\n+export const express = true;",
        mergeability: { mergeable: true, targetRef: "main", branchName: "refine/checkout/art_pr_01" },
        testReport: {
          inlinePassed: true,
          passedCount: 3,
          totalCount: 3,
          backgroundStatus: "passed",
          backgroundSummary: "12/12 suite passed",
        },
      },
      "art_pr_01",
    );

    assert.ok(formatted.userMessage.startsWith("PR Request: Add express pay button"));
    assert.equal(formatted.userMessage.includes("sk-secret999"), false);
    assert.ok(formatted.assistantMessage.includes("main -> refine/checkout/art_pr_01"));
    assert.ok(formatted.assistantMessage.includes("Mergeable ✓"));
    assert.ok(formatted.assistantMessage.includes("apps/web/src/checkout.ts, apps/web/src/cta.ts"));
    assert.ok(formatted.assistantMessage.includes("Inline tests: 3/3 ✓"));
    assert.ok(formatted.assistantMessage.includes("Background tests: passed (12/12 suite passed)"));
    assert.equal(formatted.artifact.id, "art_pr_01");
    assert.equal(formatted.artifact.status, "pending_review");
    assert.deepEqual(formatted.artifact.changedFiles, ["apps/web/src/checkout.ts", "apps/web/src/cta.ts"]);
    assert.ok(formatted.artifact.diff?.includes("+export const express = true;"));
  });

  it("preloads PR context from reviewer-artifact attribute, sets activeArtifactId, and auto-opens drawer", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    const prevStorage = (globalThis as Record<string, unknown>).sessionStorage;
    const store = new Map<string, string>();
    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    try {
      (globalThis as Record<string, unknown>).sessionStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };
      harness.attrs.set("reviewer-artifact", "art_rev_42");
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method || "GET";
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
        requests.push({ url, method, body });

        if (url === "/__feedback/artifacts/art_rev_42") {
          return new Response(
            JSON.stringify({
              id: "art_rev_42",
              featureId: "menu-grid",
              status: "pending_review",
              prompt: "Highlight vegetarian dishes with a green leaf badge",
              baseRef: "main",
              touchedFiles: ["apps/food/src/menu.ts"],
              patchDiff: "@@ -1 +1 @@\n-badge: none\n+badge: leaf",
              mergeability: {
                mergeable: false,
                targetRef: "main",
                branchName: "refine/menu-grid/art_rev_42",
                reason: "Conflict in apps/food/src/menu.ts",
              },
              testReport: {
                inlinePassed: false,
                passedCount: 1,
                totalCount: 2,
                backgroundStatus: "running",
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url === "/__feedback/preview/active") {
          return new Response(JSON.stringify({ activeArtifactId: null }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url === "/__feedback/analyze") {
          return new Response(
            JSON.stringify({
              analysisId: "an-rev-1",
              featureId: "menu-grid",
              sentiment: { polarity: "positive", summary: "Refining PR" },
              category: "ux",
              severity: "low",
              retentionInsight: { problem: "contrast", stickinessStrategy: "Darken badge border" },
              reply: "Ready to refine on top of art_rev_42.",
              synthesizedPrompt: "Darken badge border",
              bugReportDraft: { title: "t", summary: "s" },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      harness.widget.connectedCallback();
      await new Promise((r) => setTimeout(r, 25));

      // Auto-opened the drawer
      assert.equal(harness.elements.backdrop.hidden, false);

      // Seeded user PR Request + assistant Chat Explanation + artifact card
      const userBubbles = harness.elements.messages.querySelectorAll(".msg-user");
      const assistantBubbles = harness.elements.messages.querySelectorAll(".msg-assistant");
      assert.equal(userBubbles.length, 1);
      assert.equal(assistantBubbles.length, 1);
      assert.equal(
        userBubbles[0].children[0]?.textContent,
        "PR Request: Highlight vegetarian dishes with a green leaf badge",
      );
      const explanationText = assistantBubbles[0].children[0]?.textContent ?? "";
      assert.ok(explanationText.includes("main -> refine/menu-grid/art_rev_42"));
      assert.ok(explanationText.includes("Mergeable ✗ (Conflict in apps/food/src/menu.ts)"));
      assert.ok(explanationText.includes("apps/food/src/menu.ts"));
      assert.ok(explanationText.includes("Inline tests: 1/2 ✗"));
      assert.ok(explanationText.includes("Background tests: running"));

      // Diff pre-populated from patchDiff and preview button reflects live activeArtifactId
      const diffBoxes = assistantBubbles[0].querySelectorAll(".diff-box");
      assert.equal(diffBoxes.length, 1);
      assert.ok(diffBoxes[0].textContent.includes("+badge: leaf"));
      const primaryBtns = assistantBubbles[0].querySelectorAll(".mini-btn-primary");
      assert.equal(primaryBtns[0]?.textContent, "Live Now ✓");

      // Follow-up message iterates directly on top of art_rev_42 via baseArtifactId
      harness.elements.prompt.value = "Make the badge outline darker";
      await (harness.widget as unknown as { handleSubmit(): Promise<void> }).handleSubmit();
      const analyzeReq = requests.find((r) => r.url === "/__feedback/analyze");
      assert.ok(analyzeReq, "Expected follow-up /analyze request");
      assert.equal(analyzeReq.body?.baseArtifactId, "art_rev_42");
    } finally {
      harness.widget.disconnectedCallback();
      globalThis.fetch = prevFetch;
      if (prevStorage === undefined) {
        delete (globalThis as Record<string, unknown>).sessionStorage;
      } else {
        (globalThis as Record<string, unknown>).sessionStorage = prevStorage;
      }
      harness.restore();
    }
  });

  it("detects ?guest_preview= from window.location.search, deduplicates session history, and handles 404 silently", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevStorage = (globalThis as Record<string, unknown>).sessionStorage;
    const store = new Map<string, string>();
    try {
      (globalThis as Record<string, unknown>).window = {
        location: { pathname: "/", search: "?guest_preview=art_guest_7", hash: "" },
        innerWidth: 1280,
        innerHeight: 800,
        addEventListener() {},
        removeEventListener() {},
      };
      (globalThis as Record<string, unknown>).sessionStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };

      assert.equal(harness.widget.reviewerArtifactId, "art_guest_7");

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/__feedback/artifacts/art_guest_7") {
          return new Response(
            JSON.stringify({
              id: "art_guest_7",
              status: "pending_review",
              prompt: "Add dark mode toggle",
              baseRef: "main",
              branchName: "refine/theme/art_guest_7",
              changedFiles: ["apps/web/src/theme.ts"],
              diff: "+darkMode: true",
              mergeability: { mergeable: true },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      harness.widget.connectedCallback();
      await new Promise((r) => setTimeout(r, 25));

      assert.equal(harness.elements.backdrop.hidden, false);
      assert.equal(harness.elements.messages.querySelectorAll(".msg-user").length, 1);
      assert.equal(harness.elements.messages.querySelectorAll(".msg-assistant").length, 1);

      // Calling preload again does not duplicate the seeded messages
      await (
        harness.widget as unknown as { preloadReviewerArtifactContext(): Promise<void> }
      ).preloadReviewerArtifactContext();
      assert.equal(harness.elements.messages.querySelectorAll(".msg-user").length, 1);
      assert.equal(harness.elements.messages.querySelectorAll(".msg-assistant").length, 1);

      // 404 on a different artifact fails silently without opening drawer or throwing
      store.clear();
      const harness404 = createWidgetHarness();
      try {
        harness404.attrs.set("reviewer-artifact", "art_missing_404");
        harness404.widget.connectedCallback();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(harness404.elements.backdrop.hidden, true);
        assert.equal(harness404.elements.messages.querySelectorAll(".msg-error").length, 0);
      } finally {
        harness404.widget.disconnectedCallback();
        harness404.restore();
      }
    } finally {
      harness.widget.disconnectedCallback();
      globalThis.fetch = prevFetch;
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
      if (prevStorage === undefined) {
        delete (globalThis as Record<string, unknown>).sessionStorage;
      } else {
        (globalThis as Record<string, unknown>).sessionStorage = prevStorage;
      }
      harness.restore();
    }
  });

  it("supports promotedBranch on Accept and patchDiff on artifact View Diff fetch", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/__feedback/artifacts/art_compat_1/accept") {
          return new Response(
            JSON.stringify({ ok: true, status: "promoted", promotedBranch: "refine/cart/art_compat_1" }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url === "/__feedback/artifacts/art_compat_1") {
          return new Response(
            JSON.stringify({ id: "art_compat_1", patchDiff: "+const compat = true;" }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const bubble = (
        harness.widget as unknown as {
          appendMessage(role: "assistant", text: string, opts: { artifact: { id: string } }): FakeEl | null;
        }
      ).appendMessage("assistant", "Artifact ready", { artifact: { id: "art_compat_1" } });
      assert.ok(bubble);

      // View Diff fetches patchDiff ?? diff
      const diffBtn = bubble.querySelectorAll("button").find((b) => b.textContent === "View Diff");
      assert.ok(diffBtn);
      diffBtn.click();
      await new Promise((r) => setTimeout(r, 15));
      const diffBox = bubble.querySelectorAll(".diff-box")[0];
      assert.equal(diffBox.hidden, false);
      assert.equal(diffBox.textContent, "+const compat = true;");

      // Accept reads promotedBranch ?? branchName
      const acceptBtn = bubble.querySelectorAll("button").find((b) => b.textContent === "Accept to Branch");
      assert.ok(acceptBtn);
      acceptBtn.click();
      await new Promise((r) => setTimeout(r, 15));
      const statusNote = bubble.querySelectorAll(".status-note")[0];
      assert.equal(statusNote.hidden, false);
      assert.equal(statusNote.textContent, "Accepted -> promoted to branch refine/cart/art_compat_1");
    } finally {
      globalThis.fetch = prevFetch;
      harness.restore();
    }
  });

  it("hydrates detail.conversation.turns into drawer on reviewer load with scrubbing, role filtering, and deduplication", async () => {
    const normalized = normalizeConversationTurns(
      [
        { role: "user", text: "Make allergen pills bolder" },
        { role: "assistant", text: "Updated pill weight with api_key=sk-secret999" },
        { role: "user", text: "  Make allergen pills bolder  " },
        { role: "assistant", text: "Make allergen pills bolder" },
        { role: "assistant", text: "Updated pill weight with api_key=[REDACTED]" },
        { role: "system", text: "Hidden system prompt" },
        { role: "user", text: "   \n\t " },
        { role: "assistant", text: "" },
        { role: "user", text: "Already present turn" },
      ],
      [{ role: "user", text: "Already present turn" }],
    );
    assert.deepEqual(normalized, [
      { role: "user", text: "Make allergen pills bolder" },
      { role: "assistant", text: "Updated pill weight with api_key=[REDACTED]" },
      { role: "assistant", text: "Make allergen pills bolder" },
    ]);

    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    const prevStorage = (globalThis as Record<string, unknown>).sessionStorage;
    const store = new Map<string, string>();
    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    const artifactDetail = {
      id: "art_chat_99",
      featureId: "menu-grid",
      status: "pending_review",
      prompt: "Make allergen pills bolder",
      baseRef: "main",
      promotedBranch: "refine/menu-grid/art_chat_99",
      touchedFiles: ["apps/food/src/menu.ts"],
      patchDiff: "+font-weight: 700;",
      mergeability: { mergeable: true, targetRef: "main", branchName: "refine/menu-grid/art_chat_99" },
      conversation: {
        turns: [
          { role: "user", text: "Make allergen pills bolder" },
          { role: "assistant", text: "Updated pill weight using api_key=sk-secret999" },
          { role: "user", text: "  Make allergen pills bolder  " },
          { role: "user", text: "   " },
          { role: "system", text: "Internal system instruction" },
          { role: "assistant", text: "Updated pill weight using api_key=[REDACTED]" },
          { role: "user", text: "Also add high-contrast border" },
          { role: "assistant", text: "Added 2px border" },
        ],
      },
    };
    try {
      (globalThis as Record<string, unknown>).sessionStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };
      harness.attrs.set("reviewer-artifact", "art_chat_99");
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method || "GET";
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
        requests.push({ url, method, body });

        if (url === "/__feedback/artifacts/art_chat_99") {
          return new Response(JSON.stringify(artifactDetail), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url === "/__feedback/preview/active") {
          return new Response(JSON.stringify({ activeArtifactId: null }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url === "/__feedback/analyze") {
          return new Response(
            JSON.stringify({
              analysisId: "an-chat-1",
              featureId: "menu-grid",
              sentiment: { polarity: "positive", summary: "Continuing thread" },
              category: "ux",
              severity: "low",
              retentionInsight: { problem: "contrast", stickinessStrategy: "Add focus ring" },
              reply: "Added focus ring idea.",
              synthesizedPrompt: "Add focus ring",
              bugReportDraft: { title: "t", summary: "s" },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      // 1. Fresh reviewer tab hydrates scrubbed, deduplicated turns ahead of the PR explanation artifact card
      harness.widget.connectedCallback();
      await new Promise((r) => setTimeout(r, 25));

      assert.equal(harness.elements.backdrop.hidden, false);
      const userBubbles = harness.elements.messages.querySelectorAll(".msg-user");
      const assistantBubbles = harness.elements.messages.querySelectorAll(".msg-assistant");
      assert.deepEqual(
        userBubbles.map((el) => el.children[0]?.textContent),
        [
          "Make allergen pills bolder",
          "Also add high-contrast border",
        ],
      );
      assert.equal(assistantBubbles.length, 3);
      assert.equal(assistantBubbles[0].children[0]?.textContent, "Updated pill weight using api_key=[REDACTED]");
      assert.equal(assistantBubbles[1].children[0]?.textContent, "Added 2px border");
      assert.ok(assistantBubbles[2].children[0]?.textContent.includes("main -> refine/menu-grid/art_chat_99"));
      assert.equal(assistantBubbles[2].querySelectorAll(".diff-box").length, 1);

      const savedRaw = store.get("cmp_feedback_chat_v1") ?? "";
      assert.equal(savedRaw.includes("sk-secret999"), false);
      assert.equal(savedRaw.includes("Internal system instruction"), false);
      assert.ok(savedRaw.includes("Also add high-contrast border"));

      // 2. Re-invoking preload does not duplicate hydrated turns or PR card
      await (
        harness.widget as unknown as { preloadReviewerArtifactContext(): Promise<void> }
      ).preloadReviewerArtifactContext();
      assert.equal(harness.elements.messages.querySelectorAll(".msg-user").length, 2);
      assert.equal(harness.elements.messages.querySelectorAll(".msg-assistant").length, 3);

      // 3. Follow-up turn sends hydrated server history + baseArtifactId
      harness.elements.prompt.value = "Add keyboard focus ring";
      await (harness.widget as unknown as { handleSubmit(): Promise<void> }).handleSubmit();
      const analyzeReq = requests.find((r) => r.url === "/__feedback/analyze");
      assert.ok(analyzeReq);
      assert.equal(analyzeReq.body?.baseArtifactId, "art_chat_99");
      const sentHistory = analyzeReq.body?.history as Array<{ role: string; text: string }>;
      assert.ok(sentHistory.some((t) => t.role === "user" && t.text === "Also add high-contrast border"));
      assert.ok(sentHistory.some((t) => t.role === "assistant" && t.text === "Added 2px border"));
      assert.equal(sentHistory.some((t) => t.text.includes("sk-secret999")), false);

      // 4. Reloaded tab with only the PR card in sessionStorage backfills missing prior turns in order
      store.set(
        "cmp_feedback_chat_v1",
        JSON.stringify([
          { role: "user", text: "PR Request: Make allergen pills bolder" },
          {
            role: "assistant",
            text: "PR Explanation (art_chat_99): main -> refine/menu-grid/art_chat_99",
            artifact: { id: "art_chat_99", changedFiles: ["apps/food/src/menu.ts"], diff: "+font-weight: 700;" },
          },
        ]),
      );
      const reloadedHarness = createWidgetHarness();
      try {
        reloadedHarness.attrs.set("reviewer-artifact", "art_chat_99");
        reloadedHarness.widget.connectedCallback();
        await new Promise((r) => setTimeout(r, 25));

        const ordered = reloadedHarness.elements.messages.children.map((el) => ({
          role: el.className.includes("msg-user") ? "user" : "assistant",
          text: el.children[0]?.textContent ?? "",
        }));
        assert.deepEqual(ordered, [
          { role: "user", text: "Make allergen pills bolder" },
          { role: "assistant", text: "Updated pill weight using api_key=[REDACTED]" },
          { role: "user", text: "Also add high-contrast border" },
          { role: "assistant", text: "Added 2px border" },
          { role: "user", text: "PR Request: Make allergen pills bolder" },
          { role: "assistant", text: "PR Explanation (art_chat_99): main -> refine/menu-grid/art_chat_99" },
        ]);
      } finally {
        reloadedHarness.widget.disconnectedCallback();
        reloadedHarness.restore();
      }
    } finally {
      harness.widget.disconnectedCallback();
      globalThis.fetch = prevFetch;
      if (prevStorage === undefined) {
        delete (globalThis as Record<string, unknown>).sessionStorage;
      } else {
        (globalThis as Record<string, unknown>).sessionStorage = prevStorage;
      }
      harness.restore();
    }
  });
});

describe("@cmp/exp-feedback-widget first-class Submit PR flow", () => {
  it("validates prUrl strictly to http(s) URLs and scrubs secrets in URLs and dry-run CLI commands", () => {
    assert.equal(
      sanitizeSafeHttpUrl("https://github.com/acme/food-app/pull/42"),
      "https://github.com/acme/food-app/pull/42",
    );
    assert.equal(
      sanitizeSafeHttpUrl("  http://localhost:8787/pr/1  "),
      "http://localhost:8787/pr/1",
    );
    assert.equal(sanitizeSafeHttpUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeSafeHttpUrl("data:text/html,<script>alert(1)</script>"), null);
    assert.equal(sanitizeSafeHttpUrl("ftp://github.com/acme/repo/pull/1"), null);
    assert.equal(sanitizeSafeHttpUrl(""), null);
    assert.equal(sanitizeSafeHttpUrl(undefined), null);

    const fakeApiKey = ["sk", "secret1234567890"].join("-");
    const scrubbedUrl = sanitizeSafeHttpUrl(
      `https://github.com/acme/food-app/pull/9?api_key=${fakeApiKey}`,
    );
    assert.ok(scrubbedUrl);
    assert.equal(scrubbedUrl.includes(fakeApiKey), false);

    const cmd = formatPrDryRunCommand(
      "git push -u origin refine/cart/art_1",
      'gh pr create --repo acme/food --head refine/cart/art_1 --title "Add key ghp_secret1234567890abcdef"',
    );
    assert.ok(cmd.startsWith("git push -u origin refine/cart/art_1 && gh pr create"));
    assert.equal(cmd.includes("ghp_secret1234567890abcdef"), false);
    assert.ok(cmd.includes("[REDACTED]"));
  });

  it("renders Submit PR on artifact cards and in #efw-preview-bar in normal (non-Dev) mode", () => {
    const harness = createWidgetHarness();
    try {
      // Render real widget template and verify #efw-bar-submit-pr is NOT gated by dev-only
      (harness.widget as unknown as { render(): void }).render();
      const html = harness.getRenderedHtml();
      const barMatch = /<div id="efw-preview-bar"[\s\S]*?<\/div>/.exec(html);
      assert.ok(barMatch, "Expected #efw-preview-bar markup in rendered shadow template");
      const barHtml = barMatch[0];
      const submitBtnTag = /<button id="efw-bar-submit-pr"[^>]*>Submit PR<\/button>/.exec(barHtml);
      assert.ok(submitBtnTag, "Expected #efw-bar-submit-pr button inside #efw-preview-bar");
      assert.equal(
        submitBtnTag[0].includes("dev-only"),
        false,
        "#efw-bar-submit-pr must be visible in normal (non-Dev) mode",
      );
      assert.ok(
        /<button id="efw-bar-accept"[^>]*dev-only[^>]*>Accept to Branch<\/button>/.test(barHtml),
        "Accept to Branch should remain Dev Mode only",
      );

      // Render an artifact card in normal mode (devMode = false)
      const bubble = (
        harness.widget as unknown as {
          appendMessage(
            role: "assistant",
            text: string,
            opts: { artifact: { id: string } },
          ): FakeEl | null;
        }
      ).appendMessage("assistant", "Prototype ready", { artifact: { id: "art_normal_1" } });
      assert.ok(bubble);

      const actionsRow = bubble.querySelectorAll(".actions-row")[0];
      assert.ok(actionsRow);
      assert.equal(actionsRow.children[0]?.textContent, "Switch to This Version");
      assert.equal(actionsRow.children[1]?.textContent, "Submit PR");
      assert.equal(actionsRow.children[1]?.getAttribute("data-action"), "submit-pr");
      assert.equal(actionsRow.children[1]?.disabled, false);
      assert.equal(
        actionsRow.children[1]?.className.split(/\s+/).includes("dev-only"),
        false,
        "Artifact card Submit PR button must be visible in normal (non-Dev) mode",
      );

      // Pre-existing art.prUrl renders disabled PR #N Opened ✓ button + clickable GitHub PR link
      const submittedBubble = (
        harness.widget as unknown as {
          appendMessage(
            role: "assistant",
            text: string,
            opts: { artifact: { id: string; prUrl: string; prNumber: number } },
          ): FakeEl | null;
        }
      ).appendMessage("assistant", "Already submitted", {
        artifact: {
          id: "art_already_1",
          prUrl: "https://github.com/acme/food/pull/77",
          prNumber: 77,
        },
      });
      assert.ok(submittedBubble);
      const submittedBtn = submittedBubble.querySelectorAll('[data-action="submit-pr"]')[0];
      assert.equal(submittedBtn?.textContent, "PR #77 Opened ✓");
      assert.equal(submittedBtn?.disabled, true);
      assert.ok(submittedBtn?.className.split(/\s+/).includes("mini-btn-pr"));
      const existingLink = submittedBubble.querySelectorAll("a")[0];
      assert.ok(existingLink, "Expected clickable PR link when art.prUrl is already set");
      assert.equal(existingLink.getAttribute("href"), "https://github.com/acme/food/pull/77");
      assert.equal(existingLink.getAttribute("target"), "_blank");
      assert.equal(existingLink.getAttribute("rel"), "noopener noreferrer");
      assert.equal(existingLink.textContent, "Open PR #77 on GitHub ↗");

      // Pre-existing art.prUrl without prNumber renders PR Opened ✓ and Open PR on GitHub ↗
      const unnumberedBubble = (
        harness.widget as unknown as {
          appendMessage(
            role: "assistant",
            text: string,
            opts: { artifact: { id: string; prUrl: string } },
          ): FakeEl | null;
        }
      ).appendMessage("assistant", "Already submitted unnumbered", {
        artifact: {
          id: "art_already_2",
          prUrl: "https://github.com/acme/food/pull/78",
        },
      });
      assert.ok(unnumberedBubble);
      const unnumberedBtn = unnumberedBubble.querySelectorAll('[data-action="submit-pr"]')[0];
      assert.equal(unnumberedBtn?.textContent, "PR Opened ✓");
      assert.equal(unnumberedBtn?.disabled, true);
      assert.equal(unnumberedBubble.querySelectorAll("a")[0]?.textContent, "Open PR on GitHub ↗");
    } finally {
      harness.restore();
    }
  });

  it("handles 201 github_pr: POSTs confirmPush, disables button, renders clickable PR link, and persists history", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    const prevStorage = (globalThis as Record<string, unknown>).sessionStorage;
    const store = new Map<string, string>();
    const requests: Array<{ url: string; method: string; contentType: string | null; body: Record<string, unknown> }> = [];
    try {
      (globalThis as Record<string, unknown>).sessionStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method || "GET";
        const headers = new Headers(init?.headers);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        requests.push({ url, method, contentType: headers.get("content-type"), body });

        if (url === "/__feedback/artifacts/art_live_1/open-pr") {
          return new Response(
            JSON.stringify({
              ok: true,
              mode: "github_pr",
              prUrl: "https://github.com/acme/food-app/pull/88",
              prNumber: 88,
              branchName: "refine/menu/art_live_1",
            }),
            { status: 201, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const art: {
        id: string;
        status?: string;
        branchName?: string;
        prUrl?: string;
        prNumber?: number;
      } = { id: "art_live_1" };
      (
        harness.widget as unknown as {
          history: Array<{ role: "assistant"; text: string; artifact: typeof art }>;
        }
      ).history.push({ role: "assistant", text: "Ready", artifact: art });

      const bubble = (
        harness.widget as unknown as {
          appendMessage(role: "assistant", text: string, opts: { artifact: typeof art }): FakeEl | null;
        }
      ).appendMessage("assistant", "Ready", { artifact: art });
      assert.ok(bubble);

      const submitPrBtn = bubble.querySelectorAll('[data-action="submit-pr"]')[0];
      assert.ok(submitPrBtn);
      assert.equal(submitPrBtn.textContent, "Submit PR");

      submitPrBtn.click();
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(requests.length, 1);
      assert.equal(requests[0].url, "/__feedback/artifacts/art_live_1/open-pr");
      assert.equal(requests[0].method, "POST");
      assert.equal(requests[0].contentType, "application/json");
      assert.deepEqual(requests[0].body, { confirmPush: true });

      assert.equal(art.prUrl, "https://github.com/acme/food-app/pull/88");
      assert.equal(art.prNumber, 88);
      assert.equal(art.status, "promoted");
      assert.equal(art.branchName, "refine/menu/art_live_1");

      assert.equal(submitPrBtn.textContent, "PR #88 Opened ✓");
      assert.equal(submitPrBtn.disabled, true);
      assert.ok(submitPrBtn.className.split(/\s+/).includes("mini-btn-pr"));

      const statusNote = bubble.querySelectorAll(".status-note")[0];
      assert.equal(statusNote.hidden, false);
      const prLink = statusNote.querySelectorAll("a")[0];
      assert.ok(prLink, "Expected clickable GitHub PR link inside statusEl");
      assert.equal(prLink.getAttribute("href"), "https://github.com/acme/food-app/pull/88");
      assert.equal(prLink.getAttribute("target"), "_blank");
      assert.equal(prLink.getAttribute("rel"), "noopener noreferrer");
      assert.equal(prLink.textContent, "Open PR #88 on GitHub ↗");

      // Persisted in sessionStorage and restored on fresh widget load
      const savedRaw = store.get("cmp_feedback_chat_v1");
      assert.ok(savedRaw, "Expected session history to be saved");
      assert.ok(savedRaw.includes("https://github.com/acme/food-app/pull/88"));

      const restoredHarness = createWidgetHarness();
      try {
        (restoredHarness.widget as unknown as { restoreSessionHistory(): void }).restoreSessionHistory();
        const restoredBtn = restoredHarness.elements.messages.querySelectorAll('[data-action="submit-pr"]')[0];
        const restoredLink = restoredHarness.elements.messages.querySelectorAll("a")[0];
        assert.equal(restoredBtn?.textContent, "PR #88 Opened ✓");
        assert.equal(restoredBtn?.disabled, true);
        assert.equal(restoredLink?.getAttribute("href"), "https://github.com/acme/food-app/pull/88");
        assert.equal(restoredLink?.textContent, "Open PR #88 on GitHub ↗");
      } finally {
        restoredHarness.restore();
      }
    } finally {
      globalThis.fetch = prevFetch;
      if (prevStorage === undefined) {
        delete (globalThis as Record<string, unknown>).sessionStorage;
      } else {
        (globalThis as Record<string, unknown>).sessionStorage = prevStorage;
      }
      harness.restore();
    }
  });

  it("rejects unsafe non-http(s) prUrl in 201 github_pr without setting href and re-enables button", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            mode: "github_pr",
            prUrl: "javascript:alert(document.cookie)",
            prNumber: 99,
            branchName: "refine/menu/art_xss_1",
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        )) as typeof fetch;

      const bubble = (
        harness.widget as unknown as {
          appendMessage(role: "assistant", text: string, opts: { artifact: { id: string } }): FakeEl | null;
        }
      ).appendMessage("assistant", "Ready", { artifact: { id: "art_xss_1" } });
      assert.ok(bubble);

      const submitPrBtn = bubble.querySelectorAll('[data-action="submit-pr"]')[0];
      submitPrBtn.click();
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(submitPrBtn.disabled, false);
      assert.equal(submitPrBtn.textContent, "Submit PR");
      const statusNote = bubble.querySelectorAll(".status-note")[0];
      assert.equal(statusNote.hidden, false);
      assert.equal(statusNote.querySelectorAll("a").length, 0);
      assert.ok(statusNote.textContent.includes("unsafe PR URL"));
    } finally {
      globalThis.fetch = prevFetch;
      harness.restore();
    }
  });

  it("handles 200 dry_run honestly: warning button, collapsed CLI details, review link, amber top bar, and retry to live github_pr", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const copied: string[] = [];
    try {
      Object.defineProperty(globalThis, "navigator", {
        value: {
          clipboard: {
            writeText: async (text: string) => {
              copied.push(text);
            },
          },
        },
        configurable: true,
      });

      let attempt = 0;
      globalThis.fetch = (async () => {
        attempt += 1;
        if (attempt === 1) {
          return new Response(
            JSON.stringify({
              ok: true,
              mode: "dry_run",
              branchName: "refine/menu/art_dry_2",
              gitPushCommand: "git push -u origin refine/menu/art_dry_2",
              ghPrCommand: 'gh pr create --head refine/menu/art_dry_2 --title "Refine menu"',
              reason: "Missing GITHUB_TOKEN and FEEDBACK_GITHUB_REPO",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (attempt === 2) {
          return new Response(
            JSON.stringify({ error: "Temporary GitHub outage" }),
            { status: 502, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            mode: "github_pr",
            prUrl: "https://github.com/acme/food-app/pull/91",
            prNumber: 91,
            branchName: "refine/menu/art_dry_2",
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch;

      (harness.widget as unknown as { activeArtifactId: string }).activeArtifactId = "art_dry_2";
      const art: { id: string; status?: string; branchName?: string; prUrl?: string; prNumber?: number } = {
        id: "art_dry_2",
      };
      const bubble = (
        harness.widget as unknown as {
          appendMessage(role: "assistant", text: string, opts: { artifact: typeof art }): FakeEl | null;
        }
      ).appendMessage("assistant", "Ready", { artifact: art });
      assert.ok(bubble);

      const submitPrBtn = bubble.querySelectorAll('[data-action="submit-pr"]')[0];
      submitPrBtn.click();
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(art.status, "promoted");
      assert.equal(art.branchName, "refine/menu/art_dry_2");
      assert.equal(submitPrBtn.textContent, "Local Only (Not on GitHub)");
      assert.equal(submitPrBtn.textContent.includes("PR Ready ✓"), false);
      assert.equal(submitPrBtn.disabled, false);
      assert.ok(submitPrBtn.className.split(/\s+/).includes("mini-btn-warn"));
      assert.equal(submitPrBtn.className.split(/\s+/).includes("mini-btn-pr"), false);

      // Top bar reflects amber local-only state (never green "Branch ... ready")
      assert.equal(harness.elements.barSubmitPr.textContent, "Local Only (Not on GitHub)");
      assert.equal(harness.elements.barSubmitPr.disabled, false);
      assert.ok(harness.elements.barSubmitPr.className.split(/\s+/).includes("bar-btn-warn"));
      assert.equal(harness.elements.barSubmitPr.className.split(/\s+/).includes("bar-btn-pr"), false);
      assert.equal(harness.elements.barPrStatus.hidden, false);
      assert.ok(harness.elements.barPrStatus.className.split(/\s+/).includes("bar-status-warn"));
      const barNote = harness.elements.barPrStatus.querySelectorAll("span")[0];
      assert.equal(barNote?.textContent, "Not on GitHub (local branch)");
      const barReviewLink = harness.elements.barPrStatus.querySelectorAll("a")[0];
      assert.equal(barReviewLink?.textContent, "Review ↗");
      assert.equal(barReviewLink?.getAttribute("href"), "/__feedback/review?id=art_dry_2");

      const statusNote = bubble.querySelectorAll(".status-note")[0];
      assert.equal(statusNote.hidden, false);
      const msgEl = statusNote.querySelectorAll(".pr-dry-run-msg")[0];
      assert.equal(
        msgEl?.textContent,
        "Not submitted to GitHub — saved on local branch refine/menu/art_dry_2. Connect GitHub (GITHUB_TOKEN + repo remote) for 1-click PR creation.",
      );

      // Open Triage Review ↗ is directly clickable outside <details>
      const directActionRow = statusNote.children.find((c) => c.className === "actions-row");
      const reviewLink = directActionRow?.querySelectorAll("a")[0];
      assert.ok(reviewLink, "Expected directly clickable triage review link outside <details>");
      assert.equal(reviewLink.textContent, "Open Triage Review ↗");
      assert.equal(reviewLink.getAttribute("href"), "/__feedback/review?id=art_dry_2");
      assert.equal(reviewLink.getAttribute("target"), "_blank");
      assert.equal(reviewLink.getAttribute("rel"), "noopener noreferrer");

      // CLI snippet + Copy PR Command are collapsed inside <details class="pr-cli-details">
      const detailsEl = statusNote.querySelectorAll("details")[0];
      assert.ok(detailsEl, "Expected collapsed <details> wrapper for manual CLI commands");
      assert.equal(detailsEl.className, "pr-cli-details");
      assert.equal(detailsEl.getAttribute("open"), null, "Manual CLI <details> must start collapsed");
      const summaryEl = detailsEl.querySelectorAll("summary")[0];
      assert.equal(summaryEl?.textContent, "Manual CLI commands");

      const codeEl = detailsEl.querySelectorAll("code")[0];
      const expectedCmd =
        'git push -u origin refine/menu/art_dry_2 && gh pr create --head refine/menu/art_dry_2 --title "Refine menu"';
      assert.equal(codeEl?.textContent, expectedCmd);

      const copyBtn = detailsEl.querySelectorAll('[data-action="copy-pr-command"]')[0];
      assert.ok(copyBtn, "Expected Copy PR Command button inside <details>");
      assert.equal(copyBtn.textContent, "Copy PR Command");
      copyBtn.click();
      await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(copied, [expectedCmd]);
      assert.equal(copyBtn.textContent, "Copied ✓");

      // Retry fails -> preserves warning button label and style so user can retry again
      submitPrBtn.click();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(submitPrBtn.disabled, false);
      assert.equal(submitPrBtn.textContent, "Local Only (Not on GitHub)");
      assert.ok(submitPrBtn.className.split(/\s+/).includes("mini-btn-warn"));
      assert.ok(harness.elements.barSubmitPr.className.split(/\s+/).includes("bar-btn-warn"));

      // Retry succeeds with live github_pr -> switches both buttons to green disabled PR #91 Opened ✓
      submitPrBtn.click();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(submitPrBtn.disabled, true);
      assert.equal(submitPrBtn.textContent, "PR #91 Opened ✓");
      assert.ok(submitPrBtn.className.split(/\s+/).includes("mini-btn-pr"));
      assert.equal(submitPrBtn.className.split(/\s+/).includes("mini-btn-warn"), false);
      assert.equal(harness.elements.barSubmitPr.disabled, true);
      assert.equal(harness.elements.barSubmitPr.textContent, "PR #91 Opened ✓");
      assert.ok(harness.elements.barSubmitPr.className.split(/\s+/).includes("bar-btn-pr"));
      assert.equal(statusNote.querySelectorAll("a")[0]?.textContent, "Open PR #91 on GitHub ↗");
      assert.equal(harness.elements.barPrStatus.querySelectorAll("a")[0]?.textContent, "Open PR #91 on GitHub ↗");
      assert.equal(harness.elements.barPrStatus.className.split(/\s+/).includes("bar-status-warn"), false);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevNavigator) {
        Object.defineProperty(globalThis, "navigator", prevNavigator);
      }
      harness.restore();
    }
  });

  it("handles 409 conflict: scrubs secrets, shows human-readable error inline, and re-enables button", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            error:
              'Artifact "art_err_3" was rejected and cannot be sent to a GitHub PR (leaked ghp_secret1234567890abcd).',
          }),
          { status: 409, headers: { "content-type": "application/json" } },
        )) as typeof fetch;

      const bubble = (
        harness.widget as unknown as {
          appendMessage(role: "assistant", text: string, opts: { artifact: { id: string } }): FakeEl | null;
        }
      ).appendMessage("assistant", "Ready", { artifact: { id: "art_err_3" } });
      assert.ok(bubble);

      const submitPrBtn = bubble.querySelectorAll('[data-action="submit-pr"]')[0];
      submitPrBtn.click();
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(submitPrBtn.disabled, false);
      assert.equal(submitPrBtn.textContent, "Submit PR");

      const statusNote = bubble.querySelectorAll(".status-note")[0];
      assert.equal(statusNote.hidden, false);
      assert.ok(statusNote.className.includes("status-note-error"));
      assert.ok(statusNote.textContent.includes("HTTP 409"));
      assert.ok(statusNote.textContent.includes('Artifact "art_err_3" was rejected'));
      assert.equal(statusNote.textContent.includes("ghp_secret1234567890abcd"), false);
      assert.equal(statusNote.textContent.includes('{"error"'), false);
      assert.ok(statusNote.textContent.includes("[REDACTED]"));
    } finally {
      globalThis.fetch = prevFetch;
      harness.restore();
    }
  });

  it("clicking #efw-bar-submit-pr opens drawer, POSTs /open-pr, and updates both preview bar and drawer", async () => {
    const harness = createWidgetHarness();
    const prevFetch = globalThis.fetch;
    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    try {
      // Wire real render() click listener onto #efw-bar-submit-pr
      (harness.widget as unknown as { render(): void }).render();

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method || "GET";
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
        requests.push({ url, method, body });

        if (url === "/__feedback/preview/active") {
          return new Response(JSON.stringify({ activeArtifactId: "art_bar_7" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url === "/__feedback/artifacts/art_bar_7/open-pr") {
          return new Response(
            JSON.stringify({
              ok: true,
              mode: "github_pr",
              prUrl: "https://github.com/acme/food-app/pull/105",
              prNumber: 105,
              branchName: "refine/header/art_bar_7",
            }),
            { status: 201, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      await (harness.widget as unknown as { syncActivePreviewBar(): Promise<void> }).syncActivePreviewBar();
      assert.equal(harness.elements.previewBar.hidden, false);
      assert.equal(harness.elements.barSubmitPr.disabled, false);
      assert.equal(harness.elements.backdrop.hidden, true);

      harness.elements.barSubmitPr.click();
      await new Promise((r) => setTimeout(r, 25));

      // Drawer auto-opened so user sees PR link right away
      assert.equal(harness.elements.backdrop.hidden, false);

      const openPrReq = requests.find((r) => r.url === "/__feedback/artifacts/art_bar_7/open-pr");
      assert.ok(openPrReq, "Expected POST /__feedback/artifacts/art_bar_7/open-pr from preview bar");
      assert.equal(openPrReq.method, "POST");
      assert.deepEqual(openPrReq.body, { confirmPush: true });

      // Both preview bar and drawer show opened state + clickable GitHub PR link
      assert.equal(harness.elements.barSubmitPr.disabled, true);
      assert.equal(harness.elements.barSubmitPr.textContent, "PR #105 Opened ✓");
      assert.ok(harness.elements.barSubmitPr.className.split(/\s+/).includes("bar-btn-pr"));
      assert.equal(harness.elements.barPrStatus.hidden, false);
      const barLink = harness.elements.barPrStatus.querySelectorAll("a")[0];
      assert.equal(barLink?.getAttribute("href"), "https://github.com/acme/food-app/pull/105");
      assert.equal(barLink?.textContent, "Open PR #105 on GitHub ↗");

      const drawerLink = harness.elements.messages.querySelectorAll("a")[0];
      assert.equal(drawerLink?.getAttribute("href"), "https://github.com/acme/food-app/pull/105");
      assert.equal(drawerLink?.textContent, "Open PR #105 on GitHub ↗");
    } finally {
      globalThis.fetch = prevFetch;
      harness.restore();
    }
  });

  it("toggles document.documentElement.dataset.efwDrawerOpen on open/close/disconnect", () => {
    const harness = createWidgetHarness();
    const doc = document as unknown as { documentElement?: { dataset?: Record<string, string | undefined> } };
    const hadDocEl = "documentElement" in doc;
    const prevDocEl = doc.documentElement;
    const dataset: Record<string, string | undefined> = {};
    doc.documentElement = { dataset };
    try {
      harness.widget.open();
      assert.equal(dataset.efwDrawerOpen, "true");
      harness.widget.close();
      assert.equal(dataset.efwDrawerOpen, undefined);
      harness.widget.open();
      assert.equal(dataset.efwDrawerOpen, "true");
      harness.widget.disconnectedCallback();
      assert.equal(dataset.efwDrawerOpen, undefined);
    } finally {
      if (hadDocEl) {
        doc.documentElement = prevDocEl;
      } else {
        delete doc.documentElement;
      }
      harness.restore();
    }
  });
});
