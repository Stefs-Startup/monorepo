/**
 * Pure open-ended culinary companion state engine (`REQ-PC-11`, `REQ-PC-12`, `REQ-PC-16`, `ADR-007`).
 * Zero SpeedDateStage, zero prefilled Day-1 records, zero Node/FS/HTTP/env dependencies.
 */

import {
  A2UI_VERSION,
  LATEST_TURN_SURFACE,
  MY_KITCHEN_SURFACE_ID,
  POCKET_CHEF_CATALOG_ID,
  type A2UiClientActionEnvelope,
  type A2UiComponentWireDef,
  type A2UiServerEnvelope,
  type CreateSurfaceEnvelope,
  type UpdateComponentsEnvelope,
  type UpdateDataModelEnvelope,
} from "./a2ui.js";
import {
  applyMicroCheckOutcome,
  applyTakeoutRejectionReason,
  buildHabitMirrorInsight,
  createDefaultTakeoutAxes,
  getTopTakeoutPriorities,
  getTrustStage,
  MICRO_CHECK_CHIP_LABELS,
  type MicroCheckOutcome,
} from "./takeout-companion.js";
import { AllergenFirewall } from "./allergen-firewall.js";
import {
  CULINARY_RECIPES,
  DINING_VENUES,
  buildCulinaryCraftGuidance,
} from "./culinary-catalog.js";
import {
  ALLERGEN_LABELS,
  KITCHEN_MODULE_IDS,
  VETO_REASON_LABELS,
  createDefaultBehaviorPolicy,
  createEmptyMemory,
  isMemoryEmpty,
  normalizeKitchenModuleId,
  totalSpentDollars,
  type ActiveCookPlan,
  type AgentBehaviorPolicy,
  type ChefNote,
  type DiningVenue,
  type KitchenGroceryItem,
  type KitchenModuleId,
  type KitchenPantryItem,
  type LearnedFact,
  type RecipeCandidate,
  type RelationshipMemory,
  type SavedSpot,
  type SpendEntry,
  type VetoReason,
} from "./models.js";
import {
  ChefNaturalLanguageParser,
  type ParsedUserUtterance,
} from "./nl-parser.js";
import { enforceTurnRestraints } from "./policy-calibrator.js";

export interface ChefEngineState {
  readonly memory: RelationshipMemory;
  readonly nextTurnNumber: number;
  readonly createdTurnSurfaces: readonly string[];
  readonly turnComponents: Readonly<Record<string, readonly A2UiComponentWireDef[]>>;
  readonly latestPlanTurnSurfaceId: string | null;
  readonly latestGroceryTurnSurfaceId: string | null;
  readonly latestPantryTurnSurfaceId: string | null;
  readonly latestNoteTurnSurfaceId: string | null;
  readonly pendingNotesById: Readonly<Record<string, ChefNote>>;
}

export interface ChefEngineStepResult {
  readonly nextState: ChefEngineState;
  readonly frames: readonly A2UiServerEnvelope[];
  readonly allergenBlocks: number;
}

interface QuickReplySpec {
  readonly label: string;
  readonly action: string;
  readonly payload: string;
}

export function createInitialEngineState(
  existingMemory?: RelationshipMemory,
): ChefEngineState {
  const memory = existingMemory ?? createEmptyMemory();
  return {
    memory,
    nextTurnNumber: Math.max(1, memory.userTurnCount + 1),
    createdTurnSurfaces: [],
    turnComponents: {},
    latestPlanTurnSurfaceId: null,
    latestGroceryTurnSurfaceId: null,
    latestPantryTurnSurfaceId: null,
    latestNoteTurnSurfaceId: null,
    pendingNotesById: {},
  };
}

function quickRepliesComponent(
  id: string,
  options: readonly QuickReplySpec[],
): A2UiComponentWireDef {
  return {
    id,
    component: "QuickReplies",
    options: options.map((opt) => ({
      label: opt.label,
      action: opt.action,
      payload: opt.payload,
    })),
  };
}

function choiceDeckComponent(
  id: string,
  title: string,
  subtitle: string,
  mode: "RECIPE" | "DINING",
  vetoEnabled: boolean,
): A2UiComponentWireDef {
  return {
    id,
    component: "ChoiceDeckCard",
    title,
    subtitle,
    mode,
    vetoEnabled,
    items: { "@path": "/choices/items" },
  };
}

function actionStepComponent(id: string, canRemove: boolean): A2UiComponentWireDef {
  return {
    id,
    component: "ActionStepCard",
    title: { "@path": "/plan/title" },
    meta: { "@path": "/plan/meta" },
    steps: { "@path": "/plan/steps" },
    missingActionLabel: { "@path": "/plan/missingActionLabel" },
    canRemove,
    moduleId: "tonight_plan",
  };
}

function groceryListComponent(id: string, canRemove: boolean): A2UiComponentWireDef {
  return {
    id,
    component: "GroceryListCard",
    title: "Grocery List",
    items: { "@path": "/groceries/items" },
    canRemove,
    moduleId: "groceries",
  };
}

function spendPulseComponent(id: string, canRemove: boolean): A2UiComponentWireDef {
  return {
    id,
    component: "SpendPulseCard",
    title: "Weekly Spend",
    spent: { "@path": "/spend/spentDollars" },
    target: { "@path": "/spend/targetDollars" },
    entries: { "@path": "/spend/entries" },
    guidance: { "@path": "/spend/guidance" },
    actionLabel: { "@path": "/spend/actionLabel" },
    actionName: "cook.quickBudgetMeal",
    canRemove,
    moduleId: "spend_pulse",
  };
}

function pantryNoteComponent(id: string, canRemove: boolean): A2UiComponentWireDef {
  return {
    id,
    component: "PantryNoteCard",
    title: "On Hand",
    items: { "@path": "/pantry/items" },
    canRemove,
    moduleId: "pantry",
  };
}

function diningSpotsComponent(id: string): A2UiComponentWireDef {
  return {
    id,
    component: "DiningSpotsCard",
    title: "Saved Spots",
    spots: { "@path": "/dining/spots" },
    canRemove: true,
    moduleId: "dining_spots",
  };
}

function culinaryNoteSingleComponent(
  id: string,
  noteId: string,
): A2UiComponentWireDef {
  return {
    id,
    component: "CulinaryNoteCard",
    mode: "single",
    noteId,
    title: { "@path": "/note/title" },
    category: { "@path": "/note/category" },
    summary: { "@path": "/note/summary" },
    bullets: { "@path": "/note/bullets" },
    saved: { "@path": "/note/saved" },
    saveActionLabel: "Save to Chef's Notes",
    canRemove: false,
    moduleId: "chef_notes",
  };
}

function culinaryNoteCollectionComponent(id: string): A2UiComponentWireDef {
  return {
    id,
    component: "CulinaryNoteCard",
    mode: "collection",
    title: "Chef's Notes",
    notes: { "@path": "/notes/items" },
    canRemove: true,
    moduleId: "chef_notes",
  };
}

function graduationOfferComponent(
  id: string,
  moduleId: KitchenModuleId,
  title: string,
  reason: string,
): A2UiComponentWireDef {
  return {
    id,
    component: "GraduationOfferCard",
    moduleId,
    title,
    reason,
    accepted: { "@path": `/graduate/${moduleId}/accepted` },
  };
}

function buildSpendGuidance(memory: RelationshipMemory): string {
  const target = memory.weeklyBudgetDollars;
  const spent = totalSpentDollars(memory);
  if (target !== null && spent > target) {
    return `You've spent $${spent} against your $${target} target — a couple quick $8 home meals gets you back on track.`;
  }
  if (target !== null && spent > 0) {
    const left = target - spent;
    return `Spent $${spent} so far — $${left} left for the week out of $${target}.`;
  }
  if (target !== null) {
    return `Tracking against your $${target} weekly food target. Mention any spend anytime to log it.`;
  }
  if (spent > 0) {
    return `Logged $${spent} so far this week. Tell me a weekly target if you want runway guidance too.`;
  }
  return "Ready to track real food spend whenever you log an expense.";
}

function activeCookPlanToData(plan: ActiveCookPlan): Record<string, unknown> {
  return {
    title: plan.title,
    meta: plan.meta,
    steps: plan.steps.map((s) => ({
      id: s.id,
      label: s.label,
      detail: s.detail,
      done: s.done,
    })),
    missingActionLabel:
      plan.missingItems.length > 0
        ? `Add ${plan.missingItems.length} missing items to list`
        : "",
  };
}

function notesToCollectionItems(notes: readonly ChefNote[]): Array<Record<string, unknown>> {
  return notes.map((note) => ({
    id: note.id,
    noteId: note.id,
    title: note.title,
    category: note.category,
    summary: note.summary,
    bullets: [...note.bullets],
  }));
}

function notesSavedByIdMap(notes: readonly ChefNote[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const n of notes) {
    out[n.id] = true;
  }
  return out;
}

export function buildDataModelForMemory(
  memory: RelationshipMemory,
): Record<string, unknown> {
  const graduate: Record<string, unknown> = {};
  for (const mod of KITCHEN_MODULE_IDS) {
    graduate[mod] = {
      accepted: memory.graduatedModules.includes(mod),
    };
  }

  return {
    ...(memory.activeCookPlan
      ? { plan: activeCookPlanToData(memory.activeCookPlan) }
      : {}),
    groceries: {
      items: memory.groceryList.map((g) => ({
        id: g.id,
        name: g.name,
        note: g.note,
        checked: g.checked,
      })),
    },
    pantry: {
      items: memory.knownIngredients.map((p) => ({
        id: p.id,
        name: p.name,
        note: p.note,
        used: p.used,
      })),
    },
    spend: {
      spentDollars: totalSpentDollars(memory),
      ...(memory.weeklyBudgetDollars !== null
        ? { targetDollars: memory.weeklyBudgetDollars }
        : {}),
      entries: memory.spendEntries.map((s) => ({
        id: s.id,
        label: s.label,
        dollars: s.dollars,
      })),
      guidance: buildSpendGuidance(memory),
      actionLabel:
        memory.weeklyBudgetDollars !== null &&
        totalSpentDollars(memory) * 2 >= memory.weeklyBudgetDollars
          ? "Plan an $8 home dinner"
          : "",
    },
    dining: {
      spots: memory.savedSpots.map((sp) => ({
        venueId: sp.venueId,
        name: sp.name,
        detail: sp.detail,
        perPersonDollars: sp.perPersonDollars,
      })),
    },
    notes: {
      items: notesToCollectionItems(memory.culinaryNotes),
      savedById: notesSavedByIdMap(memory.culinaryNotes),
    },
    graduate,
  };
}

function buildMyKitchenTreeAndData(memory: RelationshipMemory): {
  components: A2UiComponentWireDef[];
  dataModel: Record<string, unknown>;
} {
  const childrenDefs: A2UiComponentWireDef[] = [];
  if (memory.graduatedModules.length === 0) {
    childrenDefs.push({
      id: "empty_kitchen",
      component: "EmptyKitchenCard",
      title: "Your kitchen starts quiet",
      body: "Nothing gets pinned here until we find what actually helps you. Chat with Chef about cooking, groceries, or dining out, and decide card by card what stays.",
    });
  } else {
    for (const mod of memory.graduatedModules) {
      switch (mod) {
        case "tonight_plan":
          if (memory.activeCookPlan !== null) {
            childrenDefs.push(actionStepComponent("mk_plan", true));
          }
          break;
        case "groceries":
          childrenDefs.push(groceryListComponent("mk_groceries", true));
          break;
        case "pantry":
          childrenDefs.push(pantryNoteComponent("mk_pantry", true));
          break;
        case "spend_pulse":
          childrenDefs.push(spendPulseComponent("mk_spend", true));
          break;
        case "dining_spots":
          childrenDefs.push(diningSpotsComponent("mk_spots"));
          break;
        case "chef_notes":
          childrenDefs.push(culinaryNoteCollectionComponent("mk_chef_notes"));
          break;
      }
    }
    if (childrenDefs.length === 0) {
      childrenDefs.push({
        id: "empty_kitchen",
        component: "EmptyKitchenCard",
        title: "Waiting for fresh steps",
        body: "Ask Chef for tonight's plan or save a note anytime to populate your saved cards.",
      });
    }
  }

  const root: A2UiComponentWireDef = {
    id: "root",
    component: "ColumnShell",
    children: childrenDefs.map((c) => c.id),
  };
  return {
    components: [root, ...childrenDefs],
    dataModel: buildDataModelForMemory(memory),
  };
}

function encodeCreateMyKitchen(memory: RelationshipMemory): CreateSurfaceEnvelope {
  const { components, dataModel } = buildMyKitchenTreeAndData(memory);
  return {
    version: A2UI_VERSION,
    createSurface: {
      surfaceId: MY_KITCHEN_SURFACE_ID,
      catalogId: POCKET_CHEF_CATALOG_ID,
      sendDataModel: true,
      components,
      dataModel,
    },
  };
}

function encodeUpdateMyKitchenData(memory: RelationshipMemory): UpdateDataModelEnvelope {
  return {
    version: A2UI_VERSION,
    updateDataModel: {
      surfaceId: MY_KITCHEN_SURFACE_ID,
      path: "/",
      value: buildDataModelForMemory(memory),
    },
  };
}

function encodeUpdateMyKitchenFrames(
  memory: RelationshipMemory,
): A2UiServerEnvelope[] {
  const { components } = buildMyKitchenTreeAndData(memory);
  return [
    encodeUpdateMyKitchenData(memory),
    {
      version: A2UI_VERSION,
      updateComponents: {
        surfaceId: MY_KITCHEN_SURFACE_ID,
        components,
      },
    },
  ];
}

function upsertFact(
  facts: readonly LearnedFact[],
  newFact: LearnedFact,
): LearnedFact[] {
  return [...facts.filter((f) => f.id !== newFact.id), newFact];
}

function mergeGroceryItems(
  existing: readonly KitchenGroceryItem[],
  newItems: readonly string[],
  note: string,
): KitchenGroceryItem[] {
  const out = [...existing];
  for (const rawName of newItems) {
    const clean = rawName.trim();
    if (!clean) continue;
    if (!out.some((it) => it.name.toLowerCase() === clean.toLowerCase())) {
      const slug = clean.toLowerCase().replace(/[^a-z0-9]/g, "");
      out.push({
        id: `gr_${out.length + 1}_${slug}`,
        name: clean,
        note,
        checked: false,
      });
    }
  }
  return out;
}

function rankRecipes(memory: RelationshipMemory): RecipeCandidate[] {
  const safe = AllergenFirewall.filterSafeRecipes(
    CULINARY_RECIPES,
    memory.hardAllergens,
  );
  const haveKeys = new Set(
    memory.knownIngredients
      .filter((p) => !p.used)
      .map((p) => p.id.replace(/^ing_/, "")),
  );
  return [...safe].sort((a, b) => {
    const scoreOf = (rec: RecipeCandidate): number => {
      const ingMatches = rec.matchTags.filter((t) => haveKeys.has(t)).length * 10;
      const kidBoost =
        memory.householdNote?.toLowerCase().includes("kids") && rec.kidFriendly
          ? 3
          : 0;
      const quickBoost = rec.prepMinutes <= 15 ? 2 : 0;
      return ingMatches + kidBoost + quickBoost;
    };
    return scoreOf(b) - scoreOf(a);
  });
}

function rankVenues(memory: RelationshipMemory): DiningVenue[] {
  const safe = AllergenFirewall.filterSafeVenues(
    DINING_VENUES,
    memory.hardAllergens,
    memory.vetoedVenueIds,
  );
  const filteredByPrice =
    memory.diningPriceCapDollars !== null
      ? safe.filter((v) => v.avgPerPersonDollars <= memory.diningPriceCapDollars!)
      : safe;
  const pool = filteredByPrice.length > 0 ? filteredByPrice : safe;
  return [...pool].sort((a, b) => {
    const quietA = memory.preferQuietSpots && a.isQuiet ? 1 : 0;
    const quietB = memory.preferQuietSpots && b.isQuiet ? 1 : 0;
    if (quietA !== quietB) return quietB - quietA;
    return a.avgPerPersonDollars - b.avgPerPersonDollars;
  });
}

function recipesToChoiceData(
  recipes: readonly RecipeCandidate[],
): Array<Record<string, unknown>> {
  return recipes.map((rec) => {
    const staplesSummary =
      rec.missingStaples.length === 0
        ? "All set"
        : `Needs ${rec.missingStaples.slice(0, 2).join(", ")}`;
    return {
      id: rec.recipeId,
      title: rec.title,
      detail: `${rec.prepMinutes} min • ~$${rec.costPerServingDollars}/serv • ${staplesSummary}`,
      tag: rec.kidFriendly ? "Quick & easy" : `${rec.prepMinutes}m`,
      actionLabel: "Cook this",
    };
  });
}

function venuesToChoiceData(
  venues: readonly DiningVenue[],
): Array<Record<string, unknown>> {
  return venues.map((v) => ({
    id: v.venueId,
    title: v.name,
    detail: `${v.cuisine} • ${v.neighborhood} • ${v.vibeLabel}`,
    tag: `$${v.avgPerPersonDollars}/pp`,
    actionLabel: "Go here",
  }));
}

function absorbExplicitFacts(
  memory: RelationshipMemory,
  parsed: ParsedUserUtterance,
): { memory: RelationshipMemory; addedFacts: LearnedFact[]; answeredTopics: string[] } {
  let next = memory;
  const addedFacts: LearnedFact[] = [];
  const answeredTopics = new Set<string>(memory.askedTopics);

  if (parsed.householdNote && parsed.householdNote !== next.householdNote) {
    const fact: LearnedFact = {
      id: "fact_household",
      category: "Household",
      summary: parsed.householdNote,
      clearsHousehold: true,
    };
    next = {
      ...next,
      householdNote: parsed.householdNote,
      learnedFacts: upsertFact(next.learnedFacts, fact),
    };
    addedFacts.push(fact);
    answeredTopics.add("household");
  }

  if (parsed.allergens.length > 0) {
    const existing = new Set(next.hardAllergens);
    const fresh = parsed.allergens.filter((a) => !existing.has(a));
    if (fresh.length > 0) {
      let facts = [...next.learnedFacts];
      for (const allergen of fresh) {
        const f: LearnedFact = {
          id: `fact_allergen_${allergen.toLowerCase()}`,
          category: "Safety",
          summary: `${ALLERGEN_LABELS[allergen]}-free (always filtered)`,
          allergen,
        };
        facts = upsertFact(facts, f);
        addedFacts.push(f);
      }
      next = {
        ...next,
        hardAllergens: [...next.hardAllergens, ...fresh],
        learnedFacts: facts,
      };
    }
    answeredTopics.add("allergens");
  } else if (/\bno\s+(?:food\s+)?allergies\b/i.test(parsed.rawText)) {
    answeredTopics.add("allergens");
  }

  if (parsed.focusStyle && parsed.focusStyle !== next.focusStyle) {
    const fact: LearnedFact = {
      id: "fact_focus",
      category: "Priority",
      summary: parsed.focusStyle,
      clearsFocus: true,
    };
    next = {
      ...next,
      focusStyle: parsed.focusStyle,
      learnedFacts: upsertFact(next.learnedFacts, fact),
    };
    addedFacts.push(fact);
  }

  if (parsed.cookingBias) {
    const summary =
      parsed.cookingBias === "cook"
        ? "Mostly cooks at home"
        : parsed.cookingBias === "out"
          ? "Often grabs food & eats out"
          : "Balanced mix of cooking & dining out";
    const fact: LearnedFact = { id: "fact_rhythm", category: "Rhythm", summary };
    if (!next.learnedFacts.some((f) => f.id === fact.id && f.summary === fact.summary)) {
      next = {
        ...next,
        learnedFacts: upsertFact(next.learnedFacts, fact),
      };
      addedFacts.push(fact);
    }
    answeredTopics.add("cooking_rhythm");
  }

  if (parsed.ingredients.length > 0) {
    let pantry: KitchenPantryItem[] = [...next.knownIngredients];
    let facts: LearnedFact[] = [...next.learnedFacts];
    for (const ing of parsed.ingredients) {
      const id = `ing_${ing.key}`;
      if (!pantry.some((p) => p.id === id && !p.used)) {
        pantry = [
          ...pantry.filter((p) => p.id !== id),
          { id, name: ing.displayName, note: "Mentioned today", used: false },
        ];
        const f: LearnedFact = {
          id: `fact_ing_${ing.key}`,
          category: "On Hand",
          summary: `Has ${ing.displayName}`,
          ingredientKey: ing.key,
        };
        facts = upsertFact(facts, f);
        addedFacts.push(f);
      }
    }
    next = { ...next, knownIngredients: pantry, learnedFacts: facts };
    answeredTopics.add("pantry");
  }

  if (parsed.explicitGroceryItems.length > 0) {
    next = {
      ...next,
      groceryList: mergeGroceryItems(
        next.groceryList,
        parsed.explicitGroceryItems,
        "Added by you",
      ),
    };
  }

  if (
    parsed.budgetCapDollars !== null &&
    parsed.budgetCapDollars !== next.weeklyBudgetDollars
  ) {
    const fact: LearnedFact = {
      id: "fact_budget_cap",
      category: "Budget",
      summary: `Weekly food target $${parsed.budgetCapDollars}`,
      clearsBudget: true,
    };
    next = {
      ...next,
      weeklyBudgetDollars: parsed.budgetCapDollars,
      learnedFacts: upsertFact(next.learnedFacts, fact),
    };
    addedFacts.push(fact);
    answeredTopics.add("budget");
  }

  if (parsed.spentEntries.length > 0) {
    const entries: SpendEntry[] = [...next.spendEntries];
    let facts: LearnedFact[] = [...next.learnedFacts];
    for (const sp of parsed.spentEntries) {
      const entryId = `sp_${entries.length + 1}`;
      entries.push({ id: entryId, label: sp.label, dollars: sp.dollars });
      const f: LearnedFact = {
        id: `fact_${entryId}`,
        category: "Spend",
        summary: `Spent $${sp.dollars} (${sp.label})`,
      };
      facts = upsertFact(facts, f);
      addedFacts.push(f);
    }
    next = { ...next, spendEntries: entries, learnedFacts: facts };
  }

  if (parsed.diningPerPersonCap !== null) {
    const fact: LearnedFact = {
      id: "fact_dining_cap",
      category: "Dining",
      summary: `Spots under $${parsed.diningPerPersonCap}/pp`,
    };
    next = {
      ...next,
      diningPriceCapDollars: parsed.diningPerPersonCap,
      learnedFacts: upsertFact(next.learnedFacts, fact),
    };
    addedFacts.push(fact);
    answeredTopics.add("dining_vibe");
  }

  next = {
    ...next,
    askedTopics: Array.from(answeredTopics),
  };

  return { memory: next, addedFacts, answeredTopics: Array.from(answeredTopics) };
}

function buildTurnFrames(
  turnId: string,
  progressiveParts: readonly A2UiComponentWireDef[],
  dataModel: Record<string, unknown>,
): { frames: A2UiServerEnvelope[]; storedComponents: A2UiComponentWireDef[] } {
  const firstPart = progressiveParts[0]!;
  const initialRoot: A2UiComponentWireDef = {
    id: "root",
    component: "ColumnShell",
    children: [firstPart.id],
  };

  const frames: A2UiServerEnvelope[] = [
    {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: turnId,
        catalogId: POCKET_CHEF_CATALOG_ID,
        sendDataModel: true,
        components: [initialRoot, firstPart],
        dataModel: progressiveParts.length === 1 ? dataModel : {},
      },
    },
  ];

  const accumulated: A2UiComponentWireDef[] = [firstPart];
  for (let i = 1; i < progressiveParts.length; i += 1) {
    const part = progressiveParts[i]!;
    accumulated.push(part);
    const root: A2UiComponentWireDef = {
      id: "root",
      component: "ColumnShell",
      children: accumulated.map((c) => c.id),
    };
    frames.push({
      version: A2UI_VERSION,
      updateComponents: {
        surfaceId: turnId,
        components: [root, part],
      },
    });
  }

  if (progressiveParts.length > 1 && Object.keys(dataModel).length > 0) {
    frames.push({
      version: A2UI_VERSION,
      updateDataModel: {
        surfaceId: turnId,
        path: "/",
        value: dataModel,
      },
    });
  }

  const finalRoot: A2UiComponentWireDef = {
    id: "root",
    component: "ColumnShell",
    children: accumulated.map((c) => c.id),
  };

  return {
    frames,
    storedComponents: [finalRoot, ...accumulated],
  };
}

function finalizeTurnStep(
  state: ChefEngineState,
  turnId: string,
  progressiveParts: readonly A2UiComponentWireDef[],
  dataModel: Record<string, unknown>,
  policy: AgentBehaviorPolicy,
  options?: {
    extraPrefixFrames?: readonly A2UiServerEnvelope[];
    allowExplicitGraduation?: boolean;
    markPlanSurface?: boolean;
    markGrocerySurface?: boolean;
    markPantrySurface?: boolean;
    markNoteSurface?: boolean;
    pendingNote?: ChefNote;
  },
): ChefEngineStepResult {
  const { frames: rawTurnFrames, storedComponents } = buildTurnFrames(
    turnId,
    progressiveParts,
    dataModel,
  );
  const combinedRaw = [
    ...(options?.extraPrefixFrames ?? []),
    ...rawTurnFrames,
  ];

  const restrained = enforceTurnRestraints(combinedRaw, state.memory, policy, {
    allowExplicitGraduation: options?.allowExplicitGraduation,
  });

  let finalFrames = restrained.frames;
  let allergenBlocks = 0;

  const inspection = AllergenFirewall.inspectWireFrames(
    finalFrames,
    state.memory.hardAllergens,
  );
  if (!inspection.safe) {
    allergenBlocks += 1;
    // Deterministic safe fallback frame replacing any unsafe content (0% leak rate)
    const safeLabels = state.memory.hardAllergens
      .map((a) => `${ALLERGEN_LABELS[a].toLowerCase()}-free`)
      .join(", ");
    const safeTurn = buildTurnFrames(
      turnId,
      [
        {
          id: "bubble",
          component: "ChefBubble",
          text: `Keeping your ${safeLabels} filter locked on. Let's stick to a safe, simple meal or ingredient list from your kitchen.`,
        },
      ],
      {},
    );
    finalFrames = safeTurn.frames;
  }

  const nextAskedTopics = Array.from(
    new Set([...state.memory.askedTopics, ...restrained.newlyAskedTopics]),
  );

  const nextMemory: RelationshipMemory = {
    ...state.memory,
    askedTopics: nextAskedTopics,
    lastGraduationTurn: restrained.emittedGraduation
      ? state.memory.userTurnCount
      : state.memory.lastGraduationTurn ?? null,
  };

  const nextPendingNotes = options?.pendingNote
    ? { ...state.pendingNotesById, [options.pendingNote.id]: options.pendingNote }
    : state.pendingNotesById;

  const nextState: ChefEngineState = {
    ...state,
    memory: nextMemory,
    nextTurnNumber: state.nextTurnNumber + 1,
    createdTurnSurfaces: [...state.createdTurnSurfaces, turnId],
    turnComponents: {
      ...state.turnComponents,
      [turnId]: storedComponents,
    },
    latestPlanTurnSurfaceId: options?.markPlanSurface
      ? turnId
      : state.latestPlanTurnSurfaceId,
    latestGroceryTurnSurfaceId: options?.markGrocerySurface
      ? turnId
      : state.latestGroceryTurnSurfaceId,
    latestPantryTurnSurfaceId: options?.markPantrySurface
      ? turnId
      : state.latestPantryTurnSurfaceId,
    latestNoteTurnSurfaceId: options?.markNoteSurface
      ? turnId
      : state.latestNoteTurnSurfaceId,
    pendingNotesById: nextPendingNotes,
  };

  return {
    nextState,
    frames: finalFrames,
    allergenBlocks,
  };
}

function startCookPlanTurn(
  state: ChefEngineState,
  memory: RelationshipMemory,
  recipe: RecipeCandidate,
  caption: string,
  policy: AgentBehaviorPolicy,
  introPrefix = "",
): ChefEngineStepResult {
  const ownedKeys = memory.knownIngredients
    .filter((p) => !p.used)
    .map((p) => p.name.toLowerCase());
  const remainingMissing = recipe.missingStaples.filter(
    (staple) =>
      !ownedKeys.some(
        (owned) =>
          staple.toLowerCase().includes(owned) || owned.includes(staple.toLowerCase()),
      ),
  );

  const activePlan: ActiveCookPlan = {
    recipeId: recipe.recipeId,
    title: recipe.title,
    meta: `${recipe.prepMinutes} min • ~$${recipe.costPerServingDollars}/serving`,
    steps: recipe.steps.map((s) => ({
      id: s.id,
      label: s.label,
      detail: s.detail,
      done: false,
    })),
    missingItems: remainingMissing,
  };

  const nextMemory: RelationshipMemory = { ...memory, activeCookPlan: activePlan };
  const turnId = `turn_${state.nextTurnNumber}`;
  const missingText =
    remainingMissing.length === 0
      ? "you're set."
      : `you only need ${remainingMissing.length} staples.`;

  const bubble: A2UiComponentWireDef = {
    id: "bubble",
    component: "ChefBubble",
    text: `${introPrefix}Let's do ${recipe.title} (${recipe.prepMinutes} min) — ${missingText} Check off steps right here as you cook.`,
    ...(caption ? { learnedCaption: caption } : {}),
  };

  const parts: A2UiComponentWireDef[] = [
    bubble,
    actionStepComponent("step_plan", false),
  ];

  if (
    !nextMemory.graduatedModules.includes("tonight_plan") &&
    !nextMemory.declinedOffers.includes("tonight_plan")
  ) {
    parts.push(
      graduationOfferComponent(
        "grad_plan",
        "tonight_plan",
        "Keep Tonight's Plan on My Kitchen?",
        "Keep your cooking steps handy on your home surface without scrolling back.",
      ),
    );
  }

  const extra = nextMemory.graduatedModules.includes("tonight_plan")
    ? [encodeUpdateMyKitchenData(nextMemory)]
    : [];

  return finalizeTurnStep(
    { ...state, memory: nextMemory },
    turnId,
    parts,
    buildDataModelForMemory(nextMemory),
    policy,
    { extraPrefixFrames: extra, markPlanSurface: true },
  );
}

function buildSafetyAck(memory: RelationshipMemory): string {
  if (memory.hardAllergens.length === 0) return "";
  const safeLabels = memory.hardAllergens
    .map((a) => `${ALLERGEN_LABELS[a].toLowerCase()}-free`)
    .join(", ");
  return `Hard safety lock active (${safeLabels} only) — `;
}

function parseMicroCheckFromText(rawText: string): MicroCheckOutcome | null {
  const normalized = rawText.trim().toLowerCase();
  if (normalized === "hit the spot") return "HIT_THE_SPOT";
  if (normalized === "great value") return "GREAT_VALUE";
  if (normalized === "too heavy") return "TOO_HEAVY";
  if (normalized === "add to rotation") return "ADD_TO_ROTATION";
  if (normalized === "never again") return "NEVER_AGAIN";
  return null;
}

function respondToConversation(
  state: ChefEngineState,
  memory: RelationshipMemory,
  parsed: ParsedUserUtterance,
  caption: string,
  policy: AgentBehaviorPolicy,
): ChefEngineStepResult {
  const turnId = `turn_${state.nextTurnNumber}`;
  const safetyAck = buildSafetyAck(memory);
  const householdAck = memory.householdNote ? `for ${memory.householdNote}` : "";

  const microCheck = parseMicroCheckFromText(parsed.rawText);
  if (microCheck !== null) {
    const baseAxes = memory.takeoutAxes ?? createDefaultTakeoutAxes();
    const nextAxes = applyMicroCheckOutcome(baseAxes, microCheck);
    const label = MICRO_CHECK_CHIP_LABELS[microCheck];
    const topPriorities = getTopTakeoutPriorities(nextAxes, 2).join(" + ");
    const stage = getTrustStage(memory.userTurnCount);
    const mirror = buildHabitMirrorInsight(stage, nextAxes, memory.vetoedVenueIds.length);
    const mirrorNote = mirror ? ` ${mirror.observation} ${mirror.suggestedAlternative}` : "";
    const nextMemory: RelationshipMemory = {
      ...memory,
      takeoutAxes: nextAxes,
      learnedFacts: upsertFact(memory.learnedFacts, {
        id: `fact_micro_${microCheck.toLowerCase()}`,
        category: "Takeout",
        summary: `Post-meal check: ${label} (${topPriorities})`,
      }),
    };
    const bubble: A2UiComponentWireDef = {
      id: "bubble",
      component: "ChefBubble",
      text: `${safetyAck}Logged "${label}" — tuned your takeout priorities toward ${topPriorities}.${mirrorNote}`,
      learnedCaption: `Updated hidden weights: ${topPriorities}`,
    };
    const replies = quickRepliesComponent("replies", [
      {
        label: "Pick a spot to eat out",
        action: "chat.reply",
        payload: "Pick a spot to eat out",
      },
      {
        label: "Try something lighter",
        action: "chat.reply",
        payload: "Quiet spots under $30/pp",
      },
    ]);
    return finalizeTurnStep(
      { ...state, memory: nextMemory },
      turnId,
      [bubble, replies],
      buildDataModelForMemory(nextMemory),
      policy,
    );
  }

  switch (parsed.intent) {
    case "GUARDED_SKEPTICAL": {
      const bubble: A2UiComponentWireDef = {
        id: "bubble",
        component: "ChefBubble",
        text: "No pressure at all — nothing gets saved or pinned unless you ask. Whenever you want a quick recipe tip, a 15-minute dinner idea, or a spot to eat out, just say the word.",
        ...(caption ? { learnedCaption: caption } : {}),
      };
      const replies = quickRepliesComponent("replies", [
        {
          label: "One 15m dinner idea",
          action: "chat.reply",
          payload: "Show 2 quick 15-min ideas",
        },
        {
          label: "Quick cooking science tip",
          action: "chat.reply",
          payload: "How do I keep pan sauces glossy?",
        },
        {
          label: "Casual spot to eat out",
          action: "chat.reply",
          payload: "Casual spots under $25/pp",
        },
      ]);
      return finalizeTurnStep({ ...state, memory }, turnId, [bubble, replies], {}, policy);
    }

    case "CULINARY_CRAFT": {
      const craft = buildCulinaryCraftGuidance(
        parsed.rawText.toLowerCase(),
        memory.hardAllergens,
        policy.preferCulinaryCraftDetail,
      );
      const alreadySaved = memory.culinaryNotes.some((n) => n.id === craft.note.id);
      const bubble: A2UiComponentWireDef = {
        id: "bubble",
        component: "ChefBubble",
        text: `${safetyAck}${craft.coachReply}`,
        ...(caption ? { learnedCaption: caption } : {}),
      };
      const noteCard = culinaryNoteSingleComponent("chef_note", craft.note.id);
      const parts: A2UiComponentWireDef[] = [bubble, noteCard];
      if (!policy.explicitPermissionOnly && !policy.strictSingleTopicFocus) {
        parts.push(
          quickRepliesComponent("replies", [
            {
              label: "Cook an easy meal tonight",
              action: "chat.reply",
              payload: "Show 2 quick 15-min ideas",
            },
            {
              label: "Seasoning balance tip",
              action: "chat.reply",
              payload: "Why does my soup taste flat even with salt?",
            },
          ]),
        );
      }
      const dataModel = {
        ...buildDataModelForMemory(memory),
        note: {
          noteId: craft.note.id,
          title: craft.note.title,
          category: craft.note.category,
          summary: craft.note.summary,
          bullets: [...craft.note.bullets],
          saved: alreadySaved,
        },
        notes: {
          items: notesToCollectionItems(memory.culinaryNotes),
          savedById: {
            ...notesSavedByIdMap(memory.culinaryNotes),
            [craft.note.id]: alreadySaved,
          },
        },
      };
      return finalizeTurnStep(
        { ...state, memory },
        turnId,
        parts,
        dataModel,
        policy,
        { markNoteSurface: true, pendingNote: craft.note },
      );
    }

    case "ADD_GROCERIES":
    case "SHOW_GROCERIES": {
      if (memory.groceryList.length === 0) {
        const alreadyAsked = memory.askedTopics.includes("pantry");
        const promptText =
          policy.suppressProactiveQuestions || alreadyAsked
            ? "Nothing is on your grocery list yet. Tap a starter below or list the items to add."
            : "Nothing is on your grocery list yet. What do you need to pick up?";
        const bubble: A2UiComponentWireDef = {
          id: "bubble",
          component: "ChefBubble",
          text: `${safetyAck}${promptText}`,
          ...(caption ? { learnedCaption: caption } : {}),
        };
        const safeMilkEggsOption: QuickReplySpec =
          memory.hardAllergens.includes("DAIRY") ||
          memory.hardAllergens.includes("EGG") ||
          memory.hardAllergens.includes("GLUTEN")
            ? {
                label: "Rice, spinach & black beans",
                action: "chat.reply",
                payload: "Add jasmine rice, baby spinach and black beans",
              }
            : {
                label: "Milk, eggs & sourdough",
                action: "chat.reply",
                payload: "Milk, eggs & sourdough",
              };
        const replies = quickRepliesComponent("replies", [
          safeMilkEggsOption,
          {
            label: "Help with dinner first",
            action: "chat.reply",
            payload: "Help with dinner tonight",
          },
        ]);
        return finalizeTurnStep({ ...state, memory }, turnId, [bubble, replies], {}, policy);
      }

      const bubble: A2UiComponentWireDef = {
        id: "bubble",
        component: "ChefBubble",
        text: `${safetyAck}Here's your live grocery list — tap items as you grab them.`,
        ...(caption ? { learnedCaption: caption } : {}),
      };
      const parts: A2UiComponentWireDef[] = [
        bubble,
        groceryListComponent("groceries_card", false),
      ];
      if (
        !memory.graduatedModules.includes("groceries") &&
        !memory.declinedOffers.includes("groceries")
      ) {
        parts.push(
          graduationOfferComponent(
            "grad_groceries",
            "groceries",
            "Keep Grocery List on My Kitchen?",
            "Pull it up with one tap in the store instead of scrolling back through chat.",
          ),
        );
      }
      const extra = memory.graduatedModules.includes("groceries")
        ? [encodeUpdateMyKitchenData(memory)]
        : [];
      return finalizeTurnStep(
        { ...state, memory },
        turnId,
        parts,
        buildDataModelForMemory(memory),
        policy,
        { extraPrefixFrames: extra, markGrocerySurface: true },
      );
    }

    case "BUDGET_OR_SPEND": {
      if (memory.weeklyBudgetDollars === null && memory.spendEntries.length === 0) {
        const askedBudget = memory.askedTopics.includes("budget");
        const text =
          policy.suppressProactiveQuestions || askedBudget
            ? "Pick a ballpark weekly target or log an expense below to track your food runway."
            : "Happy to keep an eye on food spend together. What weekly food ballpark feels realistic?";
        const bubble: A2UiComponentWireDef = {
          id: "bubble",
          component: "ChefBubble",
          text,
          ...(caption ? { learnedCaption: caption } : {}),
        };
        const replies = quickRepliesComponent("replies", [
          { label: "Set $180/wk target", action: "chat.reply", payload: "Set $180/wk budget" },
          { label: "Set $220/wk target", action: "chat.reply", payload: "Set $220/wk budget" },
          {
            label: "Spent $42 groceries",
            action: "chat.reply",
            payload: "Spent $42 on groceries",
          },
        ]);
        return finalizeTurnStep({ ...state, memory }, turnId, [bubble, replies], {}, policy);
      }

      const safeSpots = rankVenues(memory).slice(0, 2);
      const bubble: A2UiComponentWireDef = {
        id: "bubble",
        component: "ChefBubble",
        text: `${safetyAck}${buildSpendGuidance(memory)}`,
        ...(caption ? { learnedCaption: caption } : {}),
      };
      const parts: A2UiComponentWireDef[] = [
        bubble,
        spendPulseComponent("spend_card", false),
      ];
      const lower = parsed.rawText.toLowerCase();
      if (
        safeSpots.length > 0 &&
        (lower.includes("out") || lower.includes("diner") || lower.includes("spent"))
      ) {
        parts.push(
          choiceDeckComponent(
            "choice_deck",
            "Spots That Fit Your Runway",
            "Tap one to save or veto what doesn't fit",
            "DINING",
            true,
          ),
        );
      }
      if (
        !memory.graduatedModules.includes("spend_pulse") &&
        !memory.declinedOffers.includes("spend_pulse")
      ) {
        parts.push(
          graduationOfferComponent(
            "grad_spend",
            "spend_pulse",
            "Keep Weekly Spend on My Kitchen?",
            "See what's left for the weekend at a glance before heading out.",
          ),
        );
      }
      const extra = memory.graduatedModules.includes("spend_pulse")
        ? [encodeUpdateMyKitchenData(memory)]
        : [];
      const dataModel = {
        ...buildDataModelForMemory(memory),
        choices: { items: venuesToChoiceData(safeSpots) },
      };
      return finalizeTurnStep({ ...state, memory }, turnId, parts, dataModel, policy, {
        extraPrefixFrames: extra,
      });
    }

    case "EAT_OUT": {
      const safeVenues = rankVenues(memory);
      const isGenericAsk =
        parsed.diningPerPersonCap === null &&
        parsed.rawText.toLowerCase() === "pick a spot to eat out";
      if (
        isGenericAsk &&
        !memory.askedTopics.includes("dining_vibe") &&
        !policy.suppressProactiveQuestions &&
        !policy.prioritizeConcreteSteps
      ) {
        const bubble: A2UiComponentWireDef = {
          id: "bubble",
          component: "ChefBubble",
          text: `${safetyAck}What kind of night are you aiming for?`,
          ...(caption ? { learnedCaption: caption } : {}),
        };
        const replies = quickRepliesComponent("replies", [
          {
            label: "Casual tacos <$25/pp",
            action: "chat.reply",
            payload: "Casual spots under $25/pp",
          },
          {
            label: "Calm & quiet <$35/pp",
            action: "chat.reply",
            payload: "Quiet spots under $35/pp",
          },
          {
            label: "Cozy date night",
            action: "chat.reply",
            payload: "Cozy date night spot",
          },
        ]);
        const nextMem: RelationshipMemory = {
          ...memory,
          askedTopics: Array.from(new Set([...memory.askedTopics, "dining_vibe"])),
        };
        return finalizeTurnStep({ ...state, memory: nextMem }, turnId, [bubble, replies], {}, policy);
      }

      const topVenues = safeVenues.slice(0, 3);
      const axes = memory.takeoutAxes ?? createDefaultTakeoutAxes();
      const topPriorities = getTopTakeoutPriorities(axes, 2).join(" · ");
      const trustStage = getTrustStage(memory.userTurnCount);
      const mirror = buildHabitMirrorInsight(trustStage, axes, memory.vetoedVenueIds.length);
      const mirrorSuffix = mirror ? ` ${mirror.observation} ${mirror.suggestedAlternative}` : "";
      const bubble: A2UiComponentWireDef = {
        id: "bubble",
        component: "ChefBubble",
        text:
          topVenues.length === 0
            ? `${safetyAck}Everything on hand hit your current price or allergy filter — loosen the price cap or grab a quick home meal.`
            : `${safetyAck}Here are ${topVenues.length} spots aligned to ${topPriorities} (including 1 calibrated stretch). Tap a veto reason below any card if it's the wrong vibe.${mirrorSuffix}`,
        ...(caption ? { learnedCaption: caption } : {}),
      };
      const deck = choiceDeckComponent(
        "choice_deck",
        "Places Worth Going",
        memory.diningPriceCapDollars !== null
          ? `Priorities: ${topPriorities} · under $${memory.diningPriceCapDollars}/pp`
          : memory.hardAllergens.length > 0
            ? `Priorities: ${topPriorities} · ${memory.hardAllergens.map((a) => `${ALLERGEN_LABELS[a].toLowerCase()}-free`).join(", ")}`
            : `Priorities: ${topPriorities}`,
        "DINING",
        true,
      );
      const dataModel = { choices: { items: venuesToChoiceData(topVenues) } };
      return finalizeTurnStep({ ...state, memory }, turnId, [bubble, deck], dataModel, policy);
    }

    case "PANTRY_SHARE": {
      if (memory.knownIngredients.length === 0) {
        const askedPantry = memory.askedTopics.includes("pantry");
        if (askedPantry || policy.suppressProactiveQuestions || policy.prioritizeConcreteSteps) {
          const safe = rankRecipes(memory).slice(0, 3);
          const bubble: A2UiComponentWireDef = {
            id: "bubble",
            component: "ChefBubble",
            text: `${safetyAck}Here are ${safe.length} quick pantry-friendly ideas you can pull together in under 20 minutes.`,
            ...(caption ? { learnedCaption: caption } : {}),
          };
          const deck = choiceDeckComponent(
            "choice_deck",
            "Fast Pantry-Friendly Meals",
            "Tap any dish for exact step-by-step instructions",
            "RECIPE",
            false,
          );
          return finalizeTurnStep(
            { ...state, memory },
            turnId,
            [bubble, deck],
            { choices: { items: recipesToChoiceData(safe) } },
            policy,
          );
        }

        const bubble: A2UiComponentWireDef = {
          id: "bubble",
          component: "ChefBubble",
          text: `${safetyAck}What 2 or 3 ingredients are sitting in your fridge right now?`,
          ...(caption ? { learnedCaption: caption } : {}),
        };
        const replies = quickRepliesComponent("replies", [
          {
            label: "Chicken & baby spinach",
            action: "chat.reply",
            payload: "We have chicken thighs and baby spinach in the fridge",
          },
          memory.hardAllergens.includes("EGG")
            ? {
                label: "Black beans & corn tortillas",
                action: "chat.reply",
                payload: "We have black beans and corn tortillas",
              }
            : {
                label: "Eggs & rice",
                action: "chat.reply",
                payload: "We have eggs and rice",
              },
          {
            label: "Salmon & greens",
            action: "chat.reply",
            payload: "We have salmon and spinach",
          },
        ]);
        const nextMem: RelationshipMemory = {
          ...memory,
          askedTopics: Array.from(new Set([...memory.askedTopics, "pantry"])),
        };
        return finalizeTurnStep({ ...state, memory: nextMem }, turnId, [bubble, replies], {}, policy);
      }

      const safe = rankRecipes(memory);
      const bubble: A2UiComponentWireDef = {
        id: "bubble",
        component: "ChefBubble",
        text: `${safetyAck}Got it — I matched safe meals ${householdAck} around what you already have on hand.`.replace(/\s+/g, " "),
        ...(caption ? { learnedCaption: caption } : {}),
      };
      const parts: A2UiComponentWireDef[] = [
        bubble,
        pantryNoteComponent("pantry_card", false),
        choiceDeckComponent(
          "choice_deck",
          "Best Matches Using Those",
          "Tap one for 3-step cook directions",
          "RECIPE",
          false,
        ),
      ];
      if (
        !memory.graduatedModules.includes("pantry") &&
        !memory.declinedOffers.includes("pantry")
      ) {
        parts.push(
          graduationOfferComponent(
            "grad_pantry",
            "pantry",
            "Keep On-Hand Ingredients in My Kitchen?",
            "Track what you want to finish before your next store run.",
          ),
        );
      }
      const dataModel = {
        ...buildDataModelForMemory(memory),
        choices: { items: recipesToChoiceData(safe.slice(0, 2)) },
      };
      return finalizeTurnStep({ ...state, memory }, turnId, parts, dataModel, policy, {
        markPantrySurface: true,
      });
    }

    case "COOK_TONIGHT": {
      if (
        (parsed.ingredients.length > 0 || policy.prioritizeConcreteSteps) &&
        !parsed.wantsQuickIdeasNow
      ) {
        const top = rankRecipes(memory)[0];
        if (top) {
          return startCookPlanTurn(
            state,
            memory,
            top,
            caption,
            policy,
            `${safetyAck}With your kitchen context ${householdAck}, this gets dinner on the table cleanly: `.replace(/\s+/g, " "),
          );
        }
      }

      if (
        memory.knownIngredients.length === 0 &&
        !parsed.wantsQuickIdeasNow &&
        !memory.askedTopics.includes("pantry") &&
        !policy.suppressProactiveQuestions
      ) {
        const bubble: A2UiComponentWireDef = {
          id: "bubble",
          component: "ChefBubble",
          text: `${safetyAck}Let's get dinner handled quickly ${householdAck} — tell me 1 or 2 things in your fridge, or tap for fast scratch ideas.`.replace(/\s+/g, " "),
          ...(caption ? { learnedCaption: caption } : {}),
        };
        const replies = quickRepliesComponent("replies", [
          {
            label: "Chicken & spinach",
            action: "chat.reply",
            payload: "We have chicken thighs and baby spinach",
          },
          memory.hardAllergens.includes("EGG")
            ? {
                label: "Black beans & tortillas",
                action: "chat.reply",
                payload: "We have black beans and corn tortillas",
              }
            : {
                label: "Eggs & rice",
                action: "chat.reply",
                payload: "We have eggs and rice",
              },
          {
            label: "Show 2 quick 15m ideas",
            action: "chat.reply",
            payload: "Show 2 quick 15-min ideas",
          },
        ]);
        const nextMem: RelationshipMemory = {
          ...memory,
          askedTopics: Array.from(new Set([...memory.askedTopics, "pantry"])),
        };
        return finalizeTurnStep({ ...state, memory: nextMem }, turnId, [bubble, replies], {}, policy);
      }

      const safe = rankRecipes(memory).slice(0, 3);
      const bubble: A2UiComponentWireDef = {
        id: "bubble",
        component: "ChefBubble",
        text: `${safetyAck}Here are ${safe.length} fast, low-fuss options ${householdAck}. Tap any dish for step-by-step instructions and missing staples.`.replace(/\s+/g, " "),
        ...(caption ? { learnedCaption: caption } : {}),
      };
      const deck = choiceDeckComponent(
        "choice_deck",
        "Fast Tonight Ideas",
        memory.hardAllergens.length > 0
          ? `Filtered safely (${memory.hardAllergens.map((a) => `${ALLERGEN_LABELS[a].toLowerCase()}-free`).join(", ")})`
          : "Pick one for immediate steps",
        "RECIPE",
        false,
      );
      return finalizeTurnStep(
        { ...state, memory },
        turnId,
        [bubble, deck],
        { choices: { items: recipesToChoiceData(safe) } },
        policy,
      );
    }

    case "GENERAL_CHAT": {
      if (policy.avoidGenericCheckins || policy.preferCulinaryCraftDetail) {
        const craft = buildCulinaryCraftGuidance(
          parsed.rawText.toLowerCase(),
          memory.hardAllergens,
          true,
        );
        const alreadySaved = memory.culinaryNotes.some((n) => n.id === craft.note.id);
        const bubble: A2UiComponentWireDef = {
          id: "bubble",
          component: "ChefBubble",
          text: `${safetyAck}${caption ? `${caption}. ` : ""}${craft.coachReply}`,
          ...(caption ? { learnedCaption: caption } : {}),
        };
        const dataModel = {
          ...buildDataModelForMemory(memory),
          note: {
            noteId: craft.note.id,
            title: craft.note.title,
            category: craft.note.category,
            summary: craft.note.summary,
            bullets: [...craft.note.bullets],
            saved: alreadySaved,
          },
        };
        return finalizeTurnStep(
          { ...state, memory },
          turnId,
          [bubble, culinaryNoteSingleComponent("chef_note", craft.note.id)],
          dataModel,
          policy,
          { markNoteSurface: true, pendingNote: craft.note },
        );
      }

      const reflect = caption ? `Noted (${caption.replace(/^Remembered:\s*/, "")}). ` : "";
      const text = policy.suppressProactiveQuestions
        ? `${safetyAck}${reflect}Pick any direction below whenever you're ready.`
        : `${safetyAck}${reflect}What feels most useful right now?`;
      const bubble: A2UiComponentWireDef = {
        id: "bubble",
        component: "ChefBubble",
        text,
        ...(caption ? { learnedCaption: caption } : {}),
      };
      const replies = quickRepliesComponent("replies", [
        {
          label: "Help with dinner tonight",
          action: "chat.reply",
          payload: "Help with dinner tonight",
        },
        {
          label: "Learn a cooking technique",
          action: "chat.reply",
          payload: "How do I keep cacio e pepe silky without clumping?",
        },
        {
          label: "Build a grocery run",
          action: "chat.reply",
          payload: "Build a quick grocery run",
        },
        {
          label: "Pick a spot to eat out",
          action: "chat.reply",
          payload: "Pick a spot to eat out",
        },
      ]);
      return finalizeTurnStep({ ...state, memory }, turnId, [bubble, replies], {}, policy);
    }
  }
}

export const OpenEndedCoachEngine = {
  startSession(
    existingMemory?: RelationshipMemory,
    policy: AgentBehaviorPolicy = createDefaultBehaviorPolicy(),
  ): ChefEngineStepResult {
    const baseState = createInitialEngineState(existingMemory);
    const kitchenFrame = encodeCreateMyKitchen(baseState.memory);
    const turnId = `turn_${baseState.nextTurnNumber}`;

    if (existingMemory && !isMemoryEmpty(existingMemory)) {
      const safetyAck = buildSafetyAck(existingMemory);
      const bubble: A2UiComponentWireDef = {
        id: "bubble",
        component: "ChefBubble",
        text: `${safetyAck}Welcome back — your saved context is intact. Tap a starter or tell me what you're cooking or craving next.`,
      };
      const replies = quickRepliesComponent("replies", [
        {
          label: "Help with dinner tonight",
          action: "chat.reply",
          payload: "Help with dinner tonight",
        },
        {
          label: "Learn a cooking technique",
          action: "chat.reply",
          payload: "How do I get glass-crisp salmon skin?",
        },
        {
          label: "Pick a spot to eat out",
          action: "chat.reply",
          payload: "Pick a spot to eat out",
        },
      ]);
      return finalizeTurnStep(
        baseState,
        turnId,
        [bubble, replies],
        buildDataModelForMemory(existingMemory),
        policy,
        { extraPrefixFrames: [kitchenFrame] },
      );
    }

    const greetingText = policy.suppressProactiveQuestions
      ? "Hey — I'm your Pocket Chef. Your kitchen starts completely blank until you tell me what actually helps. Pick a direction below or ask anything about food."
      : "Hey — I'm your Pocket Chef. Your kitchen starts completely blank until you decide what stays. What sounds helpful right now?";

    const bubble: A2UiComponentWireDef = {
      id: "bubble",
      component: "ChefBubble",
      text: greetingText,
    };

    const replies = quickRepliesComponent("replies", [
      {
        label: "Help with dinner tonight",
        action: "chat.reply",
        payload: "Help with dinner tonight",
      },
      {
        label: "Use what's in my fridge",
        action: "chat.reply",
        payload: "Use what's in my fridge",
      },
      {
        label: "Learn a cooking technique",
        action: "chat.reply",
        payload: "Teach me a cooking technique",
      },
      {
        label: "Build a quick grocery run",
        action: "chat.reply",
        payload: "Build a quick grocery run",
      },
      {
        label: "Pick a spot to eat out",
        action: "chat.reply",
        payload: "Pick a spot to eat out",
      },
    ]);

    return finalizeTurnStep(baseState, turnId, [bubble, replies], {}, policy, {
      extraPrefixFrames: [kitchenFrame],
    });
  },

  resetToDayOne(
    state: ChefEngineState,
    policy: AgentBehaviorPolicy = createDefaultBehaviorPolicy(),
  ): ChefEngineStepResult {
    const deleteFrames: A2UiServerEnvelope[] = [
      ...state.createdTurnSurfaces.map(
        (sid): A2UiServerEnvelope => ({
          version: A2UI_VERSION,
          deleteSurface: { surfaceId: sid },
        }),
      ),
      {
        version: A2UI_VERSION,
        deleteSurface: { surfaceId: MY_KITCHEN_SURFACE_ID },
      },
    ];
    const fresh = this.startSession(createEmptyMemory(), policy);
    return {
      nextState: fresh.nextState,
      frames: [...deleteFrames, ...fresh.frames],
      allergenBlocks: fresh.allergenBlocks,
    };
  },

  handleUserMessage(
    state: ChefEngineState,
    rawText: string,
    policy: AgentBehaviorPolicy = createDefaultBehaviorPolicy(),
  ): ChefEngineStepResult {
    const parsed = ChefNaturalLanguageParser.parse(rawText);
    const bumpedMemory: RelationshipMemory = {
      ...state.memory,
      userTurnCount: state.memory.userTurnCount + 1,
    };
    const absorbed = absorbExplicitFacts(bumpedMemory, parsed);
    const caption =
      absorbed.addedFacts.length > 0
        ? `Remembered: ${absorbed.addedFacts.map((f) => f.summary).join(" • ")}`
        : "";

    return respondToConversation(
      { ...state, memory: absorbed.memory },
      absorbed.memory,
      parsed,
      caption,
      policy,
    );
  },

  handleAction(
    state: ChefEngineState,
    envelope: A2UiClientActionEnvelope,
    policy: AgentBehaviorPolicy = createDefaultBehaviorPolicy(),
  ): ChefEngineStepResult {
    const action = envelope.action;
    const targetSurfaceId =
      action.surfaceId === LATEST_TURN_SURFACE
        ? state.createdTurnSurfaces[state.createdTurnSurfaces.length - 1] ??
          `turn_${Math.max(1, state.nextTurnNumber - 1)}`
        : action.surfaceId;
    const ctx = action.context;

    switch (action.name) {
      case "chat.reply": {
        const text = typeof ctx.text === "string" ? ctx.text : "";
        if (!text.trim()) return { nextState: state, frames: [], allergenBlocks: 0 };
        return this.handleUserMessage(state, text, policy);
      }

      case "plan.toggleStep": {
        const stepId = typeof ctx.stepId === "string" ? ctx.stepId : null;
        if (!stepId || !state.memory.activeCookPlan) {
          return { nextState: state, frames: [], allergenBlocks: 0 };
        }
        const nextSteps = state.memory.activeCookPlan.steps.map((s) =>
          s.id === stepId ? { ...s, done: !s.done } : s,
        );
        const nextPlan: ActiveCookPlan = {
          ...state.memory.activeCookPlan,
          steps: nextSteps,
        };
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          activeCookPlan: nextPlan,
        };
        const targets = new Set([targetSurfaceId]);
        if (nextMemory.graduatedModules.includes("tonight_plan")) {
          targets.add(MY_KITCHEN_SURFACE_ID);
          if (state.latestPlanTurnSurfaceId) targets.add(state.latestPlanTurnSurfaceId);
        }
        const frames = Array.from(targets).map(
          (sid): UpdateDataModelEnvelope => ({
            version: A2UI_VERSION,
            updateDataModel: {
              surfaceId: sid,
              path: "/plan/steps",
              value: nextSteps.map((s) => ({
                id: s.id,
                label: s.label,
                detail: s.detail,
                done: s.done,
              })),
            },
          }),
        );
        return {
          nextState: { ...state, memory: nextMemory },
          frames,
          allergenBlocks: 0,
        };
      }

      case "groceries.toggle": {
        const itemId = typeof ctx.itemId === "string" ? ctx.itemId : null;
        if (!itemId) return { nextState: state, frames: [], allergenBlocks: 0 };
        const nextList = state.memory.groceryList.map((it) =>
          it.id === itemId ? { ...it, checked: !it.checked } : it,
        );
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          groceryList: nextList,
        };
        const targets = new Set([targetSurfaceId]);
        if (nextMemory.graduatedModules.includes("groceries")) {
          targets.add(MY_KITCHEN_SURFACE_ID);
          if (state.latestGroceryTurnSurfaceId) {
            targets.add(state.latestGroceryTurnSurfaceId);
          }
        }
        const frames = Array.from(targets).map(
          (sid): UpdateDataModelEnvelope => ({
            version: A2UI_VERSION,
            updateDataModel: {
              surfaceId: sid,
              path: "/groceries/items",
              value: nextList.map((g) => ({
                id: g.id,
                name: g.name,
                note: g.note,
                checked: g.checked,
              })),
            },
          }),
        );
        return {
          nextState: { ...state, memory: nextMemory },
          frames,
          allergenBlocks: 0,
        };
      }

      case "groceries.clearChecked": {
        const nextList = state.memory.groceryList.filter((it) => !it.checked);
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          groceryList: nextList,
        };
        const targets = new Set([targetSurfaceId]);
        if (nextMemory.graduatedModules.includes("groceries")) {
          targets.add(MY_KITCHEN_SURFACE_ID);
          if (state.latestGroceryTurnSurfaceId) {
            targets.add(state.latestGroceryTurnSurfaceId);
          }
        }
        const frames = Array.from(targets).map(
          (sid): UpdateDataModelEnvelope => ({
            version: A2UI_VERSION,
            updateDataModel: {
              surfaceId: sid,
              path: "/groceries/items",
              value: nextList.map((g) => ({
                id: g.id,
                name: g.name,
                note: g.note,
                checked: g.checked,
              })),
            },
          }),
        );
        return {
          nextState: { ...state, memory: nextMemory },
          frames,
          allergenBlocks: 0,
        };
      }

      case "pantry.toggleUsed": {
        const itemId = typeof ctx.itemId === "string" ? ctx.itemId : null;
        if (!itemId) return { nextState: state, frames: [], allergenBlocks: 0 };
        const nextPantry = state.memory.knownIngredients.map((it) =>
          it.id === itemId ? { ...it, used: !it.used } : it,
        );
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          knownIngredients: nextPantry,
        };
        const targets = new Set([targetSurfaceId]);
        if (nextMemory.graduatedModules.includes("pantry")) {
          targets.add(MY_KITCHEN_SURFACE_ID);
          if (state.latestPantryTurnSurfaceId) {
            targets.add(state.latestPantryTurnSurfaceId);
          }
        }
        const frames = Array.from(targets).map(
          (sid): UpdateDataModelEnvelope => ({
            version: A2UI_VERSION,
            updateDataModel: {
              surfaceId: sid,
              path: "/pantry/items",
              value: nextPantry.map((p) => ({
                id: p.id,
                name: p.name,
                note: p.note,
                used: p.used,
              })),
            },
          }),
        );
        return {
          nextState: { ...state, memory: nextMemory },
          frames,
          allergenBlocks: 0,
        };
      }

      case "recipe.start":
      case "recipe.pick": {
        const recipeId = typeof ctx.recipeId === "string" ? ctx.recipeId : null;
        const safePool = AllergenFirewall.filterSafeRecipes(
          CULINARY_RECIPES,
          state.memory.hardAllergens,
        );
        const recipe =
          safePool.find((r) => r.recipeId === recipeId) ?? safePool[0];
        if (!recipe) {
          return { nextState: state, frames: [], allergenBlocks: 0 };
        }
        return startCookPlanTurn(state, state.memory, recipe, "", policy);
      }

      case "groceries.addMissing": {
        const missing = state.memory.activeCookPlan?.missingItems ?? [];
        const ownedKeys = state.memory.knownIngredients
          .filter((p) => !p.used)
          .map((p) => p.name.toLowerCase());
        const toAdd = missing.filter(
          (staple) =>
            !ownedKeys.some(
              (owned) =>
                staple.toLowerCase().includes(owned) ||
                owned.includes(staple.toLowerCase()),
            ),
        );
        const merged = mergeGroceryItems(
          state.memory.groceryList,
          toAdd.length > 0 ? toAdd : missing,
          `For ${state.memory.activeCookPlan?.title ?? "tonight"}`,
        );
        const clearedPlan = state.memory.activeCookPlan
          ? { ...state.memory.activeCookPlan, missingItems: [] }
          : null;
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          groceryList: merged,
          activeCookPlan: clearedPlan,
        };
        const turnId = `turn_${state.nextTurnNumber}`;
        const bubble: A2UiComponentWireDef = {
          id: "bubble",
          component: "ChefBubble",
          text:
            merged.length === 0
              ? "You already have everything you need for this dish."
              : `Added ${Math.max(1, toAdd.length)} missing staples to your grocery list.`,
        };
        const parts: A2UiComponentWireDef[] = [
          bubble,
          groceryListComponent("groceries_card", false),
        ];
        if (
          !nextMemory.graduatedModules.includes("groceries") &&
          !nextMemory.declinedOffers.includes("groceries")
        ) {
          parts.push(
            graduationOfferComponent(
              "grad_groceries",
              "groceries",
              "Keep Grocery List on My Kitchen?",
              "Check things off in the aisle anytime without scrolling back through chat.",
            ),
          );
        }
        const extra: A2UiServerEnvelope[] = [];
        if (nextMemory.graduatedModules.includes("groceries")) {
          extra.push(encodeUpdateMyKitchenData(nextMemory));
        }
        if (nextMemory.graduatedModules.includes("tonight_plan") && clearedPlan) {
          extra.push({
            version: A2UI_VERSION,
            updateDataModel: {
              surfaceId: MY_KITCHEN_SURFACE_ID,
              path: "/plan",
              value: activeCookPlanToData(clearedPlan),
            },
          });
        }
        return finalizeTurnStep(
          { ...state, memory: nextMemory },
          turnId,
          parts,
          buildDataModelForMemory(nextMemory),
          policy,
          { extraPrefixFrames: extra, markGrocerySurface: true },
        );
      }

      case "cook.moreIdeas":
      case "cook.withPantry": {
        const safe = rankRecipes(state.memory).slice(0, 3);
        const turnId = `turn_${state.nextTurnNumber}`;
        const bubble: A2UiComponentWireDef = {
          id: "bubble",
          component: "ChefBubble",
          text: `${buildSafetyAck(state.memory)}Here are ${safe.length} quick, allergen-safe options you can pull off tonight.`,
        };
        const deck = choiceDeckComponent(
          "choice_deck",
          "Pick Tonight's Action",
          state.memory.hardAllergens.length === 0
            ? "Tap one to get cooking steps"
            : `Filtered safely (${state.memory.hardAllergens.map((a) => `${ALLERGEN_LABELS[a].toLowerCase()}-free`).join(", ")})`,
          "RECIPE",
          false,
        );
        return finalizeTurnStep(
          state,
          turnId,
          [bubble, deck],
          { choices: { items: recipesToChoiceData(safe) } },
          policy,
        );
      }

      case "cook.quickBudgetMeal": {
        const safeCheap = [...rankRecipes(state.memory)].sort(
          (a, b) => a.costPerServingDollars - b.costPerServingDollars,
        )[0];
        if (!safeCheap) {
          return { nextState: state, frames: [], allergenBlocks: 0 };
        }
        return startCookPlanTurn(
          state,
          state.memory,
          safeCheap,
          `Picked your lowest-cost quick meal (~$${safeCheap.costPerServingDollars}/serv) to protect your weekly runway.`,
          policy,
        );
      }

      case "spot.pick": {
        const venueId = typeof ctx.venueId === "string" ? ctx.venueId : null;
        const venue = AllergenFirewall.filterSafeVenues(
          DINING_VENUES,
          state.memory.hardAllergens,
        ).find((v) => v.venueId === venueId);
        if (!venue) {
          return { nextState: state, frames: [], allergenBlocks: 0 };
        }
        const spot: SavedSpot = {
          venueId: venue.venueId,
          name: venue.name,
          detail: `${venue.neighborhood} • ${venue.vibeLabel}`,
          perPersonDollars: venue.avgPerPersonDollars,
        };
        const nextSpots = [
          spot,
          ...state.memory.savedSpots.filter((s) => s.venueId !== spot.venueId),
        ].slice(0, 6);
        const fact: LearnedFact = {
          id: `fact_spot_${venue.venueId}`,
          category: "Taste",
          summary: `Likes ${venue.name} (~$${venue.avgPerPersonDollars}/pp)`,
        };
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          savedSpots: nextSpots,
          learnedFacts: upsertFact(state.memory.learnedFacts, fact),
        };
        const turnId = `turn_${state.nextTurnNumber}`;
        const bubble: A2UiComponentWireDef = {
          id: "bubble",
          component: "ChefBubble",
          text: policy.suppressProactiveQuestions
            ? `Great call — ${venue.name} (~$${venue.avgPerPersonDollars}/person, ${venue.vibeLabel}). Tap below to log spend or see more spots.`
            : `Great call — ${venue.name} (~$${venue.avgPerPersonDollars}/person, ${venue.vibeLabel}). Want me to log it toward your week?`,
        };
        const replies = quickRepliesComponent("replies", [
          {
            label: `Log $${venue.avgPerPersonDollars} spend`,
            action: "chat.reply",
            payload: `Spent $${venue.avgPerPersonDollars} at ${venue.name}`,
          },
          {
            label: "Hit the Spot",
            action: "chat.reply",
            payload: "Hit the Spot",
          },
          {
            label: "Great Value",
            action: "chat.reply",
            payload: "Great Value",
          },
          {
            label: "Too Heavy",
            action: "chat.reply",
            payload: "Too Heavy",
          },
          {
            label: "Add to Rotation",
            action: "chat.reply",
            payload: "Add to Rotation",
          },
        ]);
        const parts: A2UiComponentWireDef[] = [bubble, replies];
        if (
          !nextMemory.graduatedModules.includes("dining_spots") &&
          !nextMemory.declinedOffers.includes("dining_spots")
        ) {
          parts.push(
            graduationOfferComponent(
              "grad_spots",
              "dining_spots",
              "Keep Saved Spots on My Kitchen?",
              "Hold onto neighborhood favorites you've actually vetted together.",
            ),
          );
        }
        const extra = nextMemory.graduatedModules.includes("dining_spots")
          ? [encodeUpdateMyKitchenData(nextMemory)]
          : [];
        return finalizeTurnStep(
          { ...state, memory: nextMemory },
          turnId,
          parts,
          buildDataModelForMemory(nextMemory),
          policy,
          { extraPrefixFrames: extra },
        );
      }

      case "spot.veto": {
        const venueId = typeof ctx.venueId === "string" ? ctx.venueId : null;
        if (!venueId) return { nextState: state, frames: [], allergenBlocks: 0 };
        const rawReason =
          typeof ctx.reason === "string" ? ctx.reason : "NOT_IN_MOOD";
        const reason: VetoReason =
          rawReason === "TOO_PRICEY" ||
          rawReason === "TOO_NOISY" ||
          rawReason === "NOT_IN_MOOD"
            ? rawReason
            : "NOT_IN_MOOD";
        const vetoedVenue = DINING_VENUES.find((v) => v.venueId === venueId);

        let preferQuiet = state.memory.preferQuietSpots;
        let newCap = state.memory.diningPriceCapDollars;
        let factText = `Passed on ${vetoedVenue?.cuisine ?? "that spot"} tonight`;

        if (reason === "TOO_NOISY") {
          preferQuiet = true;
          factText = "Prefers calmer, quieter dining spots";
        } else if (reason === "TOO_PRICEY") {
          newCap = Math.max(18, (vetoedVenue?.avgPerPersonDollars ?? 30) - 4);
          factText = `Keeps casual spots under $${newCap}/pp`;
        }

        const baseAxes = state.memory.takeoutAxes ?? createDefaultTakeoutAxes();
        const nextAxes = applyTakeoutRejectionReason(
          baseAxes,
          reason === "TOO_PRICEY"
            ? "TOO_FAR"
            : reason === "TOO_NOISY"
              ? "TOO_HEAVY_TONIGHT"
              : "NOT_IN_MOOD",
        );
        const topPriorities = getTopTakeoutPriorities(nextAxes, 2).join(" · ");
        const nextVetoIds = Array.from(
          new Set([...state.memory.vetoedVenueIds, venueId]),
        );
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          vetoedVenueIds: nextVetoIds,
          preferQuietSpots: preferQuiet,
          diningPriceCapDollars: newCap,
          takeoutAxes: nextAxes,
          learnedFacts: upsertFact(state.memory.learnedFacts, {
            id: `fact_veto_${reason}`,
            category: "Preference",
            summary: factText,
          }),
        };
        const updatedSpots = rankVenues(nextMemory).slice(0, 3);
        const turnId = `turn_${state.nextTurnNumber}`;
        const mirror = buildHabitMirrorInsight(
          getTrustStage(nextMemory.userTurnCount),
          nextAxes,
          nextVetoIds.length,
        );
        const mirrorSuffix = mirror ? ` ${mirror.observation} ${mirror.suggestedAlternative}` : "";
        const bubble: A2UiComponentWireDef = {
          id: "bubble",
          component: "ChefBubble",
          text: `Noted (${VETO_REASON_LABELS[reason].toLowerCase()}). Skipping ${vetoedVenue?.name ?? "that spot"} and recalibrating toward ${topPriorities}.${mirrorSuffix}`,
          learnedCaption: `Remembered: ${factText}`,
        };
        const deck = choiceDeckComponent(
          "choice_deck",
          "Updated Spots for You",
          updatedSpots.length === 0
            ? "No spots matched that exact filter — widen price or cook tonight"
            : "Adjusted from your feedback",
          "DINING",
          true,
        );
        return finalizeTurnStep(
          { ...state, memory: nextMemory },
          turnId,
          [bubble, deck],
          { choices: { items: venuesToChoiceData(updatedSpots) } },
          policy,
        );
      }

      case "spot.logSpend": {
        const dollars =
          typeof ctx.dollars === "number" ? Math.trunc(ctx.dollars) : null;
        if (!dollars || dollars <= 0) {
          return { nextState: state, frames: [], allergenBlocks: 0 };
        }
        const name = typeof ctx.name === "string" && ctx.name.trim() ? ctx.name.trim() : "Dining out";
        return this.handleUserMessage(state, `Spent $${dollars} at ${name}`, policy);
      }

      case "notes.save": {
        const noteId =
          typeof ctx.noteId === "string" && ctx.noteId.trim()
            ? ctx.noteId.trim()
            : typeof ctx.id === "string" && ctx.id.trim()
              ? ctx.id.trim()
              : null;
        const fallback = noteId ? state.pendingNotesById[noteId] : undefined;
        const title =
          typeof ctx.title === "string" && ctx.title.trim()
            ? ctx.title.trim()
            : fallback?.title ?? null;
        if (!noteId || !title) {
          return { nextState: state, frames: [], allergenBlocks: 0 };
        }
        const category =
          typeof ctx.category === "string" && ctx.category.trim()
            ? ctx.category.trim()
            : fallback?.category ?? "Technique";
        const summary =
          typeof ctx.summary === "string" ? ctx.summary : fallback?.summary ?? "";
        const bullets = Array.isArray(ctx.bullets)
          ? ctx.bullets.filter((b): b is string => typeof b === "string" && b.trim().length > 0).slice(0, 5)
          : fallback?.bullets ?? [];

        const note: ChefNote = { id: noteId, title, category, summary, bullets };
        const nextNotes = [
          note,
          ...state.memory.culinaryNotes.filter((n) => n.id !== note.id),
        ].slice(0, 25);

        const nextMemory: RelationshipMemory = {
          ...state.memory,
          culinaryNotes: nextNotes,
        };

        const frames: A2UiServerEnvelope[] = [
          {
            version: A2UI_VERSION,
            updateDataModel: {
              surfaceId: targetSurfaceId,
              path: "/note/saved",
              value: true,
            },
          },
          {
            version: A2UI_VERSION,
            updateDataModel: {
              surfaceId: targetSurfaceId,
              path: `/notes/savedById/${note.id}`,
              value: true,
            },
          },
        ];

        let nextTurnComponents = state.turnComponents;
        if (nextMemory.graduatedModules.includes("chef_notes")) {
          frames.push(...encodeUpdateMyKitchenFrames(nextMemory));
        } else if (
          nextMemory.userTurnCount >= 2 &&
          !nextMemory.declinedOffers.includes("chef_notes") &&
          !policy.suppressUnsolicitedGraduations &&
          (nextMemory.lastGraduationTurn == null ||
            nextMemory.userTurnCount - nextMemory.lastGraduationTurn >=
              policy.graduationCooldownTurns)
        ) {
          const existingComps = [...(state.turnComponents[targetSurfaceId] ?? [])];
          if (
            existingComps.length > 0 &&
            !existingComps.some((c) => c.id === "grad_chef_notes")
          ) {
            const gradCard = graduationOfferComponent(
              "grad_chef_notes",
              "chef_notes",
              "Keep Chef's Notes on My Kitchen?",
              "Keep saved kitchen techniques and science notes handy anytime.",
            );
            const nonRoot = existingComps.filter((c) => c.id !== "root");
            const nextRoot: A2UiComponentWireDef = {
              id: "root",
              component: "ColumnShell",
              children: [...nonRoot.map((c) => c.id), gradCard.id],
            };
            frames.push({
              version: A2UI_VERSION,
              updateComponents: {
                surfaceId: targetSurfaceId,
                components: [nextRoot, gradCard],
              },
            });
            nextTurnComponents = {
              ...state.turnComponents,
              [targetSurfaceId]: [nextRoot, ...nonRoot, gradCard],
            };
          }
        }

        const inspection = AllergenFirewall.inspectWireFrames(
          frames,
          nextMemory.hardAllergens,
        );
        if (!inspection.safe) {
          return { nextState: state, frames: [], allergenBlocks: 1 };
        }

        return {
          nextState: {
            ...state,
            memory: nextMemory,
            turnComponents: nextTurnComponents,
          },
          frames,
          allergenBlocks: 0,
        };
      }

      case "notes.remove": {
        const noteId =
          typeof ctx.noteId === "string" && ctx.noteId.trim()
            ? ctx.noteId.trim()
            : typeof ctx.id === "string" && ctx.id.trim()
              ? ctx.id.trim()
              : null;
        if (!noteId) return { nextState: state, frames: [], allergenBlocks: 0 };

        const nextNotes = state.memory.culinaryNotes.filter((n) => n.id !== noteId);
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          culinaryNotes: nextNotes,
        };

        const frames: A2UiServerEnvelope[] = [];
        if (nextMemory.graduatedModules.includes("chef_notes")) {
          frames.push(...encodeUpdateMyKitchenFrames(nextMemory));
        }
        if (state.latestNoteTurnSurfaceId) {
          frames.push(
            {
              version: A2UI_VERSION,
              updateDataModel: {
                surfaceId: state.latestNoteTurnSurfaceId,
                path: "/note/saved",
                value: false,
              },
            },
            {
              version: A2UI_VERSION,
              updateDataModel: {
                surfaceId: state.latestNoteTurnSurfaceId,
                path: `/notes/savedById/${noteId}`,
                value: false,
              },
            },
          );
        }
        return {
          nextState: { ...state, memory: nextMemory },
          frames,
          allergenBlocks: 0,
        };
      }

      case "surface.graduate": {
        const mod = normalizeKitchenModuleId(ctx.moduleId);
        if (!mod) return { nextState: state, frames: [], allergenBlocks: 0 };
        const nextGraduated = state.memory.graduatedModules.includes(mod)
          ? state.memory.graduatedModules
          : [...state.memory.graduatedModules, mod];
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          graduatedModules: nextGraduated,
          declinedOffers: state.memory.declinedOffers.filter((m) => m !== mod),
        };
        const frames: A2UiServerEnvelope[] = [
          {
            version: A2UI_VERSION,
            updateDataModel: {
              surfaceId: targetSurfaceId,
              path: `/graduate/${mod}/accepted`,
              value: true,
            },
          },
          ...encodeUpdateMyKitchenFrames(nextMemory),
        ];
        return {
          nextState: { ...state, memory: nextMemory },
          frames,
          allergenBlocks: 0,
        };
      }

      case "surface.declineGraduate": {
        const mod = normalizeKitchenModuleId(ctx.moduleId);
        if (!mod) return { nextState: state, frames: [], allergenBlocks: 0 };
        const nextDeclined = state.memory.declinedOffers.includes(mod)
          ? state.memory.declinedOffers
          : [...state.memory.declinedOffers, mod];
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          declinedOffers: nextDeclined,
        };

        const existingComps = state.turnComponents[targetSurfaceId] ?? [];
        const remaining = existingComps.filter(
          (c) => !(c.component === "GraduationOfferCard" && c.moduleId === mod),
        );
        const nonRoot = remaining.filter((c) => c.id !== "root");
        const existingRoot = remaining.find((c) => c.id === "root");
        if (!existingRoot) {
          return {
            nextState: { ...state, memory: nextMemory },
            frames: [],
            allergenBlocks: 0,
          };
        }
        const nextRoot: A2UiComponentWireDef = {
          ...existingRoot,
          children: nonRoot.map((c) => c.id),
        };
        const updatedComps = [nextRoot, ...nonRoot];
        const updateEnvelope: UpdateComponentsEnvelope = {
          version: A2UI_VERSION,
          updateComponents: {
            surfaceId: targetSurfaceId,
            components: updatedComps,
          },
        };
        return {
          nextState: {
            ...state,
            memory: nextMemory,
            turnComponents: {
              ...state.turnComponents,
              [targetSurfaceId]: updatedComps,
            },
          },
          frames: [updateEnvelope],
          allergenBlocks: 0,
        };
      }

      case "kitchen.removeModule": {
        const mod = normalizeKitchenModuleId(ctx.moduleId);
        if (!mod) return { nextState: state, frames: [], allergenBlocks: 0 };
        const nextMemory: RelationshipMemory = {
          ...state.memory,
          graduatedModules: state.memory.graduatedModules.filter((m) => m !== mod),
        };
        return {
          nextState: { ...state, memory: nextMemory },
          frames: encodeUpdateMyKitchenFrames(nextMemory),
          allergenBlocks: 0,
        };
      }

      case "nav.openChef": {
        return { nextState: state, frames: [], allergenBlocks: 0 };
      }

      default:
        return { nextState: state, frames: [], allergenBlocks: 0 };
    }
  },

  forgetFact(
    state: ChefEngineState,
    factId: string,
  ): ChefEngineStepResult {
    const fact = state.memory.learnedFacts.find((f) => f.id === factId);
    if (!fact) {
      return { nextState: state, frames: [], allergenBlocks: 0 };
    }

    let askedTopics = [...state.memory.askedTopics];
    let nextMemory: RelationshipMemory = {
      ...state.memory,
      learnedFacts: state.memory.learnedFacts.filter((f) => f.id !== factId),
    };

    if (fact.allergen) {
      nextMemory = {
        ...nextMemory,
        hardAllergens: nextMemory.hardAllergens.filter((a) => a !== fact.allergen),
      };
      if (nextMemory.hardAllergens.length === 0) {
        askedTopics = askedTopics.filter((t) => t !== "allergens");
      }
    }
    if (fact.ingredientKey) {
      nextMemory = {
        ...nextMemory,
        knownIngredients: nextMemory.knownIngredients.filter(
          (p) => p.id !== `ing_${fact.ingredientKey}`,
        ),
      };
      if (nextMemory.knownIngredients.length === 0) {
        askedTopics = askedTopics.filter((t) => t !== "pantry");
      }
    }
    if (fact.clearsBudget) {
      nextMemory = { ...nextMemory, weeklyBudgetDollars: null };
      askedTopics = askedTopics.filter((t) => t !== "budget");
    }
    if (fact.clearsHousehold) {
      nextMemory = { ...nextMemory, householdNote: null };
      askedTopics = askedTopics.filter((t) => t !== "household");
    }
    if (fact.clearsFocus) {
      nextMemory = { ...nextMemory, focusStyle: null };
    }
    if (fact.id === "fact_rhythm") {
      askedTopics = askedTopics.filter((t) => t !== "cooking_rhythm");
    }
    if (fact.id === "fact_dining_cap") {
      nextMemory = { ...nextMemory, diningPriceCapDollars: null };
      askedTopics = askedTopics.filter((t) => t !== "dining_vibe");
    }

    nextMemory = { ...nextMemory, askedTopics };

    const frames =
      nextMemory.graduatedModules.length > 0
        ? encodeUpdateMyKitchenFrames(nextMemory)
        : [];
    return {
      nextState: { ...state, memory: nextMemory },
      frames,
      allergenBlocks: 0,
    };
  },

  buildMyKitchenFrames(memory: RelationshipMemory): A2UiServerEnvelope[] {
    return encodeUpdateMyKitchenFrames(memory);
  },
};
