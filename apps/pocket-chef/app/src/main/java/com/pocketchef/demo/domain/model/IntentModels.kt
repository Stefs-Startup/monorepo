package com.pocketchef.demo.domain.model

import kotlinx.serialization.Serializable

enum class IntentAxis(
    val shortLabel: String,
    val description: String,
) {
    HOME_COOKING("Cook", "Preference for prepping and cooking meals at home"),
    SOCIAL_DINING("Dine Out", "Preference for restaurants, going out, and social spots"),
    BUDGET_SENSITIVITY("Budget", "Urgency around weekly food spend caps and trade-offs"),
    HOUSEHOLD_COORDINATION("Household", "Multi-person planning, kid constraints, and shared lists"),
    WASTE_URGENCY("Zero Waste", "Drive to rescue expiring fridge items before spoilage"),
    PLANNING_HORIZON("Horizon", "Multi-day calendar planning vs. spontaneous tonight decisions"),
}

@Serializable
data class IntentVector(
    val homeCooking: Float = 0.50f,
    val socialDining: Float = 0.50f,
    val budgetSensitivity: Float = 0.50f,
    val householdCoordination: Float = 0.30f,
    val wasteUrgency: Float = 0.30f,
    val planningHorizon: Float = 0.50f,
) {
    fun clamped(): IntentVector = IntentVector(
        homeCooking = homeCooking.coerceIn(0f, 1f),
        socialDining = socialDining.coerceIn(0f, 1f),
        budgetSensitivity = budgetSensitivity.coerceIn(0f, 1f),
        householdCoordination = householdCoordination.coerceIn(0f, 1f),
        wasteUrgency = wasteUrgency.coerceIn(0f, 1f),
        planningHorizon = planningHorizon.coerceIn(0f, 1f),
    )

    fun get(axis: IntentAxis): Float = when (axis) {
        IntentAxis.HOME_COOKING -> homeCooking
        IntentAxis.SOCIAL_DINING -> socialDining
        IntentAxis.BUDGET_SENSITIVITY -> budgetSensitivity
        IntentAxis.HOUSEHOLD_COORDINATION -> householdCoordination
        IntentAxis.WASTE_URGENCY -> wasteUrgency
        IntentAxis.PLANNING_HORIZON -> planningHorizon
    }

    fun blend(target: IntentVector, weight: Float): IntentVector {
        val w = weight.coerceIn(0f, 1f)
        val inv = 1f - w
        return IntentVector(
            homeCooking = homeCooking * inv + target.homeCooking * w,
            socialDining = socialDining * inv + target.socialDining * w,
            budgetSensitivity = budgetSensitivity * inv + target.budgetSensitivity * w,
            householdCoordination = householdCoordination * inv + target.householdCoordination * w,
            wasteUrgency = wasteUrgency * inv + target.wasteUrgency * w,
            planningHorizon = planningHorizon * inv + target.planningHorizon * w,
        ).clamped()
    }

    fun addWeighted(delta: IntentVector, weight: Float): IntentVector = IntentVector(
        homeCooking = homeCooking + delta.homeCooking * weight,
        socialDining = socialDining + delta.socialDining * weight,
        budgetSensitivity = budgetSensitivity + delta.budgetSensitivity * weight,
        householdCoordination = householdCoordination + delta.householdCoordination * weight,
        wasteUrgency = wasteUrgency + delta.wasteUrgency * weight,
        planningHorizon = planningHorizon + delta.planningHorizon * weight,
    ).clamped()

    fun toAxisMap(): Map<IntentAxis, Float> = mapOf(
        IntentAxis.HOME_COOKING to homeCooking,
        IntentAxis.SOCIAL_DINING to socialDining,
        IntentAxis.BUDGET_SENSITIVITY to budgetSensitivity,
        IntentAxis.HOUSEHOLD_COORDINATION to householdCoordination,
        IntentAxis.WASTE_URGENCY to wasteUrgency,
        IntentAxis.PLANNING_HORIZON to planningHorizon,
    )
}

enum class ContextWindow(
    val clockLabel: String,
    val titleLabel: String,
) {
    SUNDAY_PREP("Sun 4:00 PM", "Weekly Prep"),
    WEDNESDAY_RUSH("Wed 5:15 PM", "Weeknight Rush"),
    FRIDAY_NIGHT_OUT("Fri 6:45 PM", "Night Out"),
    SATURDAY_RECOVERY("Sat 10:30 AM", "Spend Recovery"),
}

enum class SignalSource(val label: String) {
    ONBOARDING_BEAT("Onboarding"),
    DIRECT_UI_EDIT("Direct Tap"),
    CHEF_PROMPT("Chef Prompt"),
    CONTEXT_CLOCK("Time Context"),
    VISION_RECEIPT_DIFF("Vision Diff"),
}

enum class VetoReason(val label: String) {
    TOO_PRICEY("Too pricey"),
    TOO_NOISY("Too noisy"),
    NOT_IN_MOOD("Not in mood"),
    TOO_FAR("Too far"),
}

enum class ParsedChefIntent {
    OVERSPENT_DINING,
    KIDS_REFUSED_QUICK_PIVOT,
    TACOS_WITH_FRIENDS,
    HEALTHY_FRIDGE_RESCUE,
    BUDGET_TIGHTEN,
    OPEN_RECEIPT_DIFF,
    OPEN_FRIDGE_DIFF,
    GENERAL_REBALANCE,
}

sealed interface SignalEvent {
    data class OnboardingSituation(val goals: Set<String>) : SignalEvent
    data class OnboardingRhythm(
        val householdSize: Int,
        val hasKids: Boolean,
        val cookToDineRatio: Float, // 0f = mostly eat out, 1f = mostly cook at home
        val allergens: Set<Allergen>,
    ) : SignalEvent

    data class OnboardingGuardrail(
        val weeklyBudgetCents: Int?,
        val fridgeSeeded: Boolean,
        val favoriteSpotSeeded: Boolean,
    ) : SignalEvent

    data class GroceryChecked(val itemId: String, val checked: Boolean) : SignalEvent
    data class MealSwapped(
        val slotId: String,
        val newTitle: String,
        val newMode: MealMode,
        val estimatedCostCents: Int,
    ) : SignalEvent

    data class VenueVetoed(val venueId: String, val reason: VetoReason) : SignalEvent
    data class PantryItemUsed(val itemId: String) : SignalEvent
    data class BudgetTargetAdjusted(val newWeeklyTargetCents: Int) : SignalEvent
    data class ChefPromptSubmitted(
        val rawPrompt: String,
        val parsedAction: ParsedChefIntent,
    ) : SignalEvent

    data class ContextClockChanged(val window: ContextWindow) : SignalEvent
    data class DiffCommitted(val diffType: DiffType, val selectedIds: Set<String>) : SignalEvent
}

data class IntentProvenanceEntry(
    val id: String,
    val timestampLabel: String,
    val source: SignalSource,
    val summary: String,
    val deltas: Map<IntentAxis, Float>,
    val previousBaseline: IntentVector,
    val previousConfidence: Float,
    val affectsSessionOnly: Boolean,
)

data class IntentState(
    val baseline: IntentVector = IntentVector(),
    val sessionOverlay: IntentVector? = null,
    val sessionOverlayWeight: Float = 0f,
    val contextWindow: ContextWindow = ContextWindow.SUNDAY_PREP,
    val confidence: Float = 0.15f,
    val provenance: List<IntentProvenanceEntry> = emptyList(),
)
