package com.pocketchef.demo

import com.pocketchef.demo.data.ChefPromptInterpreter
import com.pocketchef.demo.data.DemoScenarios
import com.pocketchef.demo.domain.engine.AllergenFirewall
import com.pocketchef.demo.domain.engine.BayesianIntentEngine
import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.ContextWindow
import com.pocketchef.demo.domain.model.IntentAxis
import com.pocketchef.demo.domain.model.ParsedChefIntent
import com.pocketchef.demo.domain.model.SignalEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BayesianIntentEngineTest {

    @Test
    fun `three beat cold start raises confidence above 75 percent and diverges accurately`() {
        val initial = DemoScenarios.blankColdStart().intentState

        // Family planner path
        val mom1 = BayesianIntentEngine.applySignal(initial, SignalEvent.OnboardingSituation(setOf("feed_family", "cut_waste")))
        val mom2 = BayesianIntentEngine.applySignal(mom1, SignalEvent.OnboardingRhythm(householdSize = 4, hasKids = true, cookToDineRatio = 0.85f, allergens = setOf(Allergen.PEANUT)))
        val mom3 = BayesianIntentEngine.applySignal(mom2, SignalEvent.OnboardingGuardrail(weeklyBudgetCents = 24000, fridgeSeeded = true, favoriteSpotSeeded = false))

        assertTrue("Expected confidence >= 0.75, got ${mom3.confidence}", mom3.confidence >= 0.75f)
        assertTrue(mom3.baseline.homeCooking > 0.75f)
        assertTrue(mom3.baseline.householdCoordination > 0.75f)
        assertTrue(mom3.baseline.planningHorizon > 0.68f)

        // Going-out social diner path
        val diner1 = BayesianIntentEngine.applySignal(initial, SignalEvent.OnboardingSituation(setOf("going_out_budget", "decide_tonight")))
        val diner2 = BayesianIntentEngine.applySignal(diner1, SignalEvent.OnboardingRhythm(householdSize = 1, hasKids = false, cookToDineRatio = 0.20f, allergens = emptySet()))
        val diner3 = BayesianIntentEngine.applySignal(diner2, SignalEvent.OnboardingGuardrail(weeklyBudgetCents = 22000, fridgeSeeded = false, favoriteSpotSeeded = true))

        assertTrue("Expected confidence >= 0.75, got ${diner3.confidence}", diner3.confidence >= 0.75f)
        assertTrue(diner3.baseline.socialDining > 0.75f)
        assertTrue(diner3.baseline.planningHorizon < 0.45f)
        assertTrue(diner3.baseline.householdCoordination < 0.30f)
    }

    @Test
    fun `acute session prompt spikes effective intent without corrupting baseline`() {
        val maya = DemoScenarios.mayaHouseholdMom().intentState
        val baselineCookBefore = maya.baseline.homeCooking

        val afterTacoPrompt = BayesianIntentEngine.applySignal(
            state = maya,
            signal = SignalEvent.ChefPromptSubmitted("Tacos tonight with 4 friends", ParsedChefIntent.TACOS_WITH_FRIENDS),
        )
        val effective = BayesianIntentEngine.effectiveIntent(afterTacoPrompt)

        assertTrue("Effective socialDining should jump via session overlay", effective.socialDining > 0.60f)
        assertTrue(
            "Baseline homeCooking must remain durable (> 0.78), was ${afterTacoPrompt.baseline.homeCooking}",
            afterTacoPrompt.baseline.homeCooking > 0.78f && kotlin.math.abs(afterTacoPrompt.baseline.homeCooking - baselineCookBefore) < 0.08f,
        )
        assertTrue(afterTacoPrompt.provenance.first().affectsSessionOnly)
    }

    @Test
    fun `undo provenance cleanly restores previous baseline and confidence`() {
        val devon = DemoScenarios.devonUrbanDiner().intentState
        val after = BayesianIntentEngine.applySignal(
            devon,
            SignalEvent.BudgetTargetAdjusted(15000),
        )
        val entryId = after.provenance.first().id
        val reverted = BayesianIntentEngine.undoProvenance(after, entryId)

        assertEquals(devon.baseline.get(IntentAxis.BUDGET_SENSITIVITY), reverted.baseline.get(IntentAxis.BUDGET_SENSITIVITY), 0.001f)
        assertEquals(devon.confidence, reverted.confidence, 0.001f)
    }

    @Test
    fun `context clock shifts effective vector without mutating baseline`() {
        val couple = DemoScenarios.hybridCouple().intentState
        val friday = BayesianIntentEngine.applySignal(couple, SignalEvent.ContextClockChanged(ContextWindow.FRIDAY_NIGHT_OUT))

        assertEquals(couple.baseline, friday.baseline)
        val effOrig = BayesianIntentEngine.effectiveIntent(couple)
        val effFri = BayesianIntentEngine.effectiveIntent(friday)
        assertTrue(effFri.socialDining > effOrig.socialDining)
        assertTrue(effFri.planningHorizon < effOrig.planningHorizon)
    }

    @Test
    fun `allergen firewall deterministically blocks peanut recipes and venues`() {
        val recipes = DemoScenarios.sharedRecipes()
        val venues = DemoScenarios.sharedVenues()

        val safeRecipes = AllergenFirewall.filterSafeRecipes(recipes, setOf(Allergen.PEANUT))
        val safeVenues = AllergenFirewall.filterSafeVenues(venues, setOf(Allergen.PEANUT))

        assertFalse(safeRecipes.any { Allergen.PEANUT in it.allergens })
        assertFalse(safeVenues.any { Allergen.PEANUT in it.allergens })
        assertEquals(ParsedChefIntent.TACOS_WITH_FRIENDS, ChefPromptInterpreter.interpret("Lively tacos <$35/pp"))
    }
}
