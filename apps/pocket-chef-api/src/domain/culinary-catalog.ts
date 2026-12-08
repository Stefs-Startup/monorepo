/**
 * Reference culinary catalog and craft science templates (never preloaded into user memory on Day 1;
 * safe alternatives exist for every single allergen or multi-allergen combination) (`REQ-PC-11`, `REQ-PC-12`).
 */

import type { Allergen, ChefNote, DiningVenue, RecipeCandidate } from "./models.js";

export const CULINARY_RECIPES: readonly RecipeCandidate[] = [
  {
    recipeId: "rec_tuscan_skillet",
    title: "20m One-Pan Chicken & Spinach Skillet",
    prepMinutes: 20,
    costPerServingDollars: 5,
    kidFriendly: true,
    matchTags: ["chicken", "spinach", "garlic", "tomatoes", "quick"],
    missingStaples: ["Garlic cloves (1 head)", "Canned diced tomatoes", "Fresh lemon"],
    steps: [
      {
        id: "st_1",
        label: "Sear seasoned chicken",
        detail: "Brown thigh pieces 6 min in olive oil until golden.",
      },
      {
        id: "st_2",
        label: "Simmer garlic & tomatoes",
        detail: "Stir in crushed garlic & diced tomatoes for 5 min.",
      },
      {
        id: "st_3",
        label: "Wilt spinach to finish",
        detail: "Fold in baby spinach 2 min off heat with bright lemon squeeze.",
      },
    ],
    allergens: [],
  },
  {
    recipeId: "rec_citrus_herb_chicken_rice",
    title: "18m Lemon Herb Chicken & Jasmine Bowls",
    prepMinutes: 18,
    costPerServingDollars: 5,
    kidFriendly: true,
    matchTags: ["chicken", "rice", "garlic", "spinach", "quick", "cheap"],
    missingStaples: ["Jasmine rice", "Fresh lemon", "Dried oregano"],
    steps: [
      {
        id: "st_1",
        label: "Simmer quick jasmine rice",
        detail: "Rinse rice once and simmer covered 12 min with a pinch of salt.",
      },
      {
        id: "st_2",
        label: "Pan-sear chicken thighs",
        detail: "Cook seasoned bite-sized chicken 6 min over medium-high heat.",
      },
      {
        id: "st_3",
        label: "Deglaze with lemon & herbs",
        detail: "Splash lemon juice + garlic into the hot skillet and spoon over bowls.",
      },
    ],
    allergens: [],
  },
  {
    recipeId: "rec_black_bean_tacos",
    title: "15m Crispy Skillet Bean & Avocado Tacos",
    prepMinutes: 15,
    costPerServingDollars: 4,
    kidFriendly: true,
    matchTags: ["beans", "tortillas", "avocado", "garlic", "quick", "cheap"],
    missingStaples: ["Corn tortillas", "Black beans (1 can)", "Lime"],
    steps: [
      {
        id: "st_1",
        label: "Simmer spiced beans",
        detail: "Warm smashed black beans with cumin & garlic 5 min.",
      },
      {
        id: "st_2",
        label: "Char corn tortillas",
        detail: "Toast corn tortillas 30 sec per side in a dry skillet.",
      },
      {
        id: "st_3",
        label: "Assemble with fresh squeeze",
        detail: "Top with avocado, crisp greens, and fresh lime juice.",
      },
    ],
    allergens: [],
  },
  {
    recipeId: "rec_crispy_skin_salmon",
    title: "16m Crispy-Skin Salmon & Herb Greens",
    prepMinutes: 16,
    costPerServingDollars: 8,
    kidFriendly: true,
    matchTags: ["salmon", "spinach", "garlic", "broccoli", "rice", "quick"],
    missingStaples: ["Salmon fillets", "Baby spinach", "Fresh lemon"],
    steps: [
      {
        id: "st_1",
        label: "Dry skin thoroughly",
        detail: "Pat salmon skin bone-dry with paper towels and salt just before hitting the pan.",
      },
      {
        id: "st_2",
        label: "Press skin-side 5 min",
        detail: "Cook 80% skin-down in hot olive oil with gentle spatula press for 15 sec.",
      },
      {
        id: "st_3",
        label: "Brief flip & wilt greens",
        detail: "Flip 60 sec off-heat to finish medium, then wilt greens in residual oil.",
      },
    ],
    allergens: [],
  },
  {
    recipeId: "rec_garlic_salmon_rice",
    title: "18m Pan-Glazed Salmon & Jasmine Bowls",
    prepMinutes: 18,
    costPerServingDollars: 8,
    kidFriendly: true,
    matchTags: ["salmon", "rice", "broccoli", "spinach", "garlic"],
    missingStaples: ["Salmon fillets", "Jasmine rice", "Honey & ginger"],
    steps: [
      {
        id: "st_1",
        label: "Start quick rice",
        detail: "Simmer jasmine rice or reheat leftover grains 12 min.",
      },
      {
        id: "st_2",
        label: "Sear salmon skin-side",
        detail: "Cook 4 min skin down, flip 3 min with honey-ginger-garlic glaze.",
      },
      {
        id: "st_3",
        label: "Steam greens beside pan",
        detail: "Toss broccoli or spinach with pan juices and serve.",
      },
    ],
    allergens: [],
  },
  {
    recipeId: "rec_egg_fried_rice",
    title: "12m Garlic Egg & Veg Rice Bowl",
    prepMinutes: 12,
    costPerServingDollars: 3,
    kidFriendly: true,
    matchTags: ["eggs", "rice", "spinach", "garlic", "broccoli", "quick", "cheap"],
    missingStaples: ["Scallions", "Soy sauce"],
    steps: [
      {
        id: "st_1",
        label: "Soft-scramble eggs",
        detail: "Cook whisked eggs in hot oil 60 sec and push aside.",
      },
      {
        id: "st_2",
        label: "Crisp rice & greens",
        detail: "Toss rice, chopped greens & garlic over high heat 5 min.",
      },
      {
        id: "st_3",
        label: "Season & bowl up",
        detail: "Splash soy sauce and sesame oil, then fold eggs back in.",
      },
    ],
    allergens: ["EGG", "SOY", "SESAME", "GLUTEN"],
  },
  {
    recipeId: "rec_sheet_gnocchi",
    title: "15m Crispy Sheet-Pan Gnocchi & Greens",
    prepMinutes: 15,
    costPerServingDollars: 4,
    kidFriendly: true,
    matchTags: ["gnocchi", "pasta", "tomatoes", "spinach", "quick", "cheap"],
    missingStaples: ["Shelf-stable gnocchi", "Cherry tomatoes", "Olive oil"],
    steps: [
      {
        id: "st_1",
        label: "Toss onto sheet pan",
        detail: "Coat gnocchi & halved tomatoes in olive oil, salt, and pepper.",
      },
      {
        id: "st_2",
        label: "Roast at 425°F",
        detail: "Bake 12 min until gnocchi puff crisp and tomatoes blister.",
      },
      {
        id: "st_3",
        label: "Fold greens on hot pan",
        detail: "Toss spinach right on the pan so residual heat wilts it.",
      },
    ],
    allergens: ["GLUTEN"],
  },
  {
    recipeId: "rec_miso_ginger_tofu",
    title: "15m Crispy Miso-Ginger Tofu & Broccoli",
    prepMinutes: 15,
    costPerServingDollars: 4,
    kidFriendly: true,
    matchTags: ["tofu", "broccoli", "rice", "garlic", "quick", "cheap"],
    missingStaples: ["Firm tofu", "White miso paste", "Fresh ginger"],
    steps: [
      {
        id: "st_1",
        label: "Press & crisp tofu",
        detail: "Pan-sear cubed tofu 6 min until golden on two sides.",
      },
      {
        id: "st_2",
        label: "Steam-sear broccoli",
        detail: "Toss florets into the skillet with 2 tbsp water for 3 min.",
      },
      {
        id: "st_3",
        label: "Glaze off heat",
        detail: "Whisk miso, ginger & maple with warm water and coat.",
      },
    ],
    allergens: ["SOY"],
  },
  {
    recipeId: "rec_shrimp_garlic_pasta",
    title: "16m Garlic Chili Shrimp Linguine",
    prepMinutes: 16,
    costPerServingDollars: 7,
    kidFriendly: false,
    matchTags: ["shrimp", "pasta", "garlic", "quick"],
    missingStaples: ["Large shrimp", "Linguine", "Fresh parsley"],
    steps: [
      {
        id: "st_1",
        label: "Boil salted pasta water",
        detail: "Cook linguine 8 min, reserving 1/2 cup starchy cooking water.",
      },
      {
        id: "st_2",
        label: "Sear shrimp fast",
        detail: "Cook shrimp with garlic and chili flakes 2 min until pink.",
      },
      {
        id: "st_3",
        label: "Emulsify with pasta water",
        detail: "Toss pasta into skillet with lemon juice and pasta water.",
      },
    ],
    allergens: ["SHELLFISH", "GLUTEN"],
  },
  {
    recipeId: "rec_almond_pesto_pasta",
    title: "15m Almond-Basil Pesto Spaghetti",
    prepMinutes: 15,
    costPerServingDollars: 5,
    kidFriendly: true,
    matchTags: ["pasta", "tomatoes", "spinach", "quick"],
    missingStaples: ["Spaghetti", "Roasted almonds", "Parmesan"],
    steps: [
      {
        id: "st_1",
        label: "Blend toasted almond pesto",
        detail: "Pulse basil, roasted almonds, garlic, olive oil & parmesan.",
      },
      {
        id: "st_2",
        label: "Boil spaghetti",
        detail: "Cook spaghetti al dente and save 1/3 cup pasta water.",
      },
      {
        id: "st_3",
        label: "Toss off heat",
        detail: "Swirl pesto off-heat with warm pasta water for silky gloss.",
      },
    ],
    allergens: ["TREE_NUT", "DAIRY", "GLUTEN"],
  },
  {
    recipeId: "rec_peanut_noodles",
    title: "12m Sesame Peanut Crunch Noodles",
    prepMinutes: 12,
    costPerServingDollars: 3,
    kidFriendly: false,
    matchTags: ["noodles", "pasta", "quick", "cheap"],
    missingStaples: ["Wheat noodles", "Peanut butter", "Sesame oil"],
    steps: [
      {
        id: "st_1",
        label: "Boil noodles",
        detail: "Cook wheat noodles 6 min, reserving 1/4 cup noodle water.",
      },
      {
        id: "st_2",
        label: "Whisk creamy peanut sauce",
        detail: "Stir peanut butter, vinegar, garlic & splash of noodle water.",
      },
      {
        id: "st_3",
        label: "Finish with sesame",
        detail: "Coat noodles and drizzle sesame oil with crisp cucumbers.",
      },
    ],
    allergens: ["PEANUT", "GLUTEN", "SESAME"],
  },
];

export const DINING_VENUES: readonly DiningVenue[] = [
  {
    venueId: "ven_tacos_del_sol",
    name: "La Palma Street Tacos",
    neighborhood: "Mission",
    cuisine: "Handmade Corn Masa Tacos",
    avgPerPersonDollars: 21,
    vibeLabel: "Lively • Casual",
    isQuiet: false,
    allergens: [],
  },
  {
    venueId: "ven_roast_bowl",
    name: "Hearth Kitchen & Bowls",
    neighborhood: "Midtown",
    cuisine: "Wood-Roasted Seasonal Plates",
    avgPerPersonDollars: 26,
    vibeLabel: "Calm • Quick Counter",
    isQuiet: true,
    allergens: [],
  },
  {
    venueId: "ven_citrus_grill",
    name: "Solstice Mediterranean Grill",
    neighborhood: "Hayes",
    cuisine: "Herb-Grilled Skewers & Rice",
    avgPerPersonDollars: 29,
    vibeLabel: "Warm • Quiet Patio",
    isQuiet: true,
    allergens: [],
  },
  {
    venueId: "ven_dumpling_nook",
    name: "Little Broth & Noodle Nook",
    neighborhood: "Central",
    cuisine: "Hand-Pulled Noodles",
    avgPerPersonDollars: 24,
    vibeLabel: "Cozy • Easy Sit-Down",
    isQuiet: true,
    allergens: ["GLUTEN", "SOY", "SESAME"],
  },
  {
    venueId: "ven_satay_corner",
    name: "Baan Satay Grill",
    neighborhood: "Downtown",
    cuisine: "Thai Skewers & Curries",
    avgPerPersonDollars: 28,
    vibeLabel: "Lively • Share Plates",
    isQuiet: false,
    allergens: ["PEANUT", "SESAME", "SHELLFISH"],
  },
  {
    venueId: "ven_osteria_verde",
    name: "Osteria Verde",
    neighborhood: "Northside",
    cuisine: "Fresh Pasta",
    avgPerPersonDollars: 44,
    vibeLabel: "Warm • Date Night",
    isQuiet: true,
    allergens: ["DAIRY", "GLUTEN", "EGG"],
  },
  {
    venueId: "ven_bistro_lumen",
    name: "Bistro Lumen",
    neighborhood: "Valencia",
    cuisine: "Californian Bistro",
    avgPerPersonDollars: 54,
    vibeLabel: "Quiet • Splurge",
    isQuiet: true,
    allergens: ["TREE_NUT", "DAIRY"],
  },
  {
    venueId: "ven_harbor_raw_bar",
    name: "Harbor Oyster & Crudo Bar",
    neighborhood: "Embarcadero",
    cuisine: "Coastal Seafood",
    avgPerPersonDollars: 48,
    vibeLabel: "Lively • Counter",
    isQuiet: false,
    allergens: ["SHELLFISH"],
  },
];

export interface CraftGuidanceMatch {
  readonly note: ChefNote;
  readonly coachReply: string;
}

export function buildCulinaryCraftGuidance(
  lowerPrompt: string,
  hardAllergens: readonly Allergen[],
  preferDetailed: boolean,
): CraftGuidanceMatch {
  const blocked = new Set(hardAllergens);

  if (
    lowerPrompt.includes("cacio") ||
    lowerPrompt.includes("pepe") ||
    lowerPrompt.includes("carbonara") ||
    lowerPrompt.includes("emuls") ||
    lowerPrompt.includes("pasta water") ||
    lowerPrompt.includes("clump")
  ) {
    if (blocked.has("DAIRY") || blocked.has("GLUTEN") || blocked.has("EGG")) {
      return {
        note: {
          id: "note_dairy_free_emulsion",
          title: "Silky Starchy Emulsion (Allergen-Safe)",
          category: "Emulsion Science",
          summary:
            "Build glossy, clingy sauce tension without dairy or eggs by pairing concentrated starch water with gradual fat whisking off direct flame.",
          bullets: [
            "Boil gluten-free rice or chickpea shapes in minimal salted water so starch concentrates.",
            "Pull the pan off direct heat until bubbling stops (~165°F / 74°C) before whisking.",
            "Alternate splashes of starchy cooking water with extra-virgin olive oil until creamy.",
            "Toast cracked black pepper dry for 30 sec before adding liquid to bloom aromatics.",
          ],
        },
        coachReply:
          "Clumping or splitting happens when high heat shocks proteins before starch can bridge water and fat. Because your safety filters exclude standard dairy/egg/wheat pasta here, pull your pan off heat to ~165°F and whisk concentrated starchy cooking water slowly into olive oil and toasted black pepper for a glossy emulsion.",
      };
    }

    const isCarbonara = lowerPrompt.includes("carbonara");
    return {
      note: {
        id: isCarbonara ? "note_carbonara_emulsion" : "note_cacio_emulsion",
        title: isCarbonara
          ? "Off-Heat Carbonara Emulsion Control"
          : "Cacio e Pepe Temperature & Starch Emulsion",
        category: "Culinary Science",
        summary:
          "Prevent stringy clumps or scrambled curds by controlling pan temperature (~160–170°F) off direct heat and building a pre-tempered paste with starchy pasta water.",
        bullets: [
          "Cook pasta in about half the usual water so the dissolved starch ratio stays high.",
          "Kill the burner and let the skillet drop off a boil (~160–170°F / 70–75°C) for 20–30 sec before adding cheese.",
          "Whisk finely grated Pecorino with a splash of warm pasta water in a bowl first to pre-hydrate proteins.",
          "Toss vigorously off-heat, adding pasta water 1 tbsp at a time until the sauce coats the back of a spoon.",
        ],
      },
      coachReply: isCarbonara
        ? "Carbonara scrambles when egg yolks and cheese hit a skillet above ~175°F. Pull the pan completely off the burner for 25–30 seconds until sizzling stops (~160–170°F), pre-temper your beaten yolks and Pecorino with 2 tbsp warm starchy pasta water, then toss continuously off-heat."
        : "Cacio e pepe clumps when Pecorino hits boiling water or a scorching pan — casein proteins seize above ~175°F. Boil pasta in shallower water for higher starch concentration, pull the skillet off-heat to ~160–170°F, and stir in a smooth paste of finely grated cheese plus warm pasta water.",
    };
  }

  if (
    lowerPrompt.includes("salmon") ||
    lowerPrompt.includes("crispy skin") ||
    lowerPrompt.includes("fish") ||
    lowerPrompt.includes("sear")
  ) {
    return {
      note: {
        id: "note_crispy_salmon",
        title: "Glass-Crisp Salmon Skin & Gentle Flesh",
        category: "Heat Control",
        summary:
          "Crisp skin requires bone-dry surface moisture, continuous pan contact during the first 60 seconds, and cooking 80% on the skin side.",
        bullets: [
          "Pat skin dry thoroughly with paper towels and salt only 2 minutes before searing.",
          "Use thin neutral or olive oil over medium-high heat (~375°F) and lay fillets away from you.",
          "Press gently with a fish spatula for the first 20–30 sec so the skin stays flat instead of curling.",
          "Cook ~4–5 min skin-down until 80% opaque up the sides, then flip for 45–60 sec off or on low heat.",
        ],
      },
      coachReply:
        "Soggy salmon skin almost always comes from surface moisture steaming in the pan or the fillet curling up in the first 15 seconds. Pat the skin bone-dry, salt right before searing, press flat gently for 20–30 seconds skin-down, and cook 80% of the way on the skin side before a brief flip.",
    };
  }

  if (
    lowerPrompt.includes("sourdough") ||
    lowerPrompt.includes("hydration") ||
    lowerPrompt.includes("ferment") ||
    lowerPrompt.includes("starter") ||
    lowerPrompt.includes("crumb")
  ) {
    if (blocked.has("GLUTEN")) {
      return {
        note: {
          id: "note_gf_fermentation",
          title: "Gluten-Free Hydration & Psyllium Gel Structure",
          category: "Baking Science",
          summary:
            "Without wheat gluten, psyllium husk and higher hydration (~85–95%) create an elastic gel network that traps fermentation gas.",
          bullets: [
            "Bloom 18–20 g whole psyllium husk into warm water for 10 min before mixing flours.",
            "Target ~85–95% total hydration on sorghum/brown rice/buckwheat blends so crumb stays tender.",
            "Bake in a preheated covered Dutch oven at 450°F for 25 min with steam before uncovering.",
          ],
        },
        coachReply:
          "Keeping your gluten safety lock active: gluten-free loaves rely on a hydrated psyllium husk gel (~85–95% water to flour weight) instead of wheat gluten to trap air. Bloom the psyllium in warm water first, let the dough ferment until ~40% risen, and bake covered for the first 25 minutes to set crust lift.",
      };
    }

    return {
      note: {
        id: "note_sourdough_hydration",
        title: "Sourdough Hydration & Fermentation Timing",
        category: "Baking Science",
        summary:
          "Read dough volume and jiggle rather than the clock, balancing ~72–76% hydration with dough temperature (~76–78°F).",
        bullets: [
          "Start at 72–75% hydration (360–375 g water per 500 g bread flour) for open crumb without slack collapse.",
          "Keep bulk dough around 76–78°F; end bulk around 50–65% rise before shaping.",
          "Do 3–4 coil folds spaced 30 min apart early in bulk so gluten aligns without tearing.",
          "Bake covered in a preheated Dutch oven (475°F -> 450°F) for 20 min to trap steam for oven spring.",
        ],
      },
      coachReply:
        "Most sourdough struggles come from watching the clock instead of dough temperature and rise. Aim for 72–75% hydration (360–375 g water per 500 g flour) around 76–78°F, build strength with 3 early coil folds 30 min apart, and shape once bulk hits ~50–65% rise.",
    };
  }

  if (
    lowerPrompt.includes("season") ||
    lowerPrompt.includes("acid") ||
    lowerPrompt.includes("salt") ||
    lowerPrompt.includes("flat") ||
    lowerPrompt.includes("bland") ||
    lowerPrompt.includes("balance") ||
    lowerPrompt.includes("brighten")
  ) {
    const fatTip = blocked.has("DAIRY")
      ? "Fat rounds sharp edges — finish flat sauces with fruity olive oil or toasted seed oil."
      : "Fat rounds sharp edges — finish sharp or spicy dishes with good olive oil or a cold butter knob off-heat.";
    return {
      note: {
        id: "note_seasoning_balance",
        title: "Diagnosing Flavor: Salt, Acid, Fat & Heat",
        category: "Flavor Balance",
        summary:
          "Taste sequentially before adding more salt — dishes that taste dull or heavy usually need bright acid at the finish, not extra sodium.",
        bullets: [
          "Salt early in layers so moisture penetrates ingredients rather than sitting only on the surface.",
          "If a dish tastes salty enough yet still flat, stir in 1 tsp fresh lemon juice or vinegar off-heat.",
          fatTip,
          "Add gentle heat (cracked pepper, chili flakes, ginger) last so volatile aromatics stay lifted.",
        ],
      },
      coachReply:
        "When food tastes 'almost right' but flat, extra salt usually isn't the fix — missing acid is. Taste a spoonful with a drop of lemon juice or vinegar: if it suddenly wakes up, brighten the whole pot off-heat, then balance any sharp edges with a touch of fat.",
    };
  }

  if (
    lowerPrompt.includes("anniversary") ||
    lowerPrompt.includes("hosting") ||
    lowerPrompt.includes("dinner party") ||
    lowerPrompt.includes("guests") ||
    lowerPrompt.includes("menu") ||
    lowerPrompt.includes("timing")
  ) {
    return {
      note: {
        id: "note_hosting_timeline",
        title: "Stress-Free Hosting Menu & Reverse Timeline",
        category: "Menu Architecture",
        summary:
          "Pair one room-temperature make-ahead starter, one forgiving oven or braise main, and one 5-minute finisher so you aren't chained to the stove.",
        bullets: [
          "T-4 hrs: Prep dressings, chop aromatics, and set serving platters out with sticky-note labels.",
          "T-90 min: Put your hands-off main into the oven or low braise; tidy the prep sink completely.",
          "T-15 min: Dress cold greens/starter; warm plates so finished food holds temperature.",
          "At service: Only one 5-min active finish (searing fish or tossing herbs) happens while guests arrive.",
        ],
      },
      coachReply: preferDetailed
        ? "Great hosting menus separate prep from service: choose 1 make-ahead room-temp starter, 1 forgiving oven/braised main finished 30 min ahead, and only 1 quick 5-min active dish at table time. Work backward from dinner: dressings and mise-en-place at T-4 hrs, oven main in at T-90 min, sink cleared before guests knock."
        : "The secret to relaxed hosting is never having two stove-critical dishes finish together: pick one make-ahead room-temp starter, one forgiving oven main, and one 5-minute active finish right before serving.",
    };
  }

  // General culinary craft / substitutions / pan sauce / technique
  const dairySafeNote = blocked.has("DAIRY")
    ? "Deglaze browned pan fond with broth and lemon, then swirl in olive oil off-heat for sheen."
    : "Deglaze browned pan fond with broth or wine, reduce by half, then swirl in cold butter off-heat.";
  return {
    note: {
      id: "note_maillard_pan_craft",
      title: "Dry Surface + Medium-High Heat + Off-Heat Finish",
      category: "Core Technique",
      summary:
        "Three small habits elevate almost any home meal: dry ingredients before searing, preheat the pan before oil, and finish acids/herbs off direct heat.",
      bullets: [
        "Dry proteins and vegetables well — surface moisture stalls browning at 212°F instead of Maillard searing (>310°F).",
        "Preheat stainless or cast iron 2–3 min before adding oil so food releases cleanly once crust forms.",
        dairySafeNote,
        "Taste with salt and acid right before plating rather than relying strictly on recipe measurements.",
      ],
    },
    coachReply:
      "Three tiny technique shifts immediately upgrade weeknight cooking: pat proteins dry so they sear instead of steam, let your pan preheat before adding oil, and finish sauces with bright acid off direct heat.",
  };
}
