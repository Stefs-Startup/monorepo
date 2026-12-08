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
  resolveFeatureId,
  sanitizeDomSnippet,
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
      'id="efw-preview-bar"',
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
      "attachFeedbackTrigger",
    ]) {
      assert.ok(code.includes(marker), `Expected dist/widget.js to include ${marker}`);
    }

    // Verify valid ESM syntax by importing it in Node
    const mod = await import(pathToFileURL(bundlePath).href);
    assert.equal(typeof mod.ExpFeedbackWidget, "function");
    assert.equal(typeof mod.CmpFeedbackElement, "function");
    assert.equal(mod.CMP_WIDGET_TAG_NAME, "cmp-feedback");
    assert.equal(typeof mod.attachFeedbackTrigger, "function");
  });
});
