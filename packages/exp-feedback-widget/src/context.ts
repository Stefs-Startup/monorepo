import {
  MAX_CONSOLE_ERRORS,
  MAX_DOM_SNIPPET_LENGTH,
  scrubFeedbackContext,
  scrubSecrets,
  type ConsoleErrorEntry,
  type FeedbackContext,
  type FeedbackViewport,
} from "@cmp/exp-feedback-core";

export interface ElementLike {
  readonly tagName: string;
  readonly id?: string;
  readonly className?: string;
  readonly outerHTML?: string;
  readonly parentElement?: ElementLike | null;
  getAttribute?(name: string): string | null;
}

export class ConsoleErrorRing {
  private readonly maxSize: number;
  private readonly items: ConsoleErrorEntry[] = [];

  constructor(maxSize = MAX_CONSOLE_ERRORS) {
    this.maxSize = Math.max(1, Math.min(maxSize, MAX_CONSOLE_ERRORS));
  }

  push(level: "error" | "warn", rawMessage: string, timestamp = new Date().toISOString()): void {
    const message = scrubSecrets(String(rawMessage ?? ""));
    this.items.push({ timestamp, level, message });
    while (this.items.length > this.maxSize) {
      this.items.shift();
    }
  }

  entries(): readonly ConsoleErrorEntry[] {
    return this.items.slice();
  }

  clear(): void {
    this.items.length = 0;
  }

  get size(): number {
    return this.items.length;
  }
}

export function resolveFeatureId(
  target: ElementLike | null | undefined,
  fallbackFeatureId = "default",
): string {
  let current: ElementLike | null | undefined = target;
  let depth = 0;
  while (current && depth < 32) {
    const attr = current.getAttribute?.("data-feature-id");
    if (attr && attr.trim().length > 0) {
      return attr.trim();
    }
    current = current.parentElement;
    depth += 1;
  }
  return fallbackFeatureId.trim() || "default";
}

export function buildCssSelector(target: ElementLike | null | undefined): string {
  if (!target) {
    return "body";
  }
  const parts: string[] = [];
  let current: ElementLike | null | undefined = target;
  let depth = 0;

  while (current && depth < 5) {
    const tag = (current.tagName || "div").toLowerCase();
    if (current.id && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(current.id)) {
      parts.unshift(`${tag}#${current.id}`);
      break;
    }
    const classes =
      typeof current.className === "string"
        ? current.className
            .trim()
            .split(/\s+/)
            .filter((c) => /^[A-Za-z_-][A-Za-z0-9_-]*$/.test(c))
            .slice(0, 2)
        : [];
    const suffix = classes.length > 0 ? `.${classes.join(".")}` : "";
    parts.unshift(`${tag}${suffix}`);
    current = current.parentElement;
    depth += 1;
  }

  return parts.join(" > ") || "body";
}

export function sanitizeDomSnippet(rawHtml: string): string {
  if (!rawHtml) {
    return "";
  }
  const withoutScripts = rawHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  const scrubbed = scrubSecrets(withoutScripts);
  return scrubbed.length > MAX_DOM_SNIPPET_LENGTH
    ? `${scrubbed.slice(0, MAX_DOM_SNIPPET_LENGTH)}...[TRUNCATED]`
    : scrubbed;
}

export interface CaptureContextInput {
  readonly target?: ElementLike | null;
  readonly fallbackFeatureId?: string;
  readonly route?: string;
  readonly consoleErrors?: readonly ConsoleErrorEntry[];
  readonly viewport?: FeedbackViewport;
}

export function captureFeedbackContext(input: CaptureContextInput): FeedbackContext {
  const featureId = resolveFeatureId(input.target, input.fallbackFeatureId);
  const selector = buildCssSelector(input.target);
  const domSnippet = sanitizeDomSnippet(input.target?.outerHTML ?? "");
  const route = input.route ?? "/";

  return scrubFeedbackContext({
    featureId,
    route,
    selector,
    domSnippet,
    consoleErrors: input.consoleErrors ?? [],
    ...(input.viewport ? { viewport: input.viewport } : {}),
  });
}
