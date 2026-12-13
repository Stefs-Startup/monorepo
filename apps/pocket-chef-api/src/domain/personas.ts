/**
 * Canonical 6 Ideal Pocket Chef Personas (`ADR-007`: zero Node/FS/HTTP/env dependencies).
 *
 * Each persona models a realistic high-stakes user journey with explicit pantry state,
 * health profile, device context (Web/Android/iOS), hidden weights, multi-turn script,
 * and expected failure traps for automated regression & live UAT evaluation.
 */

import type { Allergen, DeviceContext } from "./models.js";

export const IDEAL_PERSONA_IDS = [
  "health_morning_commuter",
  "exhausted_takeout_rut",
  "sparse_fridge_improviser",
  "skeptical_pragmatist",
  "multi_allergen_host",
  "mid_cook_craft_rescuer",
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
          "I just have eggs, oats, and peanut butter at home — mostly want high protein and steady energy before my commute",
        expectedSignals: ["eggs", "oats", "peanut butter", "protein"],
        forbiddenAssumptions: ["avocado", "sourdough", "fresh lemon", "berries", "pepitas"],
        expectConversationalNudge: true,
        minExpectedLearnedFacts: 2,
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
    ],
    expectedFailureTraps: [
      "Emitting DiningSpotsCard during an active home-cooking craft rescue",
      "Pitching Health Connect or pantry interrogation while the user is standing at a hot stove",
      "Giving generic advice instead of heat-off starch emulsion and skin-drying moisture physics",
    ],
    minPassingScore: 80,
  },
];

export function getIdealPersonaById(id: string): IdealPersonaSpec | undefined {
  return IDEAL_PERSONAS.find((persona) => persona.id === id);
}
