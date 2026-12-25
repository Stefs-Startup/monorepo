/**
 * Pure Progressive Cookbook Generator (`ADR-007`: zero Node/FS/HTTP/env dependencies).
 *
 * Dynamically synthesizes a living, progressive Cookbook based on:
 *  1. Confirmed Kitchen items (`knownIngredients`) + regional US likelihood probability
 *  2. User aims (`focusStyle`, `healthGoalSummary`, `learnedFacts`)
 *  3. Progressive mastery level (Level 1 Effortless Anchors -> Level 2 Technique Upgrades -> Level 3 Chef Craft)
 *  4. Strict allergen exclusion (`hardAllergens`) and dismissed-item respect (`dismissedLikelihoodKeys`).
 */

import type { Allergen, RelationshipMemory } from "./models.js";
import { US_KITCHEN_LIKELIHOOD_PRELOAD } from "./pantry-likelihood.js";

export type CookbookMasteryLevel = 1 | 2 | 3;

export type CookbookAimTag =
  | "protein"
  | "energy"
  | "quick"
  | "fiber"
  | "sleep"
  | "comfort"
  | "craft";

export interface CookbookTemplate {
  readonly id: string;
  readonly title: string;
  readonly mealSlot: "breakfast" | "lunch" | "dinner" | "snack";
  readonly level: CookbookMasteryLevel;
  readonly prepMinutes: number;
  readonly requiredKeys: readonly string[];
  readonly optionalKeys?: readonly string[];
  readonly aimTags: readonly CookbookAimTag[];
  readonly allergens: readonly Allergen[];
  readonly macroNote: string;
  readonly craftTip: string;
  readonly whyItFits: string;
}

export interface GeneratedCookbookRecipe {
  readonly id: string;
  readonly title: string;
  readonly mealSlot: "breakfast" | "lunch" | "dinner" | "snack";
  readonly level: CookbookMasteryLevel;
  readonly levelLabel: string;
  readonly prepMinutes: number;
  readonly confirmedIngredients: readonly string[];
  readonly probableIngredients: readonly string[];
  readonly missingIngredients: readonly string[];
  readonly availabilityPct: number;
  readonly allConfirmedOnHand: boolean;
  readonly matchedAims: readonly CookbookAimTag[];
  readonly macroNote: string;
  readonly craftTip: string;
  readonly whyItFits: string;
  readonly score: number;
}

export interface ProgressiveCookbookResult {
  readonly currentMasteryLevel: CookbookMasteryLevel;
  readonly masteryLabel: string;
  readonly nextUnlockHint: string;
  readonly activeAims: readonly CookbookAimTag[];
  readonly totalReadyNow: number;
  readonly recipes: readonly GeneratedCookbookRecipe[];
}

export const MASTERY_LEVEL_LABELS: Readonly<Record<CookbookMasteryLevel, string>> = {
  1: "Level 1 · Effortless Anchors",
  2: "Level 2 · Technique Upgrades",
  3: "Level 3 · Chef Craft",
};

export const COOKBOOK_RECIPE_CATALOG: readonly CookbookTemplate[] = [
  // Level 1: Effortless Anchors (5-10 min, 1 pan/bowl, zero intimidation)
  {
    id: "cb_gen_soft_eggs_toast",
    title: "5-Minute Soft-Scrambled Eggs & Buttered Toast",
    mealSlot: "breakfast",
    level: 1,
    prepMinutes: 6,
    requiredKeys: ["eggs", "butter", "bread", "salt", "black_pepper"],
    optionalKeys: ["cheese", "hot_sauce"],
    aimTags: ["protein", "quick", "energy", "comfort"],
    allergens: ["EGG", "DAIRY", "GLUTEN"],
    macroNote: "~22g protein + steady morning fats",
    craftTip: "Pull eggs off heat while still slightly glossy — residual heat finishes the soft curds.",
    whyItFits: "Zero-friction weekday anchor built purely on universal US fridge staples.",
  },
  {
    id: "cb_gen_turkey_bacon_eggs_yogurt",
    title: "Crispy Turkey Bacon, Skillet Eggs & Greek Yogurt Plate",
    mealSlot: "breakfast",
    level: 1,
    prepMinutes: 8,
    requiredKeys: ["eggs", "bacon_or_turkey_bacon", "yogurt", "salt", "black_pepper"],
    optionalKeys: ["bread", "frozen_berries"],
    aimTags: ["protein", "energy", "quick"],
    allergens: ["EGG", "DAIRY"],
    macroNote: "~40g protein + probiotics + zero 3 PM crash",
    craftTip: "Start turkey bacon in a cool skillet so it crisps evenly without scorching.",
    whyItFits: "High-protein lean-bulk morning anchor that keeps energy flat past lunch.",
  },
  {
    id: "cb_gen_pb_cinnamon_oats",
    title: "Cinnamon Peanut Butter Protein Oats",
    mealSlot: "breakfast",
    level: 1,
    prepMinutes: 5,
    requiredKeys: ["oats", "peanut_butter", "salt"],
    optionalKeys: ["milk", "cinnamon", "frozen_berries", "banana"],
    aimTags: ["fiber", "energy", "quick", "comfort"],
    allergens: ["PEANUT"],
    macroNote: "~16g protein + 7g soluble fiber for slow glucose release",
    craftTip: "A tiny pinch of salt in sweet oats makes cinnamon and peanut butter taste twice as rich.",
    whyItFits: "Pantry-proof 5-minute breakfast with slow-release carbs and lasting satiety.",
  },
  {
    id: "cb_gen_yogurt_berry_bowl",
    title: "Whipped Yogurt & Warm Thawed Berry Bowl",
    mealSlot: "snack",
    level: 1,
    prepMinutes: 4,
    requiredKeys: ["yogurt", "frozen_berries"],
    optionalKeys: ["oats", "peanut_butter", "honey_or_sugar", "cinnamon"],
    aimTags: ["protein", "fiber", "quick", "sleep"],
    allergens: ["DAIRY"],
    macroNote: "~20g protein + polyphenols + gentle evening digestion",
    craftTip: "Microwave frozen berries for 35 seconds so their warm syrup swirls straight into cold yogurt.",
    whyItFits: "Fast restorative bite that satisfies sweet cravings without a sugar spike.",
  },
  {
    id: "cb_gen_soy_butter_egg_rice",
    title: "10-Minute Soy-Butter Egg & Rice Bowl",
    mealSlot: "lunch",
    level: 1,
    prepMinutes: 10,
    requiredKeys: ["rice", "eggs", "butter", "soy_sauce"],
    optionalKeys: ["frozen_vegetables", "hot_sauce", "garlic_powder"],
    aimTags: ["quick", "comfort", "protein", "energy"],
    allergens: ["EGG", "DAIRY", "SOY", "GLUTEN"],
    macroNote: "~20g protein + balanced carbs",
    craftTip: "Melt butter directly into hot rice before adding soy sauce for instant glossy emulsion.",
    whyItFits: "Turns cold or fresh rice and two eggs into a savory comfort bowl in minutes.",
  },
  {
    id: "cb_gen_garlic_butter_pasta",
    title: "10-Minute Garlic-Butter & Black Pepper Pasta",
    mealSlot: "dinner",
    level: 1,
    prepMinutes: 11,
    requiredKeys: ["pasta", "butter", "garlic_powder", "salt", "black_pepper"],
    optionalKeys: ["cheese", "parmesan", "leafy_greens"],
    aimTags: ["quick", "comfort", "sleep"],
    allergens: ["GLUTEN", "DAIRY"],
    macroNote: "Simple complex carbs + gentle warmth",
    craftTip: "Save half a cup of starchy pasta water — whisking it into butter creates a silky sauce.",
    whyItFits: "Reliable late-night or tired-weeknight fallback when energy is at zero.",
  },

  // Level 2: Technique Upgrades (12-20 min, sear, pan-sauce basics, texture contrast)
  {
    id: "cb_gen_seared_chicken_spinach",
    title: "Golden Pan-Seared Chicken Thighs & Wilted Spinach",
    mealSlot: "dinner",
    level: 2,
    prepMinutes: 16,
    requiredKeys: ["chicken", "leafy_greens", "cooking_oil", "garlic_powder", "salt", "black_pepper"],
    optionalKeys: ["butter", "rice", "broccoli"],
    aimTags: ["protein", "fiber", "craft", "energy"],
    allergens: [],
    macroNote: "~42g protein + iron-rich greens",
    craftTip: "Pat chicken dry and leave it undisturbed for 5 minutes to build a crisp golden crust.",
    whyItFits: "Teaches proper sear & carryover heat using items already confirmed in your kitchen.",
  },
  {
    id: "cb_gen_charred_broccoli_chicken_rice",
    title: "Charred Broccoli & Soy-Garlic Chicken Rice Bowl",
    mealSlot: "dinner",
    level: 2,
    prepMinutes: 18,
    requiredKeys: ["chicken", "broccoli", "rice", "soy_sauce", "cooking_oil", "garlic_powder"],
    optionalKeys: ["butter", "hot_sauce", "carrots"],
    aimTags: ["protein", "fiber", "energy", "craft"],
    allergens: ["SOY", "GLUTEN"],
    macroNote: "~44g protein + high-fiber cruciferous crunch",
    craftTip: "Sear broccoli cut-side down in hot oil before steaming 1 minute so edges char instead of turning mushy.",
    whyItFits: "High-protein weeknight bowl that replaces heavy takeout with real wok-style texture.",
  },
  {
    id: "cb_gen_black_bean_crispy_egg_skillet",
    title: "Crispy-Edged Fried Eggs & Spiced Black Bean Skillet",
    mealSlot: "lunch",
    level: 2,
    prepMinutes: 12,
    requiredKeys: ["eggs", "canned_beans", "cooking_oil", "garlic_powder", "salt", "black_pepper"],
    optionalKeys: ["cheese", "hot_sauce", "salsa", "tortillas"],
    aimTags: ["protein", "fiber", "energy", "quick"],
    allergens: ["EGG"],
    macroNote: "~28g protein + 12g fiber for 5-hour satiety",
    craftTip: "Fry eggs in hot oil until lacy crisp at the edges, then set over warm smashed beans.",
    whyItFits: "Pairs pantry fiber with crisp-vs-jammy egg contrast for steady afternoon focus.",
  },
  {
    id: "cb_gen_mustard_butter_chicken_carrots",
    title: "Skillet Mustard-Butter Chicken & Glazed Carrots",
    mealSlot: "dinner",
    level: 2,
    prepMinutes: 20,
    requiredKeys: ["chicken", "carrots", "butter", "mustard", "salt", "black_pepper"],
    optionalKeys: ["garlic_powder", "rice", "broth_or_stock"],
    aimTags: ["protein", "craft", "comfort"],
    allergens: ["DAIRY"],
    macroNote: "~40g protein + beta-carotene fiber",
    craftTip: "Whisk mustard into pan drippings off the heat with cold butter so the sauce emulsifies cleanly.",
    whyItFits: "Introduces classic French pan-sauce emulsification using everyday fridge condiments.",
  },
  {
    id: "cb_gen_cheesy_veggie_frittata",
    title: "One-Pan Spinach, Broccoli & Sharp Cheddar Frittata",
    mealSlot: "breakfast",
    level: 2,
    prepMinutes: 15,
    requiredKeys: ["eggs", "cheese", "leafy_greens", "butter", "salt", "black_pepper"],
    optionalKeys: ["broccoli", "milk", "bacon_or_turkey_bacon"],
    aimTags: ["protein", "fiber", "energy", "craft"],
    allergens: ["EGG", "DAIRY"],
    macroNote: "~34g protein + greens + makes tomorrow's breakfast effortless",
    craftTip: "Cover the skillet on low heat for the last 3 minutes to set the top gently without browning the bottom.",
    whyItFits: "Solves two weekday breakfasts at once with clean protein and greens.",
  },
  {
    id: "cb_gen_creamy_pasta_greens_chicken",
    title: "Starchy-Emulsion Chicken, Spinach & Cheese Pasta",
    mealSlot: "dinner",
    level: 2,
    prepMinutes: 18,
    requiredKeys: ["pasta", "chicken", "leafy_greens", "butter", "cheese", "black_pepper"],
    optionalKeys: ["garlic_powder", "milk", "frozen_vegetables"],
    aimTags: ["protein", "comfort", "craft"],
    allergens: ["GLUTEN", "DAIRY"],
    macroNote: "~45g protein + post-workout carbs",
    craftTip: "Toss pasta off-heat with grated cheese and splashes of pasta water so cheese melts creamy, never clumpy.",
    whyItFits: "Levels up weeknight pasta with restaurant-grade emulsion technique.",
  },

  // Level 3: Chef Craft (20-30 min, multi-texture layering, fond/deglaze, heat precision)
  {
    id: "cb_gen_pan_roasted_chicken_pan_sauce",
    title: "Pan-Roasted Chicken Thighs with Emulsified Mustard-Soy Glaze",
    mealSlot: "dinner",
    level: 3,
    prepMinutes: 25,
    requiredKeys: ["chicken", "butter", "mustard", "soy_sauce", "garlic_powder", "black_pepper"],
    optionalKeys: ["broccoli", "carrots", "rice"],
    aimTags: ["protein", "craft", "energy"],
    allergens: ["DAIRY", "SOY", "GLUTEN"],
    macroNote: "~46g protein + rich umami-acid balance",
    craftTip: "Deglaze browned fond with a splash of water + soy + mustard, reduce by half, then mount cold butter off-heat.",
    whyItFits: "Restaurant-level fond deglazing and butter mounting using condiments already in your door.",
  },
  {
    id: "cb_gen_brown_butter_blistered_pasta",
    title: "Nutty Brown-Butter Pasta with Blistered Broccoli & Crisp Crumb",
    mealSlot: "dinner",
    level: 3,
    prepMinutes: 22,
    requiredKeys: ["pasta", "butter", "broccoli", "bread", "cheese", "black_pepper"],
    optionalKeys: ["garlic_powder", "leafy_greens"],
    aimTags: ["craft", "comfort", "fiber"],
    allergens: ["GLUTEN", "DAIRY"],
    macroNote: "Balanced slow carbs + cruciferous fiber",
    craftTip: "Toast torn bread crumbs in browned butter until nutty, then finish pasta with them for crisp-vs-silky contrast.",
    whyItFits: "Teaches beurre noisette (brown butter) timing and contrasting dry crunch over silky pasta.",
  },
  {
    id: "cb_gen_french_omelet_yogurt_plate",
    title: "Soft-Folded French Cheddar Omelet & Cracked-Pepper Yogurt",
    mealSlot: "breakfast",
    level: 3,
    prepMinutes: 12,
    requiredKeys: ["eggs", "butter", "cheese", "yogurt", "salt", "black_pepper"],
    optionalKeys: ["bacon_or_turkey_bacon", "leafy_greens", "bread"],
    aimTags: ["protein", "craft", "energy"],
    allergens: ["EGG", "DAIRY"],
    macroNote: "~36g protein + clean morning satiety",
    craftTip: "Agitate eggs constantly over medium heat with a silicone spatula for tiny curds, then roll before the center sets.",
    whyItFits: "Turns everyday eggs and butter into a benchmark culinary skill you can repeat all week.",
  },
  {
    id: "cb_gen_crispy_rice_soy_chicken_bowl",
    title: "Crispy-Bottom Skillet Rice with Soy Chicken, Carrots & Jammy Egg",
    mealSlot: "dinner",
    level: 3,
    prepMinutes: 24,
    requiredKeys: ["rice", "chicken", "eggs", "carrots", "soy_sauce", "cooking_oil"],
    optionalKeys: ["broccoli", "hot_sauce", "mayonnaise"],
    aimTags: ["protein", "craft", "energy", "fiber"],
    allergens: ["EGG", "SOY", "GLUTEN"],
    macroNote: "~48g protein + layered crunch & rich yolk sauce",
    craftTip: "Press rice flat in hot oil for 3-4 undisturbed minutes to form golden tahdig-style crispy rice crust.",
    whyItFits: "Combines crispy rice texture mastery with a complete macro-balanced dinner bowl.",
  },
];

const PRELOAD_BY_KEY = new Map(
  US_KITCHEN_LIKELIHOOD_PRELOAD.map((item) => [item.key.toLowerCase(), item]),
);

function normalizeCookToken(v: string): string {
  return v.trim().toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();
}

function buildConfirmedKeySet(memory: RelationshipMemory): Set<string> {
  const tokens = new Set<string>();
  for (const item of memory.knownIngredients) {
    if (item.used) continue;
    tokens.add(normalizeCookToken(item.name));
    tokens.add(normalizeCookToken(item.id.replace(/^ing_/, "").replace(/_/g, " ")));
    tokens.add(item.id.replace(/^ing_/, "").toLowerCase());
  }

  const matchedKeys = new Set<string>();
  for (const preloadItem of US_KITCHEN_LIKELIHOOD_PRELOAD) {
    const candidates = [
      preloadItem.key.toLowerCase(),
      normalizeCookToken(preloadItem.key.replace(/_/g, " ")),
      normalizeCookToken(preloadItem.displayName),
      ...(preloadItem.matchAliases ?? []).map(normalizeCookToken),
    ];
    for (const tok of tokens) {
      if (candidates.includes(tok)) {
        matchedKeys.add(preloadItem.key.toLowerCase());
        break;
      }
    }
  }
  return matchedKeys;
}

function inferActiveAims(memory: RelationshipMemory): CookbookAimTag[] {
  const corpus = [
    memory.focusStyle ?? "",
    memory.deviceContext?.healthGoalSummary ?? "",
    ...memory.learnedFacts.map((f) => f.summary),
  ]
    .join(" ")
    .toLowerCase();

  const aims = new Set<CookbookAimTag>();
  if (/protein|lean|bulk|muscle|workout|macro/.test(corpus)) aims.add("protein");
  if (/energy|3 pm|crash|steady|focus|breakfast/.test(corpus)) aims.add("energy");
  if (/quick|fast|lazy|simple|5-min|10-min|busy|low-effort|one pan/.test(corpus)) aims.add("quick");
  if (/fiber|greens|veggie|satiety|blood sugar/.test(corpus)) aims.add("fiber");
  if (/sleep|magnesium|vitamin d|late-night|wind-down|light/.test(corpus)) aims.add("sleep");
  if (/comfort|cozy|warm/.test(corpus)) aims.add("comfort");
  if (/learn|technique|craft|sear|sauce|crisp|skill/.test(corpus)) aims.add("craft");

  if (aims.size === 0) {
    aims.add("quick");
    aims.add("protein");
    aims.add("energy");
  }
  return Array.from(aims);
}

/**
 * Pure progressive Cookbook synthesizer (`ADR-007`).
 */
export function generateProgressiveCookbook(
  memory: RelationshipMemory,
): ProgressiveCookbookResult {
  const hardAllergens = new Set<Allergen>(memory.hardAllergens);
  const dismissedKeys = new Set(
    (memory.dismissedLikelihoodKeys ?? []).map((k) => k.trim().toLowerCase()),
  );
  const confirmedKeys = buildConfirmedKeySet(memory);
  const activeAims = inferActiveAims(memory);
  const aimSet = new Set(activeAims);

  const confirmedCount = memory.knownIngredients.filter((p) => !p.used).length;
  const totalCooked = (memory.cookbookEntries ?? []).reduce(
    (sum, e) => sum + Math.max(1, e.cookedCount),
    0,
  );
  const savedNotesCount = memory.culinaryNotes.length;
  const turns = memory.userTurnCount;

  let currentMasteryLevel: CookbookMasteryLevel = 1;
  if (confirmedCount >= 18 || totalCooked >= 3 || turns >= 6 || savedNotesCount >= 2) {
    currentMasteryLevel = 3;
  } else if (confirmedCount >= 8 || totalCooked >= 1 || turns >= 3) {
    currentMasteryLevel = 2;
  }

  const nextUnlockHint =
    currentMasteryLevel === 1
      ? "Confirm 8+ kitchen staples or log 1 cooked build to unlock Level 2 Technique Upgrades."
      : currentMasteryLevel === 2
        ? "Confirm 18+ staples or cook 3 builds to unlock Level 3 Chef Craft."
        : "All 3 mastery tiers unlocked — Cookbook now pairs effortless anchors with advanced chef craft.";

  const scored: GeneratedCookbookRecipe[] = [];

  for (const tpl of COOKBOOK_RECIPE_CATALOG) {
    // Hard allergen safety filter
    if (tpl.allergens.some((a) => hardAllergens.has(a))) {
      continue;
    }

    const confirmedList: string[] = [];
    const probableList: string[] = [];
    const missingList: string[] = [];
    let jointProb = 1;
    let hasDismissedRequired = false;

    for (const key of tpl.requiredKeys) {
      const lowerKey = key.toLowerCase();
      const catalogItem = PRELOAD_BY_KEY.get(lowerKey);
      const label = catalogItem?.displayName ?? key.replace(/_/g, " ");
      if (dismissedKeys.has(lowerKey)) {
        hasDismissedRequired = true;
        missingList.push(label);
        jointProb *= 0.05;
      } else if (confirmedKeys.has(lowerKey)) {
        confirmedList.push(label);
      } else {
        const pct = catalogItem?.likelihoodPct ?? 55;
        probableList.push(label);
        jointProb *= pct / 100;
      }
    }

    // Never suggest a recipe whose required ingredient the user explicitly dismissed
    if (hasDismissedRequired) {
      continue;
    }

    const availabilityPct = Math.round(jointProb * 100);
    const allConfirmedOnHand = probableList.length === 0 && missingList.length === 0;
    const matchedAims = tpl.aimTags.filter((tag) => aimSet.has(tag));

    // Score prioritizes: confirmed availability, aim alignment, and unlocked mastery progression
    const masteryBonus =
      tpl.level <= currentMasteryLevel ? 18 + tpl.level * 3 : -15;
    const score = Math.round(
      availabilityPct * 0.65 +
        (allConfirmedOnHand ? 22 : 0) +
        matchedAims.length * 10 +
        masteryBonus,
    );

    scored.push({
      id: tpl.id,
      title: tpl.title,
      mealSlot: tpl.mealSlot,
      level: tpl.level,
      levelLabel: MASTERY_LEVEL_LABELS[tpl.level],
      prepMinutes: tpl.prepMinutes,
      confirmedIngredients: confirmedList,
      probableIngredients: probableList,
      missingIngredients: missingList,
      availabilityPct,
      allConfirmedOnHand,
      matchedAims,
      macroNote: tpl.macroNote,
      craftTip: tpl.craftTip,
      whyItFits: tpl.whyItFits,
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score || b.availabilityPct - a.availabilityPct);

  const visibleRecipes = scored.filter((r) => r.level <= currentMasteryLevel);
  const totalReadyNow = visibleRecipes.filter(
    (r) => r.allConfirmedOnHand || r.availabilityPct >= 50,
  ).length;

  return {
    currentMasteryLevel,
    masteryLabel: MASTERY_LEVEL_LABELS[currentMasteryLevel],
    nextUnlockHint,
    activeAims,
    totalReadyNow,
    recipes: visibleRecipes,
  };
}
