package com.pocketchef.demo.domain.model

/**
 * RFC-0006 Trust-Ramped Habit Mirror stages.
 * Scales progressively so premature critique never feels preachy.
 */
enum class TrustStage(val label: String) {
    LISTENING_AND_WARMTH("Listening & Warmth"),
    CURIOUS_REFLECTION("Curious Reflection"),
    IDEAL_FLOW_PARTNERSHIP("Ideal Flow Partnership");

    companion object {
        fun fromTurnCount(userTurnCount: Int): TrustStage = when {
            userTurnCount <= 3 -> LISTENING_AND_WARMTH
            userTurnCount <= 10 -> CURIOUS_REFLECTION
            else -> IDEAL_FLOW_PARTNERSHIP
        }
    }
}

/**
 * 1-tap in-decision rejection reasons (RFC-0006 Layer 2).
 */
enum class TakeoutRejectionReason(val chipLabel: String) {
    TOO_HEAVY_TONIGHT("Too heavy tonight"),
    TOO_FAR("Too far"),
    NOT_IN_MOOD("Not in the mood"),
}

/**
 * 2-second post-meal micro-check outcomes (RFC-0006 Layer 3).
 */
enum class MicroCheckOutcome(val chipLabel: String) {
    HIT_THE_SPOT("Hit the Spot"),
    GREAT_VALUE("Great Value"),
    TOO_HEAVY("Too Heavy"),
    ADD_TO_ROTATION("Add to Rotation"),
    NEVER_AGAIN("Never Again"),
}

/**
 * Multi-Axis Ideal Takeout Model (RFC-0006 Section 2).
 * Each axis is normalized to [0.0, 1.0].
 */
data class TakeoutAxes(
    val value: Double = 0.5,
    val portion: Double = 0.5,
    val culturalAuthenticity: Double = 0.5,
    val discoveryVsComfort: Double = 0.5,
    val speed: Double = 0.5,
    val tastyHealthy: Double = 0.5,
) {
    fun applyRejectionReason(reason: TakeoutRejectionReason): TakeoutAxes = when (reason) {
        TakeoutRejectionReason.TOO_HEAVY_TONIGHT -> copy(
            tastyHealthy = (tastyHealthy + 0.15).coerceAtMost(1.0),
            portion = (portion - 0.10).coerceAtLeast(0.0),
        )
        TakeoutRejectionReason.TOO_FAR -> copy(
            speed = (speed + 0.15).coerceAtMost(1.0),
        )
        TakeoutRejectionReason.NOT_IN_MOOD -> copy(
            discoveryVsComfort = (discoveryVsComfort + 0.10).coerceAtMost(1.0),
        )
    }

    fun applyMicroCheck(outcome: MicroCheckOutcome): TakeoutAxes = when (outcome) {
        MicroCheckOutcome.HIT_THE_SPOT -> copy(
            culturalAuthenticity = (culturalAuthenticity + 0.08).coerceAtMost(1.0),
        )
        MicroCheckOutcome.GREAT_VALUE -> copy(
            value = (value + 0.15).coerceAtMost(1.0),
        )
        MicroCheckOutcome.TOO_HEAVY -> copy(
            tastyHealthy = (tastyHealthy + 0.18).coerceAtMost(1.0),
            portion = (portion - 0.12).coerceAtLeast(0.0),
        )
        MicroCheckOutcome.ADD_TO_ROTATION -> copy(
            discoveryVsComfort = (discoveryVsComfort - 0.08).coerceAtLeast(0.0),
        )
        MicroCheckOutcome.NEVER_AGAIN -> copy(
            discoveryVsComfort = (discoveryVsComfort + 0.12).coerceAtMost(1.0),
        )
    }

    fun topPriorities(limit: Int = 2): List<String> {
        val ranked = listOf(
            "Value" to value,
            "Portion" to portion,
            "Cultural" to culturalAuthenticity,
            "Discovery" to discoveryVsComfort,
            "Fast" to speed,
            "Tasty-Healthy" to tastyHealthy,
        ).sortedByDescending { it.second }
        return ranked.take(limit).map { it.first }
    }
}

data class HabitMirrorInsight(
    val stage: TrustStage,
    val observation: String,
    val suggestedAlternative: String,
)

/**
 * Generates a trust-ramped Habit Mirror insight.
 * Returns null in Stage 1 (Listening & Warmth) so the Chef never feels preachy early on.
 */
fun buildHabitMirrorInsight(
    stage: TrustStage,
    axes: TakeoutAxes,
    recentVetoCount: Int,
): HabitMirrorInsight? = when (stage) {
    TrustStage.LISTENING_AND_WARMTH -> null
    TrustStage.CURIOUS_REFLECTION -> HabitMirrorInsight(
        stage = stage,
        observation = if (axes.tastyHealthy >= 0.65) {
            "You've been leaning away from heavy late-night pickups."
        } else {
            "You've been sticking close to familiar comfort spots lately."
        },
        suggestedAlternative = if (axes.tastyHealthy >= 0.65) {
            "Want something fast, crisp, and bright instead?"
        } else {
            "Want 1 calibrated surprise alongside your usual rotation?"
        },
    )
    TrustStage.IDEAL_FLOW_PARTNERSHIP -> HabitMirrorInsight(
        stage = stage,
        observation = "Weekly flow check (${recentVetoCount} recent skips): balancing ${axes.topPriorities(2).joinToString(" + ")}.",
        suggestedAlternative = "Let's lock in a high-value, tasty-healthy default before autopilot kicks in.",
    )
}
