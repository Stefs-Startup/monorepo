/**
 * HTTP + SSE server for `@cmp/pocket-chef-api` (`REQ-PC-10`, `REQ-PC-13`, `REQ-PC-16`).
 * Implements `/api/v1/chef/stream` (primary), `/api/v1/sessions/*`, `/api/v1/evals/*`, `/evals`, and `/health`.
 */

import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import {
  createTraceContext,
  parseTraceparent,
  type DatadogLogsExporterConfig,
  type DatadogMetricsExporterConfig,
  type OtlpExporterConfig,
  type TraceContext,
} from "@cmp/observability";
import { AllergenFirewall } from "./domain/allergen-firewall.js";
import {
  A2UI_VERSION,
  POCKET_CHEF_CATALOG_ID,
  normalizeClientActionEnvelope,
  type A2UiClientActionEnvelope,
  type A2UiServerEnvelope,
} from "./domain/a2ui.js";
import type { ChefCollectionHooksSpec } from "./domain/chef-turn-compiler.js";
import {
  DEFAULT_WEB_DEVICE_CONTEXT,
  createDefaultBehaviorPolicy,
  createEmptyMemory,
  isMemoryEmpty,
  mergeDeviceContexts,
  mergeRelationshipMemories,
  normalizeDeviceContext,
  normalizePendingNudgeKind,
  normalizeRelationshipMemory,
  normalizeSupplyChainStatus,
  removeBlackBookEntry,
  removeCookbookEntry,
  removeSupplyChainEntry,
  summarizeFoodPicture,
  updatePendingNudgeStatus,
  upsertBlackBookEntry,
  upsertCookbookEntry,
  upsertPendingNudge,
  upsertSupplyChainEntry,
  type AgentMode,
  type DeviceContext,
  type LearnedFact,
  type RelationshipMemory,
  type SignalType,
} from "./domain/models.js";
import {
  OpenEndedCoachEngine,
  createInitialEngineState,
  type ChefEngineState,
  type ChefEngineStepResult,
} from "./domain/open-ended-coach-engine.js";
import {
  ChefNaturalLanguageParser,
  type ParsedUserUtterance,
} from "./domain/nl-parser.js";
import {
  US_KITCHEN_LIKELIHOOD_PRELOAD,
  getRegionalKitchenPreload,
} from "./domain/pantry-likelihood.js";
import { generateProgressiveCookbook } from "./domain/cookbook-generator.js";
import {
  EvalStore,
  EvalValidationError,
  scrubEvalText,
  type PersonaEvaluationInput,
  type TurnPhaseTimings,
} from "./eval-store.js";
import {
  extractLlmLearnedFacts,
  generateLlmTurnFrames,
  resolveActiveProvider,
  resolveLlmConfigFromEnv,
  type ConversationTurnEntry,
  type LlmRuntimeConfig,
} from "./llm-provider.js";
import { renderPocketChefWebClientHtml } from "./web-client.js";

const MAX_BODY_BYTES = 65_536; // 64 KB
const MAX_MESSAGE_CHARS = 2_000;
const DEFAULT_MAX_CONCURRENT_STREAMS = 100;
const DEFAULT_RATE_LIMIT_PER_MIN = 30;
const DEFAULT_KEEPALIVE_MS = 15_000;

const MAX_PERSISTED_SESSIONS = 200;

interface SessionRecord {
  sessionId: string;
  engineState: ChefEngineState;
  history: ConversationTurnEntry[];
  turnCount: number;
  updatedAt?: string;
}

interface PersistedSessionSnapshot {
  sessionId: string;
  memory: RelationshipMemory;
  history: ConversationTurnEntry[];
  turnCount: number;
  updatedAt: string;
}

export interface PocketChefServerOptions {
  readonly port?: number;
  readonly host?: string;
  readonly dataDir?: string | null;
  readonly llmConfig?: Partial<LlmRuntimeConfig>;
  readonly otlpConfig?: Partial<OtlpExporterConfig>;
  readonly metricsConfig?: Partial<DatadogMetricsExporterConfig>;
  readonly logsConfig?: Partial<DatadogLogsExporterConfig>;
  readonly ddSite?: string;
  readonly ddEnv?: string;
  readonly maxConcurrentStreams?: number;
  readonly rateLimitPerMinute?: number;
  readonly keepaliveIntervalMs?: number;
}

class BodyTooLargeError extends Error {
  constructor() {
    super("Request payload exceeds 64 KB limit");
    this.name = "BodyTooLargeError";
  }
}

class BadJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BadJsonError";
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      throw new BodyTooLargeError();
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new BadJsonError("Malformed JSON request body");
  }
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function resolveTrace(req: http.IncomingMessage): TraceContext {
  const rawHeader = req.headers.traceparent;
  const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  return parseTraceparent(headerVal) ?? createTraceContext();
}

function extractBubbleSummaryFromFrames(frames: readonly A2UiServerEnvelope[]): string {
  for (const frame of frames) {
    if ("createSurface" in frame) {
      const bubble = (frame.createSurface.components ?? []).find(
        (c) => c.component === "ChefBubble" && typeof c.text === "string",
      );
      if (bubble && typeof bubble.text === "string") return bubble.text;
    }
  }
  return "";
}

function resolveJsonPointer(root: unknown, pointer: string): unknown {
  if (!pointer || pointer === "/") return root;
  if (!pointer.startsWith("/")) return undefined;
  const parts = pointer
    .slice(1)
    .split("/")
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  let cur: unknown = root;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      cur = cur[Number(p)];
    } else if (typeof cur === "object") {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return cur;
}

function setJsonPointer(
  root: Record<string, unknown>,
  pointer: string,
  value: unknown,
): Record<string, unknown> {
  if (!pointer || pointer === "/") {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? { ...(value as Record<string, unknown>) }
      : root;
  }
  const parts = pointer
    .slice(1)
    .split("/")
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  const clone: Record<string, unknown> = { ...root };
  let cur: Record<string, unknown> = clone;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    const existing = cur[key];
    const next: Record<string, unknown> =
      typeof existing === "object" && existing !== null && !Array.isArray(existing)
        ? { ...(existing as Record<string, unknown>) }
        : {};
    cur[key] = next;
    cur = next;
  }
  cur[parts[parts.length - 1]!] = value;
  return clone;
}

function resolveCompProp(dataModel: Record<string, unknown>, value: unknown): unknown {
  if (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).path === "string"
  ) {
    return resolveJsonPointer(dataModel, (value as { path: string }).path);
  }
  return value;
}

interface ExtractedTurnFidelity {
  readonly renderedComponents: string[];
  readonly renderedCardTexts: string[];
  readonly renderedCards: Array<{ component: string; field: string; text: string }>;
  readonly quickReplyLabels: string[];
  readonly quickReplies: Array<{ label: string; payload?: string; nudgeKind?: string }>;
  readonly diningSpotCount: number;
  readonly choiceDeckItemCount: number;
}

function extractTurnFidelityFromFrames(
  frames: readonly A2UiServerEnvelope[],
): ExtractedTurnFidelity {
  const seenComps = new Set<string>();
  const dataModels = new Map<string, Record<string, unknown>>();
  const componentsBySurface = new Map<string, Map<string, Record<string, unknown>>>();

  for (const frame of frames) {
    if ("createSurface" in frame) {
      const sid = frame.createSurface.surfaceId;
      const dm =
        typeof frame.createSurface.dataModel === "object" &&
        frame.createSurface.dataModel !== null &&
        !Array.isArray(frame.createSurface.dataModel)
          ? { ...(frame.createSurface.dataModel as Record<string, unknown>) }
          : {};
      dataModels.set(sid, dm);
      const cmap = new Map<string, Record<string, unknown>>();
      for (const c of frame.createSurface.components ?? []) {
        cmap.set(c.id, c as Record<string, unknown>);
      }
      componentsBySurface.set(sid, cmap);
    } else if ("updateComponents" in frame) {
      const sid = frame.updateComponents.surfaceId;
      const cmap = componentsBySurface.get(sid) ?? new Map<string, Record<string, unknown>>();
      for (const c of frame.updateComponents.components) {
        cmap.set(c.id, c as Record<string, unknown>);
      }
      componentsBySurface.set(sid, cmap);
    } else if ("updateDataModel" in frame) {
      const sid = frame.updateDataModel.surfaceId;
      const prev = dataModels.get(sid) ?? {};
      dataModels.set(
        sid,
        setJsonPointer(prev, frame.updateDataModel.path, frame.updateDataModel.value),
      );
    }
  }

  const renderedCardTexts: string[] = [];
  const renderedCards: Array<{ component: string; field: string; text: string }> = [];
  const quickReplyLabels: string[] = [];
  const quickReplies: Array<{ label: string; payload?: string; nudgeKind?: string }> = [];
  let diningSpotCount = 0;
  let choiceDeckItemCount = 0;

  const pushCardText = (component: string, field: string, val: unknown): void => {
    if (typeof val !== "string") return;
    const trimmed = val.trim();
    if (!trimmed) return;
    renderedCardTexts.push(trimmed);
    renderedCards.push({ component, field, text: trimmed });
  };

  for (const [sid, cmap] of componentsBySurface.entries()) {
    const dm = dataModels.get(sid) ?? {};
    for (const comp of cmap.values()) {
      const type = typeof comp.component === "string" ? comp.component : "";
      if (!type || type === "ColumnShell") continue;
      seenComps.add(type);

      if (type === "ChefBubble") {
        pushCardText(type, "whyThisFits", resolveCompProp(dm, comp.whyThisFits));
      } else if (type === "QuickReplies") {
        const opts = resolveCompProp(dm, comp.options);
        if (Array.isArray(opts)) {
          for (const rawOpt of opts) {
            if (typeof rawOpt !== "object" || rawOpt === null) continue;
            const opt = rawOpt as Record<string, unknown>;
            const label = typeof opt.label === "string" ? opt.label.trim() : "";
            if (!label) continue;
            quickReplyLabels.push(label);
            quickReplies.push({
              label,
              ...(typeof opt.payload === "string" && opt.payload.trim()
                ? { payload: opt.payload.trim() }
                : {}),
              ...(typeof opt.nudgeKind === "string" && opt.nudgeKind.trim()
                ? { nudgeKind: opt.nudgeKind.trim() }
                : {}),
            });
          }
        }
      } else if (type === "DiningSpotsCard") {
        pushCardText(type, "title", resolveCompProp(dm, comp.title));
        pushCardText(type, "subtitle", resolveCompProp(dm, comp.subtitle));
        const spots =
          resolveCompProp(dm, comp.spots) ?? resolveCompProp(dm, comp.items);
        if (Array.isArray(spots)) {
          diningSpotCount += spots.length;
          for (const rawSpot of spots) {
            if (typeof rawSpot !== "object" || rawSpot === null) continue;
            const spot = rawSpot as Record<string, unknown>;
            pushCardText(type, "name", spot.name);
            pushCardText(type, "orderThis", spot.orderThis);
            pushCardText(type, "whyItFits", spot.whyItFits);
          }
        }
      } else if (type === "ChoiceDeckCard") {
        pushCardText(type, "title", resolveCompProp(dm, comp.title));
        pushCardText(type, "subtitle", resolveCompProp(dm, comp.subtitle));
        const items = resolveCompProp(dm, comp.items);
        if (Array.isArray(items)) {
          choiceDeckItemCount += items.length;
          for (const rawItem of items) {
            if (typeof rawItem !== "object" || rawItem === null) continue;
            const item = rawItem as Record<string, unknown>;
            pushCardText(type, "title", item.title ?? item.name);
            pushCardText(type, "subtitle", item.subtitle ?? item.summary);
            pushCardText(type, "whyThisFits", item.whyThisFits ?? item.whyItFits);
          }
        }
      } else if (type === "CulinaryNoteCard") {
        pushCardText(type, "title", resolveCompProp(dm, comp.title));
        pushCardText(type, "summary", resolveCompProp(dm, comp.summary) ?? resolveCompProp(dm, comp.body));
        const bullets = resolveCompProp(dm, comp.bullets);
        if (Array.isArray(bullets)) {
          for (const b of bullets) pushCardText(type, "bullet", b);
        }
      } else if (type === "ActionStepCard") {
        pushCardText(type, "title", resolveCompProp(dm, comp.title));
        pushCardText(type, "subtitle", resolveCompProp(dm, comp.subtitle));
        const steps = resolveCompProp(dm, comp.steps);
        if (Array.isArray(steps)) {
          for (const rawStep of steps) {
            if (typeof rawStep !== "object" || rawStep === null) continue;
            const st = rawStep as Record<string, unknown>;
            pushCardText(type, "step", st.label ?? st.text);
            pushCardText(type, "detail", st.detail);
          }
        }
      } else if (type === "GraduationOfferCard") {
        pushCardText(type, "title", resolveCompProp(dm, comp.title));
        pushCardText(type, "description", resolveCompProp(dm, comp.description) ?? resolveCompProp(dm, comp.subtitle));
      }
    }
  }

  return {
    renderedComponents: [...seenComps],
    renderedCardTexts,
    renderedCards,
    quickReplyLabels,
    quickReplies,
    diningSpotCount,
    choiceDeckItemCount,
  };
}

function applyParsedHealthContextToMemory(
  memory: RelationshipMemory,
  clarifiedHealthGoalSummary: string | null,
  declinedHealthSync: boolean,
): RelationshipMemory {
  if (!clarifiedHealthGoalSummary && !declinedHealthSync) {
    return memory;
  }
  const currentDc = memory.deviceContext ?? DEFAULT_WEB_DEVICE_CONTEXT;
  const scrubbedGoal = clarifiedHealthGoalSummary
    ? scrubEvalText(clarifiedHealthGoalSummary).trim().slice(0, 160)
    : currentDc.healthGoalSummary ?? null;
  const nextDc: DeviceContext = {
    ...currentDc,
    healthGoalSummary: scrubbedGoal || currentDc.healthGoalSummary || null,
    ...(declinedHealthSync && !currentDc.healthConnected
      ? { healthSyncDeclined: true }
      : currentDc.healthSyncDeclined
        ? { healthSyncDeclined: true }
        : {}),
  };
  return {
    ...memory,
    deviceContext: nextDc,
  };
}

function scrubDeviceContext(raw: unknown): DeviceContext | undefined {
  const normalized = normalizeDeviceContext(raw);
  if (!normalized) return undefined;
  return {
    ...normalized,
    healthGoalSummary:
      typeof normalized.healthGoalSummary === "string" &&
      normalized.healthGoalSummary.trim().length > 0
        ? scrubEvalText(normalized.healthGoalSummary.trim()).slice(0, 160)
        : normalized.healthGoalSummary ?? null,
  };
}

function normalizeFactSummaryKey(summary: string): string {
  const lower = summary.trim().toLowerCase();
  const withoutPrefix = lower.replace(
    /^(?:user\s+)?(?:prefers?|wants?|likes?|looking\s+for)[\s:–-]+/,
    "",
  );
  const normalized = withoutPrefix
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return normalized || lower;
}

function mergeLearnedFactsIntoMemory(
  memory: RelationshipMemory,
  candidateFacts: readonly LearnedFact[],
): RelationshipMemory {
  if (!candidateFacts.length) return memory;

  const mergedFacts: LearnedFact[] = [];
  const seenIds = new Set<string>();
  const seenSummaries = new Set<string>();
  const indexByNormalizedSummary = new Map<string, number>();

  for (const existing of memory.learnedFacts) {
    const idKey = existing.id.toLowerCase();
    const sumKey = existing.summary.trim().toLowerCase();
    const normKey = normalizeFactSummaryKey(existing.summary);
    if (
      seenIds.has(idKey) ||
      seenSummaries.has(sumKey) ||
      indexByNormalizedSummary.has(normKey)
    ) {
      continue;
    }
    seenIds.add(idKey);
    seenSummaries.add(sumKey);
    indexByNormalizedSummary.set(normKey, mergedFacts.length);
    mergedFacts.push(existing);
  }

  let changed = mergedFacts.length !== memory.learnedFacts.length;
  for (const fact of candidateFacts) {
    const cleanSummary = scrubEvalText(fact.summary).trim();
    if (!cleanSummary) continue;
    const idKey = fact.id.toLowerCase();
    const sumKey = cleanSummary.toLowerCase();
    const normKey = normalizeFactSummaryKey(cleanSummary);
    const existingNormIdx = indexByNormalizedSummary.get(normKey);
    if (existingNormIdx !== undefined) {
      const existing = mergedFacts[existingNormIdx];
      // Prefer explicit deterministic `fact_pref_*` over generic `fact_focus` while keeping `clearsFocus`
      if (
        existing &&
        existing.id === "fact_focus" &&
        fact.id.startsWith("fact_pref_") &&
        !seenIds.has(idKey)
      ) {
        mergedFacts[existingNormIdx] = {
          ...fact,
          summary: cleanSummary,
          ...(existing.clearsFocus ? { clearsFocus: true } : {}),
        };
        seenIds.add(idKey);
        seenSummaries.add(sumKey);
        changed = true;
      }
      continue;
    }
    if (seenIds.has(idKey) || seenSummaries.has(sumKey)) {
      continue;
    }
    seenIds.add(idKey);
    seenSummaries.add(sumKey);
    indexByNormalizedSummary.set(normKey, mergedFacts.length);
    mergedFacts.push({
      ...fact,
      summary: cleanSummary,
    });
    changed = true;
  }

  if (!changed) return memory;
  return {
    ...memory,
    learnedFacts: mergedFacts.slice(0, 40),
  };
}

function mergeLlmLearnedWeightsIntoMemory(
  memory: RelationshipMemory,
  learnedWeights: readonly string[],
): RelationshipMemory {
  if (!learnedWeights.length) return memory;
  const scrubbedWeights = learnedWeights
    .map((w) => scrubEvalText(w).trim())
    .filter((w) => w.length > 0);
  if (!scrubbedWeights.length) return memory;

  const candidateFacts = extractLlmLearnedFacts(scrubbedWeights);
  return mergeLearnedFactsIntoMemory(memory, candidateFacts);
}

const FOOD_PICTURE_ACTION_NAMES = new Set([
  "food_picture.save_cookbook",
  "food_picture.save_black_book",
  "food_picture.update_supply",
  "food_picture.kitchen_item",
  "nudge.snooze",
  "nudge.dismiss",
  "nudge.complete",
]);

function readCleanStringArray(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const clean = scrubEvalText(item).trim().slice(0, maxLen);
    if (clean) out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function applyParsedFoodPictureToMemory(
  memory: RelationshipMemory,
  parsed: ParsedUserUtterance,
  nowIso: string,
): {
  readonly memory: RelationshipMemory;
  readonly savedPillars: readonly string[];
  readonly nudgeShown: boolean;
} {
  let next = memory;
  const savedPillars: string[] = [];
  let nudgeShown = false;

  if (parsed.supplySignals.length > 0) {
    let supply = next.supplyChainEntries;
    let pantry = [...next.knownIngredients];
    for (const sig of parsed.supplySignals) {
      const cleanName = scrubEvalText(sig.itemName).trim();
      if (!cleanName) continue;
      supply = upsertSupplyChainEntry(supply, {
        itemName: cleanName,
        status: sig.status,
        store: sig.store ? scrubEvalText(sig.store).trim() : null,
        updatedAtIso: nowIso,
      });
      const lowerName = cleanName.toLowerCase();
      pantry = pantry.map((p) =>
        p.name.trim().toLowerCase() === lowerName
          ? { ...p, used: sig.status === "out" }
          : p,
      );
    }
    next = { ...next, supplyChainEntries: supply, knownIngredients: pantry };
    savedPillars.push("supply_chain");
  }

  if (parsed.blackBookMentions.length > 0) {
    let blackBook = next.blackBookEntries;
    for (const mention of parsed.blackBookMentions) {
      const cleanName = scrubEvalText(mention.restaurantName).trim();
      if (!cleanName) continue;
      blackBook = upsertBlackBookEntry(blackBook, {
        restaurantName: cleanName,
        bestDishes: mention.bestDishes.map((d) => scrubEvalText(d).trim()).filter(Boolean),
        vetoedDishes: mention.vetoedDishes.map((d) => scrubEvalText(d).trim()).filter(Boolean),
        craftNote: mention.craftNote ? scrubEvalText(mention.craftNote).trim() : null,
      });
    }
    next = { ...next, blackBookEntries: blackBook };
    savedPillars.push("black_book");
  }

  if (parsed.cookbookCue && next.activeCookPlan) {
    const cb = upsertCookbookEntry(next.cookbookEntries, {
      title: scrubEvalText(next.activeCookPlan.title).trim(),
      userTweaks: parsed.cookbookCue.tweakNote
        ? [scrubEvalText(parsed.cookbookCue.tweakNote).trim()]
        : undefined,
      lastCookedIso: nowIso,
    });
    next = { ...next, cookbookEntries: cb };
    savedPillars.push("cookbook");
  }

  const activePantryCount = next.knownIngredients.filter((p) => !p.used).length;
  if (parsed.busyDeferSignal && activePantryCount === 0) {
    const dc = next.deviceContext ?? DEFAULT_WEB_DEVICE_CONTEXT;
    const res = upsertPendingNudge(next.pendingNudges, {
      kind: "fridge_photo",
      title: dc.supportsCamera
        ? "Snap a quick fridge photo when free"
        : "Share or upload a fridge check later",
      reason: dc.supportsCamera
        ? "When you're back at your kitchen, snap a quick fridge photo so meals match what's actually there."
        : "When you're back at your kitchen, drop a quick 3-item fridge list or photo upload so I don't guess.",
      surfaceHint: dc.surface,
      createdAtIso: nowIso,
    });
    next = { ...next, pendingNudges: res.nudges };
    nudgeShown = res.added;
  }

  return { memory: next, savedPillars, nudgeShown };
}

function applyLlmCollectionHooksToMemory(
  memory: RelationshipMemory,
  hooks: ChefCollectionHooksSpec | undefined,
  parsed: ParsedUserUtterance,
  nowIso: string,
): {
  readonly memory: RelationshipMemory;
  readonly savedPillars: readonly string[];
  readonly nudgeShown: boolean;
} {
  if (!hooks) {
    return { memory, savedPillars: [], nudgeShown: false };
  }
  let next = memory;
  const savedPillars: string[] = [];
  let nudgeShown = false;

  if (hooks.supplyChainUpdates && hooks.supplyChainUpdates.length > 0) {
    let supply = next.supplyChainEntries;
    let pantry = [...next.knownIngredients];
    for (const upd of hooks.supplyChainUpdates) {
      const cleanName = scrubEvalText(upd.itemName).trim();
      if (!cleanName) continue;
      supply = upsertSupplyChainEntry(supply, {
        itemName: cleanName,
        status: upd.status,
        store: upd.store ? scrubEvalText(upd.store).trim() : null,
        updatedAtIso: nowIso,
      });
      const lowerName = cleanName.toLowerCase();
      pantry = pantry.map((p) =>
        p.name.trim().toLowerCase() === lowerName
          ? { ...p, used: upd.status === "out" }
          : p,
      );
    }
    next = { ...next, supplyChainEntries: supply, knownIngredients: pantry };
    savedPillars.push("supply_chain");
  }

  if (hooks.deferFridgePhotoNudge) {
    const dc = next.deviceContext ?? DEFAULT_WEB_DEVICE_CONTEXT;
    const res = upsertPendingNudge(next.pendingNudges, {
      kind: "fridge_photo",
      title: scrubEvalText(hooks.deferFridgePhotoNudge.title).trim(),
      reason: scrubEvalText(hooks.deferFridgePhotoNudge.reason).trim(),
      surfaceHint: dc.surface,
      createdAtIso: nowIso,
    });
    next = { ...next, pendingNudges: res.nudges };
    if (res.added) nudgeShown = true;
  }

  if (hooks.cookbookCandidate && parsed.cookbookCue) {
    const cb = upsertCookbookEntry(next.cookbookEntries, {
      title: scrubEvalText(hooks.cookbookCandidate.title).trim(),
      mealSlot: hooks.cookbookCandidate.mealSlot
        ? scrubEvalText(hooks.cookbookCandidate.mealSlot).trim()
        : null,
      craftTip: hooks.cookbookCandidate.craftTip
        ? scrubEvalText(hooks.cookbookCandidate.craftTip).trim()
        : null,
      macroNote: hooks.cookbookCandidate.macroNote
        ? scrubEvalText(hooks.cookbookCandidate.macroNote).trim()
        : null,
      baseIngredients: hooks.cookbookCandidate.baseIngredients?.map((i) =>
        scrubEvalText(i).trim(),
      ),
      userTweaks: [
        ...(hooks.cookbookCandidate.userTweaks ?? []).map((t) => scrubEvalText(t).trim()),
        ...(parsed.cookbookCue.tweakNote
          ? [scrubEvalText(parsed.cookbookCue.tweakNote).trim()]
          : []),
      ].filter(Boolean),
      lastCookedIso: nowIso,
    });
    next = { ...next, cookbookEntries: cb };
    savedPillars.push("cookbook");
  }

  return { memory: next, savedPillars, nudgeShown };
}

function handleFoodPictureAction(
  engineState: ChefEngineState,
  envelope: A2UiClientActionEnvelope,
  nowIso: string,
): {
  readonly step: ChefEngineStepResult;
  readonly turnId: string;
  readonly signalToEmit: {
    readonly signalType: SignalType;
    readonly value?: string;
    readonly attributes: Record<string, string>;
  };
} {
  const ctx = envelope.action.context;
  const surface = (engineState.memory.deviceContext ?? DEFAULT_WEB_DEVICE_CONTEXT).surface;
  const turnId = `action_${engineState.nextTurnNumber}`;
  let nextMemory = engineState.memory;
  let replyText = "Updated your Food Picture.";
  let signalToEmit: {
    readonly signalType: SignalType;
    readonly value?: string;
    readonly attributes: Record<string, string>;
  } = {
    signalType: "food_picture_saved",
    attributes: { pillar: "cookbook", action: "save", surface },
  };

  switch (envelope.action.name) {
    case "food_picture.save_cookbook": {
      const remove = ctx.remove === true;
      const id = typeof ctx.id === "string" ? scrubEvalText(ctx.id).trim() : "";
      const title =
        typeof ctx.title === "string" ? scrubEvalText(ctx.title).trim() : "";
      if (remove) {
        nextMemory = {
          ...nextMemory,
          cookbookEntries: removeCookbookEntry(nextMemory.cookbookEntries, id || title),
        };
        replyText = title
          ? `Removed "${title}" from your Cookbook.`
          : "Removed that recipe from your Cookbook.";
        signalToEmit = {
          signalType: "food_picture_saved",
          attributes: { pillar: "cookbook", action: "remove", surface },
        };
      } else {
        const resolvedTitle = title || "Saved Chef Recipe";
        const tweak =
          typeof ctx.tweak === "string" && ctx.tweak.trim()
            ? [scrubEvalText(ctx.tweak).trim()]
            : [];
        nextMemory = {
          ...nextMemory,
          cookbookEntries: upsertCookbookEntry(nextMemory.cookbookEntries, {
            ...(id ? { id } : {}),
            title: resolvedTitle,
            mealSlot:
              typeof ctx.mealSlot === "string" ? scrubEvalText(ctx.mealSlot).trim() : null,
            craftTip:
              typeof ctx.craftTip === "string" ? scrubEvalText(ctx.craftTip).trim() : null,
            macroNote:
              typeof ctx.macroNote === "string" ? scrubEvalText(ctx.macroNote).trim() : null,
            baseIngredients: readCleanStringArray(ctx.baseIngredients, 10, 60),
            userTweaks: [...readCleanStringArray(ctx.userTweaks, 6, 120), ...tweak],
            incrementCooked: ctx.incrementCooked !== false,
            lastCookedIso: nowIso,
          }),
        };
        replyText = `Saved "${resolvedTitle}" to your Cookbook so we can pull it up or tweak it anytime.`;
        signalToEmit = {
          signalType: "food_picture_saved",
          attributes: { pillar: "cookbook", action: "save", surface },
        };
      }
      break;
    }

    case "food_picture.save_black_book": {
      const remove = ctx.remove === true;
      const id = typeof ctx.id === "string" ? scrubEvalText(ctx.id).trim() : "";
      const rawName =
        typeof ctx.restaurantName === "string"
          ? ctx.restaurantName
          : typeof ctx.name === "string"
            ? ctx.name
            : "";
      const restaurantName = scrubEvalText(rawName).trim();
      if (remove) {
        nextMemory = {
          ...nextMemory,
          blackBookEntries: removeBlackBookEntry(
            nextMemory.blackBookEntries,
            id || restaurantName,
          ),
        };
        replyText = restaurantName
          ? `Removed ${restaurantName} from your Restaurant Black Book.`
          : "Removed that spot from your Restaurant Black Book.";
        signalToEmit = {
          signalType: "food_picture_saved",
          attributes: { pillar: "black_book", action: "remove", surface },
        };
      } else {
        const resolvedName = restaurantName || "Saved Spot";
        const singleDish =
          typeof ctx.dish === "string" && ctx.dish.trim()
            ? [scrubEvalText(ctx.dish).trim()]
            : [];
        const singleVeto =
          typeof ctx.veto === "string" && ctx.veto.trim()
            ? [scrubEvalText(ctx.veto).trim()]
            : [];
        nextMemory = {
          ...nextMemory,
          blackBookEntries: upsertBlackBookEntry(nextMemory.blackBookEntries, {
            ...(id ? { id } : {}),
            restaurantName: resolvedName,
            cuisine:
              typeof ctx.cuisine === "string" ? scrubEvalText(ctx.cuisine).trim() : null,
            bestDishes: [...readCleanStringArray(ctx.bestDishes, 8, 80), ...singleDish],
            vetoedDishes: [...readCleanStringArray(ctx.vetoedDishes, 6, 80), ...singleVeto],
            craftNote:
              typeof ctx.craftNote === "string" ? scrubEvalText(ctx.craftNote).trim() : null,
            neighborhood:
              typeof ctx.neighborhood === "string"
                ? scrubEvalText(ctx.neighborhood).trim()
                : null,
            priceTier:
              typeof ctx.priceTier === "string" ? scrubEvalText(ctx.priceTier).trim() : null,
          }),
        };
        replyText = `Logged ${resolvedName} in your Restaurant Black Book.`;
        signalToEmit = {
          signalType: "food_picture_saved",
          attributes: { pillar: "black_book", action: "save", surface },
        };
      }
      break;
    }

    case "food_picture.update_supply": {
      const remove = ctx.remove === true;
      const id = typeof ctx.id === "string" ? scrubEvalText(ctx.id).trim() : "";
      const rawItem =
        typeof ctx.itemName === "string"
          ? ctx.itemName
          : typeof ctx.name === "string"
            ? ctx.name
            : "";
      const itemName = scrubEvalText(rawItem).trim();
      if (remove) {
        nextMemory = {
          ...nextMemory,
          supplyChainEntries: removeSupplyChainEntry(
            nextMemory.supplyChainEntries,
            id || itemName,
          ),
        };
        replyText = itemName
          ? `Removed ${itemName} from your Supply Chain tracker.`
          : "Removed item from your Supply Chain tracker.";
        signalToEmit = {
          signalType: "food_picture_saved",
          attributes: { pillar: "supply_chain", action: "remove", surface },
        };
      } else {
        const resolvedItem = itemName || "Pantry staple";
        const status = normalizeSupplyChainStatus(ctx.status);
        const lowerItem = resolvedItem.toLowerCase();
        nextMemory = {
          ...nextMemory,
          supplyChainEntries: upsertSupplyChainEntry(nextMemory.supplyChainEntries, {
            ...(id ? { id } : {}),
            itemName: resolvedItem,
            status,
            store: typeof ctx.store === "string" ? scrubEvalText(ctx.store).trim() : null,
            category:
              typeof ctx.category === "string" ? scrubEvalText(ctx.category).trim() : null,
            updatedAtIso: nowIso,
          }),
          knownIngredients: nextMemory.knownIngredients.map((p) =>
            p.name.trim().toLowerCase() === lowerItem
              ? { ...p, used: status === "out" }
              : p,
          ),
        };
        replyText = `Updated ${resolvedItem} to ${status.replace(/_/g, " ")}.`;
        signalToEmit = {
          signalType: "food_picture_saved",
          attributes: { pillar: "supply_chain", action: "save", status, surface },
        };
      }
      break;
    }

    case "nudge.snooze": {
      const nudgeId =
        typeof ctx.nudgeId === "string"
          ? scrubEvalText(ctx.nudgeId).trim()
          : typeof ctx.id === "string"
            ? scrubEvalText(ctx.id).trim()
            : "";
      const kind = normalizePendingNudgeKind(ctx.kind);
      const snoozeHours =
        typeof ctx.snoozeHours === "number" && Number.isFinite(ctx.snoozeHours)
          ? Math.max(1, Math.min(72, Math.round(ctx.snoozeHours)))
          : 6;
      const snoozedUntilIso = new Date(Date.now() + snoozeHours * 3_600_000).toISOString();
      nextMemory = {
        ...nextMemory,
        pendingNudges: updatePendingNudgeStatus(
          nextMemory.pendingNudges,
          nudgeId || kind,
          "snoozed",
          snoozedUntilIso,
        ),
      };
      replyText = `Got it — I'll keep that fridge check tucked away and nudge you in ${snoozeHours} hours.`;
      signalToEmit = {
        signalType: "nudge_acted",
        value: "snooze",
        attributes: { action: "snooze", nudgeKind: kind, surface },
      };
      break;
    }

    case "nudge.dismiss": {
      const nudgeId =
        typeof ctx.nudgeId === "string"
          ? scrubEvalText(ctx.nudgeId).trim()
          : typeof ctx.id === "string"
            ? scrubEvalText(ctx.id).trim()
            : "";
      const kind = normalizePendingNudgeKind(ctx.kind);
      nextMemory = {
        ...nextMemory,
        pendingNudges: updatePendingNudgeStatus(
          nextMemory.pendingNudges,
          nudgeId || kind,
          "dismissed",
        ),
      };
      replyText = "Dismissed — zero clutter.";
      signalToEmit = {
        signalType: "nudge_dismissed",
        value: kind,
        attributes: { action: "dismiss", nudgeKind: kind, surface },
      };
      break;
    }

    case "nudge.complete": {
      const nudgeId =
        typeof ctx.nudgeId === "string"
          ? scrubEvalText(ctx.nudgeId).trim()
          : typeof ctx.id === "string"
            ? scrubEvalText(ctx.id).trim()
            : "";
      const kind = normalizePendingNudgeKind(ctx.kind);
      nextMemory = {
        ...nextMemory,
        pendingNudges: updatePendingNudgeStatus(
          nextMemory.pendingNudges,
          nudgeId || kind,
          "completed",
        ),
      };
      replyText = "Nice — ready whenever you want to list or snap what's in your fridge.";
      signalToEmit = {
        signalType: "nudge_acted",
        value: "complete",
        attributes: { action: "complete", nudgeKind: kind, surface },
      };
      break;
    }

    case "food_picture.kitchen_item": {
      const subAction =
        typeof ctx.action === "string" ? ctx.action.trim().toLowerCase() : "confirm";
      const rawKey =
        typeof ctx.key === "string"
          ? scrubEvalText(ctx.key).trim().toLowerCase()
          : "";
      const rawName =
        typeof ctx.itemName === "string"
          ? scrubEvalText(ctx.itemName).trim()
          : typeof ctx.name === "string"
            ? scrubEvalText(ctx.name).trim()
            : "";
      const matchedCatalog = US_KITCHEN_LIKELIHOOD_PRELOAD.find(
        (entry) =>
          (rawKey && entry.key.toLowerCase() === rawKey) ||
          (rawName && entry.displayName.toLowerCase() === rawName.toLowerCase()),
      );
      const itemKey =
        matchedCatalog?.key ??
        (rawKey || rawName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
      const displayName =
        matchedCatalog?.displayName ?? (rawName || itemKey.replace(/_/g, " ") || "Kitchen staple");
      const currentDismissed = [...(nextMemory.dismissedLikelihoodKeys ?? [])];

      if (subAction === "dismiss") {
        const nextDismissed = itemKey
          ? Array.from(new Set([...currentDismissed, itemKey])).slice(0, 60)
          : currentDismissed;
        const lowerName = displayName.toLowerCase();
        nextMemory = {
          ...nextMemory,
          dismissedLikelihoodKeys: nextDismissed,
          knownIngredients: nextMemory.knownIngredients.map((p) =>
            p.id === `ing_${itemKey}` || p.name.trim().toLowerCase() === lowerName
              ? { ...p, used: true }
              : p,
          ),
        };
        replyText = `Got it — won't assume ${displayName} is in your kitchen.`;
        signalToEmit = {
          signalType: "food_picture_saved",
          attributes: { pillar: "kitchen", action: "dismiss", surface },
        };
      } else if (subAction === "restore") {
        const restoreAll = ctx.restoreAll === true;
        const nextDismissed = restoreAll
          ? []
          : currentDismissed.filter((k) => k.toLowerCase() !== itemKey);
        nextMemory = {
          ...nextMemory,
          dismissedLikelihoodKeys: nextDismissed,
        };
        replyText = restoreAll
          ? "Restored dismissed US kitchen likelihood items."
          : `Restored ${displayName} to your US kitchen baseline.`;
        signalToEmit = {
          signalType: "food_picture_saved",
          attributes: { pillar: "kitchen", action: "restore", surface },
        };
      } else if (subAction === "set_region") {
        const rawRegion =
          typeof ctx.regionCode === "string" ? ctx.regionCode.trim().toUpperCase() : "US";
        const regionCode = /^[A-Z]{2}$/.test(rawRegion) ? rawRegion : "US";
        nextMemory = {
          ...nextMemory,
          kitchenRegion: regionCode,
        };
        replyText = `Kitchen region baseline set to ${regionCode}.`;
        signalToEmit = {
          signalType: "food_picture_saved",
          attributes: { pillar: "kitchen", action: "set_region", regionCode, surface },
        };
      } else {
        const nextDismissed = currentDismissed.filter(
          (k) => k.toLowerCase() !== itemKey,
        );
        const lowerName = displayName.toLowerCase();
        const existingIdx = nextMemory.knownIngredients.findIndex(
          (p) =>
            p.id === `ing_${itemKey}` || p.name.trim().toLowerCase() === lowerName,
        );
        const updatedIngredients =
          existingIdx >= 0
            ? nextMemory.knownIngredients.map((p, idx) =>
                idx === existingIdx ? { ...p, used: false } : p,
              )
            : [
                ...nextMemory.knownIngredients,
                {
                  id: `ing_${itemKey || "item"}`,
                  name: displayName,
                  note: "Confirmed from US fridge/pantry preload",
                  used: false,
                },
              ];
        nextMemory = {
          ...nextMemory,
          knownIngredients: updatedIngredients,
          dismissedLikelihoodKeys: nextDismissed,
        };
        replyText = `Confirmed ${displayName} on hand in your Kitchen.`;
        signalToEmit = {
          signalType: "food_picture_saved",
          attributes: { pillar: "kitchen", action: "confirm", surface },
        };
      }
      break;
    }
  }

  let frames: A2UiServerEnvelope[] = [
    {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: turnId,
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: false,
        components: [
          { id: "root", component: "ColumnShell", children: ["chef_bubble"] },
          { id: "chef_bubble", component: "ChefBubble", text: replyText },
        ],
      },
    },
  ];
  let allergenBlocks = 0;
  const check = AllergenFirewall.inspectWireFrames(frames, nextMemory.hardAllergens);
  if (!check.safe) {
    allergenBlocks = 1;
    frames = [
      {
        version: A2UI_VERSION,
        createSurface: {
          surfaceId: turnId,
          catalogId: POCKET_CHEF_CATALOG_ID,
          sendDataModel: false,
          components: [
            { id: "root", component: "ColumnShell", children: ["chef_bubble"] },
            { id: "chef_bubble", component: "ChefBubble", text: "Updated your Food Picture safely." },
          ],
        },
      },
    ];
  }

  return {
    step: {
      nextState: {
        ...engineState,
        memory: nextMemory,
        nextTurnNumber: engineState.nextTurnNumber + 1,
        createdTurnSurfaces: [...engineState.createdTurnSurfaces, turnId],
      },
      frames,
      allergenBlocks,
    },
    turnId,
    signalToEmit,
  };
}

export function createPocketChefApiServer(options?: PocketChefServerOptions): {
  server: http.Server;
  store: EvalStore;
  listen: (port?: number, host?: string) => Promise<{ port: number; baseUrl: string }>;
  close: () => Promise<void>;
  getActiveStreamCount: () => number;
} {
  const startTime = Date.now();
  const dataDir =
    options?.dataDir !== undefined
      ? options.dataDir
      : process.env.POCKET_CHEF_DATA_DIR ?? ".pocket-chef-data";

  const store = new EvalStore({
    dataDir,
    otlpConfig: options?.otlpConfig,
    metricsConfig: options?.metricsConfig,
    logsConfig: options?.logsConfig,
    ddSite: options?.ddSite,
    ddEnv: options?.ddEnv,
  });
  const llmConfig = resolveLlmConfigFromEnv(options?.llmConfig);
  const maxConcurrentStreams =
    options?.maxConcurrentStreams ?? DEFAULT_MAX_CONCURRENT_STREAMS;
  const rateLimitPerMinute =
    options?.rateLimitPerMinute ?? DEFAULT_RATE_LIMIT_PER_MIN;
  const keepaliveIntervalMs =
    options?.keepaliveIntervalMs ?? DEFAULT_KEEPALIVE_MS;

  const sessions = new Map<string, SessionRecord>();
  const rateWindowMap = new Map<string, number[]>();
  let activeStreams = 0;
  let sessionsRestored = 0;

  const sessionsSnapshotPath = dataDir ? path.join(dataDir, "sessions.json") : null;

  function loadPersistedSessions(): void {
    if (!sessionsSnapshotPath) return;
    try {
      if (!fs.existsSync(sessionsSnapshotPath)) return;
      const raw = fs.readFileSync(sessionsSnapshotPath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return;
      for (const item of parsed.slice(-MAX_PERSISTED_SESSIONS)) {
        if (typeof item !== "object" || item === null) continue;
        const rec = item as Record<string, unknown>;
        const sid = typeof rec.sessionId === "string" ? rec.sessionId.trim() : "";
        if (!sid) continue;
        const memory = normalizeRelationshipMemory(rec.memory);
        const engineStateBase = createInitialEngineState(memory);
        const engineState: ChefEngineState = {
          ...engineStateBase,
          memory,
          nextTurnNumber: !isMemoryEmpty(memory)
            ? Math.max(2, memory.userTurnCount + 2)
            : engineStateBase.nextTurnNumber,
        };
        const history: ConversationTurnEntry[] = Array.isArray(rec.history)
          ? rec.history
              .filter(
                (h): h is ConversationTurnEntry =>
                  typeof h === "object" &&
                  h !== null &&
                  ((h as Record<string, unknown>).role === "user" ||
                    (h as Record<string, unknown>).role === "assistant") &&
                  typeof (h as Record<string, unknown>).content === "string",
              )
              .slice(-24)
          : [];
        const turnCount =
          typeof rec.turnCount === "number" && Number.isFinite(rec.turnCount)
            ? Math.max(0, Math.floor(rec.turnCount))
            : memory.userTurnCount;
        sessions.set(sid, {
          sessionId: sid,
          engineState,
          history,
          turnCount,
          updatedAt:
            typeof rec.updatedAt === "string"
              ? rec.updatedAt
              : new Date().toISOString(),
        });
        sessionsRestored += 1;
      }
    } catch {
      // Corrupt or unreadable snapshot must never block server boot.
    }
  }

  function persistSessions(): void {
    if (!sessionsSnapshotPath || !dataDir) return;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const ordered = [...sessions.values()]
        .sort((a, b) => (a.updatedAt ?? "").localeCompare(b.updatedAt ?? ""))
        .slice(-MAX_PERSISTED_SESSIONS);
      const snapshots: PersistedSessionSnapshot[] = ordered.map((s) => ({
        sessionId: s.sessionId,
        memory: s.engineState.memory,
        history: s.history.slice(-24).map((entry) => ({
          role: entry.role,
          content: scrubEvalText(entry.content).slice(0, 1200),
        })),
        turnCount: s.turnCount,
        updatedAt: s.updatedAt ?? new Date().toISOString(),
      }));
      const tmpPath = `${sessionsSnapshotPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, `${JSON.stringify(snapshots, null, 2)}\n`, "utf8");
      fs.renameSync(tmpPath, sessionsSnapshotPath);
    } catch {
      // Persistence is best-effort; never fail an active chat turn.
    }
  }

  loadPersistedSessions();

  function checkSessionRateLimit(sessionId: string): {
    allowed: boolean;
    retryAfterSeconds: number;
  } {
    const now = Date.now();
    const cutoff = now - 60_000;
    const recent = (rateWindowMap.get(sessionId) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= rateLimitPerMinute) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
      rateWindowMap.set(sessionId, recent);
      return { allowed: false, retryAfterSeconds };
    }
    recent.push(now);
    rateWindowMap.set(sessionId, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  function hydrateOrGetSession(
    sessionId: string,
    suppliedMemory?: unknown,
    suppliedDeviceContext?: unknown,
    explicitHealthDisconnect = false,
  ): { session: SessionRecord; existed: boolean } {
    const normalizedDc = scrubDeviceContext(suppliedDeviceContext);
    const existing = sessions.get(sessionId);
    if (existing) {
      if (suppliedMemory !== undefined && suppliedMemory !== null) {
        const normalized = normalizeRelationshipMemory(suppliedMemory);
        const mergedMem = mergeRelationshipMemories(
          existing.engineState.memory,
          normalized,
          { explicitHealthDisconnect },
        );
        const effectiveDc = normalizedDc
          ? mergeDeviceContexts(mergedMem.deviceContext, normalizedDc, {
              explicitDisconnect: explicitHealthDisconnect,
            })
          : mergedMem.deviceContext;
        existing.engineState = {
          ...existing.engineState,
          memory: effectiveDc
            ? { ...mergedMem, deviceContext: effectiveDc }
            : mergedMem,
          nextTurnNumber: Math.max(
            existing.engineState.nextTurnNumber,
            mergedMem.userTurnCount + 2,
          ),
        };
      } else if (normalizedDc) {
        const effectiveDc = mergeDeviceContexts(
          existing.engineState.memory.deviceContext,
          normalizedDc,
          { explicitDisconnect: explicitHealthDisconnect },
        );
        existing.engineState = {
          ...existing.engineState,
          memory: effectiveDc
            ? { ...existing.engineState.memory, deviceContext: effectiveDc }
            : existing.engineState.memory,
        };
      }
      return { session: existing, existed: true };
    }

    const baseMemory =
      suppliedMemory !== undefined && suppliedMemory !== null
        ? normalizeRelationshipMemory(suppliedMemory)
        : undefined;
    const baseDc = baseMemory?.deviceContext
      ? scrubDeviceContext(baseMemory.deviceContext)
      : undefined;
    const effectiveDc = mergeDeviceContexts(baseDc, normalizedDc, {
      explicitDisconnect: explicitHealthDisconnect,
    });
    const engineStateBase = createInitialEngineState(baseMemory);
    const memoryWithDc = effectiveDc
      ? { ...engineStateBase.memory, deviceContext: effectiveDc }
      : engineStateBase.memory;
    const engineState: ChefEngineState = {
      ...engineStateBase,
      memory: memoryWithDc,
      nextTurnNumber:
        baseMemory && !isMemoryEmpty(baseMemory)
          ? Math.max(2, baseMemory.userTurnCount + 2)
          : engineStateBase.nextTurnNumber,
    };
    const created: SessionRecord = {
      sessionId,
      engineState,
      history: [],
      turnCount: baseMemory?.userTurnCount ?? 0,
    };
    sessions.set(sessionId, created);
    return { session: created, existed: false };
  }

  async function executeTurn(params: {
    session: SessionRecord;
    inputType: "start" | "message" | "action" | "forget_fact" | "reset";
    text?: string;
    actionRaw?: unknown;
    factId?: string;
    traceId: string;
  }): Promise<{
    step: ChefEngineStepResult;
    agentMode: AgentMode;
    fallbackUsed: boolean;
    fallbackReason?: string;
    turnId: string;
    phaseTimings: TurnPhaseTimings;
    collectionHooks?: ChefCollectionHooksSpec;
  }> {
    const policy = store.getActivePolicy();
    const { session, inputType } = params;

    if (inputType === "start") {
      const tCompile0 = performance.now();
      const step = OpenEndedCoachEngine.startSession(session.engineState.memory, policy);
      const compileMs = Math.max(0, Math.round(performance.now() - tCompile0));
      const tFw0 = performance.now();
      AllergenFirewall.inspectWireFrames(step.frames, step.nextState.memory.hardAllergens);
      const firewallMs = Math.max(0, Math.round(performance.now() - tFw0));
      session.engineState = step.nextState;
      session.turnCount = step.nextState.memory.userTurnCount;
      const turnId =
        step.nextState.createdTurnSurfaces[
          step.nextState.createdTurnSurfaces.length - 1
        ] ?? "turn_1";
      return {
        step,
        agentMode: "local-fallback",
        fallbackUsed: false,
        turnId,
        phaseTimings: { nlParseMs: 0, llmMs: 0, firewallMs, compileMs },
      };
    }

    if (inputType === "reset") {
      const tCompile0 = performance.now();
      const preservedDc = session.engineState.memory.deviceContext;
      const rawStep = OpenEndedCoachEngine.resetToDayOne(session.engineState, policy);
      const step: ChefEngineStepResult = preservedDc
        ? {
            ...rawStep,
            nextState: {
              ...rawStep.nextState,
              memory: {
                ...rawStep.nextState.memory,
                deviceContext: preservedDc,
              },
            },
          }
        : rawStep;
      const compileMs = Math.max(0, Math.round(performance.now() - tCompile0));
      const tFw0 = performance.now();
      AllergenFirewall.inspectWireFrames(step.frames, step.nextState.memory.hardAllergens);
      const firewallMs = Math.max(0, Math.round(performance.now() - tFw0));
      session.engineState = step.nextState;
      session.history = [];
      session.turnCount = 0;
      const turnId =
        step.nextState.createdTurnSurfaces[
          step.nextState.createdTurnSurfaces.length - 1
        ] ?? "turn_1";
      return {
        step,
        agentMode: "local-fallback",
        fallbackUsed: false,
        turnId,
        phaseTimings: { nlParseMs: 0, llmMs: 0, firewallMs, compileMs },
      };
    }

    if (inputType === "forget_fact") {
      const factId = params.factId?.trim() ?? "";
      const tCompile0 = performance.now();
      const step = OpenEndedCoachEngine.forgetFact(session.engineState, factId);
      const compileMs = Math.max(0, Math.round(performance.now() - tCompile0));
      const tFw0 = performance.now();
      AllergenFirewall.inspectWireFrames(step.frames, step.nextState.memory.hardAllergens);
      const firewallMs = Math.max(0, Math.round(performance.now() - tFw0));
      session.engineState = step.nextState;
      return {
        step,
        agentMode: "local-fallback",
        fallbackUsed: false,
        turnId: `forget_${session.engineState.nextTurnNumber}`,
        phaseTimings: { nlParseMs: 0, llmMs: 0, firewallMs, compileMs },
      };
    }

    if (inputType === "action") {
      const tParse0 = performance.now();
      const envelope = normalizeClientActionEnvelope(params.actionRaw);
      const nlParseMs = Math.max(0, Math.round(performance.now() - tParse0));
      if (!envelope) {
        throw new EvalValidationError("Invalid A2UI client action envelope");
      }
      // Route conversational `chat.reply` quick-reply actions (e.g., Android chip taps & "Why this?")
      // through the full live LLM message path rather than bypassing Gemini into local-fallback!
      if (envelope.action.name === "chat.reply") {
        const ctx = envelope.action.context;
        const replyText =
          typeof ctx.text === "string" && ctx.text.trim()
            ? ctx.text.trim()
            : typeof ctx.payload === "string" && ctx.payload.trim()
              ? ctx.payload.trim()
              : "";
        if (replyText) {
          return executeTurn({
            session,
            inputType: "message",
            text: replyText,
            traceId: params.traceId,
          });
        }
      }
      if (FOOD_PICTURE_ACTION_NAMES.has(envelope.action.name)) {
        const tCompile0 = performance.now();
        const handled = handleFoodPictureAction(
          session.engineState,
          envelope,
          new Date().toISOString(),
        );
        const compileMs = Math.max(0, Math.round(performance.now() - tCompile0));
        session.engineState = handled.step.nextState;
        session.turnCount = handled.step.nextState.memory.userTurnCount;
        store.ingestSignals(
          {
            eventId: randomUUID(),
            sessionId: session.sessionId,
            turnId: handled.turnId,
            signalType: handled.signalToEmit.signalType,
            ...(handled.signalToEmit.value !== undefined
              ? { value: handled.signalToEmit.value }
              : {}),
            attributes: handled.signalToEmit.attributes,
          },
          { traceId: params.traceId },
        );
        return {
          step: handled.step,
          agentMode: "local-fallback",
          fallbackUsed: false,
          turnId: handled.turnId,
          phaseTimings: { nlParseMs, llmMs: 0, firewallMs: 0, compileMs },
        };
      }
      const tCompile0 = performance.now();
      const step = OpenEndedCoachEngine.handleAction(
        session.engineState,
        envelope,
        policy,
      );
      const compileMs = Math.max(0, Math.round(performance.now() - tCompile0));
      const tFw0 = performance.now();
      AllergenFirewall.inspectWireFrames(step.frames, step.nextState.memory.hardAllergens);
      const firewallMs = Math.max(0, Math.round(performance.now() - tFw0));
      session.engineState = step.nextState;
      session.turnCount = step.nextState.memory.userTurnCount;
      const turnId =
        step.nextState.createdTurnSurfaces[
          step.nextState.createdTurnSurfaces.length - 1
        ] ?? `action_${session.engineState.nextTurnNumber}`;
      return {
        step,
        agentMode: "local-fallback",
        fallbackUsed: false,
        turnId,
        phaseTimings: { nlParseMs, llmMs: 0, firewallMs, compileMs },
      };
    }

    // inputType === "message"
    const text = params.text ?? "";
    const nowIso = new Date().toISOString();
    const tParse0 = performance.now();
    const parsedUtterance = ChefNaturalLanguageParser.parse(text);
    const nlParseMs = Math.max(0, Math.round(performance.now() - tParse0));
    const configuredProvider = resolveActiveProvider(llmConfig);
    const turnId = `turn_${session.engineState.nextTurnNumber}`;

    const emitZeroPiiTurnSignals = (
      savedPillars: readonly string[],
      nudgeShown: boolean,
      surface: string,
    ): void => {
      const items: Array<{
        eventId: string;
        sessionId: string;
        turnId: string;
        signalType: SignalType;
        value?: string;
        attributes: Record<string, string>;
      }> = [];
      for (const pillar of new Set(savedPillars)) {
        items.push({
          eventId: randomUUID(),
          sessionId: session.sessionId,
          turnId,
          signalType: "food_picture_saved",
          attributes: { pillar, action: "auto_capture", surface },
        });
      }
      if (nudgeShown) {
        items.push({
          eventId: randomUUID(),
          sessionId: session.sessionId,
          turnId,
          signalType: "nudge_shown",
          value: "fridge_photo",
          attributes: { nudgeKind: "fridge_photo", surface },
        });
      }
      if (items.length > 0) {
        store.ingestSignals({ items }, { traceId: params.traceId });
      }
    };

    if (configuredProvider !== "local-fallback") {
      // Absorb explicit facts + deterministic preferenceFacts + clarified health goals + parsed Food Picture cues locally first so memory + allergens stay 100% accurate before LLM prompt + firewall
      const tPreCompile0 = performance.now();
      const rawPreFallback = OpenEndedCoachEngine.handleUserMessage(
        session.engineState,
        text,
        policy,
      );
      const preHealthMemory = applyParsedHealthContextToMemory(
        mergeLearnedFactsIntoMemory(
          rawPreFallback.nextState.memory,
          parsedUtterance.preferenceFacts,
        ),
        parsedUtterance.clarifiedHealthGoalSummary,
        parsedUtterance.declinedHealthSync,
      );
      const parsedFoodRes = applyParsedFoodPictureToMemory(
        preHealthMemory,
        parsedUtterance,
        nowIso,
      );
      const preFallback: ChefEngineStepResult = {
        ...rawPreFallback,
        nextState: {
          ...rawPreFallback.nextState,
          memory: parsedFoodRes.memory,
        },
      };
      const preCompileElapsed = performance.now() - tPreCompile0;

      const tLlm0 = performance.now();
      const llmRes = await generateLlmTurnFrames({
        config: llmConfig,
        history: session.history,
        userPrompt: text,
        memory: preFallback.nextState.memory,
        policy,
        turnId,
      });
      const llmMs = Math.max(0, Math.round(performance.now() - tLlm0));

      if (llmRes.ok && llmRes.frames.length > 0) {
        const tFw0 = performance.now();
        AllergenFirewall.inspectWireFrames(
          llmRes.frames,
          preFallback.nextState.memory.hardAllergens,
        );
        const firewallMs = Math.max(0, Math.round(performance.now() - tFw0));

        const tPostCompile0 = performance.now();
        const withWeightsMemory = mergeLlmLearnedWeightsIntoMemory(
          preFallback.nextState.memory,
          llmRes.learnedWeights,
        );
        const hookMerge = applyLlmCollectionHooksToMemory(
          withWeightsMemory,
          llmRes.collectionHooks,
          parsedUtterance,
          nowIso,
        );
        const enrichedMemory = hookMerge.memory;
        const enrichedNextState: ChefEngineState = {
          ...preFallback.nextState,
          memory: enrichedMemory,
        };
        const assistantSummary =
          extractBubbleSummaryFromFrames(llmRes.frames) || "(A2UI turn)";
        const compileMs = Math.max(
          0,
          Math.round(preCompileElapsed + (performance.now() - tPostCompile0)),
        );

        session.engineState = enrichedNextState;
        session.turnCount = enrichedMemory.userTurnCount;
        session.history.push(
          { role: "user", content: text },
          { role: "assistant", content: assistantSummary },
        );
        if (session.history.length > 24) {
          session.history = session.history.slice(-24);
        }
        const surface = (enrichedMemory.deviceContext ?? DEFAULT_WEB_DEVICE_CONTEXT).surface;
        emitZeroPiiTurnSignals(
          [...parsedFoodRes.savedPillars, ...hookMerge.savedPillars],
          parsedFoodRes.nudgeShown || hookMerge.nudgeShown,
          surface,
        );
        return {
          step: {
            nextState: enrichedNextState,
            frames: llmRes.frames,
            allergenBlocks: 0,
          },
          agentMode: llmRes.provider,
          fallbackUsed: false,
          turnId,
          phaseTimings: {
            nlParseMs,
            llmMs,
            firewallMs,
            compileMs,
            repairPasses: llmRes.repairPasses ?? 0,
          },
          ...(llmRes.collectionHooks ? { collectionHooks: llmRes.collectionHooks } : {}),
        };
      }

      // Upstream failed, timed out, or failed AllergenFirewall -> graceful fallback <= 250ms
      const tFw0 = performance.now();
      AllergenFirewall.inspectWireFrames(
        preFallback.frames,
        preFallback.nextState.memory.hardAllergens,
      );
      const firewallMs = Math.max(0, Math.round(performance.now() - tFw0));

      if (llmRes.allergenBlocks > 0) {
        for (const allergen of llmRes.blockedAllergens) {
          store.recordAllergenBlock({
            traceId: params.traceId,
            sessionId: session.sessionId,
            provider: llmRes.provider,
            allergen,
          });
        }
      } else {
        store.log(
          "warn",
          "llm_fallback",
          `Provider ${llmRes.provider} fell back to local coach (${llmRes.failureReason ?? "unknown"})`,
          {
            traceId: params.traceId,
            userId: session.sessionId,
            attributes: {
              provider: llmRes.provider,
              reason: llmRes.failureReason ?? "unknown",
              fallbackUsed: true,
            },
          },
        );
      }

      const tPostCompile0 = performance.now();
      const fallbackSummary =
        extractBubbleSummaryFromFrames(preFallback.frames) || "(A2UI turn)";
      const compileMs = Math.max(
        0,
        Math.round(preCompileElapsed + (performance.now() - tPostCompile0)),
      );

      session.engineState = preFallback.nextState;
      session.turnCount = preFallback.nextState.memory.userTurnCount;
      session.history.push(
        { role: "user", content: text },
        { role: "assistant", content: fallbackSummary },
      );
      if (session.history.length > 24) {
        session.history = session.history.slice(-24);
      }
      return {
        step: {
          ...preFallback,
          allergenBlocks: preFallback.allergenBlocks + llmRes.allergenBlocks,
        },
        agentMode: "local-fallback",
        fallbackUsed: true,
        fallbackReason: llmRes.failureReason ?? "upstream_fallback",
        turnId,
        phaseTimings: {
          nlParseMs,
          llmMs,
          firewallMs,
          compileMs,
          repairPasses: llmRes.repairPasses ?? 0,
        },
      };
    }

    const tCompile0 = performance.now();
    const rawStep = OpenEndedCoachEngine.handleUserMessage(
      session.engineState,
      text,
      policy,
    );
    const enrichedHealthMemory = applyParsedHealthContextToMemory(
      mergeLearnedFactsIntoMemory(
        rawStep.nextState.memory,
        parsedUtterance.preferenceFacts,
      ),
      parsedUtterance.clarifiedHealthGoalSummary,
      parsedUtterance.declinedHealthSync,
    );
    const parsedFoodLocal = applyParsedFoodPictureToMemory(
      enrichedHealthMemory,
      parsedUtterance,
      nowIso,
    );
    const step: ChefEngineStepResult = {
      ...rawStep,
      nextState: {
        ...rawStep.nextState,
        memory: parsedFoodLocal.memory,
      },
    };
    const localSummary = extractBubbleSummaryFromFrames(step.frames) || "(A2UI turn)";
    const compileMs = Math.max(0, Math.round(performance.now() - tCompile0));

    const tFw0 = performance.now();
    AllergenFirewall.inspectWireFrames(step.frames, step.nextState.memory.hardAllergens);
    const firewallMs = Math.max(0, Math.round(performance.now() - tFw0));

    session.engineState = step.nextState;
    session.turnCount = step.nextState.memory.userTurnCount;
    session.history.push(
      { role: "user", content: text },
      { role: "assistant", content: localSummary },
    );
    if (session.history.length > 24) {
      session.history = session.history.slice(-24);
    }
    const localSurface = (step.nextState.memory.deviceContext ?? DEFAULT_WEB_DEVICE_CONTEXT).surface;
    emitZeroPiiTurnSignals(
      parsedFoodLocal.savedPillars,
      parsedFoodLocal.nudgeShown,
      localSurface,
    );
    return {
      step,
      agentMode: "local-fallback",
      fallbackUsed: false,
      turnId,
      phaseTimings: { nlParseMs, llmMs: 0, firewallMs, compileMs },
    };
  }

  async function handleSseTurnRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    route: string,
    trace: TraceContext,
    explicitSessionId?: string,
  ): Promise<void> {
    const reqStart = Date.now();
    const rawBody = (await readJsonBody(req)) as Record<string, unknown>;
    if (typeof rawBody !== "object" || rawBody === null || Array.isArray(rawBody)) {
      sendJson(
        res,
        400,
        { error: "Body must be a JSON object", traceId: trace.traceId },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 400,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    const sessionId =
      explicitSessionId ??
      (typeof rawBody.sessionId === "string" && rawBody.sessionId.trim()
        ? rawBody.sessionId.trim()
        : randomUUID());

    if (explicitSessionId && !sessions.has(explicitSessionId) && !rawBody.memory) {
      sendJson(
        res,
        404,
        { error: "Session not found", traceId: trace.traceId },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 404,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    const rawInputType =
      typeof rawBody.inputType === "string"
        ? rawBody.inputType
        : typeof rawBody.kind === "string"
          ? rawBody.kind
          : "";
    if (
      rawInputType !== "start" &&
      rawInputType !== "message" &&
      rawInputType !== "action" &&
      rawInputType !== "forget_fact" &&
      rawInputType !== "reset"
    ) {
      sendJson(
        res,
        400,
        {
          error: "inputType/kind must be one of start|message|action|forget_fact|reset",
          traceId: trace.traceId,
        },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 400,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    let text: string | undefined;
    if (rawInputType === "message") {
      text = typeof rawBody.text === "string" ? rawBody.text : "";
      if (text.trim().length === 0 || text.length > MAX_MESSAGE_CHARS) {
        sendJson(
          res,
          400,
          {
            error: `message text must be between 1 and ${MAX_MESSAGE_CHARS} characters`,
            traceId: trace.traceId,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route,
          method: "POST",
          statusCode: 400,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }
    }

    if (rawInputType === "action" && !normalizeClientActionEnvelope(rawBody.action)) {
      sendJson(
        res,
        400,
        { error: "action envelope requires non-empty action.name", traceId: trace.traceId },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 400,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    if (activeStreams >= maxConcurrentStreams) {
      sendJson(
        res,
        503,
        { error: "Server SSE stream capacity saturated", traceId: trace.traceId },
        { "Retry-After": "5", traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 503,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    const rate = checkSessionRateLimit(sessionId);
    if (!rate.allowed) {
      sendJson(
        res,
        429,
        { error: "Per-session rate limit exceeded", traceId: trace.traceId },
        {
          "Retry-After": String(rate.retryAfterSeconds),
          traceparent: trace.traceparent,
        },
      );
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 429,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
      return;
    }

    const { session } = hydrateOrGetSession(
      sessionId,
      rawBody.memory,
      rawBody.deviceContext,
      rawBody.explicitHealthDisconnect === true,
    );

    activeStreams += 1;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      traceparent: trace.traceparent,
    });
    res.flushHeaders();

    let seq = 1;
    const writeSse = (event: string, data: unknown): void => {
      if (res.writableEnded) return;
      const payload = `id: ${seq++}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      res.write(payload);
    };

    const keepaliveTimer = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": keepalive\n\n");
      }
    }, keepaliveIntervalMs);

    try {
      const result = await executeTurn({
        session,
        inputType: rawInputType,
        text,
        actionRaw: rawBody.action,
        factId: typeof rawBody.factId === "string" ? rawBody.factId : undefined,
        traceId: trace.traceId,
      });

      const currentPolicy = store.getActivePolicy();

      writeSse("meta", {
        traceId: trace.traceId,
        spanId: trace.spanId,
        turnId: result.turnId,
        sessionId,
        agentMode: result.agentMode,
        calibrationVersion: currentPolicy.revision,
        policyRevision: currentPolicy.revision,
        activeDirectives: currentPolicy.activeDirectives,
        fallbackUsed: result.fallbackUsed,
        ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
        ...(result.collectionHooks ? { collectionHooks: result.collectionHooks } : {}),
      });

      for (const frame of result.step.frames) {
        writeSse("a2ui", frame);
      }

      const memorySnapshot: RelationshipMemory = result.step.nextState.memory;
      writeSse("memory", memorySnapshot);

      const latencyMs = Date.now() - reqStart;
      const actionEnvelope =
        rawInputType === "action"
          ? normalizeClientActionEnvelope(rawBody.action)
          : null;
      const chatReplyActionText =
        rawInputType === "action" && actionEnvelope?.action.name === "chat.reply"
          ? typeof actionEnvelope.action.context.text === "string" &&
            actionEnvelope.action.context.text.trim()
            ? actionEnvelope.action.context.text.trim()
            : typeof actionEnvelope.action.context.payload === "string" &&
                actionEnvelope.action.context.payload.trim()
              ? actionEnvelope.action.context.payload.trim()
              : null
          : null;
      const effectiveTraceInputType = chatReplyActionText ? "message" : rawInputType;
      const userInputSummary =
        rawInputType === "message"
          ? text
          : chatReplyActionText
            ? chatReplyActionText
            : rawInputType === "action" && actionEnvelope
              ? `action:${actionEnvelope.action.name} ${JSON.stringify(actionEnvelope.action.context)}`
              : rawInputType === "forget_fact" && typeof rawBody.factId === "string"
                ? `forget_fact:${rawBody.factId}`
                : rawInputType;
      const chefReplySummary = extractBubbleSummaryFromFrames(result.step.frames);
      const tFidelity0 = performance.now();
      const fidelity = extractTurnFidelityFromFrames(result.step.frames);
      const fidelityMs = Math.max(0, Math.round(performance.now() - tFidelity0));
      const phaseTimings: TurnPhaseTimings = {
        ...result.phaseTimings,
        compileMs: (result.phaseTimings.compileMs ?? 0) + fidelityMs,
      };

      const foodPictureSummary = summarizeFoodPicture(memorySnapshot);
      store.recordTrace({
        traceId: trace.traceId,
        spanId: trace.spanId,
        turnId: result.turnId,
        sessionId,
        inputType: effectiveTraceInputType,
        agentMode: result.agentMode,
        fallbackUsed: result.fallbackUsed,
        fallbackReason: result.fallbackReason,
        allergenBlocks: result.step.allergenBlocks,
        frameCount: result.step.frames.length,
        policyRevision: currentPolicy.revision,
        latencyMs,
        phaseTimings,
        userInput: userInputSummary,
        chefReply: chefReplySummary || undefined,
        renderedComponents: fidelity.renderedComponents,
        renderedCardTexts: fidelity.renderedCardTexts,
        renderedCards: fidelity.renderedCards,
        quickReplyLabels: fidelity.quickReplyLabels,
        quickReplies: fidelity.quickReplies,
        diningSpotCount: fidelity.diningSpotCount,
        choiceDeckItemCount: fidelity.choiceDeckItemCount,
        activeDirectives: currentPolicy.activeDirectives,
        memorySummary: {
          userTurnCount: memorySnapshot.userTurnCount,
          learnedFactCount: memorySnapshot.learnedFacts.length,
          hardAllergens: memorySnapshot.hardAllergens,
          graduatedModules: memorySnapshot.graduatedModules,
          culinaryNoteCount: memorySnapshot.culinaryNotes.length,
          cookbookCount: foodPictureSummary.cookbookCount,
          blackBookCount: foodPictureSummary.blackBookCount,
          supplyChainCount: foodPictureSummary.supplyChainCount,
          activeNudgeCount: foodPictureSummary.activeNudgeCount,
          knownIngredients: memorySnapshot.knownIngredients.map((i) => i.name),
          ...(memorySnapshot.deviceContext
            ? { deviceContext: memorySnapshot.deviceContext }
            : {}),
        },
      });

      session.updatedAt = new Date().toISOString();
      persistSessions();

      writeSse("done", {
        traceId: trace.traceId,
        spanId: trace.spanId,
        turnId: result.turnId,
        sessionId,
        provider: result.agentMode,
        agentMode: result.agentMode,
        frameCount: result.step.frames.length,
        allergenBlocks: result.step.allergenBlocks,
        latencyMs,
        elapsedMs: latencyMs,
        phaseTimings,
        policyRevision: currentPolicy.revision,
        calibrationVersion: currentPolicy.revision,
        fallbackUsed: result.fallbackUsed,
        ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
        ...(result.collectionHooks ? { collectionHooks: result.collectionHooks } : {}),
        foodPicture: foodPictureSummary,
        memory: memorySnapshot,
      });

      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 200,
        durationMs: latencyMs,
        traceId: trace.traceId,
      });
    } catch (err) {
      const scrubbed = scrubEvalText(
        err instanceof Error ? err.message : "Turn execution failed",
      );
      store.captureError(err, { traceId: trace.traceId, userId: sessionId });
      writeSse("error", {
        code: "STREAM_EXECUTION_ERROR",
        message: scrubbed,
        traceId: trace.traceId,
      });
      store.recordRequestMetric({
        route,
        method: "POST",
        statusCode: 500,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
    } finally {
      clearInterval(keepaliveTimer);
      activeStreams = Math.max(0, activeStreams - 1);
      if (!res.writableEnded) {
        res.end();
      }
    }
  }

  const server = http.createServer(async (req, res) => {
    const reqStart = Date.now();
    const trace = resolveTrace(req);
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    // Scrub headers immediately at telemetry boundary (Zero-PII)
    store.scrubRequestHeaders(req.headers);

    try {
      if (method === "GET" && pathname === "/health") {
        const summary = store.getSummary();
        const provider = resolveActiveProvider(llmConfig);
        const body = {
          status: "ok",
          service: "@cmp/pocket-chef-api",
          version: "0.3.0",
          protocolVersion: A2UI_VERSION,
          catalogId: POCKET_CHEF_CATALOG_ID,
          provider,
          activeProvider: provider,
          policyRevision: summary.policyRevision,
          activePolicy: summary.activePolicy,
          activeDirectives: summary.activeDirectives,
          totals: {
            sessions: sessions.size,
            traces: summary.totalTraces,
            feedback: summary.totalFeedback,
            signals: Object.values(summary.signalCounts).reduce((a, b) => a + b, 0),
            allergenBlocks: summary.allergenBlocks,
          },
          otlp: summary.otlp,
          datadog: summary.datadog,
          environment: options?.ddEnv ?? process.env.DD_ENV ?? "development",
          persistence: {
            enabled: Boolean(dataDir),
            sessionsRestored,
          },
          uptimeMs: Date.now() - startTime,
        };
        sendJson(res, 200, body, { traceparent: trace.traceparent });
        store.recordRequestMetric({
          route: "/health",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/kitchen/preload") {
        const regionParam = url.searchParams.get("region") ?? "US";
        const sid = url.searchParams.get("sessionId");
        const sessionMem = sid ? sessions.get(sid)?.engineState.memory : undefined;
        const preload = getRegionalKitchenPreload(
          sessionMem?.kitchenRegion ?? regionParam,
          sessionMem?.hardAllergens ?? [],
          sessionMem?.dismissedLikelihoodKeys ?? [],
          sessionMem?.knownIngredients ?? [],
        );
        sendJson(res, 200, preload, { traceparent: trace.traceparent });
        store.recordRequestMetric({
          route: "/api/v1/kitchen/preload",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/cookbook/generated") {
        const sid = url.searchParams.get("sessionId");
        const sessionMem = sid
          ? sessions.get(sid)?.engineState.memory ?? createEmptyMemory()
          : createEmptyMemory();
        const generated = generateProgressiveCookbook(sessionMem);
        sendJson(res, 200, generated, { traceparent: trace.traceparent });
        store.recordRequestMetric({
          route: "/api/v1/cookbook/generated",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/chef/stream") {
        await handleSseTurnRequest(req, res, "/api/v1/chef/stream", trace);
        return;
      }

      if (method === "POST" && pathname === "/api/v1/sessions") {
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        if (typeof body !== "object" || body === null || Array.isArray(body)) {
          sendJson(
            res,
            400,
            { error: "Request body must be a JSON object", traceId: trace.traceId },
            { traceparent: trace.traceparent },
          );
          return;
        }
        const sessionId =
          typeof body.sessionId === "string" && body.sessionId.trim()
            ? body.sessionId.trim()
            : randomUUID();
        const { session, existed } = hydrateOrGetSession(
          sessionId,
          body.initialMemory ?? body.memory,
          body.deviceContext,
          body.explicitHealthDisconnect === true,
        );
        const activePolicy = store.getActivePolicy();
        const step = OpenEndedCoachEngine.startSession(
          session.engineState.memory,
          activePolicy,
        );
        session.engineState = step.nextState;
        session.turnCount = step.nextState.memory.userTurnCount;
        session.updatedAt = new Date().toISOString();
        persistSessions();
        const statusCode = existed ? 200 : 201;
        sendJson(
          res,
          statusCode,
          {
            sessionId,
            traceId: trace.traceId,
            frames: step.frames,
            memory: step.nextState.memory,
            deviceContext: step.nextState.memory.deviceContext ?? null,
            policy: activePolicy,
            policyRevision: activePolicy.revision,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/sessions",
          method,
          statusCode,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      const sessionMatch = /^\/api\/v1\/sessions\/([^/]+)$/.exec(pathname);
      if (method === "GET" && sessionMatch) {
        const sessionId = decodeURIComponent(sessionMatch[1]!);
        const session = sessions.get(sessionId);
        if (!session) {
          sendJson(
            res,
            404,
            { error: "Session not found", traceId: trace.traceId },
            { traceparent: trace.traceparent },
          );
          store.recordRequestMetric({
            route: "/api/v1/sessions/:sessionId",
            method,
            statusCode: 404,
            durationMs: Date.now() - reqStart,
            traceId: trace.traceId,
          });
          return;
        }
        const activePolicy = store.getActivePolicy();
        sendJson(
          res,
          200,
          {
            sessionId,
            memory: session.engineState.memory,
            deviceContext: session.engineState.memory.deviceContext ?? null,
            policy: activePolicy,
            policyRevision: activePolicy.revision,
            turnCount: session.turnCount,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/sessions/:sessionId",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      const sessionStreamMatch = /^\/api\/v1\/sessions\/([^/]+)\/stream$/.exec(
        pathname,
      );
      if (method === "POST" && sessionStreamMatch) {
        const sessionId = decodeURIComponent(sessionStreamMatch[1]!);
        await handleSseTurnRequest(
          req,
          res,
          "/api/v1/sessions/:sessionId/stream",
          trace,
          sessionId,
        );
        return;
      }

      if (method === "POST" && pathname === "/api/v1/evals/feedback") {
        const body = await readJsonBody(req);
        const result = store.ingestFeedback(body, {
          traceId: trace.traceId,
          spanId: trace.spanId,
        });
        sendJson(
          res,
          202,
          {
            ...result,
            traceId: trace.traceId,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/evals/feedback",
          method,
          statusCode: 202,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/evals/signal") {
        const body = await readJsonBody(req);
        const result = store.ingestSignals(body, {
          traceId: trace.traceId,
          spanId: trace.spanId,
        });
        sendJson(
          res,
          202,
          {
            ...result,
            traceId: trace.traceId,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/evals/signal",
          method,
          statusCode: 202,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/evals/persona-report") {
        const rawBody = await readJsonBody(req);
        if (typeof rawBody !== "object" || rawBody === null || Array.isArray(rawBody)) {
          throw new EvalValidationError("persona-report body must be a JSON object");
        }
        const body = rawBody as Record<string, unknown>;
        const evalInput: PersonaEvaluationInput = {
          ...(body as unknown as PersonaEvaluationInput),
          traceId:
            typeof body.traceId === "string" && body.traceId.trim()
              ? body.traceId.trim()
              : trace.traceId,
          spanId:
            typeof body.spanId === "string" && body.spanId.trim()
              ? body.spanId.trim()
              : trace.spanId,
        };
        const evaluation = store.recordPersonaEvaluation(evalInput);
        sendJson(
          res,
          202,
          {
            recorded: true,
            evaluation,
            datadog: store.getDatadogStatus(),
            traceId: trace.traceId,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/evals/persona-report",
          method,
          statusCode: 202,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/evals/summary") {
        const summary = store.getSummary();
        sendJson(res, 200, summary, { traceparent: trace.traceparent });
        store.recordRequestMetric({
          route: "/api/v1/evals/summary",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/evals/export") {
        const format = url.searchParams.get("format") ?? "";
        const exported = store.exportRecords(format);
        if (!exported) {
          sendJson(
            res,
            400,
            { error: "Query parameter format must be 'jsonl' or 'dataset'", traceId: trace.traceId },
            { traceparent: trace.traceparent },
          );
          store.recordRequestMetric({
            route: "/api/v1/evals/export",
            method,
            statusCode: 400,
            durationMs: Date.now() - reqStart,
            traceId: trace.traceId,
          });
          return;
        }
        res.writeHead(200, {
          "Content-Type": exported.contentType,
          "Cache-Control": "no-store",
          traceparent: trace.traceparent,
        });
        res.end(exported.body);
        store.recordRequestMetric({
          route: "/api/v1/evals/export",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && (pathname === "/" || pathname === "/app")) {
        const html = renderPocketChefWebClientHtml({
          activeProvider: resolveActiveProvider(llmConfig),
          otlp: store.getOtlpStatus(),
          datadog: store.getDatadogStatus(),
          ddRumClientToken: process.env.DD_RUM_CLIENT_TOKEN,
          ddRumApplicationId: process.env.DD_RUM_APPLICATION_ID,
          ddSite: process.env.DD_SITE,
          ddEnv: process.env.DD_ENV,
        });
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          traceparent: trace.traceparent,
        });
        res.end(html);
        store.recordRequestMetric({
          route: pathname,
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/evals/sessions") {
        sendJson(
          res,
          200,
          { sessions: store.listSessions(), traceId: trace.traceId },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/evals/sessions",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      const replayMatch = /^\/api\/v1\/evals\/sessions\/([^/]+)\/replay$/.exec(
        pathname,
      );
      if (method === "GET" && replayMatch) {
        const sessionId = decodeURIComponent(replayMatch[1]!);
        const replay = store.getSessionReplay(sessionId);
        if (!replay) {
          sendJson(
            res,
            404,
            { error: "Session replay not found", traceId: trace.traceId },
            { traceparent: trace.traceparent },
          );
          store.recordRequestMetric({
            route: "/api/v1/evals/sessions/:sessionId/replay",
            method,
            statusCode: 404,
            durationMs: Date.now() - reqStart,
            traceId: trace.traceId,
          });
          return;
        }
        sendJson(res, 200, replay, { traceparent: trace.traceparent });
        store.recordRequestMetric({
          route: "/api/v1/evals/sessions/:sessionId/replay",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      const scorecardMatch =
        /^\/api\/v1\/evals\/sessions\/([^/]+)\/scorecard$/.exec(pathname);
      if (method === "GET" && scorecardMatch) {
        const sessionId = decodeURIComponent(scorecardMatch[1]!);
        const scorecard = store.evaluateSessionScorecard(sessionId);
        if (!scorecard) {
          sendJson(
            res,
            404,
            { error: "Session scorecard not found", traceId: trace.traceId },
            { traceparent: trace.traceparent },
          );
          store.recordRequestMetric({
            route: "/api/v1/evals/sessions/:sessionId/scorecard",
            method,
            statusCode: 404,
            durationMs: Date.now() - reqStart,
            traceId: trace.traceId,
          });
          return;
        }
        const shouldEmit =
          url.searchParams.get("emit") === "1" ||
          url.searchParams.get("emit") === "true";
        const evaluation = shouldEmit
          ? store.recordPersonaEvaluation({
              sessionId,
              personaId: url.searchParams.get("personaId")?.trim() || "session_scorecard",
              personaName: url.searchParams.get("personaName")?.trim() || undefined,
              scorecard,
              traceId: trace.traceId,
              spanId: trace.spanId,
            })
          : undefined;
        sendJson(
          res,
          200,
          {
            sessionId,
            scorecard,
            ...(shouldEmit ? { emitted: true, evaluation } : {}),
            traceId: trace.traceId,
          },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: "/api/v1/evals/sessions/:sessionId/scorecard",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      if (method === "GET" && pathname === "/evals") {
        const html = store.renderDashboardHtml();
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          traceparent: trace.traceparent,
        });
        res.end(html);
        store.recordRequestMetric({
          route: "/evals",
          method,
          statusCode: 200,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      sendJson(
        res,
        404,
        { error: "Not Found", traceId: trace.traceId },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route: pathname,
        method,
        statusCode: 404,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        sendJson(
          res,
          413,
          { error: err.message, code: "PAYLOAD_TOO_LARGE", traceId: trace.traceId },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: pathname,
          method,
          statusCode: 413,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }
      if (err instanceof BadJsonError || err instanceof EvalValidationError) {
        const statusCode =
          err instanceof EvalValidationError ? err.statusCode : 400;
        sendJson(
          res,
          statusCode,
          { error: scrubEvalText(err.message), traceId: trace.traceId },
          { traceparent: trace.traceparent },
        );
        store.recordRequestMetric({
          route: pathname,
          method,
          statusCode,
          durationMs: Date.now() - reqStart,
          traceId: trace.traceId,
        });
        return;
      }

      store.captureError(err, { traceId: trace.traceId });
      sendJson(
        res,
        500,
        { error: "Internal Server Error", traceId: trace.traceId },
        { traceparent: trace.traceparent },
      );
      store.recordRequestMetric({
        route: pathname,
        method,
        statusCode: 500,
        durationMs: Date.now() - reqStart,
        traceId: trace.traceId,
      });
    }
  });

  return {
    server,
    store,
    getActiveStreamCount: () => activeStreams,
    listen(port = options?.port ?? 8787, host = options?.host ?? "0.0.0.0") {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.removeListener("error", reject);
          const addr = server.address();
          const boundPort =
            typeof addr === "object" && addr !== null ? addr.port : port;
          const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
          resolve({
            port: boundPort,
            baseUrl: `http://${displayHost}:${boundPort}`,
          });
        });
      });
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    },
  };
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const port = Number.parseInt(process.env.PORT ?? "8787", 10) || 8787;
  const host = process.env.HOST ?? "0.0.0.0";
  const instance = createPocketChefApiServer({ port, host });
  void instance.listen(port, host).then(({ port: boundPort, baseUrl }) => {
    console.log(`@cmp/pocket-chef-api listening on ${baseUrl} (port ${boundPort})`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`@cmp/pocket-chef-api received ${signal}; draining...`);
    const forceTimer = setTimeout(() => process.exit(0), 3_000);
    forceTimer.unref();
    void instance.close().finally(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
