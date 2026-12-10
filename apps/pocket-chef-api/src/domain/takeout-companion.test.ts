import assert from "node:assert/strict";
import test from "node:test";
import {
  applyMicroCheckOutcome,
  applyTakeoutRejectionReason,
  buildHabitMirrorInsight,
  createDefaultTakeoutAxes,
  getTopTakeoutPriorities,
  getTrustStage,
} from "./takeout-companion.js";
import { normalizeRelationshipMemory, VALID_SIGNAL_TYPES } from "./models.js";

test("RFC-0006 trust stage progresses across sessions", () => {
  assert.equal(getTrustStage(0), "LISTENING_AND_WARMTH");
  assert.equal(getTrustStage(3), "LISTENING_AND_WARMTH");
  assert.equal(getTrustStage(4), "CURIOUS_REFLECTION");
  assert.equal(getTrustStage(10), "CURIOUS_REFLECTION");
  assert.equal(getTrustStage(11), "IDEAL_FLOW_PARTNERSHIP");
});

test("RFC-0006 1-tap rejection reasons update hidden weights and top priorities", () => {
  const initial = createDefaultTakeoutAxes();
  const afterTooHeavy = applyTakeoutRejectionReason(initial, "TOO_HEAVY_TONIGHT");
  assert.ok(afterTooHeavy.tastyHealthy > initial.tastyHealthy);
  assert.ok(afterTooHeavy.portion < initial.portion);

  const afterTooFar = applyTakeoutRejectionReason(afterTooHeavy, "TOO_FAR");
  assert.ok(afterTooFar.speed > afterTooHeavy.speed);
  const top = getTopTakeoutPriorities(afterTooFar, 2);
  assert.ok(top.includes("Tasty-Healthy"));
  assert.ok(top.includes("Fast"));
});

test("RFC-0006 post-meal micro-check updates axes within [0, 1] bounds", () => {
  let axes = createDefaultTakeoutAxes();
  for (let i = 0; i < 10; i++) {
    axes = applyMicroCheckOutcome(axes, "GREAT_VALUE");
  }
  assert.equal(axes.value, 1);

  const afterTooHeavy = applyMicroCheckOutcome(axes, "TOO_HEAVY");
  assert.ok(afterTooHeavy.tastyHealthy > 0.5);
  assert.ok(afterTooHeavy.portion < 0.5);
});

test("RFC-0006 habit mirror is silent in Stage 1 and active in Stages 2 and 3", () => {
  const axes = applyMicroCheckOutcome(createDefaultTakeoutAxes(), "TOO_HEAVY");
  assert.equal(buildHabitMirrorInsight("LISTENING_AND_WARMTH", axes, 2), null);

  const stage2 = buildHabitMirrorInsight("CURIOUS_REFLECTION", axes, 2);
  assert.ok(stage2 !== null);
  assert.equal(stage2.stage, "CURIOUS_REFLECTION");

  const stage3 = buildHabitMirrorInsight("IDEAL_FLOW_PARTNERSHIP", axes, 3);
  assert.ok(stage3 !== null);
  assert.ok(stage3.observation.includes("3 recent skips"));
});

test("RFC-0006 memory sanitization clamps takeoutAxes and supports micro_check_completed signal", () => {
  assert.ok(VALID_SIGNAL_TYPES.includes("micro_check_completed"));
  const sanitized = normalizeRelationshipMemory({
    userTurnCount: 5,
    takeoutAxes: {
      value: 1.8,
      portion: -0.4,
      culturalAuthenticity: 0.72,
      discoveryVsComfort: 0.6,
      speed: 0.85,
      tastyHealthy: 0.9,
    },
  });
  assert.equal(sanitized.takeoutAxes?.value, 1);
  assert.equal(sanitized.takeoutAxes?.portion, 0);
  assert.equal(sanitized.takeoutAxes?.tastyHealthy, 0.9);
});
