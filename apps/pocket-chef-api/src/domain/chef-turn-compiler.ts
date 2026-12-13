/**
 * Pure functional compiler from compact LLM `ChefTurnSpec` JSON into strict A2UI v1.0
 * server envelopes (`pocketchef/relationship-ui/v1`, `ADR-007`, `REQ-PC-16`).
 *
 * Decouples natural, expert-chef conversational prose from verbose A2UI wire syntax so
 * upstream LLMs maintain voice warmth while emitting 100% schema-valid frames.
 */

import {
  A2UI_VERSION,
  POCKET_CHEF_CATALOG_ID,
  validateA2UiServerEnvelope,
  type A2UiComponentWireDef,
  type A2UiServerEnvelope,
} from "./a2ui.js";
import { normalizeSupplyChainStatus, type SupplyChainStatus } from "./models.js";

export const QUICK_REPLY_NUDGE_KINDS = [
  "explain_why",
  "share_pantry",
  "clarify_goal",
  "connect_health",
  "swap_staples",
  "next_move",
  "save_cookbook",
  "save_black_book",
  "update_supply",
  "remind_fridge_photo",
] as const;

export type QuickReplyNudgeKind = (typeof QUICK_REPLY_NUDGE_KINDS)[number];

const QUICK_REPLY_NUDGE_KIND_SET: ReadonlySet<string> = new Set(
  QUICK_REPLY_NUDGE_KINDS,
);

export const CHEF_INSIGHT_KINDS = [
  "why_it_fits",
  "nutrition_goal",
  "pantry_swaps",
  "technique_edge",
  "habit_routine",
] as const;

export type ChefInsightKind = (typeof CHEF_INSIGHT_KINDS)[number];

const CHEF_INSIGHT_KIND_SET: ReadonlySet<string> = new Set(CHEF_INSIGHT_KINDS);

const DEFAULT_INSIGHT_TITLES: Readonly<Record<ChefInsightKind, string>> = {
  why_it_fits: "Why this fits you",
  nutrition_goal: "Nutrition & goal lens",
  pantry_swaps: "Pantry & easy swaps",
  technique_edge: "Chef's technique edge",
  habit_routine: "Routine & momentum",
};

export interface ChefInsightSpec {
  readonly kind: ChefInsightKind;
  readonly title: string;
  readonly body: string;
  readonly bullets?: readonly string[];
}

export interface ChefQuickReplySpec {
  readonly label: string;
  readonly payload?: string;
  readonly action?: string;
  readonly nudgeKind?: QuickReplyNudgeKind;
}

export interface ChefCulinaryNoteSpec {
  readonly title: string;
  readonly category?: string;
  readonly summary: string;
  readonly bullets?: readonly string[];
}

export interface ChefDiningSpotSpec {
  readonly id?: string;
  readonly name: string;
  readonly cuisine?: string;
  readonly priceTier?: string;
  readonly vibe?: string;
  readonly orderThis?: string;
  readonly whyItFits?: string;
}

export interface ChefDiningPicksSpec {
  readonly title?: string;
  readonly subtitle?: string;
  readonly spots: readonly ChefDiningSpotSpec[];
}

export interface ChefChoiceItemSpec {
  readonly id?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly whyThisFits?: string;
  readonly timeMinutes?: number;
  readonly estimatedCostDollars?: number;
  readonly ctaLabel?: string;
}

export interface ChefChoiceDeckSpec {
  readonly title?: string;
  readonly subtitle?: string;
  readonly items: readonly ChefChoiceItemSpec[];
}

export interface ChefCookbookCandidateSpec {
  readonly title: string;
  readonly mealSlot?: string;
  readonly craftTip?: string;
  readonly macroNote?: string;
  readonly baseIngredients?: readonly string[];
  readonly userTweaks?: readonly string[];
}

export interface ChefBlackBookCandidateSpec {
  readonly restaurantName: string;
  readonly cuisine?: string;
  readonly bestDishes?: readonly string[];
  readonly vetoedDishes?: readonly string[];
  readonly craftNote?: string;
  readonly priceTier?: string;
}

export interface ChefSupplyChainUpdateSpec {
  readonly itemName: string;
  readonly status: SupplyChainStatus;
  readonly store?: string;
}

export interface ChefDeferFridgePhotoNudgeSpec {
  readonly title: string;
  readonly reason: string;
}

export interface ChefCollectionHooksSpec {
  readonly cookbookCandidate?: ChefCookbookCandidateSpec;
  readonly blackBookCandidate?: ChefBlackBookCandidateSpec;
  readonly supplyChainUpdates?: readonly ChefSupplyChainUpdateSpec[];
  readonly deferFridgePhotoNudge?: ChefDeferFridgePhotoNudgeSpec;
}

export interface ChefTurnSpec {
  readonly reply: string;
  readonly whyThisFits?: string;
  readonly insights?: readonly ChefInsightSpec[];
  readonly quickReplies?: readonly ChefQuickReplySpec[];
  readonly culinaryNote?: ChefCulinaryNoteSpec;
  readonly diningPicks?: ChefDiningPicksSpec;
  readonly choiceDeck?: ChefChoiceDeckSpec;
  readonly collectionHooks?: ChefCollectionHooksSpec;
  readonly hiddenWeightsObserved?: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function slugifyId(raw: string, fallback: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36);
  return clean || fallback;
}

const DANGLING_TRAILING_WORD_REGEX =
  /\s+\b(?:the|a|an|to|of|for|with|on|in|at|by|and|or|but|from|into|onto|as|your|my|their|our|that|this|these|those|is|are|was|were)\s*$/i;

/**
 * Pure word-boundary truncator that NEVER slices mid-word or leaves a dangling
 * trailing preposition/article (fixing copy cuts like `"red pepper on the si"`
 * and `"cool down the"`).
 */
export function truncateAtWordBoundary(raw: string, maxChars: number): string {
  const clean = raw.trim().replace(/[ \t]+/g, " ");
  if (maxChars <= 0) return "";
  if (clean.length <= maxChars) return clean;
  if (maxChars <= 4) return clean.slice(0, maxChars);

  const windowSlice = clean.slice(0, maxChars);

  // Prefer ending cleanly on a complete sentence if one finishes past 55% of budget
  const minSentenceIdx = Math.floor(maxChars * 0.55);
  let bestSentenceEnd = -1;
  for (let i = windowSlice.length - 1; i >= minSentenceIdx; i -= 1) {
    const ch = windowSlice[i];
    if (ch === "." || ch === "!" || ch === "?") {
      const next = clean[i + 1];
      if (!next || /\s/.test(next)) {
        bestSentenceEnd = i;
        break;
      }
    }
  }
  if (bestSentenceEnd >= minSentenceIdx) {
    return windowSlice.slice(0, bestSentenceEnd + 1).trim();
  }

  // Reserve 3 chars for ellipsis so output stays strictly within maxChars
  const ellipsis = "...";
  const bodyBudget = Math.max(1, maxChars - ellipsis.length);
  let candidate = clean.slice(0, bodyBudget);
  const nextCharAfterCut = clean[bodyBudget];

  // If cutting mid-word, step back to the last whitespace boundary
  if (nextCharAfterCut && !/[\s.,!?;:)\]]/.test(nextCharAfterCut)) {
    const lastSpace = candidate.lastIndexOf(" ");
    if (lastSpace > 0) {
      candidate = candidate.slice(0, lastSpace);
    }
  }

  candidate = candidate.trim().replace(/[,;:\-(/]+$/g, "").trim();

  // Strip dangling trailing articles/prepositions/conjunctions (e.g. "cool down the")
  let stripped = candidate;
  for (let guard = 0; guard < 3; guard += 1) {
    const nextStripped = stripped.replace(DANGLING_TRAILING_WORD_REGEX, "").trim();
    if (nextStripped === stripped || nextStripped.length < Math.min(8, bodyBudget / 2)) {
      break;
    }
    stripped = nextStripped.replace(/[,;:\-(/]+$/g, "").trim();
  }

  if (!stripped) {
    const fallbackSpace = clean.slice(0, bodyBudget).lastIndexOf(" ");
    stripped =
      fallbackSpace > 0
        ? clean.slice(0, fallbackSpace).trim()
        : clean.slice(0, bodyBudget).trim();
  }

  if (/[.!?]$/.test(stripped)) {
    return stripped;
  }
  return `${stripped}${ellipsis}`;
}

function normalizeNudgeKind(raw: unknown): QuickReplyNudgeKind | undefined {
  if (typeof raw !== "string") return undefined;
  const normalized = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return QUICK_REPLY_NUDGE_KIND_SET.has(normalized)
    ? (normalized as QuickReplyNudgeKind)
    : undefined;
}

function normalizeInsightKind(raw: unknown): ChefInsightKind {
  if (typeof raw === "string") {
    const normalized = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (CHEF_INSIGHT_KIND_SET.has(normalized)) {
      return normalized as ChefInsightKind;
    }
  }
  return "why_it_fits";
}

function normalizeInsightMatchKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isWhyItFitsInsight(insight: ChefInsightSpec, whyThisFits?: string): boolean {
  if (insight.kind === "why_it_fits") return true;
  const normTitle = normalizeInsightMatchKey(insight.title);
  if (normTitle === "why this fits you" || normTitle === "why this fits" || normTitle === "why it fits") {
    return true;
  }
  if (whyThisFits) {
    const normWhy = normalizeInsightMatchKey(whyThisFits);
    const normBody = normalizeInsightMatchKey(insight.body);
    if (normWhy && normBody && normWhy === normBody) {
      return true;
    }
  }
  return false;
}

function mergeAndDeduplicateInsights(
  insights: readonly ChefInsightSpec[] | undefined,
  whyThisFits: string | undefined,
): ChefInsightSpec[] {
  const result: ChefInsightSpec[] = [];
  const seenKinds = new Set<ChefInsightKind>();
  const seenTitles = new Set<string>();
  const seenBodies = new Set<string>();

  if (insights) {
    for (const item of insights) {
      const cleanBody = truncateAtWordBoundary(item.body, 280);
      if (!cleanBody) continue;
      const cleanTitle =
        truncateAtWordBoundary(item.title, 72) || DEFAULT_INSIGHT_TITLES[item.kind];
      const normTitle = normalizeInsightMatchKey(cleanTitle);
      const normBody = normalizeInsightMatchKey(cleanBody);
      if (seenKinds.has(item.kind) || seenTitles.has(normTitle) || seenBodies.has(normBody)) {
        continue;
      }
      seenKinds.add(item.kind);
      seenTitles.add(normTitle);
      seenBodies.add(normBody);
      const cleanBullets = item.bullets
        ? item.bullets
            .map((b) => truncateAtWordBoundary(b, 160))
            .filter((b) => b.length > 0)
            .slice(0, 3)
        : undefined;
      result.push({
        kind: item.kind,
        title: cleanTitle,
        body: cleanBody,
        ...(cleanBullets && cleanBullets.length > 0 ? { bullets: cleanBullets } : {}),
      });
      if (result.length >= 4) break;
    }
  }

  if (whyThisFits && result.length > 0) {
    const alreadyHasWhy = result.some((item) => isWhyItFitsInsight(item, whyThisFits));
    if (!alreadyHasWhy) {
      const whyBody = truncateAtWordBoundary(whyThisFits, 280);
      if (whyBody) {
        result.unshift({
          kind: "why_it_fits",
          title: DEFAULT_INSIGHT_TITLES.why_it_fits,
          body: whyBody,
        });
      }
    }
  }

  return result.slice(0, 4);
}

/**
 * Type guard / parser for a compact LLM `ChefTurnSpec` object.
 * Returns `null` if the payload is a raw A2UI envelope or lacks a non-empty `reply`.
 */
export function parseChefTurnSpec(raw: unknown): ChefTurnSpec | null {
  if (!isPlainObject(raw)) return null;
  if (
    "createSurface" in raw ||
    "updateComponents" in raw ||
    "updateDataModel" in raw ||
    "deleteSurface" in raw
  ) {
    return null;
  }

  const reply = typeof raw.reply === "string" ? raw.reply.trim() : "";
  if (!reply) return null;

  const whyThisFits =
    typeof raw.whyThisFits === "string" && raw.whyThisFits.trim()
      ? truncateAtWordBoundary(raw.whyThisFits, 300)
      : undefined;

  const parsedInsights: ChefInsightSpec[] = [];
  if (Array.isArray(raw.insights)) {
    const seenKinds = new Set<ChefInsightKind>();
    const seenTitles = new Set<string>();
    const seenBodies = new Set<string>();
    for (const item of raw.insights) {
      if (!isPlainObject(item)) continue;
      const bodyRaw = typeof item.body === "string" ? item.body : "";
      const body = bodyRaw.trim() ? truncateAtWordBoundary(bodyRaw, 280) : "";
      if (!body) continue;
      const kind = normalizeInsightKind(item.kind);
      const title =
        typeof item.title === "string" && item.title.trim()
          ? truncateAtWordBoundary(item.title, 72)
          : DEFAULT_INSIGHT_TITLES[kind];
      const normTitle = normalizeInsightMatchKey(title);
      const normBody = normalizeInsightMatchKey(body);
      if (seenKinds.has(kind) || seenTitles.has(normTitle) || seenBodies.has(normBody)) {
        continue;
      }
      seenKinds.add(kind);
      seenTitles.add(normTitle);
      seenBodies.add(normBody);
      const bullets = Array.isArray(item.bullets)
        ? item.bullets
            .filter((b): b is string => typeof b === "string" && b.trim().length > 0)
            .map((b) => truncateAtWordBoundary(b, 160))
            .filter((b) => b.length > 0)
            .slice(0, 3)
        : undefined;
      parsedInsights.push({
        kind,
        title,
        body,
        ...(bullets && bullets.length > 0 ? { bullets } : {}),
      });
      if (parsedInsights.length >= 4) break;
    }
  }

  const quickReplies: ChefQuickReplySpec[] = [];
  if (Array.isArray(raw.quickReplies)) {
    for (const item of raw.quickReplies.slice(0, 4)) {
      if (typeof item === "string" && item.trim()) {
        const label = truncateAtWordBoundary(item, 64);
        quickReplies.push({ label, payload: label, action: "chat.reply" });
      } else if (isPlainObject(item) && typeof item.label === "string" && item.label.trim()) {
        const label = truncateAtWordBoundary(item.label, 64);
        const payload =
          typeof item.payload === "string" && item.payload.trim()
            ? truncateAtWordBoundary(item.payload, 280)
            : label;
        const action =
          typeof item.action === "string" && item.action.trim()
            ? item.action.trim()
            : "chat.reply";
        const nudgeKind = normalizeNudgeKind(item.nudgeKind);
        quickReplies.push({
          label,
          payload,
          action,
          ...(nudgeKind ? { nudgeKind } : {}),
        });
      }
    }
  }

  let culinaryNote: ChefCulinaryNoteSpec | undefined;
  if (isPlainObject(raw.culinaryNote)) {
    const title =
      typeof raw.culinaryNote.title === "string"
        ? truncateAtWordBoundary(raw.culinaryNote.title, 120)
        : "";
    const summary =
      typeof raw.culinaryNote.summary === "string"
        ? truncateAtWordBoundary(raw.culinaryNote.summary, 800)
        : typeof raw.culinaryNote.body === "string"
          ? truncateAtWordBoundary(raw.culinaryNote.body, 800)
          : "";
    if (title && summary) {
      const bullets = Array.isArray(raw.culinaryNote.bullets)
        ? raw.culinaryNote.bullets
            .filter((b): b is string => typeof b === "string" && b.trim().length > 0)
            .map((b) => truncateAtWordBoundary(b, 260))
            .slice(0, 5)
        : undefined;
      culinaryNote = {
        title,
        category:
          typeof raw.culinaryNote.category === "string" && raw.culinaryNote.category.trim()
            ? truncateAtWordBoundary(raw.culinaryNote.category, 48)
            : "Chef Craft",
        summary,
        ...(bullets && bullets.length > 0 ? { bullets } : {}),
      };
    }
  }

  let diningPicks: ChefDiningPicksSpec | undefined;
  if (isPlainObject(raw.diningPicks) && Array.isArray(raw.diningPicks.spots)) {
    const spots: ChefDiningSpotSpec[] = [];
    for (let i = 0; i < Math.min(raw.diningPicks.spots.length, 3); i += 1) {
      const s = raw.diningPicks.spots[i];
      if (!isPlainObject(s) || typeof s.name !== "string" || !s.name.trim()) continue;
      spots.push({
        id:
          typeof s.id === "string" && s.id.trim()
            ? slugifyId(s.id, `spot_${i + 1}`)
            : slugifyId(s.name, `spot_${i + 1}`),
        name: truncateAtWordBoundary(s.name, 100),
        ...(typeof s.cuisine === "string" && s.cuisine.trim()
          ? { cuisine: truncateAtWordBoundary(s.cuisine, 48) }
          : {}),
        ...(typeof s.priceTier === "string" && s.priceTier.trim()
          ? { priceTier: truncateAtWordBoundary(s.priceTier, 24) }
          : {}),
        ...(typeof s.vibe === "string" && s.vibe.trim()
          ? { vibe: truncateAtWordBoundary(s.vibe, 120) }
          : {}),
        ...(typeof s.orderThis === "string" && s.orderThis.trim()
          ? { orderThis: truncateAtWordBoundary(s.orderThis, 280) }
          : {}),
        ...(typeof s.whyItFits === "string" && s.whyItFits.trim()
          ? { whyItFits: truncateAtWordBoundary(s.whyItFits, 300) }
          : {}),
      });
    }
    if (spots.length > 0) {
      diningPicks = {
        ...(typeof raw.diningPicks.title === "string" && raw.diningPicks.title.trim()
          ? { title: truncateAtWordBoundary(raw.diningPicks.title, 100) }
          : {}),
        ...(typeof raw.diningPicks.subtitle === "string" && raw.diningPicks.subtitle.trim()
          ? { subtitle: truncateAtWordBoundary(raw.diningPicks.subtitle, 240) }
          : {}),
        spots,
      };
    }
  }

  let choiceDeck: ChefChoiceDeckSpec | undefined;
  if (isPlainObject(raw.choiceDeck) && Array.isArray(raw.choiceDeck.items)) {
    const items: ChefChoiceItemSpec[] = [];
    for (let i = 0; i < Math.min(raw.choiceDeck.items.length, 3); i += 1) {
      const it = raw.choiceDeck.items[i];
      if (!isPlainObject(it) || typeof it.title !== "string" || !it.title.trim()) continue;
      items.push({
        id:
          typeof it.id === "string" && it.id.trim()
            ? slugifyId(it.id, `choice_${i + 1}`)
            : slugifyId(it.title, `choice_${i + 1}`),
        title: truncateAtWordBoundary(it.title, 100),
        ...(typeof it.subtitle === "string" && it.subtitle.trim()
          ? { subtitle: truncateAtWordBoundary(it.subtitle, 280) }
          : {}),
        ...(typeof it.whyThisFits === "string" && it.whyThisFits.trim()
          ? { whyThisFits: truncateAtWordBoundary(it.whyThisFits, 300) }
          : {}),
        ...(typeof it.timeMinutes === "number" && Number.isFinite(it.timeMinutes)
          ? { timeMinutes: Math.max(1, Math.round(it.timeMinutes)) }
          : {}),
        ...(typeof it.estimatedCostDollars === "number" &&
        Number.isFinite(it.estimatedCostDollars)
          ? { estimatedCostDollars: Math.max(1, Math.round(it.estimatedCostDollars)) }
          : {}),
        ...(typeof it.ctaLabel === "string" && it.ctaLabel.trim()
          ? { ctaLabel: truncateAtWordBoundary(it.ctaLabel, 40) }
          : {}),
      });
    }
    if (items.length > 0) {
      choiceDeck = {
        ...(typeof raw.choiceDeck.title === "string" && raw.choiceDeck.title.trim()
          ? { title: truncateAtWordBoundary(raw.choiceDeck.title, 100) }
          : {}),
        ...(typeof raw.choiceDeck.subtitle === "string" && raw.choiceDeck.subtitle.trim()
          ? { subtitle: truncateAtWordBoundary(raw.choiceDeck.subtitle, 240) }
          : {}),
        items,
      };
    }
  }

  const hiddenWeightsObserved = Array.isArray(raw.hiddenWeightsObserved)
    ? raw.hiddenWeightsObserved
        .filter((w): w is string => typeof w === "string" && w.trim().length > 0)
        .map((w) => truncateAtWordBoundary(w, 64))
        .slice(0, 8)
    : undefined;

  let collectionHooks: ChefCollectionHooksSpec | undefined;
  if (isPlainObject(raw.collectionHooks)) {
    const rawHooks = raw.collectionHooks;
    let cookbookCandidate: ChefCookbookCandidateSpec | undefined;
    if (isPlainObject(rawHooks.cookbookCandidate) && typeof rawHooks.cookbookCandidate.title === "string") {
      const cb = rawHooks.cookbookCandidate;
      const title = truncateAtWordBoundary(cb.title as string, 120);
      if (title) {
        const baseIngredients = Array.isArray(cb.baseIngredients)
          ? cb.baseIngredients
              .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
              .map((x) => truncateAtWordBoundary(x, 60))
              .slice(0, 8)
          : undefined;
        const userTweaks = Array.isArray(cb.userTweaks)
          ? cb.userTweaks
              .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
              .map((x) => truncateAtWordBoundary(x, 120))
              .slice(0, 4)
          : undefined;
        cookbookCandidate = {
          title,
          ...(typeof cb.mealSlot === "string" && cb.mealSlot.trim()
            ? { mealSlot: truncateAtWordBoundary(cb.mealSlot, 32) }
            : {}),
          ...(typeof cb.craftTip === "string" && cb.craftTip.trim()
            ? { craftTip: truncateAtWordBoundary(cb.craftTip, 240) }
            : {}),
          ...(typeof cb.macroNote === "string" && cb.macroNote.trim()
            ? { macroNote: truncateAtWordBoundary(cb.macroNote, 180) }
            : {}),
          ...(baseIngredients && baseIngredients.length > 0 ? { baseIngredients } : {}),
          ...(userTweaks && userTweaks.length > 0 ? { userTweaks } : {}),
        };
      }
    }

    let blackBookCandidate: ChefBlackBookCandidateSpec | undefined;
    if (isPlainObject(rawHooks.blackBookCandidate) && typeof rawHooks.blackBookCandidate.restaurantName === "string") {
      const bb = rawHooks.blackBookCandidate;
      const restaurantName = truncateAtWordBoundary(bb.restaurantName as string, 120);
      if (restaurantName) {
        const bestDishes = Array.isArray(bb.bestDishes)
          ? bb.bestDishes
              .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
              .map((x) => truncateAtWordBoundary(x, 80))
              .slice(0, 4)
          : undefined;
        const vetoedDishes = Array.isArray(bb.vetoedDishes)
          ? bb.vetoedDishes
              .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
              .map((x) => truncateAtWordBoundary(x, 80))
              .slice(0, 4)
          : undefined;
        blackBookCandidate = {
          restaurantName,
          ...(typeof bb.cuisine === "string" && bb.cuisine.trim()
            ? { cuisine: truncateAtWordBoundary(bb.cuisine, 48) }
            : {}),
          ...(bestDishes && bestDishes.length > 0 ? { bestDishes } : {}),
          ...(vetoedDishes && vetoedDishes.length > 0 ? { vetoedDishes } : {}),
          ...(typeof bb.craftNote === "string" && bb.craftNote.trim()
            ? { craftNote: truncateAtWordBoundary(bb.craftNote, 200) }
            : {}),
          ...(typeof bb.priceTier === "string" && bb.priceTier.trim()
            ? { priceTier: truncateAtWordBoundary(bb.priceTier, 24) }
            : {}),
        };
      }
    }

    const supplyChainUpdates: ChefSupplyChainUpdateSpec[] = [];
    if (Array.isArray(rawHooks.supplyChainUpdates)) {
      for (const item of rawHooks.supplyChainUpdates.slice(0, 6)) {
        if (!isPlainObject(item) || typeof item.itemName !== "string") continue;
        const itemName = truncateAtWordBoundary(item.itemName, 64);
        if (!itemName) continue;
        supplyChainUpdates.push({
          itemName,
          status: normalizeSupplyChainStatus(item.status),
          ...(typeof item.store === "string" && item.store.trim()
            ? { store: truncateAtWordBoundary(item.store, 48) }
            : {}),
        });
      }
    }

    let deferFridgePhotoNudge: ChefDeferFridgePhotoNudgeSpec | undefined;
    if (
      isPlainObject(rawHooks.deferFridgePhotoNudge) &&
      typeof rawHooks.deferFridgePhotoNudge.title === "string" &&
      typeof rawHooks.deferFridgePhotoNudge.reason === "string"
    ) {
      const title = truncateAtWordBoundary(rawHooks.deferFridgePhotoNudge.title, 100);
      const reason = truncateAtWordBoundary(rawHooks.deferFridgePhotoNudge.reason, 200);
      if (title && reason) {
        deferFridgePhotoNudge = { title, reason };
      }
    }

    if (
      cookbookCandidate ||
      blackBookCandidate ||
      supplyChainUpdates.length > 0 ||
      deferFridgePhotoNudge
    ) {
      collectionHooks = {
        ...(cookbookCandidate ? { cookbookCandidate } : {}),
        ...(blackBookCandidate ? { blackBookCandidate } : {}),
        ...(supplyChainUpdates.length > 0 ? { supplyChainUpdates } : {}),
        ...(deferFridgePhotoNudge ? { deferFridgePhotoNudge } : {}),
      };
    }
  }

  return {
    reply: truncateAtWordBoundary(reply, 2800),
    ...(whyThisFits ? { whyThisFits } : {}),
    ...(parsedInsights.length > 0 ? { insights: parsedInsights } : {}),
    ...(quickReplies.length > 0 ? { quickReplies } : {}),
    ...(culinaryNote ? { culinaryNote } : {}),
    ...(diningPicks ? { diningPicks } : {}),
    ...(choiceDeck ? { choiceDeck } : {}),
    ...(collectionHooks ? { collectionHooks } : {}),
    ...(hiddenWeightsObserved && hiddenWeightsObserved.length > 0
      ? { hiddenWeightsObserved }
      : {}),
  };
}

/**
 * Compiles a validated `ChefTurnSpec` into strict A2UI v1.0 envelopes.
 */
export function compileChefTurnSpecToA2Ui(
  spec: ChefTurnSpec,
  turnId: string,
): A2UiServerEnvelope[] {
  const safeSurfaceId = turnId.trim() || "turn_1";
  const childIds: string[] = ["chef_bubble"];
  const compiledInsights = mergeAndDeduplicateInsights(spec.insights, spec.whyThisFits);
  const effectiveWhyThisFits =
    compiledInsights.find((item) => item.kind === "why_it_fits")?.body ??
    spec.whyThisFits;

  const components: A2UiComponentWireDef[] = [
    {
      id: "chef_bubble",
      component: "ChefBubble",
      text: spec.reply,
      ...(effectiveWhyThisFits ? { whyThisFits: effectiveWhyThisFits } : {}),
      ...(compiledInsights.length > 0
        ? {
            insights: compiledInsights.map((ins) => ({
              kind: ins.kind,
              title: ins.title,
              body: ins.body,
              ...(ins.bullets && ins.bullets.length > 0 ? { bullets: [...ins.bullets] } : {}),
            })),
          }
        : {}),
    },
  ];

  if (spec.diningPicks && spec.diningPicks.spots.length > 0) {
    childIds.push("dining_picks");
    components.push({
      id: "dining_picks",
      component: "DiningSpotsCard",
      title: spec.diningPicks.title ?? "Tonight's Move",
      ...(spec.diningPicks.subtitle ? { subtitle: spec.diningPicks.subtitle } : {}),
      spots: spec.diningPicks.spots.map((s, idx) => ({
        id: s.id ?? `spot_${idx + 1}`,
        name: s.name,
        ...(s.cuisine ? { cuisine: s.cuisine } : {}),
        ...(s.priceTier ? { priceTier: s.priceTier } : {}),
        ...(s.vibe ? { vibe: s.vibe } : {}),
        ...(s.orderThis ? { orderThis: s.orderThis } : {}),
        ...(s.whyItFits ? { whyItFits: s.whyItFits } : {}),
      })),
    });
  }

  if (spec.choiceDeck && spec.choiceDeck.items.length > 0) {
    childIds.push("choice_deck");
    components.push({
      id: "choice_deck",
      component: "ChoiceDeckCard",
      title: spec.choiceDeck.title ?? "Options That Fit",
      ...(spec.choiceDeck.subtitle ? { subtitle: spec.choiceDeck.subtitle } : {}),
      items: spec.choiceDeck.items.map((it, idx) => ({
        id: it.id ?? `choice_${idx + 1}`,
        title: it.title,
        ...(it.subtitle ? { subtitle: it.subtitle } : {}),
        ...(it.whyThisFits ? { whyThisFits: it.whyThisFits } : {}),
        ...(it.timeMinutes !== undefined ? { timeMinutes: it.timeMinutes } : {}),
        ...(it.estimatedCostDollars !== undefined
          ? { estimatedCostDollars: it.estimatedCostDollars }
          : {}),
        ctaLabel: it.ctaLabel ?? "Go with this",
        action: "chat.reply",
      })),
    });
  }

  if (spec.culinaryNote) {
    childIds.push("culinary_note");
    const noteId = slugifyId(spec.culinaryNote.title, `note_${safeSurfaceId}`);
    components.push({
      id: "culinary_note",
      component: "CulinaryNoteCard",
      mode: "single",
      canRemove: false,
      moduleId: "chef_notes",
      noteId,
      title: spec.culinaryNote.title,
      category: spec.culinaryNote.category ?? "Chef Craft",
      summary: spec.culinaryNote.summary,
      body: spec.culinaryNote.summary,
      bullets: spec.culinaryNote.bullets ?? [],
      saveActionLabel: "Save to Chef's Notes",
    });
  }

  if (spec.quickReplies && spec.quickReplies.length > 0) {
    childIds.push("quick_replies");
    components.push({
      id: "quick_replies",
      component: "QuickReplies",
      options: spec.quickReplies.slice(0, 4).map((q) => ({
        label: q.label,
        action: q.action ?? "chat.reply",
        payload: q.payload ?? q.label,
        ...(q.nudgeKind ? { nudgeKind: q.nudgeKind } : {}),
      })),
    });
  }

  const rootComp: A2UiComponentWireDef = {
    id: "root",
    component: "ColumnShell",
    children: childIds,
  };

  const envelope: A2UiServerEnvelope = {
    version: A2UI_VERSION,
    createSurface: {
      surfaceId: safeSurfaceId,
      catalogId: POCKET_CHEF_CATALOG_ID,
      sendDataModel: false,
      components: [rootComp, ...components],
    },
  };

  const check = validateA2UiServerEnvelope(envelope);
  if (check.valid) {
    return [envelope];
  }

  // Fallback to minimal valid ChefBubble-only surface if byte limit exceeded
  const minimal: A2UiServerEnvelope = {
    version: A2UI_VERSION,
    createSurface: {
      surfaceId: safeSurfaceId,
      catalogId: POCKET_CHEF_CATALOG_ID,
      sendDataModel: false,
      components: [
        { id: "root", component: "ColumnShell", children: ["chef_bubble"] },
        { id: "chef_bubble", component: "ChefBubble", text: truncateAtWordBoundary(spec.reply, 1800) },
      ],
    },
  };
  return [minimal];
}
