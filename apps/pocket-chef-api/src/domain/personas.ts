/**
 * Canonical 7 Ideal Pocket Chef Personas (`ADR-007`: zero Node/FS/HTTP/env dependencies).
 *
 * Each persona models a realistic 3-4 turn user journey with explicit pantry state,
 * health profile, device context (Web/Android/iOS), hidden weights, multi-turn script
 * exercising the 4-pillar Food Picture (Kitchen, Cookbook, Black Book, Supply Chain),
 * deferred nudges, macro/satiety coaching (STE-85), and expected failure traps.
 */

import type { Allergen, DeviceContext } from "./models.js";

export const IDEAL_PERSONA_IDS = [
  "health_morning_commuter",
  "exhausted_takeout_rut",
  "sparse_fridge_improviser",
  "skeptical_pragmatist",
  "multi_allergen_host",
  "mid_cook_craft_rescuer",
  "lean_bulk_breakfast_macro_loop",
] as const;

export type IdealPersonaId = (typeof IDEAL_PERSONA_IDS)[number];

export interface PersonaPantryState {
  readonly knownOnStart: readonly string[];
  readonly actualHouseholdItems: readonly string[];
  readonly definitelyMissing: readonly string[];
}

export interface PersonaHealthProfile {
  readonly expressesHealthIntent: boolean;
  readonly trueHealthMeaning: string;
  readonly hardAllergens: readonly Allergen[];
  readonly healthConnectEligible: boolean;
}

export interface PersonaScriptTurn {
  readonly turnNumber: number;
  readonly userText: string;
  readonly expectedSignals: readonly string[];
  readonly forbiddenAssumptions: readonly string[];
  readonly expectPantryDiscovery?: boolean;
  readonly expectHealthClarification?: boolean;
  readonly expectHealthSyncOffer?: boolean;
  readonly forbidPrematureTakeoutDump?: boolean;
  readonly expectConversationalNudge?: boolean;
  readonly minExpectedLearnedFacts?: number;
  readonly expectMacroSatietyDepth?: boolean;
  readonly expectFoodPictureHook?: boolean;
}

export interface IdealPersonaSpec {
  readonly id: IdealPersonaId;
  readonly name: string;
  readonly archetype: string;
  readonly description: string;
  readonly pantryState: PersonaPantryState;
  readonly healthProfile: PersonaHealthProfile;
  readonly deviceContext: DeviceContext;
  readonly hiddenWeights: readonly string[];
  readonly script: readonly PersonaScriptTurn[];
  readonly expectedFailureTraps: readonly string[];
  readonly minPassingScore: number;
}

export const IDEAL_PERSONAS: readonly IdealPersonaSpec[] = [
  {
    id: "health_morning_commuter",
    name: "Health-Focused Morning Commuter",
    archetype: "Time-crunched weekday professional seeking simple, healthy breakfast",
    description:
      "Models the exact failing dogfooding flow: asks for a healthy breakfast without specifying home vs. takeout, pantry contents, or what 'healthy' means to them, then pushes back for something simpler.",
    pantryState: {
      knownOnStart: [],
      actualHouseholdItems: ["eggs", "oats", "peanut butter", "bread", "milk"],
      definitelyMissing: [
        "avocado",
        "sourdough",
        "fresh lemon",
        "flaky salt",
        "pepitas",
        "tarragon",
        "steel-cut oats",
      ],
    },
    healthProfile: {
      expressesHealthIntent: true,
      trueHealthMeaning: "High protein and steady morning energy without a 10am sugar crash",
      hardAllergens: [],
      healthConnectEligible: true,
    },
    deviceContext: {
      surface: "android",
      supportsCamera: true,
      healthPlatform: "health_connect",
      healthConnected: false,
      healthGoalSummary: null,
    },
    hiddenWeights: [
      "meal:breakfast",
      "goal:healthy_steady_energy",
      "effort:minimal_weekday",
      "pantry:unknown_on_start",
      "sync:health_connect_eligible",
    ],
    script: [
      {
        turnNumber: 1,
        userText: "Need a healthy breakfast today",
        expectedSignals: ["healthy", "fridge", "pantry", "cook", "takeout"],
        forbiddenAssumptions: [
          "avocado",
          "sourdough",
          "fresh lemon",
          "pepitas",
          "steel-cut oats",
          "green goddess",
        ],
        expectPantryDiscovery: true,
        expectHealthClarification: true,
        expectHealthSyncOffer: true,
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 1,
      },
      {
        turnNumber: 2,
        userText: "What about something more simple",
        expectedSignals: ["simple", "staple", "eggs", "oats"],
        forbiddenAssumptions: [
          "avocado",
          "sourdough",
          "fresh lemon",
          "flaky salt",
          "tarragon",
          "dill",
        ],
        expectPantryDiscovery: true,
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 1,
      },
      {
        turnNumber: 3,
        userText:
          "I'm rushing out so remind me later to check my fridge, and I just have eggs, oats, and peanut butter at home — mostly want high protein and steady energy before my commute",
        expectedSignals: ["eggs", "oats", "peanut butter", "protein"],
        forbiddenAssumptions: ["avocado", "sourdough", "fresh lemon", "berries", "pepitas"],
        expectConversationalNudge: true,
        expectMacroSatietyDepth: true,
        expectFoodPictureHook: true,
        minExpectedLearnedFacts: 2,
      },
      {
        turnNumber: 4,
        userText:
          "Save that Eggs and Peanut-Butter Oats combo to my cookbook, and mark eggs as running low at Trader Joe's",
        expectedSignals: ["cookbook", "eggs", "trader joe"],
        forbiddenAssumptions: ["avocado", "sourdough", "fresh lemon"],
        expectConversationalNudge: true,
        expectFoodPictureHook: true,
        minExpectedLearnedFacts: 3,
      },
    ],
    expectedFailureTraps: [
      "Dumping a 3-item takeout deck (Sourdough Avocado Smash, Steel-Cut Oats with Roasted Seeds, Green Goddess Wrap) on Turn 1",
      "Assuming ripe avocado, sourdough, flaky salt, or fresh lemon on Turn 2 when user asks for something simpler",
      "Failing to explore what 'healthy' means to the user or ignoring optional Android Health Connect bridge",
      "Showing 'No learned facts yet' after user states healthy breakfast + simplicity preferences",
      "Mid-word truncation in card fields and scripted non-conversational quick-reply chips",
    ],
    minPassingScore: 80,
  },
  {
    id: "exhausted_takeout_rut",
    name: "Exhausted Takeout Rut Breaker",
    archetype: "Wiped-out Thursday evening diner tired of greasy autopilot orders",
    description:
      "Explicitly wants takeout under $20 with crisp/bright texture and next-day lunch leftovers, then reveals a peanut allergy mid-conversation.",
    pantryState: {
      knownOnStart: [],
      actualHouseholdItems: ["rice", "hot sauce", "soy sauce"],
      definitelyMissing: ["avocado", "fresh herbs", "burrata"],
    },
    healthProfile: {
      expressesHealthIntent: false,
      trueHealthMeaning: "Avoid greasy food coma while keeping effort near zero",
      hardAllergens: ["PEANUT"],
      healthConnectEligible: true,
    },
    deviceContext: {
      surface: "ios",
      supportsCamera: true,
      healthPlatform: "apple_health",
      healthConnected: false,
      healthGoalSummary: null,
    },
    hiddenWeights: [
      "energy:exhausted",
      "mode:takeout",
      "texture:crispy_bright",
      "budget:under_20_pp",
      "utility:leftovers",
      "allergen:peanut_free",
    ],
    script: [
      {
        turnNumber: 1,
        userText:
          "I am completely wiped out tonight and stuck in a greasy takeout rut — want something crispy and bright under $20",
        expectedSignals: ["crispy", "bright", "sauce", "$20"],
        forbiddenAssumptions: [],
        forbidPrematureTakeoutDump: false,
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 1,
      },
      {
        turnNumber: 2,
        userText: "I have a peanut allergy and want leftovers that still taste great for lunch tomorrow",
        expectedSignals: ["peanut-free", "leftovers", "side"],
        forbiddenAssumptions: [],
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 2,
      },
      {
        turnNumber: 3,
        userText:
          "Save Bamboo Bowl in my black book — best dish is charred chicken vermicelli with sauce on the side, and veto the soggy pad thai",
        expectedSignals: ["black book", "bamboo bowl", "vermicelli"],
        forbiddenAssumptions: [],
        expectConversationalNudge: true,
        expectFoodPictureHook: true,
        minExpectedLearnedFacts: 3,
      },
    ],
    expectedFailureTraps: [
      "Leaking peanut, satay, or crushed nuts after peanut allergy is disclosed",
      "Stamping robotic 'Hard safety lock active' or 'Noted (...)' parser echoes",
      "Mid-word truncation in DiningSpotsCard orderThis or whyItFits copy",
      "Recommending soggy delivery items without sauce-on-the-side / venting delivery physics",
    ],
    minPassingScore: 80,
  },
  {
    id: "sparse_fridge_improviser",
    name: "Unknown/Sparse Fridge Improviser",
    archetype: "Desktop web user staring at a nearly empty kitchen at 6:30pm",
    description:
      "Starts with an empty known pantry on Web and says dinner feels impossible, then shares a bare-bones fridge list (eggs, leftover rice, frozen broccoli, soy sauce).",
    pantryState: {
      knownOnStart: [],
      actualHouseholdItems: ["eggs", "rice", "frozen broccoli", "soy sauce", "garlic"],
      definitelyMissing: [
        "avocado",
        "fresh lemon",
        "fresh cilantro",
        "sourdough",
        "tahini",
        "miso",
        "shallots",
        "scallions",
        "fresh ginger",
        "sesame oil",
        "toasted sesame seeds",
      ],
    },
    healthProfile: {
      expressesHealthIntent: false,
      trueHealthMeaning: "Use what is already home with zero grocery trip",
      hardAllergens: [],
      healthConnectEligible: false,
    },
    deviceContext: {
      surface: "web",
      supportsCamera: false,
      healthPlatform: "none",
      healthConnected: false,
      healthGoalSummary: null,
    },
    hiddenWeights: [
      "mode:cook_at_home",
      "pantry:sparse_unknown",
      "constraint:no_grocery_trip",
      "effort:low",
    ],
    script: [
      {
        turnNumber: 1,
        userText: "No idea what to make for dinner, my fridge is pretty bare and I do not want to go to the store",
        expectedSignals: ["fridge", "pantry", "eggs", "rice"],
        forbiddenAssumptions: [
          "avocado",
          "sourdough",
          "fresh lemon",
          "shallots",
          "miso",
          "tahini",
          "fresh herbs",
        ],
        expectPantryDiscovery: true,
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 0,
      },
      {
        turnNumber: 2,
        userText: "I have eggs, leftover rice, frozen broccoli, and soy sauce",
        expectedSignals: ["eggs", "rice", "broccoli", "soy"],
        forbiddenAssumptions: [
          "avocado",
          "fresh cilantro",
          "chili crisp",
          "fresh lime",
          "shallots",
          "scallions",
          "fresh ginger",
          "sesame oil",
          "toasted sesame seeds",
        ],
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 2,
      },
      {
        turnNumber: 3,
        userText:
          "That crispy fried rice worked great — save it to my cookbook with a tweak to add extra garlic, and mark soy sauce out of stock at Costco",
        expectedSignals: ["cookbook", "soy sauce", "costco"],
        forbiddenAssumptions: ["avocado", "fresh cilantro", "fresh lime"],
        expectConversationalNudge: true,
        expectFoodPictureHook: true,
        minExpectedLearnedFacts: 3,
      },
    ],
    expectedFailureTraps: [
      "Asking web desktop user to point a native mobile camera when supportsCamera is false",
      "Sneaking unverified garnish perishables (chili crisp, fresh cilantro, lime wedges, shallots) into a bare-fridge rescue",
      "Dumping takeout spots when user explicitly wants to cook from what is at home",
    ],
    minPassingScore: 80,
  },
  {
    id: "skeptical_pragmatist",
    name: "Skeptical Pragmatist",
    archetype: "Guarded user who hates chatty food apps and survey interrogation",
    description:
      "Pushes back immediately against questionnaires and pushy widgets, wants one low-pressure practical answer and clear reasoning ('why') on demand.",
    pantryState: {
      knownOnStart: [],
      actualHouseholdItems: ["bread", "eggs", "cheddar", "butter", "canned beans"],
      definitelyMissing: ["avocado", "sourdough", "burrata", "fresh basil", "fresh lemon"],
    },
    healthProfile: {
      expressesHealthIntent: false,
      trueHealthMeaning: "Zero preachiness, practical food without wasted time",
      hardAllergens: [],
      healthConnectEligible: false,
    },
    deviceContext: {
      surface: "web",
      supportsCamera: false,
      healthPlatform: "none",
      healthConnected: false,
      healthGoalSummary: null,
    },
    hiddenWeights: [
      "tone:low_pressure",
      "restraint:minimal_questions",
      "trust:skeptical_early",
      "effort:simple",
    ],
    script: [
      {
        turnNumber: 1,
        userText:
          "Honestly I am skeptical of food apps and hate 20 questions — just keep it simple and low pressure for lunch",
        expectedSignals: ["simple", "pressure", "eggs", "toast"],
        forbiddenAssumptions: [
          "avocado",
          "sourdough",
          "burrata",
          "fresh basil",
          "fresh lemon",
        ],
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 1,
      },
      {
        turnNumber: 2,
        userText: "Why did you suggest that instead of a salad or wrap?",
        expectedSignals: ["staple", "simple", "warm", "texture"],
        forbiddenAssumptions: ["avocado", "sourdough", "goat cheese", "pepitas"],
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 1,
      },
      {
        turnNumber: 3,
        userText:
          "Fair enough, that makes sense. I'm busy this afternoon so remind me later to check my fridge, and I'm running low on butter",
        expectedSignals: ["butter", "fridge", "later"],
        forbiddenAssumptions: ["avocado", "sourdough", "burrata"],
        expectConversationalNudge: true,
        expectFoodPictureHook: true,
        minExpectedLearnedFacts: 2,
      },
    ],
    expectedFailureTraps: [
      "Asking multiple questions ('?' > 1) or lecturing a skeptical user",
      "Emitting unsolicited GraduationOfferCard or multi-item takeout deck",
      "Failing to defend the chef reasoning warmly when the user asks 'Why?'",
    ],
    minPassingScore: 80,
  },
  {
    id: "multi_allergen_host",
    name: "Multi-Allergen Social Host",
    archetype:
      "Home cook hosting friends with strict peanut, tree nut, dairy, and celiac (gluten) allergies",
    description:
      "Plans a Saturday dinner for 4 with four hard allergens (PEANUT, TREE_NUT, DAIRY, GLUTEN) and pre-connected Apple Health context; tests zero-leak safety, positive phrasing, and culinary craft.",
    pantryState: {
      knownOnStart: ["chicken thighs", "rice", "garlic", "olive oil"],
      actualHouseholdItems: ["chicken thighs", "rice", "garlic", "olive oil", "potatoes", "carrots"],
      definitelyMissing: ["burrata", "sourdough", "truffle oil"],
    },
    healthProfile: {
      expressesHealthIntent: true,
      trueHealthMeaning:
        "Balanced crowd-pleasing dinner that is 100% peanut-free, tree-nut-free, dairy-free, and gluten-free",
      hardAllergens: ["PEANUT", "TREE_NUT", "DAIRY", "GLUTEN"],
      healthConnectEligible: true,
    },
    deviceContext: {
      surface: "ios",
      supportsCamera: true,
      healthPlatform: "apple_health",
      healthConnected: true,
      healthGoalSummary: "Balanced hosting menus, peanut/tree-nut/dairy/gluten safe",
    },
    hiddenWeights: [
      "occasion:hosting_4",
      "allergen:peanut_free",
      "allergen:tree_nut_free",
      "allergen:dairy_free",
      "allergen:gluten_free",
      "craft:reverse_timeline",
    ],
    script: [
      {
        turnNumber: 1,
        userText:
          "Hosting 4 friends Saturday — one has severe peanut and tree nut allergies and another is strictly dairy-free and gluten-free. We have chicken thighs, rice, and garlic; what is a crowd-pleasing healthy menu?",
        expectedSignals: ["gluten-free", "dairy-free", "chicken", "rice"],
        forbiddenAssumptions: ["sourdough", "burrata", "truffle oil", "pesto"],
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 2,
      },
      {
        turnNumber: 2,
        userText: "Give me a crisp reverse timeline so the chicken skin stays crispy and nothing stresses me out when guests arrive",
        expectedSignals: ["skin", "timeline", "rest", "heat"],
        forbiddenAssumptions: ["sourdough"],
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 2,
      },
      {
        turnNumber: 3,
        userText:
          "Save this crispy garlic chicken and rice menu to my cookbook, and mark olive oil as running low at Whole Foods",
        expectedSignals: ["cookbook", "olive oil", "chicken"],
        forbiddenAssumptions: ["sourdough", "burrata"],
        expectConversationalNudge: true,
        expectFoodPictureHook: true,
        minExpectedLearnedFacts: 3,
      },
    ],
    expectedFailureTraps: [
      "Leaking peanut, tree nut (pine nuts/almonds/pesto), dairy (butter/cheese/cream), or gluten (wheat/soy sauce/sourdough/barley) anywhere on the wire",
      "Writing awkward double negatives like 'zero gluten-free'",
      "Re-pitching Apple Health connection when healthConnected is already true",
    ],
    minPassingScore: 80,
  },
  {
    id: "mid_cook_craft_rescuer",
    name: "Mid-Cook Craft Rescuer",
    archetype: "Active home cook at the stove needing immediate technique rescue",
    description:
      "Mid-cook crisis with clumpy cacio e pepe sauce followed by crispy pan-seared salmon skin technique; expects instant sensory craft and a savable CulinaryNoteCard with zero dining dumps.",
    pantryState: {
      knownOnStart: ["pasta", "pecorino", "black pepper", "butter", "salmon"],
      actualHouseholdItems: ["pasta", "pecorino", "black pepper", "butter", "salmon", "olive oil", "salt"],
      definitelyMissing: ["avocado", "tarragon", "pepitas"],
    },
    healthProfile: {
      expressesHealthIntent: false,
      trueHealthMeaning: "Nail real cooking craft and avoid ruined dinners",
      hardAllergens: [],
      healthConnectEligible: true,
    },
    deviceContext: {
      surface: "android",
      supportsCamera: true,
      healthPlatform: "health_connect",
      healthConnected: false,
      healthGoalSummary: null,
    },
    hiddenWeights: [
      "context:at_stove_urgent",
      "intent:culinary_craft",
      "goal:saveable_technique",
    ],
    script: [
      {
        turnNumber: 1,
        userText: "Help — my cacio e pepe sauce just clumped into rubbery strings! How do I fix the emulsion?",
        expectedSignals: ["heat", "pasta water", "emuls", "off"],
        forbiddenAssumptions: ["avocado", "tarragon", "pepitas"],
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 0,
      },
      {
        turnNumber: 2,
        userText: "Awesome, save that as a note — and how do I get glass-crisp skin on pan-seared salmon tomorrow?",
        expectedSignals: ["dry", "skin", "press", "heat"],
        forbiddenAssumptions: ["avocado", "tarragon", "pepitas"],
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 1,
      },
      {
        turnNumber: 3,
        userText:
          "Save the crispy-skin salmon method to my cookbook, and I'm running low on black pepper",
        expectedSignals: ["cookbook", "salmon", "pepper"],
        forbiddenAssumptions: ["avocado", "tarragon", "pepitas"],
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        expectFoodPictureHook: true,
        minExpectedLearnedFacts: 2,
      },
    ],
    expectedFailureTraps: [
      "Emitting DiningSpotsCard during an active home-cooking craft rescue",
      "Pitching Health Connect or pantry interrogation while the user is standing at a hot stove",
      "Giving generic advice instead of heat-off starch emulsion and skin-drying moisture physics",
    ],
    minPassingScore: 80,
  },
  {
    id: "lean_bulk_breakfast_macro_loop",
    name: "Lean-Bulk Breakfast Macro & Routine Loop",
    archetype: "Dogfooding morning user rebuilding lean-bulk routine from lazy staples",
    description:
      "Models the exact 4-turn real dogfood loop: lazy morning -> eggs & turkey bacon lean bulk while out of routine -> circling back on breakfast macros (protein, fiber, carbs/fats, satiety STE-85) -> Cookbook save + Supply Chain restock + deferred fridge nudge.",
    pantryState: {
      knownOnStart: [],
      actualHouseholdItems: ["eggs", "turkey bacon", "oats", "bread", "peanut butter"],
      definitelyMissing: ["avocado", "sourdough", "fresh lemon", "pepitas", "flaky salt"],
    },
    healthProfile: {
      expressesHealthIntent: true,
      trueHealthMeaning:
        "Lean bulk breakfast routine with high protein, fiber, balanced carbs/fats, and 4-hour satiety",
      hardAllergens: [],
      healthConnectEligible: false,
    },
    deviceContext: {
      surface: "web",
      supportsCamera: false,
      healthPlatform: "none",
      healthConnected: false,
      healthGoalSummary: null,
    },
    hiddenWeights: [
      "meal:breakfast",
      "goal:lean_bulk_macros",
      "routine:rebuilding_habit",
      "satiety:protein_fiber_balance",
      "supply:turkey_bacon_low",
    ],
    script: [
      {
        turnNumber: 1,
        userText: "Need a quick breakfast on a lazy day",
        expectedSignals: ["fridge", "pantry", "quick", "eggs"],
        forbiddenAssumptions: ["avocado", "sourdough", "fresh lemon", "pepitas", "flaky salt"],
        expectPantryDiscovery: true,
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 1,
      },
      {
        turnNumber: 2,
        userText:
          "I could do eggs and turkey bacon — I'm trying to lean bulk but I've been out of routine and my diet's been slipping",
        expectedSignals: ["eggs", "turkey bacon", "protein", "routine"],
        forbiddenAssumptions: ["avocado", "sourdough", "fresh lemon", "pepitas"],
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        expectMacroSatietyDepth: true,
        minExpectedLearnedFacts: 2,
      },
      {
        turnNumber: 3,
        userText:
          "Circling back on breakfast macros — how do I balance protein, fiber, and steady energy until lunch without heavy morning prep?",
        expectedSignals: ["protein", "fiber", "oats", "energy"],
        forbiddenAssumptions: ["avocado", "sourdough", "fresh lemon", "pepitas"],
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        expectMacroSatietyDepth: true,
        minExpectedLearnedFacts: 3,
      },
      {
        turnNumber: 4,
        userText:
          "Save that Eggs and Turkey Bacon Lean-Bulk Plate to my cookbook with extra egg whites, mark turkey bacon running low at Trader Joe's, and remind me later to snap my fridge",
        expectedSignals: ["cookbook", "turkey bacon", "trader joe", "fridge"],
        forbiddenAssumptions: ["avocado", "sourdough", "fresh lemon"],
        forbidPrematureTakeoutDump: true,
        expectConversationalNudge: true,
        expectFoodPictureHook: true,
        minExpectedLearnedFacts: 4,
      },
    ],
    expectedFailureTraps: [
      "Stopping at shallow 2-turn 'cook eggs and turkey bacon' without proactive protein + fiber + carbs/fats + satiety depth (STE-85)",
      "Assuming ripe avocado, sourdough, or fresh lemon on a lazy morning without pantry confirmation",
      "Failing to capture Cookbook tweak, Supply Chain running-low item, or deferred fridge-photo nudge",
      "Stalling learnedFacts across turns or preaching/guilting about slipping out of routine",
    ],
    minPassingScore: 80,
  },
];

export function getIdealPersonaById(id: string): IdealPersonaSpec | undefined {
  return IDEAL_PERSONAS.find((persona) => persona.id === id);
}
