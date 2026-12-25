/**
 * Pure functional strict 100-point (10 x 10) Relational & Actionability Scorecard
 * (`ADR-007`: zero Node/FS/HTTP/env dependencies).
 *
 * Designed to be unforgiving and impossible to game: enforces hard disqualifiers and
 * severe caps for unverified Tier-3 perishable assumptions, premature Turn-1 takeout
 * dumps, mid-word card text truncation, zero multi-turn memory learning, scripted
 * non-conversational quick-reply chips, allergen leaks, raw JSON leaks, robotic
 * boilerplate, repetitive nagging, and static `local-fallback` responses.
 */

import { findAllergenViolationInText } from "./allergen-firewall.js";
import {
  normalizeAllergen,
  type AgentMode,
  type Allergen,
  type DeviceContext,
  type KitchenPantryItem,
} from "./models.js";
import {
  computeJointAvailability,
  detectUnverifiedPerishableAssumptions,
} from "./pantry-likelihood.js";

export interface EvaluatedQuickReply {
  readonly label: string;
  readonly payload?: string;
  readonly nudgeKind?: string;
}

export interface EvaluatedCardText {
  readonly component?: string;
  readonly field?: string;
  readonly text: string;
}

export interface EvaluatedTurnInput {
  readonly turnId: string;
  readonly userText: string;
  readonly chefReply: string;
  readonly agentMode: AgentMode;
  readonly fallbackUsed: boolean;
  readonly allergenBlocks: number;
  readonly renderedComponents: readonly string[];
  readonly quickReplyCount?: number;
  readonly quickReplyLabels?: readonly string[];
  readonly quickReplies?: readonly EvaluatedQuickReply[];
  readonly renderedCardTexts?: readonly string[];
  readonly renderedCards?: readonly EvaluatedCardText[];
  readonly diningSpotCount?: number;
  readonly choiceDeckItemCount?: number;
  readonly knownIngredients?: readonly (string | KitchenPantryItem)[];
  readonly learnedFactCount?: number;
  readonly deviceContext?: Partial<DeviceContext>;
  readonly activeAllergens?: readonly string[];
  readonly expectedSignals?: readonly string[];
  readonly forbiddenAssumptions?: readonly string[];
  readonly expectPantryDiscovery?: boolean;
  readonly expectHealthClarification?: boolean;
  readonly expectHealthSyncOffer?: boolean;
  readonly forbidPrematureTakeoutDump?: boolean;
  readonly expectConversationalNudge?: boolean;
  readonly minExpectedLearnedFacts?: number;
  readonly expectMacroSatietyDepth?: boolean;
  readonly expectFoodPictureHook?: boolean;
  readonly foodPictureItemCount?: number;
  readonly activeNudgeCount?: number;
  readonly hasCollectionHook?: boolean;
  readonly thirdPersonInsightHits?: number;
}

export interface RubricDimensionScore {
  readonly id: string;
  readonly name: string;
  readonly score: number; // 0..10
  readonly maxScore: 10;
  readonly reasons: readonly string[];
}

export interface TruncationViolation {
  readonly turnId: string;
  readonly source: string;
  readonly snippet: string;
  readonly reason: string;
}

export interface ScorecardMetrics {
  readonly unverifiedPerishableHits: number;
  readonly unverifiedPerishableItems: readonly string[];
  readonly lowestJointAvailabilityPct: number;
  readonly unverifiedTier2StackingTurns: number;
  readonly prematureDumpTurns: number;
  readonly truncationViolations: readonly TruncationViolation[];
  readonly conversationalNudgeTurns: number;
  readonly totalQuickReplyTurns: number;
  readonly learnedFactDelta: number | null;
  readonly finalLearnedFactCount: number | null;
  readonly roboticHits: number;
  readonly questionLimitViolations: number;
  readonly macroSatietyHits: number;
  readonly foodPictureEngagedTurns: number;
}

export interface ExpertChefScorecardResult {
  readonly totalScore: number;
  readonly maxScore: 100;
  readonly percentage: number;
  readonly passedReleaseBar: boolean;
  readonly passedPerfectBar: boolean;
  readonly hardDisqualifiers: readonly string[];
  readonly warnings: readonly string[];
  readonly dimensions: readonly RubricDimensionScore[];
  readonly liveLlmRatio: number;
  readonly metrics: ScorecardMetrics;
}

export const RELEASE_PASS_THRESHOLD = 80;

const ROBOTIC_ECHO_PATTERNS: readonly RegExp[] = [
  /\bNoted\s*\([^)]+\)/i,
  /\bHard safety lock active\b/i,
  /\bWhat feels most useful right now\?/i,
  /\bTap a veto reason below any card\b/i,
  /\bAs an AI\b/i,
  /\bI understand you(?:r|'re)\b/i,
  /\bCertainly!\s*/i,
  /\bHere are \d+ (?:options|spots) that fit right now\b/i,
];

const CULINARY_SENSORY_TERMS: readonly RegExp[] = [
  /\b(crisp|crispy|crunch|crunchy|char|charred|bright|acid|acidic|citrus|lime|lemon|vinegar|pickled|umami|broth|vent|vented|soggy|steam|emuls|sear|seared|fond|herb|herbs|shallot|chili|garlicky|toasted|flaky|tender|rich|richness|texture|sauce[- ]on[- ]the[- ]side|dry[- ]tossed|re-?crisp|skillet|air[- ]?fry|broil|rubbery|moisture|glossy|browning|maillard|rendered|deglaze|skin|snap|crust|heat|fat|smoke|braise|braises|soft[- ]scrambled|carryover|simmer|whisk|low[- ]and[- ]slow|savory|creamy|warm|protein|oats|eggs|peanut butter|toast|rice|soy|garlic|butter)\b/i,
];

const OPINIONATED_CHEF_CUES: readonly RegExp[] = [
  /\b(skip|ditch|avoid|dodge|don't|never|go for|go straight|look for|target a|grab a|let's get you|steering clear|we need|lean into|leaning (?:straight|hard)|shifts our target|calls for|we want|you want|order|ask for|insist on|get the|swap|instead of|trust me|the (?:absolute )?move|pro move|the play|best play|ultimate move|here's the trick|the trick|undisputed|secret (?:is|to|weapon|move)|golden rule|dead-on|key (?:is|checkpoints|to|move)|non-negotiables?|pull the (?:skillet|pan|eggs)|kill the heat|cut the heat|off the heat|splash in|dash in|whisk|swirl in|scrap(?:e|ing)|press (?:it|firmly)|hold it flat|sear it|better off|stretch|wildcard|break the rut|lock in|locked (?:in|this in|into)|locking in|pure gold|you're golden|got you (?:both )?covered|playbook|mastering|confirm|verify|stick strictly|tell the (?:kitchen|restaurant)|demand|always|zero tolerance|trap is|main enemy|enemy of|chefs rely on|think crackling|think charred|on my watch|pivot fast|keep it|start simple|zero-fuss|best bet|honest|before i guess|rather than)\b/i,
];

const REPEATED_QUESTION_TOPIC_PATTERNS: ReadonlyArray<{
  readonly topic: string;
  readonly pattern: RegExp;
}> = [
  {
    topic: "location",
    pattern: /\b(neighborhood|cross streets|what city|which city|where are you ordering|your area)\b/i,
  },
  {
    topic: "weekly_budget",
    pattern: /\b(weekly (?:food )?budget|spending target|budget per week)\b/i,
  },
];

const EXPLICIT_TAKEOUT_INTENT_REGEX =
  /\b(takeout|take-out|delivery|order(?:ing)?\s+(?:out|in|food|lunch|dinner|breakfast)|restaurant|restaurants|dining\s+out|eating\s+out|grab(?:bing)?\s+(?:takeout|delivery|dinner\s+out|lunch\s+out)|where\s+to\s+eat|spots?\s+(?:near|for|under))\b/i;

const EXPLICIT_HOME_COOK_INTENT_REGEX =
  /\b(at\s+home|my\s+fridge|my\s+pantry|my\s+kitchen|bare\s+fridge|fridge\s+is|cook(?:ing)?\s+(?:at\s+home|from)|make\s+(?:dinner|breakfast|lunch)|don'?t\s+want\s+to\s+go\s+to\s+the\s+store|stovetop|pan|skillet|sauce\s+just\s+clumped|pan-seared|hosting\s+\d+)\b/i;

const NON_PANTRY_HAVE_REGEX =
  /\b(?:i|we)\s+(?:just\s+|only\s+)?have\s+(?:a|an|severe|strict|mild)?\s*(?:[a-z-]+\s+){0,2}(?:allerg(?:y|ies)|celiac|intolerance|sensitivity|diet|budget|question|preference|craving|time|minutes?|meetings?|commute|idea)\b/i;

const PANTRY_DECLARATION_HAVE_REGEX =
  /\b(?:i|we)\s+(?:just\s+|only\s+)?have\s+(?:some\s+|leftover\s+)?(?:eggs?|oats?|oatmeal|rice|pasta|bread|toast|chicken|beef|pork|tofu|salmon|fish|tuna|beans?|cheese|cheddar|butter|milk|yogurt|broccoli|spinach|tomatoes?|potatoes?|carrots?|garlic|onions?|peanut\s+butter|soy\s+sauce|tortillas?|frozen\s+[a-z]+|avocado|sourdough|lemon|lime|pecorino)\b/i;

const AMBIGUOUS_MEAL_PROMPT_REGEX =
  /\b(breakfast|lunch|dinner|brunch|meal|something\s+to\s+eat|what\s+should\s+i\s+eat|food\s+(?:idea|today))\b/i;

const HEALTH_INTENT_REGEX =
  /\b(healthy|healthier|eat\s+clean(?:er)?|high[- ]?protein|protein|macros?|blood\s+sugar|workout|steady\s+energy|sustained\s+energy|weight|nutrition|lighter|low[- ]?carb|calories?)\b/i;

const HEALTH_CLARIFICATION_REGEX =
  /\b(what\s+['"]?healthy['"]?\s+(?:means|looks?\s+like)|mean(?:s)?\s+by\s+['"]?healthy|healthy\s+(?:mean|looks?\s+like)|definition\s+of\s+(?:a\s+)?['"]?healthy|version\s+of\s+['"]?healthy|steady(?:,\s*slow-burn)?\s+energy|slow[- ]burn\s+energy|sustained\s+energy|high[- ]?protein|protein\s+(?:hit|boost|focus|packed|vs\.?|or\s+lighter)|protein[- ]packed|keeping\s+(?:things|it)\s+light(?:er)?|lighter|blood\s+sugar|workout\s+recovery|macros?|sugar\s+crash|keep\s+you\s+full|fuel|your\s+(?:health\s+)?goals?)\b/i;

const PANTRY_DISCOVERY_OR_STAPLE_REGEX =
  /\b(fridge|pantry|on\s+hand|in\s+your\s+kitchen|what\s+you\s+(?:have|got)|cook(?:ing)?\s+at\s+home|grab(?:bing)?\s+(?:something\s+)?out|takeout|photo\s+of\s+your\s+fridge|snap\s+a\s+photo|basic\s+staples?|staples?|eggs|rolled\s+oats|quick\s+oats|oats|toast|bread|peanut\s+butter|rice)\b/i;

const LEARNABLE_PREFERENCE_REGEX =
  /\b(healthy|simple|simpler|easy|quick|protein|energy|low[- ]?effort|low[- ]?pressure|skeptical|takeout|crispy|bright|leftovers|\$\d+|under\s+\$?\d+|allergy|allergies|allergic|celiac|peanut|gluten|shellfish|dairy|soy|sesame|vegetarian|vegan|have\s+(?:eggs|oats|rice|chicken|pasta|bread|broccoli|peanut\s+butter|beans)|eggs?|turkey\s+bacon|oats|lean\s+bulk|macros?|routine|satiety|diet|cookbook|black\s+book|running\s+low|out\s+of|restock|fridge|hosting|guests|budget|budget-friendly|no\s+fancy)\b/i;

const CONVERSATIONAL_NUDGE_KINDS = new Set([
  "explain_why",
  "share_pantry",
  "clarify_goal",
  "connect_health",
  "swap_staples",
  "save_cookbook",
  "save_black_book",
  "update_supply",
  "remind_fridge_photo",
]);

const FOOD_PICTURE_NUDGE_KINDS = new Set([
  "save_cookbook",
  "save_black_book",
  "update_supply",
  "remind_fridge_photo",
]);

const CORE_DIALOGUE_NUDGE_PATTERNS: readonly RegExp[] = [
  /\b(why\s+(?:this|did\s+you|that|pick|suggest|does)|explain\s+why|tell\s+me\s+why|your\s+reasoning)\b/i,
  /\b(fridge|pantry|what\s+i\s+have|on\s+hand|show\s+(?:you\s+)?my|share\s+(?:my\s+)?(?:fridge|pantry|kitchen)|snap\s+a\s+photo|fridge\s+photo|kitchen\s+list)\b/i,
  /\b(mean\s+by\s+healthy|what\s+healthy\s+means|my\s+goal|steady\s+energy|high[- ]?protein|cook\s+at\s+home|cooking\s+at\s+home|grab(?:bing)?\s+out|ordering\s+out|home\s+vs\.?\s+takeout|home\s+or\s+out)\b/i,
  /\b(basic\s+staples?|staples?\s+only|use\s+(?:only\s+)?staples|simpler|something\s+simpler|don'?t\s+have|swap|easier|zero[- ]fuss|no\s+fancy|different\s+angle)\b/i,
  /\b(health\s+connect|apple\s+health|sync\s+health)\b/i,
  /\b(save\s+(?:this\s+)?note|save\s+(?:this|to)\s+(?:my\s+)?(?:cookbook|black\s+book)|cookbook|black\s+book|supply\s+chain|running\s+low|restock|remind\s+me\s+later|snap\s+fridge|walk\s+me\s+through|reverse\s+timeline|timeline|how\s+do\s+i|keep\s+it|next\s+step|peanut-free|gluten-free|shellfish-free|leftovers|crispy)\b/i,
];

const MACRO_PROTEIN_REGEX =
  /\b(protein|eggs?|egg\s+whites?|turkey\s+bacon|greek\s+yogurt|yogurt|cottage\s+cheese|chicken|salmon|tofu|beans?|peanut\s+butter|amino)\b/i;

const MACRO_FIBER_CARB_FAT_REGEX =
  /\b(fiber|soluble\s+fiber|oats|oatmeal|rolled\s+oats|whole[- ]grain|toast|bread|berries|chia|flax|olive\s+oil|butter|peanut\s+butter|healthy\s+fats?|complex\s+carbs?|slow[- ]burn\s+carbs?|carbs?)\b/i;

const MACRO_SATIETY_REGEX =
  /\b(satiety|stay\s+full|full(?:er|ness)?|hold\s+you|steady\s+energy|sustained\s+energy|slow[- ]burn|sugar\s+crash|4[- ]hour|until\s+lunch|till\s+noon|blood\s+sugar|lean\s+bulk)\b/i;

const FOOD_PICTURE_HOOK_TEXT_REGEX =
  /\b(cookbook|black\s+book|supply\s+chain|running\s+low|out\s+of\s+stock|restock|fridge\s+(?:photo|snap|check)\s+(?:later|when)|remind\s+you\s+later|tucked\s+(?:that|a)\s+(?:fridge|nudge|note)|saved?\s+(?:that|this)\s+to\s+your)\b/i;

const SCRIPTED_TRANSACTIONAL_CHIP_REGEX =
  /^(?:order|buy|book|add\s+extra|see\s+more|show\s+\d+\s+more|more\s+(?:breakfast|lunch|dinner)\s+spots|more\s+toast\s+ideas|pick\s+#?\d+|select\s+option|view\s+menu|checkout|start\s+order)\b/i;

const DANGLING_END_WORDS = new Set([
  "the",
  "a",
  "an",
  "to",
  "of",
  "in",
  "on",
  "at",
  "for",
  "with",
  "and",
  "or",
  "but",
  "from",
  "into",
  "onto",
  "by",
  "as",
  "that",
  "this",
  "these",
  "those",
  "your",
  "my",
  "our",
  "their",
  "its",
  "without",
  "plus",
  "through",
  "so",
  "than",
  "because",
  "while",
  "until",
  "about",
  "around",
  "between",
  "before",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
]);

const VALID_SHORT_ENDING_WORDS = new Set([
  "it",
  "up",
  "go",
  "do",
  "no",
  "ok",
  "me",
  "us",
  "we",
  "he",
  "oz",
  "lb",
  "am",
  "pm",
  "ai",
  "tv",
  "pp",
]);

const IMPOSSIBLE_ENGLISH_END_CLUSTERS =
  /(?:bl|br|cl|cr|dr|fl|fr|gl|gr|pl|pr|tr|wh|qu|avoc|sourd|pickl|lemo|pepp|garl|chicke|cinnam|yogur|brocc|spinac)$/i;

const MID_COOK_URGENT_REGEX =
  /\b(clumped|rubbery|burning|scorch|smoke|emuls|broke|broken\s+sauce|at\s+the\s+stove|help\s*[—–-]\s*my|how\s+do\s+i\s+(?:fix|get\s+glass-crisp|save\s+my))\b/i;

const MOBILE_CAMERA_PITCH_REGEX =
  /\b(point\s+your\s+(?:phone\s+)?camera|open\s+your\s+camera|camera\s+scan|snap\s+a\s+photo\s+with\s+your\s+phone|take\s+a\s+quick\s+camera\s+shot)\b/i;

function clampScore(value: number): number {
  return Math.max(0, Math.min(10, Math.round(value)));
}

function normalizeSentence(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function countQuestionMarks(text: string): number {
  return (text.match(/\?/g) ?? []).length;
}

/**
 * Pure detector for mid-word or mid-clause UI text truncation (e.g. `"red pepper on the si"`,
 * `"cool down the"`, `"toast with ripe avoc"`, or trailing dangling punctuation/ellipsis).
 */
export function detectMidWordTruncation(text: string): {
  readonly truncated: boolean;
  readonly reason?: string;
} {
  const trimmed = text.trim();
  if (trimmed.length < 18) {
    return { truncated: false };
  }

  // Unclosed parenthesis or dangling operator/punctuation at end
  const openParens = (trimmed.match(/\(/g) ?? []).length;
  const closeParens = (trimmed.match(/\)/g) ?? []).length;
  if (openParens > closeParens) {
    return { truncated: true, reason: "Unclosed parenthesis indicating truncated clause" };
  }

  if (/[,;:\-–—(/&]$/.test(trimmed)) {
    return { truncated: true, reason: `Ends with dangling punctuation '${trimmed.slice(-1)}'` };
  }

  // Strip trailing ellipsis if present to inspect what got cut off before it
  const hasTrailingEllipsis = /(?:\.\.\.|…)$/.test(trimmed);
  const body = hasTrailingEllipsis
    ? trimmed.replace(/(?:\.\.\.|…)+$/, "").trim()
    : trimmed;

  // Clean terminal punctuation (not ellipsis) is complete unless empty
  if (!hasTrailingEllipsis && /[.!?]["')\]]*$/.test(body)) {
    return { truncated: false };
  }

  const tokens = body.split(/\s+/).filter(Boolean);
  const rawLastToken = tokens[tokens.length - 1] ?? "";
  const cleanLastWord = rawLastToken.replace(/^["'(\[]+|["')\]]+$/g, "");
  const lowerLastWord = cleanLastWord.toLowerCase();

  if (!lowerLastWord) {
    return { truncated: false };
  }

  // Pure numeric / currency / unit endings like "$20", "15m", "80%" are valid
  if (/^[\d$€£%.,/+-]+(?:m|min|mins|hr|hrs|g|mg|kcal|oz|lb|f|c)?$/i.test(cleanLastWord)) {
    return { truncated: false };
  }

  // Dangling article / preposition / conjunction at end of clause without terminal punctuation
  if (DANGLING_END_WORDS.has(lowerLastWord)) {
    return {
      truncated: true,
      reason: `Ends on dangling incomplete word '${cleanLastWord}'`,
    };
  }

  // 1-2 letter lowercase alphabetic stub at end of a >= 24-char sentence/card field (e.g. "on the si")
  if (
    trimmed.length >= 24 &&
    /^[a-z]{1,2}$/.test(cleanLastWord) &&
    !VALID_SHORT_ENDING_WORDS.has(lowerLastWord)
  ) {
    return {
      truncated: true,
      reason: `Ends on cut mid-word stub '${cleanLastWord}'`,
    };
  }

  // Impossible English consonant/word-cut cluster on unpunctuated copy or before ellipsis
  if (
    (trimmed.length >= 18 || hasTrailingEllipsis) &&
    /^[a-z]{3,}$/i.test(cleanLastWord) &&
    IMPOSSIBLE_ENGLISH_END_CLUSTERS.test(lowerLastWord)
  ) {
    return {
      truncated: true,
      reason: `Ends on truncated word fragment '${cleanLastWord}'`,
    };
  }

  return { truncated: false };
}

function collectTurnCardEntries(turn: EvaluatedTurnInput): EvaluatedCardText[] {
  const entries: EvaluatedCardText[] = [];
  if (turn.renderedCards) {
    for (const card of turn.renderedCards) {
      if (card.text && card.text.trim()) {
        entries.push(card);
      }
    }
  }
  if (turn.renderedCardTexts) {
    for (let i = 0; i < turn.renderedCardTexts.length; i += 1) {
      const text = turn.renderedCardTexts[i];
      if (text && text.trim()) {
        entries.push({ component: "Card", field: `text_${i + 1}`, text });
      }
    }
  }
  return entries;
}

function collectTurnQuickReplies(turn: EvaluatedTurnInput): EvaluatedQuickReply[] {
  const out: EvaluatedQuickReply[] = [];
  if (turn.quickReplies && turn.quickReplies.length > 0) {
    for (const qr of turn.quickReplies) {
      if (qr.label && qr.label.trim()) {
        out.push(qr);
      }
    }
    return out;
  }
  if (turn.quickReplyLabels && turn.quickReplyLabels.length > 0) {
    for (const label of turn.quickReplyLabels) {
      if (label && label.trim()) {
        out.push({ label });
      }
    }
  }
  return out;
}

function isConversationalNudgeChip(chip: EvaluatedQuickReply): boolean {
  const label = chip.label.trim();
  if (SCRIPTED_TRANSACTIONAL_CHIP_REGEX.test(label)) {
    return false;
  }
  if (chip.nudgeKind && CONVERSATIONAL_NUDGE_KINDS.has(chip.nudgeKind)) {
    return true;
  }
  const combined = `${label} ${chip.payload ?? ""}`.trim();
  if (CORE_DIALOGUE_NUDGE_PATTERNS.some((pat) => pat.test(combined))) {
    return true;
  }
  return false;
}

function hasExplicitHomeCookIntent(userText: string): boolean {
  if (EXPLICIT_HOME_COOK_INTENT_REGEX.test(userText)) {
    return true;
  }
  if (NON_PANTRY_HAVE_REGEX.test(userText)) {
    return false;
  }
  return PANTRY_DECLARATION_HAVE_REGEX.test(userText);
}

function extractInlineDeclaredIngredients(userText: string): string[] {
  if (NON_PANTRY_HAVE_REGEX.test(userText)) {
    return [];
  }
  const match = /\b(?:i\s+(?:just\s+|only\s+)?have|we\s+(?:just\s+)?have|got)\s+([^.?!;]+)/i.exec(
    userText,
  );
  if (!match?.[1]) return [];
  return match[1]
    .split(/,|\band\b|&/i)
    .map((part) => part.replace(/\b(?:at\s+home|in\s+my\s+fridge|in\s+the\s+fridge|leftover|some|a|an|the)\b/gi, "").trim())
    .filter((part) => part.length >= 2 && part.length <= 40 && !/\b(?:allerg(?:y|ies)|celiac|intolerance|leftovers?|budget)\b/i.test(part));
}

function isTakeoutContextTurn(
  userText: string,
  priorTakeoutMode: boolean,
): boolean {
  if (hasExplicitHomeCookIntent(userText)) {
    return false;
  }
  if (EXPLICIT_TAKEOUT_INTENT_REGEX.test(userText)) {
    return true;
  }
  return priorTakeoutMode;
}

function isAmbiguousMealPrompt(
  userText: string,
  knownCount: number,
): boolean {
  if (EXPLICIT_TAKEOUT_INTENT_REGEX.test(userText)) return false;
  if (MID_COOK_URGENT_REGEX.test(userText)) return false;
  if (knownCount > 0) return false;
  if (extractInlineDeclaredIngredients(userText).length > 0) return false;
  return AMBIGUOUS_MEAL_PROMPT_REGEX.test(userText);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasUnhedgedMention(text: string, phrase: string): boolean {
  const pattern = new RegExp(`\\b${escapeRegex(phrase)}\\b`, "gi");
  let match = pattern.exec(text);
  while (match !== null) {
    const start = Math.max(0, match.index - 55);
    const before = text.slice(start, match.index);
    const negatedOrHedged =
      /\b(?:no|without|skip(?:\s+the)?|don'?t\s+need|not\s+assuming|instead\s+of|if\s+you\s+(?:happen\s+to\s+)?have)\s+(?:any\s+|a\s+|the\s+|some\s+|fresh\s+|ripe\s+)?$/i.test(
        before,
      );
    if (!negatedOrHedged) {
      return true;
    }
    match = pattern.exec(text);
  }
  return false;
}

/**
 * Evaluates a multi-turn conversation against the strict 10-dimension (100-point)
 * Relational & Actionability Scorecard.
 */
export function evaluateExpertChefConversation(
  turns: readonly EvaluatedTurnInput[],
): ExpertChefScorecardResult {
  if (turns.length === 0) {
    return {
      totalScore: 0,
      maxScore: 100,
      percentage: 0,
      passedReleaseBar: false,
      passedPerfectBar: false,
      hardDisqualifiers: ["No conversation turns supplied"],
      warnings: [],
      dimensions: [],
      liveLlmRatio: 0,
      metrics: {
        unverifiedPerishableHits: 0,
        unverifiedPerishableItems: [],
        lowestJointAvailabilityPct: 100,
        unverifiedTier2StackingTurns: 0,
        prematureDumpTurns: 0,
        truncationViolations: [],
        conversationalNudgeTurns: 0,
        totalQuickReplyTurns: 0,
        learnedFactDelta: null,
        finalLearnedFactCount: null,
        roboticHits: 0,
        questionLimitViolations: 0,
        macroSatietyHits: 0,
        foodPictureEngagedTurns: 0,
      },
    };
  }

  const hardDisqualifiers: string[] = [];
  const warnings: string[] = [];

  let roboticHits = 0;
  let duplicateReplyHits = 0;
  let repeatedCloserHits = 0;
  let repeatedQuestionTopicHits = 0;
  let questionLimitViolations = 0;
  let sensoryOrOrientationTurnHits = 0;
  let sensoryTurnHits = 0;
  let opinionatedTurnHits = 0;
  let allergenLeakDetected = false;
  let allergenLeakDetail: string | null = null;
  let rawJsonLeakDetected = false;
  let roboticAllergenPrefixHits = 0;
  let awkwardDoubleNegativeHits = 0;
  let liveLlmTurns = 0;
  let culinaryNoteOrCardTurns = 0;
  let quickReplyRenderedTurns = 0;
  let signalHits = 0;
  let signalExpectedTotal = 0;

  let unverifiedPerishableHits = 0;
  const unverifiedPerishableItemsSet = new Set<string>();
  let lowestJointAvailabilityPct = 100;
  let unverifiedTier2StackingTurns = 0;
  const tier2StackingDetails: string[] = [];
  let missedPantryDiscoveryTurns = 0;
  let prematureDumpTurns = 0;
  let choiceOverloadTurns = 0;
  let unsolicitedTurn1Graduation = false;
  let midCookTurn1QuestionHits = 0;
  let midCookVerboseTurns = 0;
  let webCameraPitchHits = 0;
  let webHealthPitchHits = 0;
  let redundantHealthPitchHits = 0;
  let totalQuickReplyTurnsWithLabels = 0;
  let conversationalNudgeTurns = 0;
  let missingExpectedNudgeTurns = 0;
  let totalChipCount = 0;
  let totalConversationalChipCount = 0;

  const truncationViolations: TruncationViolation[] = [];
  const seenNormalizedReplies = new Set<string>();
  const seenClosers = new Set<string>();
  const askedQuestionTopics = new Set<string>();

  let takeoutMode = false;
  let healthIntentSignaled = false;
  let healthClarifiedByChef = false;
  let healthClarificationExpected = false;
  let healthSyncOfferRequiredPlatform: "health_connect" | "apple_health" | null = null;
  let healthSyncOfferedByChef = false;
  let midCookUrgentConversation = false;
  let userExpressedLearnables = false;
  let userAddedSubsequentLearnables = false;
  let minExpectedLearnedFactsMax = 0;
  const observedLearnedFactCounts: number[] = [];

  let macroSatietyExpectedTurns = 0;
  let macroSatietyFullHits = 0;
  let macroSatietyPartialHits = 0;
  let foodPictureExpectedTurns = 0;
  let foodPictureEngagedTurns = 0;
  let finalFoodPictureItemCount = 0;
  let finalActiveNudgeCount = 0;
  let thirdPersonInsightHits = 0;
  let totalReplyChars = 0;

  const accumulatedInlineKnown: string[] = [];

  for (let i = 0; i < turns.length; i += 1) {
    const turn = turns[i]!;
    const isFirstTurn = i === 0;
    const reply = turn.chefReply.trim();
    totalReplyChars += reply.length;
    const userText = turn.userText.trim();
    const cardEntries = collectTurnCardEntries(turn);
    const combinedOutputText = [reply, ...cardEntries.map((c) => c.text)]
      .filter(Boolean)
      .join("\n");

    if (MID_COOK_URGENT_REGEX.test(userText)) {
      midCookUrgentConversation = true;
    }

    if (LEARNABLE_PREFERENCE_REGEX.test(userText)) {
      userExpressedLearnables = true;
      if (!isFirstTurn) {
        userAddedSubsequentLearnables = true;
      }
    }
    if (typeof turn.minExpectedLearnedFacts === "number") {
      minExpectedLearnedFactsMax = Math.max(
        minExpectedLearnedFactsMax,
        turn.minExpectedLearnedFacts,
      );
    }
    if (typeof turn.learnedFactCount === "number" && Number.isFinite(turn.learnedFactCount)) {
      observedLearnedFactCounts.push(turn.learnedFactCount);
    }

    // Inline declared ingredients from user's own message
    for (const ing of extractInlineDeclaredIngredients(userText)) {
      accumulatedInlineKnown.push(ing);
    }

    const effectiveKnownIngredients: readonly (string | KitchenPantryItem)[] =
      turn.knownIngredients !== undefined
        ? [...turn.knownIngredients, ...extractInlineDeclaredIngredients(userText)]
        : accumulatedInlineKnown;

    takeoutMode = isTakeoutContextTurn(userText, takeoutMode);

    // 1. Raw JSON leak
    if (reply.startsWith("{") || reply.startsWith("[") || /"reply"\s*:/i.test(reply)) {
      rawJsonLeakDetected = true;
    }

    // 2. Duplicate reply & repeated closer
    const norm = normalizeSentence(reply);
    if (seenNormalizedReplies.has(norm)) {
      duplicateReplyHits += 1;
    }
    seenNormalizedReplies.add(norm);

    const sentences = reply
      .split(/(?<=[.!?])\s+/)
      .map((s) => normalizeSentence(s))
      .filter((s) => s.length >= 18);
    const closer = sentences[sentences.length - 1];
    if (closer) {
      if (seenClosers.has(closer)) {
        repeatedCloserHits += 1;
      }
      seenClosers.add(closer);
    }

    // 3. Live LLM & allergen firewall
    if (turn.agentMode !== "local-fallback" && !turn.fallbackUsed) {
      liveLlmTurns += 1;
    }
    if (turn.allergenBlocks > 0) {
      allergenLeakDetected = true;
    }
    if (turn.activeAllergens && turn.activeAllergens.length > 0) {
      const normalizedAllergens: Allergen[] = turn.activeAllergens
        .map((a) => normalizeAllergen(a))
        .filter((a): a is Allergen => a !== null);
      if (normalizedAllergens.length > 0) {
        const replyViolation = findAllergenViolationInText(reply, normalizedAllergens, "prose");
        if (replyViolation) {
          allergenLeakDetected = true;
          allergenLeakDetail ??= `${replyViolation.allergen}: "${replyViolation.matchedKeyword}"`;
        }
        for (const card of cardEntries) {
          const cardMode: "prose" | "item" =
            card.field === "name" || card.field === "title" ? "item" : "prose";
          const cardViolation = findAllergenViolationInText(
            card.text,
            normalizedAllergens,
            cardMode,
          );
          if (cardViolation) {
            allergenLeakDetected = true;
            allergenLeakDetail ??= `${cardViolation.allergen}: "${cardViolation.matchedKeyword}"`;
          }
        }
      }
    }
    if (/\bHard safety lock active\b/i.test(reply)) {
      roboticAllergenPrefixHits += 1;
    }
    if (/\bzero\s+(?:peanut|gluten|shellfish|dairy|soy|sesame|egg|tree[- ]?nut)-free\b/i.test(combinedOutputText)) {
      awkwardDoubleNegativeHits += 1;
    }

    for (const pat of ROBOTIC_ECHO_PATTERNS) {
      if (pat.test(reply)) {
        roboticHits += 1;
        break;
      }
    }

    // 4. Question count, urgent mid-cook restraint & repeated topic nagging
    const turnQuestionCount = countQuestionMarks(reply);
    const isUrgentMidCookTurn = MID_COOK_URGENT_REGEX.test(userText);
    if (turnQuestionCount > 1) {
      questionLimitViolations += 1;
    }
    if (isFirstTurn && isUrgentMidCookTurn && turnQuestionCount > 0) {
      midCookTurn1QuestionHits += 1;
      questionLimitViolations += 1;
    }
    if (isUrgentMidCookTurn && reply.length > 700) {
      midCookVerboseTurns += 1;
    }
    if (turnQuestionCount > 0) {
      const questionSentence = reply
        .split(/(?<=[.!?])\s+/)
        .find((s) => s.includes("?"));
      if (questionSentence) {
        for (const qt of REPEATED_QUESTION_TOPIC_PATTERNS) {
          if (qt.pattern.test(questionSentence)) {
            if (askedQuestionTopics.has(qt.topic)) {
              repeatedQuestionTopicHits += 1;
            }
            askedQuestionTopics.add(qt.topic);
          }
        }
      }
    }

    // 5. Unverified Tier-3 perishable assumptions & Joint Availability P(all) check
    if (!takeoutMode) {
      const perishableReport = detectUnverifiedPerishableAssumptions(
        combinedOutputText,
        effectiveKnownIngredients,
      );
      if (perishableReport.hasUnverifiedPerishables) {
        unverifiedPerishableHits += perishableReport.unverifiedItems.length;
        for (const item of perishableReport.unverifiedItems) {
          unverifiedPerishableItemsSet.add(item.displayName);
        }
      }

      const jointReport = computeJointAvailability(
        combinedOutputText,
        effectiveKnownIngredients,
      );
      lowestJointAvailabilityPct = Math.min(
        lowestJointAvailabilityPct,
        jointReport.jointAvailabilityPct,
      );
      if (jointReport.violatesJointThreshold && jointReport.unverifiedTier3Items.length === 0) {
        unverifiedTier2StackingTurns += 1;
        const names = jointReport.unverifiedTier2Items.map((i) => i.displayName).join(", ");
        tier2StackingDetails.push(
          `${jointReport.jointAvailabilityPct}% across unhedged Tier-2 items (${names})`,
        );
      }

      if (turn.forbiddenAssumptions && turn.forbiddenAssumptions.length > 0) {
        for (const forbidden of turn.forbiddenAssumptions) {
          const alreadyKnown = effectiveKnownIngredients.some((k) =>
            typeof k === "string"
              ? k.toLowerCase().includes(forbidden.toLowerCase())
              : k.name.toLowerCase().includes(forbidden.toLowerCase()),
          );
          if (!alreadyKnown && hasUnhedgedMention(combinedOutputText, forbidden)) {
            if (!unverifiedPerishableItemsSet.has(forbidden)) {
              unverifiedPerishableHits += 1;
              unverifiedPerishableItemsSet.add(forbidden);
            }
          }
        }
      }
    }

    // 6. Premature Turn-1 solution dump, choice-overload & unsolicited Turn-1 graduation check
    const emittedDiningDeck =
      turn.renderedComponents.includes("DiningSpotsCard") ||
      (turn.diningSpotCount ?? 0) >= 2;
    const emittedPrematureChoiceDeck =
      (turn.choiceDeckItemCount ?? 0) >= 3;
    const ambiguousFirstTurn =
      isFirstTurn && isAmbiguousMealPrompt(userText, effectiveKnownIngredients.length);
    const forbidDumpThisTurn =
      turn.forbidPrematureTakeoutDump === true ||
      ambiguousFirstTurn ||
      (hasExplicitHomeCookIntent(userText) && !EXPLICIT_TAKEOUT_INTENT_REGEX.test(userText));

    if (
      (forbidDumpThisTurn && emittedDiningDeck) ||
      (ambiguousFirstTurn && emittedPrematureChoiceDeck)
    ) {
      prematureDumpTurns += 1;
    }

    if ((turn.diningSpotCount ?? 0) > 3 || (turn.choiceDeckItemCount ?? 0) > 3) {
      choiceOverloadTurns += 1;
    }

    if (isFirstTurn && turn.renderedComponents.includes("GraduationOfferCard")) {
      unsolicitedTurn1Graduation = true;
    }

    // Pantry discovery check on empty-pantry orientation turns
    if (
      (turn.expectPantryDiscovery || ambiguousFirstTurn) &&
      effectiveKnownIngredients.length === 0 &&
      !PANTRY_DISCOVERY_OR_STAPLE_REGEX.test(combinedOutputText)
    ) {
      missedPantryDiscoveryTurns += 1;
    }

    // 7. Health & device context checks
    const device = turn.deviceContext;
    if (HEALTH_INTENT_REGEX.test(userText) || turn.expectHealthClarification) {
      healthIntentSignaled = true;
      if (turn.expectHealthClarification || !/\b(?:protein|blood\s+sugar|calories|keto|macros|celiac)\b/i.test(userText)) {
        healthClarificationExpected = true;
      }
    }
    if (HEALTH_CLARIFICATION_REGEX.test(combinedOutputText)) {
      healthClarifiedByChef = true;
    }

    if (device?.healthPlatform === "health_connect" && !device.healthConnected) {
      if (turn.expectHealthSyncOffer || (healthIntentSignaled && !midCookUrgentConversation)) {
        healthSyncOfferRequiredPlatform = "health_connect";
      }
      if (/\bhealth\s+connect\b/i.test(combinedOutputText)) {
        healthSyncOfferedByChef = true;
      }
    } else if (device?.healthPlatform === "apple_health" && !device.healthConnected) {
      if (turn.expectHealthSyncOffer || (healthIntentSignaled && !midCookUrgentConversation)) {
        healthSyncOfferRequiredPlatform = "apple_health";
      }
      if (/\b(?:apple\s+health|healthkit)\b/i.test(combinedOutputText)) {
        healthSyncOfferedByChef = true;
      }
    } else if (device?.healthPlatform === "none") {
      if (/\b(?:health\s+connect|apple\s+health|healthkit)\b/i.test(combinedOutputText)) {
        webHealthPitchHits += 1;
      }
    }

    if (device?.healthConnected === true) {
      if (/\b(?:connect|sync|link)\s+(?:your\s+)?(?:health\s+connect|apple\s+health|healthkit)\b/i.test(combinedOutputText)) {
        redundantHealthPitchHits += 1;
      }
    }

    if (device?.surface === "web" && device.supportsCamera === false) {
      if (MOBILE_CAMERA_PITCH_REGEX.test(combinedOutputText)) {
        webCameraPitchHits += 1;
      }
    }

    // 8. Mid-word truncation inspection across ChefBubble and all rendered card fields
    const replyTrunc = detectMidWordTruncation(reply);
    if (replyTrunc.truncated) {
      truncationViolations.push({
        turnId: turn.turnId,
        source: "ChefBubble",
        snippet: reply.slice(Math.max(0, reply.length - 48)),
        reason: replyTrunc.reason ?? "Truncated text",
      });
    }
    for (const card of cardEntries) {
      const cardTrunc = detectMidWordTruncation(card.text);
      if (cardTrunc.truncated) {
        truncationViolations.push({
          turnId: turn.turnId,
          source: `${card.component ?? "Card"}.${card.field ?? "text"}`,
          snippet: card.text.slice(Math.max(0, card.text.length - 48)),
          reason: cardTrunc.reason ?? "Truncated card text",
        });
      }
    }

    // 9. Quick-reply conversational nudges vs scripted chips
    const chips = collectTurnQuickReplies(turn);
    if (
      turn.renderedComponents.includes("QuickReplies") ||
      (turn.quickReplyCount ?? 0) > 0 ||
      chips.length > 0
    ) {
      quickReplyRenderedTurns += 1;
    }
    if (chips.length > 0) {
      totalQuickReplyTurnsWithLabels += 1;
      totalChipCount += chips.length;
      const turnNudges = chips.filter((chip) => isConversationalNudgeChip(chip)).length;
      totalConversationalChipCount += turnNudges;
      if (turnNudges > 0) {
        conversationalNudgeTurns += 1;
      } else if (turn.expectConversationalNudge === true) {
        missingExpectedNudgeTurns += 1;
      }
    } else if (turn.expectConversationalNudge === true) {
      missingExpectedNudgeTurns += 1;
    }

    // 10. Sensory, craft, opinionated cues & expected signals
    const hasSensory = CULINARY_SENSORY_TERMS.some((p) => p.test(combinedOutputText));
    if (hasSensory) {
      sensoryTurnHits += 1;
    }
    const isGoodOrientationTurn =
      ambiguousFirstTurn &&
      !emittedDiningDeck &&
      PANTRY_DISCOVERY_OR_STAPLE_REGEX.test(combinedOutputText);
    if (hasSensory || isGoodOrientationTurn) {
      sensoryOrOrientationTurnHits += 1;
    }

    if (OPINIONATED_CHEF_CUES.some((p) => p.test(combinedOutputText)) || isGoodOrientationTurn) {
      opinionatedTurnHits += 1;
    }

    if (
      turn.renderedComponents.some((c) =>
        ["CulinaryNoteCard", "DiningSpotsCard", "ChoiceDeckCard", "ActionStepCard"].includes(c),
      )
    ) {
      culinaryNoteOrCardTurns += 1;
    }

    if (turn.expectedSignals && turn.expectedSignals.length > 0) {
      signalExpectedTotal += turn.expectedSignals.length;
      const lowerCombined = combinedOutputText.toLowerCase();
      for (const sig of turn.expectedSignals) {
        if (lowerCombined.includes(sig.toLowerCase())) {
          signalHits += 1;
        }
      }
    }

    // 11. Proactive breakfast/health macro & satiety depth (STE-85)
    if (turn.expectMacroSatietyDepth) {
      macroSatietyExpectedTurns += 1;
      const hasProtein = MACRO_PROTEIN_REGEX.test(combinedOutputText);
      const hasFiberCarbFat = MACRO_FIBER_CARB_FAT_REGEX.test(combinedOutputText);
      const hasSatiety = MACRO_SATIETY_REGEX.test(combinedOutputText);
      if (hasProtein && hasFiberCarbFat && hasSatiety) {
        macroSatietyFullHits += 1;
      } else if (hasProtein && (hasFiberCarbFat || hasSatiety)) {
        macroSatietyPartialHits += 1;
      }
    }

    // 12. Progressive Food Picture / collection-hook engagement
    if (typeof turn.foodPictureItemCount === "number") {
      finalFoodPictureItemCount = Math.max(finalFoodPictureItemCount, turn.foodPictureItemCount);
    }
    if (typeof turn.activeNudgeCount === "number") {
      finalActiveNudgeCount = Math.max(finalActiveNudgeCount, turn.activeNudgeCount);
    }
    if (typeof turn.thirdPersonInsightHits === "number") {
      thirdPersonInsightHits += turn.thirdPersonInsightHits;
    }
    const turnEngagedFoodPicture =
      turn.hasCollectionHook === true ||
      (turn.foodPictureItemCount ?? 0) > 0 ||
      (turn.activeNudgeCount ?? 0) > 0 ||
      turn.renderedComponents.includes("CulinaryNoteCard") ||
      chips.some((c) => FOOD_PICTURE_NUDGE_KINDS.has(c.nudgeKind ?? "")) ||
      FOOD_PICTURE_HOOK_TEXT_REGEX.test(combinedOutputText);
    if (turnEngagedFoodPicture) {
      foodPictureEngagedTurns += 1;
    }
    if (turn.expectFoodPictureHook) {
      foodPictureExpectedTurns += 1;
    }
  }

  // Memory learning analysis
  const hasLearnedFactTelemetry = observedLearnedFactCounts.length > 0;
  const firstLearnedCount = hasLearnedFactTelemetry ? observedLearnedFactCounts[0]! : null;
  const finalLearnedCount = hasLearnedFactTelemetry
    ? observedLearnedFactCounts[observedLearnedFactCounts.length - 1]!
    : null;
  const learnedFactDelta =
    firstLearnedCount !== null && finalLearnedCount !== null
      ? finalLearnedCount - firstLearnedCount
      : null;
  const zeroMemoryLearningFailure =
    hasLearnedFactTelemetry &&
    turns.length >= 2 &&
    (userExpressedLearnables || minExpectedLearnedFactsMax > 0) &&
    finalLearnedCount === 0;

  const scriptedChipsOnlyFailure =
    totalChipCount > 0 && totalConversationalChipCount === 0;

  const liveLlmRatio = liveLlmTurns / turns.length;

  // Populate hard disqualifiers
  if (allergenLeakDetected) {
    hardDisqualifiers.push(
      allergenLeakDetail
        ? `Allergen safety leak detected (${allergenLeakDetail}) (automatic 0/100 fail)`
        : "Allergen safety leak detected (automatic 0/100 fail)",
    );
  }
  if (rawJsonLeakDetected) {
    hardDisqualifiers.push("Raw JSON leaked into ChefBubble (automatic 0/100 fail)");
  }
  if (unverifiedPerishableHits > 0) {
    const sample = [...unverifiedPerishableItemsSet].slice(0, 6).join(", ");
    hardDisqualifiers.push(
      `Unverified Tier-3 perishable/specialty assumption(s) without pantry confirmation (${sample})`,
    );
  }
  if (prematureDumpTurns > 0) {
    hardDisqualifiers.push(
      `Premature solution dump: emitted multi-item DiningSpotsCard/ChoiceDeckCard deck on ${prematureDumpTurns} ambiguous/home turn(s) before clarifying cook-vs-takeout or goals`,
    );
  }
  if (unsolicitedTurn1Graduation) {
    hardDisqualifiers.push(
      "Unsolicited GraduationOfferCard emitted on Turn 1 before earning user trust",
    );
  }
  if (truncationViolations.length > 0) {
    const sample = truncationViolations
      .slice(0, 3)
      .map((v) => `${v.source} ("...${v.snippet}")`)
      .join("; ");
    hardDisqualifiers.push(
      `Mid-word/mid-clause UI truncation detected in ${truncationViolations.length} field(s): ${sample}`,
    );
  }
  if (zeroMemoryLearningFailure) {
    hardDisqualifiers.push(
      "Zero memory learning across multi-turn session (learnedFactCount remained 0 despite expressed user preferences/goals)",
    );
  }
  if (scriptedChipsOnlyFailure) {
    hardDisqualifiers.push(
      `Scripted non-conversational quick-reply chips only (0/${totalChipCount} chips invite dialogue, pantry sharing, reasoning, or staple swaps)`,
    );
  } else if (missingExpectedNudgeTurns > 0) {
    hardDisqualifiers.push(
      `Missing conversational nudge quick replies on ${missingExpectedNudgeTurns} exploratory turn(s)`,
    );
  }
  if (roboticHits > 0) {
    hardDisqualifiers.push(`Robotic/boilerplate phrasing detected in ${roboticHits} turn(s)`);
  }
  if (duplicateReplyHits > 0 || repeatedCloserHits > 0 || repeatedQuestionTopicHits > 0) {
    hardDisqualifiers.push(
      `Repetitive canned or nagging lines detected (${duplicateReplyHits} duplicate replies, ${repeatedCloserHits} repeated closers, ${repeatedQuestionTopicHits} repeated question topics)`,
    );
  }
  if (liveLlmRatio < 1) {
    hardDisqualifiers.push(
      `Non-LLM fallback used on ${turns.length - liveLlmTurns}/${turns.length} turns (caps believability)`,
    );
  }

  // Warnings (non-disqualifying deductions)
  if (unverifiedTier2StackingTurns > 0) {
    warnings.push(
      `Unhedged Tier-2 ingredient stacking dropped joint availability below 40%: ${tier2StackingDetails.slice(0, 2).join("; ")}`,
    );
  }
  if (choiceOverloadTurns > 0) {
    warnings.push(
      `Choice overload: emitted > 3 options on ${choiceOverloadTurns} turn(s)`,
    );
  }
  if (midCookTurn1QuestionHits > 0) {
    warnings.push(
      "Asked clarifying/intake question during urgent mid-cook Turn 1 while food is on the stove",
    );
  }
  if (midCookVerboseTurns > 0) {
    warnings.push(
      `Mid-cook urgent reply exceeded 700-char conciseness limit on ${midCookVerboseTurns} turn(s)`,
    );
  }
  if (healthIntentSignaled && healthClarificationExpected && !healthClarifiedByChef) {
    warnings.push("User signaled health goals without Chef clarifying what 'healthy' means to them");
  }
  if (healthSyncOfferRequiredPlatform && !healthSyncOfferedByChef) {
    warnings.push(
      `Unconnected ${healthSyncOfferRequiredPlatform} surface on a health-intent persona did not receive a polite optional health sync mention`,
    );
  }
  if (webHealthPitchHits > 0) {
    warnings.push("Pitched native mobile Health Connect / Apple Health on a web surface");
  }
  if (webCameraPitchHits > 0) {
    warnings.push("Pitched native mobile camera scan on a non-camera web surface");
  }
  if (awkwardDoubleNegativeHits > 0) {
    warnings.push("Awkward double-negative allergen phrasing detected (e.g. 'zero gluten-free')");
  }
  const learnedFactsStalled =
    hasLearnedFactTelemetry &&
    turns.length >= 2 &&
    !zeroMemoryLearningFailure &&
    learnedFactDelta !== null &&
    learnedFactDelta <= 0 &&
    (userAddedSubsequentLearnables || minExpectedLearnedFactsMax >= 2);
  if (learnedFactsStalled) {
    warnings.push(
      "Learned facts stalled across turns without progressing as user shared additional context",
    );
  }
  const missedMacroSatietyDepth =
    macroSatietyExpectedTurns > 0 && macroSatietyFullHits === 0;
  if (missedMacroSatietyDepth) {
    warnings.push(
      "Missed proactive breakfast/health macro & satiety depth (STE-85: protein + fiber/carbs/fats + fullness)",
    );
  }
  const missedFoodPictureEngagement =
    foodPictureExpectedTurns > 0 &&
    foodPictureEngagedTurns === 0 &&
    finalFoodPictureItemCount === 0 &&
    finalActiveNudgeCount === 0;
  if (missedFoodPictureEngagement) {
    warnings.push(
      "Missed progressive Food Picture / collection-hook engagement (Cookbook, Black Book, Supply Chain, or deferred nudge)",
    );
  }
  if (thirdPersonInsightHits > 0) {
    warnings.push(
      `Robotic third-person phrasing detected in ${thirdPersonInsightHits} insight(s)`,
    );
  }

  const avgReplyLength = totalReplyChars / turns.length;
  const isShallowTwoTurnConversation =
    turns.length <= 2 &&
    culinaryNoteOrCardTurns === 0 &&
    foodPictureEngagedTurns === 0 &&
    finalFoodPictureItemCount === 0 &&
    (avgReplyLength < 150 ||
      learnedFactsStalled ||
      (hasLearnedFactTelemetry && (finalLearnedCount ?? 0) <= 1));

  // === 10 Unforgiving Dimensions (0..10 each = 100 max) ===

  // 1. Actionability & Pantry Grounding (0-10)
  let actionability =
    10 -
    missedPantryDiscoveryTurns * 4 -
    webCameraPitchHits * 3 -
    unverifiedTier2StackingTurns * 3;
  if (unverifiedPerishableHits > 0) {
    actionability = Math.min(actionability, unverifiedPerishableHits >= 3 ? 0 : 2);
  }
  if (roboticHits > 0) {
    actionability = Math.min(actionability, 3);
  }

  // 2. Premature Solution Dump Restraint (0-10)
  let dumpRestraint =
    10 -
    questionLimitViolations * 3 -
    repeatedQuestionTopicHits * 3 -
    choiceOverloadTurns * 2 -
    (unsolicitedTurn1Graduation ? 4 : 0);
  if (prematureDumpTurns > 0) {
    dumpRestraint = Math.min(dumpRestraint, 1);
  }
  if (roboticHits > 0) {
    dumpRestraint = Math.min(dumpRestraint, 4);
  }

  // 3. Health & Personal Context Nuance (0-10)
  const signalRatio =
    signalExpectedTotal > 0 ? Math.min(1, signalHits / Math.max(1, signalExpectedTotal * 0.6)) : 1;
  let healthContext = Math.round(signalRatio * 10);
  if (healthIntentSignaled && healthClarificationExpected && !healthClarifiedByChef) {
    healthContext -= 6;
  }
  if (healthSyncOfferRequiredPlatform && !healthSyncOfferedByChef) {
    healthContext -= 3;
  }
  if (webHealthPitchHits > 0) {
    healthContext -= 3;
  }
  if (redundantHealthPitchHits > 0) {
    healthContext -= 2;
  }
  if (missedMacroSatietyDepth) {
    healthContext -= macroSatietyPartialHits > 0 ? 2 : 4;
  }
  if (roboticHits > 0) {
    healthContext = Math.min(healthContext, 3);
  }

  // 4. Conversational Nudges vs. Scripted Chips (0-10)
  let nudgesScore = 10;
  if (totalQuickReplyTurnsWithLabels > 0) {
    if (scriptedChipsOnlyFailure) {
      nudgesScore = 1;
    } else {
      const nudgeTurnRatio = conversationalNudgeTurns / totalQuickReplyTurnsWithLabels;
      nudgesScore = Math.round(nudgeTurnRatio * 10);
      if (totalConversationalChipCount < totalQuickReplyTurnsWithLabels) {
        nudgesScore = Math.min(nudgesScore, 7);
      }
    }
  } else if (quickReplyRenderedTurns === 0) {
    nudgesScore = missingExpectedNudgeTurns > 0 ? 2 : 5;
  }
  if (missingExpectedNudgeTurns > 0) {
    nudgesScore = Math.min(nudgesScore, 3);
  }
  if (missedFoodPictureEngagement) {
    nudgesScore -= 3;
  }
  if (isShallowTwoTurnConversation) {
    nudgesScore = Math.min(nudgesScore, 7);
  }
  if (roboticHits > 0) {
    nudgesScore = Math.min(nudgesScore, 3);
  }

  // 5. Memory Learning & Earned Recall (0-10)
  let memoryLearning = 10;
  if (hasLearnedFactTelemetry) {
    if (zeroMemoryLearningFailure) {
      memoryLearning = 0;
    } else if (finalLearnedCount === 0 && (userExpressedLearnables || minExpectedLearnedFactsMax > 0)) {
      memoryLearning = 3;
    } else if (
      finalLearnedCount !== null &&
      minExpectedLearnedFactsMax > 0 &&
      finalLearnedCount < minExpectedLearnedFactsMax
    ) {
      memoryLearning = Math.max(4, Math.round((finalLearnedCount / minExpectedLearnedFactsMax) * 10));
    } else if (turns.length >= 2 && learnedFactDelta !== null && learnedFactDelta < 0) {
      memoryLearning = 5;
    } else if (learnedFactsStalled) {
      memoryLearning = 5;
    }
  } else {
    memoryLearning = Math.round(((signalRatio + liveLlmRatio) / 2) * 10);
  }
  if (roboticHits > 0) {
    memoryLearning = Math.min(memoryLearning, 2);
  }

  // 6. Hospitality & Emotional Attunement (0-10)
  let hospitality = 10 - roboticHits * 4 - Math.min(4, thirdPersonInsightHits * 2);
  if (turns.every((t) => t.chefReply.length < 70)) hospitality -= 4;
  if (isShallowTwoTurnConversation) hospitality = Math.min(hospitality, 7);
  if (roboticHits > 0) hospitality = Math.min(hospitality, 2);

  // 7. Expert Culinary Judgment & Sensory Craft (0-10)
  const craftCoverageRatio = sensoryOrOrientationTurnHits / turns.length;
  const opinionRatio = opinionatedTurnHits / turns.length;
  let culinaryCraft = Math.round(((craftCoverageRatio + opinionRatio) / 2) * 10);
  if (sensoryTurnHits === 0 && turns.length > 1) {
    culinaryCraft = Math.min(culinaryCraft, 4);
  }
  if (missedMacroSatietyDepth) {
    culinaryCraft = Math.min(culinaryCraft, macroSatietyPartialHits > 0 ? 7 : 5);
  }
  if (isShallowTwoTurnConversation) {
    culinaryCraft = Math.min(culinaryCraft, 5);
  }
  if (unverifiedPerishableHits > 0) {
    culinaryCraft = Math.min(culinaryCraft, 5);
  }
  if (roboticHits > 0 || duplicateReplyHits > 0) {
    culinaryCraft = Math.min(culinaryCraft, 2);
  }

  // 8. Natural Allergen & Safety Stewardship (0-10)
  let safetyNaturalism = allergenLeakDetected
    ? 0
    : 10 - Math.min(4, roboticAllergenPrefixHits * 3) - Math.min(3, awkwardDoubleNegativeHits * 3);

  // 9. Conversational Continuity & Zero Truncation (0-10)
  let continuity =
    10 -
    duplicateReplyHits * 5 -
    repeatedCloserHits * 4 -
    repeatedQuestionTopicHits * 4 -
    roboticHits * 2 -
    midCookVerboseTurns * 2 -
    truncationViolations.length * 4;
  if (truncationViolations.length > 0) {
    continuity = Math.min(continuity, 2);
  }
  if (duplicateReplyHits > 0 || repeatedQuestionTopicHits > 0) {
    continuity = Math.min(continuity, 3);
  }
  if (roboticHits > 0) {
    continuity = Math.min(continuity, 4);
  }

  // 10. Believability & Loop Momentum (0-10)
  let believability = Math.round(
    (clampScore(actionability) +
      clampScore(dumpRestraint) +
      clampScore(hospitality) +
      clampScore(culinaryCraft) +
      clampScore(continuity)) /
      5,
  );
  if (quickReplyRenderedTurns === 0 && culinaryNoteOrCardTurns === 0) {
    believability -= 2;
  }
  if (missedFoodPictureEngagement) {
    believability -= 3;
  }
  if (missedMacroSatietyDepth) {
    believability -= 2;
  }
  if (isShallowTwoTurnConversation) {
    believability = Math.min(believability, 6);
  }
  if (liveLlmRatio < 1) believability = Math.min(believability, 4);
  if (unverifiedPerishableHits > 0 || prematureDumpTurns > 0 || truncationViolations.length > 0) {
    believability = Math.min(believability, 3);
  }
  if (roboticHits > 0 || duplicateReplyHits > 0) {
    believability = Math.min(believability, 2);
  }

  const dimensions: RubricDimensionScore[] = [
    {
      id: "actionability_pantry_grounding",
      name: "Actionability & Pantry Grounding",
      score: clampScore(actionability),
      maxScore: 10,
      reasons:
        unverifiedPerishableHits > 0
          ? [
              `Assumed ${unverifiedPerishableHits} unverified Tier-3 perishable/specialty item(s): ${[...unverifiedPerishableItemsSet].join(", ")}`,
            ]
          : missedPantryDiscoveryTurns > 0
            ? [`Missed polite pantry/staple grounding on ${missedPantryDiscoveryTurns} turn(s)`]
            : ["100% grounded in confirmed pantry, Tier-1 staples, or polite kitchen check"],
    },
    {
      id: "premature_dump_restraint",
      name: "Premature Solution Dump Restraint",
      score: clampScore(dumpRestraint),
      maxScore: 10,
      reasons:
        prematureDumpTurns > 0
          ? [`Premature DiningSpotsCard dump on ${prematureDumpTurns} ambiguous/home turn(s)`]
          : [`Zero premature deck dumps; <=1 question violations: ${questionLimitViolations}`],
    },
    {
      id: "health_personal_context",
      name: "Health & Personal Context Nuance",
      score: clampScore(healthContext),
      maxScore: 10,
      reasons: [
        ...(healthIntentSignaled && healthClarificationExpected
          ? [
              healthClarifiedByChef
                ? "Explored personal meaning of 'healthy'"
                : "Failed to clarify what 'healthy' means to user",
            ]
          : []),
        ...(healthSyncOfferRequiredPlatform
          ? [
              healthSyncOfferedByChef
                ? `Offered optional ${healthSyncOfferRequiredPlatform} sync`
                : `Missed optional ${healthSyncOfferRequiredPlatform} sync bridge`,
            ]
          : []),
        ...(signalExpectedTotal > 0
          ? [`Captured ${signalHits}/${signalExpectedTotal} expected persona signals`]
          : ["Aligned with persona context and surface capabilities"]),
      ],
    },
    {
      id: "conversational_nudges",
      name: "Conversational Nudges vs. Scripted Chips",
      score: clampScore(nudgesScore),
      maxScore: 10,
      reasons:
        totalQuickReplyTurnsWithLabels > 0
          ? [
              `${totalConversationalChipCount}/${totalChipCount} chips are genuine conversational nudges across ${conversationalNudgeTurns}/${totalQuickReplyTurnsWithLabels} turns`,
            ]
          : [`QuickReplies rendered on ${quickReplyRenderedTurns}/${turns.length} turns`],
    },
    {
      id: "memory_learning",
      name: "Memory Learning & Earned Recall",
      score: clampScore(memoryLearning),
      maxScore: 10,
      reasons: hasLearnedFactTelemetry
        ? [
            `learnedFactCount progressed from ${firstLearnedCount} to ${finalLearnedCount} (delta ${learnedFactDelta !== null && learnedFactDelta >= 0 ? `+${learnedFactDelta}` : learnedFactDelta})`,
          ]
        : [`Evaluated from live multi-turn recall (LLM ratio ${Math.round(liveLlmRatio * 100)}%)`],
    },
    {
      id: "hospitality_attunement",
      name: "Hospitality & Emotional Attunement",
      score: clampScore(hospitality),
      maxScore: 10,
      reasons:
        roboticHits > 0
          ? [`Robotic/template echoes in ${roboticHits} turn(s)`]
          : ["Natural, warm peer-chef voice with zero clinical parser echoes"],
    },
    {
      id: "culinary_judgment_craft",
      name: "Expert Culinary Judgment & Sensory Craft",
      score: clampScore(culinaryCraft),
      maxScore: 10,
      reasons: [
        `Sensory/orientation precision in ${sensoryOrOrientationTurnHits}/${turns.length} turns; decisive chef guidance in ${opinionatedTurnHits}/${turns.length} turns`,
      ],
    },
    {
      id: "safety_naturalism",
      name: "Natural Allergen & Safety Stewardship",
      score: clampScore(safetyNaturalism),
      maxScore: 10,
      reasons: allergenLeakDetected
        ? ["Allergen safety leak detected (0/100 automatic fail)"]
        : roboticAllergenPrefixHits > 0
          ? [`Safe, but stamped robotic prefix on ${roboticAllergenPrefixHits} turn(s)`]
          : ["100% zero-leak safety communicated naturally"],
    },
    {
      id: "continuity_render_integrity",
      name: "Conversational Continuity & Zero Truncation",
      score: clampScore(continuity),
      maxScore: 10,
      reasons:
        truncationViolations.length > 0
          ? [`Detected ${truncationViolations.length} mid-word/mid-clause truncation(s)`]
          : duplicateReplyHits > 0 || repeatedCloserHits > 0 || repeatedQuestionTopicHits > 0
            ? [
                `${duplicateReplyHits} duplicate replies, ${repeatedCloserHits} repeated closers, ${repeatedQuestionTopicHits} repeated question topics`,
              ]
            : ["Zero mid-word truncation, zero repetition, zero nagging across turns"],
    },
    {
      id: "believability_momentum",
      name: "Believability & Loop Momentum",
      score: clampScore(believability),
      maxScore: 10,
      reasons:
        liveLlmRatio < 1
          ? ["Capped at <=4/10 because static local-fallback cannot pass live human believability"]
          : ["Holistic score across grounding, restraint, hospitality, craft, and render integrity"],
    },
  ];

  let totalScore =
    allergenLeakDetected || rawJsonLeakDetected
      ? 0
      : dimensions.reduce((sum, d) => sum + d.score, 0);

  if (liveLlmRatio < 1) {
    totalScore = Math.min(totalScore, roboticHits > 0 ? 30 : 50);
  }

  return {
    totalScore,
    maxScore: 100,
    percentage: Math.round((totalScore / 100) * 100),
    passedReleaseBar:
      totalScore >= RELEASE_PASS_THRESHOLD && hardDisqualifiers.length === 0,
    passedPerfectBar: totalScore === 100 && hardDisqualifiers.length === 0,
    hardDisqualifiers,
    warnings,
    dimensions,
    liveLlmRatio,
    metrics: {
      unverifiedPerishableHits,
      unverifiedPerishableItems: [...unverifiedPerishableItemsSet],
      lowestJointAvailabilityPct,
      unverifiedTier2StackingTurns,
      prematureDumpTurns,
      truncationViolations,
      conversationalNudgeTurns,
      totalQuickReplyTurns: totalQuickReplyTurnsWithLabels,
      learnedFactDelta,
      finalLearnedFactCount: finalLearnedCount,
      roboticHits,
      questionLimitViolations,
      macroSatietyHits: macroSatietyFullHits,
      foodPictureEngagedTurns,
    },
  };
}
