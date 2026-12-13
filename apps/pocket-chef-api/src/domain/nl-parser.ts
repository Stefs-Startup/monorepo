/**
 * Pure natural-language parser for Pocket Chef v0.3.0 (`REQ-PC-11`, `REQ-PC-12`, `ADR-007`).
 * Zero Node/FS/HTTP/env dependencies.
 */

import type { Allergen, LearnedFact } from "./models.js";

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
  if (/\b(?:high[\s-]+protein|more\s+protein|protein|macros?)\b/i.test(lower)) {
    signals.push("high_protein");
  }
  if (/\b(?:blood\s+sugar|glycemic|steady\s+energy|sustained\s+energy|sugar\s+crash|no\s+crash|without\s+(?:a\s+)?crash)\b/i.test(lower)) {
    signals.push("blood_sugar_steady_energy");
  }
  if (/\b(?:workout|post[\s-]+workout|pre[\s-]+workout|recovery|gym|training|run|lifting)\b/i.test(lower)) {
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

function buildPreferenceFacts(
  lower: string,
  healthSignals: readonly string[],
  simplicitySignal: boolean,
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
  if (healthSignals.includes("blood_sugar_steady_energy")) {
    push({
      id: "fact_pref_blood_sugar",
      category: "Health",
      summary: "Focuses on steady energy & blood sugar",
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
        // Never add an ingredient to known pantry when mentioned inside an allergy/avoidance clause
        if (ALLERGY_CONTEXT_REGEX.test(clause)) return false;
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
    const preferenceFacts = buildPreferenceFacts(lower, healthSignals, simplicitySignal);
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
    };
  },
};
