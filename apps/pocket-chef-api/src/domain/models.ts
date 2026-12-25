/**
 * Pure domain models for `@cmp/pocket-chef-api` (ADR-007: zero Node/FS/HTTP/env dependencies).
 * Wire-compatible 1:1 with `apps/pocket-chef` Android `RelationshipMemoryDto` and `EvalModels.kt`
 * (`REQ-PC-11`, `REQ-PC-12`, `REQ-PC-13`, `REQ-PC-16`).
 */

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

export const DEVICE_SURFACES = ["web", "android", "ios"] as const;
export type DeviceSurface = (typeof DEVICE_SURFACES)[number];

export const HEALTH_PLATFORMS = ["health_connect", "apple_health", "none"] as const;
export type HealthPlatform = (typeof HEALTH_PLATFORMS)[number];

export interface DeviceContext {
  readonly surface: DeviceSurface;
  readonly supportsCamera: boolean;
  readonly healthPlatform: HealthPlatform;
  readonly healthConnected?: boolean;
  readonly healthGoalSummary?: string | null;
  readonly healthSyncDeclined?: boolean;
}

export const DEFAULT_WEB_DEVICE_CONTEXT: DeviceContext = {
  surface: "web",
  supportsCamera: false,
  healthPlatform: "none",
  healthConnected: false,
  healthGoalSummary: null,
};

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

export const SUPPLY_CHAIN_STATUSES = [
  "on_hand",
  "running_low",
  "out",
  "restock_needed",
] as const;

export type SupplyChainStatus = (typeof SUPPLY_CHAIN_STATUSES)[number];

export const PENDING_NUDGE_KINDS = [
  "fridge_photo",
  "supply_restock",
  "cookbook_save",
  "black_book_save",
] as const;

export type PendingNudgeKind = (typeof PENDING_NUDGE_KINDS)[number];

export const PENDING_NUDGE_STATUSES = [
  "pending",
  "snoozed",
  "completed",
  "dismissed",
] as const;

export type PendingNudgeStatus = (typeof PENDING_NUDGE_STATUSES)[number];

export interface CookbookEntry {
  readonly id: string;
  readonly title: string;
  readonly mealSlot?: string | null;
  readonly craftTip?: string | null;
  readonly macroNote?: string | null;
  readonly baseIngredients?: readonly string[];
  readonly userTweaks?: readonly string[];
  readonly cookedCount: number;
  readonly lastCookedIso?: string | null;
}

export interface BlackBookEntry {
  readonly id: string;
  readonly restaurantName: string;
  readonly cuisine?: string | null;
  readonly bestDishes: readonly string[];
  readonly vetoedDishes?: readonly string[];
  readonly craftNote?: string | null;
  readonly neighborhood?: string | null;
  readonly priceTier?: string | null;
}

export interface SupplyChainEntry {
  readonly id: string;
  readonly itemName: string;
  readonly status: SupplyChainStatus;
  readonly store?: string | null;
  readonly category?: string | null;
  readonly updatedAtIso?: string | null;
}

export interface PendingNudge {
  readonly id: string;
  readonly kind: PendingNudgeKind;
  readonly title: string;
  readonly reason: string;
  readonly status: PendingNudgeStatus;
  readonly surfaceHint?: DeviceSurface | null;
  readonly snoozedUntilIso?: string | null;
  readonly createdAtIso?: string | null;
}

export interface FoodPictureSummary {
  readonly totalItems: number;
  readonly isEmpty: boolean;
  readonly kitchenPantryCount: number;
  readonly cookbookCount: number;
  readonly blackBookCount: number;
  readonly supplyChainCount: number;
  readonly lowOrOutSupplyCount: number;
  readonly activeNudgeCount: number;
  readonly highlights: {
    readonly kitchen: readonly string[];
    readonly cookbook: readonly string[];
    readonly blackBook: readonly string[];
    readonly supplyChain: readonly string[];
    readonly pendingNudges: readonly string[];
  };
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
  readonly deviceContext?: DeviceContext;
  readonly cookbookEntries?: readonly CookbookEntry[];
  readonly blackBookEntries?: readonly BlackBookEntry[];
  readonly supplyChainEntries?: readonly SupplyChainEntry[];
  readonly pendingNudges?: readonly PendingNudge[];
  readonly kitchenRegion?: string;
  readonly dismissedLikelihoodKeys?: readonly string[];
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
  "nudge_shown",
  "nudge_acted",
  "nudge_dismissed",
  "food_picture_saved",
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
    cookbookEntries: [],
    blackBookEntries: [],
    supplyChainEntries: [],
    pendingNudges: [],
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
    memory.userTurnCount === 0 &&
    (memory.cookbookEntries?.length ?? 0) === 0 &&
    (memory.blackBookEntries?.length ?? 0) === 0 &&
    (memory.supplyChainEntries?.length ?? 0) === 0 &&
    (memory.pendingNudges?.length ?? 0) === 0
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

export function normalizeDeviceContext(raw: unknown): DeviceContext | undefined {
  const rec = asRecord(raw);
  if (!rec) {
    return undefined;
  }

  const rawSurface = asString(rec.surface)?.toLowerCase();
  const surface: DeviceSurface =
    rawSurface === "android" || rawSurface === "ios" || rawSurface === "web"
      ? rawSurface
      : "web";

  const defaultSupportsCamera = surface !== "web";
  const supportsCamera = asBoolean(rec.supportsCamera, defaultSupportsCamera);

  const rawPlatform = asString(rec.healthPlatform)?.toLowerCase();
  const defaultHealthPlatform: HealthPlatform =
    surface === "android"
      ? "health_connect"
      : surface === "ios"
        ? "apple_health"
        : "none";
  const healthPlatform: HealthPlatform =
    rawPlatform === "health_connect" ||
    rawPlatform === "apple_health" ||
    rawPlatform === "none"
      ? rawPlatform
      : defaultHealthPlatform;

  const healthConnected =
    typeof rec.healthConnected === "boolean" ? rec.healthConnected : false;
  const healthGoalSummary =
    rec.healthGoalSummary === null
      ? null
      : asString(rec.healthGoalSummary)?.slice(0, 200) ?? null;
  const healthSyncDeclined = rec.healthSyncDeclined === true;

  return {
    surface,
    supportsCamera,
    healthPlatform,
    healthConnected,
    healthGoalSummary,
    ...(healthSyncDeclined ? { healthSyncDeclined: true } : {}),
  };
}

/**
 * Pure cross-surface DeviceContext merge (`ADR-007`).
 *
 * Active capability fields (`surface`, `supportsCamera`, `healthPlatform`) always reflect
 * the incoming device currently in the user's hand. Durable relationship health state
 * (`healthConnected`, `healthGoalSummary`, `healthSyncDeclined`) persists across Web <-> Mobile
 * hops and is cleared ONLY on explicit disconnect.
 */
export function mergeDeviceContexts(
  existingDc: DeviceContext | undefined,
  incomingDc: DeviceContext | undefined,
  options?: { readonly explicitDisconnect?: boolean },
): DeviceContext | undefined {
  if (!existingDc && !incomingDc) return undefined;
  if (!incomingDc) return existingDc;
  if (!existingDc) {
    if (options?.explicitDisconnect) {
      return {
        surface: incomingDc.surface,
        supportsCamera: incomingDc.supportsCamera,
        healthPlatform: incomingDc.healthPlatform,
        healthConnected: false,
        healthGoalSummary: null,
        ...(incomingDc.healthSyncDeclined ? { healthSyncDeclined: true } : {}),
      };
    }
    return incomingDc;
  }

  const inferredMobileDisconnect =
    incomingDc.healthPlatform !== "none" &&
    existingDc.healthConnected === true &&
    incomingDc.healthConnected === false &&
    incomingDc.healthGoalSummary === null;
  const isDisconnect = options?.explicitDisconnect === true || inferredMobileDisconnect;

  const healthConnected = isDisconnect
    ? false
    : Boolean(incomingDc.healthConnected || existingDc.healthConnected);
  const healthGoalSummary = isDisconnect
    ? null
    : incomingDc.healthGoalSummary && incomingDc.healthGoalSummary.trim().length > 0
      ? incomingDc.healthGoalSummary.trim().slice(0, 200)
      : existingDc.healthGoalSummary ?? null;
  const healthSyncDeclined = healthConnected
    ? false
    : Boolean(incomingDc.healthSyncDeclined || existingDc.healthSyncDeclined);

  return {
    surface: incomingDc.surface,
    supportsCamera: incomingDc.supportsCamera,
    healthPlatform: incomingDc.healthPlatform,
    healthConnected,
    healthGoalSummary,
    ...(healthSyncDeclined ? { healthSyncDeclined: true } : {}),
  };
}

function slugifyFoodKey(raw: string, prefix: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return slug ? `${prefix}_${slug}` : `${prefix}_item`;
}

function normalizeStringList(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const clean = entry.trim().slice(0, maxLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeSupplyChainStatus(raw: unknown): SupplyChainStatus {
  if (typeof raw === "string") {
    const clean = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if ((SUPPLY_CHAIN_STATUSES as readonly string[]).includes(clean)) {
      return clean as SupplyChainStatus;
    }
    if (clean === "low" || clean === "low_stock") return "running_low";
    if (clean === "empty" || clean === "empty_stock") return "out";
    if (clean === "restock" || clean === "need_restock") return "restock_needed";
    if (clean === "stocked" || clean === "in_stock") return "on_hand";
  }
  return "running_low";
}

export function normalizePendingNudgeKind(raw: unknown): PendingNudgeKind {
  if (typeof raw === "string") {
    const clean = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if ((PENDING_NUDGE_KINDS as readonly string[]).includes(clean)) {
      return clean as PendingNudgeKind;
    }
  }
  return "fridge_photo";
}

export function normalizePendingNudgeStatus(raw: unknown): PendingNudgeStatus {
  if (typeof raw === "string") {
    const clean = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if ((PENDING_NUDGE_STATUSES as readonly string[]).includes(clean)) {
      return clean as PendingNudgeStatus;
    }
  }
  return "pending";
}

function mergeUniqueStrings(
  existing: readonly string[] | undefined,
  incoming: readonly string[] | undefined,
  maxItems: number,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of [...(existing ?? []), ...(incoming ?? [])]) {
    const clean = s.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
    if (out.length >= maxItems) break;
  }
  return out;
}

function nudgeStatusRank(status: PendingNudgeStatus): number {
  switch (status) {
    case "completed":
      return 4;
    case "dismissed":
      return 3;
    case "snoozed":
      return 2;
    case "pending":
      return 1;
  }
}

export function upsertCookbookEntry(
  entries: readonly CookbookEntry[] | undefined,
  input: {
    readonly id?: string;
    readonly title: string;
    readonly mealSlot?: string | null;
    readonly craftTip?: string | null;
    readonly macroNote?: string | null;
    readonly baseIngredients?: readonly string[];
    readonly userTweaks?: readonly string[];
    readonly incrementCooked?: boolean;
    readonly lastCookedIso?: string | null;
  },
): CookbookEntry[] {
  const cleanTitle = input.title.trim().slice(0, 120);
  if (!cleanTitle) return [...(entries ?? [])];
  const titleKey = cleanTitle.toLowerCase();
  const resolvedId = input.id?.trim() || slugifyFoodKey(cleanTitle, "cb");
  const list = [...(entries ?? [])];
  const idx = list.findIndex(
    (e) => e.id === resolvedId || e.title.trim().toLowerCase() === titleKey,
  );
  const existing = idx >= 0 ? list[idx] : undefined;
  const nextEntry: CookbookEntry = {
    id: existing?.id ?? resolvedId,
    title: cleanTitle,
    mealSlot: input.mealSlot?.trim() || existing?.mealSlot || null,
    craftTip: input.craftTip?.trim() || existing?.craftTip || null,
    macroNote: input.macroNote?.trim() || existing?.macroNote || null,
    baseIngredients: mergeUniqueStrings(existing?.baseIngredients, input.baseIngredients, 10),
    userTweaks: mergeUniqueStrings(existing?.userTweaks, input.userTweaks, 6),
    cookedCount:
      existing !== undefined
        ? existing.cookedCount + (input.incrementCooked === false ? 0 : 1)
        : 1,
    lastCookedIso: input.lastCookedIso ?? existing?.lastCookedIso ?? null,
  };
  if (idx >= 0) {
    list[idx] = nextEntry;
  } else {
    list.push(nextEntry);
  }
  return list.slice(0, 40);
}

export function removeCookbookEntry(
  entries: readonly CookbookEntry[] | undefined,
  idOrTitle: string,
): CookbookEntry[] {
  const key = idOrTitle.trim().toLowerCase();
  if (!key) return [...(entries ?? [])];
  return (entries ?? []).filter(
    (e) => e.id.toLowerCase() !== key && e.title.trim().toLowerCase() !== key,
  );
}

export function upsertBlackBookEntry(
  entries: readonly BlackBookEntry[] | undefined,
  input: {
    readonly id?: string;
    readonly restaurantName: string;
    readonly cuisine?: string | null;
    readonly bestDishes?: readonly string[];
    readonly vetoedDishes?: readonly string[];
    readonly craftNote?: string | null;
    readonly neighborhood?: string | null;
    readonly priceTier?: string | null;
  },
): BlackBookEntry[] {
  const cleanName = input.restaurantName.trim().slice(0, 120);
  if (!cleanName) return [...(entries ?? [])];
  const nameKey = cleanName.toLowerCase();
  const resolvedId = input.id?.trim() || slugifyFoodKey(cleanName, "bb");
  const list = [...(entries ?? [])];
  const idx = list.findIndex(
    (e) => e.id === resolvedId || e.restaurantName.trim().toLowerCase() === nameKey,
  );
  const existing = idx >= 0 ? list[idx] : undefined;
  const nextEntry: BlackBookEntry = {
    id: existing?.id ?? resolvedId,
    restaurantName: cleanName,
    cuisine: input.cuisine?.trim() || existing?.cuisine || null,
    bestDishes: mergeUniqueStrings(existing?.bestDishes, input.bestDishes, 8),
    vetoedDishes: mergeUniqueStrings(existing?.vetoedDishes, input.vetoedDishes, 6),
    craftNote: input.craftNote?.trim() || existing?.craftNote || null,
    neighborhood: input.neighborhood?.trim() || existing?.neighborhood || null,
    priceTier: input.priceTier?.trim() || existing?.priceTier || null,
  };
  if (idx >= 0) {
    list[idx] = nextEntry;
  } else {
    list.push(nextEntry);
  }
  return list.slice(0, 40);
}

export function removeBlackBookEntry(
  entries: readonly BlackBookEntry[] | undefined,
  idOrName: string,
): BlackBookEntry[] {
  const key = idOrName.trim().toLowerCase();
  if (!key) return [...(entries ?? [])];
  return (entries ?? []).filter(
    (e) => e.id.toLowerCase() !== key && e.restaurantName.trim().toLowerCase() !== key,
  );
}

export function upsertSupplyChainEntry(
  entries: readonly SupplyChainEntry[] | undefined,
  input: {
    readonly id?: string;
    readonly itemName: string;
    readonly status: SupplyChainStatus;
    readonly store?: string | null;
    readonly category?: string | null;
    readonly updatedAtIso?: string | null;
  },
): SupplyChainEntry[] {
  const cleanName = input.itemName.trim().slice(0, 80);
  if (!cleanName) return [...(entries ?? [])];
  const nameKey = cleanName.toLowerCase();
  const resolvedId = input.id?.trim() || slugifyFoodKey(cleanName, "sc");
  const list = [...(entries ?? [])];
  const idx = list.findIndex(
    (e) => e.id === resolvedId || e.itemName.trim().toLowerCase() === nameKey,
  );
  const existing = idx >= 0 ? list[idx] : undefined;
  const nextEntry: SupplyChainEntry = {
    id: existing?.id ?? resolvedId,
    itemName: cleanName,
    status: input.status,
    store: input.store?.trim() || existing?.store || null,
    category: input.category?.trim() || existing?.category || null,
    updatedAtIso: input.updatedAtIso ?? existing?.updatedAtIso ?? null,
  };
  if (idx >= 0) {
    list[idx] = nextEntry;
  } else {
    list.push(nextEntry);
  }
  return list.slice(0, 50);
}

export function removeSupplyChainEntry(
  entries: readonly SupplyChainEntry[] | undefined,
  idOrName: string,
): SupplyChainEntry[] {
  const key = idOrName.trim().toLowerCase();
  if (!key) return [...(entries ?? [])];
  return (entries ?? []).filter(
    (e) => e.id.toLowerCase() !== key && e.itemName.trim().toLowerCase() !== key,
  );
}

export function upsertPendingNudge(
  nudges: readonly PendingNudge[] | undefined,
  input: {
    readonly id?: string;
    readonly kind: PendingNudgeKind;
    readonly title: string;
    readonly reason: string;
    readonly status?: PendingNudgeStatus;
    readonly surfaceHint?: DeviceSurface | null;
    readonly snoozedUntilIso?: string | null;
    readonly createdAtIso?: string | null;
  },
): { readonly nudges: PendingNudge[]; readonly added: boolean } {
  const cleanTitle = input.title.trim().slice(0, 120);
  const cleanReason = input.reason.trim().slice(0, 240);
  if (!cleanTitle || !cleanReason) {
    return { nudges: [...(nudges ?? [])], added: false };
  }
  const list = [...(nudges ?? [])];
  const resolvedId = input.id?.trim() || `nudge_${input.kind}`;
  const existingIdx = list.findIndex(
    (n) => n.id === resolvedId || n.kind === input.kind,
  );
  if (existingIdx >= 0) {
    const existing = list[existingIdx]!;
    // Never revive a completed or dismissed nudge automatically unless explicitly re-opened
    if (
      (existing.status === "completed" || existing.status === "dismissed") &&
      (input.status === undefined || input.status === "pending")
    ) {
      return { nudges: list, added: false };
    }
    const nextStatus = input.status ?? existing.status;
    list[existingIdx] = {
      ...existing,
      title: cleanTitle,
      reason: cleanReason,
      status: nextStatus,
      surfaceHint: input.surfaceHint ?? existing.surfaceHint ?? null,
      snoozedUntilIso: input.snoozedUntilIso ?? existing.snoozedUntilIso ?? null,
    };
    return { nudges: list, added: false };
  }
  list.push({
    id: resolvedId,
    kind: input.kind,
    title: cleanTitle,
    reason: cleanReason,
    status: input.status ?? "pending",
    surfaceHint: input.surfaceHint ?? null,
    snoozedUntilIso: input.snoozedUntilIso ?? null,
    createdAtIso: input.createdAtIso ?? null,
  });
  return { nudges: list.slice(0, 12), added: true };
}

export function updatePendingNudgeStatus(
  nudges: readonly PendingNudge[] | undefined,
  idOrKind: string,
  status: PendingNudgeStatus,
  snoozedUntilIso?: string | null,
): PendingNudge[] {
  const key = idOrKind.trim().toLowerCase();
  const list = [...(nudges ?? [])];
  const idx = list.findIndex(
    (n) =>
      n.id.toLowerCase() === key ||
      n.kind.toLowerCase() === key ||
      (!key && (n.status === "pending" || n.status === "snoozed")),
  );
  if (idx < 0) return list;
  const existing = list[idx]!;
  list[idx] = {
    ...existing,
    status,
    snoozedUntilIso:
      status === "snoozed"
        ? snoozedUntilIso ?? existing.snoozedUntilIso ?? null
        : null,
  };
  return list;
}

/**
 * Pure condensed summary of the 4-pillar Food Picture + deferred nudges (`ADR-007`).
 * Day-1 empty by default (`isEmpty: true`, `totalItems: 0`).
 */
export function summarizeFoodPicture(memory: RelationshipMemory): FoodPictureSummary {
  const activePantry = memory.knownIngredients.filter((p) => !p.used);
  const cookbook = memory.cookbookEntries ?? [];
  const blackBook = memory.blackBookEntries ?? [];
  const supplyChain = memory.supplyChainEntries ?? [];
  const nudges = memory.pendingNudges ?? [];

  const lowOrOutCount = supplyChain.filter(
    (s) => s.status === "running_low" || s.status === "out" || s.status === "restock_needed",
  ).length;
  const activeNudges = nudges.filter(
    (n) => n.status === "pending" || n.status === "snoozed",
  );
  const totalItems =
    activePantry.length +
    cookbook.length +
    blackBook.length +
    supplyChain.length;

  return {
    totalItems,
    isEmpty: totalItems === 0 && activeNudges.length === 0,
    kitchenPantryCount: activePantry.length,
    cookbookCount: cookbook.length,
    blackBookCount: blackBook.length,
    supplyChainCount: supplyChain.length,
    lowOrOutSupplyCount: lowOrOutCount,
    activeNudgeCount: activeNudges.length,
    highlights: {
      kitchen: activePantry.slice(0, 4).map((p) => p.name),
      cookbook: cookbook
        .slice(0, 4)
        .map((c) => (c.cookedCount > 1 ? `${c.title} (${c.cookedCount}x)` : c.title)),
      blackBook: blackBook
        .slice(0, 4)
        .map((b) =>
          b.bestDishes.length > 0
            ? `${b.restaurantName}: ${b.bestDishes[0]}`
            : b.restaurantName,
        ),
      supplyChain: supplyChain
        .slice(0, 4)
        .map((s) => `${s.itemName} (${s.status.replace(/_/g, " ")}${s.store ? ` @ ${s.store}` : ""})`),
      pendingNudges: activeNudges.slice(0, 3).map((n) => n.title),
    },
  };
}

/**
 * Pure 1:1 Web <-> Mobile RelationshipMemory union-merge (`ADR-007`).
 *
 * Preserves server-side facts, pantry items, hard allergens, culinary notes, saved spots,
 * graduated modules, 4-pillar Food Picture collections, and synced health state when another
 * surface joins or sends a stale client snapshot.
 */
export function mergeRelationshipMemories(
  serverMem: RelationshipMemory,
  clientMem: RelationshipMemory,
  options?: { readonly explicitHealthDisconnect?: boolean },
): RelationshipMemory {
  // Union-merge learnedFacts (dedup by id and normalized summary)
  const learnedFacts: LearnedFact[] = [...serverMem.learnedFacts];
  const seenFactIds = new Set(learnedFacts.map((f) => f.id.toLowerCase()));
  const seenFactSummaries = new Set(learnedFacts.map((f) => f.summary.trim().toLowerCase()));
  for (const f of clientMem.learnedFacts) {
    const idKey = f.id.toLowerCase();
    const sumKey = f.summary.trim().toLowerCase();
    if (!seenFactIds.has(idKey) && !seenFactSummaries.has(sumKey)) {
      seenFactIds.add(idKey);
      seenFactSummaries.add(sumKey);
      learnedFacts.push(f);
    }
  }

  // Union-merge knownIngredients (prefer incoming used flag if already present)
  const pantryByKey = new Map<string, KitchenPantryItem>();
  for (const item of serverMem.knownIngredients) {
    pantryByKey.set(item.name.trim().toLowerCase(), item);
  }
  for (const item of clientMem.knownIngredients) {
    const key = item.name.trim().toLowerCase();
    pantryByKey.set(key, item);
  }
  const knownIngredients = Array.from(pantryByKey.values());

  // Union-merge hardAllergens
  const hardAllergens = Array.from(
    new Set<Allergen>([...serverMem.hardAllergens, ...clientMem.hardAllergens]),
  );

  // Union-merge groceryList by id/name
  const groceryById = new Map<string, KitchenGroceryItem>();
  for (const g of serverMem.groceryList) groceryById.set(g.id, g);
  for (const g of clientMem.groceryList) groceryById.set(g.id, g);

  // Union-merge spendEntries by id
  const spendById = new Map<string, SpendEntry>();
  for (const s of serverMem.spendEntries) spendById.set(s.id, s);
  for (const s of clientMem.spendEntries) spendById.set(s.id, s);

  // Union-merge savedSpots by venueId
  const spotsById = new Map<string, SavedSpot>();
  for (const s of serverMem.savedSpots) spotsById.set(s.venueId, s);
  for (const s of clientMem.savedSpots) spotsById.set(s.venueId, s);

  // Union-merge culinaryNotes by id
  const notesById = new Map<string, ChefNote>();
  for (const n of serverMem.culinaryNotes) notesById.set(n.id, n);
  for (const n of clientMem.culinaryNotes) notesById.set(n.id, n);

  const graduatedModules = Array.from(
    new Set<KitchenModuleId>([...serverMem.graduatedModules, ...clientMem.graduatedModules]),
  );
  const declinedOffers = Array.from(
    new Set<KitchenModuleId>([...serverMem.declinedOffers, ...clientMem.declinedOffers]),
  );
  const vetoedVenueIds = Array.from(
    new Set<string>([...serverMem.vetoedVenueIds, ...clientMem.vetoedVenueIds]),
  );
  const askedTopics = Array.from(
    new Set<string>([...serverMem.askedTopics, ...clientMem.askedTopics]),
  );

  const mergedDeviceContext = mergeDeviceContexts(
    serverMem.deviceContext,
    clientMem.deviceContext,
    { explicitDisconnect: options?.explicitHealthDisconnect },
  );

  // Union-merge 4-pillar Food Picture collections
  let cookbookEntries = [...(serverMem.cookbookEntries ?? [])];
  for (const cb of clientMem.cookbookEntries ?? []) {
    const existed = cookbookEntries.some(
      (e) =>
        e.id === cb.id ||
        e.title.trim().toLowerCase() === cb.title.trim().toLowerCase(),
    );
    cookbookEntries = upsertCookbookEntry(cookbookEntries, {
      ...cb,
      incrementCooked: !existed,
    });
    if (existed) {
      cookbookEntries = cookbookEntries.map((e) =>
        e.id === cb.id || e.title.trim().toLowerCase() === cb.title.trim().toLowerCase()
          ? { ...e, cookedCount: Math.max(e.cookedCount, cb.cookedCount) }
          : e,
      );
    }
  }

  let blackBookEntries = [...(serverMem.blackBookEntries ?? [])];
  for (const bb of clientMem.blackBookEntries ?? []) {
    blackBookEntries = upsertBlackBookEntry(blackBookEntries, bb);
  }

  let supplyChainEntries = [...(serverMem.supplyChainEntries ?? [])];
  for (const sc of clientMem.supplyChainEntries ?? []) {
    supplyChainEntries = upsertSupplyChainEntry(supplyChainEntries, sc);
  }

  const nudgeByKey = new Map<string, PendingNudge>();
  for (const n of serverMem.pendingNudges ?? []) {
    nudgeByKey.set(n.id, n);
  }
  for (const n of clientMem.pendingNudges ?? []) {
    const existing = nudgeByKey.get(n.id);
    if (!existing || nudgeStatusRank(n.status) >= nudgeStatusRank(existing.status)) {
      nudgeByKey.set(n.id, n);
    }
  }
  const pendingNudges = Array.from(nudgeByKey.values()).slice(0, 12);

  const mergedDismissedKeys = Array.from(
    new Set([
      ...(serverMem.dismissedLikelihoodKeys ?? []),
      ...(clientMem.dismissedLikelihoodKeys ?? []),
    ]),
  ).slice(0, 60);
  const mergedKitchenRegion =
    clientMem.kitchenRegion ?? serverMem.kitchenRegion;

  return {
    learnedFacts: learnedFacts.slice(0, 40),
    householdNote: clientMem.householdNote ?? serverMem.householdNote,
    hardAllergens,
    focusStyle: clientMem.focusStyle ?? serverMem.focusStyle,
    weeklyBudgetDollars: clientMem.weeklyBudgetDollars ?? serverMem.weeklyBudgetDollars,
    knownIngredients,
    activeCookPlan: clientMem.activeCookPlan ?? serverMem.activeCookPlan,
    groceryList: Array.from(groceryById.values()),
    spendEntries: Array.from(spendById.values()),
    savedSpots: Array.from(spotsById.values()),
    culinaryNotes: Array.from(notesById.values()).slice(0, 25),
    graduatedModules,
    declinedOffers,
    vetoedVenueIds,
    preferQuietSpots: serverMem.preferQuietSpots || clientMem.preferQuietSpots,
    diningPriceCapDollars: clientMem.diningPriceCapDollars ?? serverMem.diningPriceCapDollars,
    askedTopics,
    userTurnCount: Math.max(serverMem.userTurnCount, clientMem.userTurnCount),
    lastGraduationTurn:
      clientMem.lastGraduationTurn !== undefined && clientMem.lastGraduationTurn !== null
        ? clientMem.lastGraduationTurn
        : serverMem.lastGraduationTurn ?? null,
    cookbookEntries,
    blackBookEntries,
    supplyChainEntries,
    pendingNudges,
    ...(mergedKitchenRegion ? { kitchenRegion: mergedKitchenRegion } : {}),
    ...(mergedDismissedKeys.length > 0
      ? { dismissedLikelihoodKeys: mergedDismissedKeys }
      : {}),
    ...(mergedDeviceContext ? { deviceContext: mergedDeviceContext } : {}),
  };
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

  const deviceContext = normalizeDeviceContext(obj.deviceContext);

  const cookbookEntries: CookbookEntry[] = Array.isArray(obj.cookbookEntries)
    ? obj.cookbookEntries
        .map((item): CookbookEntry | null => {
          const rec = asRecord(item);
          if (!rec) return null;
          const title = asString(rec.title);
          if (!title) return null;
          const id = asString(rec.id) ?? slugifyFoodKey(title, "cb");
          return {
            id,
            title: title.slice(0, 120),
            mealSlot: asString(rec.mealSlot),
            craftTip: asString(rec.craftTip),
            macroNote: asString(rec.macroNote),
            baseIngredients: normalizeStringList(rec.baseIngredients, 10, 60),
            userTweaks: normalizeStringList(rec.userTweaks, 6, 120),
            cookedCount: Math.max(1, asIntOrNull(rec.cookedCount) ?? 1),
            lastCookedIso: asString(rec.lastCookedIso),
          };
        })
        .filter((x): x is CookbookEntry => x !== null)
        .slice(0, 40)
    : [];

  const blackBookEntries: BlackBookEntry[] = Array.isArray(obj.blackBookEntries)
    ? obj.blackBookEntries
        .map((item): BlackBookEntry | null => {
          const rec = asRecord(item);
          if (!rec) return null;
          const restaurantName =
            asString(rec.restaurantName) ?? asString(rec.name);
          if (!restaurantName) return null;
          const id = asString(rec.id) ?? slugifyFoodKey(restaurantName, "bb");
          return {
            id,
            restaurantName: restaurantName.slice(0, 120),
            cuisine: asString(rec.cuisine),
            bestDishes: normalizeStringList(rec.bestDishes, 8, 80),
            vetoedDishes: normalizeStringList(rec.vetoedDishes, 6, 80),
            craftNote: asString(rec.craftNote),
            neighborhood: asString(rec.neighborhood),
            priceTier: asString(rec.priceTier),
          };
        })
        .filter((x): x is BlackBookEntry => x !== null)
        .slice(0, 40)
    : [];

  const supplyChainEntries: SupplyChainEntry[] = Array.isArray(obj.supplyChainEntries)
    ? obj.supplyChainEntries
        .map((item): SupplyChainEntry | null => {
          const rec = asRecord(item);
          if (!rec) return null;
          const itemName = asString(rec.itemName) ?? asString(rec.name);
          if (!itemName) return null;
          const id = asString(rec.id) ?? slugifyFoodKey(itemName, "sc");
          return {
            id,
            itemName: itemName.slice(0, 80),
            status: normalizeSupplyChainStatus(rec.status),
            store: asString(rec.store),
            category: asString(rec.category),
            updatedAtIso: asString(rec.updatedAtIso),
          };
        })
        .filter((x): x is SupplyChainEntry => x !== null)
        .slice(0, 50)
    : [];

  const pendingNudges: PendingNudge[] = Array.isArray(obj.pendingNudges)
    ? obj.pendingNudges
        .map((item): PendingNudge | null => {
          const rec = asRecord(item);
          if (!rec) return null;
          const title = asString(rec.title);
          const reason = asString(rec.reason);
          if (!title || !reason) return null;
          const kind = normalizePendingNudgeKind(rec.kind);
          const id = asString(rec.id) ?? `nudge_${kind}`;
          const rawHint = asString(rec.surfaceHint)?.toLowerCase();
          const surfaceHint: DeviceSurface | null =
            rawHint === "web" || rawHint === "android" || rawHint === "ios"
              ? rawHint
              : null;
          return {
            id,
            kind,
            title: title.slice(0, 120),
            reason: reason.slice(0, 240),
            status: normalizePendingNudgeStatus(rec.status),
            surfaceHint,
            snoozedUntilIso: asString(rec.snoozedUntilIso),
            createdAtIso: asString(rec.createdAtIso),
          };
        })
        .filter((x): x is PendingNudge => x !== null)
        .slice(0, 12)
    : [];

  const rawRegion = asString(obj.kitchenRegion)?.toUpperCase();
  const kitchenRegion =
    rawRegion && /^[A-Z]{2}$/.test(rawRegion) ? rawRegion : undefined;
  const dismissedLikelihoodKeys = normalizeStringList(
    obj.dismissedLikelihoodKeys,
    60,
    48,
  ).map((k) => k.toLowerCase());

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
    cookbookEntries,
    blackBookEntries,
    supplyChainEntries,
    pendingNudges,
    ...(kitchenRegion ? { kitchenRegion } : {}),
    ...(dismissedLikelihoodKeys.length > 0 ? { dismissedLikelihoodKeys } : {}),
    ...(deviceContext ? { deviceContext } : {}),
  };
}
