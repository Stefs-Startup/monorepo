/**
 * Pure closed-loop `<eval_loop_calibration>` policy calibrator and deterministic turn
 * restraint enforcer (`REQ-PC-11`, `REQ-PC-13`, `ADR-007`).
 */

import {
  extractEnvelopeComponents,
  type A2UiComponentWireDef,
  type A2UiServerEnvelope,
} from "./a2ui.js";
import {
  ALLERGEN_LABELS,
  createDefaultBehaviorPolicy,
  type AgentBehaviorPolicy,
  type FeedbackEventInput,
  type FeedbackTag,
  type RelationshipMemory,
  type SignalEventInput,
} from "./models.js";

export interface PolicyCalibrationSummary {
  readonly policy: AgentBehaviorPolicy;
  readonly updated: boolean;
  readonly reasonTagCounts: Readonly<Record<string, number>>;
  readonly signalCounts: Readonly<Record<string, number>>;
  readonly graduationAcceptanceRate: number;
}

const TOPIC_PATTERNS: ReadonlyArray<{ topic: string; pattern: RegExp }> = [
  { topic: "household", pattern: /\b(who|family|kids|cooking for|how many people|household)\b/i },
  { topic: "allergens", pattern: /\b(allerg(?:y|ies)|dietary restriction|avoiding any food)\b/i },
  { topic: "cooking_rhythm", pattern: /\b(mostly cook|eat out|takeout|50\/50|cooking rhythm)\b/i },
  { topic: "budget", pattern: /\b(weekly (?:food )?(?:budget|target|number)|spending target)\b/i },
  { topic: "pantry", pattern: /\b(in your fridge|on hand|in the pantry|ingredients you have)\b/i },
  { topic: "dining_vibe", pattern: /\b(kind of night|price or vibe|dining vibe|noisy|budget per person)\b/i },
  { topic: "skill_level", pattern: /\b(skill level|comfortable cooking|kitchen experience)\b/i },
];

export function extractFeedbackTags(item: FeedbackEventInput): FeedbackTag[] {
  const tags = new Set<FeedbackTag>();
  if (Array.isArray(item.tags)) {
    for (const tag of item.tags) {
      tags.add(tag);
    }
  }
  if (item.reasonTag) {
    tags.add(item.reasonTag);
  }
  if (tags.size === 0) {
    tags.add(item.rating === "up" ? "great_craft" : "other");
  }
  return Array.from(tags);
}

function samePolicyShape(a: AgentBehaviorPolicy, b: AgentBehaviorPolicy): boolean {
  return (
    a.suppressProactiveQuestions === b.suppressProactiveQuestions &&
    a.suppressUnsolicitedGraduations === b.suppressUnsolicitedGraduations &&
    a.avoidGenericCheckins === b.avoidGenericCheckins &&
    a.preferCulinaryCraftDetail === b.preferCulinaryCraftDetail &&
    a.explicitPermissionOnly === b.explicitPermissionOnly &&
    a.prioritizeConcreteSteps === b.prioritizeConcreteSteps &&
    a.strictAllergenAudit === b.strictAllergenAudit &&
    a.strictSingleTopicFocus === b.strictSingleTopicFocus &&
    a.maxQuickReplies === b.maxQuickReplies &&
    a.graduationCooldownTurns === b.graduationCooldownTurns &&
    a.activeDirectives.length === b.activeDirectives.length &&
    a.activeDirectives.every((d, idx) => d === b.activeDirectives[idx])
  );
}

export function calibrateBehaviorPolicy(
  currentPolicy: AgentBehaviorPolicy,
  allFeedback: readonly FeedbackEventInput[],
  allSignals: readonly SignalEventInput[],
): PolicyCalibrationSummary {
  const reasonTagCounts: Record<string, number> = {};
  const signalCounts: Record<string, number> = {};

  for (const fb of allFeedback) {
    for (const tag of extractFeedbackTags(fb)) {
      reasonTagCounts[tag] = (reasonTagCounts[tag] ?? 0) + 1;
    }
  }

  for (const sig of allSignals) {
    signalCounts[sig.signalType] = (signalCounts[sig.signalType] ?? 0) + 1;
  }

  const gradAccepted = signalCounts.graduation_accepted ?? 0;
  const gradDeclined = signalCounts.graduation_declined ?? 0;
  const gradTotal = gradAccepted + gradDeclined;
  const graduationAcceptanceRate = gradTotal > 0 ? gradAccepted / gradTotal : 1;

  const pushyCount = (reasonTagCounts.overbearing ?? 0) + (reasonTagCounts.too_pushy ?? 0);
  const genericCount =
    (reasonTagCounts.felt_scripted ?? 0) +
    (reasonTagCounts.generic_question ?? 0) +
    (reasonTagCounts.too_generic ?? 0);
  const offTargetCount =
    (reasonTagCounts.assumed_too_much ?? 0) + (reasonTagCounts.off_topic ?? 0);
  const notActionableCount = reasonTagCounts.not_actionable ?? 0;
  const missedAllergyCount = reasonTagCounts.missed_allergy ?? 0;

  const deferGraduations =
    pushyCount >= 1 || (gradDeclined >= 2 && graduationAcceptanceRate < 0.5);
  const increaseSpecificity = genericCount >= 1;
  const tightenIntent = offTargetCount >= 1;
  const prioritizeConcreteSteps = notActionableCount >= 1;
  const strictAllergenAudit = missedAllergyCount >= 1;

  const directives: string[] = [];
  if (deferGraduations) directives.push("DEFER_GRADUATION_OFFERS");
  if (increaseSpecificity) directives.push("INCREASE_CULINARY_SPECIFICITY");
  if (tightenIntent) directives.push("TIGHTEN_INTENT_ALIGNMENT");
  if (prioritizeConcreteSteps) directives.push("PRIORITIZE_CONCRETE_STEPS");
  if (strictAllergenAudit) directives.push("STRICT_ALLERGEN_AUDIT");

  // Preserve any previously active directives that may have been carried across snapshots
  for (const existing of currentPolicy.activeDirectives) {
    if (!directives.includes(existing)) {
      directives.push(existing);
    }
  }

  const nextDraft: AgentBehaviorPolicy = {
    ...createDefaultBehaviorPolicy(),
    revision: currentPolicy.revision,
    activeDirectives: directives,
    suppressProactiveQuestions:
      currentPolicy.suppressProactiveQuestions || increaseSpecificity,
    suppressUnsolicitedGraduations:
      currentPolicy.suppressUnsolicitedGraduations || deferGraduations,
    avoidGenericCheckins:
      currentPolicy.avoidGenericCheckins || increaseSpecificity,
    preferCulinaryCraftDetail:
      currentPolicy.preferCulinaryCraftDetail || increaseSpecificity,
    explicitPermissionOnly:
      currentPolicy.explicitPermissionOnly || tightenIntent,
    prioritizeConcreteSteps:
      currentPolicy.prioritizeConcreteSteps || prioritizeConcreteSteps,
    strictAllergenAudit:
      currentPolicy.strictAllergenAudit || strictAllergenAudit,
    strictSingleTopicFocus:
      currentPolicy.strictSingleTopicFocus || tightenIntent,
    maxQuickReplies:
      deferGraduations || currentPolicy.suppressUnsolicitedGraduations ? 3 : 5,
    graduationCooldownTurns:
      deferGraduations || currentPolicy.suppressUnsolicitedGraduations ? 3 : 1,
  };

  const changed = !samePolicyShape(currentPolicy, nextDraft);
  const finalPolicy: AgentBehaviorPolicy = changed
    ? { ...nextDraft, revision: currentPolicy.revision + 1 }
    : currentPolicy;

  return {
    policy: finalPolicy,
    updated: changed,
    reasonTagCounts,
    signalCounts,
    graduationAcceptanceRate: Math.round(graduationAcceptanceRate * 10000) / 10000,
  };
}

export function buildEvalLoopCalibrationXml(policy: AgentBehaviorPolicy): string {
  const directives =
    policy.activeDirectives.length > 0
      ? policy.activeDirectives.map((d) => `    <directive>${d}</directive>`).join("\n")
      : "    <directive>BASELINE_OPEN_ENDED_CRAFT</directive>";

  return [
    `<eval_loop_calibration revision="${policy.revision}">`,
    directives,
    `  <rules>`,
    `    <max_questions_per_turn>${policy.suppressProactiveQuestions ? 0 : 1}</max_questions_per_turn>`,
    `    <suppress_proactive_questions>${policy.suppressProactiveQuestions}</suppress_proactive_questions>`,
    `    <suppress_unsolicited_graduations>${policy.suppressUnsolicitedGraduations}</suppress_unsolicited_graduations>`,
    `    <avoid_generic_checkins>${policy.avoidGenericCheckins}</avoid_generic_checkins>`,
    `    <prefer_culinary_craft_detail>${policy.preferCulinaryCraftDetail}</prefer_culinary_craft_detail>`,
    `    <explicit_permission_only>${policy.explicitPermissionOnly}</explicit_permission_only>`,
    `    <prioritize_concrete_steps>${policy.prioritizeConcreteSteps}</prioritize_concrete_steps>`,
    `    <strict_allergen_audit>${policy.strictAllergenAudit}</strict_allergen_audit>`,
    `    <strict_single_topic_focus>${policy.strictSingleTopicFocus}</strict_single_topic_focus>`,
    `    <max_quick_replies>${policy.maxQuickReplies}</max_quick_replies>`,
    `    <graduation_cooldown_turns>${policy.graduationCooldownTurns}</graduation_cooldown_turns>`,
    `  </rules>`,
    `</eval_loop_calibration>`,
  ].join("\n");
}

function isTopicAlreadyAnswered(topic: string, memory: RelationshipMemory): boolean {
  if (memory.askedTopics.includes(topic)) return true;
  switch (topic) {
    case "household":
      return memory.householdNote !== null;
    case "allergens":
      return memory.hardAllergens.length > 0;
    case "budget":
      return memory.weeklyBudgetDollars !== null;
    case "pantry":
      return memory.knownIngredients.length > 0;
    default:
      return false;
  }
}

export function sanitizeBubbleTextForRestraints(
  rawText: string,
  memory: RelationshipMemory,
  policy: AgentBehaviorPolicy,
): { text: string; askedTopic: string | null } {
  let text = rawText.trim();

  if (policy.strictAllergenAudit && memory.hardAllergens.length > 0) {
    const safeLabels = memory.hardAllergens
      .map((a) => `${ALLERGEN_LABELS[a].toLowerCase()}-free`)
      .join(", ");
    if (!text.toLowerCase().includes("-free")) {
      text = `[Safety audit: ${safeLabels} enforced] ${text}`;
    }
  }

  // Split into sentences preserving punctuation
  const sentenceMatches = text.match(/[^.!?]+[.!?]*/g);
  const sentences = sentenceMatches ? sentenceMatches.map((s) => s.trim()).filter(Boolean) : [text];

  const maxQuestions = policy.suppressProactiveQuestions ? 0 : 1;
  const keptSentences: string[] = [];
  let questionsUsed = 0;
  let detectedNewTopic: string | null = null;

  for (const sentence of sentences) {
    const hasQuestion = sentence.includes("?");
    if (!hasQuestion) {
      keptSentences.push(sentence);
      continue;
    }

    const matchedTopic = TOPIC_PATTERNS.find((tp) => tp.pattern.test(sentence))?.topic ?? null;
    const isRepeat = matchedTopic !== null && isTopicAlreadyAnswered(matchedTopic, memory);

    if (maxQuestions === 0 || questionsUsed >= maxQuestions || isRepeat) {
      // Drop repeated/excess proactive questions if there are declarative sentences; otherwise turn '?' into '.'
      if (keptSentences.length === 0 && sentences.length === 1 && !isRepeat) {
        keptSentences.push(sentence.replace(/\?+/g, "."));
      }
      continue;
    }

    // Ensure at most one '?' inside the single kept question sentence
    const firstQIdx = sentence.indexOf("?");
    const singleQuestion =
      sentence.slice(0, firstQIdx + 1) +
      sentence.slice(firstQIdx + 1).replace(/\?/g, ".");
    keptSentences.push(singleQuestion);
    questionsUsed += 1;
    if (matchedTopic) {
      detectedNewTopic = matchedTopic;
    }
  }

  let finalText = keptSentences.join(" ").trim();
  if (!finalText) {
    finalText = "Here is a focused step you can use right away.";
  }
  return { text: finalText, askedTopic: detectedNewTopic };
}

export function enforceTurnRestraints(
  frames: readonly A2UiServerEnvelope[],
  memory: RelationshipMemory,
  policy: AgentBehaviorPolicy,
  options?: { allowExplicitGraduation?: boolean },
): {
  frames: A2UiServerEnvelope[];
  newlyAskedTopics: string[];
  emittedGraduation: boolean;
} {
  const newlyAskedTopics: string[] = [];
  let emittedGraduation = false;
  const removedComponentIds = new Set<string>();
  const quickReplyCap = Math.max(1, Math.min(5, policy.maxQuickReplies));

  const withinCooldown =
    memory.lastGraduationTurn !== null &&
    memory.lastGraduationTurn !== undefined &&
    memory.userTurnCount - memory.lastGraduationTurn < policy.graduationCooldownTurns;

  const firstPass = frames.map((frame): A2UiServerEnvelope | null => {
    const comps = extractEnvelopeComponents(frame);
    if (comps.length === 0) {
      return frame;
    }

    let graduationAcceptedInTurn = false;
    const filteredComps: A2UiComponentWireDef[] = [];

    for (const comp of comps) {
      if (comp.component === "GraduationOfferCard") {
        const moduleId = typeof comp.moduleId === "string" ? comp.moduleId : "";
        const isDeclined = memory.declinedOffers.includes(moduleId as never);
        const isGraduated = memory.graduatedModules.includes(moduleId as never);
        const turnTooEarly = memory.userTurnCount <= 1;
        const suppressedByPolicy =
          policy.suppressUnsolicitedGraduations && !options?.allowExplicitGraduation;

        if (
          turnTooEarly ||
          isDeclined ||
          isGraduated ||
          suppressedByPolicy ||
          withinCooldown ||
          graduationAcceptedInTurn
        ) {
          removedComponentIds.add(comp.id);
          continue;
        }
        graduationAcceptedInTurn = true;
        emittedGraduation = true;
        filteredComps.push(comp);
        continue;
      }

      if (comp.component === "ChefBubble") {
        const rawText = typeof comp.text === "string" ? comp.text : "";
        if (rawText) {
          const sanitized = sanitizeBubbleTextForRestraints(rawText, memory, policy);
          if (sanitized.askedTopic && !newlyAskedTopics.includes(sanitized.askedTopic)) {
            newlyAskedTopics.push(sanitized.askedTopic);
          }
          filteredComps.push({ ...comp, text: sanitized.text });
        } else {
          filteredComps.push(comp);
        }
        continue;
      }

      if (comp.component === "QuickReplies" && Array.isArray(comp.options)) {
        filteredComps.push({
          ...comp,
          options: comp.options.slice(0, quickReplyCap),
        });
        continue;
      }

      filteredComps.push(comp);
    }

    if (filteredComps.length === 0) {
      return null;
    }

    const cleanedComps = filteredComps.map((comp) => {
      if (!Array.isArray(comp.children)) return comp;
      return {
        ...comp,
        children: comp.children.filter((cid) => !removedComponentIds.has(cid)),
      };
    });

    if ("createSurface" in frame) {
      return {
        version: frame.version,
        createSurface: {
          ...frame.createSurface,
          components: cleanedComps,
        },
      };
    }

    if ("updateComponents" in frame) {
      const onlyRootUnchanged =
        cleanedComps.length === 1 &&
        cleanedComps[0]!.id === "root" &&
        removedComponentIds.size > 0;
      if (onlyRootUnchanged && comps.some((c) => c.component === "GraduationOfferCard")) {
        return null;
      }
      return {
        version: frame.version,
        updateComponents: {
          ...frame.updateComponents,
          components: cleanedComps,
        },
      };
    }

    return frame;
  });

  // Also ensure no final root references a removed component across progressive frames
  const outFrames: A2UiServerEnvelope[] = [];
  for (const frame of firstPass) {
    if (!frame) continue;
    if ("updateComponents" in frame && removedComponentIds.size > 0) {
      const comps = frame.updateComponents.components.map((comp) => {
        if (!Array.isArray(comp.children)) return comp;
        return {
          ...comp,
          children: comp.children.filter((cid) => !removedComponentIds.has(cid)),
        };
      });
      outFrames.push({
        version: frame.version,
        updateComponents: {
          ...frame.updateComponents,
          components: comps,
        },
      });
    } else {
      outFrames.push(frame);
    }
  }

  return {
    frames: outFrames,
    newlyAskedTopics,
    emittedGraduation,
  };
}
