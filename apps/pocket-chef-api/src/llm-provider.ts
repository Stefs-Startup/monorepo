/**
 * Multi-provider native fetch LLM streaming adapters (Gemini, OpenAI, Anthropic)
 * with `<eval_loop_calibration>` XML injection, A2UI v1.0 validation/repair,
 * 8-allergen output gate, and sub-250ms deterministic fallback (`REQ-PC-10`, `REQ-PC-12`, `REQ-PC-13`).
 */

import {
  A2UI_VERSION,
  POCKET_CHEF_CATALOG_ID,
  repairA2UiServerEnvelope,
  validateA2UiServerEnvelope,
  type A2UiServerEnvelope,
} from "./domain/a2ui.js";
import { AllergenFirewall } from "./domain/allergen-firewall.js";
import {
  ALLERGEN_LABELS,
  type AgentBehaviorPolicy,
  type AgentMode,
  type RelationshipMemory,
} from "./domain/models.js";
import {
  buildEvalLoopCalibrationXml,
  enforceTurnRestraints,
} from "./domain/policy-calibrator.js";

export interface ConversationTurnEntry {
  readonly role: "user" | "assistant";
  readonly content: string;
}

export interface LlmRuntimeConfig {
  readonly providerOverride?: "auto" | "gemini" | "openai" | "anthropic" | "local";
  readonly geminiApiKey?: string;
  readonly openaiApiKey?: string;
  readonly anthropicApiKey?: string;
  readonly geminiModel?: string;
  readonly openaiModel?: string;
  readonly anthropicModel?: string;
  readonly geminiBaseUrl?: string;
  readonly openaiBaseUrl?: string;
  readonly anthropicBaseUrl?: string;
  readonly firstByteTimeoutMs?: number;
  readonly totalTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export interface LlmGenerationResult {
  readonly ok: boolean;
  readonly provider: AgentMode;
  readonly frames: readonly A2UiServerEnvelope[];
  readonly allergenBlocks: number;
  readonly blockedAllergens: readonly string[];
  readonly failureReason?: string;
}

export function resolveLlmConfigFromEnv(
  overrides?: Partial<LlmRuntimeConfig>,
): Required<
  Pick<
    LlmRuntimeConfig,
    | "providerOverride"
    | "geminiModel"
    | "openaiModel"
    | "anthropicModel"
    | "geminiBaseUrl"
    | "openaiBaseUrl"
    | "anthropicBaseUrl"
    | "firstByteTimeoutMs"
    | "totalTimeoutMs"
  >
> &
  LlmRuntimeConfig {
  const rawOverride = (
    overrides?.providerOverride ??
    process.env.POCKET_CHEF_LLM_PROVIDER ??
    "auto"
  )
    .trim()
    .toLowerCase();

  const providerOverride =
    rawOverride === "gemini" ||
    rawOverride === "openai" ||
    rawOverride === "anthropic" ||
    rawOverride === "local"
      ? rawOverride
      : "auto";

  return {
    providerOverride,
    geminiApiKey: overrides?.geminiApiKey ?? process.env.GEMINI_API_KEY ?? "",
    openaiApiKey: overrides?.openaiApiKey ?? process.env.OPENAI_API_KEY ?? "",
    anthropicApiKey:
      overrides?.anthropicApiKey ?? process.env.ANTHROPIC_API_KEY ?? "",
    geminiModel:
      overrides?.geminiModel ??
      process.env.POCKET_CHEF_GEMINI_MODEL ??
      "gemini-2.5-flash",
    openaiModel:
      overrides?.openaiModel ??
      process.env.POCKET_CHEF_OPENAI_MODEL ??
      "gpt-4o-mini",
    anthropicModel:
      overrides?.anthropicModel ??
      process.env.POCKET_CHEF_ANTHROPIC_MODEL ??
      "claude-3-5-haiku-latest",
    geminiBaseUrl:
      overrides?.geminiBaseUrl ?? "https://generativelanguage.googleapis.com",
    openaiBaseUrl: overrides?.openaiBaseUrl ?? "https://api.openai.com",
    anthropicBaseUrl:
      overrides?.anthropicBaseUrl ?? "https://api.anthropic.com",
    firstByteTimeoutMs: overrides?.firstByteTimeoutMs ?? 12_000,
    totalTimeoutMs: overrides?.totalTimeoutMs ?? 25_000,
    fetchImpl: overrides?.fetchImpl ?? fetch,
  };
}

export function resolveActiveProvider(config: LlmRuntimeConfig): AgentMode {
  const override = config.providerOverride ?? "auto";
  const hasGemini = Boolean(config.geminiApiKey?.trim());
  const hasOpenAi = Boolean(config.openaiApiKey?.trim());
  const hasAnthropic = Boolean(config.anthropicApiKey?.trim());

  if (override === "local") return "local-fallback";
  if (override === "gemini") return hasGemini ? "gemini" : "local-fallback";
  if (override === "openai") return hasOpenAi ? "openai" : "local-fallback";
  if (override === "anthropic") {
    return hasAnthropic ? "anthropic" : "local-fallback";
  }

  if (hasGemini) return "gemini";
  if (hasOpenAi) return "openai";
  if (hasAnthropic) return "anthropic";
  return "local-fallback";
}

export function buildSystemPromptWithCalibration(
  memory: RelationshipMemory,
  policy: AgentBehaviorPolicy,
  turnId: string,
): string {
  const memorySummary = {
    userTurnCount: memory.userTurnCount,
    householdNote: memory.householdNote,
    hardAllergens: memory.hardAllergens,
    knownIngredients: memory.knownIngredients.map((p) => p.name),
    weeklyBudgetDollars: memory.weeklyBudgetDollars,
    graduatedModules: memory.graduatedModules,
    declinedOffers: memory.declinedOffers,
    askedTopics: memory.askedTopics,
    savedCulinaryNotes: memory.culinaryNotes.map((n) => n.title),
  };

  return [
    "You are Pocket Chef, a warm, knowledgeable, non-overbearing culinary companion.",
    `Target surfaceId for this turn: "${turnId}".`,
    `Output strictly valid A2UI v${A2UI_VERSION} JSON envelopes (either one JSON envelope per line or a JSON array of envelopes) using catalogId "${POCKET_CHEF_CATALOG_ID}".`,
    "Allowed components ONLY: ColumnShell, ChefBubble, QuickReplies, ActionStepCard, ChoiceDeckCard, GroceryListCard, SpendPulseCard, PantryNoteCard, DiningSpotsCard, GraduationOfferCard, EmptyKitchenCard, CulinaryNoteCard.",
    "Rules:",
    "- Never suggest or mention any active hardAllergens ingredient/dish except safe '-free' / 'without <allergen>' safety confirmations.",
    "- Emit at most 1 question mark ('?') in ChefBubble.text (0 if suppress_proactive_questions is true). Never repeat askedTopics.",
    "- Emit 0 GraduationOfferCard components when userTurnCount <= 1 or for any module in declinedOffers.",
    "- Use CulinaryNoteCard (mode: 'single', moduleId: 'chef_notes') for cooking science/craft explanations.",
    `<relationship_memory>${JSON.stringify(memorySummary)}</relationship_memory>`,
    buildEvalLoopCalibrationXml(policy),
  ].join("\n\n");
}

function parseCandidateEnvelopes(
  rawText: string,
  turnId: string,
): A2UiServerEnvelope[] {
  const trimmed = rawText
    .trim()
    .replace(/^```(?:json|jsonl|ndjson)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!trimmed) return [];

  const candidates: unknown[] = [];

  // Try whole JSON array or object first
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        candidates.push(...parsed);
      } else if (
        typeof parsed === "object" &&
        parsed !== null &&
        "frames" in parsed &&
        Array.isArray((parsed as { frames: unknown }).frames)
      ) {
        candidates.push(...(parsed as { frames: unknown[] }).frames);
      } else {
        candidates.push(parsed);
      }
    } catch {
      // Fall through to NDJSON line parsing
    }
  }

  if (candidates.length === 0) {
    for (const line of trimmed.split("\n")) {
      const clean = line.trim();
      if (!clean) continue;
      try {
        candidates.push(JSON.parse(clean));
      } catch {
        // Ignore unparseable partial line
      }
    }
  }

  if (candidates.length === 0) {
    // Attempt single-pass coercion of plain assistant prose into a ChefBubble surface
    const repaired = repairA2UiServerEnvelope(trimmed, turnId);
    return repaired ? [repaired] : [];
  }

  const out: A2UiServerEnvelope[] = [];
  const knownIdsBySurface = new Map<string, Set<string>>();

  for (const item of candidates) {
    const preSurfaceId =
      typeof item === "object" && item !== null
        ? (() => {
            const rec = item as Record<string, unknown>;
            for (const key of ["createSurface", "updateComponents", "updateDataModel", "deleteSurface"]) {
              const sub = rec[key];
              if (typeof sub === "object" && sub !== null && typeof (sub as Record<string, unknown>).surfaceId === "string") {
                return (sub as Record<string, unknown>).surfaceId as string;
              }
            }
            return turnId;
          })()
        : turnId;

    const knownIds = knownIdsBySurface.get(preSurfaceId);
    const check = validateA2UiServerEnvelope(item, knownIds);
    let validEnvelope: A2UiServerEnvelope | null = null;

    if (check.valid) {
      validEnvelope = item as A2UiServerEnvelope;
    } else {
      validEnvelope = repairA2UiServerEnvelope(item, turnId);
    }

    if (!validEnvelope) {
      return [];
    }

    if ("createSurface" in validEnvelope) {
      const ids = new Set<string>(
        (validEnvelope.createSurface.components ?? []).map((c) => c.id),
      );
      knownIdsBySurface.set(validEnvelope.createSurface.surfaceId, ids);
    } else if ("updateComponents" in validEnvelope) {
      const set =
        knownIdsBySurface.get(validEnvelope.updateComponents.surfaceId) ??
        new Set<string>();
      for (const c of validEnvelope.updateComponents.components) {
        set.add(c.id);
      }
      knownIdsBySurface.set(validEnvelope.updateComponents.surfaceId, set);
    }

    out.push(validEnvelope);
  }

  return out;
}

async function readUpstreamSseText(
  response: Response,
  provider: "gemini" | "openai" | "anthropic",
  firstByteSignal: { markFirstByte: () => void },
): Promise<string> {
  if (!response.body) {
    throw new Error("Upstream response had no body stream");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accumulated = "";
  let currentEvent = "";
  let gotFirstByte = false;

  const processBlock = (block: string): boolean => {
    const lines = block.split(/\r?\n/);
    let dataLines: string[] = [];
    let eventName = currentEvent;

    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (eventName === "message_stop") {
      return true;
    }

    const dataStr = dataLines.join("\n").trim();
    if (!dataStr) return false;
    if (dataStr === "[DONE]") return true;

    let json: Record<string, unknown>;
    try {
      json = JSON.parse(dataStr) as Record<string, unknown>;
    } catch {
      throw new Error(`Malformed SSE JSON chunk from ${provider}`);
    }

    if (provider === "gemini") {
      const candidates = json.candidates as
        | Array<{ content?: { parts?: Array<{ text?: string }> } }>
        | undefined;
      const parts = candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (typeof part.text === "string") {
          accumulated += part.text;
        }
      }
    } else if (provider === "openai") {
      const choices = json.choices as
        | Array<{ delta?: { content?: string } }>
        | undefined;
      const deltaText = choices?.[0]?.delta?.content;
      if (typeof deltaText === "string") {
        accumulated += deltaText;
      }
    } else if (provider === "anthropic") {
      const delta = json.delta as { text?: string } | undefined;
      if (
        (eventName === "content_block_delta" ||
          json.type === "content_block_delta") &&
        typeof delta?.text === "string"
      ) {
        accumulated += delta.text;
      }
    }

    currentEvent = "";
    return false;
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!gotFirstByte && value && value.byteLength > 0) {
      gotFirstByte = true;
      firstByteSignal.markFirstByte();
    }
    buffer += decoder.decode(value, { stream: true });

    let sepIdx = buffer.search(/\r?\n\r?\n/);
    while (sepIdx >= 0) {
      const match = /\r?\n\r?\n/.exec(buffer.slice(sepIdx));
      const sepLen = match?.[0].length ?? 2;
      const block = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + sepLen);
      const finished = processBlock(block);
      if (finished) {
        await reader.cancel().catch(() => undefined);
        return accumulated;
      }
      sepIdx = buffer.search(/\r?\n\r?\n/);
    }
  }

  if (buffer.trim()) {
    processBlock(buffer);
  }
  return accumulated;
}

export async function generateLlmTurnFrames(params: {
  config: ReturnType<typeof resolveLlmConfigFromEnv>;
  history: readonly ConversationTurnEntry[];
  userPrompt: string;
  memory: RelationshipMemory;
  policy: AgentBehaviorPolicy;
  turnId: string;
}): Promise<LlmGenerationResult> {
  const provider = resolveActiveProvider(params.config);
  if (provider === "local-fallback") {
    return {
      ok: false,
      provider,
      frames: [],
      allergenBlocks: 0,
      blockedAllergens: [],
      failureReason: "no_api_key_configured",
    };
  }

  const fetchImpl = params.config.fetchImpl ?? fetch;
  const systemPrompt = buildSystemPromptWithCalibration(
    params.memory,
    params.policy,
    params.turnId,
  );
  const windowHistory = params.history.slice(-24);
  const messages: ConversationTurnEntry[] = [
    ...windowHistory,
    { role: "user", content: params.userPrompt },
  ];

  const controller = new AbortController();
  let gotFirstByte = false;
  const firstByteTimer = setTimeout(() => {
    if (!gotFirstByte) {
      controller.abort(new Error("LLM first-byte timeout"));
    }
  }, params.config.firstByteTimeoutMs);
  const totalTimer = setTimeout(() => {
    controller.abort(new Error("LLM total turn timeout"));
  }, params.config.totalTimeoutMs);

  try {
    let response: Response;
    if (provider === "gemini") {
      const url = `${params.config.geminiBaseUrl.replace(/\/$/, "")}/v1beta/models/${encodeURIComponent(params.config.geminiModel)}:streamGenerateContent?alt=sse`;
      response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": params.config.geminiApiKey ?? "",
        },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
          generationConfig: { temperature: 0.4 },
        }),
        signal: controller.signal,
      });
    } else if (provider === "openai") {
      const url = `${params.config.openaiBaseUrl.replace(/\/$/, "")}/v1/chat/completions`;
      response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.config.openaiApiKey ?? ""}`,
        },
        body: JSON.stringify({
          model: params.config.openaiModel,
          stream: true,
          temperature: 0.4,
          messages: [
            { role: "system", content: systemPrompt },
            ...messages.map((m) => ({ role: m.role, content: m.content })),
          ],
        }),
        signal: controller.signal,
      });
    } else {
      const url = `${params.config.anthropicBaseUrl.replace(/\/$/, "")}/v1/messages`;
      response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": params.config.anthropicApiKey ?? "",
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: params.config.anthropicModel,
          max_tokens: 2048,
          stream: true,
          system: systemPrompt,
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
        }),
        signal: controller.signal,
      });
    }

    if (!response.ok) {
      return {
        ok: false,
        provider,
        frames: [],
        allergenBlocks: 0,
        blockedAllergens: [],
        failureReason: `upstream_http_${response.status}`,
      };
    }

    const rawText = await readUpstreamSseText(response, provider, {
      markFirstByte: () => {
        gotFirstByte = true;
      },
    });
    const parsedFrames = parseCandidateEnvelopes(rawText, params.turnId);
    if (parsedFrames.length === 0) {
      return {
        ok: false,
        provider,
        frames: [],
        allergenBlocks: 0,
        blockedAllergens: [],
        failureReason: "invalid_a2ui_output",
      };
    }

    const restrained = enforceTurnRestraints(
      parsedFrames,
      params.memory,
      params.policy,
    );

    const inspection = AllergenFirewall.inspectWireFrames(
      restrained.frames,
      params.memory.hardAllergens,
    );

    if (!inspection.safe) {
      return {
        ok: false,
        provider,
        frames: [],
        allergenBlocks: 1,
        blockedAllergens: Array.from(
          new Set(
            inspection.violations.map((v) => ALLERGEN_LABELS[v.allergen]),
          ),
        ),
        failureReason: "allergen_firewall_blocked",
      };
    }

    return {
      ok: true,
      provider,
      frames: restrained.frames,
      allergenBlocks: 0,
      blockedAllergens: [],
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      provider,
      frames: [],
      allergenBlocks: 0,
      blockedAllergens: [],
      failureReason: message.includes("timeout") ? "upstream_timeout" : "upstream_error",
    };
  } finally {
    clearTimeout(firstByteTimer);
    clearTimeout(totalTimer);
  }
}
