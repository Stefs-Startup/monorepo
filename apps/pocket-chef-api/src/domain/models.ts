/**
 * Pure domain models for `@cmp/pocket-chef-api` (ADR-007: zero Node/FS/HTTP/env dependencies).
 * Wire-compatible 1:1 with `apps/pocket-chef` Android `RelationshipMemoryDto` and `EvalModels.kt`
 * (`REQ-PC-11`, `REQ-PC-12`, `REQ-PC-13`, `REQ-PC-16`, `RFC-0006`).
 */

import { createDefaultTakeoutAxes, type TakeoutAxes } from "./takeout-companion.js";

export const ALL_ALLERGENS = [
  "PEANUT",
  "TREE_NUT",
  "DAIRY",
  "GLUTEN",
  "SHELLFISH",
  "EGG",
  "SOY",
  "SESAME",
] as const;

export type Allergen = (typeof ALL_ALLERGENS)[number];

export const ALLERGEN_LABELS: Readonly<Record<Allergen, string>> = {
  PEANUT: "Peanut",
  TREE_NUT: "Tree Nut",
  DAIRY: "Dairy",
  GLUTEN: "Gluten",
  SHELLFISH: "Shellfish",
  EGG: "Egg",
  SOY: "Soy",
  SESAME: "Sesame",
};

export const KITCHEN_MODULE_IDS = [
  "tonight_plan",
  "groceries",
  "pantry",
  "spend_pulse",
  "dining_spots",
  "chef_notes",
] as const;

export type KitchenModuleId = (typeof KITCHEN_MODULE_IDS)[number];

export const KITCHEN_MODULE_DISPLAY_NAMES: Readonly<Record<KitchenModuleId, string>> = {
  tonight_plan: "Tonight's Plan",
  groceries: "Grocery List",
  pantry: "On Hand",
  spend_pulse: "Weekly Spend",
  dining_spots: "Saved Spots",
  chef_notes: "Chef's Notes",
};

export type CanonicalTopic =
  | "household"
  | "allergens"
  | "cooking_rhythm"
  | "budget"
  | "pantry"
  | "dining_vibe"
  | "skill_level";

export type VetoReason = "TOO_PRICEY" | "TOO_NOISY" | "NOT_IN_MOOD";

export const VETO_REASON_LABELS: Readonly<Record<VetoReason, string>> = {
  TOO_PRICEY: "Too pricey",
  TOO_NOISY: "Too noisy",
  NOT_IN_MOOD: "Different vibe",
};

export interface LearnedFact {
  readonly id: string;
  readonly category: string;
  readonly summary: string;
  readonly allergen?: Allergen | null;
  readonly ingredientKey?: string | null;
  readonly clearsBudget?: boolean;
  readonly clearsHousehold?: boolean;
  readonly clearsFocus?: boolean;
}

export interface CookStep {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly done: boolean;
}

export interface ActiveCookPlan {
  readonly recipeId: string;
  readonly title: string;
  readonly meta: string;
  readonly steps: readonly CookStep[];
  readonly missingItems: readonly string[];
}

export interface KitchenGroceryItem {
  readonly id: string;
  readonly name: string;
  readonly note: string;
  readonly checked: boolean;
}

export interface KitchenPantryItem {
  readonly id: string;
  readonly name: string;
  readonly note: string;
  readonly used: boolean;
}

export interface SpendEntry {
  readonly id: string;
  readonly label: string;
  readonly dollars: number;
}

export interface SavedSpot {
  readonly venueId: string;
  readonly name: string;
  readonly detail: string;
  readonly perPersonDollars: number;
}

export interface ChefNote {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly summary: string;
  readonly bullets: readonly string[];
}

export interface RelationshipMemory {
  readonly learnedFacts: readonly LearnedFact[];
  readonly householdNote: string | null;
  readonly hardAllergens: readonly Allergen[];
  readonly focusStyle: string | null;
  readonly weeklyBudgetDollars: number | null;
  readonly knownIngredients: readonly KitchenPantryItem[];
  readonly activeCookPlan: ActiveCookPlan | null;
  readonly groceryList: readonly KitchenGroceryItem[];
  readonly spendEntries: readonly SpendEntry[];
  readonly savedSpots: readonly SavedSpot[];
  readonly culinaryNotes: readonly ChefNote[];
  readonly graduatedModules: readonly KitchenModuleId[];
  readonly declinedOffers: readonly KitchenModuleId[];
  readonly vetoedVenueIds: readonly string[];
  readonly preferQuietSpots: boolean;
  readonly diningPriceCapDollars: number | null;
  readonly askedTopics: readonly string[];
  readonly userTurnCount: number;
  readonly lastGraduationTurn?: number | null;
  readonly takeoutAxes?: TakeoutAxes;
}

export interface CookStepTemplate {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
}

export interface RecipeCandidate {
  readonly recipeId: string;
  readonly title: string;
  readonly prepMinutes: number;
  readonly costPerServingDollars: number;
  readonly kidFriendly: boolean;
  readonly matchTags: readonly string[];
  readonly missingStaples: readonly string[];
  readonly steps: readonly CookStepTemplate[];
  readonly allergens: readonly Allergen[];
}

export interface DiningVenue {
  readonly venueId: string;
  readonly name: string;
  readonly neighborhood: string;
  readonly cuisine: string;
  readonly avgPerPersonDollars: number;
  readonly vibeLabel: string;
  readonly isQuiet: boolean;
  readonly allergens: readonly Allergen[];
}

export type AgentMode = "gemini" | "openai" | "anthropic" | "local-fallback";

export interface AgentBehaviorPolicy {
  readonly revision: number;
  readonly activeDirectives: readonly string[];
  readonly suppressProactiveQuestions: boolean;
  readonly suppressUnsolicitedGraduations: boolean;
  readonly avoidGenericCheckins: boolean;
  readonly preferCulinaryCraftDetail: boolean;
  readonly explicitPermissionOnly: boolean;
  readonly prioritizeConcreteSteps: boolean;
  readonly strictAllergenAudit: boolean;
  readonly strictSingleTopicFocus: boolean;
  readonly maxQuickReplies: number;
  readonly graduationCooldownTurns: number;
}

export type FeedbackRating = "up" | "down";

export const VALID_FEEDBACK_TAGS = [
  "felt_scripted",
  "generic_question",
  "overbearing",
  "assumed_too_much",
  "not_actionable",
  "missed_allergy",
  "too_pushy",
  "too_generic",
  "off_topic",
  "great_craft",
  "helpful_pacing",
  "other",
] as const;

export type FeedbackTag = (typeof VALID_FEEDBACK_TAGS)[number];

export const VALID_SIGNAL_TYPES = [
  "reply_chip_tapped",
  "recipe_started",
  "step_toggled",
  "note_saved",
  "spot_picked",
  "spot_vetoed",
  "graduation_accepted",
  "graduation_declined",
  "fact_forgotten",
  "session_abandoned",
  "turn_latency_ms",
  "wire_error",
  "micro_check_completed",
] as const;

export type SignalType = (typeof VALID_SIGNAL_TYPES)[number];

export interface FeedbackEventInput {
  readonly eventId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly rating: FeedbackRating;
  readonly reasonTag?: FeedbackTag;
  readonly tags?: readonly FeedbackTag[];
  readonly comment?: string;
  readonly note?: string;
  readonly provider?: string;
  readonly agentMode?: string;
  readonly userTurnNumber?: number;
  readonly timestampIso?: string;
}

export interface SignalEventInput {
  readonly eventId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly signalType: SignalType;
  readonly value?: string | number | boolean;
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly timestampIso?: string;
}

export function createEmptyMemory(): RelationshipMemory {
  return {
    learnedFacts: [],
    householdNote: null,
    hardAllergens: [],
    focusStyle: null,
    weeklyBudgetDollars: null,
    knownIngredients: [],
    activeCookPlan: null,
    groceryList: [],
    spendEntries: [],
    savedSpots: [],
    culinaryNotes: [],
    graduatedModules: [],
    declinedOffers: [],
    vetoedVenueIds: [],
    preferQuietSpots: false,
    diningPriceCapDollars: null,
    askedTopics: [],
    userTurnCount: 0,
    lastGraduationTurn: null,
  };
}

export function createDefaultBehaviorPolicy(): AgentBehaviorPolicy {
  return {
    revision: 0,
    activeDirectives: [],
    suppressProactiveQuestions: false,
    suppressUnsolicitedGraduations: false,
    avoidGenericCheckins: false,
    preferCulinaryCraftDetail: false,
    explicitPermissionOnly: false,
    prioritizeConcreteSteps: false,
    strictAllergenAudit: false,
    strictSingleTopicFocus: false,
    maxQuickReplies: 5,
    graduationCooldownTurns: 1,
  };
}

export function normalizeAllergen(value: unknown): Allergen | null {
  if (typeof value !== "string") {
    return null;
  }
  const upper = value.trim().toUpperCase().replace(/[\s-]+/g, "_");
  return (ALL_ALLERGENS as readonly string[]).includes(upper)
    ? (upper as Allergen)
    : null;
}

export function normalizeKitchenModuleId(value: unknown): KitchenModuleId | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return (KITCHEN_MODULE_IDS as readonly string[]).includes(normalized)
    ? (normalized as KitchenModuleId)
    : null;
}

export function totalSpentDollars(memory: RelationshipMemory): number {
  return memory.spendEntries.reduce((sum, entry) => sum + entry.dollars, 0);
}

export function isMemoryEmpty(memory: RelationshipMemory): boolean {
  return (
    memory.learnedFacts.length === 0 &&
    memory.householdNote === null &&
    memory.hardAllergens.length === 0 &&
    memory.focusStyle === null &&
    memory.weeklyBudgetDollars === null &&
    memory.knownIngredients.length === 0 &&
    memory.activeCookPlan === null &&
    memory.groceryList.length === 0 &&
    memory.spendEntries.length === 0 &&
    memory.savedSpots.length === 0 &&
    memory.culinaryNotes.length === 0 &&
    memory.graduatedModules.length === 0 &&
    memory.declinedOffers.length === 0 &&
    memory.vetoedVenueIds.length === 0 &&
    memory.diningPriceCapDollars === null &&
    memory.userTurnCount === 0
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asIntOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : null;
}

export function normalizeRelationshipMemory(raw: unknown): RelationshipMemory {
  const obj = asRecord(raw);
  if (!obj) {
    return createEmptyMemory();
  }

  const learnedFacts: LearnedFact[] = Array.isArray(obj.learnedFacts)
    ? obj.learnedFacts
        .map((item) => {
          const rec = asRecord(item);
          if (!rec) return null;
          const id = asString(rec.id);
          const category = asString(rec.category) ?? "Note";
          const summary = asString(rec.summary);
          if (!id || !summary) return null;
          return {
            id,
            category,
            summary,
            allergen: normalizeAllergen(rec.allergen),
            ingredientKey: asString(rec.ingredientKey),
            clearsBudget: asBoolean(rec.clearsBudget),
            clearsHousehold: asBoolean(rec.clearsHousehold),
            clearsFocus: asBoolean(rec.clearsFocus),
          } satisfies LearnedFact;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
    : [];

  const hardAllergensSet = new Set<Allergen>();
  if (Array.isArray(obj.hardAllergens)) {
    for (const entry of obj.hardAllergens) {
      const normalized = normalizeAllergen(entry);
      if (normalized) hardAllergensSet.add(normalized);
    }
  }

  const knownIngredients: KitchenPantryItem[] = Array.isArray(obj.knownIngredients)
    ? obj.knownIngredients
        .map((item) => {
          const rec = asRecord(item);
          if (!rec) return null;
          const id = asString(rec.id);
          const name = asString(rec.name);
          if (!id || !name) return null;
          return {
            id,
            name,
            note: typeof rec.note === "string" ? rec.note : "",
            used: asBoolean(rec.used),
          } satisfies KitchenPantryItem;
        })
        .filter((x): x is KitchenPantryItem => x !== null)
    : [];

  const groceryList: KitchenGroceryItem[] = Array.isArray(obj.groceryList)
    ? obj.groceryList
        .map((item) => {
          const rec = asRecord(item);
          if (!rec) return null;
          const id = asString(rec.id);
          const name = asString(rec.name);
          if (!id || !name) return null;
          return {
            id,
            name,
            note: typeof rec.note === "string" ? rec.note : "",
            checked: asBoolean(rec.checked),
          } satisfies KitchenGroceryItem;
        })
        .filter((x): x is KitchenGroceryItem => x !== null)
    : [];

  const spendEntries: SpendEntry[] = Array.isArray(obj.spendEntries)
    ? obj.spendEntries
        .map((item) => {
          const rec = asRecord(item);
          if (!rec) return null;
          const id = asString(rec.id);
          const label = asString(rec.label);
          const dollars = asIntOrNull(rec.dollars);
          if (!id || !label || dollars === null) return null;
          return { id, label, dollars } satisfies SpendEntry;
        })
        .filter((x): x is SpendEntry => x !== null)
    : [];

  const savedSpots: SavedSpot[] = Array.isArray(obj.savedSpots)
    ? obj.savedSpots
        .map((item) => {
          const rec = asRecord(item);
          if (!rec) return null;
          const venueId = asString(rec.venueId);
          const name = asString(rec.name);
          const perPersonDollars = asIntOrNull(rec.perPersonDollars) ?? 0;
          if (!venueId || !name) return null;
          return {
            venueId,
            name,
            detail: typeof rec.detail === "string" ? rec.detail : "",
            perPersonDollars,
          } satisfies SavedSpot;
        })
        .filter((x): x is SavedSpot => x !== null)
    : [];

  const culinaryNotes: ChefNote[] = Array.isArray(obj.culinaryNotes)
    ? obj.culinaryNotes
        .map((item): ChefNote | null => {
          const rec = asRecord(item);
          if (!rec) return null;
          const id = asString(rec.id) ?? asString(rec.noteId);
          const title = asString(rec.title);
          if (!id || !title) return null;
          const bullets = Array.isArray(rec.bullets)
            ? rec.bullets.filter((b): b is string => typeof b === "string" && b.trim().length > 0)
            : [];
          return {
            id,
            title,
            category: asString(rec.category) ?? "Technique",
            summary: typeof rec.summary === "string" ? rec.summary : "",
            bullets: bullets.slice(0, 5),
          };
        })
        .filter((x): x is ChefNote => x !== null)
        .slice(0, 25)
    : [];

  const planRec = asRecord(obj.activeCookPlan);
  let activeCookPlan: ActiveCookPlan | null = null;
  if (planRec) {
    const recipeId = asString(planRec.recipeId);
    const title = asString(planRec.title);
    if (recipeId && title) {
      const steps: CookStep[] = Array.isArray(planRec.steps)
        ? planRec.steps
            .map((s) => {
              const sRec = asRecord(s);
              if (!sRec) return null;
              const id = asString(sRec.id);
              const label = asString(sRec.label);
              if (!id || !label) return null;
              return {
                id,
                label,
                detail: typeof sRec.detail === "string" ? sRec.detail : "",
                done: asBoolean(sRec.done),
              } satisfies CookStep;
            })
            .filter((x): x is CookStep => x !== null)
        : [];
      const missingItems = Array.isArray(planRec.missingItems)
        ? planRec.missingItems.filter((m): m is string => typeof m === "string")
        : [];
      activeCookPlan = {
        recipeId,
        title,
        meta: typeof planRec.meta === "string" ? planRec.meta : "",
        steps,
        missingItems,
      };
    }
  }

  const graduatedModules: KitchenModuleId[] = [];
  if (Array.isArray(obj.graduatedModules)) {
    for (const m of obj.graduatedModules) {
      const mod = normalizeKitchenModuleId(m);
      if (mod && !graduatedModules.includes(mod)) graduatedModules.push(mod);
    }
  }

  const declinedOffers: KitchenModuleId[] = [];
  if (Array.isArray(obj.declinedOffers)) {
    for (const m of obj.declinedOffers) {
      const mod = normalizeKitchenModuleId(m);
      if (mod && !declinedOffers.includes(mod)) declinedOffers.push(mod);
    }
  }

  const vetoedVenueIds = Array.isArray(obj.vetoedVenueIds)
    ? Array.from(
        new Set(
          obj.vetoedVenueIds.filter((v): v is string => typeof v === "string" && v.trim().length > 0),
        ),
      )
    : [];

  const askedTopics = Array.isArray(obj.askedTopics)
    ? Array.from(
        new Set(
          obj.askedTopics.filter((t): t is string => typeof t === "string" && t.trim().length > 0),
        ),
      )
    : [];

  const axesRec = asRecord(obj.takeoutAxes);
  const clampAxis = (v: unknown, fallback = 0.5): number =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.max(0, Math.min(1, Number(v.toFixed(4))))
      : fallback;
  const takeoutAxes: TakeoutAxes = axesRec
    ? {
        value: clampAxis(axesRec.value),
        portion: clampAxis(axesRec.portion),
        culturalAuthenticity: clampAxis(axesRec.culturalAuthenticity),
        discoveryVsComfort: clampAxis(axesRec.discoveryVsComfort),
        speed: clampAxis(axesRec.speed),
        tastyHealthy: clampAxis(axesRec.tastyHealthy),
      }
    : createDefaultTakeoutAxes();

  return {
    learnedFacts,
    householdNote: asString(obj.householdNote),
    hardAllergens: Array.from(hardAllergensSet),
    focusStyle: asString(obj.focusStyle),
    weeklyBudgetDollars: asIntOrNull(obj.weeklyBudgetDollars),
    knownIngredients,
    activeCookPlan,
    groceryList,
    spendEntries,
    savedSpots,
    culinaryNotes,
    graduatedModules,
    declinedOffers,
    vetoedVenueIds,
    preferQuietSpots: asBoolean(obj.preferQuietSpots),
    diningPriceCapDollars: asIntOrNull(obj.diningPriceCapDollars),
    askedTopics,
    userTurnCount: Math.max(0, asIntOrNull(obj.userTurnCount) ?? 0),
    lastGraduationTurn: asIntOrNull(obj.lastGraduationTurn),
    takeoutAxes,
  };
}
