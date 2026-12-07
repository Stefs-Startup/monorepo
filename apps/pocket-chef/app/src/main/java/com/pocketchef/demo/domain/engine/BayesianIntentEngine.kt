package com.pocketchef.demo.domain.engine

import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.ContextWindow
import com.pocketchef.demo.domain.model.DiffType
import com.pocketchef.demo.domain.model.DiningVenue
import com.pocketchef.demo.domain.model.IntentAxis
import com.pocketchef.demo.domain.model.IntentProvenanceEntry
import com.pocketchef.demo.domain.model.IntentState
import com.pocketchef.demo.domain.model.IntentVector
import com.pocketchef.demo.domain.model.MealMode
import com.pocketchef.demo.domain.model.ParsedChefIntent
import com.pocketchef.demo.domain.model.RecipeCandidate
import com.pocketchef.demo.domain.model.SignalEvent
import com.pocketchef.demo.domain.model.SignalSource
import com.pocketchef.demo.domain.model.VetoReason
import kotlin.math.abs

object AllergenFirewall {
    fun filterSafeRecipes(
        recipes: List<RecipeCandidate>,
        hardAllergens: Set<Allergen>,
    ): List<RecipeCandidate> {
        if (hardAllergens.isEmpty()) return recipes
        return recipes.filter { recipe -> recipe.allergens.none { it in hardAllergens } }
    }

    fun filterSafeVenues(
        venues: List<DiningVenue>,
        hardAllergens: Set<Allergen>,
    ): List<DiningVenue> {
        val active = venues.filterNot { it.vetoed }
        if (hardAllergens.isEmpty()) return active
        return active.filter { venue -> venue.allergens.none { it in hardAllergens } }
    }
}

object BayesianIntentEngine {

    fun contextModifiers(window: ContextWindow): IntentVector = when (window) {
        ContextWindow.SUNDAY_PREP -> IntentVector(
            homeCooking = 0.14f,
            socialDining = -0.10f,
            budgetSensitivity = 0.04f,
            householdCoordination = 0.10f,
            wasteUrgency = 0.08f,
            planningHorizon = 0.20f,
        )
        ContextWindow.WEDNESDAY_RUSH -> IntentVector(
            homeCooking = 0.08f,
            socialDining = -0.06f,
            budgetSensitivity = 0.04f,
            householdCoordination = 0.08f,
            wasteUrgency = 0.12f,
            planningHorizon = -0.16f,
        )
        ContextWindow.FRIDAY_NIGHT_OUT -> IntentVector(
            homeCooking = -0.18f,
            socialDining = 0.26f,
            budgetSensitivity = 0.08f,
            householdCoordination = -0.06f,
            wasteUrgency = -0.10f,
            planningHorizon = -0.22f,
        )
        ContextWindow.SATURDAY_RECOVERY -> IntentVector(
            homeCooking = 0.12f,
            socialDining = 0.04f,
            budgetSensitivity = 0.22f,
            householdCoordination = 0.04f,
            wasteUrgency = 0.08f,
            planningHorizon = 0.10f,
        )
    }

    fun effectiveIntent(state: IntentState): IntentVector {
        val overlayed = if (state.sessionOverlay != null && state.sessionOverlayWeight > 0f) {
            state.baseline.blend(state.sessionOverlay, state.sessionOverlayWeight)
        } else {
            state.baseline
        }
        return overlayed.addWeighted(contextModifiers(state.contextWindow), 1f)
    }

    fun applySignal(
        state: IntentState,
        signal: SignalEvent,
        timestampLabel: String = "Just now",
    ): IntentState {
        if (signal is SignalEvent.ContextClockChanged) {
            val entry = IntentProvenanceEntry(
                id = "prov_${state.provenance.size + 1}",
                timestampLabel = timestampLabel,
                source = SignalSource.CONTEXT_CLOCK,
                summary = "Context clock -> ${signal.window.clockLabel} (${signal.window.titleLabel})",
                deltas = emptyMap(),
                previousBaseline = state.baseline,
                previousConfidence = state.confidence,
                affectsSessionOnly = true,
            )
            return state.copy(
                contextWindow = signal.window,
                provenance = (listOf(entry) + state.provenance).take(25),
            )
        }

        val prev = state.baseline
        var nextBaseline = prev
        var nextSession = state.sessionOverlay
        var nextSessionWeight = (state.sessionOverlayWeight * 0.85f).let { if (it < 0.08f) 0f else it }
        var nextConfidence = state.confidence
        var source = SignalSource.DIRECT_UI_EDIT
        var summary = ""
        var sessionOnly = false

        when (signal) {
            is SignalEvent.OnboardingSituation -> {
                source = SignalSource.ONBOARDING_BEAT
                val goals = signal.goals
                var target = prev
                if ("feed_family" in goals) {
                    target = target.copy(homeCooking = 0.88f, householdCoordination = 0.90f, planningHorizon = 0.84f)
                }
                if ("cut_waste" in goals) {
                    target = target.copy(wasteUrgency = 0.88f, homeCooking = maxOf(target.homeCooking, 0.72f))
                }
                if ("going_out_budget" in goals) {
                    target = target.copy(socialDining = 0.86f, budgetSensitivity = 0.85f, planningHorizon = 0.30f)
                }
                if ("decide_tonight" in goals) {
                    target = target.copy(socialDining = maxOf(target.socialDining, 0.72f), planningHorizon = 0.24f)
                }
                if ("quick_weeknights" in goals) {
                    target = target.copy(homeCooking = maxOf(target.homeCooking, 0.78f), planningHorizon = 0.55f)
                }
                nextBaseline = prev.blend(target, 0.60f)
                nextConfidence = (prevConfidenceClamp(state.confidence) + 0.24f).coerceAtMost(0.96f)
                summary = "Situation goals: ${goals.joinToString(", ").ifEmpty { "general" }}"
            }

            is SignalEvent.OnboardingRhythm -> {
                source = SignalSource.ONBOARDING_BEAT
                val ratio = signal.cookToDineRatio.coerceIn(0f, 1f)
                val householdScore = when {
                    signal.hasKids -> 0.92f
                    signal.householdSize >= 3 -> 0.76f
                    signal.householdSize == 2 -> 0.48f
                    else -> 0.14f
                }
                val target = IntentVector(
                    homeCooking = (0.15f + ratio * 0.75f).coerceIn(0f, 1f),
                    socialDining = (0.90f - ratio * 0.70f).coerceIn(0f, 1f),
                    budgetSensitivity = prev.budgetSensitivity,
                    householdCoordination = householdScore,
                    wasteUrgency = (0.20f + ratio * 0.50f).coerceIn(0f, 1f),
                    planningHorizon = (0.20f + ratio * 0.65f).coerceIn(0f, 1f),
                )
                nextBaseline = prev.blend(target, 0.65f)
                nextConfidence = (state.confidence + 0.26f).coerceAtMost(0.96f)
                summary = "Household=${signal.householdSize}${if (signal.hasKids) " w/ kids" else ""}, cook/dine=${(ratio * 100).toInt()}%"
            }

            is SignalEvent.OnboardingGuardrail -> {
                source = SignalSource.ONBOARDING_BEAT
                val budgetScore = when (val b = signal.weeklyBudgetCents) {
                    null -> 0.35f
                    in 0..18000 -> 0.88f
                    in 18001..26000 -> 0.76f
                    else -> 0.56f
                }
                val target = prev.copy(
                    budgetSensitivity = budgetScore,
                    wasteUrgency = if (signal.fridgeSeeded) maxOf(prev.wasteUrgency, 0.82f) else prev.wasteUrgency,
                    socialDining = if (signal.favoriteSpotSeeded) maxOf(prev.socialDining, 0.84f) else prev.socialDining,
                )
                nextBaseline = prev.blend(target, 0.55f)
                nextConfidence = (state.confidence + 0.20f).coerceAtMost(0.96f)
                val budgetText = signal.weeklyBudgetCents?.let { "\$${it / 100}/wk" } ?: "flexible"
                summary = "Guardrail: $budgetText, fridge=${signal.fridgeSeeded}, spots=${signal.favoriteSpotSeeded}"
            }

            is SignalEvent.GroceryChecked -> {
                val target = prev.copy(
                    homeCooking = (prev.homeCooking + 0.08f).coerceAtMost(1f),
                    planningHorizon = (prev.planningHorizon + 0.06f).coerceAtMost(1f),
                )
                nextBaseline = prev.blend(target, 0.16f)
                nextConfidence = (state.confidence + 0.02f).coerceAtMost(0.98f)
                summary = if (signal.checked) "Checked grocery item" else "Unchecked grocery item"
            }

            is SignalEvent.MealSwapped -> {
                val isHome = signal.newMode == MealMode.COOK || signal.newMode == MealMode.LEFTOVERS || signal.newMode == MealMode.ASSEMBLY
                val target = if (isHome) {
                    prev.copy(
                        homeCooking = (prev.homeCooking + 0.15f).coerceAtMost(1f),
                        wasteUrgency = (prev.wasteUrgency + 0.10f).coerceAtMost(1f),
                    )
                } else {
                    prev.copy(
                        socialDining = (prev.socialDining + 0.18f).coerceAtMost(1f),
                        planningHorizon = (prev.planningHorizon - 0.12f).coerceAtLeast(0f),
                    )
                }
                nextBaseline = prev.blend(target, 0.22f)
                nextConfidence = (state.confidence + 0.03f).coerceAtMost(0.98f)
                summary = "Swapped ${signal.slotId} -> ${signal.newTitle} (${signal.newMode.label})"
            }

            is SignalEvent.VenueVetoed -> {
                val target = when (signal.reason) {
                    VetoReason.TOO_PRICEY -> prev.copy(budgetSensitivity = 0.96f, homeCooking = (prev.homeCooking + 0.10f).coerceAtMost(1f))
                    VetoReason.TOO_NOISY -> prev.copy(socialDining = (prev.socialDining - 0.05f).coerceAtLeast(0.10f))
                    VetoReason.NOT_IN_MOOD -> prev.copy(homeCooking = (prev.homeCooking + 0.12f).coerceAtMost(1f))
                    VetoReason.TOO_FAR -> prev.copy(planningHorizon = (prev.planningHorizon - 0.06f).coerceAtLeast(0f))
                }
                nextBaseline = prev.blend(target, 0.26f)
                if (signal.reason == VetoReason.NOT_IN_MOOD) {
                    nextSession = (nextSession ?: prev).copy(homeCooking = 0.80f, socialDining = 0.35f)
                    nextSessionWeight = 0.45f
                }
                nextConfidence = (state.confidence + 0.03f).coerceAtMost(0.98f)
                summary = "Vetoed venue (${signal.reason.label})"
            }

            is SignalEvent.PantryItemUsed -> {
                val target = prev.copy(
                    wasteUrgency = 0.90f,
                    homeCooking = (prev.homeCooking + 0.06f).coerceAtMost(1f),
                )
                nextBaseline = prev.blend(target, 0.20f)
                nextConfidence = (state.confidence + 0.02f).coerceAtMost(0.98f)
                summary = "Used expiring pantry item"
            }

            is SignalEvent.BudgetTargetAdjusted -> {
                val sensitivity = when {
                    signal.newWeeklyTargetCents <= 18000 -> 0.92f
                    signal.newWeeklyTargetCents <= 24000 -> 0.78f
                    signal.newWeeklyTargetCents <= 30000 -> 0.62f
                    else -> 0.40f
                }
                nextBaseline = prev.blend(prev.copy(budgetSensitivity = sensitivity), 0.35f)
                nextConfidence = (state.confidence + 0.03f).coerceAtMost(0.98f)
                summary = "Adjusted weekly budget -> \$${signal.newWeeklyTargetCents / 100}/wk"
            }

            is SignalEvent.ChefPromptSubmitted -> {
                source = SignalSource.CHEF_PROMPT
                when (signal.parsedAction) {
                    ParsedChefIntent.OVERSPENT_DINING, ParsedChefIntent.BUDGET_TIGHTEN -> {
                        val budgetPush = prev.copy(
                            budgetSensitivity = 0.94f,
                            homeCooking = (prev.homeCooking + 0.25f).coerceAtMost(0.95f),
                            planningHorizon = (prev.planningHorizon + 0.12f).coerceAtMost(0.92f),
                        )
                        nextBaseline = prev.blend(budgetPush, 0.22f)
                        nextSession = budgetPush
                        nextSessionWeight = 0.60f
                        summary = "Chef budget recovery: '${signal.rawPrompt}'"
                    }

                    ParsedChefIntent.KIDS_REFUSED_QUICK_PIVOT -> {
                        sessionOnly = true
                        nextBaseline = prev.blend(prev.copy(homeCooking = 0.90f, householdCoordination = 0.94f), 0.08f)
                        nextSession = prev.copy(
                            homeCooking = 0.92f,
                            householdCoordination = 0.95f,
                            wasteUrgency = 0.85f,
                            planningHorizon = 0.20f,
                            socialDining = 0.15f,
                        )
                        nextSessionWeight = 0.70f
                        summary = "Acute session pivot: '${signal.rawPrompt}'"
                    }

                    ParsedChefIntent.TACOS_WITH_FRIENDS -> {
                        sessionOnly = true
                        nextBaseline = prev.blend(prev.copy(socialDining = (prev.socialDining + 0.15f).coerceAtMost(0.95f)), 0.08f)
                        nextSession = IntentVector(
                            homeCooking = 0.20f,
                            socialDining = 0.96f,
                            budgetSensitivity = maxOf(prev.budgetSensitivity, 0.78f),
                            householdCoordination = 0.25f,
                            wasteUrgency = 0.15f,
                            planningHorizon = 0.15f,
                        )
                        nextSessionWeight = 0.72f
                        summary = "Night-out session overlay: '${signal.rawPrompt}'"
                    }

                    ParsedChefIntent.HEALTHY_FRIDGE_RESCUE -> {
                        nextBaseline = prev.blend(prev.copy(wasteUrgency = 0.92f, homeCooking = 0.86f), 0.18f)
                        nextSession = prev.copy(wasteUrgency = 0.96f, homeCooking = 0.90f)
                        nextSessionWeight = 0.55f
                        summary = "Fridge rescue intent: '${signal.rawPrompt}'"
                    }

                    ParsedChefIntent.OPEN_RECEIPT_DIFF -> {
                        source = SignalSource.VISION_RECEIPT_DIFF
                        nextBaseline = prev.blend(prev.copy(budgetSensitivity = (prev.budgetSensitivity + 0.12f).coerceAtMost(0.96f)), 0.15f)
                        summary = "Opened receipt OCR diff review"
                    }

                    ParsedChefIntent.OPEN_FRIDGE_DIFF -> {
                        source = SignalSource.VISION_RECEIPT_DIFF
                        nextBaseline = prev.blend(prev.copy(wasteUrgency = (prev.wasteUrgency + 0.14f).coerceAtMost(0.96f)), 0.15f)
                        summary = "Opened fridge vision scan diff"
                    }

                    ParsedChefIntent.GENERAL_REBALANCE -> {
                        nextBaseline = prev.blend(prev.copy(planningHorizon = 0.72f), 0.14f)
                        summary = "Chef plan rebalance: '${signal.rawPrompt}'"
                    }
                }
                nextConfidence = (state.confidence + 0.04f).coerceAtMost(0.98f)
            }

            is SignalEvent.DiffCommitted -> {
                source = SignalSource.VISION_RECEIPT_DIFF
                val target = when (signal.diffType) {
                    DiffType.FRIDGE_SCAN -> prev.copy(wasteUrgency = (prev.wasteUrgency + 0.16f).coerceAtMost(0.96f), homeCooking = (prev.homeCooking + 0.08f).coerceAtMost(0.95f))
                    DiffType.RECEIPT_OCR -> prev.copy(budgetSensitivity = (prev.budgetSensitivity + 0.16f).coerceAtMost(0.96f))
                    DiffType.PLAN_REBALANCE -> prev.copy(homeCooking = (prev.homeCooking + 0.12f).coerceAtMost(0.95f), budgetSensitivity = (prev.budgetSensitivity + 0.10f).coerceAtMost(0.95f))
                }
                nextBaseline = prev.blend(target, 0.25f)
                nextConfidence = (state.confidence + 0.05f).coerceAtMost(0.98f)
                summary = "Committed ${signal.diffType.name.lowercase()} (${signal.selectedIds.size} items)"
            }

            is SignalEvent.ContextClockChanged -> Unit
        }

        val deltas = IntentAxis.entries.associateWith { axis ->
            nextBaseline.get(axis) - prev.get(axis)
        }.filterValues { abs(it) >= 0.005f }

        val entry = IntentProvenanceEntry(
            id = "prov_${state.provenance.size + 1}",
            timestampLabel = timestampLabel,
            source = source,
            summary = summary,
            deltas = deltas,
            previousBaseline = prev,
            previousConfidence = state.confidence,
            affectsSessionOnly = sessionOnly,
        )

        return state.copy(
            baseline = nextBaseline.clamped(),
            sessionOverlay = nextSession?.clamped(),
            sessionOverlayWeight = nextSessionWeight,
            confidence = nextConfidence.coerceIn(0f, 1f),
            provenance = (listOf(entry) + state.provenance).take(25),
        )
    }

    fun undoProvenance(state: IntentState, entryId: String): IntentState {
        val target = state.provenance.firstOrNull { it.id == entryId } ?: return state
        return state.copy(
            baseline = target.previousBaseline,
            sessionOverlay = null,
            sessionOverlayWeight = 0f,
            confidence = target.previousConfidence,
            provenance = state.provenance.filterNot { it.id == entryId },
        )
    }

    private fun prevConfidenceClamp(value: Float): Float = value.coerceIn(0f, 1f)
}
