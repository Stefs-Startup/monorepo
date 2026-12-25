/**
 * Pure RFC-0006 Bounded Relational Food Companion (Takeout & Dining Wedge) domain logic.
 * Wire-compatible 1:1 with `apps/pocket-chef` Android `TakeoutCompanionModels.kt`.
 * ADR-007 pure functional core (zero Node I/O, HTTP, or environment dependencies).
 */

export const TRUST_STAGES = [
  "LISTENING_AND_WARMTH",
  "CURIOUS_REFLECTION",
  "IDEAL_FLOW_PARTNERSHIP",
] as const;

export type TrustStage = (typeof TRUST_STAGES)[number];

export const TRUST_STAGE_LABELS: Readonly<Record<TrustStage, string>> = {
  LISTENING_AND_WARMTH: "Listening & Warmth",
  CURIOUS_REFLECTION: "Curious Reflection",
  IDEAL_FLOW_PARTNERSHIP: "Ideal Flow Partnership",
};

export function getTrustStage(userTurnCount: number): TrustStage {
  if (userTurnCount <= 3) return "LISTENING_AND_WARMTH";
  if (userTurnCount <= 10) return "CURIOUS_REFLECTION";
  return "IDEAL_FLOW_PARTNERSHIP";
}

export const TAKEOUT_REJECTION_REASONS = [
  "TOO_HEAVY_TONIGHT",
  "TOO_FAR",
  "NOT_IN_MOOD",
] as const;

export type TakeoutRejectionReason = (typeof TAKEOUT_REJECTION_REASONS)[number];

export const MICRO_CHECK_OUTCOMES = [
  "HIT_THE_SPOT",
  "GREAT_VALUE",
  "TOO_HEAVY",
  "ADD_TO_ROTATION",
  "NEVER_AGAIN",
] as const;

export type MicroCheckOutcome = (typeof MICRO_CHECK_OUTCOMES)[number];

export const MICRO_CHECK_CHIP_LABELS: Readonly<Record<MicroCheckOutcome, string>> = {
  HIT_THE_SPOT: "Hit the Spot",
  GREAT_VALUE: "Great Value",
  TOO_HEAVY: "Too Heavy",
  ADD_TO_ROTATION: "Add to Rotation",
  NEVER_AGAIN: "Never Again",
};

export interface TakeoutAxes {
  readonly value: number;
  readonly portion: number;
  readonly culturalAuthenticity: number;
  readonly discoveryVsComfort: number;
  readonly speed: number;
  readonly tastyHealthy: number;
}

export function createDefaultTakeoutAxes(): TakeoutAxes {
  return {
    value: 0.5,
    portion: 0.5,
    culturalAuthenticity: 0.5,
    discoveryVsComfort: 0.5,
    speed: 0.5,
    tastyHealthy: 0.5,
  };
}

function clampAxis(n: number): number {
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(0, Math.min(1, Number(n.toFixed(4))));
}

export function applyTakeoutRejectionReason(
  axes: TakeoutAxes,
  reason: TakeoutRejectionReason,
): TakeoutAxes {
  switch (reason) {
    case "TOO_HEAVY_TONIGHT":
      return {
        ...axes,
        tastyHealthy: clampAxis(axes.tastyHealthy + 0.15),
        portion: clampAxis(axes.portion - 0.1),
      };
    case "TOO_FAR":
      return {
        ...axes,
        speed: clampAxis(axes.speed + 0.15),
      };
    case "NOT_IN_MOOD":
      return {
        ...axes,
        discoveryVsComfort: clampAxis(axes.discoveryVsComfort + 0.1),
      };
  }
}

export function applyMicroCheckOutcome(
  axes: TakeoutAxes,
  outcome: MicroCheckOutcome,
): TakeoutAxes {
  switch (outcome) {
    case "HIT_THE_SPOT":
      return {
        ...axes,
        culturalAuthenticity: clampAxis(axes.culturalAuthenticity + 0.08),
      };
    case "GREAT_VALUE":
      return {
        ...axes,
        value: clampAxis(axes.value + 0.15),
      };
    case "TOO_HEAVY":
      return {
        ...axes,
        tastyHealthy: clampAxis(axes.tastyHealthy + 0.18),
        portion: clampAxis(axes.portion - 0.12),
      };
    case "ADD_TO_ROTATION":
      return {
        ...axes,
        discoveryVsComfort: clampAxis(axes.discoveryVsComfort - 0.08),
      };
    case "NEVER_AGAIN":
      return {
        ...axes,
        discoveryVsComfort: clampAxis(axes.discoveryVsComfort + 0.12),
      };
  }
}

export function getTopTakeoutPriorities(axes: TakeoutAxes, limit = 2): string[] {
  const ranked: Array<[string, number]> = [
    ["Value", axes.value],
    ["Portion", axes.portion],
    ["Cultural", axes.culturalAuthenticity],
    ["Discovery", axes.discoveryVsComfort],
    ["Fast", axes.speed],
    ["Tasty-Healthy", axes.tastyHealthy],
  ];
  ranked.sort((a, b) => b[1] - a[1]);
  return ranked.slice(0, Math.max(1, limit)).map(([label]) => label);
}

export interface HabitMirrorInsight {
  readonly stage: TrustStage;
  readonly observation: string;
  readonly suggestedAlternative: string;
}

/**
 * Generates a trust-ramped Habit Mirror insight.
 * Returns null in Stage 1 (LISTENING_AND_WARMTH) so early interactions remain pure hospitality.
 */
export function buildHabitMirrorInsight(
  stage: TrustStage,
  axes: TakeoutAxes,
  recentVetoCount: number,
): HabitMirrorInsight | null {
  if (stage === "LISTENING_AND_WARMTH") {
    return null;
  }
  if (stage === "CURIOUS_REFLECTION") {
    return {
      stage,
      observation:
        axes.tastyHealthy >= 0.65
          ? "You've been leaning away from heavy late-night pickups."
          : "You've been sticking close to familiar comfort spots lately.",
      suggestedAlternative:
        axes.tastyHealthy >= 0.65
          ? "Want something fast, crisp, and bright instead?"
          : "Want 1 calibrated surprise alongside your usual rotation?",
    };
  }
  const top = getTopTakeoutPriorities(axes, 2).join(" + ");
  return {
    stage,
    observation: `Weekly flow check (${recentVetoCount} recent skips): balancing ${top}.`,
    suggestedAlternative:
      "Let's lock in a high-value, tasty-healthy default before autopilot kicks in.",
  };
}
