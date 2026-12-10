import type {
  ConsoleErrorEntry,
  FeedbackContext,
  ModelConfig,
  SafeModelConfig,
} from "./types.js";

export const REDACTED_TOKEN = "[REDACTED]";
export const MAX_CONSOLE_ERRORS = 20;
export const MAX_DOM_SNIPPET_LENGTH = 8192;

interface RedactionRule {
  readonly pattern: RegExp;
  readonly replace: string | ((match: string, ...groups: string[]) => string);
}

const REDACTION_RULES: readonly RedactionRule[] = [
  // Bearer authorization tokens
  {
    pattern: /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
    replace: `Bearer ${REDACTED_TOKEN}`,
  },
  // Google OAuth2 access tokens
  {
    pattern: /\bya29\.[A-Za-z0-9._-]+/g,
    replace: REDACTED_TOKEN,
  },
  // Anthropic keys (must run before generic sk- rule)
  {
    pattern: /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
    replace: REDACTED_TOKEN,
  },
  // OpenAI / OpenRouter / Stripe sk- keys
  {
    pattern: /\bsk-(?:proj-|or-v1-|live-|test-)?[A-Za-z0-9_-]{8,}/g,
    replace: REDACTED_TOKEN,
  },
  // Google / Gemini API keys (classic AIza... and newer AQ....)
  {
    pattern: /\bAIza[0-9A-Za-z_-]{16,}/g,
    replace: REDACTED_TOKEN,
  },
  {
    pattern: /\bAQ\.[A-Za-z0-9._-]{12,}/g,
    replace: REDACTED_TOKEN,
  },
  // GitHub fine-grained PATs
  {
    pattern: /\bgithub_pat_[A-Za-z0-9_]{16,}/g,
    replace: REDACTED_TOKEN,
  },
  // GitHub classic PATs
  {
    pattern: /\bghp_[A-Za-z0-9]{16,}/g,
    replace: REDACTED_TOKEN,
  },
  // Query-string or assignment API keys (api_key=..., apiKey=...)
  {
    pattern: /(\b(?:api[_-]?key|apikey|access[_-]?token|secret[_-]?key)\s*[=:]\s*["']?)[^\s"'&;,}]+(["']?)/gi,
    replace: (_match: string, prefix: string, suffix: string) =>
      `${prefix}${REDACTED_TOKEN}${suffix}`,
  },
  // Email addresses
  {
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replace: REDACTED_TOKEN,
  },
];

/**
 * Redacts LLM API keys, OAuth/Bearer tokens, GitHub PATs, api_key assignments,
 * and email addresses from arbitrary text.
 */
export function scrubSecrets(input: string): string {
  if (typeof input !== "string" || input.length === 0) {
    return "";
  }
  let output = input;
  for (const rule of REDACTION_RULES) {
    output =
      typeof rule.replace === "string"
        ? output.replace(rule.pattern, rule.replace)
        : output.replace(rule.pattern, rule.replace);
  }
  return output;
}

/**
 * Returns a scrubbed, bounded copy of FeedbackContext safe for storage and LLM prompts.
 */
export function scrubFeedbackContext(context: FeedbackContext): FeedbackContext {
  const boundedErrors: ConsoleErrorEntry[] = (context.consoleErrors ?? [])
    .slice(-MAX_CONSOLE_ERRORS)
    .map((entry) => ({
      timestamp: entry.timestamp,
      level: entry.level === "warn" ? "warn" : "error",
      message: scrubSecrets(entry.message),
    }));

  const scrubbedDom = scrubSecrets(context.domSnippet ?? "");
  const boundedDom =
    scrubbedDom.length > MAX_DOM_SNIPPET_LENGTH
      ? `${scrubbedDom.slice(0, MAX_DOM_SNIPPET_LENGTH)}...[TRUNCATED]`
      : scrubbedDom;

  return {
    featureId: context.featureId,
    route: scrubSecrets(context.route ?? ""),
    selector: scrubSecrets(context.selector ?? ""),
    domSnippet: boundedDom,
    consoleErrors: boundedErrors,
    ...(context.viewport ? { viewport: { ...context.viewport } } : {}),
  };
}

/**
 * Strips ephemeral BYOK secrets before persisting or logging ModelConfig.
 */
export function stripModelConfigSecrets(config: ModelConfig): SafeModelConfig {
  const { apiKey: _omitted, ...safe } = config;
  return safe;
}
