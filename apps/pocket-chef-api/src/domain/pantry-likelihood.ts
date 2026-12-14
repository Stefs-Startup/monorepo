/**
 * Pure Household Pantry Likelihood Model (`ADR-007`: zero Node/FS/HTTP/env dependencies).
 *
 * Classifies ingredients into deterministic household availability tiers so Pocket Chef
 * never assumes volatile perishables or specialty items (avocado, sourdough, fresh lemon,
 * fresh herbs, pepitas, specialty cheeses) are sitting in an uninspected kitchen.
 */

import type { Allergen, KitchenPantryItem } from "./models.js";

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

export const KITCHEN_STORAGE_ZONES = ["fridge", "pantry", "freezer"] as const;

export type KitchenStorageZone = (typeof KITCHEN_STORAGE_ZONES)[number];

export const SUPPORTED_KITCHEN_REGIONS = ["US"] as const;

export type KitchenRegionCode = (typeof SUPPORTED_KITCHEN_REGIONS)[number];

export interface PreloadedKitchenItem {
  readonly key: string;
  readonly displayName: string;
  readonly storageZone: KitchenStorageZone;
  readonly subZone: string;
  readonly tier: PantryLikelihoodTier;
  readonly likelihoodPct: number;
  readonly baseLikelihoodPct?: number;
  readonly likelihoodDelta?: number;
  readonly adjustmentReason?: string;
  readonly researchBasis: string;
  readonly allergens?: readonly Allergen[];
  readonly matchAliases?: readonly string[];
}

export interface RegionalKitchenPreload {
  readonly regionCode: KitchenRegionCode;
  readonly regionLabel: string;
  readonly researchSummary: string;
  readonly items: readonly PreloadedKitchenItem[];
  readonly filteredForAllergensCount: number;
  readonly dismissedKeys: readonly string[];
}

export const US_KITCHEN_LIKELIHOOD_PRELOAD: readonly PreloadedKitchenItem[] = [
  // Fridge: Fridge Door, Dairy & Eggs, Produce Drawer (ordered by likelihoodPct desc)
  {
    key: "ketchup",
    displayName: "Ketchup",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "universal_staple",
    likelihoodPct: 92,
    researchBasis: "YouGov / US consumer condiment surveys cite ketchup as the #1 chilled door item (>90%).",
    matchAliases: ["ketchup", "tomato ketchup"],
  },
  {
    key: "eggs",
    displayName: "Eggs",
    storageZone: "fridge",
    subZone: "Dairy & Eggs",
    tier: "universal_staple",
    likelihoodPct: 86,
    researchBasis: "USDA ERS disappearance (~280-300 eggs/yr); USDA commercial washing removes cuticle so US homes refrigerate eggs.",
    allergens: ["EGG"],
    matchAliases: ["egg", "eggs"],
  },
  {
    key: "butter",
    displayName: "Butter",
    storageZone: "fridge",
    subZone: "Dairy & Eggs",
    tier: "universal_staple",
    likelihoodPct: 84,
    researchBasis: "BLS weekly purchase staple; majority of US households refrigerate butter sticks or tubs.",
    allergens: ["DAIRY"],
    matchAliases: ["butter", "salted butter", "unsalted butter"],
  },
  {
    key: "milk",
    displayName: "Milk / Plant Milk",
    storageZone: "fridge",
    subZone: "Dairy & Eggs",
    tier: "universal_staple",
    likelihoodPct: 82,
    researchBasis: "USDA ERS / BLS weekly fluid milk & plant-milk refrigerator core staple (~80-85% of US homes).",
    allergens: ["DAIRY"],
    matchAliases: ["milk", "whole milk", "skim milk", "oat milk", "almond milk", "plant milk"],
  },
  {
    key: "cheese",
    displayName: "Cheddar / Shredded Cheese",
    storageZone: "fridge",
    subZone: "Dairy & Eggs",
    tier: "common_conditional",
    likelihoodPct: 78,
    researchBasis: "Consumer fridge audits place packaged sliced/shredded cheese in ~3 out of 4 US refrigerators.",
    allergens: ["DAIRY"],
    matchAliases: ["cheese", "cheddar", "mozzarella", "shredded cheese", "swiss cheese"],
  },
  {
    key: "mayonnaise",
    displayName: "Mayonnaise",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 76,
    researchBasis: "Core US fridge-door sandwich and dressing condiment (~75%+ penetration).",
    allergens: ["EGG"],
    matchAliases: ["mayo", "mayonnaise"],
  },
  {
    key: "salad_dressing",
    displayName: "Salad Dressing",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 76,
    researchBasis: "Bottled dressings (ranch/vinaigrette/Italian) consistently rank top-3 in US fridge-door surveys.",
    matchAliases: ["salad dressing", "ranch", "vinaigrette", "italian dressing"],
  },
  {
    key: "mustard",
    displayName: "Mustard",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 74,
    researchBasis: "Long-shelf-life US condiment staple with high cold-door persistence across grocery cycles.",
    matchAliases: ["mustard", "dijon mustard", "yellow mustard", "whole grain mustard"],
  },
  {
    key: "jam_or_jelly",
    displayName: "Jam / Jelly",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 72,
    researchBasis: "Breakfast spread staple with multi-month refrigerated shelf life.",
    matchAliases: ["jam", "jelly", "strawberry jam", "preserves"],
  },
  {
    key: "soy_sauce",
    displayName: "Soy Sauce",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 72,
    researchBasis: "High-persistence savory pantry/fridge condiment after opening.",
    allergens: ["SOY", "GLUTEN"],
    matchAliases: ["soy sauce", "tamari"],
  },
  {
    key: "hot_sauce",
    displayName: "Hot Sauce",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 70,
    researchBasis: "Durable US condiment bottle kept cold or shelf-stable for months.",
    matchAliases: ["hot sauce", "sriracha", "tabasco"],
  },
  {
    key: "apples",
    displayName: "Apples",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 65,
    researchBasis: "Top US crisper-drawer fruit with a 2-4 week cold usability window.",
    matchAliases: ["apple", "apples"],
  },
  {
    key: "yogurt",
    displayName: "Plain / Greek Yogurt",
    storageZone: "fridge",
    subZone: "Dairy & Eggs",
    tier: "common_conditional",
    likelihoodPct: 64,
    researchBasis: "High weekday breakfast penetration (~60-65%); confirm or offer swap before anchoring.",
    allergens: ["DAIRY"],
    matchAliases: ["yogurt", "greek yogurt", "plain yogurt"],
  },
  {
    key: "carrots",
    displayName: "Carrots",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 62,
    researchBasis: "High-durability US crisper vegetable (2-4 week cold shelf life).",
    matchAliases: ["carrot", "carrots"],
  },
  {
    key: "leafy_greens",
    displayName: "Spinach / Salad Greens",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 58,
    researchBasis: "Common US weekday greens (~58%), kept conditional due to 4-6 day spoilage window.",
    matchAliases: ["spinach", "baby spinach", "bagged spinach", "salad greens", "mixed greens", "leafy greens"],
  },

  // Dry Pantry
  {
    key: "salt",
    displayName: "Salt",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 98,
    researchBasis: "Near-universal US seasoning baseline across grocery panels.",
    matchAliases: ["salt", "kosher salt", "table salt", "sea salt"],
  },
  {
    key: "black_pepper",
    displayName: "Black Pepper",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 96,
    researchBasis: "Near-universal US spice-rack staple.",
    matchAliases: ["black pepper", "pepper", "cracked pepper"],
  },
  {
    key: "cooking_oil",
    displayName: "Olive / Cooking Oil",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 95,
    researchBasis: "Baseline US cooking fat alongside butter.",
    matchAliases: ["olive oil", "cooking oil", "vegetable oil", "canola oil", "neutral oil"],
  },
  {
    key: "pasta",
    displayName: "Dried Pasta",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 87,
    researchBasis: "Long-shelf-life US cupboard staple (~87% penetration).",
    allergens: ["GLUTEN"],
    matchAliases: ["pasta", "spaghetti", "penne", "macaroni", "dried pasta"],
  },
  {
    key: "garlic_powder",
    displayName: "Garlic Powder",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 86,
    researchBasis: "Top shelf-stable aromatic seasoning in US home kitchens.",
    matchAliases: ["garlic powder", "granulated garlic"],
  },
  {
    key: "bread",
    displayName: "Bread / Toast",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 85,
    researchBasis: "BLS weekly bakery purchase staple across US households.",
    allergens: ["GLUTEN"],
    matchAliases: ["bread", "toast", "sliced bread", "sandwich bread", "whole wheat bread"],
  },
  {
    key: "rice",
    displayName: "Rice",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 85,
    researchBasis: "Core shelf-stable grain across ~85% of US households.",
    matchAliases: ["rice", "white rice", "brown rice", "jasmine rice"],
  },
  {
    key: "peanut_butter",
    displayName: "Peanut Butter",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 83,
    researchBasis: "High-penetration shelf-stable US protein & breakfast staple.",
    allergens: ["PEANUT"],
    matchAliases: ["peanut butter", "nut butter"],
  },
  {
    key: "oats",
    displayName: "Rolled / Instant Oats",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 82,
    researchBasis: "Shelf-stable breakfast anchor (~82% US penetration).",
    matchAliases: ["oats", "oatmeal", "rolled oats", "instant oats", "quick oats"],
  },
  {
    key: "canned_beans",
    displayName: "Canned Beans",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 81,
    researchBasis: "Long-horizon US pantry protein/fiber staple.",
    matchAliases: ["canned beans", "black beans", "beans", "chickpeas"],
  },

  // Freezer
  {
    key: "frozen_vegetables",
    displayName: "Frozen Vegetables",
    storageZone: "freezer",
    subZone: "Freezer",
    tier: "common_conditional",
    likelihoodPct: 72,
    researchBasis: "Primary low-spoilage backup vegetable in US home freezers.",
    matchAliases: ["frozen vegetables", "frozen veggies", "frozen broccoli", "frozen peas"],
  },
  {
    key: "frozen_berries",
    displayName: "Frozen Berries",
    storageZone: "freezer",
    subZone: "Freezer",
    tier: "common_conditional",
    likelihoodPct: 58,
    researchBasis: "Popular long-shelf-life breakfast/smoothie fruit without 3-day berry spoilage.",
    matchAliases: ["frozen berries", "frozen blueberries", "frozen fruit"],
  },

  // Wave 2 & 3: Extended US Fridge Door, Dairy, Proteins, Produce, Pantry & Freezer for continuous tapping momentum
  {
    key: "pickles",
    displayName: "Pickles",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 68,
    researchBasis: "Long-shelf-life US fridge-door crunch & acid staple (~65-70% penetration).",
    matchAliases: ["pickle", "pickles", "dill pickles"],
  },
  {
    key: "salsa",
    displayName: "Salsa",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 66,
    researchBasis: "One of the top-selling jarred condiments in US grocery aisles (outsells ketchup by volume in many regions).",
    matchAliases: ["salsa", "pico de gallo"],
  },
  {
    key: "bbq_sauce",
    displayName: "BBQ Sauce",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 65,
    researchBasis: "High-retention US fridge-door grilling & dipping condiment.",
    matchAliases: ["bbq sauce", "barbecue sauce"],
  },
  {
    key: "maple_syrup",
    displayName: "Maple / Pancake Syrup",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 63,
    researchBasis: "Common US breakfast staple refrigerated after opening.",
    matchAliases: ["maple syrup", "pancake syrup", "syrup"],
  },
  {
    key: "worcestershire",
    displayName: "Worcestershire Sauce",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 56,
    researchBasis: "Long-lived umami seasoning bottle common in US home kitchens.",
    matchAliases: ["worcestershire", "worcestershire sauce"],
  },
  {
    key: "bottled_citrus_juice",
    displayName: "Bottled Lemon / Lime Juice",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 55,
    researchBasis: "Shelf-stable refrigerated acid backup when fresh citrus isn't on hand.",
    matchAliases: ["lemon juice", "lime juice", "bottled lemon juice"],
  },
  {
    key: "hummus",
    displayName: "Hummus",
    storageZone: "fridge",
    subZone: "Fridge Door",
    tier: "common_conditional",
    likelihoodPct: 48,
    researchBasis: "Growing US weekday snack & wrap spread (~45-50% in urban/health-conscious homes).",
    allergens: ["SESAME"],
    matchAliases: ["hummus"],
  },
  {
    key: "cream_cheese",
    displayName: "Cream Cheese",
    storageZone: "fridge",
    subZone: "Dairy & Eggs",
    tier: "common_conditional",
    likelihoodPct: 62,
    researchBasis: "US bagel, breakfast, and quick-sauce dairy staple.",
    allergens: ["DAIRY"],
    matchAliases: ["cream cheese"],
  },
  {
    key: "parmesan",
    displayName: "Parmesan Cheese",
    storageZone: "fridge",
    subZone: "Dairy & Eggs",
    tier: "common_conditional",
    likelihoodPct: 60,
    researchBasis: "Long-keeping grated/wedge cheese found in ~60% of US fridges.",
    allergens: ["DAIRY"],
    matchAliases: ["parmesan", "parmesan cheese", "parmigiano"],
  },
  {
    key: "sour_cream",
    displayName: "Sour Cream",
    storageZone: "fridge",
    subZone: "Dairy & Eggs",
    tier: "common_conditional",
    likelihoodPct: 58,
    researchBasis: "Versatile US dairy topping for bowls, tacos, and baked potatoes.",
    allergens: ["DAIRY"],
    matchAliases: ["sour cream"],
  },
  {
    key: "coffee_creamer",
    displayName: "Half & Half / Creamer",
    storageZone: "fridge",
    subZone: "Dairy & Eggs",
    tier: "common_conditional",
    likelihoodPct: 55,
    researchBasis: "High-frequency morning coffee fridge resident.",
    allergens: ["DAIRY"],
    matchAliases: ["half and half", "half & half", "creamer", "coffee creamer"],
  },
  {
    key: "cottage_cheese",
    displayName: "Cottage Cheese",
    storageZone: "fridge",
    subZone: "Dairy & Eggs",
    tier: "common_conditional",
    likelihoodPct: 46,
    researchBasis: "High-protein US breakfast & snack dairy item (~45-48%).",
    allergens: ["DAIRY"],
    matchAliases: ["cottage cheese"],
  },
  {
    key: "chicken",
    displayName: "Chicken (Breast / Thighs)",
    storageZone: "fridge",
    subZone: "Proteins & Deli",
    tier: "common_conditional",
    likelihoodPct: 67,
    researchBasis: "USDA ERS #1 consumed US meat protein (~100 lbs/capita annually).",
    matchAliases: ["chicken", "chicken breast", "chicken breasts", "chicken thighs", "rotisserie chicken"],
  },
  {
    key: "deli_meat",
    displayName: "Deli Turkey / Ham",
    storageZone: "fridge",
    subZone: "Proteins & Deli",
    tier: "common_conditional",
    likelihoodPct: 56,
    researchBasis: "Weekday lunch sandwich & quick-protein fridge staple.",
    matchAliases: ["deli turkey", "deli meat", "lunch meat", "sliced turkey", "ham"],
  },
  {
    key: "bacon_or_turkey_bacon",
    displayName: "Bacon / Turkey Bacon",
    storageZone: "fridge",
    subZone: "Proteins & Deli",
    tier: "common_conditional",
    likelihoodPct: 54,
    researchBasis: "High-penetration US breakfast protein staple.",
    matchAliases: ["bacon", "turkey bacon"],
  },
  {
    key: "ground_beef_or_turkey",
    displayName: "Ground Beef / Turkey",
    storageZone: "fridge",
    subZone: "Proteins & Deli",
    tier: "common_conditional",
    likelihoodPct: 52,
    researchBasis: "Top US weeknight skillet & meal-prep protein.",
    matchAliases: ["ground beef", "ground turkey", "minced beef"],
  },
  {
    key: "tofu",
    displayName: "Tofu",
    storageZone: "fridge",
    subZone: "Proteins & Deli",
    tier: "common_conditional",
    likelihoodPct: 34,
    researchBasis: "Long-shelf-life plant protein common in health-focused US fridges.",
    allergens: ["SOY"],
    matchAliases: ["tofu", "firm tofu"],
  },
  {
    key: "garlic_cloves",
    displayName: "Garlic Cloves",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 74,
    researchBasis: "Multi-week aromatic bulb/jarred garlic present in ~74% of US kitchens.",
    matchAliases: ["garlic", "garlic cloves", "minced garlic", "fresh garlic"],
  },
  {
    key: "onion",
    displayName: "Onions",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 73,
    researchBasis: "Foundational savory aromatic with 3-5 week shelf life.",
    matchAliases: ["onion", "onions", "yellow onion", "red onion", "white onion"],
  },
  {
    key: "potatoes",
    displayName: "Potatoes",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 69,
    researchBasis: "USDA ERS #1 US vegetable by volume; long storage life.",
    matchAliases: ["potato", "potatoes", "sweet potato", "russet potatoes"],
  },
  {
    key: "banana",
    displayName: "Bananas",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 66,
    researchBasis: "Top-selling US fresh fruit by retail unit volume.",
    matchAliases: ["banana", "bananas"],
  },
  {
    key: "tomatoes",
    displayName: "Tomatoes",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 61,
    researchBasis: "Top-3 US fresh produce buy (cherry/roma/vine).",
    matchAliases: ["tomato", "tomatoes", "cherry tomatoes"],
  },
  {
    key: "broccoli",
    displayName: "Broccoli",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 55,
    researchBasis: "Most common cruciferous weeknight vegetable in US fridges.",
    matchAliases: ["broccoli", "broccoli florets"],
  },
  {
    key: "celery",
    displayName: "Celery",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 54,
    researchBasis: "Durable US crisper vegetable (2-3 week cold life).",
    matchAliases: ["celery"],
  },
  {
    key: "bell_peppers",
    displayName: "Bell Peppers",
    storageZone: "fridge",
    subZone: "Produce Drawer",
    tier: "common_conditional",
    likelihoodPct: 52,
    researchBasis: "Popular stir-fry, omelet, and snack crisper staple.",
    matchAliases: ["bell pepper", "bell peppers", "red pepper", "green pepper"],
  },
  {
    key: "flour",
    displayName: "All-Purpose Flour",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 85,
    researchBasis: "Long-horizon US baking & thickening staple.",
    allergens: ["GLUTEN"],
    matchAliases: ["flour", "all-purpose flour"],
  },
  {
    key: "onion_powder",
    displayName: "Onion Powder",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 84,
    researchBasis: "Core US spice-rack savory seasoning.",
    matchAliases: ["onion powder"],
  },
  {
    key: "cinnamon",
    displayName: "Cinnamon",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 83,
    researchBasis: "High-penetration US breakfast & baking spice.",
    matchAliases: ["cinnamon", "ground cinnamon"],
  },
  {
    key: "honey_or_sugar",
    displayName: "Honey / Sugar",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 81,
    researchBasis: "Shelf-stable US sweetener baseline.",
    matchAliases: ["honey", "sugar", "brown sugar"],
  },
  {
    key: "canned_tuna",
    displayName: "Canned Tuna",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "universal_staple",
    likelihoodPct: 81,
    researchBasis: "Shelf-stable US emergency protein staple.",
    matchAliases: ["canned tuna", "tuna"],
  },
  {
    key: "vinegar",
    displayName: "Vinegar",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "common_conditional",
    likelihoodPct: 76,
    researchBasis: "Shelf-stable acid (apple cider, white, balsamic, rice vinegar).",
    matchAliases: ["vinegar", "apple cider vinegar", "white vinegar", "balsamic vinegar", "rice vinegar"],
  },
  {
    key: "canned_tomatoes",
    displayName: "Canned Tomatoes / Marinara",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "common_conditional",
    likelihoodPct: 76,
    researchBasis: "Fast weeknight pasta/chili pantry anchor.",
    matchAliases: ["canned tomatoes", "marinara", "pasta sauce", "tomato sauce"],
  },
  {
    key: "tortillas",
    displayName: "Tortillas / Wraps",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "common_conditional",
    likelihoodPct: 62,
    researchBasis: "Long-keeping US breakfast/lunch wrap staple.",
    allergens: ["GLUTEN"],
    matchAliases: ["tortilla", "tortillas", "wrap", "wraps"],
  },
  {
    key: "broth_or_stock",
    displayName: "Chicken / Veggie Broth",
    storageZone: "pantry",
    subZone: "Dry Pantry",
    tier: "common_conditional",
    likelihoodPct: 60,
    researchBasis: "Common carton/bouillon pantry base for grains and quick soups.",
    matchAliases: ["broth", "stock", "chicken broth", "veggie broth", "bouillon"],
  },
  {
    key: "frozen_peas_corn",
    displayName: "Frozen Peas / Corn",
    storageZone: "freezer",
    subZone: "Freezer",
    tier: "common_conditional",
    likelihoodPct: 56,
    researchBasis: "Fast 2-minute freezer add-in for rice bowls, eggs, and pasta.",
    matchAliases: ["frozen peas", "frozen corn"],
  },
  {
    key: "frozen_chicken",
    displayName: "Frozen Chicken / Strips",
    storageZone: "freezer",
    subZone: "Freezer",
    tier: "common_conditional",
    likelihoodPct: 52,
    researchBasis: "Backup high-protein freezer anchor for busy weeknights.",
    matchAliases: ["frozen chicken", "chicken strips", "chicken nuggets"],
  },
];

function isPreloadItemConfirmed(
  item: PreloadedKitchenItem,
  knownSet: ReadonlySet<string>,
): boolean {
  if (knownSet.size === 0) return false;
  const keyWords = normalizeToken(item.key.replace(/_/g, " "));
  const displayNorm = normalizeToken(item.displayName);
  const candidates = [
    item.key,
    keyWords,
    displayNorm,
    ...(item.matchAliases ?? []).map((a) => normalizeToken(a)),
  ].filter(Boolean);
  for (const known of knownSet) {
    if (candidates.includes(known)) return true;
  }
  return false;
}

export interface KitchenCoOccurrenceCluster {
  readonly id: string;
  readonly label: string;
  readonly members: readonly string[];
  readonly confirmLiftPerMatch: number;
  readonly dismissPenaltyPerMatch: number;
  readonly maxLift: number;
  readonly maxPenalty: number;
  readonly backupOnDismissKeys?: readonly string[];
}

export const KITCHEN_CO_OCCURRENCE_CLUSTERS: readonly KitchenCoOccurrenceCluster[] = [
  {
    id: "dairy_core",
    label: "Dairy & fridge staples",
    members: ["milk", "butter", "cheese", "yogurt", "cream_cheese", "parmesan", "sour_cream", "coffee_creamer", "cottage_cheese"],
    confirmLiftPerMatch: 5,
    dismissPenaltyPerMatch: 11,
    maxLift: 14,
    maxPenalty: 24,
  },
  {
    id: "high_protein_prep",
    label: "High-protein meal prep",
    members: ["chicken", "bacon_or_turkey_bacon", "ground_beef_or_turkey", "eggs", "yogurt", "cottage_cheese", "oats", "frozen_berries", "leafy_greens", "broccoli", "rice", "canned_beans", "frozen_chicken"],
    confirmLiftPerMatch: 4,
    dismissPenaltyPerMatch: 7,
    maxLift: 16,
    maxPenalty: 16,
  },
  {
    id: "fresh_produce_scratch",
    label: "Fresh produce & scratch cooking",
    members: ["leafy_greens", "broccoli", "carrots", "garlic_cloves", "onion", "bell_peppers", "tomatoes", "celery", "potatoes", "apples", "banana", "broth_or_stock", "vinegar"],
    confirmLiftPerMatch: 4,
    dismissPenaltyPerMatch: 9,
    maxLift: 15,
    maxPenalty: 20,
    backupOnDismissKeys: ["frozen_vegetables", "frozen_peas_corn", "canned_beans", "canned_tomatoes"],
  },
  {
    id: "asian_savory",
    label: "Savory / rice-bowl pantry",
    members: ["soy_sauce", "rice", "hot_sauce", "garlic_cloves", "vinegar", "tofu", "frozen_vegetables", "chicken", "broccoli", "carrots"],
    confirmLiftPerMatch: 4,
    dismissPenaltyPerMatch: 7,
    maxLift: 14,
    maxPenalty: 14,
  },
  {
    id: "american_condiments_deli",
    label: "Sandwich & classic condiments",
    members: ["ketchup", "mayonnaise", "mustard", "salad_dressing", "pickles", "bbq_sauce", "deli_meat", "bread", "cheese", "jam_or_jelly", "peanut_butter", "maple_syrup"],
    confirmLiftPerMatch: 4,
    dismissPenaltyPerMatch: 10,
    maxLift: 14,
    maxPenalty: 22,
  },
  {
    id: "tex_mex_skillet",
    label: "Skillet bowls & Tex-Mex",
    members: ["salsa", "tortillas", "canned_beans", "sour_cream", "cheese", "hot_sauce", "ground_beef_or_turkey", "bell_peppers", "rice"],
    confirmLiftPerMatch: 5,
    dismissPenaltyPerMatch: 8,
    maxLift: 15,
    maxPenalty: 16,
  },
  {
    id: "italian_pasta",
    label: "Pasta & pantry sauces",
    members: ["pasta", "canned_tomatoes", "parmesan", "garlic_cloves", "onion", "cooking_oil", "butter", "leafy_greens"],
    confirmLiftPerMatch: 5,
    dismissPenaltyPerMatch: 8,
    maxLift: 14,
    maxPenalty: 16,
  },
];

function computeAdjustedLikelihood(
  entry: PreloadedKitchenItem,
  confirmedKeys: ReadonlySet<string>,
  dismissedKeys: ReadonlySet<string>,
): {
  readonly likelihoodPct: number;
  readonly baseLikelihoodPct: number;
  readonly likelihoodDelta: number;
  readonly adjustmentReason?: string;
} {
  const base = entry.likelihoodPct;
  if (confirmedKeys.size === 0 && dismissedKeys.size === 0) {
    return { likelihoodPct: base, baseLikelihoodPct: base, likelihoodDelta: 0 };
  }

  const keyLower = entry.key.toLowerCase();
  let totalDelta = 0;
  let strongestClusterLabel: string | null = null;
  let strongestAbs = 0;
  let strongestSign = 0;

  for (const cluster of KITCHEN_CO_OCCURRENCE_CLUSTERS) {
    const isMember = cluster.members.includes(keyLower);
    const isBackup = Boolean(cluster.backupOnDismissKeys?.includes(keyLower));
    if (!isMember && !isBackup) continue;

    let confirmedMatches = 0;
    let dismissedMatches = 0;
    for (const memberKey of cluster.members) {
      if (memberKey === keyLower) continue;
      if (confirmedKeys.has(memberKey)) confirmedMatches += 1;
      else if (dismissedKeys.has(memberKey)) dismissedMatches += 1;
    }

    let clusterDelta = 0;
    if (isMember) {
      const lift = Math.min(cluster.maxLift, confirmedMatches * cluster.confirmLiftPerMatch);
      const penalty = Math.min(cluster.maxPenalty, dismissedMatches * cluster.dismissPenaltyPerMatch);
      clusterDelta += lift - penalty;
    }
    if (isBackup && dismissedMatches > 0) {
      clusterDelta += Math.min(12, dismissedMatches * 5);
    }

    if (clusterDelta !== 0) {
      totalDelta += clusterDelta;
      if (Math.abs(clusterDelta) > strongestAbs) {
        strongestAbs = Math.abs(clusterDelta);
        strongestClusterLabel = cluster.label;
        strongestSign = Math.sign(clusterDelta);
      }
    }
  }

  // Cap aggregate shift to keep probabilities grounded & well-calibrated
  const boundedDelta = Math.max(-28, Math.min(22, totalDelta));
  const adjusted = Math.max(5, Math.min(98, base + boundedDelta));
  const actualDelta = adjusted - base;

  const adjustmentReason =
    actualDelta !== 0 && strongestClusterLabel
      ? strongestSign > 0
        ? `↑ +${actualDelta}% based on your ${strongestClusterLabel.toLowerCase()} picks`
        : `↓ ${actualDelta}% based on items you skipped in ${strongestClusterLabel.toLowerCase()}`
      : undefined;

  return {
    likelihoodPct: adjusted,
    baseLikelihoodPct: base,
    likelihoodDelta: actualDelta,
    ...(adjustmentReason ? { adjustmentReason } : {}),
  };
}

/**
 * Pure regional kitchen preload resolver (`ADR-007`).
 *
 * Defaults unsupported/empty regions to `"US"`, filters out items unsafe under `hardAllergens`,
 * hides user-dismissed keys (`dismissedKeys`), omits items already promoted into
 * `confirmedIngredients` (`knownIngredients`), and dynamically adjusts remaining items'
 * likelihood percentages using conditional household co-occurrence from prior choices.
 */
export function getRegionalKitchenPreload(
  regionCode?: string | null,
  hardAllergens: readonly Allergen[] = [],
  dismissedKeys: readonly string[] = [],
  confirmedIngredients: readonly (string | KitchenPantryItem)[] = [],
): RegionalKitchenPreload {
  const normalizedRegion = (regionCode ?? "").trim().toUpperCase();
  const resolvedRegion: KitchenRegionCode =
    normalizedRegion === "US" ? "US" : "US";
  const allergenSet = new Set<Allergen>(hardAllergens);
  const dismissedSet = new Set(
    dismissedKeys.map((k) => k.trim().toLowerCase()).filter(Boolean),
  );
  const knownSet = buildKnownIngredientSet(confirmedIngredients);

  // Resolve canonical confirmed keys so co-occurrence updates adjust remaining items live
  const confirmedKeySet = new Set<string>();
  for (const entry of US_KITCHEN_LIKELIHOOD_PRELOAD) {
    if (isPreloadItemConfirmed(entry, knownSet)) {
      confirmedKeySet.add(entry.key.toLowerCase());
    }
  }

  let filteredForAllergensCount = 0;
  const items: PreloadedKitchenItem[] = [];

  for (const entry of US_KITCHEN_LIKELIHOOD_PRELOAD) {
    if (
      entry.allergens &&
      entry.allergens.some((allergen) => allergenSet.has(allergen))
    ) {
      filteredForAllergensCount += 1;
      continue;
    }
    if (dismissedSet.has(entry.key.toLowerCase())) {
      continue;
    }
    if (confirmedKeySet.has(entry.key.toLowerCase())) {
      continue;
    }
    const adj = computeAdjustedLikelihood(entry, confirmedKeySet, dismissedSet);
    items.push({
      ...entry,
      likelihoodPct: adj.likelihoodPct,
      baseLikelihoodPct: adj.baseLikelihoodPct,
      likelihoodDelta: adj.likelihoodDelta,
      ...(adj.adjustmentReason ? { adjustmentReason: adj.adjustmentReason } : {}),
    });
  }

  items.sort((a, b) => b.likelihoodPct - a.likelihoodPct || a.key.localeCompare(b.key));

  return {
    regionCode: resolvedRegion,
    regionLabel: "United States (US)",
    researchSummary:
      "Ordered by estimated US household fridge & pantry penetration (USDA ERS, BLS, YouGov/Statista) and updated live from your prior choices.",
    items,
    filteredForAllergensCount,
    dismissedKeys: Array.from(dismissedSet),
  };
}
