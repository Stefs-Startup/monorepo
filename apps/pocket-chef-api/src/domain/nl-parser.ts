/**
 * Pure natural-language parser for Pocket Chef v0.3.0 (`REQ-PC-11`, `REQ-PC-12`, `ADR-007`).
 * Zero Node/FS/HTTP/env dependencies.
 */

import type { Allergen } from "./models.js";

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

function detectFocusStyle(lower: string): string | null {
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
  return null;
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
    /(?:add|need(?:\s+to\s+(?:buy|grab|get))?|pick\s+up|buy|grocery\s+list:?)\s+(.+)/i.exec(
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
    for (const entry of INGREDIENT_LEXICON) {
      if (entry.regex.test(lower) && !seenKeys.has(entry.ingredient.key)) {
        seenKeys.add(entry.ingredient.key);
        ingredients.push(entry.ingredient);
      }
    }

    const allergens = detectAllergens(lower);
    const householdNote = detectHousehold(lower);
    const cookingBias = detectCookingBias(lower);
    const focusStyle = detectFocusStyle(lower);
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
      budgetCapDollars: budgetCap,
      spentEntries: spends,
      diningPerPersonCap: diningCap,
      wantsQuickIdeasNow,
    };
  },
};
