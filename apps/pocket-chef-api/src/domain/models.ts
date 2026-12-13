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

/**
 * Pure 1:1 Web <-> Mobile RelationshipMemory union-merge (`ADR-007`).
 *
 * Preserves server-side facts, pantry items, hard allergens, culinary notes, saved spots,
 * graduated modules, and synced health state when another surface joins or sends a stale
 * client snapshot.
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
    ...(deviceContext ? { deviceContext } : {}),
  };
}
