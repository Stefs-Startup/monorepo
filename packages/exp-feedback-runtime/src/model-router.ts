import {
  scrubFeedbackContext,
  scrubSecrets,
  type FeatureManifest,
  type FeedbackSubmission,
  type ModelConfig,
  type ModelProvider,
  type PatchFileChange,
} from "@cmp/exp-feedback-core";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface ModelRouterOptions {
  readonly fetchImpl?: FetchLike;
  readonly poolCredentials?: Partial<Record<ModelProvider, string>>;
  readonly defaultTimeoutMs?: number;
}

export interface ModelPatchPlan {
  readonly changes: readonly PatchFileChange[];
  readonly summary?: string;
}

export class ModelRouterError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(scrubSecrets(message));
    this.name = "ModelRouterError";
    this.statusCode = statusCode;
  }
}

const DEFAULT_BASE_URLS: Record<ModelProvider, string> = {
  ollama: "http://127.0.0.1:11434/v1/chat/completions",
  openai: "https://api.openai.com/v1/chat/completions",
  anthropic: "https://api.anthropic.com/v1/messages",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
};

function resolveApiKey(
  config: ModelConfig,
  poolCredentials?: Partial<Record<ModelProvider, string>>,
): string | undefined {
  if (config.mode === "byok") {
    return config.apiKey?.trim() || undefined;
  }
  const fromPool = poolCredentials?.[config.provider];
  if (fromPool) {
    return fromPool;
  }
  switch (config.provider) {
    case "openai":
      return process.env.OPENAI_API_KEY;
    case "anthropic":
      return process.env.ANTHROPIC_API_KEY;
    case "gemini":
      return process.env.GEMINI_API_KEY;
    case "ollama":
      return undefined;
  }
}

function buildSystemPrompt(manifest: FeatureManifest): string {
  return [
    "You are a scoped beta UI refinement assistant.",
    `Feature ID: ${manifest.featureId}`,
    `Allowed file globs: ${manifest.allowedGlobs.join(", ")}`,
    'Respond ONLY with a JSON object of the shape {"summary":"...","changes":[{"path":"relative/path","action":"modify|create|delete","content":"full file content"}]}.',
    "Never propose paths outside allowedGlobs.",
  ].join("\n");
}

function buildUserPrompt(submission: FeedbackSubmission): string {
  return JSON.stringify(
    {
      prompt: scrubSecrets(submission.prompt),
      context: scrubFeedbackContext(submission.context),
    },
    null,
    2,
  );
}

function extractJsonText(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return raw.trim();
}

function parsePatchPlan(rawContent: string): ModelPatchPlan {
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonText(rawContent));
  } catch {
    throw new ModelRouterError("Model response was not valid JSON.", 502);
  }

  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { changes?: unknown }).changes)) {
    throw new ModelRouterError("Model JSON must include a changes[] array.", 502);
  }

  const rawChanges = (parsed as { changes: unknown[]; summary?: unknown }).changes;
  const changes: PatchFileChange[] = [];
  for (const item of rawChanges) {
    if (!item || typeof item !== "object") {
      throw new ModelRouterError("Invalid change entry in model response.", 502);
    }
    const rec = item as Record<string, unknown>;
    const filePath = typeof rec.path === "string" ? rec.path : "";
    const action = rec.action;
    if (action !== "modify" && action !== "create" && action !== "delete") {
      throw new ModelRouterError(`Unsupported change action "${String(action)}".`, 502);
    }
    changes.push({
      path: filePath,
      action,
      ...(typeof rec.content === "string" ? { content: rec.content } : {}),
    });
  }

  const summary =
    typeof (parsed as { summary?: unknown }).summary === "string"
      ? scrubSecrets((parsed as { summary: string }).summary)
      : undefined;

  return { changes, ...(summary ? { summary } : {}) };
}

/**
 * Raw OpenAI-compatible fetch() router supporting Ollama, OpenAI, Anthropic, and Gemini.
 * BYOK keys are used strictly in-memory for the single upstream request and never leaked.
 */
export async function generatePatchPlan(
  submission: FeedbackSubmission,
  manifest: FeatureManifest,
  modelConfig: ModelConfig,
  options: ModelRouterOptions = {},
): Promise<ModelPatchPlan> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new ModelRouterError("Global fetch() is unavailable in this runtime.", 500);
  }

  const apiKey = resolveApiKey(modelConfig, options.poolCredentials);
  if (modelConfig.provider !== "ollama" && !apiKey) {
    throw new ModelRouterError(
      `Missing credentials for provider "${modelConfig.provider}" in "${modelConfig.mode}" mode.`,
      401,
    );
  }

  const endpoint = modelConfig.baseUrl || DEFAULT_BASE_URLS[modelConfig.provider];
  const timeoutMs = modelConfig.timeoutMs ?? options.defaultTimeoutMs ?? 30_000;
  const systemPrompt = buildSystemPrompt(manifest);
  const userPrompt = buildUserPrompt(submission);

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };

  let body: Record<string, unknown>;
  if (modelConfig.provider === "anthropic") {
    headers["x-api-key"] = apiKey!;
    headers["anthropic-version"] = "2023-06-01";
    body = {
      model: modelConfig.model,
      max_tokens: 4096,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    };
  } else {
    if (apiKey) {
      headers.authorization = `Bearer ${apiKey}`;
    }
    body = {
      model: modelConfig.model,
      temperature: 0.1,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    throw new ModelRouterError(
      isAbort
        ? `Model request timed out after ${timeoutMs}ms.`
        : `Upstream model request failed: ${err instanceof Error ? err.message : String(err)}`,
      isAbort ? 504 : 502,
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new ModelRouterError(
      `Upstream ${modelConfig.provider} returned HTTP ${response.status}: ${scrubSecrets(text.slice(0, 200))}`,
      response.status === 401 || response.status === 403 ? 401 : 502,
    );
  }

  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!data) {
    throw new ModelRouterError("Upstream model returned non-JSON body.", 502);
  }

  let content = "";
  if (modelConfig.provider === "anthropic") {
    const blocks = Array.isArray(data.content) ? data.content : [];
    const firstText = blocks.find(
      (b): b is { type: string; text: string } =>
        Boolean(b && typeof b === "object" && (b as { type?: unknown }).type === "text"),
    );
    content = firstText?.text ?? "";
  } else {
    const choices = Array.isArray(data.choices) ? data.choices : [];
    const first = choices[0] as { message?: { content?: unknown } } | undefined;
    content = typeof first?.message?.content === "string" ? first.message.content : "";
  }

  if (!content) {
    throw new ModelRouterError("Upstream model returned empty completion content.", 502);
  }

  return parsePatchPlan(content);
}
