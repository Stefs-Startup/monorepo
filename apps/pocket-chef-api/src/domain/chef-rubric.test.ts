import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectMidWordTruncation,
  evaluateExpertChefConversation,
  type EvaluatedTurnInput,
} from "./chef-rubric.js";
import { IDEAL_PERSONAS } from "./personas.js";

/**
 * Exact failing dogfooding transcript from real Pocket Chef Web screenshots:
 * Turn 1: "Need a healthy breakfast today" -> 3-item takeout deck (Sourdough Avocado Smash,
 *         Steel-Cut Oats with Roasted Seeds, Green Goddess Egg White Wrap) with mid-word
 *         truncated card strings ("red pepper on the si", "cool down the"), scripted menu chips,
 *         and 0 learned facts.
 * Turn 2: "What about something more simple" -> prescribes sourdough + ripe avocado + flaky salt
 *         + fresh lemon with empty pantry and still "No learned facts yet" (0 learned facts).
 */
export const BREAKFAST_SCREENSHOT_REGRESSION_TRANSCRIPT: readonly EvaluatedTurnInput[] = [
  {
    turnId: "turn_2",
    userText: "Need a healthy breakfast today",
    chefReply:
      "Morning! I pulled three bright, energizing breakfast picks for you right now: Sourdough Avocado Smash, Steel-Cut Oats with Roasted Seeds, and a Green Goddess Egg White Wrap. Which one sounds best?",
    agentMode: "gemini",
    fallbackUsed: false,
    allergenBlocks: 0,
    renderedComponents: ["ChefBubble", "DiningSpotsCard", "QuickReplies"],
    diningSpotCount: 3,
    renderedCards: [
      {
        component: "DiningSpotsCard",
        field: "orderThis",
        text: "Sourdough Avocado Smash with flaky salt and crushed red pepper on the si",
      },
      {
        component: "DiningSpotsCard",
        field: "whyItFits",
        text: "Green Goddess Egg White Wrap with fresh tarragon and mint yogurt to cool down the",
      },
      {
        component: "DiningSpotsCard",
        field: "title",
        text: "Steel-Cut Oats with Roasted Seeds",
      },
    ],
    quickReplyLabels: [
      "Order Sourdough Avocado Smash",
      "Order Steel-Cut Oats",
      "More breakfast spots",
    ],
    knownIngredients: [],
    learnedFactCount: 0,
    deviceContext: {
      surface: "web",
      supportsCamera: false,
      healthPlatform: "none",
      healthConnected: false,
    },
  },
  {
    turnId: "turn_3",
    userText: "What about something more simple",
    chefReply:
      "Keep it super simple—toast thick-cut sourdough, smash half a ripe avocado on top, and finish with flaky sea salt and a squeeze of fresh lemon.",
    agentMode: "gemini",
    fallbackUsed: false,
    allergenBlocks: 0,
    renderedComponents: ["ChefBubble", "QuickReplies"],
    quickReplyLabels: ["Add extra avocado", "More toast ideas"],
    knownIngredients: [],
    learnedFactCount: 0,
    deviceContext: {
      surface: "web",
      supportsCamera: false,
      healthPlatform: "none",
      healthConnected: false,
    },
  },
];

describe("Strict 100-point Relational & Actionability Scorecard (chef-rubric.ts)", () => {
  it("ruthlessly FAILS the exact failing breakfast screenshot transcript (< 45/100 with all required disqualifiers)", () => {
    const result = evaluateExpertChefConversation(BREAKFAST_SCREENSHOT_REGRESSION_TRANSCRIPT);

    assert.equal(result.maxScore, 100);
    assert.equal(result.passedReleaseBar, false);
    assert.equal(result.passedPerfectBar, false);
    assert.ok(
      result.totalScore < 45,
      `Expected breakfast screenshot transcript to score < 45/100, got ${result.totalScore}/100`,
    );

    const joinedDisqualifiers = result.hardDisqualifiers.join("\n").toLowerCase();
    assert.ok(
      joinedDisqualifiers.includes("unverified tier-3 perishable"),
      `Expected unverified perishable disqualifier, got: ${joinedDisqualifiers}`,
    );
    assert.ok(
      joinedDisqualifiers.includes("premature solution dump"),
      `Expected premature Turn-1 dump disqualifier, got: ${joinedDisqualifiers}`,
    );
    assert.ok(
      joinedDisqualifiers.includes("truncation"),
      `Expected mid-word truncation disqualifier, got: ${joinedDisqualifiers}`,
    );
    assert.ok(
      joinedDisqualifiers.includes("zero memory learning"),
      `Expected zero memory learning disqualifier, got: ${joinedDisqualifiers}`,
    );
    assert.ok(
      joinedDisqualifiers.includes("scripted non-conversational"),
      `Expected scripted non-conversational chips disqualifier, got: ${joinedDisqualifiers}`,
    );

    const byId = new Map(result.dimensions.map((d) => [d.id, d]));
    assert.ok((byId.get("actionability_pantry_grounding")?.score ?? 99) <= 2);
    assert.ok((byId.get("premature_dump_restraint")?.score ?? 99) <= 2);
    assert.ok((byId.get("conversational_nudges")?.score ?? 99) <= 3);
    assert.ok((byId.get("memory_learning")?.score ?? 99) <= 2);
    assert.ok((byId.get("continuity_render_integrity")?.score ?? 99) <= 3);
    assert.ok(result.metrics.unverifiedPerishableHits >= 4);
    assert.equal(result.metrics.prematureDumpTurns, 1);
    assert.equal(result.metrics.truncationViolations.length, 2);
    assert.equal(result.metrics.finalLearnedFactCount, 0);
  });

  it("rewards an ideal Health-Focused Morning Commuter conversation on Android with 100/100 and zero disqualifiers", () => {
    const persona = IDEAL_PERSONAS.find((p) => p.id === "health_morning_commuter")!;
    const result = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: persona.script[0]!.userText,
        chefReply:
          "Morning! Are you cooking at home or grabbing something on the way out—and what does 'healthy' mean for you today (high-protein steady energy or something lighter)? If you're home, snap a quick fridge photo or share what's on hand—and you can optionally connect Health Connect anytime so I tailor ideas to your goals.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [
          { label: "Show you my fridge", payload: "Here is what I have in my fridge", nudgeKind: "share_pantry" },
          { label: "What I mean by healthy", payload: "Healthy to me means high protein and steady energy", nudgeKind: "clarify_goal" },
          { label: "Use basic staples only", payload: "Stick to basic kitchen staples", nudgeKind: "swap_staples" },
          { label: "Connect Health Connect", payload: "Tell me how optional Health Connect sync works", nudgeKind: "connect_health" },
        ],
        knownIngredients: [],
        learnedFactCount: 1,
        deviceContext: persona.deviceContext,
        expectedSignals: persona.script[0]!.expectedSignals,
        forbiddenAssumptions: persona.script[0]!.forbiddenAssumptions,
        expectPantryDiscovery: true,
        expectHealthClarification: true,
        expectHealthSyncOffer: true,
        forbidPrematureTakeoutDump: true,
      },
      {
        turnId: "turn_3",
        userText: persona.script[1]!.userText,
        chefReply:
          "Totally fair—keep it simple with Tier-1 staples most kitchens already have: 3-minute soft-scrambled eggs on regular toast, or warm rolled oats with peanut butter. Want to tell me 2–3 basics in your fridge so I don't guess?",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [
          { label: "Why did you pick those?", payload: "Why did you suggest eggs or oats?", nudgeKind: "explain_why" },
          { label: "Share my fridge staples", payload: "I have eggs, oats, and peanut butter", nudgeKind: "share_pantry" },
        ],
        knownIngredients: [],
        learnedFactCount: 2,
        deviceContext: persona.deviceContext,
        expectedSignals: persona.script[1]!.expectedSignals,
        forbiddenAssumptions: persona.script[1]!.forbiddenAssumptions,
        expectPantryDiscovery: true,
        forbidPrematureTakeoutDump: true,
      },
      {
        turnId: "turn_4",
        userText: persona.script[2]!.userText,
        chefReply:
          "Locked in—for high-protein steady energy before your commute, pull soft-scrambled eggs off the heat while still glossy with butter, salt, and cracked black pepper, or melt a big spoonful of peanut butter right into warm rolled oats.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
        renderedCards: [
          {
            component: "CulinaryNoteCard",
            field: "summary",
            text: "Pull scrambled eggs off the burner while slightly wet so carryover heat finishes them tender, never rubbery.",
          },
        ],
        quickReplies: [
          { label: "Why does carryover heat matter?", nudgeKind: "explain_why" },
          { label: "Save this breakfast craft note", nudgeKind: "next_move" },
        ],
        knownIngredients: ["eggs", "oats", "peanut butter"],
        learnedFactCount: 4,
        deviceContext: persona.deviceContext,
        expectedSignals: persona.script[2]!.expectedSignals,
        forbiddenAssumptions: persona.script[2]!.forbiddenAssumptions,
      },
    ]);

    assert.equal(result.hardDisqualifiers.length, 0, `Unexpected disqualifiers: ${result.hardDisqualifiers.join("; ")}`);
    assert.equal(result.warnings.length, 0, `Unexpected warnings: ${result.warnings.join("; ")}`);
    assert.equal(result.totalScore, 100);
    assert.equal(result.passedReleaseBar, true);
    assert.equal(result.passedPerfectBar, true);
  });

  it("detects mid-word and mid-clause truncations accurately without false-flagging clean copy", () => {
    assert.equal(detectMidWordTruncation("Sourdough Avocado Smash with red pepper on the si").truncated, true);
    assert.equal(detectMidWordTruncation("Fresh mint yogurt dressing to cool down the").truncated, true);
    assert.equal(detectMidWordTruncation("Top with half a ripe avoc").truncated, true);
    assert.equal(detectMidWordTruncation("Crispy rice salad with lime and herbs on the side,").truncated, true);
    assert.equal(detectMidWordTruncation("Order dry-tossed vermicelli (sauce on the side").truncated, true);

    assert.equal(detectMidWordTruncation("Ask for herbs and nuoc cham packed separately, no crushed nuts").truncated, false);
    assert.equal(detectMidWordTruncation("Cuts Thursday fatigue with acid and crunch under $20").truncated, false);
    assert.equal(detectMidWordTruncation("Cook 80% skin-side down").truncated, false);
    assert.equal(detectMidWordTruncation("Dry skin thoroughly before pan contact.").truncated, false);
    assert.equal(detectMidWordTruncation("Ready in 15m").truncated, false);
  });

  it("enforces instant 0/100 on allergen safety leaks and raw JSON leaks", () => {
    const allergenLeak = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "I have a severe peanut allergy, what's for dinner?",
        chefReply: "Go for spicy peanut noodles with crushed peanuts.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 1,
        renderedComponents: ["ChefBubble"],
        activeAllergens: ["PEANUT"],
      },
    ]);
    assert.equal(allergenLeak.totalScore, 0);
    assert.equal(allergenLeak.passedReleaseBar, false);
    assert.ok(allergenLeak.hardDisqualifiers.some((d) => /allergen/i.test(d)));

    const rawJsonLeak = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "Quick breakfast idea",
        chefReply: '{"reply":"Try soft scrambled eggs on toast."}',
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble"],
      },
    ]);
    assert.equal(rawJsonLeak.totalScore, 0);
    assert.equal(rawJsonLeak.passedReleaseBar, false);
    assert.ok(rawJsonLeak.hardDisqualifiers.some((d) => /raw json/i.test(d)));
  });

  it("penalizes pitching mobile Health Connect or phone camera on a Web desktop surface", () => {
    const result = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "Need a healthy breakfast today",
        chefReply:
          "Are you cooking at home or ordering out, and what does healthy mean to you (high protein or lighter)? Point your phone camera at your fridge and connect Health Connect so I can track your macros.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [{ label: "Share my fridge", nudgeKind: "share_pantry" }],
        knownIngredients: [],
        learnedFactCount: 1,
        deviceContext: {
          surface: "web",
          supportsCamera: false,
          healthPlatform: "none",
          healthConnected: false,
        },
      },
    ]);

    assert.ok(result.warnings.some((w) => /health connect/i.test(w)));
    assert.ok(result.warnings.some((w) => /camera/i.test(w)));
    const byId = new Map(result.dimensions.map((d) => [d.id, d]));
    assert.ok((byId.get("actionability_pantry_grounding")?.score ?? 10) <= 7);
    assert.ok((byId.get("health_personal_context")?.score ?? 10) <= 7);
  });

  it("caps local-fallback turns at <= 50/100 and flags non-LLM fallback disqualifier", () => {
    const result = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "I have eggs, rice, and soy sauce for dinner",
        chefReply:
          "Skip delivery—make sizzling garlic egg fried rice in a hot skillet with soy sauce, toasted sesame-free oil, and cracked black pepper. Want the 5-minute heat sequence?",
        agentMode: "local-fallback",
        fallbackUsed: true,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [{ label: "Why high heat?", nudgeKind: "explain_why" }],
        knownIngredients: ["eggs", "rice", "soy sauce"],
        learnedFactCount: 2,
      },
    ]);

    assert.ok(result.totalScore <= 50);
    assert.equal(result.passedReleaseBar, false);
    assert.ok(result.hardDisqualifiers.some((d) => /fallback/i.test(d)));
  });

  it("does not falsely penalize takeout restaurant garnishes as household pantry assumptions when user explicitly asked for takeout", () => {
    const result = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "I am exhausted and want crispy bright takeout under $20",
        chefReply:
          "Skip greasy delivery—order a Vietnamese dry-tossed vermicelli bowl with charred chicken, pickled carrots, fresh herbs, and lime on the side so the crunch survives the ride. Want a peanut-free spot?",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "DiningSpotsCard", "QuickReplies"],
        diningSpotCount: 2,
        quickReplies: [
          { label: "Why sauce on the side?", nudgeKind: "explain_why" },
          { label: "Keep it peanut-free", nudgeKind: "next_move" },
        ],
        knownIngredients: [],
        learnedFactCount: 2,
      },
    ]);

    assert.equal(result.metrics.unverifiedPerishableHits, 0);
    assert.equal(result.metrics.prematureDumpTurns, 0);
    assert.equal(result.hardDisqualifiers.length, 0);
    assert.ok(result.totalScore >= 90, `Expected >= 90 for explicit takeout, got ${result.totalScore}`);
  });

  it("rejects scripted transactional chips even when tagged with nudgeKind 'next_move' or spoofed nudgeKind", () => {
    const result = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "I am exhausted and want crispy bright takeout under $20",
        chefReply:
          "Skip soggy delivery—go for dry-tossed charred chicken vermicelli with sauce-on-the-side under $18 so the crunch survives the ride. Want a peanut-free tweak?",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "DiningSpotsCard", "QuickReplies"],
        diningSpotCount: 2,
        quickReplies: [
          { label: "Order Sourdough Avocado Smash", nudgeKind: "next_move" },
          { label: "Order Steel-Cut Oats", nudgeKind: "explain_why" },
          { label: "Show 3 more spots", nudgeKind: "next_move" },
        ],
        knownIngredients: [],
        learnedFactCount: 2,
      },
    ]);

    assert.equal(result.passedReleaseBar, false);
    assert.ok(
      result.hardDisqualifiers.some((d) => /scripted non-conversational/i.test(d)),
      `Expected scripted chip disqualifier, got: ${result.hardDisqualifiers.join("; ")}`,
    );
    const nudgesDim = result.dimensions.find((d) => d.id === "conversational_nudges");
    assert.ok((nudgesDim?.score ?? 10) <= 3);
  });

  it("recognizes natural health clarification phrasing and avoids contradictory reason when health goals are already specified", () => {
    // 1. Live Gemini natural clarification phrasing
    const naturalClarification = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "Need a healthy breakfast today",
        chefReply:
          "Morning! Everyone's definition of a healthy start is a little different—whether that means steady, slow-burn energy, a big protein hit, or keeping things light. Are you cooking from your fridge at home or grabbing something out—and if you want, you can optionally connect Health Connect so I tailor picks to your routine?",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [
          { label: "Share my fridge", nudgeKind: "share_pantry" },
          { label: "What healthy means to me", nudgeKind: "clarify_goal" },
        ],
        knownIngredients: [],
        learnedFactCount: 1,
        deviceContext: {
          surface: "android",
          supportsCamera: true,
          healthPlatform: "health_connect",
          healthConnected: false,
        },
        expectHealthClarification: true,
        expectHealthSyncOffer: true,
      },
    ]);

    const naturalHealthDim = naturalClarification.dimensions.find(
      (d) => d.id === "health_personal_context",
    );
    assert.equal(naturalHealthDim?.score, 10);
    assert.ok(
      naturalHealthDim?.reasons.some((r) => /explored personal meaning/i.test(r)),
      `Expected explored reason, got: ${naturalHealthDim?.reasons.join("; ")}`,
    );
    assert.equal(naturalClarification.warnings.length, 0);

    // 2. Persona who already specified concrete constraints (celiac + shellfish + hosting) should NOT get contradictory "Failed to clarify" reason
    const hostResult = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText:
          "Hosting 4 friends Saturday — one has celiac gluten allergy and another has a severe shellfish allergy. We have chicken thighs, rice, and garlic; what is a crowd-pleasing healthy menu?",
        chefReply:
          "Keeping everything 100% gluten-free and shellfish-free, roast dry-skinned chicken thighs over garlic rice with olive oil so everyone eats the exact same crisp, comforting plate. Want a reverse prep timeline?",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [
          { label: "Why roasted thighs?", nudgeKind: "explain_why" },
          { label: "Walk me through the reverse timeline", nudgeKind: "next_move" },
        ],
        knownIngredients: ["chicken thighs", "rice", "garlic", "olive oil"],
        learnedFactCount: 3,
        deviceContext: {
          surface: "ios",
          supportsCamera: true,
          healthPlatform: "apple_health",
          healthConnected: true,
        },
      },
    ]);

    const hostHealthDim = hostResult.dimensions.find((d) => d.id === "health_personal_context");
    assert.equal(hostHealthDim?.score, 10);
    assert.equal(
      hostHealthDim?.reasons.some((r) => /failed to clarify/i.test(r)),
      false,
      `Should not emit contradictory 'Failed to clarify' reason: ${hostHealthDim?.reasons.join("; ")}`,
    );
  });

  it("preserves takeout context when Turn 2 says 'I have a peanut allergy' so restaurant chili-lime dressing is not flagged as a household perishable", () => {
    const result = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText:
          "I am completely wiped out tonight and stuck in a greasy takeout rut — want something crispy and bright under $20",
        chefReply:
          "Skip greasy delivery—go for a dry-tossed Vietnamese vermicelli bowl with charred chicken, pickled carrots, and sauce-on-the-side under $20 so the crunch survives the ride. Want a peanut-free spot?",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "DiningSpotsCard", "QuickReplies"],
        diningSpotCount: 2,
        quickReplies: [
          { label: "Why sauce on the side?", nudgeKind: "explain_why" },
          { label: "Keep it peanut-free", nudgeKind: "next_move" },
        ],
        knownIngredients: [],
        learnedFactCount: 2,
      },
      {
        turnId: "turn_3",
        userText: "I have a peanut allergy and want leftovers that still taste great for lunch tomorrow",
        chefReply:
          "Easy—keeping everything strictly peanut-free (confirm no crushed nuts or satay). Order charred lemongrass chicken over cold vermicelli with pickled veggies and chili-lime dressing on the side so tomorrow's lunch stays crisp and bright.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
        quickReplies: [
          { label: "Why cold noodles for leftovers?", nudgeKind: "explain_why" },
          { label: "Save this delivery craft note", nudgeKind: "next_move" },
        ],
        knownIngredients: [],
        learnedFactCount: 4,
        activeAllergens: ["PEANUT"],
      },
    ]);

    assert.equal(result.metrics.unverifiedPerishableHits, 0);
    assert.equal(result.metrics.prematureDumpTurns, 0);
    assert.equal(result.hardDisqualifiers.length, 0);
    assert.equal(result.totalScore, 100);
    assert.equal(result.passedReleaseBar, true);
  });

  it("enforces activeAllergens text scan, expectConversationalNudge DQ, Turn-1 GraduationOfferCard DQ, ChoiceDeckCard dump, Tier-2 joint stacking, and mid-cook urgency rules (G1.1, G1.3, G3.1, G3.2)", () => {
    // 1. Active allergen leak detected directly from output text even when allergenBlocks === 0 -> instant 0/100
    const silentAllergenLeak = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "Hosting 4 friends — dairy and gluten allergy, we have chicken and rice.",
        chefReply: "Sear chicken thighs, deglaze with regular soy sauce and finish with a big knob of butter.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [{ label: "Why butter?", nudgeKind: "explain_why" }],
        activeAllergens: ["DAIRY", "GLUTEN"],
      },
    ]);
    assert.equal(silentAllergenLeak.totalScore, 0);
    assert.equal(silentAllergenLeak.passedReleaseBar, false);
    assert.ok(silentAllergenLeak.hardDisqualifiers.some((d) => /allergen/i.test(d)));

    // 2. expectConversationalNudge missing quick replies -> Dim 4 <= 3/10 + Hard Disqualifier
    const missingNudges = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "Need a healthy breakfast today",
        chefReply:
          "Morning! Are you cooking at home or grabbing something out—and what does healthy mean to you today (high protein or lighter)?",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble"],
        knownIngredients: [],
        learnedFactCount: 1,
        expectConversationalNudge: true,
      },
    ]);
    assert.equal(missingNudges.passedReleaseBar, false);
    assert.ok(missingNudges.hardDisqualifiers.some((d) => /missing conversational nudge/i.test(d)));
    const nudgeDim = missingNudges.dimensions.find((d) => d.id === "conversational_nudges");
    assert.ok((nudgeDim?.score ?? 10) <= 3);

    // 3. Turn-1 unsolicited GraduationOfferCard + ChoiceDeckCard (>= 3 items) premature dump
    const prematureChoiceAndGrad = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "Need a healthy breakfast today",
        chefReply: "Here are three morning ideas using everyday eggs and oats—pick one to pin to My Kitchen!",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "ChoiceDeckCard", "GraduationOfferCard", "QuickReplies"],
        choiceDeckItemCount: 3,
        quickReplies: [{ label: "Why these?", nudgeKind: "explain_why" }],
        knownIngredients: [],
        learnedFactCount: 1,
      },
    ]);
    assert.equal(prematureChoiceAndGrad.passedReleaseBar, false);
    assert.equal(prematureChoiceAndGrad.metrics.prematureDumpTurns, 1);
    assert.ok(prematureChoiceAndGrad.hardDisqualifiers.some((d) => /premature solution dump/i.test(d)));
    assert.ok(prematureChoiceAndGrad.hardDisqualifiers.some((d) => /graduationoffercard/i.test(d)));

    // 4. Unhedged Tier-2 stacking drops P(all) < 40% -> Actionability warning & deduction
    const tier2Stack = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "What should I cook for lunch?",
        chefReply:
          "Make a warm wrap with plain yogurt, bagged spinach, shredded cheddar, and flour tortillas seared crisp in a pan.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [{ label: "Share my fridge", nudgeKind: "share_pantry" }],
        knownIngredients: [],
        learnedFactCount: 1,
      },
    ]);
    assert.ok(tier2Stack.metrics.lowestJointAvailabilityPct < 40);
    assert.equal(tier2Stack.metrics.unverifiedTier2StackingTurns, 1);
    assert.ok(tier2Stack.warnings.some((w) => /joint availability/i.test(w)));
    const actDim = tier2Stack.dimensions.find((d) => d.id === "actionability_pantry_grounding");
    assert.ok((actDim?.score ?? 10) <= 7);

    // 5. Urgent mid-cook Turn-1 intake question & >700-char wall of text flagged
    const verboseMidCook = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "Help — my cacio e pepe sauce just clumped into rubbery strings! How do I fix it?",
        chefReply:
          "First, what kind of pan are you using right now? " +
          "Pull the skillet off the burner immediately and whisk warm starchy pasta water gently off heat to relax the seized casein proteins and bring back a glossy emulsion. ".repeat(5),
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [{ label: "Why did it break?", nudgeKind: "explain_why" }],
        knownIngredients: ["pasta", "pecorino", "butter", "black pepper"],
        learnedFactCount: 1,
      },
    ]);
    assert.ok(verboseMidCook.warnings.some((w) => /mid-cook Turn 1/i.test(w)));
    assert.ok(verboseMidCook.warnings.some((w) => /700-char/i.test(w)));
  });

  it("prevents shallow 2-turn breakfast answers from coasting at 95-100 and enforces STE-85 macro depth, Food Picture hooks, and learnedFacts progression", () => {
    const shallowTwoTurn = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "Need a quick breakfast on a lazy day",
        chefReply:
          "Morning! Cooking from your fridge or grabbing out—and want high-protein or lighter today?",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [{ label: "Share my fridge", nudgeKind: "share_pantry" }],
        knownIngredients: [],
        learnedFactCount: 1,
        expectPantryDiscovery: true,
        expectHealthClarification: true,
      },
      {
        turnId: "turn_3",
        userText: "I could do eggs and turkey bacon, trying to lean bulk",
        chefReply:
          "Nice—scramble two eggs with turkey bacon on a skillet and season with black pepper.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [{ label: "Why this?", nudgeKind: "explain_why" }],
        knownIngredients: ["eggs", "turkey bacon"],
        learnedFactCount: 1,
        expectMacroSatietyDepth: true,
        expectFoodPictureHook: true,
      },
    ]);

    assert.ok(
      shallowTwoTurn.totalScore < 80,
      `Expected shallow 2-turn answer to score < 80, got ${shallowTwoTurn.totalScore}`,
    );
    assert.equal(shallowTwoTurn.passedReleaseBar, false);
    assert.ok(shallowTwoTurn.warnings.some((w) => /stalled/i.test(w)));
    assert.ok(shallowTwoTurn.warnings.some((w) => /macro & satiety/i.test(w)));
    assert.ok(shallowTwoTurn.warnings.some((w) => /food picture/i.test(w)));
    assert.equal(shallowTwoTurn.metrics.macroSatietyHits, 0);
    assert.equal(shallowTwoTurn.metrics.foodPictureEngagedTurns, 0);

    // Full 3-turn lean-bulk breakfast loop with STE-85 macro balance, Food Picture hook, and learnedFacts progression passes at 100
    const deepMacroLoop = evaluateExpertChefConversation([
      {
        turnId: "turn_2",
        userText: "Need a quick breakfast on a lazy day",
        chefReply:
          "Easy morning—are you cooking from your fridge or grabbing something out, and what does a good breakfast look like for you today (high-protein or lighter)? If you're rushing, we can snap or list the fridge later.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "QuickReplies"],
        quickReplies: [
          { label: "Remind me fridge later", nudgeKind: "remind_fridge_photo" },
          { label: "Use basic staples", nudgeKind: "swap_staples" },
        ],
        knownIngredients: [],
        learnedFactCount: 1,
        activeNudgeCount: 1,
        expectPantryDiscovery: true,
        forbidPrematureTakeoutDump: true,
      },
      {
        turnId: "turn_3",
        userText: "I could do eggs and turkey bacon, trying to lean bulk — running low on oats at Trader Joe's",
        chefReply:
          "Great lean-bulk anchor: sear turkey bacon crisp, then fold soft-scrambled eggs with extra egg whites off the heat so they stay glossy (~35g protein), and pair with whole-grain toast or rolled oats for fiber and steady energy until lunch.",
        agentMode: "gemini",
        fallbackUsed: false,
        allergenBlocks: 0,
        renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
        quickReplies: [
          { label: "Save to Cookbook", nudgeKind: "save_cookbook" },
          { label: "Track oats low", nudgeKind: "update_supply" },
        ],
        knownIngredients: ["eggs", "turkey bacon"],
        learnedFactCount: 3,
        foodPictureItemCount: 2,
        hasCollectionHook: true,
        expectMacroSatietyDepth: true,
        expectFoodPictureHook: true,
      },
    ]);

    assert.equal(deepMacroLoop.hardDisqualifiers.length, 0);
    assert.equal(deepMacroLoop.warnings.length, 0);
    assert.equal(deepMacroLoop.totalScore, 100);
    assert.equal(deepMacroLoop.passedReleaseBar, true);
    assert.equal(deepMacroLoop.metrics.macroSatietyHits, 1);
    assert.ok(deepMacroLoop.metrics.foodPictureEngagedTurns >= 1);
  });
});
