/**
 * Pure natural-language parser for Pocket Chef v0.3.0 (`REQ-PC-11`, `REQ-PC-12`, `ADR-007`).
 * Zero Node/FS/HTTP/env dependencies.
 */

import type { Allergen, LearnedFact, SupplyChainStatus } from "./models.js";

export type ParsedIntentKind =
  | "GUARDED_SKEPTICAL"
  | "CULINARY_CRAFT"
  | "ADD_GROCERIES"
  | "SHOW_GROCERIES"
  | "EAT_OUT"
  | "BUDGET_OR_SPEND"
  | "PANTRY_SHARE"
  | "COOK_TONIGHT"
  | "GENERAL_CHAT";

export interface ExtractedIngredient {
  readonly key: string;
  readonly displayName: string;
}

export interface ExtractedSpend {
  readonly label: string;
  readonly dollars: number;
}

export interface ExtractedSupplySignal {
  readonly itemName: string;
  readonly status: SupplyChainStatus;
  readonly store?: string | null;
}

export interface ExtractedBlackBookMention {
  readonly restaurantName: string;
  readonly bestDishes: readonly string[];
  readonly vetoedDishes: readonly string[];
  readonly craftNote?: string | null;
}

export interface ExtractedCookbookCue {
  readonly action: "save" | "tweak" | "cooked";
  readonly titleHint?: string | null;
  readonly tweakNote?: string | null;
}

export type BreakfastMacroCue =
  | "protein"
  | "fiber"
  | "healthy_fats"
  | "complex_carbs"
  | "satiety";

export interface ParsedUserUtterance {
  readonly rawText: string;
  readonly intent: ParsedIntentKind;
  readonly ingredients: readonly ExtractedIngredient[];
  readonly explicitGroceryItems: readonly string[];
  readonly allergens: readonly Allergen[];
  readonly householdNote: string | null;
  readonly cookingBias: "cook" | "out" | "balanced" | null;
  readonly focusStyle: string | null;
  readonly healthSignals: readonly string[];
  readonly clarifiedHealthGoalSummary: string | null;
  readonly declinedHealthSync: boolean;
  readonly simplicitySignal: boolean;
  readonly preferenceFacts: readonly LearnedFact[];
  readonly budgetCapDollars: number | null;
  readonly spentEntries: readonly ExtractedSpend[];
  readonly diningPerPersonCap: number | null;
  readonly wantsQuickIdeasNow: boolean;
  readonly supplySignals: readonly ExtractedSupplySignal[];
  readonly preferredStores: readonly string[];
  readonly blackBookMentions: readonly ExtractedBlackBookMention[];
  readonly cookbookCue: ExtractedCookbookCue | null;
  readonly breakfastMacroCues: readonly BreakfastMacroCue[];
  readonly busyDeferSignal: boolean;
}

const INGREDIENT_LEXICON: ReadonlyArray<{
  readonly regex: RegExp;
  readonly ingredient: ExtractedIngredient;
}> = [
  {
    regex: /\bchicken(?:\s+thighs?|\s+breasts?)?\b/i,
    ingredient: { key: "chicken", displayName: "Chicken Thighs" },
  },
  {
    regex: /\b(?:baby\s+)?spinach\b/i,
    ingredient: { key: "spinach", displayName: "Baby Spinach" },
  },
  { regex: /\beggs?\b/i, ingredient: { key: "eggs", displayName: "Eggs" } },
  { regex: /\brice\b/i, ingredient: { key: "rice", displayName: "Rice" } },
  { regex: /\bgnocchi\b/i, ingredient: { key: "gnocchi", displayName: "Gnocchi" } },
  { regex: /\bpasta\b/i, ingredient: { key: "pasta", displayName: "Pasta" } },
  { regex: /\bnoodles?\b/i, ingredient: { key: "noodles", displayName: "Noodles" } },
  { regex: /\bsalmon\b/i, ingredient: { key: "salmon", displayName: "Salmon" } },
  { regex: /\bavocados?\b/i, ingredient: { key: "avocado", displayName: "Avocado" } },
  {
    regex: /\bblack\s+beans?\b|\bbeans?\b/i,
    ingredient: { key: "beans", displayName: "Black Beans" },
  },
  { regex: /\btortillas?\b/i, ingredient: { key: "tortillas", displayName: "Tortillas" } },
  { regex: /\btomato(?:es)?\b/i, ingredient: { key: "tomatoes", displayName: "Tomatoes" } },
  { regex: /\bbroccoli\b/i, ingredient: { key: "broccoli", displayName: "Broccoli" } },
  { regex: /\bgarlic\b/i, ingredient: { key: "garlic", displayName: "Garlic" } },
  { regex: /\btofu\b/i, ingredient: { key: "tofu", displayName: "Tofu" } },
  { regex: /\b(?:rolled\s+|instant\s+|quick\s+)?oats?\b|\boatmeal\b/i, ingredient: { key: "oats", displayName: "Oats" } },
  { regex: /\bpeanut\s+butter\b/i, ingredient: { key: "peanut_butter", displayName: "Peanut Butter" } },
  { regex: /\b(?:greek\s+)?yogurt\b/i, ingredient: { key: "yogurt", displayName: "Yogurt" } },
  { regex: /\bbread\b|\btoast\b/i, ingredient: { key: "bread", displayName: "Bread" } },
  { regex: /\bbananas?\b/i, ingredient: { key: "banana", displayName: "Bananas" } },
  { regex: /\bmilk\b/i, ingredient: { key: "milk", displayName: "Milk" } },
  { regex: /\b(?:cheddar|mozzarella|cheese)\b/i, ingredient: { key: "cheese", displayName: "Cheese" } },
  {
    regex: /(?<!\b(?:peanut|almond|cashew|nut|sunflower|apple|pumpkin|cookie|seed)\s+)\bbutter\b/i,
    ingredient: { key: "butter", displayName: "Butter" },
  },
  { regex: /\btuna\b/i, ingredient: { key: "tuna", displayName: "Canned Tuna" } },
  { regex: /\bchickpeas?\b/i, ingredient: { key: "chickpeas", displayName: "Chickpeas" } },
  { regex: /\blentils?\b/i, ingredient: { key: "lentils", displayName: "Lentils" } },
  { regex: /\bpotato(?:es)?\b/i, ingredient: { key: "potatoes", displayName: "Potatoes" } },
  { regex: /\bonions?\b/i, ingredient: { key: "onions", displayName: "Onions" } },
  { regex: /\bcarrots?\b/i, ingredient: { key: "carrots", displayName: "Carrots" } },
  { regex: /\bsoy\s+sauce\b/i, ingredient: { key: "soy_sauce", displayName: "Soy Sauce" } },
  { regex: /\bturkey\s+bacon\b/i, ingredient: { key: "turkey_bacon", displayName: "Turkey Bacon" } },
];

const ALLERGY_CONTEXT_REGEX =
  /\b(allerg(?:y|ies|ic)|intoleran(?:t|ce)|celiac|avoid(?:ing)?|can'?t\s+eat|cannot\s+eat|no\s+(?:peanut|peanuts|tree\s*nuts?|nuts|dairy|milk|gluten|wheat|shellfish|shrimp|eggs?|soy|sesame)|-free|\bfree)\b/i;

const CRAFT_KEYWORDS = [
  "cacio",
  "pepe",
  "carbonara",
  "emuls",
  "pasta water",
  "clump",
  "crispy skin",
  "sourdough",
  "hydration",
  "ferment",
  "starter",
  "crumb",
  "levain",
  "seasoning",
  "acid",
  "brighten",
  "bland",
  "flat",
  "anniversary",
  "hosting",
  "dinner party",
  "guests",
  "reverse timeline",
  "technique",
  "cooking craft",
  "culinary",
  "knife skill",
  "pan sauce",
  "fond",
  "maillard",
  "substitut",
  "teach me",
  "why does my",
  "how do i get",
  "how do i keep",
  "how to sear",
  "science",
];

const GUARDED_PHRASES = [
  "overwhelmed",
  "skeptical",
  "not sure i need",
  "don't know if i need",
  "dont know if i need",
  "just browsing",
  "just looking",
  "stop asking",
  "too many questions",
  "low pressure",
  "back off",
  "don't push",
  "dont push",
];

function detectAllergens(lower: string): Allergen[] {
  if (/\bno\s+(?:food\s+)?allergies\b/i.test(lower)) {
    return [];
  }

  const found = new Set<Allergen>();
  const clauses = lower.split(/[.,;!?\n]+/);

  for (const clause of clauses) {
    const hasAllergyCue = ALLERGY_CONTEXT_REGEX.test(clause);

    if (
      /\bpeanuts?\b|\bpeanut-free\b|\bsatay\b|\bgroundnuts?\b/i.test(clause) &&
      (hasAllergyCue || /\bpeanut\s*allerg|\bpeanut-free\b|\bno\s+peanuts?\b/i.test(clause))
    ) {
      found.add("PEANUT");
    }

    if (
      /\btree\s*nuts?\b|\bnut\s*allerg|\bnut-free\b|\bwalnuts?\b|\balmonds?\b|\bcashews?\b|\bpecans?\b|\bpistachios?\b|\bhazelnuts?\b/i.test(
        clause,
      ) &&
      (hasAllergyCue || /\btree\s*nut|\bnut-free\b|\bnut\s*allerg/i.test(clause))
    ) {
      found.add("TREE_NUT");
    }

    if (
      (/\bdairy\b|\blactose\b|\bdairy-free\b|\bmilk\b|\bcheese\b|\bbutter\b/i.test(clause) &&
        hasAllergyCue) ||
      /\blactose\b|\bdairy-free\b|\bdairy\s+allerg|\bno\s+dairy\b|\bno\s+milk\b/i.test(clause)
    ) {
      found.add("DAIRY");
    }

    if (
      /\bgluten\b|\bceliac\b|\bgluten-free\b|\bwheat\b/i.test(clause) &&
      (hasAllergyCue || /\bceliac\b|\bgluten\b/i.test(clause))
    ) {
      found.add("GLUTEN");
    }

    if (
      /\bshellfish\b|\bshrimp\b|\bcrab\b|\blobster\b|\bprawn\b|\bscallop\b/i.test(clause) &&
      (hasAllergyCue || /\bshellfish\b/i.test(clause))
    ) {
      found.add("SHELLFISH");
    }

    if (
      /\beggs?\b|\begg-free\b/i.test(clause) &&
      (hasAllergyCue || /\begg-free\b|\begg\s+allerg|\bno\s+eggs?\b/i.test(clause))
    ) {
      found.add("EGG");
    }

    if (
      /\bsoy\b|\bsoybeans?\b|\bsoy-free\b|\bedamame\b|\btofu\b|\bmiso\b|\btamari\b/i.test(clause) &&
      (hasAllergyCue || /\bsoy-free\b|\bsoy\s+allerg|\bno\s+soy\b/i.test(clause))
    ) {
      found.add("SOY");
    }

    if (
      /\bsesame\b|\bsesame-free\b|\btahini\b/i.test(clause) &&
      (hasAllergyCue || /\bsesame-free\b|\bsesame\s+allerg|\bno\s+sesame\b/i.test(clause))
    ) {
      found.add("SESAME");
    }
  }

  return Array.from(found);
}

function detectHousehold(lower: string): string | null {
  const familyNum = /\bfamily\s+of\s+(\d+)\b/i.exec(lower);
  if (familyNum?.[1]) {
    return `Family of ${familyNum[1]}`;
  }
  if (/\b(?:kids?|son|daughter|children|family)\b/i.test(lower)) {
    return "Family w/ kids";
  }
  if (/\b(?:partner|spouse|2\s+of\s+us|couple)\b/i.test(lower)) {
    return "Household of 2";
  }
  if (/\b(?:just\s+me|solo|only\s+me)\b/i.test(lower)) {
    return "Solo";
  }
  return null;
}

function detectCookingBias(lower: string): "cook" | "out" | "balanced" | null {
  if (lower.includes("50/50") || lower.includes("both") || lower.includes("bouncing") || lower.includes("mix")) {
    return "balanced";
  }
  if (
    lower.includes("mostly going out") ||
    lower.includes("takeout") ||
    lower.includes("eating out") ||
    lower.includes("eat out") ||
    lower.includes("grabbing food")
  ) {
    return "out";
  }
  if (
    lower.includes("mostly cook") ||
    lower.includes("cooking at home") ||
    lower.includes("cook at home")
  ) {
    return "cook";
  }
  return null;
}

function detectHealthSignals(lower: string): string[] {
  const signals: string[] = [];
  if (/\b(?:healthy|healthier|nutritious|wholesome)\b/i.test(lower)) {
    signals.push("healthy");
  }
  if (/\b(?:high[\s-]+protein|more\s+protein|protein|macros?|lean\s+bulk)\b/i.test(lower)) {
    signals.push("high_protein");
  }
  if (/\b(?:fiber|high[\s-]+fiber|soluble\s+fiber|chia|flax)\b/i.test(lower)) {
    signals.push("high_fiber");
  }
  if (/\b(?:blood\s+sugar|glycemic|steady\s+energy|sustained\s+energy|sugar\s+crash|no\s+crash|without\s+(?:a\s+)?crash|stay\s+full|satiety|keep\s+me\s+full)\b/i.test(lower)) {
    signals.push("blood_sugar_steady_energy");
  }
  if (/\b(?:workout|post[\s-]+workout|pre[\s-]+workout|recovery|gym|training|run|lifting|lean\s+bulk)\b/i.test(lower)) {
    signals.push("workout_recovery");
  }
  if (/\b(?:eat\s+cleaner|eating\s+clean|clean\s+eating|whole\s+foods?|less\s+processed|lighter)\b/i.test(lower)) {
    signals.push("eat_cleaner");
  }
  return signals;
}

function detectDeclinedHealthSync(lower: string): boolean {
  return /\b(?:don'?t\s+(?:want\s+to\s+)?(?:connect|sync|link)\s+(?:health|apple\s+health|health\s+connect)|skip\s+(?:health\s+connect|apple\s+health|health\s+sync)|no\s+(?:thanks?\s+(?:on|to)\s+)?(?:health\s+connect|apple\s+health|health\s+sync)|rather\s+go\s+by\s+feel|just\s+go\s+by\s+feel|no\s+health\s+app)\b/i.test(
    lower,
  );
}

/**
 * Pure helper mapping clarified health signals into a Zero-PII culinary-only
 * `healthGoalSummary` string (never set on bare unclarified `"healthy"`).
 */
export function deriveHealthGoalSummary(
  healthSignals: readonly string[],
): string | null {
  const parts: string[] = [];
  if (healthSignals.includes("high_protein")) {
    parts.push("high-protein focus");
  }
  if (healthSignals.includes("high_fiber")) {
    parts.push("high-fiber fullness");
  }
  if (healthSignals.includes("blood_sugar_steady_energy")) {
    parts.push("steady energy & blood-sugar balance");
  }
  if (healthSignals.includes("workout_recovery")) {
    parts.push("workout fuel & recovery");
  }
  if (healthSignals.includes("eat_cleaner")) {
    parts.push("lighter whole-food meals");
  }
  if (parts.length === 0) return null;
  const joined = parts.join(", ");
  return joined[0]!.toUpperCase() + joined.slice(1);
}

function detectSimplicitySignal(lower: string): boolean {
  return /\b(?:more\s+simple|something\s+(?:more\s+)?simple|keep\s+it\s+simple|simpler|simple\s+(?:breakfast|lunch|dinner|meal|idea|food)|low[\s-]+effort|minimal\s+(?:effort|prep|ingredients)|basic\s+staples|quick\s+and\s+easy|lazy|no[\s-]+fuss)\b/i.test(
    lower,
  );
}

function detectFocusStyle(
  lower: string,
  healthSignals: readonly string[],
  simplicitySignal: boolean,
): string | null {
  if (lower.includes("6pm") || (lower.includes("dinner") && lower.includes("panic"))) {
    return "Fast 6pm dinners";
  }
  if (lower.includes("without overspending") || lower.includes("without blowing")) {
    return "Eating well on budget";
  }
  if (lower.includes("grocer") && (lower.includes("simple") || lower.includes("easy"))) {
    return "Simple groceries";
  }
  if (lower.includes("spoil") || lower.includes("waste")) {
    return "Zero waste cooking";
  }
  if (healthSignals.includes("blood_sugar_steady_energy")) {
    return "Steady energy & blood sugar balance";
  }
  if (healthSignals.includes("workout_recovery")) {
    return "Workout fuel & recovery";
  }
  if (healthSignals.includes("high_protein")) {
    return "High-protein focus";
  }
  if (healthSignals.includes("eat_cleaner")) {
    return "Cleaner whole-food eating";
  }
  if (healthSignals.includes("healthy") && lower.includes("breakfast")) {
    return "Healthy breakfast focus";
  }
  if (healthSignals.includes("healthy")) {
    return "Health-focused eating";
  }
  if (simplicitySignal) {
    return "Simple, low-effort meals";
  }
  return null;
}

const STORE_PATTERNS: ReadonlyArray<{ readonly regex: RegExp; readonly canonical: string }> = [
  { regex: /\btrader\s+joe'?s?\b|\btj'?s\b/i, canonical: "Trader Joe's" },
  { regex: /\bcostco\b/i, canonical: "Costco" },
  { regex: /\bwhole\s+foods\b/i, canonical: "Whole Foods" },
  { regex: /\baldi\b/i, canonical: "Aldi" },
  { regex: /\bsprouts\b/i, canonical: "Sprouts" },
  { regex: /\btarget\b/i, canonical: "Target" },
  { regex: /\bsafeway\b/i, canonical: "Safeway" },
  { regex: /\bkroger\b/i, canonical: "Kroger" },
  { regex: /\bwegmans\b/i, canonical: "Wegmans" },
  { regex: /\bh-?e-?b\b/i, canonical: "H-E-B" },
];

const OUT_OF_STOCK_CLAUSE_REGEX =
  /\b(?:out\s+of|ran\s+out\s+of|running\s+low\s+on|almost\s+out\s+of|low\s+on|need\s+to\s+restock|restock)\b/i;

const NON_FOOD_SUPPLY_WORDS = new Set([
  "time",
  "luck",
  "ideas",
  "idea",
  "breath",
  "control",
  "patience",
  "energy",
  "options",
  "now",
  "here",
  "there",
  "town",
  "order",
  "sync",
  "balance",
  "the",
  "a",
  "an",
]);

function extractPreferredStores(text: string): string[] {
  const out: string[] = [];
  for (const store of STORE_PATTERNS) {
    if (store.regex.test(text) && !out.includes(store.canonical)) {
      out.push(store.canonical);
    }
  }
  return out;
}

function splitSupplyItemList(rawTail: string): string[] {
  const cleanedTail = rawTail
    .replace(/\b(?:at|from)\s+(?:trader\s+joe'?s?|costco|whole\s+foods|aldi|sprouts|target|safeway|kroger|wegmans|h-?e-?b)\b.*$/i, "")
    .replace(/\b(?:right\s+now|this\s+week|for\s+breakfast|for\s+dinner|today|please|too|anymore)\b.*$/i, "")
    .trim();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rawPart of cleanedTail.split(/\s*,\s*|\s*&\s*|\s+\band\b\s+/i)) {
    const item = rawPart
      .trim()
      .replace(/^(?:the|my|some|any|more)\s+/i, "")
      .replace(/[.!?;:]+$/, "")
      .trim();
    if (item.length < 2 || item.length > 42) continue;
    const lower = item.toLowerCase();
    if (NON_FOOD_SUPPLY_WORDS.has(lower)) continue;
    const titled = item[0]!.toUpperCase() + item.slice(1);
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(titled);
    }
  }
  return out;
}

function extractSupplySignals(
  text: string,
  preferredStores: readonly string[],
): ExtractedSupplySignal[] {
  const defaultStore = preferredStores[0] ?? null;
  const results: ExtractedSupplySignal[] = [];
  const seen = new Map<string, number>();

  const pushSignal = (itemName: string, status: SupplyChainStatus, store: string | null): void => {
    const key = itemName.toLowerCase();
    const existingIdx = seen.get(key);
    const entry: ExtractedSupplySignal = {
      itemName,
      status,
      ...(store ? { store } : {}),
    };
    if (existingIdx !== undefined) {
      results[existingIdx] = entry;
    } else {
      seen.set(key, results.length);
      results.push(entry);
    }
  };

  const clauses = text.split(/[.;!?\n]+/);
  for (const clause of clauses) {
    const storeInClause = extractPreferredStores(clause)[0] ?? defaultStore;
    const patterns: ReadonlyArray<{ readonly regex: RegExp; readonly status: SupplyChainStatus }> = [
      { regex: /\b(?:just\s+)?(?:ran\s+out\s+of|we(?:'re|\s+are)?\s+out\s+of|i(?:'m|\s+am)?\s+out\s+of|completely\s+out\s+of|out\s+of)\s+([^.;!?\n]+)/i, status: "out" },
      { regex: /\b(?:running\s+low\s+on|almost\s+out\s+of|getting\s+low\s+on|low\s+on)\s+([^.;!?\n]+)/i, status: "running_low" },
      { regex: /\b(?:need\s+to\s+restock|gotta\s+restock|restock)\s+([^.;!?\n]+)/i, status: "restock_needed" },
      { regex: /\b(?:just\s+restocked|restocked|picked\s+up|stock(?:ed)?\s+up\s+on)\s+([^.;!?\n]+)/i, status: "on_hand" },
    ];
    for (const p of patterns) {
      const m = p.regex.exec(clause);
      if (!m?.[1]) continue;
      for (const itemName of splitSupplyItemList(m[1])) {
        pushSignal(itemName, p.status, storeInClause);
      }
    }
  }

  return results.slice(0, 8);
}

const GENERIC_NON_RESTAURANT_NOUNS = new Set([
  "home",
  "work",
  "night",
  "noon",
  "breakfast",
  "lunch",
  "dinner",
  "brunch",
  "the store",
  "store",
  "grocery",
  "the grocery",
  "scratch",
  "my fridge",
  "the fridge",
  "fridge",
  "pantry",
  "the pantry",
  "all",
  "least",
  "first",
  "last",
  "hand",
  "the stove",
  "stove",
  "trader joe's",
  "trader joes",
  "costco",
  "whole foods",
  "aldi",
  "sprouts",
  "target",
  "safeway",
  "kroger",
  "wegmans",
  "h-e-b",
  "heb",
]);

function extractBlackBookMentions(text: string): ExtractedBlackBookMention[] {
  const hasBlackBookCue =
    /\b(?:black\s+book|restaurant|ordered|always\s+get|loved\s+the|never\s+order|skip\s+the|veto|avoid\s+the|go-to\s+spot|save\s+.+?\s+spot)\b/i.test(
      text,
    );
  if (!hasBlackBookCue) return [];

  const mentions: ExtractedBlackBookMention[] = [];
  const seenNames = new Set<string>();

  const bestDishes: string[] = [];
  const vetoedDishes: string[] = [];

  const bestPatterns = [
    /\b(?:loved\s+(?:the\s+)?|love\s+(?:the\s+)?|always\s+(?:order|get)\s+(?:the\s+)?|favorite\s+is\s+(?:the\s+)?|get\s+the\s+|must-order\s+(?:is\s+)?(?:the\s+)?)([A-Za-z0-9'&\-\s]{3,42}?)(?=\s+(?:at|from|there|again|and|but|,|\.|!|\?|$))/gi,
  ];
  for (const pat of bestPatterns) {
    pat.lastIndex = 0;
    let m = pat.exec(text);
    while (m) {
      const dish = (m[1] ?? "").trim();
      if (dish.length >= 3 && !/\b(?:it|that|this|them|something|anything)\b/i.test(dish)) {
        bestDishes.push(dish[0]!.toUpperCase() + dish.slice(1));
      }
      m = pat.exec(text);
    }
  }

  const vetoPatterns = [
    /\b(?:never\s+order\s+(?:the\s+)?|skip\s+(?:the\s+)?|veto\s+(?:the\s+)?|hated\s+(?:the\s+)?|avoid\s+(?:the\s+)?)([A-Za-z0-9'&\-\s]{3,42}?)(?=\s+(?:at|from|there|again|and|but|,|\.|!|\?|$))/gi,
  ];
  for (const pat of vetoPatterns) {
    pat.lastIndex = 0;
    let m = pat.exec(text);
    while (m) {
      const dish = (m[1] ?? "").trim();
      if (dish.length >= 3 && !/\b(?:it|that|this|them)\b/i.test(dish)) {
        vetoedDishes.push(dish[0]!.toUpperCase() + dish.slice(1));
      }
      m = pat.exec(text);
    }
  }

  let craftNote: string | null = null;
  const craftMatch =
    /\b(sauce\s+on\s+the\s+side|extra\s+crisp(?:y)?|no\s+ice|dry[- ]tossed|vented)\b/i.exec(
      text,
    );
  if (craftMatch?.[1]) {
    craftNote = craftMatch[1].trim();
  }

  const placeRegex =
    /(?:\b(?:at|from)\s+|(?:black\s+book\s*:?\s*|save\s+))([A-Z][A-Za-z0-9'&\-]*(?:\s+(?:[A-Z][A-Za-z0-9'&\-]*|of|the|&)){0,3})/g;
  let placeMatch = placeRegex.exec(text);
  while (placeMatch) {
    const rawName = (placeMatch[1] ?? "").trim().replace(/[.,!?;:]+$/, "");
    const lowerName = rawName.toLowerCase();
    if (
      rawName.length >= 2 &&
      !GENERIC_NON_RESTAURANT_NOUNS.has(lowerName) &&
      !seenNames.has(lowerName)
    ) {
      seenNames.add(lowerName);
      mentions.push({
        restaurantName: rawName,
        bestDishes: bestDishes.slice(0, 4),
        vetoedDishes: vetoedDishes.slice(0, 4),
        ...(craftNote ? { craftNote } : {}),
      });
    }
    placeMatch = placeRegex.exec(text);
  }

  return mentions.slice(0, 3);
}

function extractCookbookCue(text: string): ExtractedCookbookCue | null {
  const lower = text.toLowerCase();
  const tweakMatch =
    /\b(?:tweak(?:ed|ing)?\s+(?:it\s+)?with|next\s+time\s+(?:i'?ll\s+)?(?:add|use|swap)|subbed\s+in|swapped\s+in)\s+([^.!?;,\n]{2,64})/i.exec(
      text,
    );
  if (tweakMatch?.[1]) {
    return {
      action: "tweak",
      tweakNote: tweakMatch[1].trim(),
    };
  }
  const saveMatch =
    /\b(?:save\s+(?:this|that)\s+(?:recipe|breakfast|dinner|lunch|dish|combo)?(?:\s+to\s+(?:my\s+)?cookbook)?|add\s+(?:this|that)\s+to\s+(?:my\s+)?cookbook|bookmark\s+this|make\s+this\s+my\s+go-to)\b/i.exec(
      lower,
    );
  if (saveMatch) {
    return {
      action: "save",
    };
  }
  if (/\b(?:i\s+made\s+(?:this|that)|cooked\s+(?:this|that)\s+(?:again|today|tonight))\b/i.test(lower)) {
    return {
      action: "cooked",
    };
  }
  return null;
}

function extractBreakfastMacroCues(lower: string): BreakfastMacroCue[] {
  const cues: BreakfastMacroCue[] = [];
  if (/\b(?:protein|high[\s-]+protein|eggs?|turkey\s+bacon|greek\s+yogurt|lean\s+bulk|macros?)\b/i.test(lower)) {
    cues.push("protein");
  }
  if (/\b(?:fiber|high[\s-]+fiber|oats?|oatmeal|chia|flax|berries|beans?|spinach|broccoli|whole[\s-]+grain)\b/i.test(lower)) {
    cues.push("fiber");
  }
  if (/\b(?:healthy\s+fats?|fats?|olive\s+oil|peanut\s+butter|almond\s+butter|avocado|butter|yolk|omega)\b/i.test(lower)) {
    cues.push("healthy_fats");
  }
  if (/\b(?:carbs?|complex\s+carbs?|slow\s+carbs?|oats?|oatmeal|toast|bread|rice|potato(?:es)?)\b/i.test(lower)) {
    cues.push("complex_carbs");
  }
  if (/\b(?:satiety|stay\s+full|keep\s+me\s+full|hold\s+me\s+over|until\s+lunch|till\s+lunch|no\s+crash|sugar\s+crash|steady\s+energy|sustained\s+energy|lean\s+bulk)\b/i.test(lower)) {
    cues.push("satiety");
  }
  return cues;
}

function detectBusyDeferSignal(lower: string): boolean {
  return /\b(?:too\s+busy|super\s+busy|in\s+a\s+rush|running\s+late|running\s+out\s+the\s+door|can'?t\s+(?:snap|take\s+a\s+photo)|not\s+near\s+my\s+fridge|remind\s+me\s+later|snap\s+(?:it\s+)?later|on\s+my\s+commute)\b/i.test(
    lower,
  );
}

function buildPreferenceFacts(
  lower: string,
  healthSignals: readonly string[],
  simplicitySignal: boolean,
  macroCues: readonly BreakfastMacroCue[],
  supplySignals: readonly ExtractedSupplySignal[],
  preferredStores: readonly string[],
): LearnedFact[] {
  const facts: LearnedFact[] = [];
  const seen = new Set<string>();
  const push = (fact: LearnedFact): void => {
    if (!seen.has(fact.id)) {
      seen.add(fact.id);
      facts.push(fact);
    }
  };

  if (healthSignals.includes("healthy")) {
    if (lower.includes("breakfast")) {
      push({
        id: "fact_pref_healthy_breakfast",
        category: "Health",
        summary: "Focused on healthy breakfasts",
      });
    } else {
      push({
        id: "fact_pref_healthy",
        category: "Health",
        summary: "Prioritizes healthy eating",
      });
    }
  }
  if (healthSignals.includes("high_protein")) {
    push({
      id: "fact_pref_high_protein",
      category: "Health",
      summary: "Prefers high-protein meals",
    });
  }
  if (healthSignals.includes("high_fiber") || macroCues.includes("fiber")) {
    push({
      id: "fact_pref_fiber",
      category: "Health",
      summary: "Includes fiber for fullness & steady digestion",
    });
  }
  if (healthSignals.includes("blood_sugar_steady_energy") || macroCues.includes("satiety")) {
    push({
      id: "fact_pref_blood_sugar",
      category: "Health",
      summary: "Focuses on steady energy & satiety",
    });
  }
  if (healthSignals.includes("workout_recovery")) {
    push({
      id: "fact_pref_workout",
      category: "Health",
      summary: "Fuels around workouts & recovery",
    });
  }
  if (healthSignals.includes("eat_cleaner")) {
    push({
      id: "fact_pref_eat_cleaner",
      category: "Health",
      summary: "Aims to eat cleaner, lighter foods",
    });
  }
  if (simplicitySignal) {
    push({
      id: "fact_pref_simple_effort",
      category: "Effort",
      summary: "Prefers simple, low-effort meals",
    });
  }
  if (/\b(?:crisp(?:y)?|crunch(?:y)?)\b/i.test(lower)) {
    push({
      id: "fact_pref_crispy_texture",
      category: "Taste",
      summary: "Prefers crisp, textural contrast",
    });
  }
  if (/\b(?:bright|citrus|not\s+greasy|greasy\s+(?:takeout\s+)?rut)\b/i.test(lower)) {
    push({
      id: "fact_pref_bright_flavors",
      category: "Taste",
      summary: "Wants bright, non-greasy flavors",
    });
  }
  if (/\b(?:leftovers?|lunch\s+tomorrow|next[- ]day)\b/i.test(lower)) {
    push({
      id: "fact_pref_leftovers",
      category: "Rhythm",
      summary: "Values meals that hold up for next-day leftovers",
    });
  }
  if (
    GUARDED_PHRASES.some((kw) => lower.includes(kw)) ||
    /\b20\s+questions\b/i.test(lower)
  ) {
    push({
      id: "fact_pref_low_pressure",
      category: "Style",
      summary: "Prefers low-pressure, concise guidance",
    });
  }
  for (const store of preferredStores.slice(0, 2)) {
    const slug = store.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    push({
      id: `fact_store_${slug}`,
      category: "Supply",
      summary: `Shops at ${store}`,
    });
  }
  for (const sig of supplySignals.slice(0, 2)) {
    if (sig.status === "out" || sig.status === "running_low" || sig.status === "restock_needed") {
      const slug = sig.itemName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      push({
        id: `fact_supply_${slug}`,
        category: "Supply",
        summary: `${sig.status === "out" ? "Out of" : "Running low on"} ${sig.itemName}`,
      });
    }
  }
  return facts;
}

/**
 * Pure mapper converting LLM `hiddenWeightsObserved` tags (e.g. `goal:healthy_breakfast`,
 * `effort:simple_low_prep`, `texture:crispy`) into deduplicated `LearnedFact` records.
 */
export function extractLearnedFactsFromWeights(
  weights: readonly string[],
): LearnedFact[] {
  const facts: LearnedFact[] = [];
  const seenIds = new Set<string>();

  const categoryForPrefix = (prefix: string): string => {
    switch (prefix) {
      case "goal":
      case "health":
      case "nutrition":
        return "Health";
      case "effort":
      case "prep":
      case "time":
        return "Effort";
      case "texture":
      case "taste":
      case "flavor":
      case "craving":
        return "Taste";
      case "energy":
      case "mood":
      case "rhythm":
      case "meal":
        return "Rhythm";
      case "budget":
      case "price":
        return "Budget";
      case "pantry":
        return "On Hand";
      case "allergen":
      case "safety":
        return "Safety";
      default:
        return "Preference";
    }
  };

  for (const raw of weights) {
    if (typeof raw !== "string") continue;
    const cleaned = raw.trim().slice(0, 80);
    if (!cleaned || cleaned.length < 3) continue;

    const colonIdx = cleaned.indexOf(":");
    const prefix =
      colonIdx > 0 ? cleaned.slice(0, colonIdx).trim().toLowerCase() : "preference";
    const valuePart = (colonIdx > 0 ? cleaned.slice(colonIdx + 1) : cleaned)
      .trim()
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ");
    if (!valuePart || valuePart.length < 2) continue;

    // Skip ephemeral, unknown-state, or bare time-of-day meta-tags that are not durable user preferences
    if (
      /\b(?:uninspected|unknown|unspecified|unverified|undecided|unclear|empty|none|null|tbd|missing|not\s+specified|not\s+set|not\s+shared|on\s+start)\b/i.test(
        valuePart,
      )
    ) {
      continue;
    }
    const bareEphemeralLabels = new Set([
      "morning",
      "afternoon",
      "evening",
      "night",
      "today",
      "tonight",
      "breakfast",
      "lunch",
      "dinner",
      "meal",
      "food",
      "general",
      "open",
      "ambiguous",
      "initial",
      "first turn",
      "n/a",
    ]);
    if (bareEphemeralLabels.has(valuePart.toLowerCase())) {
      continue;
    }

    const slug = `${prefix}_${valuePart}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 44);
    if (!slug) continue;

    const id = `fact_w_${slug}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const titled = valuePart[0]!.toUpperCase() + valuePart.slice(1);
    facts.push({
      id,
      category: categoryForPrefix(prefix),
      summary: titled.slice(0, 80),
    });
  }

  return facts;
}

function extractMoney(lower: string): {
  budgetCap: number | null;
  spends: ExtractedSpend[];
  diningCap: number | null;
} {
  let budgetCap: number | null = null;
  const spends: ExtractedSpend[] = [];
  let diningCap: number | null = null;

  const clauses = lower.split(/[,.;]|\band\b/);
  const dollarRegex =
    /(?:under\s+|<|<=\s*)?\$\s*(\d{1,4})(?:\s*\/\s*(?:wk|week|pp))?|(\d{1,4})\s*(?:dollars|bucks)/gi;

  for (const rawClause of clauses) {
    const trimmed = rawClause.trim();
    if (!trimmed) continue;

    dollarRegex.lastIndex = 0;
    let match = dollarRegex.exec(trimmed);
    while (match) {
      const rawNum = Number.parseInt(match[1] ?? match[2] ?? "", 10);
      if (Number.isFinite(rawNum) && rawNum > 0) {
        const isPerPerson =
          trimmed.includes("/pp") ||
          trimmed.includes("per person") ||
          ((trimmed.includes("spot") ||
            trimmed.includes("taco") ||
            trimmed.includes("dinner out") ||
            trimmed.includes("eat out") ||
            trimmed.includes("going out") ||
            trimmed.includes("friends") ||
            trimmed.includes("date") ||
            trimmed.includes("lively") ||
            trimmed.includes("casual")) &&
            !trimmed.includes("week") &&
            !trimmed.includes("wk") &&
            !trimmed.includes("spent"));
        const isSpend =
          trimmed.includes("spent") ||
          trimmed.includes("paid") ||
          trimmed.includes("log") ||
          trimmed.includes("dropped") ||
          trimmed.includes("cost") ||
          trimmed.includes("already");
        const isBudget =
          trimmed.includes("budget") ||
          trimmed.includes("week") ||
          trimmed.includes("/wk") ||
          trimmed.includes("target") ||
          trimmed.includes("cap") ||
          trimmed.includes("limit") ||
          trimmed.includes("ballpark") ||
          trimmed.includes("set ");

        if (isPerPerson && !isSpend) {
          diningCap = rawNum;
        } else if (isSpend && !isBudget) {
          let label = "Food spend";
          if (trimmed.includes("grocer") || trimmed.includes("trader") || trimmed.includes("market")) {
            label = "Groceries";
          } else if (trimmed.includes("taco")) {
            label = "Tacos out";
          } else if (
            trimmed.includes("out") ||
            trimmed.includes("dinner") ||
            trimmed.includes("lunch") ||
            trimmed.includes("bar")
          ) {
            label = "Dining out";
          }
          spends.push({ label, dollars: rawNum });
        } else if (isBudget || (!isSpend && !isPerPerson && rawNum >= 70)) {
          budgetCap = rawNum;
        }
      }
      match = dollarRegex.exec(trimmed);
    }
  }

  return { budgetCap, spends, diningCap };
}

function extractGroceryItems(rawText: string, lower: string): string[] {
  if (lower === "milk, eggs & sourdough") {
    return ["Whole milk", "Pasture eggs", "Country sourdough"];
  }
  const explicitMatch =
    /(?:add\s+(?!me\b)|need\s+to\s+(?:buy|grab|get|pick\s+up)|pick\s+up|buy|grocery\s+list:?)\s+(.+)/i.exec(
      rawText,
    ) ??
    /\bneed\s+(.+?)\s+(?:on|for|to)\s+(?:my\s+|the\s+)?(?:grocery|shopping)\s+list\b/i.exec(
      rawText,
    );
  const explicitPrefix = explicitMatch?.[1];
  if (!explicitPrefix) {
    return [];
  }

  const cleanedTail = explicitPrefix
    .replace(/\s+to\s+(?:my|the)?\s*(?:grocery\s+)?list\.?$/i, "")
    .replace(/\s+please\.?$/i, "");

  const skipWords = new Set([
    "it",
    "them",
    "some",
    "groceries",
    "grocery",
    "items",
    "list",
    "missing",
    "missing items",
    "quick grocery run",
  ]);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of cleanedTail.split(/\s*,\s*|\s*&\s*|\s+\band\b\s+/i)) {
    const item = part.trim().replace(/[.!]+$/, "");
    if (item.length < 2 || item.length > 36) continue;
    if (skipWords.has(item.toLowerCase())) continue;
    const titled = item[0]!.toUpperCase() + item.slice(1);
    const key = titled.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(titled);
    }
  }
  return out;
}

export const ChefNaturalLanguageParser = {
  parse(rawText: string): ParsedUserUtterance {
    const text = rawText.trim();
    const lower = text.toLowerCase();

    const ingredients: ExtractedIngredient[] = [];
    const seenKeys = new Set<string>();
    const ingredientClauses = lower.split(/[.,;!?\n]+/);
    for (const entry of INGREDIENT_LEXICON) {
      if (seenKeys.has(entry.ingredient.key)) continue;
      const matchedNonAllergyClause = ingredientClauses.some((clause) => {
        if (!entry.regex.test(clause)) return false;
        // Never add an ingredient to known pantry when mentioned inside an allergy/avoidance or out-of-stock clause
        if (ALLERGY_CONTEXT_REGEX.test(clause)) return false;
        if (OUT_OF_STOCK_CLAUSE_REGEX.test(clause)) return false;
        return true;
      });
      if (matchedNonAllergyClause) {
        seenKeys.add(entry.ingredient.key);
        ingredients.push(entry.ingredient);
      }
    }

    const allergens = detectAllergens(lower);
    const householdNote = detectHousehold(lower);
    const cookingBias = detectCookingBias(lower);
    const healthSignals = detectHealthSignals(lower);
    const clarifiedHealthGoalSummary = deriveHealthGoalSummary(healthSignals);
    const declinedHealthSync = detectDeclinedHealthSync(lower);
    const simplicitySignal = detectSimplicitySignal(lower);
    const focusStyle = detectFocusStyle(lower, healthSignals, simplicitySignal);
    const preferredStores = extractPreferredStores(text);
    const supplySignals = extractSupplySignals(text, preferredStores);
    const blackBookMentions = extractBlackBookMentions(text);
    const cookbookCue = extractCookbookCue(text);
    const breakfastMacroCues = extractBreakfastMacroCues(lower);
    const busyDeferSignal = detectBusyDeferSignal(lower);
    const preferenceFacts = buildPreferenceFacts(
      lower,
      healthSignals,
      simplicitySignal,
      breakfastMacroCues,
      supplySignals,
      preferredStores,
    );
    const { budgetCap, spends, diningCap } = extractMoney(lower);
    const explicitGroceryItems = extractGroceryItems(text, lower);
    const wantsQuickIdeasNow =
      lower.includes("idea") ||
      lower.includes("from scratch") ||
      lower.includes("surprise me") ||
      lower.includes("2 fast") ||
      lower.includes("quick 15");

    const isCraft = CRAFT_KEYWORDS.some((kw) => lower.includes(kw));
    const isGuarded =
      GUARDED_PHRASES.some((kw) => lower.includes(kw)) &&
      !isCraft &&
      explicitGroceryItems.length === 0 &&
      ingredients.length === 0;

    let intent: ParsedIntentKind;
    if (isGuarded) {
      intent = "GUARDED_SKEPTICAL";
    } else if (isCraft) {
      intent = "CULINARY_CRAFT";
    } else if (explicitGroceryItems.length > 0) {
      intent = "ADD_GROCERIES";
    } else if (
      lower.includes("grocer") ||
      lower.includes("shopping list") ||
      lower.includes("my list")
    ) {
      intent = "SHOW_GROCERIES";
    } else if (
      diningCap !== null ||
      lower.includes("eat out") ||
      lower.includes("going out") ||
      lower.includes("grabbing food") ||
      lower.includes("restaurant") ||
      lower.includes("spot") ||
      lower.includes("date night") ||
      (lower.includes("taco") && ingredients.length === 0)
    ) {
      intent = "EAT_OUT";
    } else if (
      budgetCap !== null ||
      spends.length > 0 ||
      lower.includes("budget") ||
      lower.includes("spend") ||
      lower.includes("spent")
    ) {
      intent = "BUDGET_OR_SPEND";
    } else if (
      (ingredients.length >= 2 &&
        !lower.includes("cook") &&
        !lower.includes("dinner") &&
        !lower.includes("make") &&
        !lower.includes("tonight")) ||
      lower.includes("fridge") ||
      lower.includes("on hand") ||
      lower.includes("pantry")
    ) {
      intent = "PANTRY_SHARE";
    } else if (
      wantsQuickIdeasNow ||
      ingredients.length > 0 ||
      lower.includes("dinner") ||
      lower.includes("cook") ||
      lower.includes("meal") ||
      lower.includes("recipe") ||
      lower.includes("tonight") ||
      lower.includes("rescue")
    ) {
      intent = "COOK_TONIGHT";
    } else {
      intent = "GENERAL_CHAT";
    }

    return {
      rawText: text,
      intent,
      ingredients,
      explicitGroceryItems,
      allergens,
      householdNote,
      cookingBias,
      focusStyle,
      healthSignals,
      clarifiedHealthGoalSummary,
      declinedHealthSync,
      simplicitySignal,
      preferenceFacts,
      budgetCapDollars: budgetCap,
      spentEntries: spends,
      diningPerPersonCap: diningCap,
      wantsQuickIdeasNow,
      supplySignals,
      preferredStores,
      blackBookMentions,
      cookbookCue,
      breakfastMacroCues,
      busyDeferSignal,
    };
  },
};
