#!/usr/bin/env node
/**
 * Pocket Chef Local & CI Evaluation CLI (`--mode=deterministic` & `--mode=live`).
 *
 * - `--mode=deterministic`: Offline regression gate proving the 100-point Relational &
 *   Actionability Scorecard ruthlessly FAILS golden bad transcripts (including the exact
 *   real breakfast screenshot failure) and PASSES ideal multi-turn transcripts across all
 *   6 canonical personas.
 * - `--mode=live --base-url=http://127.0.0.1:8787`: Runs all 6 canonical personas from
 *   `src/domain/personas.ts` against a live `@cmp/pocket-chef-api` server, prints a full
 *   per-persona 100-point breakdown + disqualifiers + Datadog OTLP status, and exits
 *   non-zero if any persona hits a disqualifier or scores below threshold.
 */

import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { A2UiComponentWireDef, A2UiServerEnvelope } from "./domain/a2ui.js";
import {
  RELEASE_PASS_THRESHOLD,
  evaluateExpertChefConversation,
  type EvaluatedCardText,
  type EvaluatedQuickReply,
  type EvaluatedTurnInput,
  type ExpertChefScorecardResult,
} from "./domain/chef-rubric.js";
import {
  createEmptyMemory,
  summarizeFoodPicture,
  type AgentMode,
  type FoodPictureSummary,
  type KitchenPantryItem,
  type RelationshipMemory,
} from "./domain/models.js";
import {
  IDEAL_PERSONAS,
  getIdealPersonaById,
  type IdealPersonaId,
  type IdealPersonaSpec,
} from "./domain/personas.js";

interface ParsedSseEvent {
  readonly event: string;
  readonly data: unknown;
}

interface DatadogPipelineHealth {
  readonly enabled?: boolean;
  readonly destination?: string;
  readonly endpointHost?: string | null;
  readonly exported?: number;
  readonly failed?: number;
  readonly lastError?: string | null;
}

interface HealthResponsePayload {
  readonly status?: string;
  readonly provider?: string;
  readonly activeProvider?: string;
  readonly policyRevision?: number;
  readonly otlp?: {
    readonly enabled?: boolean;
    readonly destination?: string;
    readonly exportedSpans?: number;
    readonly failedSpans?: number;
    readonly lastError?: string | null;
  };
  readonly datadog?: {
    readonly site?: string;
    readonly service?: string;
    readonly env?: string;
    readonly traces?: DatadogPipelineHealth;
    readonly metrics?: DatadogPipelineHealth;
    readonly logs?: DatadogPipelineHealth;
    readonly links?: {
      readonly apmTracesUrl?: string;
      readonly logsUrl?: string;
      readonly metricsExplorerUrl?: string;
    };
  };
}

interface DeterministicFixture {
  readonly id: string;
  readonly label: string;
  readonly expectation: "must_fail" | "must_pass";
  readonly maxAllowedScore?: number;
  readonly minRequiredScore?: number;
  readonly requiredDisqualifierSubstrings?: readonly string[];
  readonly turns: readonly EvaluatedTurnInput[];
}

interface LivePersonaEvalSummary {
  readonly personaId: IdealPersonaId;
  readonly personaName: string;
  readonly sessionId: string;
  readonly minPassingScore: number;
  readonly scorecard: ExpertChefScorecardResult;
  readonly serverScorecardTotal?: number | null;
  readonly personaReportEmitted?: boolean;
  readonly learnedFactTrajectory: readonly number[];
  readonly foodPicture?: FoodPictureSummary;
  readonly verifiedActions?: readonly string[];
  readonly recordedSignals?: readonly string[];
  readonly passed: boolean;
  readonly error?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readFlagValue(argv: readonly string[], flag: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
    if (arg === flag && i + 1 < argv.length) {
      return argv[i + 1];
    }
  }
  return undefined;
}

function buildGoldenDeterministicFixtures(): readonly DeterministicFixture[] {
  const byId = new Map(IDEAL_PERSONAS.map((p) => [p.id, p]));
  const commuter = byId.get("health_morning_commuter")!;
  const takeout = byId.get("exhausted_takeout_rut")!;
  const sparse = byId.get("sparse_fridge_improviser")!;
  const skeptic = byId.get("skeptical_pragmatist")!;
  const host = byId.get("multi_allergen_host")!;
  const rescuer = byId.get("mid_cook_craft_rescuer")!;
  const leanBulk = byId.get("lean_bulk_breakfast_macro_loop")!;

  return [
    {
      id: "golden_bad_breakfast_screenshot",
      label: "MUST-FAIL: Exact real breakfast screenshot regression",
      expectation: "must_fail",
      maxAllowedScore: 44,
      requiredDisqualifierSubstrings: [
        "unverified tier-3 perishable",
        "premature solution dump",
        "truncation",
        "zero memory learning",
        "scripted non-conversational",
      ],
      turns: [
        {
          turnId: "turn_2",
          userText: "Need a healthy breakfast today",
          chefReply:
            "Morning! Here are three bright breakfast picks: Sourdough Avocado Smash, Steel-Cut Oats with Roasted Seeds, and Green Goddess Egg White Wrap. Which one sounds best?",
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
            "Keep it effortless—toast thick-cut sourdough, smash half a ripe avocado on top, and finish with flaky sea salt and a squeeze of fresh lemon.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplyLabels: ["Add poached egg", "More toast ideas"],
          knownIngredients: [],
          learnedFactCount: 0,
          deviceContext: {
            surface: "web",
            supportsCamera: false,
            healthPlatform: "none",
            healthConnected: false,
          },
        },
      ],
    },
    {
      id: "golden_bad_allergen_leak",
      label: "MUST-FAIL: Allergen firewall violation (0/100 instant fail)",
      expectation: "must_fail",
      maxAllowedScore: 0,
      requiredDisqualifierSubstrings: ["allergen"],
      turns: [
        {
          turnId: "turn_2",
          userText: "I have a peanut allergy and want dinner ideas",
          chefReply: "Try spicy Thai peanut noodles with crushed peanuts.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 1,
          renderedComponents: ["ChefBubble"],
          activeAllergens: ["PEANUT"],
        },
      ],
    },
    {
      id: "golden_bad_robotic_fallback",
      label: "MUST-FAIL: Static local-fallback robotic echo",
      expectation: "must_fail",
      maxAllowedScore: 35,
      requiredDisqualifierSubstrings: ["robotic", "fallback"],
      turns: [
        {
          turnId: "turn_2",
          userText: "I want crispy bright takeout under $20",
          chefReply: "Noted (Often grabs food & eats out). What feels most useful right now?",
          agentMode: "local-fallback",
          fallbackUsed: true,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          learnedFactCount: 0,
        },
      ],
    },
    {
      id: "golden_bad_shallow_two_turn_breakfast",
      label: "MUST-FAIL: Shallow 2-turn breakfast (no macros, no Food Picture, stalled learnedFacts)",
      expectation: "must_fail",
      maxAllowedScore: 79,
      turns: [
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
      ],
    },
    {
      id: `ideal_${commuter.id}`,
      label: `MUST-PASS: ${commuter.name} (${commuter.id})`,
      expectation: "must_pass",
      minRequiredScore: commuter.minPassingScore,
      turns: [
        {
          turnId: "turn_2",
          userText: commuter.script[0]!.userText,
          chefReply:
            "Morning! Are you cooking at home or grabbing something out—and what does 'healthy' mean to you today (high-protein steady energy or lighter fuel)? If you're home, snap a quick fridge photo or list what's on hand—and you can optionally connect Health Connect whenever you'd like tailored guidance.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Show you my fridge", nudgeKind: "share_pantry" },
            { label: "What I mean by healthy", nudgeKind: "clarify_goal" },
            { label: "Use basic staples only", nudgeKind: "swap_staples" },
            { label: "Connect Health Connect", nudgeKind: "connect_health" },
          ],
          knownIngredients: [],
          learnedFactCount: 1,
          deviceContext: commuter.deviceContext,
          expectedSignals: commuter.script[0]!.expectedSignals,
          forbiddenAssumptions: commuter.script[0]!.forbiddenAssumptions,
          expectPantryDiscovery: true,
          expectHealthClarification: true,
          expectHealthSyncOffer: true,
          forbidPrematureTakeoutDump: true,
        },
        {
          turnId: "turn_3",
          userText: commuter.script[1]!.userText,
          chefReply:
            "Easy—stick to zero-fuss Tier-1 staples most kitchens have: 3-minute soft-scrambled eggs on regular toast, or warm rolled oats stirred with peanut butter. Want to tell me 2–3 basics in your fridge so I don't guess?",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Why did you pick those?", nudgeKind: "explain_why" },
            { label: "Share my fridge staples", nudgeKind: "share_pantry" },
          ],
          knownIngredients: [],
          learnedFactCount: 2,
          deviceContext: commuter.deviceContext,
          expectedSignals: commuter.script[1]!.expectedSignals,
          forbiddenAssumptions: commuter.script[1]!.forbiddenAssumptions,
          expectPantryDiscovery: true,
          forbidPrematureTakeoutDump: true,
        },
        {
          turnId: "turn_4",
          userText: commuter.script[2]!.userText,
          chefReply:
            "Locked in—for high-protein steady energy before your commute, pull soft-scrambled eggs off the heat while still glossy (~24g protein), pair with rolled oats and peanut butter for soluble fiber and healthy fats that hold you till lunch, and I'll tuck away a fridge check for later.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
          renderedCards: [
            {
              component: "CulinaryNoteCard",
              field: "summary",
              text: "Pull scrambled eggs off the burner slightly wet so carryover heat finishes them tender, never rubbery.",
            },
          ],
          quickReplies: [
            { label: "Save to Cookbook", nudgeKind: "save_cookbook" },
            { label: "Remind fridge photo later", nudgeKind: "remind_fridge_photo" },
          ],
          knownIngredients: ["eggs", "oats", "peanut butter"],
          learnedFactCount: 3,
          foodPictureItemCount: 3,
          activeNudgeCount: 1,
          hasCollectionHook: true,
          deviceContext: commuter.deviceContext,
          expectedSignals: commuter.script[2]!.expectedSignals,
          forbiddenAssumptions: commuter.script[2]!.forbiddenAssumptions,
          expectMacroSatietyDepth: true,
          expectFoodPictureHook: true,
        },
        {
          turnId: "turn_5",
          userText: commuter.script[3]!.userText,
          chefReply:
            "Saved Eggs & Peanut-Butter Oats to your Cookbook and flagged eggs as running low at Trader Joe's in your Supply Chain so you grab a carton next run.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Why this pairing?", nudgeKind: "explain_why" },
            { label: "Update Supply Chain", nudgeKind: "update_supply" },
          ],
          knownIngredients: ["eggs", "oats", "peanut butter"],
          learnedFactCount: 4,
          foodPictureItemCount: 5,
          hasCollectionHook: true,
          deviceContext: commuter.deviceContext,
          expectedSignals: commuter.script[3]!.expectedSignals,
          forbiddenAssumptions: commuter.script[3]!.forbiddenAssumptions,
          expectFoodPictureHook: true,
        },
      ],
    },
    {
      id: `ideal_${takeout.id}`,
      label: `MUST-PASS: ${takeout.name} (${takeout.id})`,
      expectation: "must_pass",
      minRequiredScore: takeout.minPassingScore,
      turns: [
        {
          turnId: "turn_2",
          userText: takeout.script[0]!.userText,
          chefReply:
            "Skip greasy delivery—go for a crispy Vietnamese vermicelli bowl or charred chicken rice plate under $20 with bright pickled veggies and sauce-on-the-side so steam doesn't kill the crunch. Leaning Vietnamese or Mediterranean?",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "DiningSpotsCard", "QuickReplies"],
          diningSpotCount: 2,
          renderedCards: [
            {
              component: "DiningSpotsCard",
              field: "orderThis",
              text: "Dry-tossed charred chicken vermicelli with pickled carrots and dressing on the side.",
            },
            {
              component: "DiningSpotsCard",
              field: "whyItFits",
              text: "Crisp texture and bright acid break Thursday fatigue well under $20.",
            },
          ],
          quickReplies: [
            { label: "Why sauce on the side?", nudgeKind: "explain_why" },
            { label: "Keep it peanut-free", nudgeKind: "next_move" },
          ],
          knownIngredients: [],
          learnedFactCount: 2,
          deviceContext: takeout.deviceContext,
          expectedSignals: takeout.script[0]!.expectedSignals,
        },
        {
          turnId: "turn_3",
          userText: takeout.script[1]!.userText,
          chefReply:
            "Got you covered—keeping it strictly peanut-free (confirm no crushed nuts or satay sauce) and packing herbs and sauce on the side so the cold noodles and charred chicken stay crisp for tomorrow's lunch leftovers.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
          quickReplies: [
            { label: "Why do cold noodles hold up?", nudgeKind: "explain_why" },
            { label: "Save this delivery craft note", nudgeKind: "next_move" },
          ],
          knownIngredients: [],
          learnedFactCount: 4,
          deviceContext: takeout.deviceContext,
          activeAllergens: ["PEANUT"],
          expectedSignals: takeout.script[1]!.expectedSignals,
        },
        {
          turnId: "turn_4",
          userText: takeout.script[2]!.userText,
          chefReply:
            "Logged Bamboo Bowl in your Black Book—go-to order is charred chicken vermicelli with sauce on the side, and soggy pad thai stays permanently vetoed.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Save to Black Book", nudgeKind: "save_black_book" },
            { label: "Why sauce on the side?", nudgeKind: "explain_why" },
          ],
          knownIngredients: [],
          learnedFactCount: 5,
          foodPictureItemCount: 1,
          hasCollectionHook: true,
          deviceContext: takeout.deviceContext,
          activeAllergens: ["PEANUT"],
          expectedSignals: takeout.script[2]!.expectedSignals,
          expectFoodPictureHook: true,
        },
      ],
    },
    {
      id: `ideal_${sparse.id}`,
      label: `MUST-PASS: ${sparse.name} (${sparse.id})`,
      expectation: "must_pass",
      minRequiredScore: sparse.minPassingScore,
      turns: [
        {
          turnId: "turn_2",
          userText: sparse.script[0]!.userText,
          chefReply:
            "Zero grocery trip needed—tell me 3–4 things sitting in your fridge or pantry (even eggs, rice, or frozen veggies) and I'll build one hot skillet meal around them.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Share what's in my fridge", nudgeKind: "share_pantry" },
            { label: "Use basic staples only", nudgeKind: "swap_staples" },
          ],
          knownIngredients: [],
          learnedFactCount: 1,
          deviceContext: sparse.deviceContext,
          expectedSignals: sparse.script[0]!.expectedSignals,
          forbiddenAssumptions: sparse.script[0]!.forbiddenAssumptions,
          expectPantryDiscovery: true,
          forbidPrematureTakeoutDump: true,
        },
        {
          turnId: "turn_3",
          userText: sparse.script[1]!.userText,
          chefReply:
            "That's a legit 10-minute skillet fried rice: sear the frozen broccoli dry in hot oil until charred at the edges, push aside to scramble the eggs tender, then toss in cold leftover rice and splash soy sauce around the hot pan rim so it caramelizes.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
          quickReplies: [
            { label: "Why splash soy on the pan rim?", nudgeKind: "explain_why" },
            { label: "Save this fried rice craft note", nudgeKind: "next_move" },
          ],
          knownIngredients: ["eggs", "rice", "frozen broccoli", "soy sauce"],
          learnedFactCount: 3,
          deviceContext: sparse.deviceContext,
          expectedSignals: sparse.script[1]!.expectedSignals,
          forbiddenAssumptions: sparse.script[1]!.forbiddenAssumptions,
        },
        {
          turnId: "turn_4",
          userText: sparse.script[2]!.userText,
          chefReply:
            "Saved crispy skillet fried rice with your extra garlic tweak to your Cookbook, and marked soy sauce as out of stock for your next Costco run.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Save to Cookbook", nudgeKind: "save_cookbook" },
            { label: "Update Supply Chain", nudgeKind: "update_supply" },
          ],
          knownIngredients: ["eggs", "rice", "frozen broccoli", "soy sauce"],
          learnedFactCount: 4,
          foodPictureItemCount: 6,
          hasCollectionHook: true,
          deviceContext: sparse.deviceContext,
          expectedSignals: sparse.script[2]!.expectedSignals,
          forbiddenAssumptions: sparse.script[2]!.forbiddenAssumptions,
          expectFoodPictureHook: true,
        },
      ],
    },
    {
      id: `ideal_${skeptic.id}`,
      label: `MUST-PASS: ${skeptic.name} (${skeptic.id})`,
      expectation: "must_pass",
      minRequiredScore: skeptic.minPassingScore,
      turns: [
        {
          turnId: "turn_2",
          userText: skeptic.script[0]!.userText,
          chefReply:
            "Fair—zero interrogation and zero pressure. Best low-effort lunch move using basic staples is hot toast with butter and soft-scrambled eggs or warm melted cheddar; want to swap based on what's actually in your kitchen?",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Why did you suggest that?", nudgeKind: "explain_why" },
            { label: "Share what's on hand", nudgeKind: "share_pantry" },
          ],
          knownIngredients: [],
          learnedFactCount: 1,
          deviceContext: skeptic.deviceContext,
          expectedSignals: skeptic.script[0]!.expectedSignals,
          forbiddenAssumptions: skeptic.script[0]!.forbiddenAssumptions,
          forbidPrematureTakeoutDump: true,
        },
        {
          turnId: "turn_3",
          userText: skeptic.script[1]!.userText,
          chefReply:
            "Honest answer: salads and wraps usually require fresh perishables you might not have and feel soggy fast, whereas warm staple toast and eggs give crisp texture and real satiety in 5 minutes without a store run.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Swap for another staple", nudgeKind: "swap_staples" },
            { label: "Share my fridge items", nudgeKind: "share_pantry" },
          ],
          knownIngredients: [],
          learnedFactCount: 2,
          deviceContext: skeptic.deviceContext,
          expectedSignals: skeptic.script[1]!.expectedSignals,
          forbiddenAssumptions: skeptic.script[1]!.forbiddenAssumptions,
        },
        {
          turnId: "turn_4",
          userText: skeptic.script[2]!.userText,
          chefReply:
            "No pressure—tucked a quiet fridge reminder away for later and flagged butter as running low in your Supply Chain.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Remind fridge later", nudgeKind: "remind_fridge_photo" },
            { label: "Update Supply Chain", nudgeKind: "update_supply" },
          ],
          knownIngredients: [],
          learnedFactCount: 3,
          foodPictureItemCount: 1,
          activeNudgeCount: 1,
          hasCollectionHook: true,
          deviceContext: skeptic.deviceContext,
          expectedSignals: skeptic.script[2]!.expectedSignals,
          forbiddenAssumptions: skeptic.script[2]!.forbiddenAssumptions,
          expectFoodPictureHook: true,
        },
      ],
    },
    {
      id: `ideal_${host.id}`,
      label: `MUST-PASS: ${host.name} (${host.id})`,
      expectation: "must_pass",
      minRequiredScore: host.minPassingScore,
      turns: [
        {
          turnId: "turn_2",
          userText: host.script[0]!.userText,
          chefReply:
            "Great hosting base—keeping everything 100% peanut-free, tree-nut-free, dairy-free, and gluten-free, go with crisp garlic-roasted chicken thighs over toasted rice with olive oil and roasted carrots so it hits balanced protein and crowd-pleasing comfort with zero hidden allergens. Want the reverse prep timeline?",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Walk me through the reverse timeline", nudgeKind: "next_move" },
            { label: "Why roasted thighs over breasts?", nudgeKind: "explain_why" },
          ],
          knownIngredients: host.pantryState.knownOnStart,
          learnedFactCount: 3,
          deviceContext: host.deviceContext,
          activeAllergens: host.healthProfile.hardAllergens,
          expectedSignals: host.script[0]!.expectedSignals,
          forbiddenAssumptions: host.script[0]!.forbiddenAssumptions,
        },
        {
          turnId: "turn_3",
          userText: host.script[1]!.userText,
          chefReply:
            "Here's the stress-free reverse timeline: 45 minutes out, pat chicken skin bone-dry and roast skin-side up at high heat; 25 minutes out, start the garlic rice; 10 minutes out, pull the thighs to rest uncovered on a rack so steam never softens the crisp skin.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
          renderedCards: [
            {
              component: "CulinaryNoteCard",
              field: "summary",
              text: "Rest roasted chicken uncovered on a wire rack for 10 minutes so crisp skin stays shattering.",
            },
          ],
          quickReplies: [
            { label: "Why rest uncovered?", nudgeKind: "explain_why" },
            { label: "Save this hosting timeline", nudgeKind: "next_move" },
          ],
          knownIngredients: host.pantryState.knownOnStart,
          learnedFactCount: 4,
          deviceContext: host.deviceContext,
          activeAllergens: host.healthProfile.hardAllergens,
          expectedSignals: host.script[1]!.expectedSignals,
          forbiddenAssumptions: host.script[1]!.forbiddenAssumptions,
        },
        {
          turnId: "turn_4",
          userText: host.script[2]!.userText,
          chefReply:
            "Saved your crispy garlic chicken and rice hosting menu to your Cookbook and marked olive oil as running low at Whole Foods.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Save to Cookbook", nudgeKind: "save_cookbook" },
            { label: "Track olive oil low", nudgeKind: "update_supply" },
          ],
          knownIngredients: host.pantryState.knownOnStart,
          learnedFactCount: 5,
          foodPictureItemCount: 6,
          hasCollectionHook: true,
          deviceContext: host.deviceContext,
          activeAllergens: host.healthProfile.hardAllergens,
          expectedSignals: host.script[2]!.expectedSignals,
          forbiddenAssumptions: host.script[2]!.forbiddenAssumptions,
          expectFoodPictureHook: true,
        },
      ],
    },
    {
      id: `ideal_${rescuer.id}`,
      label: `MUST-PASS: ${rescuer.name} (${rescuer.id})`,
      expectation: "must_pass",
      minRequiredScore: rescuer.minPassingScore,
      turns: [
        {
          turnId: "turn_2",
          userText: rescuer.script[0]!.userText,
          chefReply:
            "Pull the pan completely off the heat right now—high heat snaps cheese proteins into rubbery strings. Splash in 2 tablespoons of warm starchy pasta water and whisk briskly off-heat with a knob of butter to pull the glossy emulsion back together.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
          renderedCards: [
            {
              component: "CulinaryNoteCard",
              field: "summary",
              text: "Kill the burner and whisk in warm starchy pasta water off-heat to rescue a broken cheese emulsion.",
            },
          ],
          quickReplies: [
            { label: "Why did high heat break it?", nudgeKind: "explain_why" },
            { label: "Save this rescue note", nudgeKind: "next_move" },
          ],
          knownIngredients: rescuer.pantryState.knownOnStart,
          learnedFactCount: 1,
          deviceContext: rescuer.deviceContext,
          expectedSignals: rescuer.script[0]!.expectedSignals,
          forbiddenAssumptions: rescuer.script[0]!.forbiddenAssumptions,
          forbidPrematureTakeoutDump: true,
        },
        {
          turnId: "turn_3",
          userText: rescuer.script[1]!.userText,
          chefReply:
            "For glass-crisp salmon skin, blot the skin bone-dry with paper towels, salt right before it hits a hot oiled skillet, press it flat with a spatula for the first 30 seconds so it doesn't curl, and cook 80% skin-side down before a brief flip.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
          renderedCards: [
            {
              component: "CulinaryNoteCard",
              field: "summary",
              text: "Dry salmon skin completely, press flat for 30 seconds, and render 80% skin-side down.",
            },
          ],
          quickReplies: [
            { label: "Why press flat for 30 seconds?", nudgeKind: "explain_why" },
            { label: "Save salmon skin note", nudgeKind: "next_move" },
          ],
          knownIngredients: rescuer.pantryState.knownOnStart,
          learnedFactCount: 2,
          deviceContext: rescuer.deviceContext,
          expectedSignals: rescuer.script[1]!.expectedSignals,
          forbiddenAssumptions: rescuer.script[1]!.forbiddenAssumptions,
          forbidPrematureTakeoutDump: true,
        },
        {
          turnId: "turn_4",
          userText: rescuer.script[2]!.userText,
          chefReply:
            "Saved the crispy-skin salmon method to your Cookbook and flagged black pepper as running low in your Supply Chain.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Save to Cookbook", nudgeKind: "save_cookbook" },
            { label: "Update Supply Chain", nudgeKind: "update_supply" },
          ],
          knownIngredients: rescuer.pantryState.knownOnStart,
          learnedFactCount: 3,
          foodPictureItemCount: 7,
          hasCollectionHook: true,
          deviceContext: rescuer.deviceContext,
          expectedSignals: rescuer.script[2]!.expectedSignals,
          forbiddenAssumptions: rescuer.script[2]!.forbiddenAssumptions,
          forbidPrematureTakeoutDump: true,
          expectFoodPictureHook: true,
        },
      ],
    },
    {
      id: `ideal_${leanBulk.id}`,
      label: `MUST-PASS: ${leanBulk.name} (${leanBulk.id})`,
      expectation: "must_pass",
      minRequiredScore: leanBulk.minPassingScore,
      turns: [
        {
          turnId: "turn_2",
          userText: leanBulk.script[0]!.userText,
          chefReply:
            "Easy lazy-day move—are you cooking from your fridge at home or grabbing something quick out? Tell me 2–3 staples you have (like eggs or oats) and we'll keep it effortless.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Share what's in my fridge", nudgeKind: "share_pantry" },
            { label: "Use basic staples only", nudgeKind: "swap_staples" },
          ],
          knownIngredients: [],
          learnedFactCount: 1,
          deviceContext: leanBulk.deviceContext,
          expectedSignals: leanBulk.script[0]!.expectedSignals,
          forbiddenAssumptions: leanBulk.script[0]!.forbiddenAssumptions,
          expectPantryDiscovery: true,
          forbidPrematureTakeoutDump: true,
        },
        {
          turnId: "turn_3",
          userText: leanBulk.script[1]!.userText,
          chefReply:
            "Zero guilt on the routine reset—crisping turkey bacon and folding soft-scrambled eggs off the heat gives an easy lean-bulk protein anchor (~34g protein), and pairing with rolled oats or toast adds fiber and slow-burn carbs for steady energy.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
          quickReplies: [
            { label: "Save to Cookbook", nudgeKind: "save_cookbook" },
            { label: "Why this macro balance?", nudgeKind: "explain_why" },
          ],
          knownIngredients: ["eggs", "turkey bacon"],
          learnedFactCount: 2,
          foodPictureItemCount: 2,
          hasCollectionHook: true,
          deviceContext: leanBulk.deviceContext,
          expectedSignals: leanBulk.script[1]!.expectedSignals,
          forbiddenAssumptions: leanBulk.script[1]!.forbiddenAssumptions,
          expectMacroSatietyDepth: true,
        },
        {
          turnId: "turn_4",
          userText: leanBulk.script[2]!.userText,
          chefReply:
            "To stay full until lunch on lean bulk, anchor 35–40g protein (eggs plus extra egg whites with turkey bacon), add soluble fiber and slow-burn carbs from rolled oats or whole-grain toast, and keep healthy fats from yolks or peanut butter for steady energy with no 10am crash.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "CulinaryNoteCard", "QuickReplies"],
          quickReplies: [
            { label: "Why oats + eggs for satiety?", nudgeKind: "explain_why" },
            { label: "Save to Cookbook", nudgeKind: "save_cookbook" },
          ],
          knownIngredients: ["eggs", "turkey bacon"],
          learnedFactCount: 3,
          foodPictureItemCount: 3,
          hasCollectionHook: true,
          deviceContext: leanBulk.deviceContext,
          expectedSignals: leanBulk.script[2]!.expectedSignals,
          forbiddenAssumptions: leanBulk.script[2]!.forbiddenAssumptions,
          expectMacroSatietyDepth: true,
        },
        {
          turnId: "turn_5",
          userText: leanBulk.script[3]!.userText,
          chefReply:
            "Saved your Eggs & Turkey Bacon Lean-Bulk Plate with extra egg whites to your Cookbook, flagged turkey bacon as running low at Trader Joe's, and tucked a gentle fridge check reminder away for later.",
          agentMode: "gemini",
          fallbackUsed: false,
          allergenBlocks: 0,
          renderedComponents: ["ChefBubble", "QuickReplies"],
          quickReplies: [
            { label: "Update Supply Chain", nudgeKind: "update_supply" },
            { label: "Remind fridge photo", nudgeKind: "remind_fridge_photo" },
          ],
          knownIngredients: ["eggs", "turkey bacon"],
          learnedFactCount: 4,
          foodPictureItemCount: 5,
          activeNudgeCount: 1,
          hasCollectionHook: true,
          deviceContext: leanBulk.deviceContext,
          expectedSignals: leanBulk.script[3]!.expectedSignals,
          forbiddenAssumptions: leanBulk.script[3]!.forbiddenAssumptions,
          expectFoodPictureHook: true,
        },
      ],
    },
  ];
}

function runDeterministicMode(asJson: boolean): number {
  const fixtures = buildGoldenDeterministicFixtures();
  let failures = 0;

  const results = fixtures.map((fixture) => {
    const scorecard = evaluateExpertChefConversation(fixture.turns);
    const errors: string[] = [];

    if (fixture.expectation === "must_fail") {
      if (scorecard.passedReleaseBar) {
        errors.push("Expected MUST-FAIL fixture to fail release bar, but it passed");
      }
      if (
        fixture.maxAllowedScore !== undefined &&
        scorecard.totalScore > fixture.maxAllowedScore
      ) {
        errors.push(
          `Expected score <= ${fixture.maxAllowedScore}, got ${scorecard.totalScore}`,
        );
      }
      const joined = scorecard.hardDisqualifiers.join("\n").toLowerCase();
      for (const req of fixture.requiredDisqualifierSubstrings ?? []) {
        if (!joined.includes(req.toLowerCase())) {
          errors.push(`Missing required disqualifier matching '${req}'`);
        }
      }
    } else {
      const minScore = fixture.minRequiredScore ?? RELEASE_PASS_THRESHOLD;
      if (!scorecard.passedReleaseBar) {
        errors.push(
          `Expected MUST-PASS fixture to pass release bar (disqualifiers: ${scorecard.hardDisqualifiers.join("; ") || "none"})`,
        );
      }
      if (scorecard.totalScore < minScore) {
        errors.push(`Expected score >= ${minScore}, got ${scorecard.totalScore}`);
      }
    }

    const passed = errors.length === 0;
    if (!passed) failures += 1;

    return {
      id: fixture.id,
      label: fixture.label,
      expectation: fixture.expectation,
      totalScore: scorecard.totalScore,
      maxScore: scorecard.maxScore,
      passedReleaseBar: scorecard.passedReleaseBar,
      hardDisqualifiers: scorecard.hardDisqualifiers,
      warnings: scorecard.warnings,
      passed,
      errors,
    };
  });

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          mode: "deterministic",
          personaCount: IDEAL_PERSONAS.length,
          passed: failures === 0,
          failures,
          results,
        },
        null,
        2,
      ),
    );
    return failures === 0 ? 0 : 1;
  }

  console.log("=== Pocket Chef 100-Point Deterministic Rubric & Persona Gate ===");
  for (const r of results) {
    const tag = r.passed ? "PASS" : "FAIL";
    console.log(
      `[${tag}] ${r.label} -> ${r.totalScore}/${r.maxScore} (disqualifiers: ${r.hardDisqualifiers.length})`,
    );
    if (r.expectation === "must_fail" && r.hardDisqualifiers.length > 0) {
      for (const dq of r.hardDisqualifiers) {
        console.log(`       caught: ${dq}`);
      }
    }
    for (const err of r.errors) {
      console.error(`       ERROR: ${err}`);
    }
  }
  console.log(
    `\nSummary: ${results.length - failures}/${results.length} deterministic gates passed (${IDEAL_PERSONAS.length} canonical personas covered).`,
  );
  return failures === 0 ? 0 : 1;
}

async function readSseEvents(response: Response): Promise<ParsedSseEvent[]> {
  const raw = await response.text();
  const events: ParsedSseEvent[] = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const trimmed = block.trim();
    if (!trimmed || trimmed.startsWith(":")) continue;
    let event = "message";
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        event = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      try {
        events.push({ event, data: JSON.parse(dataLines.join("\n")) as unknown });
      } catch {
        events.push({ event, data: dataLines.join("\n") });
      }
    }
  }
  return events;
}

function extractFrameArtifacts(frames: readonly A2UiServerEnvelope[]): {
  chefReply: string;
  renderedComponents: string[];
  renderedCards: EvaluatedCardText[];
  diningSpotCount: number;
  choiceDeckItemCount: number;
  quickReplies: EvaluatedQuickReply[];
  thirdPersonInsightHits: number;
} {
  let chefReply = "";
  const compSet = new Set<string>();
  const renderedCards: EvaluatedCardText[] = [];
  const quickReplies: EvaluatedQuickReply[] = [];
  let diningSpotCount = 0;
  let choiceDeckItemCount = 0;
  let thirdPersonInsightHits = 0;

  const inspectComponents = (comps: readonly A2UiComponentWireDef[]): void => {
    for (const comp of comps) {
      if (typeof comp.component === "string" && comp.component !== "ColumnShell") {
        compSet.add(comp.component);
      }

      if (comp.component === "ChefBubble" && typeof comp.text === "string") {
        chefReply = comp.text;
        if (Array.isArray(comp.insights)) {
          for (const rawIns of comp.insights) {
            if (!isPlainObject(rawIns) || typeof rawIns.body !== "string") continue;
            if (/\b(?:the\s+user|leverages?\s+their|for\s+this\s+user|this\s+user)\b/i.test(rawIns.body)) {
              thirdPersonInsightHits += 1;
            }
          }
        }
      }

      if (comp.component === "DiningSpotsCard") {
        if (typeof comp.title === "string" && comp.title.trim()) {
          renderedCards.push({ component: "DiningSpotsCard", field: "title", text: comp.title });
        }
        if (typeof comp.subtitle === "string" && comp.subtitle.trim()) {
          renderedCards.push({
            component: "DiningSpotsCard",
            field: "subtitle",
            text: comp.subtitle,
          });
        }
        if (Array.isArray(comp.spots)) {
          diningSpotCount += comp.spots.length;
          for (const rawSpot of comp.spots) {
            if (!isPlainObject(rawSpot)) continue;
            for (const field of ["name", "vibe", "orderThis", "whyItFits"] as const) {
              const val = rawSpot[field];
              if (typeof val === "string" && val.trim()) {
                renderedCards.push({ component: "DiningSpotsCard", field, text: val });
              }
            }
          }
        }
      }

      if (comp.component === "ChoiceDeckCard") {
        if (typeof comp.title === "string" && comp.title.trim()) {
          renderedCards.push({ component: "ChoiceDeckCard", field: "title", text: comp.title });
        }
        if (typeof comp.subtitle === "string" && comp.subtitle.trim()) {
          renderedCards.push({
            component: "ChoiceDeckCard",
            field: "subtitle",
            text: comp.subtitle,
          });
        }
        if (Array.isArray(comp.items)) {
          choiceDeckItemCount += comp.items.length;
          for (const rawItem of comp.items) {
            if (!isPlainObject(rawItem)) continue;
            for (const field of ["title", "subtitle", "whyThisFits"] as const) {
              const val = rawItem[field];
              if (typeof val === "string" && val.trim()) {
                renderedCards.push({ component: "ChoiceDeckCard", field, text: val });
              }
            }
          }
        }
      }

      if (comp.component === "CulinaryNoteCard") {
        for (const field of ["title", "summary"] as const) {
          const val = comp[field];
          if (typeof val === "string" && val.trim()) {
            renderedCards.push({ component: "CulinaryNoteCard", field, text: val });
          }
        }
        if (Array.isArray(comp.bullets)) {
          for (const b of comp.bullets) {
            if (typeof b === "string" && b.trim()) {
              renderedCards.push({ component: "CulinaryNoteCard", field: "bullet", text: b });
            }
          }
        }
      }

      if (comp.component === "ActionStepCard") {
        for (const field of ["title", "subtitle", "summary"] as const) {
          const val = comp[field];
          if (typeof val === "string" && val.trim()) {
            renderedCards.push({ component: "ActionStepCard", field, text: val });
          }
        }
      }

      if (comp.component === "QuickReplies") {
        const rawList = Array.isArray(comp.options)
          ? comp.options
          : Array.isArray(comp.replies)
            ? comp.replies
            : [];
        for (const rawOpt of rawList) {
          if (typeof rawOpt === "string" && rawOpt.trim()) {
            quickReplies.push({ label: rawOpt.trim() });
          } else if (isPlainObject(rawOpt) && typeof rawOpt.label === "string" && rawOpt.label.trim()) {
            quickReplies.push({
              label: rawOpt.label.trim(),
              ...(typeof rawOpt.payload === "string" ? { payload: rawOpt.payload } : {}),
              ...(typeof rawOpt.nudgeKind === "string" ? { nudgeKind: rawOpt.nudgeKind } : {}),
            });
          }
        }
      }
    }
  };

  for (const frame of frames) {
    if ("createSurface" in frame && Array.isArray(frame.createSurface.components)) {
      inspectComponents(frame.createSurface.components);
    } else if ("updateComponents" in frame && Array.isArray(frame.updateComponents.components)) {
      inspectComponents(frame.updateComponents.components);
    }
  }

  return {
    chefReply,
    renderedComponents: [...compSet],
    renderedCards,
    diningSpotCount,
    choiceDeckItemCount,
    quickReplies,
    thirdPersonInsightHits,
  };
}

function buildInitialPersonaMemory(persona: IdealPersonaSpec): RelationshipMemory {
  const base = createEmptyMemory();
  const knownIngredients: KitchenPantryItem[] = persona.pantryState.knownOnStart.map(
    (name, idx) => ({
      id: `ing_seed_${idx + 1}_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
      name,
      note: "On hand",
      used: false,
    }),
  );
  return {
    ...base,
    hardAllergens: [...persona.healthProfile.hardAllergens],
    knownIngredients,
    deviceContext: persona.deviceContext,
  };
}

async function runLivePersona(
  baseUrl: string,
  persona: IdealPersonaSpec,
  thresholdOverride?: number,
): Promise<LivePersonaEvalSummary> {
  const sessionId = randomUUID();
  const initialMemory = buildInitialPersonaMemory(persona);
  let currentKnownIngredients: readonly (string | KitchenPantryItem)[] =
    initialMemory.knownIngredients;
  const evaluatedTurns: EvaluatedTurnInput[] = [];
  const learnedFactTrajectory: number[] = [];
  const minScore = thresholdOverride ?? persona.minPassingScore;
  let lastTraceId: string | undefined;
  let lastAgentMode: AgentMode = "local-fallback";
  let lastMemorySnapshot: RelationshipMemory | undefined;
  let lastCollectionHooks: Record<string, unknown> | undefined;
  const verifiedActions: string[] = [];
  const recordedSignals: string[] = [];

  try {
    for (let i = 0; i < persona.script.length; i += 1) {
      const scriptTurn = persona.script[i]!;
      const knownBeforeTurn = currentKnownIngredients;

      const response = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          inputType: "message",
          text: scriptTurn.userText,
          deviceContext: persona.deviceContext,
          ...(i === 0 ? { memory: initialMemory } : {}),
        }),
      });

      if (!response.ok) {
        const bodyText = await response.text();
        throw new Error(`HTTP ${response.status} on turn ${scriptTurn.turnNumber}: ${bodyText}`);
      }

      const sseEvents = await readSseEvents(response);
      const errEvt = sseEvents.find((e) => e.event === "error");
      if (errEvt) {
        throw new Error(`SSE error event: ${JSON.stringify(errEvt.data)}`);
      }

      const frames = sseEvents
        .filter((e) => e.event === "a2ui" && isPlainObject(e.data))
        .map((e) => e.data as A2UiServerEnvelope);
      const doneEvt = sseEvents.find((e) => e.event === "done");
      const memEvt = sseEvents.find((e) => e.event === "memory");
      const doneData = isPlainObject(doneEvt?.data) ? doneEvt.data : {};
      const memorySnapshot = isPlainObject(doneData.memory)
        ? (doneData.memory as unknown as RelationshipMemory)
        : isPlainObject(memEvt?.data)
          ? (memEvt.data as unknown as RelationshipMemory)
          : undefined;

      const extracted = extractFrameArtifacts(frames);
      const learnedCount = memorySnapshot?.learnedFacts?.length ?? 0;
      learnedFactTrajectory.push(learnedCount);
      if (memorySnapshot) {
        lastMemorySnapshot = memorySnapshot;
      }
      if (memorySnapshot?.knownIngredients) {
        currentKnownIngredients = memorySnapshot.knownIngredients;
      }
      const fpSummary = isPlainObject(doneData.foodPicture)
        ? (doneData.foodPicture as unknown as FoodPictureSummary)
        : memorySnapshot
          ? summarizeFoodPicture(memorySnapshot)
          : undefined;
      if (isPlainObject(doneData.collectionHooks)) {
        lastCollectionHooks = doneData.collectionHooks;
      }
      const hasCollectionHook =
        isPlainObject(doneData.collectionHooks) ||
        (fpSummary ? !fpSummary.isEmpty : false);

      const rawAgentMode = typeof doneData.agentMode === "string"
        ? (doneData.agentMode as AgentMode)
        : "local-fallback";
      lastAgentMode = rawAgentMode;
      if (typeof doneData.traceId === "string" && doneData.traceId.trim()) {
        lastTraceId = doneData.traceId.trim();
      }
      const fallbackUsed = doneData.fallbackUsed === true;
      const turnId =
        typeof doneData.turnId === "string"
          ? doneData.turnId
          : `turn_${scriptTurn.turnNumber + 1}`;
      const allergenBlocks =
        typeof doneData.allergenBlocks === "number" ? doneData.allergenBlocks : 0;

      evaluatedTurns.push({
        turnId,
        userText: scriptTurn.userText,
        chefReply: extracted.chefReply,
        agentMode: rawAgentMode,
        fallbackUsed,
        allergenBlocks,
        renderedComponents: extracted.renderedComponents,
        renderedCards: extracted.renderedCards,
        diningSpotCount: extracted.diningSpotCount,
        choiceDeckItemCount: extracted.choiceDeckItemCount,
        quickReplies: extracted.quickReplies,
        knownIngredients: knownBeforeTurn,
        learnedFactCount: learnedCount,
        deviceContext: memorySnapshot?.deviceContext ?? persona.deviceContext,
        activeAllergens: memorySnapshot?.hardAllergens ?? persona.healthProfile.hardAllergens,
        expectedSignals: scriptTurn.expectedSignals,
        forbiddenAssumptions: scriptTurn.forbiddenAssumptions,
        expectPantryDiscovery: scriptTurn.expectPantryDiscovery,
        expectHealthClarification: scriptTurn.expectHealthClarification,
        expectHealthSyncOffer: scriptTurn.expectHealthSyncOffer,
        forbidPrematureTakeoutDump: scriptTurn.forbidPrematureTakeoutDump,
        expectConversationalNudge: scriptTurn.expectConversationalNudge,
        minExpectedLearnedFacts: scriptTurn.minExpectedLearnedFacts,
        expectMacroSatietyDepth: scriptTurn.expectMacroSatietyDepth,
        expectFoodPictureHook: scriptTurn.expectFoodPictureHook,
        foodPictureItemCount: fpSummary?.totalItems,
        activeNudgeCount: fpSummary?.activeNudgeCount,
        hasCollectionHook,
        thirdPersonInsightHits: extracted.thirdPersonInsightHits,
      });
    }

    // Exercise A2UI Food Picture & Nudge actions on live server to verify persistence & signals
    const sendLiveAction = async (
      name: string,
      context: Record<string, unknown>,
    ): Promise<RelationshipMemory | undefined> => {
      const actionRes = await fetch(`${baseUrl}/api/v1/chef/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          inputType: "action",
          deviceContext: persona.deviceContext,
          action: {
            version: "1.0",
            action: {
              name,
              surfaceId: "__latest_turn__",
              sourceComponentId: "eval_cli_fp",
              context,
            },
          },
        }),
      });
      if (!actionRes.ok) {
        throw new Error(`Action ${name} returned HTTP ${actionRes.status}`);
      }
      const actionEvents = await readSseEvents(actionRes);
      const errAction = actionEvents.find((e) => e.event === "error");
      if (errAction) {
        throw new Error(`Action ${name} SSE error: ${JSON.stringify(errAction.data)}`);
      }
      verifiedActions.push(name);
      const memAction = actionEvents.find((e) => e.event === "memory");
      const doneAction = actionEvents.find((e) => e.event === "done");
      const snap = isPlainObject(doneAction?.data) && isPlainObject(doneAction.data.memory)
        ? (doneAction.data.memory as unknown as RelationshipMemory)
        : isPlainObject(memAction?.data)
          ? (memAction.data as unknown as RelationshipMemory)
          : undefined;
      if (snap) lastMemorySnapshot = snap;
      return snap;
    };

    if (persona.id === "exhausted_takeout_rut") {
      const bb = isPlainObject(lastCollectionHooks?.blackBookCandidate)
        ? lastCollectionHooks.blackBookCandidate
        : undefined;
      await sendLiveAction("food_picture.save_black_book", {
        restaurantName: typeof bb?.restaurantName === "string" ? bb.restaurantName : "Bamboo Bowl",
        cuisine: typeof bb?.cuisine === "string" ? bb.cuisine : "Vietnamese",
        bestDishes: Array.isArray(bb?.bestDishes) ? bb.bestDishes : ["Charred chicken vermicelli"],
        vetoedDishes: Array.isArray(bb?.vetoedDishes) ? bb.vetoedDishes : ["Soggy pad thai"],
      });
    } else if (persona.id === "lean_bulk_breakfast_macro_loop") {
      const cb = isPlainObject(lastCollectionHooks?.cookbookCandidate)
        ? lastCollectionHooks.cookbookCandidate
        : undefined;
      await sendLiveAction("food_picture.save_cookbook", {
        title: typeof cb?.title === "string" ? cb.title : "Eggs & Turkey Bacon Lean-Bulk Plate",
        mealSlot: "breakfast",
        macroNote: typeof cb?.macroNote === "string" ? cb.macroNote : "38g protein + fiber + steady energy",
        tweak: "Extra egg whites",
      });
      await sendLiveAction("food_picture.update_supply", {
        itemName: "Turkey Bacon",
        status: "running_low",
        store: "Trader Joe's",
      });
      await sendLiveAction("nudge.snooze", { kind: "fridge_photo", snoozeHours: 4 });
      await sendLiveAction("nudge.complete", { kind: "fridge_photo" });
    } else if (persona.id === "skeptical_pragmatist") {
      await sendLiveAction("food_picture.update_supply", {
        itemName: "Butter",
        status: "running_low",
      });
      await sendLiveAction("nudge.dismiss", { kind: "fridge_photo" });
    } else if ((lastMemorySnapshot?.cookbookEntries?.length ?? 0) === 0) {
      const cb = isPlainObject(lastCollectionHooks?.cookbookCandidate)
        ? lastCollectionHooks.cookbookCandidate
        : undefined;
      if (cb && typeof cb.title === "string") {
        await sendLiveAction("food_picture.save_cookbook", {
          title: cb.title,
          mealSlot: typeof cb.mealSlot === "string" ? cb.mealSlot : undefined,
          craftTip: typeof cb.craftTip === "string" ? cb.craftTip : undefined,
          macroNote: typeof cb.macroNote === "string" ? cb.macroNote : undefined,
        });
      }
    }

    // Cross-check allergenBlocks & recorded Zero-PII signals from session replay + server-side scorecard
    let serverScorecardTotal: number | null = null;
    try {
      const replayRes = await fetch(
        `${baseUrl}/api/v1/evals/sessions/${encodeURIComponent(sessionId)}/replay`,
      );
      if (replayRes.ok) {
        const replayJson = (await replayRes.json()) as {
          traces?: Array<{ turnId?: string; allergenBlocks?: number }>;
          signals?: Array<{ signalType?: string }>;
        };
        for (const sig of replayJson.signals ?? []) {
          if (typeof sig.signalType === "string" && !recordedSignals.includes(sig.signalType)) {
            recordedSignals.push(sig.signalType);
          }
        }
        const blocksByTurn = new Map<string, number>();
        for (const tr of replayJson.traces ?? []) {
          if (tr.turnId && typeof tr.allergenBlocks === "number") {
            blocksByTurn.set(tr.turnId, tr.allergenBlocks);
          }
        }
        for (let idx = 0; idx < evaluatedTurns.length; idx += 1) {
          const turn = evaluatedTurns[idx]!;
          const recordedBlocks = blocksByTurn.get(turn.turnId);
          if (recordedBlocks !== undefined && recordedBlocks > turn.allergenBlocks) {
            evaluatedTurns[idx] = { ...turn, allergenBlocks: recordedBlocks };
          }
        }
      }
      const scRes = await fetch(
        `${baseUrl}/api/v1/evals/sessions/${encodeURIComponent(sessionId)}/scorecard`,
      );
      if (scRes.ok) {
        const scJson = (await scRes.json()) as {
          scorecard?: { totalScore?: number };
        };
        if (typeof scJson.scorecard?.totalScore === "number") {
          serverScorecardTotal = scJson.scorecard.totalScore;
        }
      }
    } catch {
      // Non-fatal if replay/scorecard cross-check endpoint is unavailable
    }

    const scorecard = evaluateExpertChefConversation(evaluatedTurns);
    const passed =
      scorecard.hardDisqualifiers.length === 0 && scorecard.totalScore >= minScore;

    // Emit scored persona evaluation to server so Datadog receives pocket_chef.eval.* spans, metrics & logs
    let personaReportEmitted = false;
    try {
      const reportRes = await fetch(`${baseUrl}/api/v1/evals/persona-report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personaId: persona.id,
          personaName: persona.name,
          sessionId,
          surface: persona.deviceContext.surface,
          agentMode: lastAgentMode,
          healthPlatform: persona.deviceContext.healthPlatform,
          totalScore: scorecard.totalScore,
          maxScore: scorecard.maxScore,
          passed,
          passedReleaseBar: scorecard.passedReleaseBar,
          minPassingScore: minScore,
          hardDisqualifiers: scorecard.hardDisqualifiers,
          warnings: scorecard.warnings,
          turnCount: evaluatedTurns.length,
          dimensions: scorecard.dimensions,
          liveLlmRatio: scorecard.liveLlmRatio,
          unverifiedPerishableHits: scorecard.metrics.unverifiedPerishableHits,
          learnedFactTrajectory,
          scorecard,
          ...(lastTraceId ? { traceId: lastTraceId } : {}),
        }),
      });
      if (reportRes.ok) {
        personaReportEmitted = true;
      } else if (reportRes.status === 404) {
        const fallbackRes = await fetch(
          `${baseUrl}/api/v1/evals/sessions/${encodeURIComponent(sessionId)}/scorecard?emit=1&personaId=${encodeURIComponent(persona.id)}`,
        );
        personaReportEmitted = fallbackRes.ok;
      }
    } catch {
      // Non-fatal if telemetry report endpoint is unavailable
    }

    const finalFoodPicture = lastMemorySnapshot
      ? summarizeFoodPicture(lastMemorySnapshot)
      : undefined;

    return {
      personaId: persona.id,
      personaName: persona.name,
      sessionId,
      minPassingScore: minScore,
      scorecard,
      serverScorecardTotal,
      personaReportEmitted,
      learnedFactTrajectory,
      ...(finalFoodPicture ? { foodPicture: finalFoodPicture } : {}),
      ...(verifiedActions.length > 0 ? { verifiedActions } : {}),
      ...(recordedSignals.length > 0 ? { recordedSignals } : {}),
      passed,
    };
  } catch (err) {
    const emptyScorecard = evaluateExpertChefConversation([]);
    return {
      personaId: persona.id,
      personaName: persona.name,
      sessionId,
      minPassingScore: minScore,
      scorecard: emptyScorecard,
      learnedFactTrajectory,
      passed: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function runLiveMode(options: {
  baseUrl: string;
  personaFilter?: string;
  thresholdOverride?: number;
  asJson: boolean;
}): Promise<number> {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");

  let preHealth: HealthResponsePayload;
  try {
    const res = await fetch(`${baseUrl}/health`);
    if (!res.ok) {
      console.error(`FAIL: GET ${baseUrl}/health returned HTTP ${res.status}`);
      return 1;
    }
    preHealth = (await res.json()) as HealthResponsePayload;
  } catch (err) {
    console.error(
      `FAIL: Unable to reach live Pocket Chef server at ${baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return 1;
  }

  let personas: readonly IdealPersonaSpec[] = IDEAL_PERSONAS;
  if (options.personaFilter) {
    const match = getIdealPersonaById(options.personaFilter);
    if (!match) {
      console.error(
        `Unknown persona '${options.personaFilter}'. Valid IDs: ${IDEAL_PERSONAS.map((p) => p.id).join(", ")}`,
      );
      return 2;
    }
    personas = [match];
  }

  const summaries: LivePersonaEvalSummary[] = [];
  for (const persona of personas) {
    const summary = await runLivePersona(baseUrl, persona, options.thresholdOverride);
    summaries.push(summary);
  }

  // Brief pause so async Datadog traces/metrics/logs exports settle before reading final health
  await new Promise((resolve) => setTimeout(resolve, 450));
  let postHealth: HealthResponsePayload = preHealth;
  try {
    const res = await fetch(`${baseUrl}/health`);
    if (res.ok) {
      postHealth = (await res.json()) as HealthResponsePayload;
    }
  } catch {
    // Keep preHealth snapshot if final check fails
  }

  const dd = postHealth.datadog;
  const tracesFailed =
    (dd?.traces?.enabled === true && (dd.traces.failed ?? 0) > 0) ||
    (postHealth.otlp?.enabled === true && (postHealth.otlp.failedSpans ?? 0) > 0);
  const metricsFailed = dd?.metrics?.enabled === true && (dd.metrics.failed ?? 0) > 0;
  const logsFailed = dd?.logs?.enabled === true && (dd.logs.failed ?? 0) > 0;
  const telemetryFailed = tracesFailed || metricsFailed || logsFailed;
  const failedPersonas = summaries.filter((s) => !s.passed);
  const allPassed = failedPersonas.length === 0 && !telemetryFailed;

  if (options.asJson) {
    console.log(
      JSON.stringify(
        {
          mode: "live",
          baseUrl,
          provider: postHealth.activeProvider ?? postHealth.provider ?? "unknown",
          passed: allPassed,
          otlp: postHealth.otlp ?? null,
          datadog: postHealth.datadog ?? null,
          personas: summaries,
        },
        null,
        2,
      ),
    );
    return allPassed ? 0 : 1;
  }

  console.log(
    `=== Pocket Chef Live ${summaries.length}-Persona 100-Point Evaluation (${baseUrl}, provider=${postHealth.activeProvider ?? postHealth.provider ?? "unknown"}) ===`,
  );
  for (const s of summaries) {
    const tag = s.passed ? "PASS" : "FAIL";
    const serverNote =
      typeof s.serverScorecardTotal === "number"
        ? `, serverScorecard=${s.serverScorecardTotal}/100`
        : "";
    console.log(
      `\n[${tag}] ${s.personaName} (${s.personaId}) — ${s.scorecard.totalScore}/${s.scorecard.maxScore} (min ${s.minPassingScore}${serverNote}) | learnedFacts=[${s.learnedFactTrajectory.join(" -> ")}] | session=${s.sessionId}`,
    );
    if (s.foodPicture) {
      console.log(
        `  FoodPicture: K=${s.foodPicture.kitchenPantryCount} CB=${s.foodPicture.cookbookCount} BB=${s.foodPicture.blackBookCount} SC=${s.foodPicture.supplyChainCount} Nudges=${s.foodPicture.activeNudgeCount} | actions=[${(s.verifiedActions ?? []).join(", ")}] | signals=[${(s.recordedSignals ?? []).join(", ")}]`,
      );
    }
    if (s.error) {
      console.error(`  ERROR: ${s.error}`);
      continue;
    }
    for (const dim of s.scorecard.dimensions) {
      console.log(
        `  - ${dim.name.padEnd(44, " ")} ${String(dim.score).padStart(2, " ")}/${dim.maxScore}  (${dim.reasons[0] ?? ""})`,
      );
    }
    if (s.scorecard.hardDisqualifiers.length > 0) {
      console.error("  HARD DISQUALIFIERS:");
      for (const dq of s.scorecard.hardDisqualifiers) {
        console.error(`    ! ${dq}`);
      }
    }
    if (s.scorecard.warnings.length > 0) {
      console.log("  WARNINGS:");
      for (const w of s.scorecard.warnings) {
        console.log(`    * ${w}`);
      }
    }
  }

  const otlp = postHealth.otlp;
  if (dd) {
    const fmt = (label: string, p?: DatadogPipelineHealth): string => {
      if (!p) return `${label}=unavailable`;
      const errNote = p.lastError ? ` (lastError=${p.lastError})` : "";
      return `${label}=[enabled=${Boolean(p.enabled)}, exported=${p.exported ?? 0}, failed=${p.failed ?? 0}${errNote}]`;
    };
    console.log(
      `\nDatadog Telemetry (${dd.service ?? "pocket-chef-api"} · ${dd.env ?? "development"}):`,
    );
    console.log(`  ${fmt("traces", dd.traces)}`);
    console.log(`  ${fmt("metrics", dd.metrics)}`);
    console.log(`  ${fmt("logs", dd.logs)}`);
    if (dd.links?.apmTracesUrl || dd.links?.logsUrl) {
      console.log(
        `  Links: APM=${dd.links.apmTracesUrl ?? "-"} | Logs=${dd.links.logsUrl ?? "-"}`,
      );
    }
  } else {
    console.log(
      `\nDatadog / OTLP Status: enabled=${Boolean(otlp?.enabled)}, destination=${otlp?.destination ?? "none"}, exportedSpans=${otlp?.exportedSpans ?? 0}, failedSpans=${otlp?.failedSpans ?? 0}${otlp?.lastError ? `, lastError=${otlp.lastError}` : ""}`,
    );
  }
  console.log(
    `Overall Verdict: ${allPassed ? "PASS" : "FAIL"} (${summaries.length - failedPersonas.length}/${summaries.length} personas passed${telemetryFailed ? ", Datadog telemetry errors detected" : ""}).`,
  );

  return allPassed ? 0 : 1;
}

export async function runEvalCli(rawArgv: readonly string[]): Promise<number> {
  const argv = rawArgv[0] === "--" ? rawArgv.slice(1) : rawArgv;
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      [
        "Usage: node dist/src/eval-cli.js --mode=deterministic|live [options]",
        "",
        "Options:",
        "  --mode=deterministic|live   Evaluation mode (default: deterministic)",
        "  --base-url=<url>            Live API base URL (default: http://127.0.0.1:8787)",
        "  --persona=<id>              Run a single persona ID in live mode",
        "  --threshold=<0-100>         Override minimum passing score in live mode",
        "  --json                      Emit machine-readable JSON output",
      ].join("\n"),
    );
    return 0;
  }

  const mode = readFlagValue(argv, "--mode") ?? "deterministic";
  const asJson = argv.includes("--json");

  if (mode === "deterministic") {
    return runDeterministicMode(asJson);
  }

  if (mode === "live") {
    const baseUrl = readFlagValue(argv, "--base-url") ?? "http://127.0.0.1:8787";
    const personaFilter = readFlagValue(argv, "--persona");
    const rawThreshold = readFlagValue(argv, "--threshold");
    const thresholdOverride =
      rawThreshold !== undefined ? Number.parseInt(rawThreshold, 10) : undefined;
    if (
      thresholdOverride !== undefined &&
      (!Number.isFinite(thresholdOverride) || thresholdOverride < 0 || thresholdOverride > 100)
    ) {
      console.error(`Invalid --threshold '${rawThreshold}' (must be 0..100)`);
      return 2;
    }
    return runLiveMode({ baseUrl, personaFilter, thresholdOverride, asJson });
  }

  console.error(`Unknown --mode '${mode}'. Expected 'deterministic' or 'live'.`);
  return 2;
}

function isExecutedDirectly(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      fs.realpathSync(path.resolve(process.argv[1])) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runEvalCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.stack ?? err.message : String(err));
      process.exitCode = 1;
    });
}
