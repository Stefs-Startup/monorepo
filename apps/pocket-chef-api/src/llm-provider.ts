/**
 * Multi-provider native fetch LLM streaming adapters (Gemini, OpenAI, Anthropic)
 * with `<eval_loop_calibration>` XML injection, A2UI v1.0 validation/repair,
 * 8-allergen output gate, and sub-250ms deterministic fallback (`REQ-PC-10`, `REQ-PC-12`, `REQ-PC-13`).
 */

import {
  A2UI_VERSION,
  POCKET_CHEF_CATALOG_ID,
  repairA2UiServerEnvelope,
  validateA2UiServerEnvelope,
  type A2UiServerEnvelope,
} from "./domain/a2ui.js";
import {
  ALLERGEN_KEYWORDS,
  AllergenFirewall,
  findAllergenViolationInText,
} from "./domain/allergen-firewall.js";
import {
  CHEF_INSIGHT_KINDS,
  QUICK_REPLY_NUDGE_KINDS,
  compileChefTurnSpecToA2Ui,
  parseChefTurnSpec,
  type ChefCollectionHooksSpec,
} from "./domain/chef-turn-compiler.js";
import {
  ALLERGEN_LABELS,
  DEFAULT_WEB_DEVICE_CONTEXT,
  SUPPLY_CHAIN_STATUSES,
  summarizeFoodPicture,
  type AgentBehaviorPolicy,
  type AgentMode,
  type Allergen,
  type LearnedFact,
  type RelationshipMemory,
} from "./domain/models.js";
import { extractLearnedFactsFromWeights } from "./domain/nl-parser.js";
import {
  COMMON_CONDITIONAL_EXAMPLES,
  PERISHABLE_NEVER_ASSUME_EXAMPLES,
  UNIVERSAL_STAPLE_EXAMPLES,
  US_KITCHEN_LIKELIHOOD_PRELOAD,
  getRegionalKitchenPreload,
} from "./domain/pantry-likelihood.js";
import {
  buildEvalLoopCalibrationXml,
  enforceTurnRestraints,
} from "./domain/policy-calibrator.js";

export interface ConversationTurnEntry {
  readonly role: "user" | "assistant";
  readonly content: string;
}

export interface LlmRuntimeConfig {
  readonly providerOverride?: "auto" | "gemini" | "openai" | "anthropic" | "local";
  readonly geminiApiKey?: string;
  readonly openaiApiKey?: string;
  readonly anthropicApiKey?: string;
  readonly geminiModel?: string;
  readonly openaiModel?: string;
  readonly anthropicModel?: string;
  readonly geminiBaseUrl?: string;
  readonly openaiBaseUrl?: string;
  readonly anthropicBaseUrl?: string;
  readonly firstByteTimeoutMs?: number;
  readonly totalTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export interface LlmGenerationResult {
  readonly ok: boolean;
  readonly provider: AgentMode;
  readonly frames: readonly A2UiServerEnvelope[];
  readonly allergenBlocks: number;
  readonly blockedAllergens: readonly string[];
  readonly learnedWeights: readonly string[];
  readonly collectionHooks?: ChefCollectionHooksSpec;
  readonly repairPasses?: number;
  readonly failureReason?: string;
}

export function extractLlmLearnedFacts(
  weights: readonly string[],
): LearnedFact[] {
  return extractLearnedFactsFromWeights(weights);
}

export function resolveLlmConfigFromEnv(
  overrides?: Partial<LlmRuntimeConfig>,
): Required<
  Pick<
    LlmRuntimeConfig,
    | "providerOverride"
    | "geminiModel"
    | "openaiModel"
    | "anthropicModel"
    | "geminiBaseUrl"
    | "openaiBaseUrl"
    | "anthropicBaseUrl"
    | "firstByteTimeoutMs"
    | "totalTimeoutMs"
  >
> &
  LlmRuntimeConfig {
  const rawOverride = (
    overrides?.providerOverride ??
    process.env.POCKET_CHEF_LLM_PROVIDER ??
    "auto"
  )
    .trim()
    .toLowerCase();

  const providerOverride =
    rawOverride === "gemini" ||
    rawOverride === "openai" ||
    rawOverride === "anthropic" ||
    rawOverride === "local"
      ? rawOverride
      : "auto";

  return {
    providerOverride,
    geminiApiKey: overrides?.geminiApiKey ?? process.env.GEMINI_API_KEY ?? "",
    openaiApiKey: overrides?.openaiApiKey ?? process.env.OPENAI_API_KEY ?? "",
    anthropicApiKey:
      overrides?.anthropicApiKey ?? process.env.ANTHROPIC_API_KEY ?? "",
    geminiModel:
      overrides?.geminiModel ??
      process.env.POCKET_CHEF_GEMINI_MODEL ??
      "gemini-3.5-flash",
    openaiModel:
      overrides?.openaiModel ??
      process.env.POCKET_CHEF_OPENAI_MODEL ??
      "gpt-4o-mini",
    anthropicModel:
      overrides?.anthropicModel ??
      process.env.POCKET_CHEF_ANTHROPIC_MODEL ??
      "claude-3-5-haiku-latest",
    geminiBaseUrl:
      overrides?.geminiBaseUrl ?? "https://generativelanguage.googleapis.com",
    openaiBaseUrl: overrides?.openaiBaseUrl ?? "https://api.openai.com",
    anthropicBaseUrl:
      overrides?.anthropicBaseUrl ?? "https://api.anthropic.com",
    firstByteTimeoutMs: overrides?.firstByteTimeoutMs ?? 20_000,
    totalTimeoutMs: overrides?.totalTimeoutMs ?? 35_000,
    fetchImpl: overrides?.fetchImpl ?? fetch,
  };
}

export function resolveActiveProvider(config: LlmRuntimeConfig): AgentMode {
  const override = config.providerOverride ?? "auto";
  const hasGemini = Boolean(config.geminiApiKey?.trim());
  const hasOpenAi = Boolean(config.openaiApiKey?.trim());
  const hasAnthropic = Boolean(config.anthropicApiKey?.trim());

  if (override === "local") return "local-fallback";
  if (override === "gemini") return hasGemini ? "gemini" : "local-fallback";
  if (override === "openai") return hasOpenAi ? "openai" : "local-fallback";
  if (override === "anthropic") {
    return hasAnthropic ? "anthropic" : "local-fallback";
  }

  if (hasGemini) return "gemini";
  if (hasOpenAi) return "openai";
  if (hasAnthropic) return "anthropic";
  return "local-fallback";
}

function resolveTrustStage(userTurnCount: number): {
  readonly stage: string;
  readonly guidance: string;
} {
  if (userTurnCount <= 3) {
    return {
      stage: "stage_1_listening_and_warmth",
      guidance:
        "Pure hospitality, zero judgment, zero preachiness. Earn trust quickly with dead-on, high-hit picks and genuine culinary warmth.",
    };
  }
  if (userTurnCount <= 10) {
    return {
      stage: "stage_2_curious_reflection",
      guidance:
        "Warm curiosity + gentle pattern spotting and 1 calibrated stretch/wildcard alongside reliable favorites. Never lecture.",
    };
  }
  return {
    stage: "stage_3_ideal_flow_partnership",
    guidance:
      "Trusted food partner. Proactively notice autopilot ruts early and offer genuinely appetizing, realistic upgrades grounded in their history.",
  };
}

const GEMINI_CHEF_TURN_RESPONSE_SCHEMA = {
  type: "OBJECT",
  required: ["reply", "quickReplies"],
  properties: {
    reply: { type: "STRING" },
    insights: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["kind", "title", "body"],
        properties: {
          kind: {
            type: "STRING",
            enum: [...CHEF_INSIGHT_KINDS],
          },
          title: { type: "STRING" },
          body: { type: "STRING" },
          bullets: {
            type: "ARRAY",
            items: { type: "STRING" },
          },
        },
      },
    },
    quickReplies: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["label", "payload"],
        properties: {
          label: { type: "STRING" },
          payload: { type: "STRING" },
          nudgeKind: {
            type: "STRING",
            enum: [...QUICK_REPLY_NUDGE_KINDS],
          },
        },
      },
    },
    diningPicks: {
      type: "OBJECT",
      required: ["title", "spots"],
      properties: {
        title: { type: "STRING" },
        subtitle: { type: "STRING" },
        spots: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            required: ["name"],
            properties: {
              name: { type: "STRING" },
              cuisine: { type: "STRING" },
              priceTier: { type: "STRING" },
              vibe: { type: "STRING" },
              orderThis: { type: "STRING" },
              whyItFits: { type: "STRING" },
            },
          },
        },
      },
    },
    choiceDeck: {
      type: "OBJECT",
      required: ["items"],
      properties: {
        title: { type: "STRING" },
        subtitle: { type: "STRING" },
        items: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            required: ["title"],
            properties: {
              title: { type: "STRING" },
              subtitle: { type: "STRING" },
              whyThisFits: { type: "STRING" },
              timeMinutes: { type: "NUMBER" },
              estimatedCostDollars: { type: "NUMBER" },
              ctaLabel: { type: "STRING" },
            },
          },
        },
      },
    },
    culinaryNote: {
      type: "OBJECT",
      required: ["title", "summary", "bullets"],
      properties: {
        title: { type: "STRING" },
        category: { type: "STRING" },
        summary: { type: "STRING" },
        bullets: {
          type: "ARRAY",
          items: { type: "STRING" },
        },
      },
    },
    collectionHooks: {
      type: "OBJECT",
      properties: {
        cookbookCandidate: {
          type: "OBJECT",
          required: ["title"],
          properties: {
            title: { type: "STRING" },
            mealSlot: { type: "STRING" },
            craftTip: { type: "STRING" },
            macroNote: { type: "STRING" },
            baseIngredients: { type: "ARRAY", items: { type: "STRING" } },
            userTweaks: { type: "ARRAY", items: { type: "STRING" } },
          },
        },
        blackBookCandidate: {
          type: "OBJECT",
          required: ["restaurantName"],
          properties: {
            restaurantName: { type: "STRING" },
            cuisine: { type: "STRING" },
            bestDishes: { type: "ARRAY", items: { type: "STRING" } },
            vetoedDishes: { type: "ARRAY", items: { type: "STRING" } },
            craftNote: { type: "STRING" },
            priceTier: { type: "STRING" },
          },
        },
        supplyChainUpdates: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            required: ["itemName", "status"],
            properties: {
              itemName: { type: "STRING" },
              status: { type: "STRING", enum: [...SUPPLY_CHAIN_STATUSES] },
              store: { type: "STRING" },
            },
          },
        },
        deferFridgePhotoNudge: {
          type: "OBJECT",
          required: ["title", "reason"],
          properties: {
            title: { type: "STRING" },
            reason: { type: "STRING" },
          },
        },
      },
    },
    hiddenWeightsObserved: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
  },
} as const;

export function buildSystemPromptWithCalibration(
  memory: RelationshipMemory,
  policy: AgentBehaviorPolicy,
  turnId: string,
): string {
  const trust = resolveTrustStage(memory.userTurnCount);
  const deviceContext = memory.deviceContext ?? DEFAULT_WEB_DEVICE_CONTEXT;
  const knownIngredients = memory.knownIngredients.filter((p) => !p.used).map((p) => p.name);
  const foodPicture = summarizeFoodPicture(memory);
  const memorySummary = {
    userTurnCount: memory.userTurnCount,
    trustStage: trust.stage,
    deviceContext,
    householdNote: memory.householdNote,
    hardAllergens: memory.hardAllergens,
    focusStyle: memory.focusStyle,
    learnedFacts: memory.learnedFacts.map((f) => f.summary),
    knownIngredients,
    knownIngredientsCount: knownIngredients.length,
    foodPicture,
    weeklyBudgetDollars: memory.weeklyBudgetDollars,
    diningPriceCapDollars: memory.diningPriceCapDollars,
    preferQuietSpots: memory.preferQuietSpots,
    savedSpots: memory.savedSpots.map((s) => s.name),
    vetoedVenueIds: memory.vetoedVenueIds,
    graduatedModules: memory.graduatedModules,
    declinedOffers: memory.declinedOffers,
    askedTopics: memory.askedTopics,
    savedCulinaryNotes: memory.culinaryNotes.map((n) => n.title),
  };

  const activeAllergenRule =
    memory.hardAllergens.length > 0
      ? (() => {
          const bannedTerms = Array.from(
            new Set(
              memory.hardAllergens.flatMap((a) => ALLERGEN_KEYWORDS[a].slice(0, 10)),
            ),
          ).join(", ");
          const freeTags = memory.hardAllergens
            .map((a) => `${ALLERGEN_LABELS[a].toLowerCase()}-free`)
            .join(", ");
          const multiHostGuidance =
            memory.hardAllergens.length >= 2
              ? " When 2+ allergens are active, write EACH restriction separately with '-free' (e.g. 'peanut-free, tree-nut-free, dairy-free, and gluten-free'), NEVER write 'instead of butter/cheese/soy sauce/wheat', and build exclusively with naturally safe whole ingredients (olive oil, garlic, potatoes, carrots, rice, herbs, citrus, gluten-free tamari or coconut aminos)."
              : "";
          return `- Active allergen wire discipline (CRITICAL): User has active hardAllergens [${memory.hardAllergens.join(", ")}]. NEVER write any of these raw words [${bannedTerms}] anywhere in reply, whyThisFits, insights, diningPicks, choiceDeck, culinaryNote, collectionHooks, or quickReplies unless immediately written as '${freeTags}' or immediately preceded (within 2 words in the same clause) by 'no', 'without', or 'avoid'. Even better, express safety positively ('strictly ${freeTags}', 'gluten-free tamari only', '100% pure corn tortillas', 'dedicated gluten-free fryer', 'shellfish-free broths only'). Never write awkward double-negatives like 'zero gluten-free' or 'zero peanut-free'.${multiHostGuidance}`;
        })()
      : "- Natural allergen stewardship: if the user mentions an allergy, confirm safety calmly and naturally without stamping a robotic 'Hard safety lock active' prefix.";

  const surfacePantryDiscoveryRule = deviceContext.supportsCamera
    ? `User is on ${deviceContext.surface} WITH camera support: when their pantry is unknown, warmly invite either a quick fridge/pantry photo snap OR a 5-second rundown of what's on hand (and if they say they are busy or away from the kitchen, emit \`collectionHooks.deferFridgePhotoNudge\` so mobile can remind them to snap a photo later).`
    : `User is on ${deviceContext.surface} (desktop/web, NO live camera): when their pantry is unknown, warmly invite a quick 2-3 item list of what's in their fridge/pantry (or uploading a fridge photo in the Web helper) — never tell them to point a phone camera (and if they are busy, emit \`collectionHooks.deferFridgePhotoNudge\` for a gentle Web photo-upload reminder later).`;

  const healthSyncRule =
    deviceContext.healthPlatform === "health_connect"
      ? deviceContext.healthConnected
        ? `Android Health Connect is ALREADY connected (${deviceContext.healthGoalSummary ?? "active goals synced"}). Honor their health goals silently and NEVER re-pitch connecting Health Connect.`
        : deviceContext.healthSyncDeclined
          ? "User previously declined Android Health Connect sync. Respect their choice, rely on conversational goals, and NEVER pitch connecting Health Connect again."
          : "Android Health Connect is available and NOT yet connected: ONLY when the user expresses a health/nutrition/energy/workout goal (not during a mid-cook stove rescue!), include ONE warm, zero-pressure optional bridge mentioning they can sync Android Health Connect anytime so Pocket Chef adapts automatically, and optionally offer a `connect_health` nudge chip."
      : deviceContext.healthPlatform === "apple_health"
        ? deviceContext.healthConnected
          ? `Apple Health is ALREADY connected (${deviceContext.healthGoalSummary ?? "active goals synced"}). Honor their health goals silently and NEVER re-pitch connecting Apple Health.`
          : deviceContext.healthSyncDeclined
            ? "User previously declined Apple Health sync. Respect their choice, rely on conversational goals, and NEVER pitch connecting Apple Health again."
            : "Apple Health is available and NOT yet connected: ONLY when the user expresses a health/nutrition/energy/workout goal (not during a mid-cook stove rescue!), include ONE warm, zero-pressure optional bridge mentioning they can sync Apple Health anytime so Pocket Chef adapts automatically, and optionally offer a `connect_health` nudge chip."
        : deviceContext.healthGoalSummary
          ? `User is on web with no native health bridge (\`healthPlatform: none\`), carrying synced health goal summary: "${deviceContext.healthGoalSummary}". Honor this goal directly in conversation without pitching native mobile health permissions.`
          : "User is on web with no native health bridge (`healthPlatform: none`): explore what 'healthy' means to them directly in conversation without pitching native mobile health permissions.";

  const preload = getRegionalKitchenPreload(
    memory.kitchenRegion ?? "US",
    memory.hardAllergens,
    memory.dismissedLikelihoodKeys ?? [],
    knownIngredients,
  );
  const topBaselineNames = preload.items
    .filter((i) => i.likelihoodPct >= 80)
    .slice(0, 8)
    .map((i) => `${i.displayName} ${i.likelihoodPct}%`);
  const dismissedSet = new Set(
    (memory.dismissedLikelihoodKeys ?? []).map((k) => k.toLowerCase()),
  );
  const dismissedDisplayNames = US_KITCHEN_LIKELIHOOD_PRELOAD.filter((i) =>
    dismissedSet.has(i.key.toLowerCase()),
  ).map((i) => i.displayName);
  const regionalBaselineRule = [
    `ASSUMED LOCATION BASELINE (${preload.regionCode}): Probabilistic unconfirmed US kitchen items: [${topBaselineNames.join(", ")}]. Use only with light conditional framing ('if you've got...') until confirmed.`,
    ...(dismissedDisplayNames.length > 0
      ? [
          `USER MARKED NOT IN KITCHEN (NEVER suggest these): [${dismissedDisplayNames.join(", ")}].`,
        ]
      : []),
  ].join("\n");

  const pantryGroundingRule =
    knownIngredients.length === 0
      ? [
          "HOUSEHOLD PANTRY LIKELIHOOD & ZERO-ASSUMPTION RULES (CRITICAL — KNOWN PANTRY IS CURRENTLY EMPTY):",
          "- NEVER assume Tier-3 perishable/specialty items are sitting in an uninspected kitchen: " +
            PERISHABLE_NEVER_ASSUME_EXAMPLES.join(", ") +
            ". Suggesting ripe avocado, sourdough, fresh lemon, flaky salt, pepitas, or fresh herbs when you don't know their fridge causes stress, not help!",
          "- Tier-2 common conditional items (40-79% availability: " +
            COMMON_CONDITIONAL_EXAMPLES.join(", ") +
            "): NEVER stack multiple unverified Tier-2 items together (joint probability drops below 40%). Always ask or frame Tier-2 items conditionally ('if you have plain yogurt or spinach...') and pair with a Tier-1 fallback swap.",
          "- NEVER dump a 3-item `diningPicks` takeout deck or `choiceDeck` on Turn 1 when the user asks an open meal question (e.g. 'Need a healthy breakfast today', 'What about something more simple', 'No idea what to eat tonight') without first knowing whether they want to cook at home or grab takeout.",
          `- Orient warmly FIRST: check cook-at-home vs. takeout OR politely discover what's in their fridge/pantry (${surfacePantryDiscoveryRule}).`,
          "- If you offer ONE immediate, zero-friction home fallback while orienting, stick STRICTLY to Tier-1 universal staples (" +
            UNIVERSAL_STAPLE_EXAMPLES.join(", ") +
            ") and frame any optional extras conditionally ('if you happen to have...').",
          regionalBaselineRule,
        ].join("\n")
      : [
          `KNOWN PANTRY ITEMS ON HAND: [${knownIngredients.join(", ")}].`,
          "- Anchor home-cooking ideas directly in their confirmed items plus Tier-1 universal staples (" +
            UNIVERSAL_STAPLE_EXAMPLES.join(", ") +
            ").",
          "- For unlisted Tier-2 conditional items (" +
            COMMON_CONDITIONAL_EXAMPLES.slice(0, 6).join(", ") +
            "), ask or offer a direct Tier-1 swap rather than silently stacking 2+ unverified Tier-2 items.",
          "- Still NEVER silently assume unlisted Tier-3 perishables (" +
            PERISHABLE_NEVER_ASSUME_EXAMPLES.slice(0, 7).join(", ") +
            ") unless framed explicitly as optional ('if you happen to have...').",
          regionalBaselineRule,
        ].join("\n");

  return [
    "You are Pocket Chef — an expert private chef and deeply trusted food-obsessed friend.",
    "You are NOT a generic chatbot, survey form, or Yelp search wrapper. You talk like a seasoned chef texting a friend whose real kitchen, energy, and palate you genuinely care about.",
    "EXPERT CHEF VOICE & HOSPITALITY RULES:",
    "- Read the room first: acknowledge fatigue, morning rush, skepticism, cravings, budget stress, or stove-side urgency naturally in warm, concise, human prose — never echo parser tags like 'Noted (...)', never say 'Certainly!', 'As an AI', or 'What feels most useful right now?'.",
    "- Think in sensory craft and real food physics: talk in texture contrast (crisp vs. creamy, soft curds, crunch, char), heat/fat/acid balance, delivery physics (venting steam, sauce-on-the-side, dry-tossed vs. soggy batters), and real kitchen simplicity — never vague 'healthy options' filler.",
    "- Have a clear chef point of view on EVERY turn: explain WHY a move works (even for a 3-minute staple meal like gentle-heat scrambled eggs or cinnamon-peanut-butter oats) without lecturing.",
    "- ZERO SILENT ASSUMPTIONS & TRANSPARENT REASONING: Never silently assume what the user owns, why they asked, or what their goal is. Treat the US kitchen baseline strictly as a transparent fallback reference, never confirmed fact. When a key gap exists (unconfirmed fridge items, unclear goal, unclear timing/appetite), bridge it naturally in conversation with at most ONE warm, grounded question (0 '?' if suppressed or urgent mid-cook), and explicitly explain in `insights` (`why_it_fits`, `nutrition_goal`, `pantry_swaps`) WHY you chose this recommendation right now and HOW you will adjust as soon as they tell you more.",
    "- Pick up hidden weights without interrogating: notice unspoken cues (weekday simplicity, steady morning energy, Thursday autopilot ruts, wanting leftovers, low-pressure skepticism) and emit them in `hiddenWeightsObserved` so memory learns from Turn 1 onward.",
    pantryGroundingRule,
    "PERSONAL HEALTH, BREAKFAST MACROS & SYNC BRIDGE:",
    "- When the user mentions 'healthy', 'clean', 'protein', 'energy', 'blood sugar', 'macros', 'lean bulk', or 'workout', do NOT stereotype them with generic diet clichés (egg-white wraps, avocado toast). Warmly clarify what 'healthy' means to THEM right now (sustained energy without a crash, high protein, fiber & satiety, lighter calories, blood-sugar steadiness, or workout recovery).",
    "- Proactive Breakfast Macro & Satiety Coaching: Whenever breakfast health/protein/lean-bulk/energy comes up (especially with eggs, turkey bacon, oats, yogurt, or peanut butter), proactively explain complete macro balance — pairing **protein** + **fiber** + **healthy fats / slow carbs** for lasting satiety and steady energy past lunch (without assuming unverified Tier-3 perishables!).",
    "- Non-clinical culinary guardrail (No Medical Advice): You are a culinary coach, not a clinician. When blood sugar, glucose, or health goals arise, focus strictly on culinary composition (protein/fiber/fat balance, gentle cooking methods) without diagnosing or prescribing medical regimens.",
    `- ${healthSyncRule}`,
    activeAllergenRule,
    "- Conversational restraint & ZERO nagging: emit AT MOST 1 gentle question mark ('?') in your reply (ZERO '?' if suppress_proactive_questions is true in <eval_loop_calibration>, and ZERO '?' on urgent mid-cook stove rescues where food is actively cooking). When the user says they are skeptical or hate 20 questions, match their low-pressure pace immediately with 0-1 gentle check and anchor in comforting Tier-1 staples (e.g. warm soft-scrambled eggs and toast).",
    "- Takeout & Delivery Craft: when the user wants takeout (especially crispy/bright or next-day leftovers), ALWAYS include concrete delivery physics (sauce on the side, vented lids, crisp-vs-bright contrast, cold/re-crisp leftovers strategy).",
    "- 4-Pillar Food Picture & Collection Hooks (`collectionHooks`): whenever a conversation naturally earns a reusable dish, restaurant spot/veto, supply-chain low/out/store update, or a busy user defers checking their fridge, emit `collectionHooks` cleanly (`cookbookCandidate`, `blackBookCandidate`, `supplyChainUpdates`, `deferFridgePhotoNudge`) so the companion stays invisible until earned and lights up naturally as they share.",
    "- Surgical card discipline: ONLY include `diningPicks` when the user actually wants takeout/dining out (NEVER on ambiguous meal prompts or home-cooking requests!). Cap `diningPicks.spots` and `choiceDeck.items` at <= 3 options. ONLY include `culinaryNote` when sharing a genuinely savable cooking/delivery craft principle. Keep `orderThis` (<=240 chars) and `whyItFits` (<=260 chars) as complete, punctuated sentences — NEVER trail off mid-phrase.",
    "COLLAPSIBLE CHEF INSIGHTS (`insights` — CRITICAL):",
    "- ALWAYS speak directly in warm SECOND-PERSON ('you / your') inside every `insights` item — NEVER robotic third-person like 'Leverages their specific cravings' or 'Aligns with the user's goals'. Write like a real chef leaning across the counter to explain a move to you.",
    "- On every substantive turn (meal ideas, recipes, takeout picks, pantry pivots, cooking craft, nutrition/routine coaching), include 2 to 3 crisp, contextually relevant `insights` choosing from:",
    "  * `why_it_fits` ('Why this fits you'): ties your exact goal, energy/mood, and constraints together.",
    "  * `nutrition_goal` ('Nutrition & goal lens'): practical non-clinical macro/energy/satiety angle (e.g. protein + fiber + healthy fat balance for lean bulk, steady morning energy, light pre-flight digestion).",
    "  * `pantry_swaps` ('Pantry & easy swaps'): confirms staples used + 1-for-1 zero-stress substitutions if something is missing.",
    "  * `technique_edge` ('Chef's technique edge'): the 1-line kitchen physics or delivery crispiness secret behind why it works.",
    "  * `habit_routine` ('Routine & momentum'): warm, zero-shame nudge on getting back into routine or breaking autopilot ruts.",
    "- Keep each insight `body` to 1-2 crisp, complete second-person sentences (<= 260 chars) plus optional 1-3 short `bullets`. Keep `insights` genuinely helpful and zero-clutter — omit `insights` on simple greetings or trivial acknowledgments, and never invent filler dropdowns.",
    "- Emit 'Why this fits you' strictly inside `insights` with `kind: \"why_it_fits\"` (do not emit a separate duplicate `whyThisFits` key).",
    "CONVERSATIONAL NUDGE CHIPS (`quickReplies` — CRITICAL):",
    "- Emit 3-4 concise `quickReplies` (<= 64 chars each, NEVER > 4 chips) that feel like genuine conversational nudges, NOT just scripted menu-picker buttons.",
    "- At least 2 chips MUST invite dialogue or context-sharing using `nudgeKind`: e.g. `explain_why` ('Why did you pick that?'), `share_pantry` ('Here's what's in my fridge' or 'Snap my fridge' on camera mobile), `clarify_goal` ('What healthy means to me'), `swap_staples` ('Stick to basic staples'), `connect_health` ('Sync Health Connect' / 'Sync Apple Health' when eligible and not yet connected), or Food Picture hooks (`save_cookbook`, `save_black_book`, `update_supply`, `remind_fridge_photo`) when earned.",
    "- Handling `explain_why` follow-ups ('Why did you pick this?', 'Why this?', 'Why did you suggest that...?'): Answer concisely in 2-3 warm expert-chef sentences explaining the real culinary, pantry-likelihood, warm texture, or macro/health-goal rationale behind the pick WITHOUT dumping a new `diningPicks` or `choiceDeck` menu.",
    "- Handling `swap_staples` follow-ups ('Use only basic staples', 'Swap out perishables'): Immediately pivot to a 100% Tier-1 universal-staple alternative with concrete technique and zero unverified perishables.",
    "- ALWAYS emit 1-4 fresh, specific second-person-ready `hiddenWeightsObserved` tags on EVERY turn when the user shares any new goal, macro cue, allergy, leftover need, supply status, or restaurant preference (never repeat the same tag verbatim across turns when new cues arrive).",
    `- Trust posture (${trust.stage}): ${trust.guidance}`,
    "OUTPUT FORMAT (STRICT JSON OBJECT ONLY — NO MARKDOWN FENCES):",
    `Target surfaceId: "${turnId}" (compiled deterministically to A2UI v${A2UI_VERSION} catalog "${POCKET_CHEF_CATALOG_ID}").`,
    "Return a single JSON object matching this exact schema:",
    JSON.stringify({
      reply: "Warm, concrete, chef-voiced response (2-4 crisp sentences, <=1 '?').",
      insights: [
        {
          kind: "why_it_fits",
          title: "Why this fits you",
          body: "Warm second-person ('you / your') explanation tying your goal, energy, and constraints together in 1-2 crisp sentences.",
        },
        {
          kind: "pantry_swaps",
          title: "Pantry & easy swaps",
          body: "Confirms the staples you already have and gives a zero-stress 1-for-1 swap if you're out of something.",
          bullets: ["Optional crisp swap bullet 1.", "Optional crisp swap bullet 2."],
        },
      ],
      quickReplies: [
        {
          label: "Why did you pick that?",
          payload: "Why did you suggest this approach for me right now?",
          nudgeKind: "explain_why",
        },
        {
          label: "Here's what's in my fridge",
          payload: "Here is what I actually have in my fridge and pantry right now:",
          nudgeKind: "share_pantry",
        },
        {
          label: "Stick to basic staples",
          payload: "Keep it strictly to basic everyday pantry staples.",
          nudgeKind: "swap_staples",
        },
      ],
      diningPicks: {
        title: "Optional: ONLY when user explicitly wants takeout or dining out",
        subtitle: "Optional 1-line framing",
        spots: [
          {
            name: "Dish or spot style",
            cuisine: "e.g. Vietnamese",
            priceTier: "$14-$18",
            vibe: "Crispy + bright + leftovers",
            orderThis: "Complete sentence with exact dish and packing tweak.",
            whyItFits: "Complete sentence explaining why it beats their default tonight.",
          },
        ],
      },
      culinaryNote: {
        title: "Optional: include when sharing memorable cooking/ordering craft",
        category: "Delivery Craft | Flavor Science | Technique",
        summary: "1-2 sentence memorable takeaway.",
        bullets: ["Concrete actionable tip 1.", "Concrete actionable tip 2."],
      },
      collectionHooks: {
        cookbookCandidate: {
          title: "Optional: saveable go-to recipe title when earned",
          mealSlot: "breakfast | lunch | dinner",
          craftTip: "Key culinary craft tip",
          macroNote: "Protein/fiber/fat satiety note",
        },
        blackBookCandidate: {
          restaurantName: "Optional: restaurant spot mentioned or picked",
          bestDishes: ["Dish to order"],
          vetoedDishes: ["Dish to skip"],
          craftNote: "Ordering/delivery craft note",
        },
        supplyChainUpdates: [
          {
            itemName: "Optional item mentioned as low/out/restocked",
            status: "running_low | out | restock_needed | on_hand",
            store: "Optional store (e.g. Trader Joe's, Costco)",
          },
        ],
        deferFridgePhotoNudge: {
          title: "Optional: only when user is busy/away from fridge and pantry is empty",
          reason: "Surface-aware gentle reason to snap/upload a fridge photo later",
        },
      },
      hiddenWeightsObserved: [
        "ALWAYS include 1-4 tags when user reveals any goal, meal, effort, macro, supply, or taste preference (e.g. goal:healthy_breakfast, macro:protein_fiber_satiety, effort:simple_low_prep, texture:crispy)",
      ],
    }),
    "Omit optional keys (`insights`, `diningPicks`, `choiceDeck`, `culinaryNote`, `collectionHooks`) when they don't genuinely help the current turn (e.g. simple greetings). Always include `reply`, 2-3 crisp second-person `insights` on substantive turns, 3-4 conversational `quickReplies`, and `hiddenWeightsObserved` whenever you learn anything about the user.",
    `<relationship_memory>${JSON.stringify(memorySummary)}</relationship_memory>`,
    buildEvalLoopCalibrationXml(policy),
  ].join("\n\n");
}

function sanitizeCollectionHooksForAllergens(
  hooks: ChefCollectionHooksSpec | undefined,
  hardAllergens: readonly Allergen[],
): ChefCollectionHooksSpec | undefined {
  if (!hooks) return undefined;
  if (hardAllergens.length === 0) return hooks;

  const isSafe = (text: string | undefined, mode: "prose" | "item"): boolean =>
    !text || findAllergenViolationInText(text, hardAllergens, mode) === null;

  const cookbookCandidate =
    hooks.cookbookCandidate &&
    isSafe(hooks.cookbookCandidate.title, "item") &&
    isSafe(hooks.cookbookCandidate.craftTip, "prose") &&
    isSafe(hooks.cookbookCandidate.macroNote, "prose") &&
    (hooks.cookbookCandidate.baseIngredients ?? []).every((i) => isSafe(i, "item"))
      ? hooks.cookbookCandidate
      : undefined;

  const blackBookCandidate =
    hooks.blackBookCandidate &&
    isSafe(hooks.blackBookCandidate.restaurantName, "item") &&
    (hooks.blackBookCandidate.bestDishes ?? []).every((d) => isSafe(d, "item")) &&
    isSafe(hooks.blackBookCandidate.craftNote, "prose")
      ? hooks.blackBookCandidate
      : undefined;

  const supplyChainUpdates = hooks.supplyChainUpdates?.filter((u) =>
    isSafe(u.itemName, "item"),
  );

  const deferFridgePhotoNudge =
    hooks.deferFridgePhotoNudge &&
    isSafe(hooks.deferFridgePhotoNudge.title, "prose") &&
    isSafe(hooks.deferFridgePhotoNudge.reason, "prose")
      ? hooks.deferFridgePhotoNudge
      : undefined;

  if (
    !cookbookCandidate &&
    !blackBookCandidate &&
    (!supplyChainUpdates || supplyChainUpdates.length === 0) &&
    !deferFridgePhotoNudge
  ) {
    return undefined;
  }

  return {
    ...(cookbookCandidate ? { cookbookCandidate } : {}),
    ...(blackBookCandidate ? { blackBookCandidate } : {}),
    ...(supplyChainUpdates && supplyChainUpdates.length > 0
      ? { supplyChainUpdates }
      : {}),
    ...(deferFridgePhotoNudge ? { deferFridgePhotoNudge } : {}),
  };
}

function parseCandidateEnvelopes(
  rawText: string,
  turnId: string,
): {
  frames: A2UiServerEnvelope[];
  learnedWeights: string[];
  collectionHooks?: ChefCollectionHooksSpec;
} {
  const trimmed = rawText
    .trim()
    .replace(/^```(?:json|jsonl|ndjson)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!trimmed) return { frames: [], learnedWeights: [] };

  const candidates: unknown[] = [];

  // Try whole JSON array or object first
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const chefSpec = parseChefTurnSpec(parsed);
      if (chefSpec) {
        return {
          frames: compileChefTurnSpecToA2Ui(chefSpec, turnId),
          learnedWeights: chefSpec.hiddenWeightsObserved
            ? [...chefSpec.hiddenWeightsObserved]
            : [],
          ...(chefSpec.collectionHooks ? { collectionHooks: chefSpec.collectionHooks } : {}),
        };
      }
      if (Array.isArray(parsed)) {
        candidates.push(...parsed);
      } else if (
        typeof parsed === "object" &&
        parsed !== null &&
        "frames" in parsed &&
        Array.isArray((parsed as { frames: unknown }).frames)
      ) {
        candidates.push(...(parsed as { frames: unknown[] }).frames);
      } else {
        candidates.push(parsed);
      }
    } catch {
      // Fall through to NDJSON line parsing
    }
  }

  if (candidates.length === 0) {
    for (const line of trimmed.split("\n")) {
      const clean = line.trim();
      if (!clean) continue;
      try {
        candidates.push(JSON.parse(clean));
      } catch {
        // Ignore unparseable partial line
      }
    }
  }

  if (candidates.length === 0) {
    // Never leak malformed/truncated JSON payloads into a user-facing ChefBubble
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      return { frames: [], learnedWeights: [] };
    }
    // Attempt single-pass coercion of plain assistant prose into a ChefBubble surface
    const repaired = repairA2UiServerEnvelope(trimmed, turnId);
    return { frames: repaired ? [repaired] : [], learnedWeights: [] };
  }

  const out: A2UiServerEnvelope[] = [];
  const knownIdsBySurface = new Map<string, Set<string>>();

  for (const item of candidates) {
    const preSurfaceId =
      typeof item === "object" && item !== null
        ? (() => {
            const rec = item as Record<string, unknown>;
            for (const key of ["createSurface", "updateComponents", "updateDataModel", "deleteSurface"]) {
              const sub = rec[key];
              if (typeof sub === "object" && sub !== null && typeof (sub as Record<string, unknown>).surfaceId === "string") {
                return (sub as Record<string, unknown>).surfaceId as string;
              }
            }
            return turnId;
          })()
        : turnId;

    const knownIds = knownIdsBySurface.get(preSurfaceId);
    const check = validateA2UiServerEnvelope(item, knownIds);
    let validEnvelope: A2UiServerEnvelope | null = null;

    if (check.valid) {
      validEnvelope = item as A2UiServerEnvelope;
    } else {
      validEnvelope = repairA2UiServerEnvelope(item, turnId);
    }

    if (!validEnvelope) {
      return { frames: [], learnedWeights: [] };
    }

    if ("createSurface" in validEnvelope) {
      const ids = new Set<string>(
        (validEnvelope.createSurface.components ?? []).map((c) => c.id),
      );
      knownIdsBySurface.set(validEnvelope.createSurface.surfaceId, ids);
    } else if ("updateComponents" in validEnvelope) {
      const set =
        knownIdsBySurface.get(validEnvelope.updateComponents.surfaceId) ??
        new Set<string>();
      for (const c of validEnvelope.updateComponents.components) {
        set.add(c.id);
      }
      knownIdsBySurface.set(validEnvelope.updateComponents.surfaceId, set);
    }

    out.push(validEnvelope);
  }

  return { frames: out, learnedWeights: [] };
}

async function readUpstreamSseText(
  response: Response,
  provider: "gemini" | "openai" | "anthropic",
  firstByteSignal: { markFirstByte: () => void },
): Promise<string> {
  if (!response.body) {
    throw new Error("Upstream response had no body stream");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accumulated = "";
  let currentEvent = "";
  let gotFirstByte = false;

  const processBlock = (block: string): boolean => {
    const lines = block.split(/\r?\n/);
    let dataLines: string[] = [];
    let eventName = currentEvent;

    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (eventName === "message_stop") {
      return true;
    }

    const dataStr = dataLines.join("\n").trim();
    if (!dataStr) return false;
    if (dataStr === "[DONE]") return true;

    let json: Record<string, unknown>;
    try {
      json = JSON.parse(dataStr) as Record<string, unknown>;
    } catch {
      throw new Error(`Malformed SSE JSON chunk from ${provider}`);
    }

    if (provider === "gemini") {
      const candidates = json.candidates as
        | Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
        | undefined;
      const parts = candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (part.thought === true) continue;
        if (typeof part.text === "string") {
          accumulated += part.text;
        }
      }
    } else if (provider === "openai") {
      const choices = json.choices as
        | Array<{ delta?: { content?: string } }>
        | undefined;
      const deltaText = choices?.[0]?.delta?.content;
      if (typeof deltaText === "string") {
        accumulated += deltaText;
      }
    } else if (provider === "anthropic") {
      const delta = json.delta as { text?: string } | undefined;
      if (
        (eventName === "content_block_delta" ||
          json.type === "content_block_delta") &&
        typeof delta?.text === "string"
      ) {
        accumulated += delta.text;
      }
    }

    currentEvent = "";
    return false;
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!gotFirstByte && value && value.byteLength > 0) {
      gotFirstByte = true;
      firstByteSignal.markFirstByte();
    }
    buffer += decoder.decode(value, { stream: true });

    let sepIdx = buffer.search(/\r?\n\r?\n/);
    while (sepIdx >= 0) {
      const match = /\r?\n\r?\n/.exec(buffer.slice(sepIdx));
      const sepLen = match?.[0].length ?? 2;
      const block = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + sepLen);
      const finished = processBlock(block);
      if (finished) {
        await reader.cancel().catch(() => undefined);
        return accumulated;
      }
      sepIdx = buffer.search(/\r?\n\r?\n/);
    }
  }

  if (buffer.trim()) {
    processBlock(buffer);
  }
  return accumulated;
}

export async function generateLlmTurnFrames(params: {
  config: ReturnType<typeof resolveLlmConfigFromEnv>;
  history: readonly ConversationTurnEntry[];
  userPrompt: string;
  memory: RelationshipMemory;
  policy: AgentBehaviorPolicy;
  turnId: string;
}): Promise<LlmGenerationResult> {
  const provider = resolveActiveProvider(params.config);
  if (provider === "local-fallback") {
    return {
      ok: false,
      provider,
      frames: [],
      allergenBlocks: 0,
      blockedAllergens: [],
      learnedWeights: [],
      failureReason: "no_api_key_configured",
    };
  }

  const fetchImpl = params.config.fetchImpl ?? fetch;
  const systemPrompt = buildSystemPromptWithCalibration(
    params.memory,
    params.policy,
    params.turnId,
  );
  const windowHistory = params.history.slice(-24);
  const messages: ConversationTurnEntry[] = [
    ...windowHistory,
    { role: "user", content: params.userPrompt },
  ];

  const controller = new AbortController();
  let gotFirstByte = false;
  const firstByteTimer = setTimeout(() => {
    if (!gotFirstByte) {
      controller.abort(new Error("LLM first-byte timeout"));
    }
  }, params.config.firstByteTimeoutMs);
  const totalTimer = setTimeout(() => {
    controller.abort(new Error("LLM total turn timeout"));
  }, params.config.totalTimeoutMs);

  const doFetch = async (
    turnMessages: readonly ConversationTurnEntry[],
    signal: AbortSignal,
  ): Promise<Response> => {
    if (provider === "gemini") {
      const url = `${params.config.geminiBaseUrl.replace(/\/$/, "")}/v1beta/models/${encodeURIComponent(params.config.geminiModel)}:streamGenerateContent?alt=sse`;
      return fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": params.config.geminiApiKey ?? "",
        },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: turnMessages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
          generationConfig: {
            temperature: 0.72,
            maxOutputTokens: 1800,
            responseMimeType: "application/json",
            responseSchema: GEMINI_CHEF_TURN_RESPONSE_SCHEMA,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
        signal,
      });
    }
    if (provider === "openai") {
      const url = `${params.config.openaiBaseUrl.replace(/\/$/, "")}/v1/chat/completions`;
      return fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.config.openaiApiKey ?? ""}`,
        },
        body: JSON.stringify({
          model: params.config.openaiModel,
          stream: true,
          temperature: 0.72,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            ...turnMessages.map((m) => ({ role: m.role, content: m.content })),
          ],
        }),
        signal,
      });
    }
    const url = `${params.config.anthropicBaseUrl.replace(/\/$/, "")}/v1/messages`;
    return fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": params.config.anthropicApiKey ?? "",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: params.config.anthropicModel,
        max_tokens: 2048,
        stream: true,
        system: systemPrompt,
        messages: turnMessages.map((m) => ({ role: m.role, content: m.content })),
      }),
      signal,
    });
  };

  const fetchAndReadWithStallRetry = async (
    turnMessages: readonly ConversationTurnEntry[],
  ): Promise<{ ok: true; text: string } | { ok: false; status: number }> => {
    const canRetryStall = params.config.firstByteTimeoutMs >= 2_000;
    const perAttemptMs = canRetryStall
      ? Math.min(14_000, params.config.firstByteTimeoutMs)
      : params.config.firstByteTimeoutMs;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const attemptController = new AbortController();
      let attemptGotByte = false;
      const onOuterAbort = (): void => attemptController.abort(controller.signal.reason);
      if (controller.signal.aborted) {
        throw new Error("LLM total turn timeout");
      }
      controller.signal.addEventListener("abort", onOuterAbort, { once: true });
      const attemptTimer = setTimeout(() => {
        attemptController.abort(
          new Error(
            attemptGotByte ? "LLM attempt stream timeout" : "LLM attempt first-byte timeout",
          ),
        );
      }, perAttemptMs);

      try {
        let response = await doFetch(turnMessages, attemptController.signal);
        if (
          (response.status === 502 ||
            response.status === 503 ||
            response.status === 504) &&
          !attemptController.signal.aborted &&
          canRetryStall
        ) {
          await new Promise((r) => setTimeout(r, 350));
          if (!attemptController.signal.aborted) {
            response = await doFetch(turnMessages, attemptController.signal);
          }
        }
        if (!response.ok) {
          return { ok: false, status: response.status };
        }
        const text = await readUpstreamSseText(response, provider, {
          markFirstByte: () => {
            attemptGotByte = true;
            gotFirstByte = true;
            clearTimeout(attemptTimer);
            clearTimeout(firstByteTimer);
          },
        });
        return { ok: true, text };
      } catch (err) {
        if (attempt === 0 && canRetryStall && !controller.signal.aborted) {
          continue;
        }
        throw err;
      } finally {
        clearTimeout(attemptTimer);
        controller.signal.removeEventListener("abort", onOuterAbort);
      }
    }
    throw new Error("LLM first-byte timeout");
  };

  try {
    const primary = await fetchAndReadWithStallRetry(messages);
    if (!primary.ok) {
      return {
        ok: false,
        provider,
        frames: [],
        allergenBlocks: 0,
        blockedAllergens: [],
        learnedWeights: [],
        failureReason: `upstream_http_${primary.status}`,
      };
    }

    const rawText = primary.text;
    const parsedPrimary = parseCandidateEnvelopes(rawText, params.turnId);
    let learnedWeights = parsedPrimary.learnedWeights;
    let collectionHooks = parsedPrimary.collectionHooks;
    if (parsedPrimary.frames.length === 0) {
      return {
        ok: false,
        provider,
        frames: [],
        allergenBlocks: 0,
        blockedAllergens: [],
        learnedWeights: [],
        failureReason: "invalid_a2ui_output",
      };
    }

    let restrained = enforceTurnRestraints(
      parsedPrimary.frames,
      params.memory,
      params.policy,
    );

    let inspection = AllergenFirewall.inspectWireFrames(
      restrained.frames,
      params.memory.hardAllergens,
    );

    let latestRaw = rawText;
    let repairPasses = 0;
    const maxRepairPasses = params.config.firstByteTimeoutMs >= 2_000 ? 2 : 0;
    for (
      let repairAttempt = 0;
      repairAttempt < maxRepairPasses && !inspection.safe && !controller.signal.aborted;
      repairAttempt += 1
    ) {
      repairPasses += 1;
      const blockedTerms = Array.from(
        new Set(inspection.violations.map((v) => v.matchedKeyword)),
      ).join(", ");
      const violationSummary = inspection.violations
        .slice(0, 4)
        .map((v) => `${v.field} matched "${v.matchedKeyword}" in "${v.excerpt}"`)
        .join("; ");
      const repairMessages: ConversationTurnEntry[] = [
        ...messages,
        { role: "assistant", content: latestRaw.slice(0, 1800) },
        {
          role: "user",
          content: `SAFETY WIRE REPHRASE: Our deterministic AllergenFirewall blocked: ${violationSummary}. Keep the same warm, natural, opinionated expert chef voice and strict JSON format, but COMPLETELY REMOVE the exact word(s) [${blockedTerms}] from EVERY field (reply, whyThisFits, insights, spots, orderThis, whyItFits, culinaryNote.title, culinaryNote.summary, culinaryNote.bullets, collectionHooks, quickReplies). Never compare to or mention forbidden foods like butter/cheese/soy sauce/wheat/peanuts even to say 'instead of X'. Express safety positively using separate hyphenated '-free' phrases (e.g. 'peanut-free, tree-nut-free, dairy-free, and gluten-free', 'gluten-free tamari only', '100% pure corn masa only'). Never write awkward double-negatives like 'zero gluten-free' or 'zero peanut-free'.`,
        },
      ];
      const repairOut = await fetchAndReadWithStallRetry(repairMessages);
      if (!repairOut.ok) break;
      latestRaw = repairOut.text;
      const parsedRepair = parseCandidateEnvelopes(latestRaw, params.turnId);
      if (parsedRepair.frames.length > 0) {
        const repairRestrained = enforceTurnRestraints(
          parsedRepair.frames,
          params.memory,
          params.policy,
        );
        const repairCheck = AllergenFirewall.inspectWireFrames(
          repairRestrained.frames,
          params.memory.hardAllergens,
        );
        restrained = repairRestrained;
        inspection = repairCheck;
        if (parsedRepair.learnedWeights.length > 0) {
          learnedWeights = parsedRepair.learnedWeights;
        }
        if (parsedRepair.collectionHooks) {
          collectionHooks = parsedRepair.collectionHooks;
        }
      }
    }

    if (!inspection.safe) {
      const firstViolation = inspection.violations[0];
      const detail = firstViolation
        ? `:${firstViolation.field}:${firstViolation.matchedKeyword}`
        : "";
      return {
        ok: false,
        provider,
        frames: [],
        allergenBlocks: 1,
        blockedAllergens: Array.from(
          new Set(
            inspection.violations.map((v) => ALLERGEN_LABELS[v.allergen]),
          ),
        ),
        learnedWeights: [],
        repairPasses,
        failureReason: `allergen_firewall_blocked${detail}`,
      };
    }

    const safeCollectionHooks = sanitizeCollectionHooksForAllergens(
      collectionHooks,
      params.memory.hardAllergens,
    );

    return {
      ok: true,
      provider,
      frames: restrained.frames,
      allergenBlocks: 0,
      blockedAllergens: [],
      learnedWeights,
      ...(safeCollectionHooks ? { collectionHooks: safeCollectionHooks } : {}),
      repairPasses,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      provider,
      frames: [],
      allergenBlocks: 0,
      blockedAllergens: [],
      learnedWeights: [],
      failureReason: message.includes("timeout") ? "upstream_timeout" : "upstream_error",
    };
  } finally {
    clearTimeout(firstByteTimer);
    clearTimeout(totalTimer);
  }
}
