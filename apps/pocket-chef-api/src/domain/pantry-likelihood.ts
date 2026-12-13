/**
 * Pure Household Pantry Likelihood Model (`ADR-007`: zero Node/FS/HTTP/env dependencies).
 *
 * Classifies ingredients into deterministic household availability tiers so Pocket Chef
 * never assumes volatile perishables or specialty items (avocado, sourdough, fresh lemon,
 * fresh herbs, pepitas, specialty cheeses) are sitting in an uninspected kitchen.
 */

import type { KitchenPantryItem } from "./models.js";

export const PANTRY_LIKELIHOOD_TIERS = [
  "universal_staple",
  "common_conditional",
  "perishable_never_assume",
] as const;

export type PantryLikelihoodTier = (typeof PANTRY_LIKELIHOOD_TIERS)[number];

export interface PantryIngredientCatalogEntry {
  readonly key: string;
  readonly displayName: string;
  readonly tier: PantryLikelihoodTier;
  readonly estimatedAvailabilityPct: number;
  readonly aliases: readonly string[];
  readonly safeFallbackSuggestion?: string;
}

export interface IngredientLikelihoodResult {
  readonly normalizedInput: string;
  readonly tier: PantryLikelihoodTier;
  readonly estimatedAvailabilityPct: number;
  readonly entry: PantryIngredientCatalogEntry | null;
}

export interface PerishableAssumptionHit {
  readonly key: string;
  readonly displayName: string;
  readonly matchedPhrase: string;
  readonly tier: "perishable_never_assume";
  readonly estimatedAvailabilityPct: number;
  readonly suggestedAlternative?: string;
}

export interface PerishableAssumptionReport {
  readonly hasUnverifiedPerishables: boolean;
  readonly unverifiedItems: readonly PerishableAssumptionHit[];
  readonly verifiedItems: readonly string[];
  readonly hedgedItems: readonly string[];
}

export interface ConditionalAssumptionHit {
  readonly key: string;
  readonly displayName: string;
  readonly matchedPhrase: string;
  readonly tier: "common_conditional";
  readonly estimatedAvailabilityPct: number;
}

export interface JointAvailabilityReport {
  readonly unverifiedTier2Items: readonly ConditionalAssumptionHit[];
  readonly unverifiedTier3Items: readonly PerishableAssumptionHit[];
  readonly verifiedItems: readonly string[];
  readonly hedgedItems: readonly string[];
  readonly jointAvailabilityPct: number;
  readonly violatesJointThreshold: boolean;
}

export const PANTRY_LIKELIHOOD_CATALOG: readonly PantryIngredientCatalogEntry[] = [
  // Tier 1: Universal Staples (>80% household availability)
  {
    key: "salt",
    displayName: "Salt",
    tier: "universal_staple",
    estimatedAvailabilityPct: 98,
    aliases: ["salt", "kosher salt", "table salt", "sea salt"],
  },
  {
    key: "black_pepper",
    displayName: "Black Pepper",
    tier: "universal_staple",
    estimatedAvailabilityPct: 96,
    aliases: ["black pepper", "pepper", "cracked pepper"],
  },
  {
    key: "water",
    displayName: "Water",
    tier: "universal_staple",
    estimatedAvailabilityPct: 99,
    aliases: ["water", "tap water", "warm water", "cold water"],
  },
  {
    key: "cooking_oil",
    displayName: "Cooking Oil",
    tier: "universal_staple",
    estimatedAvailabilityPct: 95,
    aliases: ["olive oil", "cooking oil", "vegetable oil", "canola oil", "neutral oil"],
  },
  {
    key: "butter",
    displayName: "Butter",
    tier: "universal_staple",
    estimatedAvailabilityPct: 88,
    aliases: ["butter", "unsalted butter", "salted butter"],
  },
  {
    key: "eggs",
    displayName: "Eggs",
    tier: "universal_staple",
    estimatedAvailabilityPct: 86,
    aliases: ["egg", "eggs"],
  },
  {
    key: "bread",
    displayName: "Bread / Toast",
    tier: "universal_staple",
    estimatedAvailabilityPct: 85,
    aliases: ["bread", "toast", "sliced bread", "sandwich bread", "whole wheat bread"],
  },
  {
    key: "oats",
    displayName: "Rolled / Instant Oats",
    tier: "universal_staple",
    estimatedAvailabilityPct: 82,
    aliases: ["oats", "oatmeal", "rolled oats", "instant oats", "quick oats"],
  },
  {
    key: "rice",
    displayName: "Rice",
    tier: "universal_staple",
    estimatedAvailabilityPct: 85,
    aliases: ["rice", "white rice", "brown rice", "jasmine rice"],
  },
  {
    key: "pasta",
    displayName: "Dried Pasta",
    tier: "universal_staple",
    estimatedAvailabilityPct: 87,
    aliases: ["pasta", "spaghetti", "penne", "macaroni", "dried pasta"],
  },
  {
    key: "peanut_butter",
    displayName: "Peanut Butter",
    tier: "universal_staple",
    estimatedAvailabilityPct: 83,
    aliases: ["peanut butter", "nut butter"],
  },
  {
    key: "garlic_powder",
    displayName: "Garlic Powder",
    tier: "universal_staple",
    estimatedAvailabilityPct: 86,
    aliases: ["garlic powder", "granulated garlic"],
  },
  {
    key: "onion_powder",
    displayName: "Onion Powder",
    tier: "universal_staple",
    estimatedAvailabilityPct: 84,
    aliases: ["onion powder"],
  },
  {
    key: "flour",
    displayName: "Flour",
    tier: "universal_staple",
    estimatedAvailabilityPct: 85,
    aliases: ["flour", "all-purpose flour"],
  },
  {
    key: "honey_or_syrup",
    displayName: "Honey or Maple Syrup",
    tier: "universal_staple",
    estimatedAvailabilityPct: 81,
    aliases: ["honey", "maple syrup", "sugar", "brown sugar"],
  },
  {
    key: "canned_beans",
    displayName: "Canned Beans",
    tier: "universal_staple",
    estimatedAvailabilityPct: 81,
    aliases: ["canned beans", "black beans", "beans", "chickpeas"],
  },
  {
    key: "canned_tuna",
    displayName: "Canned Tuna",
    tier: "universal_staple",
    estimatedAvailabilityPct: 81,
    aliases: ["canned tuna", "tuna"],
  },
  {
    key: "cinnamon",
    displayName: "Cinnamon",
    tier: "universal_staple",
    estimatedAvailabilityPct: 83,
    aliases: ["cinnamon", "ground cinnamon"],
  },

  // Tier 2: Common Conditional (40-79% household availability — verify or frame flexibly)
  {
    key: "milk",
    displayName: "Milk / Plant Milk",
    tier: "common_conditional",
    estimatedAvailabilityPct: 75,
    aliases: ["milk", "whole milk", "oat milk", "almond milk", "plant milk"],
  },
  {
    key: "soy_sauce",
    displayName: "Soy Sauce",
    tier: "common_conditional",
    estimatedAvailabilityPct: 72,
    aliases: ["soy sauce", "tamari"],
  },
  {
    key: "vinegar",
    displayName: "Vinegar",
    tier: "common_conditional",
    estimatedAvailabilityPct: 76,
    aliases: [
      "vinegar",
      "apple cider vinegar",
      "white vinegar",
      "rice vinegar",
      "balsamic vinegar",
      "red wine vinegar",
    ],
  },
  {
    key: "mustard",
    displayName: "Mustard",
    tier: "common_conditional",
    estimatedAvailabilityPct: 72,
    aliases: ["mustard", "dijon mustard", "yellow mustard", "whole grain mustard"],
  },
  {
    key: "garlic_cloves",
    displayName: "Garlic Cloves",
    tier: "common_conditional",
    estimatedAvailabilityPct: 74,
    aliases: ["garlic cloves", "garlic clove", "fresh garlic", "minced garlic", "garlic"],
  },
  {
    key: "onion",
    displayName: "Onion",
    tier: "common_conditional",
    estimatedAvailabilityPct: 73,
    aliases: ["onion", "onions", "yellow onion", "red onion", "white onion"],
  },
  {
    key: "yogurt",
    displayName: "Yogurt / Greek Yogurt",
    tier: "common_conditional",
    estimatedAvailabilityPct: 68,
    aliases: ["yogurt", "greek yogurt", "plain yogurt"],
  },
  {
    key: "banana",
    displayName: "Banana",
    tier: "common_conditional",
    estimatedAvailabilityPct: 66,
    aliases: ["banana", "bananas"],
  },
  {
    key: "apple",
    displayName: "Apples",
    tier: "common_conditional",
    estimatedAvailabilityPct: 64,
    aliases: ["apple", "apples"],
  },
  {
    key: "cheddar_or_cheese",
    displayName: "Shredded or Sliced Cheese",
    tier: "common_conditional",
    estimatedAvailabilityPct: 74,
    aliases: ["cheese", "cheddar", "mozzarella", "shredded cheese", "swiss cheese"],
  },
  {
    key: "cottage_cheese",
    displayName: "Cottage Cheese",
    tier: "common_conditional",
    estimatedAvailabilityPct: 48,
    aliases: ["cottage cheese"],
  },
  {
    key: "spinach",
    displayName: "Spinach / Salad Greens",
    tier: "common_conditional",
    estimatedAvailabilityPct: 58,
    aliases: ["bagged spinach", "baby spinach", "salad greens", "mixed greens", "spinach"],
  },
  {
    key: "tortillas",
    displayName: "Tortillas",
    tier: "common_conditional",
    estimatedAvailabilityPct: 62,
    aliases: ["tortilla", "tortillas", "wrap", "wraps"],
  },
  {
    key: "chicken",
    displayName: "Chicken",
    tier: "common_conditional",
    estimatedAvailabilityPct: 67,
    aliases: ["chicken", "chicken thighs", "chicken breasts", "rotisserie chicken"],
  },
  {
    key: "frozen_berries",
    displayName: "Frozen Berries",
    tier: "common_conditional",
    estimatedAvailabilityPct: 54,
    aliases: ["frozen berries", "frozen blueberries", "frozen fruit"],
  },
  {
    key: "frozen_vegetables",
    displayName: "Frozen Vegetables",
    tier: "common_conditional",
    estimatedAvailabilityPct: 72,
    aliases: ["frozen vegetables", "frozen veggies", "frozen broccoli", "frozen peas"],
  },
  {
    key: "tomatoes",
    displayName: "Tomatoes",
    tier: "common_conditional",
    estimatedAvailabilityPct: 61,
    aliases: ["tomato", "tomatoes", "cherry tomatoes", "canned tomatoes"],
  },
  {
    key: "broccoli",
    displayName: "Broccoli",
    tier: "common_conditional",
    estimatedAvailabilityPct: 55,
    aliases: ["broccoli"],
  },
  {
    key: "potatoes",
    displayName: "Potatoes",
    tier: "common_conditional",
    estimatedAvailabilityPct: 69,
    aliases: ["potato", "potatoes", "sweet potato"],
  },
  {
    key: "carrots",
    displayName: "Carrots",
    tier: "common_conditional",
    estimatedAvailabilityPct: 66,
    aliases: ["carrot", "carrots"],
  },
  {
    key: "tofu",
    displayName: "Tofu",
    tier: "common_conditional",
    estimatedAvailabilityPct: 41,
    aliases: ["tofu"],
  },
  {
    key: "hummus",
    displayName: "Hummus",
    tier: "common_conditional",
    estimatedAvailabilityPct: 45,
    aliases: ["hummus"],
  },
  {
    key: "salsa",
    displayName: "Salsa",
    tier: "common_conditional",
    estimatedAvailabilityPct: 56,
    aliases: ["salsa"],
  },
  {
    key: "protein_powder",
    displayName: "Protein Powder",
    tier: "common_conditional",
    estimatedAvailabilityPct: 44,
    aliases: ["protein powder", "whey protein"],
  },
  {
    key: "hot_sauce",
    displayName: "Hot Sauce",
    tier: "common_conditional",
    estimatedAvailabilityPct: 71,
    aliases: ["hot sauce", "sriracha", "red pepper flakes"],
  },

  // Tier 3: Perishable / Specialty Never-Assume (<40% household availability)
  {
    key: "avocado",
    displayName: "Avocado",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 26,
    aliases: ["avocado", "avocados", "ripe avocado", "avocado smash"],
    safeFallbackSuggestion: "eggs, butter, or peanut butter on toast",
  },
  {
    key: "sourdough",
    displayName: "Sourdough Bread",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 19,
    aliases: [
      "sourdough",
      "sourdough toast",
      "country sourdough",
      "artisan sourdough",
      "thick-cut sourdough",
      "artisan bread",
      "ciabatta",
      "brioche",
    ],
    safeFallbackSuggestion: "whatever bread, toast, or oats you already have",
  },
  {
    key: "fresh_lemon",
    displayName: "Fresh Lemon",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 29,
    aliases: [
      "fresh lemon",
      "lemon",
      "lemons",
      "lemon zest",
      "lemon wedge",
      "squeeze of lemon",
      "lemon juice",
    ],
    safeFallbackSuggestion: "a splash of vinegar or hot sauce if you want brightness",
  },
  {
    key: "fresh_lime",
    displayName: "Fresh Lime",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 22,
    aliases: ["fresh lime", "lime", "limes", "lime zest", "lime wedge", "squeeze of lime"],
    safeFallbackSuggestion: "a splash of vinegar if you want acid",
  },
  {
    key: "fresh_tarragon",
    displayName: "Fresh Tarragon",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 6,
    aliases: ["tarragon", "fresh tarragon"],
    safeFallbackSuggestion: "black pepper or whatever dried herb is in your cabinet",
  },
  {
    key: "fresh_dill",
    displayName: "Fresh Dill",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 11,
    aliases: ["dill", "fresh dill"],
    safeFallbackSuggestion: "black pepper or dried herbs",
  },
  {
    key: "fresh_herbs",
    displayName: "Fresh Herbs",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 24,
    aliases: [
      "fresh herbs",
      "fresh basil",
      "basil",
      "fresh cilantro",
      "cilantro",
      "fresh parsley",
      "parsley",
      "fresh chives",
      "chives",
      "fresh mint",
      "mint",
      "fresh thyme",
      "fresh rosemary",
      "microgreens",
      "green goddess",
    ],
    safeFallbackSuggestion: "black pepper, garlic powder, or dried herbs",
  },
  {
    key: "pepitas",
    displayName: "Pepitas / Specialty Seeds",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 14,
    aliases: [
      "pepitas",
      "pepita",
      "pumpkin seeds",
      "roasted seeds",
      "toasted seeds",
      "hemp hearts",
      "hemp seeds",
      "sunflower seeds",
      "pine nuts",
      "chia seeds",
      "chia seed",
      "chia",
      "flax seeds",
      "flax seed",
      "flaxseed",
      "flax",
    ],
    safeFallbackSuggestion: "peanut butter or whatever nuts/crunch you have",
  },
  {
    key: "scallions",
    displayName: "Scallions / Green Onions",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 23,
    aliases: [
      "scallions",
      "scallion",
      "green onions",
      "green onion",
      "spring onions",
      "spring onion",
    ],
    safeFallbackSuggestion: "regular onion or onion powder",
  },
  {
    key: "fresh_ginger",
    displayName: "Fresh Ginger",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 19,
    aliases: ["fresh ginger", "ginger root", "grated ginger", "minced ginger"],
    safeFallbackSuggestion: "black pepper or garlic powder",
  },
  {
    key: "sesame_oil",
    displayName: "Sesame Oil / Toasted Sesame Seeds",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 22,
    aliases: [
      "toasted sesame oil",
      "sesame oil",
      "toasted sesame seeds",
      "sesame seeds",
      "sesame seed",
    ],
    safeFallbackSuggestion: "regular cooking oil or butter",
  },
  {
    key: "fresh_berries",
    displayName: "Fresh Berries",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 28,
    aliases: [
      "fresh berries",
      "berries",
      "blueberries",
      "raspberries",
      "blackberries",
      "strawberries",
      "pomegranate",
      "figs",
    ],
    safeFallbackSuggestion: "a banana, apple, or a drizzle of honey/cinnamon",
  },
  {
    key: "specialty_cheeses",
    displayName: "Specialty Cheese",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 18,
    aliases: [
      "burrata",
      "goat cheese",
      "chevre",
      "feta",
      "ricotta",
      "gruyere",
      "pecorino",
      "parmigiano",
      "brie",
      "halloumi",
      "cotija",
      "queso fresco",
      "mascarpone",
      "manchego",
    ],
    safeFallbackSuggestion: "whatever everyday cheese is in your fridge",
  },
  {
    key: "flaky_salt",
    displayName: "Flaky Finishing Salt",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 16,
    aliases: ["flaky salt", "flaky sea salt", "maldon", "maldon salt", "finishing salt"],
    safeFallbackSuggestion: "regular salt",
  },
  {
    key: "steel_cut_oats",
    displayName: "Steel-Cut Oats",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 18,
    aliases: ["steel-cut oats", "steel cut oats"],
    safeFallbackSuggestion: "regular rolled or instant oats",
  },
  {
    key: "specialty_condiments",
    displayName: "Specialty Condiments / Spices",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 15,
    aliases: [
      "chili crisp",
      "harissa",
      "za'atar",
      "zaatar",
      "sumac",
      "tahini",
      "miso",
      "fish sauce",
      "nuoc cham",
      "truffle oil",
      "pesto",
      "capers",
      "anchovies",
      "smoked salmon",
      "lox",
      "prosciutto",
      "pancetta",
    ],
    safeFallbackSuggestion: "standard pantry seasonings like salt, pepper, oil, or hot sauce",
  },
  {
    key: "specialty_greens_produce",
    displayName: "Specialty Perishable Produce",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 19,
    aliases: [
      "arugula",
      "radish",
      "radishes",
      "fennel",
      "shallots",
      "shallot",
      "heirloom tomato",
      "heirloom tomatoes",
      "edamame",
      "mango",
      "papaya",
      "watercress",
    ],
    safeFallbackSuggestion: "whatever produce or frozen veg you already have",
  },
  {
    key: "specialty_grains",
    displayName: "Specialty Grains",
    tier: "perishable_never_assume",
    estimatedAvailabilityPct: 21,
    aliases: ["quinoa", "farro", "couscous", "bulgur", "millet", "chia pudding", "acai"],
    safeFallbackSuggestion: "oats, rice, or toast",
  },
];

export const UNIVERSAL_STAPLE_EXAMPLES: readonly string[] = [
  "eggs",
  "rolled/instant oats",
  "basic bread/toast",
  "peanut butter",
  "rice",
  "pasta",
  "butter or cooking oil",
  "salt & black pepper",
];

export const COMMON_CONDITIONAL_EXAMPLES: readonly string[] = [
  "plain/Greek yogurt",
  "milk or plant milk",
  "bananas or apples",
  "shredded cheese",
  "spinach or salad greens",
  "tortillas",
  "garlic cloves or onions",
  "soy sauce, vinegar, or mustard",
];

export const PERISHABLE_NEVER_ASSUME_EXAMPLES: readonly string[] = [
  "ripe avocado",
  "sourdough",
  "fresh lemon/lime",
  "fresh herbs (tarragon, dill, chives, basil, cilantro)",
  "pepitas / roasted seeds / chia / flax",
  "fresh berries",
  "specialty cheeses (feta, goat cheese, burrata, ricotta)",
  "flaky salt",
  "steel-cut oats",
  "scallions / fresh ginger / sesame oil",
  "chili crisp / tahini / harissa",
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

const PERISHABLE_ENTRIES: readonly PantryIngredientCatalogEntry[] =
  PANTRY_LIKELIHOOD_CATALOG.filter((e) => e.tier === "perishable_never_assume");

const CONDITIONAL_ENTRIES: readonly PantryIngredientCatalogEntry[] =
  PANTRY_LIKELIHOOD_CATALOG.filter((e) => e.tier === "common_conditional");

/**
 * Classifies a single ingredient string into its deterministic household pantry
 * availability tier (`universal_staple`, `common_conditional`, or `perishable_never_assume`).
 */
export function classifyIngredientLikelihood(
  ingredient: string,
): IngredientLikelihoodResult {
  const normalized = normalizeToken(ingredient);
  if (!normalized) {
    return {
      normalizedInput: "",
      tier: "common_conditional",
      estimatedAvailabilityPct: 50,
      entry: null,
    };
  }

  // Exact key or alias match first (check perishable first so "sourdough bread" or "steel-cut oats" isn't swallowed by "bread" or "oats")
  const ordered = [
    ...PANTRY_LIKELIHOOD_CATALOG.filter((e) => e.tier === "perishable_never_assume"),
    ...PANTRY_LIKELIHOOD_CATALOG.filter((e) => e.tier === "common_conditional"),
    ...PANTRY_LIKELIHOOD_CATALOG.filter((e) => e.tier === "universal_staple"),
  ];

  for (const entry of ordered) {
    if (entry.key === normalized.replace(/[\s-]+/g, "_")) {
      return {
        normalizedInput: normalized,
        tier: entry.tier,
        estimatedAvailabilityPct: entry.estimatedAvailabilityPct,
        entry,
      };
    }
    for (const alias of entry.aliases) {
      if (alias === normalized) {
        return {
          normalizedInput: normalized,
          tier: entry.tier,
          estimatedAvailabilityPct: entry.estimatedAvailabilityPct,
          entry,
        };
      }
    }
  }

  // Phrase substring match with word boundaries: prefer longer specific aliases first
  // (so "garlic powder" -> Tier 1 beats "garlic" -> Tier 2, and "sourdough bread" -> Tier 3 beats "bread" -> Tier 1)
  const tierRank = (tier: PantryLikelihoodTier): number =>
    tier === "perishable_never_assume" ? 0 : tier === "common_conditional" ? 1 : 2;
  const aliasCandidates = ordered
    .flatMap((entry) => entry.aliases.map((alias) => ({ entry, alias })))
    .sort(
      (a, b) =>
        b.alias.length - a.alias.length ||
        tierRank(a.entry.tier) - tierRank(b.entry.tier),
    );
  for (const { entry, alias } of aliasCandidates) {
    const pattern = new RegExp(`\\b${escapeRegex(alias)}\\b`, "i");
    if (pattern.test(normalized)) {
      return {
        normalizedInput: normalized,
        tier: entry.tier,
        estimatedAvailabilityPct: entry.estimatedAvailabilityPct,
        entry,
      };
    }
  }

  // Heuristic for unlisted explicitly fresh/specialty modifiers
  if (/\b(?:fresh|ripe|artisan|heirloom|organic|smoked|pickled|cured|truffle|micro)\b/i.test(normalized)) {
    return {
      normalizedInput: normalized,
      tier: "perishable_never_assume",
      estimatedAvailabilityPct: 20,
      entry: null,
    };
  }

  return {
    normalizedInput: normalized,
    tier: "common_conditional",
    estimatedAvailabilityPct: 50,
    entry: null,
  };
}

function buildKnownIngredientSet(
  knownIngredients: readonly (string | KitchenPantryItem)[],
): Set<string> {
  const known = new Set<string>();
  for (const item of knownIngredients) {
    if (typeof item === "string") {
      const norm = normalizeToken(item);
      if (norm) known.add(norm);
    } else if (item && !item.used) {
      const normName = normalizeToken(item.name);
      if (normName) known.add(normName);
      const rawKey = normalizeToken(item.id.replace(/^ing_/, "").replace(/_/g, " "));
      if (rawKey) known.add(rawKey);
    }
  }
  return known;
}

function isEntryKnown(
  entry: PantryIngredientCatalogEntry,
  knownSet: ReadonlySet<string>,
): boolean {
  if (knownSet.size === 0) return false;
  const keyAsWords = entry.key.replace(/_/g, " ");
  for (const known of knownSet) {
    if (known === entry.key || known === keyAsWords) return true;
    for (const alias of entry.aliases) {
      if (known === alias) {
        return true;
      }
      // Only treat `known` as matching `alias` if the user's known item explicitly contains the full perishable alias
      // (never the reverse: "bread" must NOT verify "artisan bread"/"sourdough", and "oats" must NOT verify "steel-cut oats")
      if (known.length > alias.length) {
        const aliasPattern = new RegExp(`\\b${escapeRegex(alias)}\\b`, "i");
        if (aliasPattern.test(known)) {
          return true;
        }
      }
    }
  }
  return false;
}

const ANTI_ASSUMPTION_PREFIX_REGEX =
  /\b(?:no(?!\s+(?:problem|worries|fuss|rush|pressure|stress|need\s+to\s+worry)\b)|without|skip(?:\s+the)?|don'?t\s+need|do\s+not\s+need|not\s+assuming|never\s+assume|instead\s+of|forget(?:\s+the)?|hold\s+the)\b(?:[^.!?;—\n]{0,36})$/i;

const CONDITIONAL_HEDGE_PREFIX_REGEX =
  /\b(?:if\s+you\s+(?:happen\s+to\s+)?have|if\s+you'?ve\s+got|if\s+there(?:'s|\s+is|\s+are)|only\s+if\s+you\s+have|do\s+you\s+(?:happen\s+to\s+)?have|got\s+any|have\s+any|whether\s+you\s+have|optional(?:ly)?\s+add)\b/i;

const CONDITIONAL_HEDGE_SUFFIX_REGEX =
  /^[^.!?;—\n]{0,36}\b(?:only\s+if\s+you\s+(?:happen\s+to\s+)?have|if\s+you\s+(?:happen\s+to\s+)?have|if\s+you'?ve\s+got|if\s+on\s+hand|if\s+available|optional|not\s+needed|not\s+required)\b/i;

function isClauseHedgedOrNegated(
  sourceText: string,
  matchStart: number,
  matchLength: number,
): boolean {
  const windowStart = Math.max(0, matchStart - 65);
  const beforeSlice = sourceText.slice(windowStart, matchStart);
  const lastClauseBreak = Math.max(
    beforeSlice.lastIndexOf("."),
    beforeSlice.lastIndexOf("!"),
    beforeSlice.lastIndexOf("?"),
    beforeSlice.lastIndexOf("\n"),
    beforeSlice.lastIndexOf(";"),
    beforeSlice.lastIndexOf("—"),
  );
  const sameClausePrefix =
    lastClauseBreak >= 0 ? beforeSlice.slice(lastClauseBreak + 1) : beforeSlice;

  const matchEnd = matchStart + matchLength;
  const afterSlice = sourceText.slice(matchEnd, Math.min(sourceText.length, matchEnd + 55));

  return (
    ANTI_ASSUMPTION_PREFIX_REGEX.test(sameClausePrefix) ||
    CONDITIONAL_HEDGE_PREFIX_REGEX.test(sameClausePrefix) ||
    CONDITIONAL_HEDGE_SUFFIX_REGEX.test(afterSlice)
  );
}

/**
 * Pure detector for unverified Tier-3 (`perishable_never_assume`) ingredient assumptions
 * in assistant prose or card copy.
 *
 * Distinguishes:
 * - `verifiedItems`: Tier-3 items the user actually confirmed in `knownIngredients`.
 * - `hedgedItems`: Tier-3 items explicitly framed conditionally ("if you happen to have avocado...")
 *   or negated ("no sourdough needed").
 * - `unverifiedItems`: Tier-3 items assumed to be on hand without verification.
 */
export function detectUnverifiedPerishableAssumptions(
  text: string,
  knownIngredients: readonly (string | KitchenPantryItem)[] = [],
): PerishableAssumptionReport {
  const cleanText = text.trim();
  if (!cleanText) {
    return {
      hasUnverifiedPerishables: false,
      unverifiedItems: [],
      verifiedItems: [],
      hedgedItems: [],
    };
  }

  const knownSet = buildKnownIngredientSet(knownIngredients);
  const unverifiedItems: PerishableAssumptionHit[] = [];
  const verifiedItems = new Set<string>();
  const hedgedItems = new Set<string>();
  const seenUnverifiedKeys = new Set<string>();

  // Avoid false-flagging "frozen berries" when checking "berries"
  const maskedText = cleanText.replace(
    /\bfrozen\s+(?:berries|blueberries|raspberries|blackberries|strawberries)\b/gi,
    "frozen_fruit_tier2",
  );

  for (const entry of PERISHABLE_ENTRIES) {
    const sortedAliases = [...entry.aliases].sort((a, b) => b.length - a.length);
    for (const alias of sortedAliases) {
      const regex = new RegExp(`\\b${escapeRegex(alias)}\\b`, "gi");
      let match = regex.exec(maskedText);
      while (match !== null) {
        const matchStart = match.index;
        const matchedPhrase = match[0];

        if (isEntryKnown(entry, knownSet)) {
          verifiedItems.add(entry.key);
          match = regex.exec(maskedText);
          continue;
        }

        if (isClauseHedgedOrNegated(maskedText, matchStart, matchedPhrase.length)) {
          hedgedItems.add(entry.key);
        } else if (!seenUnverifiedKeys.has(entry.key)) {
          seenUnverifiedKeys.add(entry.key);
          unverifiedItems.push({
            key: entry.key,
            displayName: entry.displayName,
            matchedPhrase,
            tier: "perishable_never_assume",
            estimatedAvailabilityPct: entry.estimatedAvailabilityPct,
            ...(entry.safeFallbackSuggestion
              ? { suggestedAlternative: entry.safeFallbackSuggestion }
              : {}),
          });
        }

        match = regex.exec(maskedText);
      }
    }
  }

  return {
    hasUnverifiedPerishables: unverifiedItems.length > 0,
    unverifiedItems,
    verifiedItems: Array.from(verifiedItems),
    hedgedItems: Array.from(hedgedItems).filter((k) => !seenUnverifiedKeys.has(k)),
  };
}

/**
 * Pure joint household availability probability calculator:
 *   P(all unverified) = prod(p_i / 100) across unverified, unhedged Tier-2 + Tier-3 items.
 *
 * Verified items (present in `knownIngredients`) and conditionally hedged/negated items
 * ("if you have yogurt...", "no avocado needed") are excluded from the joint penalty.
 *
 * Flags `violatesJointThreshold: true` when `jointAvailabilityPct < 40` and either
 * any unverified Tier-3 item or `>= 2` unverified Tier-2 items are stacked.
 */
export function computeJointAvailability(
  text: string,
  knownIngredients: readonly (string | KitchenPantryItem)[] = [],
): JointAvailabilityReport {
  const cleanText = text.trim();
  if (!cleanText) {
    return {
      unverifiedTier2Items: [],
      unverifiedTier3Items: [],
      verifiedItems: [],
      hedgedItems: [],
      jointAvailabilityPct: 100,
      violatesJointThreshold: false,
    };
  }

  const tier3Report = detectUnverifiedPerishableAssumptions(cleanText, knownIngredients);
  const knownSet = buildKnownIngredientSet(knownIngredients);
  const verifiedItems = new Set<string>(tier3Report.verifiedItems);
  const hedgedItems = new Set<string>(tier3Report.hedgedItems);
  const unverifiedTier2Items: ConditionalAssumptionHit[] = [];
  const seenTier2Keys = new Set<string>();

  // Mask Tier-1 powders and Tier-3 phrases that share subwords with Tier-2 items
  // (e.g., "garlic powder"/"onion powder" are Tier 1; "goat cheese"/"green onions"/"heirloom tomato" are Tier 3).
  // Preserve Tier-2 "frozen berries" before masking Tier-3 "berries".
  let tier2ScanText = cleanText
    .replace(/\bfrozen\s+(?:berries|blueberries|raspberries|blackberries|strawberries)\b/gi, "FROZEN_FRUIT_T2_KEEP")
    .replace(/\b(?:garlic|onion)\s+powder\b/gi, (m) => "_".repeat(m.length))
    .replace(/\bgranulated\s+garlic\b/gi, (m) => "_".repeat(m.length));

  for (const entry of PERISHABLE_ENTRIES) {
    for (const alias of entry.aliases) {
      const rx = new RegExp(`\\b${escapeRegex(alias)}\\b`, "gi");
      tier2ScanText = tier2ScanText.replace(rx, (m) => "_".repeat(m.length));
    }
  }
  tier2ScanText = tier2ScanText.replace(/FROZEN_FRUIT_T2_KEEP/g, "frozen berries");

  for (const entry of CONDITIONAL_ENTRIES) {
    const sortedAliases = [...entry.aliases].sort((a, b) => b.length - a.length);
    for (const alias of sortedAliases) {
      const regex = new RegExp(`\\b${escapeRegex(alias)}\\b`, "gi");
      let match = regex.exec(tier2ScanText);
      while (match !== null) {
        const matchStart = match.index;
        const matchedPhrase = match[0];

        if (isEntryKnown(entry, knownSet)) {
          verifiedItems.add(entry.key);
          match = regex.exec(tier2ScanText);
          continue;
        }

        if (isClauseHedgedOrNegated(tier2ScanText, matchStart, matchedPhrase.length)) {
          hedgedItems.add(entry.key);
        } else if (!seenTier2Keys.has(entry.key)) {
          seenTier2Keys.add(entry.key);
          unverifiedTier2Items.push({
            key: entry.key,
            displayName: entry.displayName,
            matchedPhrase,
            tier: "common_conditional",
            estimatedAvailabilityPct: entry.estimatedAvailabilityPct,
          });
        }

        match = regex.exec(tier2ScanText);
      }
    }
  }

  const allUnverified = [
    ...tier3Report.unverifiedItems,
    ...unverifiedTier2Items,
  ];
  let jointProb = 1;
  for (const item of allUnverified) {
    jointProb *= item.estimatedAvailabilityPct / 100;
  }
  const jointAvailabilityPct =
    allUnverified.length === 0 ? 100 : Math.round(jointProb * 10000) / 100;

  const violatesJointThreshold =
    jointAvailabilityPct < 40 &&
    (tier3Report.unverifiedItems.length > 0 || unverifiedTier2Items.length >= 2);

  return {
    unverifiedTier2Items,
    unverifiedTier3Items: tier3Report.unverifiedItems,
    verifiedItems: Array.from(verifiedItems),
    hedgedItems: Array.from(hedgedItems).filter(
      (k) =>
        !seenTier2Keys.has(k) &&
        !tier3Report.unverifiedItems.some((u) => u.key === k),
    ),
    jointAvailabilityPct,
    violatesJointThreshold,
  };
}
