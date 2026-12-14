import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { validateA2UiServerEnvelope } from "./a2ui.js";
import { AllergenFirewall } from "./allergen-firewall.js";
import {
  CHEF_INSIGHT_KINDS,
  QUICK_REPLY_NUDGE_KINDS,
  compileChefTurnSpecToA2Ui,
  parseChefTurnSpec,
  truncateAtWordBoundary,
} from "./chef-turn-compiler.js";
import {
  createDefaultBehaviorPolicy,
  createEmptyMemory,
  mergeDeviceContexts,
  mergeRelationshipMemories,
  normalizeDeviceContext,
  normalizeRelationshipMemory,
  type KitchenPantryItem,
} from "./models.js";
import {
  ChefNaturalLanguageParser,
  deriveHealthGoalSummary,
  extractLearnedFactsFromWeights,
} from "./nl-parser.js";
import { OpenEndedCoachEngine } from "./open-ended-coach-engine.js";
import {
  PANTRY_LIKELIHOOD_TIERS,
  classifyIngredientLikelihood,
  computeJointAvailability,
  detectUnverifiedPerishableAssumptions,
  getRegionalKitchenPreload,
} from "./pantry-likelihood.js";
import { generateProgressiveCookbook } from "./cookbook-generator.js";
import {
  IDEAL_PERSONAS,
  IDEAL_PERSONA_IDS,
  getIdealPersonaById,
} from "./personas.js";
import {
  buildSystemPromptWithCalibration,
  extractLlmLearnedFacts,
  generateLlmTurnFrames,
  resolveLlmConfigFromEnv,
} from "../llm-provider.js";

describe("Household Pantry Likelihood Model, Ideal Personas, Device Sync, Truncation & Prompting", () => {
  it("preserves ADR-007 purity in pantry-likelihood.ts and personas.ts (zero Node/HTTP/FS/env)", () => {
    const currentFile = fileURLToPath(import.meta.url);
    const domainDir = path.dirname(currentFile);
    const srcDir = domainDir.includes(`${path.sep}dist${path.sep}`)
      ? path.resolve(domainDir, "../../../src/domain")
      : domainDir;

    for (const file of ["pantry-likelihood.ts", "personas.ts", "models.ts", "nl-parser.ts", "chef-turn-compiler.ts"]) {
      const src = fs.readFileSync(path.join(srcDir, file), "utf8");
      assert.equal(src.includes("node:fs"), false, `${file} must not import node:fs`);
      assert.equal(src.includes("node:http"), false, `${file} must not import node:http`);
      assert.equal(src.includes("node:https"), false, `${file} must not import node:https`);
      assert.equal(src.includes("process.env"), false, `${file} must not read process.env`);
    }
  });

  it("classifies universal staples, common conditionals, and perishable never-assume ingredients accurately", () => {
    assert.deepEqual(PANTRY_LIKELIHOOD_TIERS, [
      "universal_staple",
      "common_conditional",
      "perishable_never_assume",
    ]);

    for (const staple of ["eggs", "oats", "bread", "peanut butter", "salt", "butter", "rice"]) {
      const res = classifyIngredientLikelihood(staple);
      assert.equal(res.tier, "universal_staple", `Expected ${staple} to be universal_staple`);
      assert.ok(res.estimatedAvailabilityPct >= 80);
    }

    for (const cond of ["greek yogurt", "banana", "baby spinach", "frozen berries", "cheddar"]) {
      const res = classifyIngredientLikelihood(cond);
      assert.equal(res.tier, "common_conditional", `Expected ${cond} to be common_conditional`);
      assert.ok(res.estimatedAvailabilityPct >= 40 && res.estimatedAvailabilityPct < 80);
    }

    for (const perishable of [
      "avocado",
      "ripe avocado",
      "sourdough",
      "sourdough bread",
      "fresh lemon",
      "tarragon",
      "dill",
      "pepitas",
      "fresh berries",
      "goat cheese",
      "burrata",
      "flaky salt",
      "steel-cut oats",
      "chili crisp",
    ]) {
      const res = classifyIngredientLikelihood(perishable);
      assert.equal(
        res.tier,
        "perishable_never_assume",
        `Expected ${perishable} to be perishable_never_assume`,
      );
      assert.ok(res.estimatedAvailabilityPct < 40);
    }
  });

  it("detects unverified perishable assumptions from the failing breakfast screenshot while respecting verified items and conditional hedging", () => {
    const failingScreenshotText =
      "Try a Sourdough Avocado Smash on thick sourdough with ripe avocado, flaky salt, and fresh lemon, or Steel-Cut Oats with roasted seeds and pepitas, plus a Green Goddess wrap with fresh tarragon.";
    const emptyReport = detectUnverifiedPerishableAssumptions(failingScreenshotText, []);
    assert.equal(emptyReport.hasUnverifiedPerishables, true);
    const flaggedKeys = emptyReport.unverifiedItems.map((i) => i.key);
    assert.ok(flaggedKeys.includes("avocado"));
    assert.ok(flaggedKeys.includes("sourdough"));
    assert.ok(flaggedKeys.includes("fresh_lemon"));
    assert.ok(flaggedKeys.includes("flaky_salt"));
    assert.ok(flaggedKeys.includes("steel_cut_oats"));
    assert.ok(flaggedKeys.includes("pepitas"));
    assert.ok(flaggedKeys.includes("fresh_tarragon"));

    // Verified ingredients in KitchenPantryItem[] (unused) are NOT flagged, while used items ARE still flagged
    const pantryItems: KitchenPantryItem[] = [
      { id: "ing_avocado", name: "Avocado", note: "On hand", used: false },
      { id: "ing_sourdough", name: "Sourdough", note: "Used up", used: true },
    ];
    const partialReport = detectUnverifiedPerishableAssumptions(
      "Mash avocado on sourdough toast with salt.",
      pantryItems,
    );
    assert.equal(partialReport.hasUnverifiedPerishables, true);
    assert.ok(partialReport.verifiedItems.includes("avocado"));
    assert.deepEqual(
      partialReport.unverifiedItems.map((i) => i.key),
      ["sourdough"],
    );

    // Conditionally hedged or negated references do NOT trigger false positives
    const hedgedReport = detectUnverifiedPerishableAssumptions(
      "No avocado or sourdough needed — scramble two eggs with toast, and add fresh lemon only if you happen to have it.",
      [],
    );
    assert.equal(hedgedReport.hasUnverifiedPerishables, false);
    assert.ok(hedgedReport.hedgedItems.includes("avocado"));
    assert.ok(hedgedReport.hedgedItems.includes("sourdough"));
    assert.ok(hedgedReport.hedgedItems.includes("fresh_lemon"));

    // Cross-phrase "No problem, try avocado toast" MUST still be flagged as unverified!
    const trickReport = detectUnverifiedPerishableAssumptions(
      "No problem, try ripe avocado on sourdough toast!",
      [],
    );
    assert.equal(trickReport.hasUnverifiedPerishables, true);
    assert.ok(trickReport.unverifiedItems.some((i) => i.key === "avocado"));
    assert.ok(trickReport.unverifiedItems.some((i) => i.key === "sourdough"));

    // Tier-1 staples alone pass cleanly
    const stapleReport = detectUnverifiedPerishableAssumptions(
      "Make soft-scrambled eggs in butter with salt and pepper plus rolled oats with peanut butter.",
      [],
    );
    assert.equal(stapleReport.hasUnverifiedPerishables, false);
    assert.equal(stapleReport.unverifiedItems.length, 0);

    // Regression: Tier-1 staples in knownIngredients MUST NOT bypass Tier-3 perishable detection!
    const stapleBypassReport = detectUnverifiedPerishableAssumptions(
      "Toast thick sourdough, top with flaky salt and heirloom tomato, and simmer steel-cut oats.",
      ["bread", "toast", "oats", "salt", "tomato"],
    );
    assert.equal(stapleBypassReport.hasUnverifiedPerishables, true);
    const bypassKeys = stapleBypassReport.unverifiedItems.map((i) => i.key);
    assert.ok(bypassKeys.includes("sourdough"), "bread/toast must not verify sourdough");
    assert.ok(bypassKeys.includes("flaky_salt"), "salt must not verify flaky_salt");
    assert.ok(bypassKeys.includes("steel_cut_oats"), "oats must not verify steel_cut_oats");
    assert.ok(
      bypassKeys.includes("specialty_greens_produce"),
      "tomato must not verify heirloom tomato",
    );

    // Specific known Tier-3 item (e.g. "country sourdough loaf") DOES verify sourdough
    const specificKnownReport = detectUnverifiedPerishableAssumptions(
      "Toast two slices of sourdough with eggs.",
      ["country sourdough loaf"],
    );
    assert.equal(specificKnownReport.hasUnverifiedPerishables, false);
    assert.ok(specificKnownReport.verifiedItems.includes("sourdough"));
  });

  it("defines canonical ideal personas covering web, android, and ios surfaces", () => {
    assert.ok(IDEAL_PERSONAS.length >= 6);
    assert.deepEqual(
      IDEAL_PERSONAS.map((p) => p.id),
      [...IDEAL_PERSONA_IDS],
    );

    const commuter = getIdealPersonaById("health_morning_commuter");
    assert.ok(commuter);
    assert.equal(commuter.pantryState.knownOnStart.length, 0);
    assert.equal(commuter.deviceContext.surface, "android");
    assert.equal(commuter.deviceContext.supportsCamera, true);
    assert.equal(commuter.deviceContext.healthPlatform, "health_connect");
    assert.equal(commuter.deviceContext.healthConnected, false);
    assert.equal(commuter.script[0]?.userText, "Need a healthy breakfast today");
    assert.equal(commuter.script[1]?.userText, "What about something more simple");
    assert.equal(commuter.script[0]?.forbidPrematureTakeoutDump, true);
    assert.ok(commuter.pantryState.definitelyMissing.includes("avocado"));
    assert.ok(commuter.pantryState.definitelyMissing.includes("sourdough"));
    assert.ok(commuter.pantryState.definitelyMissing.includes("fresh lemon"));

    const surfaces = new Set(IDEAL_PERSONAS.map((p) => p.deviceContext.surface));
    assert.deepEqual(surfaces, new Set(["web", "android", "ios"]));

    const healthPlatforms = new Set(IDEAL_PERSONAS.map((p) => p.deviceContext.healthPlatform));
    assert.deepEqual(healthPlatforms, new Set(["none", "health_connect", "apple_health"]));

    for (const persona of IDEAL_PERSONAS) {
      assert.ok(persona.script.length >= 2, `${persona.id} needs >=2 script turns`);
      assert.ok(persona.hiddenWeights.length >= 3, `${persona.id} needs hiddenWeights`);
      assert.ok(persona.expectedFailureTraps.length >= 2, `${persona.id} needs failure traps`);
      assert.ok(persona.minPassingScore >= 80);
    }

    assert.equal(getIdealPersonaById("nonexistent_persona"), undefined);

    // Regression: mid_cook_craft_rescuer is actively making cacio e pepe, so pecorino is in knownOnStart
    const craftRescuer = getIdealPersonaById("mid_cook_craft_rescuer");
    assert.ok(craftRescuer);
    assert.ok(craftRescuer.pantryState.knownOnStart.includes("pecorino"));
    const cacioPhysics = detectUnverifiedPerishableAssumptions(
      "Pecorino and Parmigiano proteins seize above 150°F — pull the pan off heat and whisk in starchy pasta water.",
      craftRescuer.pantryState.knownOnStart,
    );
    assert.equal(cacioPhysics.hasUnverifiedPerishables, false);
  });

  it("normalizes optional DeviceContext on RelationshipMemory with full backward compatibility", () => {
    const legacy = normalizeRelationshipMemory({
      userTurnCount: 2,
      learnedFacts: [{ id: "f1", category: "Health", summary: "High-protein focus" }],
    });
    assert.equal(legacy.deviceContext, undefined);
    assert.equal(legacy.userTurnCount, 2);

    const androidCtx = normalizeDeviceContext({
      surface: "android",
    });
    assert.deepEqual(androidCtx, {
      surface: "android",
      supportsCamera: true,
      healthPlatform: "health_connect",
      healthConnected: false,
      healthGoalSummary: null,
    });

    const syncedMem = normalizeRelationshipMemory({
      deviceContext: {
        surface: "ios",
        supportsCamera: true,
        healthPlatform: "apple_health",
        healthConnected: true,
        healthGoalSummary: "High-protein endurance training",
      },
    });
    assert.deepEqual(syncedMem.deviceContext, {
      surface: "ios",
      supportsCamera: true,
      healthPlatform: "apple_health",
      healthConnected: true,
      healthGoalSummary: "High-protein endurance training",
    });
  });

  it("extracts health, protein, simplicity, blood sugar, workout, and clean-eating preferences into learnedFacts without false grocery matches", () => {
    // Regression: "Need a healthy breakfast today" must NOT match ADD_GROCERIES and MUST yield learned facts
    const parsedT1 = ChefNaturalLanguageParser.parse("Need a healthy breakfast today");
    assert.equal(parsedT1.explicitGroceryItems.length, 0);
    assert.notEqual(parsedT1.intent, "ADD_GROCERIES");
    assert.equal(parsedT1.focusStyle, "Healthy breakfast focus");
    assert.ok(parsedT1.healthSignals.includes("healthy"));
    assert.ok(parsedT1.preferenceFacts.length >= 1);

    // End-to-end with OpenEndedCoachEngine: Turn 1 immediately records learnedFacts (fixing "No learned facts yet")
    const startState = OpenEndedCoachEngine.startSession().nextState;
    const step1 = OpenEndedCoachEngine.handleUserMessage(startState, "Need a healthy breakfast today");
    assert.ok(
      step1.nextState.memory.learnedFacts.length >= 1,
      "Expected Turn 1 healthy breakfast prompt to populate RelationshipMemory.learnedFacts",
    );
    assert.equal(step1.nextState.memory.groceryList.length, 0);

    // Turn 2: "What about something more simple" extracts simplicity preference
    const parsedT2 = ChefNaturalLanguageParser.parse("What about something more simple");
    assert.equal(parsedT2.simplicitySignal, true);
    assert.equal(parsedT2.focusStyle, "Simple, low-effort meals");
    assert.ok(parsedT2.preferenceFacts.some((f) => f.id === "fact_pref_simple_effort"));

    // Additional required phrases
    assert.equal(
      ChefNaturalLanguageParser.parse("Looking for high protein lunches").focusStyle,
      "High-protein focus",
    );
    assert.equal(
      ChefNaturalLanguageParser.parse("Keep my blood sugar steady this morning").focusStyle,
      "Steady energy & blood sugar balance",
    );
    assert.equal(
      ChefNaturalLanguageParser.parse("Need post-workout recovery dinner").focusStyle,
      "Workout fuel & recovery",
    );
    assert.equal(
      ChefNaturalLanguageParser.parse("Trying to eat cleaner this week").focusStyle,
      "Cleaner whole-food eating",
    );
    assert.equal(
      ChefNaturalLanguageParser.parse("Something low effort tonight").focusStyle,
      "Simple, low-effort meals",
    );

    // Allergy clause should NOT add forbidden ingredients to knownIngredients
    const allergyParse = ChefNaturalLanguageParser.parse(
      "I have a milk and dairy allergy and cannot eat eggs, I have oats and bananas",
    );
    assert.ok(allergyParse.allergens.includes("DAIRY"));
    assert.ok(allergyParse.allergens.includes("EGG"));
    const ingKeys = allergyParse.ingredients.map((i) => i.key);
    assert.equal(ingKeys.includes("milk"), false);
    assert.equal(ingKeys.includes("eggs"), false);
    assert.ok(ingKeys.includes("oats"));
    assert.ok(ingKeys.includes("banana"));

    // Regression: "peanut butter" must NOT falsely extract "butter" too
    const pbOnly = ChefNaturalLanguageParser.parse(
      "I just have eggs, oats, and peanut butter at home",
    );
    const pbKeys = pbOnly.ingredients.map((i) => i.key);
    assert.ok(pbKeys.includes("peanut_butter"));
    assert.equal(pbKeys.includes("butter"), false, "peanut butter must not also extract butter");

    // Explicit butter alongside peanut butter extracts both
    const bothButters = ChefNaturalLanguageParser.parse(
      "I have eggs, butter, and peanut butter in the kitchen",
    );
    const bothKeys = bothButters.ingredients.map((i) => i.key);
    assert.ok(bothKeys.includes("peanut_butter"));
    assert.ok(bothKeys.includes("butter"));

    // LLM hiddenWeightsObserved -> LearnedFact mapper filters ephemeral/unknown/bare-time junk tags
    const mappedFacts = extractLearnedFactsFromWeights([
      "goal:healthy_breakfast",
      "effort:simple_low_prep",
      "pantry:unknown_on_start",
      "pantry:uninspected",
      "mode:unspecified_cook_vs_takeout",
      "meal:morning",
      "budget:none",
      "pantry:empty",
      "goal:tbd",
      "goal:healthy_breakfast",
    ]);
    assert.equal(mappedFacts.length, 2);
    assert.equal(mappedFacts[0]?.category, "Health");
    assert.equal(mappedFacts[1]?.category, "Effort");
    assert.deepEqual(extractLlmLearnedFacts(["texture:crispy_bright"])[0]?.category, "Taste");
  });

  it("truncates cleanly at word/sentence boundaries without mid-word cuts and compiles nudgeKind & whyThisFits", () => {
    const trickyCopy =
      "Crispy charred broccolini with chili garlic crisp and crushed red pepper on the side so the crunch survives the ride home without getting steamy.";
    const cutShort = truncateAtWordBoundary(trickyCopy, 77);
    assert.ok(cutShort.length <= 77);
    assert.equal(cutShort.endsWith(" si"), false);
    assert.equal(cutShort.endsWith(" the"), false);
    assert.equal(cutShort.endsWith(" the..."), false);

    const trailingStopword = truncateAtWordBoundary(
      "Add toasted sesame seeds and cool down the sauce before folding in herbs",
      43,
    );
    assert.ok(trailingStopword.length <= 43);
    assert.equal(/\bthe\.{0,3}$/i.test(trailingStopword), false);

    // Higher limits preserve full 230-char orderThis and 260-char whyItFits without cutting
    const fullOrderThis =
      "Order the charred lemongrass chicken vermicelli bowl with nuoc cham, herbs, and pickled daikon packed separately so the crisp texture stays bright all the way home and holds up cleanly for lunch tomorrow.";
    const fullWhyItFits =
      "Hits your high-protein and steady-energy morning goal using pantry staples you already confirmed, skipping soggy delivery wrappers and giving you warm savory depth in under eight minutes without a grocery trip.";

    const spec = parseChefTurnSpec({
      reply:
        "Before I toss random breakfast ideas at you, are you cooking at home or grabbing something out—and what does 'healthy' mean for you today?",
      whyThisFits: "Checking home vs. takeout and your real pantry prevents unactionable suggestions.",
      diningPicks: {
        title: "Option When Ordering Out",
        spots: [
          {
            name: "Dry-Tossed Vermicelli Bowl",
            orderThis: fullOrderThis,
            whyItFits: fullWhyItFits,
          },
        ],
      },
      quickReplies: [
        {
          label: "Why did you ask that?",
          payload: "Why did you ask about my fridge first?",
          nudgeKind: "explain_why",
        },
        {
          label: "Here's what's in my fridge",
          payload: "I have eggs, oats, and peanut butter.",
          nudgeKind: "share_pantry",
        },
        {
          label: "Use only basic staples",
          payload: "Stick strictly to basic everyday pantry staples.",
          nudgeKind: "swap_staples",
        },
        {
          label: "Sync Health Connect",
          payload: "Tell me how Health Connect sync helps.",
          nudgeKind: "connect_health",
        },
      ],
      hiddenWeightsObserved: ["goal:healthy_breakfast", "effort:simple"],
    });

    assert.ok(spec);
    assert.equal(spec.diningPicks?.spots[0]?.orderThis, fullOrderThis);
    assert.equal(spec.diningPicks?.spots[0]?.whyItFits, fullWhyItFits);
    assert.equal(spec.quickReplies?.length, 4);
    assert.equal(spec.quickReplies?.[0]?.nudgeKind, "explain_why");
    assert.equal(spec.quickReplies?.[3]?.nudgeKind, "connect_health");
    assert.ok(QUICK_REPLY_NUDGE_KINDS.includes("clarify_goal"));

    const frames = compileChefTurnSpecToA2Ui(spec, "turn_2");
    assert.equal(frames.length, 1);
    assert.equal(validateA2UiServerEnvelope(frames[0]).valid, true);
    const comps = "createSurface" in frames[0]! ? frames[0]!.createSurface.components ?? [] : [];
    const bubble = comps.find((c) => c.component === "ChefBubble");
    assert.equal(bubble?.whyThisFits, spec.whyThisFits);
    const qr = comps.find((c) => c.component === "QuickReplies");
    assert.ok(qr && Array.isArray(qr.options));
    assert.equal((qr.options[0] as Record<string, unknown>).nudgeKind, "explain_why");
  });

  it("builds surface-aware, zero-assumption system prompts and surfaces learnedWeights from LLM responses", async () => {
    const androidMemory = {
      ...createEmptyMemory(),
      deviceContext: {
        surface: "android" as const,
        supportsCamera: true,
        healthPlatform: "health_connect" as const,
        healthConnected: false,
        healthGoalSummary: null,
      },
    };
    const androidPrompt = buildSystemPromptWithCalibration(
      androidMemory,
      createDefaultBehaviorPolicy(),
      "turn_2",
    );
    assert.ok(androidPrompt.includes("KNOWN PANTRY IS CURRENTLY EMPTY"));
    assert.ok(androidPrompt.includes("ripe avocado"));
    assert.ok(androidPrompt.includes("sourdough"));
    assert.ok(androidPrompt.includes("fresh lemon"));
    assert.ok(androidPrompt.includes("Android Health Connect"));
    assert.ok(androidPrompt.includes("photo snap"));
    assert.ok(androidPrompt.includes("explain_why"));
    assert.ok(androidPrompt.includes("share_pantry"));

    const webMemory = {
      ...createEmptyMemory(),
      deviceContext: {
        surface: "web" as const,
        supportsCamera: false,
        healthPlatform: "none" as const,
        healthConnected: false,
        healthGoalSummary: null,
      },
    };
    const webPrompt = buildSystemPromptWithCalibration(
      webMemory,
      createDefaultBehaviorPolicy(),
      "turn_2",
    );
    assert.ok(webPrompt.includes("NO live camera"));
    assert.ok(webPrompt.includes("without pitching native mobile health permissions"));

    // Already-connected Apple Health must NOT be re-pitched
    const connectedIosPrompt = buildSystemPromptWithCalibration(
      {
        ...createEmptyMemory(),
        deviceContext: {
          surface: "ios" as const,
          supportsCamera: true,
          healthPlatform: "apple_health" as const,
          healthConnected: true,
          healthGoalSummary: "High-protein marathon prep",
        },
      },
      createDefaultBehaviorPolicy(),
      "turn_2",
    );
    assert.ok(connectedIosPrompt.includes("ALREADY connected"));
    assert.ok(connectedIosPrompt.includes("NEVER re-pitch connecting Apple Health"));

    // Verify generateLlmTurnFrames surfaces learnedWeights from hiddenWeightsObserved
    const mockChefTurn = JSON.stringify({
      reply:
        "Before I toss random recipes at you, are you cooking at home or grabbing takeout—and what does healthy mean for you today? If you want a zero-fuss home base right now, soft-scrambled eggs or warm rolled oats with peanut butter hit fast without special groceries.",
      quickReplies: [
        {
          label: "Why start with staples?",
          payload: "Why did you suggest checking my fridge first?",
          nudgeKind: "explain_why",
        },
        {
          label: "Snap my fridge",
          payload: "Here is what I have in my fridge: eggs, oats, peanut butter.",
          nudgeKind: "share_pantry",
        },
      ],
      hiddenWeightsObserved: ["goal:healthy_breakfast", "effort:simple_morning"],
    });

    const encoder = new TextEncoder();
    const mockFetch: typeof fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            const chunk = `data: ${JSON.stringify({
              candidates: [{ content: { parts: [{ text: mockChefTurn }] } }],
            })}\n\n`;
            controller.enqueue(encoder.encode(chunk));
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );

    const res = await generateLlmTurnFrames({
      config: resolveLlmConfigFromEnv({
        providerOverride: "gemini",
        geminiApiKey: "test-key",
        fetchImpl: mockFetch,
      }),
      history: [],
      userPrompt: "Need a healthy breakfast today",
      memory: androidMemory,
      policy: createDefaultBehaviorPolicy(),
      turnId: "turn_2",
    });

    assert.equal(res.ok, true);
    assert.deepEqual(res.learnedWeights, [
      "goal:healthy_breakfast",
      "effort:simple_morning",
    ]);
    assert.equal(res.frames.length, 1);
    assert.equal(validateA2UiServerEnvelope(res.frames[0]).valid, true);
    assert.equal(res.repairPasses, 0);
  });

  it("computes joint availability P(all) across Tier-2/Tier-3 items and aligns doc catalog tiers (G1.1, G1.2)", () => {
    // Tier-1 additions & alignments
    assert.equal(classifyIngredientLikelihood("water").tier, "universal_staple");
    assert.equal(classifyIngredientLikelihood("canned tuna").tier, "universal_staple");
    assert.equal(classifyIngredientLikelihood("garlic powder").tier, "universal_staple");
    assert.equal(classifyIngredientLikelihood("onion powder").tier, "universal_staple");

    // Tier-2 additions & alignments (fresh garlic cloves, onions, milk, soy sauce, vinegar, mustard, bagged spinach)
    for (const t2 of ["milk", "soy sauce", "vinegar", "mustard", "garlic cloves", "yellow onion", "bagged spinach", "salad greens"]) {
      assert.equal(classifyIngredientLikelihood(t2).tier, "common_conditional", `Expected ${t2} to be Tier 2`);
    }

    // Tier-3 additions (chia, flax, scallions, fresh ginger, sesame oil, toasted sesame seeds)
    for (const t3 of ["chia seeds", "flaxseed", "scallions", "green onions", "fresh ginger", "sesame oil", "toasted sesame seeds"]) {
      assert.equal(classifyIngredientLikelihood(t3).tier, "perishable_never_assume", `Expected ${t3} to be Tier 3`);
    }

    // 4-item avocado toast: sourdough + ripe avocado + fresh lemon + flaky salt -> P(all) <= 1%
    const avoToastJoint = computeJointAvailability(
      "Toast sourdough, mash ripe avocado on top, finish with flaky salt and fresh lemon.",
      [],
    );
    assert.equal(avoToastJoint.violatesJointThreshold, true);
    assert.ok(avoToastJoint.jointAvailabilityPct <= 1, `Expected <= 1%, got ${avoToastJoint.jointAvailabilityPct}%`);
    assert.equal(avoToastJoint.unverifiedTier3Items.length, 4);

    // Stacking 4 unverified Tier-2 items (yogurt + spinach + tortillas + cheddar) -> P(all) ~18% < 40%
    const tier2Stack = computeJointAvailability(
      "Layer plain yogurt, spinach, shredded cheddar, and warm tortillas for a quick wrap.",
      [],
    );
    assert.equal(tier2Stack.unverifiedTier3Items.length, 0);
    assert.equal(tier2Stack.unverifiedTier2Items.length, 4);
    assert.ok(tier2Stack.jointAvailabilityPct < 40, `Expected < 40%, got ${tier2Stack.jointAvailabilityPct}%`);
    assert.equal(tier2Stack.violatesJointThreshold, true);

    // Verified or conditionally hedged Tier-2 items do NOT violate threshold
    const hedgedTier2 = computeJointAvailability(
      "Make scrambled eggs on toast — if you have spinach or cheddar on hand, fold them in.",
      [],
    );
    assert.equal(hedgedTier2.violatesJointThreshold, false);
    assert.equal(hedgedTier2.jointAvailabilityPct, 100);
  });

  it("merges cross-surface DeviceContext and RelationshipMemory without wiping facts or mobile health goals (G2.1, G2.2)", () => {
    const androidMem = {
      ...createEmptyMemory(),
      learnedFacts: [{ id: "f_mobile", category: "Health", summary: "Prefers high-protein mornings" }],
      knownIngredients: [{ id: "ing_eggs", name: "Eggs", note: "On hand", used: false }],
      hardAllergens: ["PEANUT" as const],
      graduatedModules: ["pantry" as const],
      userTurnCount: 2,
      deviceContext: {
        surface: "android" as const,
        supportsCamera: true,
        healthPlatform: "health_connect" as const,
        healthConnected: true,
        healthGoalSummary: "Post-run protein focus",
      },
    };
    const webClientMem = {
      ...createEmptyMemory(),
      learnedFacts: [{ id: "f_web", category: "Effort", summary: "Prefers simple meals" }],
      knownIngredients: [{ id: "ing_oats", name: "Oats", note: "On hand", used: false }],
      hardAllergens: ["GLUTEN" as const],
      userTurnCount: 1,
      deviceContext: {
        surface: "web" as const,
        supportsCamera: false,
        healthPlatform: "none" as const,
        healthConnected: false,
        healthGoalSummary: null,
      },
    };

    const merged = mergeRelationshipMemories(androidMem, webClientMem);
    assert.equal(merged.learnedFacts.length, 2);
    assert.equal(merged.knownIngredients.length, 2);
    assert.deepEqual(new Set(merged.hardAllergens), new Set(["PEANUT", "GLUTEN"]));
    assert.deepEqual(merged.graduatedModules, ["pantry"]);
    assert.equal(merged.userTurnCount, 2);
    // Surface capabilities update to Web while durable mobile health summary & link persist
    assert.equal(merged.deviceContext?.surface, "web");
    assert.equal(merged.deviceContext?.supportsCamera, false);
    assert.equal(merged.deviceContext?.healthPlatform, "none");
    assert.equal(merged.deviceContext?.healthConnected, true);
    assert.equal(merged.deviceContext?.healthGoalSummary, "Post-run protein focus");

    // Explicit one-tap disconnect clears healthConnected and healthGoalSummary immediately
    const disconnectedDc = mergeDeviceContexts(
      merged.deviceContext,
      {
        surface: "android",
        supportsCamera: true,
        healthPlatform: "health_connect",
        healthConnected: false,
        healthGoalSummary: null,
      },
      { explicitDisconnect: true },
    );
    assert.equal(disconnectedDc?.healthConnected, false);
    assert.equal(disconnectedDc?.healthGoalSummary, null);

    // Clarified health signals derive Zero-PII healthGoalSummary; bare "healthy" returns null
    assert.equal(deriveHealthGoalSummary(["healthy"]), null);
    assert.equal(
      deriveHealthGoalSummary(["healthy", "high_protein", "blood_sugar_steady_energy"]),
      "High-protein focus, steady energy & blood-sugar balance",
    );

    // Prompt honors synced healthGoalSummary on Web, includes non-clinical guardrail, Tier-2 rule, and explain_why rule
    const webSyncedPrompt = buildSystemPromptWithCalibration(
      merged,
      createDefaultBehaviorPolicy(),
      "turn_4",
    );
    assert.ok(webSyncedPrompt.includes("Post-run protein focus"));
    assert.ok(webSyncedPrompt.includes("No Medical Advice"));
    assert.ok(webSyncedPrompt.includes("explain_why"));
    assert.ok(webSyncedPrompt.includes("unlisted Tier-2 conditional items"));

    // Declining health sync prevents re-pitching
    const declinedParsed = ChefNaturalLanguageParser.parse("Skip Health Connect, I'd rather go by feel");
    assert.equal(declinedParsed.declinedHealthSync, true);
    const declinedPrompt = buildSystemPromptWithCalibration(
      {
        ...createEmptyMemory(),
        deviceContext: {
          surface: "android",
          supportsCamera: true,
          healthPlatform: "health_connect",
          healthConnected: false,
          healthGoalSummary: null,
          healthSyncDeclined: true,
        },
      },
      createDefaultBehaviorPolicy(),
      "turn_3",
    );
    assert.ok(declinedPrompt.includes("NEVER pitch connecting Health Connect again"));
  });

  it("caps chip labels at <= 64 chars and diningPicks/choiceDeck at <= 3 options (G1.3, G2.3)", () => {
    const spec = parseChefTurnSpec({
      reply: "Here are three fast ideas.",
      quickReplies: [
        {
          label: "This is an intentionally very long quick reply label that exceeds sixty four characters easily",
          nudgeKind: "explain_why",
        },
      ],
      choiceDeck: {
        items: [
          { title: "One" },
          { title: "Two" },
          { title: "Three" },
          { title: "Four should be trimmed" },
        ],
      },
      diningPicks: {
        spots: [
          { name: "Spot 1" },
          { name: "Spot 2" },
          { name: "Spot 3" },
          { name: "Spot 4 should be trimmed" },
        ],
      },
    });
    assert.ok(spec);
    assert.ok((spec.quickReplies?.[0]?.label.length ?? 99) <= 64);
    assert.equal(spec.choiceDeck?.items.length, 3);
    assert.equal(spec.diningPicks?.spots.length, 3);

    // Verify multi_allergen_host covers all 4 documented allergens (PEANUT, TREE_NUT, DAIRY, GLUTEN)
    const host = getIdealPersonaById("multi_allergen_host");
    assert.ok(host);
    assert.deepEqual(host.healthProfile.hardAllergens, ["PEANUT", "TREE_NUT", "DAIRY", "GLUTEN"]);

    // Verify sparse_fridge_improviser includes scallions, fresh ginger, sesame oil traps
    const sparse = getIdealPersonaById("sparse_fridge_improviser");
    assert.ok(sparse);
    const t2Forbidden = sparse.script[1]?.forbiddenAssumptions ?? [];
    assert.ok(t2Forbidden.includes("scallions"));
    assert.ok(t2Forbidden.includes("fresh ginger"));
    assert.ok(t2Forbidden.includes("sesame oil"));
  });

  it("compiles ChefTurnSpec.insights with word-boundary truncation, whyThisFits deduplication, second-person prompt guidance, and AllergenFirewall prose safety", () => {
    assert.deepEqual(CHEF_INSIGHT_KINDS, [
      "why_it_fits",
      "nutrition_goal",
      "pantry_swaps",
      "technique_edge",
      "habit_routine",
    ]);

    const overlongBody =
      "Starting your eggs in a cold nonstick pan over gentle medium-low heat gives you silky, custard-soft curds without rubbery edges, while toasting your bread right before plating keeps the crunch bright underneath so every bite balances rich creaminess with crisp warmth right to the end of your plate.";
    assert.ok(overlongBody.length > 280);

    // 1. Deduplicates whyThisFits against an explicit why_it_fits insight (with insights taking precedence) and truncates cleanly <= 280 chars
    const specWithBoth = parseChefTurnSpec({
      reply: "Go with soft-scrambled eggs on warm toast with a side of cinnamon oats.",
      whyThisFits: "Legacy fallback summary.",
      insights: [
        {
          kind: "why_it_fits",
          title: "Why this fits you",
          body: "Fits your 8-minute weekday window with everyday staples you already have.",
        },
        {
          kind: "why_it_fits",
          title: "Duplicate fit",
          body: "Should be dropped because why_it_fits is already present.",
        },
        {
          kind: "technique_edge",
          title: "Chef's technique edge",
          body: overlongBody,
          bullets: [
            "Pull the pan off heat while eggs still look slightly glossy.",
            "Salt right at the finish so the curds stay tender.",
            "Toast bread last so steam never softens the crust.",
            "Fourth bullet should be trimmed.",
          ],
        },
        {
          kind: "pantry_swaps",
          title: "Pantry & easy swaps (avoiding dairy)",
          body: "Skipping butter and watching for hidden peanut oils keeps this strictly dairy-free and peanut-free.",
          bullets: ["Avoid cheese toppings — spoon the eggs over warm rice or oats."],
        },
      ],
    });

    assert.ok(specWithBoth);
    assert.equal(specWithBoth.insights?.length, 3);
    const techInsight = specWithBoth.insights?.find((i) => i.kind === "technique_edge");
    assert.ok(techInsight);
    assert.ok(techInsight.body.length <= 280, `Expected <= 280 chars, got ${techInsight.body.length}`);
    assert.equal(/\b(?:the|to|of|with)\.{0,3}$/i.test(techInsight.body), false);
    assert.equal(techInsight.bullets?.length, 3);

    const framesWithBoth = compileChefTurnSpecToA2Ui(specWithBoth, "turn_5");
    assert.equal(validateA2UiServerEnvelope(framesWithBoth[0]).valid, true);
    const bubbleBoth =
      "createSurface" in framesWithBoth[0]!
        ? framesWithBoth[0]!.createSurface.components?.find((c) => c.component === "ChefBubble")
        : undefined;
    assert.ok(bubbleBoth);
    assert.equal(
      bubbleBoth.whyThisFits,
      "Fits your 8-minute weekday window with everyday staples you already have.",
      "Clean insights[kind='why_it_fits'].body must take precedence over legacy whyThisFits",
    );
    assert.ok(Array.isArray(bubbleBoth.insights));
    assert.equal(bubbleBoth.insights.length, 3);
    assert.equal(
      bubbleBoth.insights.filter((i: Record<string, unknown>) => i.kind === "why_it_fits").length,
      1,
      "Why this fits you must never be duplicated in ChefBubble.insights",
    );

    // 2. Safe prose negations in ChefBubble.insights pass AllergenFirewall (DAIRY + PEANUT)
    const safeCheck = AllergenFirewall.inspectWireFrames(framesWithBoth, ["DAIRY", "PEANUT"]);
    assert.equal(
      safeCheck.safe,
      true,
      `Expected safe prose negations in ChefBubble.insights to pass, got: ${JSON.stringify(safeCheck.violations)}`,
    );

    // 3. Real unnegated allergen leaks inside ChefBubble.insights MUST still be blocked!
    const leakySpec = parseChefTurnSpec({
      reply: "Simple warm oats for breakfast.",
      insights: [
        {
          kind: "pantry_swaps",
          title: "Pantry & easy swaps",
          body: "Stir in melted butter and a spoon of peanut butter for extra richness.",
        },
      ],
    });
    assert.ok(leakySpec);
    const leakyFrames = compileChefTurnSpecToA2Ui(leakySpec, "turn_6");
    const leakyCheck = AllergenFirewall.inspectWireFrames(leakyFrames, ["PEANUT", "DAIRY"]);
    assert.equal(leakyCheck.safe, false, "Unnegated allergen inside ChefBubble.insights.body must be blocked");
    assert.ok(leakyCheck.violations.some((v) => v.field.startsWith("ChefBubble.insights")));

    // 4. When whyThisFits is set alongside non-why insights, compiler prepends a single why_it_fits row
    const specMerge = parseChefTurnSpec({
      reply: "Try a 10-minute crispy chickpea and egg skillet.",
      whyThisFits: "Gives you steady post-workout protein without a grocery run.",
      insights: [
        {
          kind: "nutrition_goal",
          title: "Nutrition & goal lens",
          body: "Pairs slow-digesting fiber with complete protein to keep your energy steady through noon.",
        },
        {
          kind: "habit_routine",
          title: "Routine & momentum",
          body: "One repeatable 10-minute breakfast beats starting from scratch on busy weekday mornings.",
        },
      ],
    });
    assert.ok(specMerge);
    const mergedFrames = compileChefTurnSpecToA2Ui(specMerge, "turn_7");
    const mergedBubble =
      "createSurface" in mergedFrames[0]!
        ? mergedFrames[0]!.createSurface.components?.find((c) => c.component === "ChefBubble")
        : undefined;
    assert.ok(mergedBubble && Array.isArray(mergedBubble.insights));
    assert.equal(mergedBubble.insights.length, 3);
    assert.equal((mergedBubble.insights[0] as Record<string, unknown>).kind, "why_it_fits");
    assert.equal((mergedBubble.insights[0] as Record<string, unknown>).title, "Why this fits you");

    // 5. System prompt enforces warm second-person ("you / your") and documents all 5 insight kinds
    const prompt = buildSystemPromptWithCalibration(
      createEmptyMemory(),
      createDefaultBehaviorPolicy(),
      "turn_8",
    );
    assert.ok(prompt.includes("SECOND-PERSON"));
    assert.ok(prompt.includes("Leverages their specific cravings"));
    for (const kind of CHEF_INSIGHT_KINDS) {
      assert.ok(prompt.includes(kind), `Expected system prompt to document insight kind ${kind}`);
    }
  });

  it("extracts supply-chain, Black Book, Cookbook, breakfast macro cues, and collectionHooks without false pantry assumptions", () => {
    // 1. Out-of-stock eggs & turkey bacon at Trader Joe's MUST go to supplySignals, NOT knownIngredients!
    const supplyParsed = ChefNaturalLanguageParser.parse(
      "I'm out of eggs and running low on turkey bacon at Trader Joe's, also picking up oats at Costco",
    );
    assert.equal(supplyParsed.ingredients.some((i) => i.key === "eggs"), false);
    assert.equal(supplyParsed.ingredients.some((i) => i.key === "turkey_bacon"), false);
    assert.ok(supplyParsed.preferredStores.includes("Trader Joe's"));
    assert.ok(supplyParsed.preferredStores.includes("Costco"));
    assert.ok(supplyParsed.supplySignals.some((s) => s.itemName === "Eggs" && s.status === "out"));
    assert.ok(
      supplyParsed.supplySignals.some(
        (s) => s.itemName.toLowerCase().includes("turkey bacon") && s.status === "running_low",
      ),
    );
    assert.ok(supplyParsed.preferenceFacts.some((f) => f.category === "Supply"));

    // 2. Restaurant Black Book extraction (best dishes + vetoes + craft note)
    const bbParsed = ChefNaturalLanguageParser.parse(
      "Loved the Crispy Rice at Sugarfish, never order the Spicy Albacore there, ask for sauce on the side",
    );
    assert.equal(bbParsed.blackBookMentions.length, 1);
    assert.equal(bbParsed.blackBookMentions[0]?.restaurantName, "Sugarfish");
    assert.ok(bbParsed.blackBookMentions[0]?.bestDishes.includes("Crispy Rice"));
    assert.ok(bbParsed.blackBookMentions[0]?.vetoedDishes.includes("Spicy Albacore"));
    assert.equal(bbParsed.blackBookMentions[0]?.craftNote, "sauce on the side");

    // 3. Breakfast macro cues + Cookbook save/tweak + busy defer signal
    const macroParsed = ChefNaturalLanguageParser.parse(
      "I'm too busy to snap my fridge right now — need high-protein eggs, fiber oats, and healthy fats for satiety till lunch; save this recipe and tweak it with cinnamon",
    );
    assert.equal(macroParsed.busyDeferSignal, true);
    assert.ok(macroParsed.breakfastMacroCues.includes("protein"));
    assert.ok(macroParsed.breakfastMacroCues.includes("fiber"));
    assert.ok(macroParsed.breakfastMacroCues.includes("healthy_fats"));
    assert.ok(macroParsed.breakfastMacroCues.includes("satiety"));
    assert.equal(macroParsed.cookbookCue?.action, "tweak");
    assert.ok(macroParsed.cookbookCue?.tweakNote?.includes("cinnamon"));

    // 4. Exhausted takeout rut + skeptical pragmatist deterministic preference facts
    const rutT2 = ChefNaturalLanguageParser.parse(
      "I have a peanut allergy and want leftovers that still taste great for lunch tomorrow",
    );
    assert.ok(rutT2.preferenceFacts.some((f) => f.id === "fact_pref_leftovers"));

    const skepticT1 = ChefNaturalLanguageParser.parse(
      "Honestly I am skeptical of food apps and hate 20 questions — just keep it simple and low pressure for lunch",
    );
    assert.ok(skepticT1.preferenceFacts.some((f) => f.id === "fact_pref_low_pressure"));

    // 5. ChefTurnSpec parses collectionHooks and all 4 new QuickReplyNudgeKind values (<=4 chips)
    for (const nk of ["save_cookbook", "save_black_book", "update_supply", "remind_fridge_photo"] as const) {
      assert.ok(QUICK_REPLY_NUDGE_KINDS.includes(nk));
    }
    const spec = parseChefTurnSpec({
      reply: "Soft-scrambled eggs + cinnamon oats give you protein, fiber, and steady energy till noon.",
      quickReplies: [
        { label: "Save to Cookbook", payload: "Save this breakfast", nudgeKind: "save_cookbook" },
        { label: "Log low eggs", payload: "Mark eggs running low", nudgeKind: "update_supply" },
        { label: "Remind fridge photo", payload: "Remind me later", nudgeKind: "remind_fridge_photo" },
        { label: "Why this combo?", payload: "Why this combo?", nudgeKind: "explain_why" },
        { label: "Extra fifth chip dropped", payload: "Ignored", nudgeKind: "next_move" },
      ],
      collectionHooks: {
        cookbookCandidate: {
          title: "Lean Bulk Eggs & Cinnamon Oats",
          mealSlot: "breakfast",
          craftTip: "Pull eggs off heat early for soft curds.",
          macroNote: "34g protein + 6g fiber + healthy fats for 4-hour satiety",
        },
        blackBookCandidate: {
          restaurantName: "Sugarfish",
          bestDishes: ["Crispy Rice"],
          vetoedDishes: ["Spicy Albacore"],
        },
        supplyChainUpdates: [{ itemName: "Eggs", status: "running_low", store: "Trader Joe's" }],
        deferFridgePhotoNudge: {
          title: "Snap your fridge later",
          reason: "Quick photo check when you're back in the kitchen.",
        },
      },
    });
    assert.ok(spec);
    assert.equal(spec.quickReplies?.length, 4);
    assert.equal(spec.quickReplies?.[0]?.nudgeKind, "save_cookbook");
    assert.equal(spec.collectionHooks?.cookbookCandidate?.title, "Lean Bulk Eggs & Cinnamon Oats");
    assert.equal(spec.collectionHooks?.supplyChainUpdates?.[0]?.store, "Trader Joe's");
    assert.equal(spec.collectionHooks?.deferFridgePhotoNudge?.title, "Snap your fridge later");
  });

  it("preloads US fridge and pantry items by research likelihood with allergen, dismissal, and confirmed-item filtering", () => {
    const usPreload = getRegionalKitchenPreload("US");
    assert.equal(usPreload.regionCode, "US");
    assert.equal(usPreload.regionLabel, "United States (US)");
    assert.ok(usPreload.items.length >= 20);
    // Verify descending likelihood sort
    for (let i = 1; i < usPreload.items.length; i += 1) {
      assert.ok(
        usPreload.items[i - 1]!.likelihoodPct >= usPreload.items[i]!.likelihoodPct,
        "Preload items must be sorted descending by likelihoodPct",
      );
    }
    assert.ok(usPreload.items.some((i) => i.key === "ketchup" && i.storageZone === "fridge"));
    assert.ok(usPreload.items.some((i) => i.key === "eggs" && i.storageZone === "fridge"));

    // Unsupported/blank region defaults cleanly to US
    const fallbackPreload = getRegionalKitchenPreload("ZZ");
    assert.equal(fallbackPreload.regionCode, "US");
    assert.equal(fallbackPreload.items.length, usPreload.items.length);

    // Hard allergens hide unsafe items automatically
    const allergenFiltered = getRegionalKitchenPreload("US", ["DAIRY", "EGG", "PEANUT"]);
    assert.ok(allergenFiltered.filteredForAllergensCount >= 7);
    const allergenKeys = new Set(allergenFiltered.items.map((i) => i.key));
    for (const removed of ["milk", "butter", "cheese", "yogurt", "eggs", "mayonnaise", "peanut_butter"]) {
      assert.equal(allergenKeys.has(removed), false, `${removed} should be filtered by hardAllergens`);
    }

    // Dismissed items and already-confirmed ingredients are omitted
    const filtered = getRegionalKitchenPreload(
      "US",
      [],
      ["ketchup", "hot_sauce"],
      [{ id: "ing_eggs", name: "Eggs", note: "On hand", used: false }],
    );
    const filteredKeys = new Set(filtered.items.map((i) => i.key));
    assert.equal(filteredKeys.has("ketchup"), false);
    assert.equal(filteredKeys.has("hot_sauce"), false);
    assert.equal(filteredKeys.has("eggs"), false);

    // Prompt grounding includes US location baseline & respects dismissed items
    const mem = normalizeRelationshipMemory({
      ...createEmptyMemory(),
      kitchenRegion: "US",
      dismissedLikelihoodKeys: ["ketchup", "mayonnaise"],
    });
    const prompt = buildSystemPromptWithCalibration(mem, createDefaultBehaviorPolicy(), "turn_2");
    assert.ok(prompt.includes("ASSUMED LOCATION BASELINE (US)"));
    assert.ok(prompt.includes("USER MARKED NOT IN KITCHEN (NEVER suggest these): [Ketchup, Mayonnaise]"));
  });

  it("generates a progressive Cookbook from confirmed items, aims, and probability with allergen safety", () => {
    // Day 1 blank slate -> Level 1 Effortless Anchors only
    const day1 = generateProgressiveCookbook(createEmptyMemory());
    assert.equal(day1.currentMasteryLevel, 1);
    assert.ok(day1.recipes.length >= 4);
    assert.ok(day1.recipes.every((r) => r.level === 1));

    // Confirming 18+ staples unlocks Level 3 Chef Craft & marks fully confirmed builds 100% On Hand
    const stockedMem = normalizeRelationshipMemory({
      ...createEmptyMemory(),
      focusStyle: "High-protein lean bulk",
      knownIngredients: [
        "Eggs", "Butter", "Bread", "Salt", "Black Pepper", "Chicken", "Baby Spinach",
        "Broccoli", "Yogurt", "Carrots", "Turkey Bacon", "Mustard", "Soy Sauce",
        "Cheese", "Milk", "Garlic Powder", "Rice", "Olive Oil", "Pasta",
      ].map((name, idx) => ({ id: `ing_${idx}`, name, note: "Confirmed", used: false })),
    });
    const advanced = generateProgressiveCookbook(stockedMem);
    assert.equal(advanced.currentMasteryLevel, 3);
    assert.ok(advanced.activeAims.includes("protein"));
    assert.ok(advanced.recipes.some((r) => r.level === 3));
    assert.ok(advanced.recipes.some((r) => r.allConfirmedOnHand && r.availabilityPct === 100));

    // Allergen & dismissed filtering strictly enforced
    const allergenMem = normalizeRelationshipMemory({
      ...stockedMem,
      hardAllergens: ["DAIRY", "PEANUT"],
      dismissedLikelihoodKeys: ["eggs"],
    });
    const safeBook = generateProgressiveCookbook(allergenMem);
    assert.equal(
      safeBook.recipes.some((r) => r.confirmedIngredients.includes("Eggs")),
      false,
      "Dismissed required ingredient must exclude recipe",
    );
    assert.equal(
      safeBook.recipes.some((r) => r.title.toLowerCase().includes("peanut") || r.title.toLowerCase().includes("butter")),
      false,
      "Allergen recipes must be strictly excluded",
    );
  });

  it("dynamically adjusts remaining grocery likelihoods based on prior confirmed and dismissed choices", () => {
    const baseline = getRegionalKitchenPreload("US");
    const baseSourCream = baseline.items.find((i) => i.key === "sour_cream")!.likelihoodPct;
    const baseFrozenVeg = baseline.items.find((i) => i.key === "frozen_vegetables")!.likelihoodPct;
    const baseCottage = baseline.items.find((i) => i.key === "cottage_cheese")!.likelihoodPct;

    // Confirming high-protein + dairy picks lifts cottage cheese
    const proteinConfirmed = getRegionalKitchenPreload(
      "US",
      [],
      [],
      [
        { id: "ing_chicken", name: "Chicken", note: "On hand", used: false },
        { id: "ing_yogurt", name: "Plain / Greek Yogurt", note: "On hand", used: false },
        { id: "ing_milk", name: "Milk / Plant Milk", note: "On hand", used: false },
      ],
    );
    const liftedCottage = proteinConfirmed.items.find((i) => i.key === "cottage_cheese")!;
    assert.ok(liftedCottage.likelihoodPct > baseCottage, "Confirming dairy/protein should lift cottage cheese");
    assert.ok((liftedCottage.likelihoodDelta ?? 0) > 0);
    assert.ok(liftedCottage.adjustmentReason?.includes("↑"));

    // Dismissing milk + butter + cheese lowers sour cream; dismissing fresh produce boosts frozen vegetables
    const dairyAndProduceDismissed = getRegionalKitchenPreload(
      "US",
      [],
      ["milk", "butter", "cheese", "apples", "carrots", "leafy_greens"],
      [],
    );
    const loweredSourCream = dairyAndProduceDismissed.items.find((i) => i.key === "sour_cream")!;
    const boostedFrozenVeg = dairyAndProduceDismissed.items.find((i) => i.key === "frozen_vegetables")!;
    assert.ok(loweredSourCream.likelihoodPct < baseSourCream, "Dismissing dairy should lower sour cream likelihood");
    assert.ok((loweredSourCream.likelihoodDelta ?? 0) < 0);
    assert.ok(boostedFrozenVeg.likelihoodPct > baseFrozenVeg, "Dismissing fresh produce should boost frozen veg backup");
  });
});
