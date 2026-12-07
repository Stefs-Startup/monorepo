package com.pocketchef.demo

import com.pocketchef.demo.data.DemoScenarios
import com.pocketchef.demo.domain.engine.A2UiSurfaceCompiler
import com.pocketchef.demo.domain.engine.BayesianIntentEngine
import com.pocketchef.demo.domain.model.A2UiPrimitiveType
import com.pocketchef.demo.domain.model.SignalEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class A2UiSurfaceCompilerTest {

    @Test
    fun `same compiler produces distinct family vs social surfaces with zero persona branches`() {
        val maya = DemoScenarios.mayaHouseholdMom()
        val devon = DemoScenarios.devonUrbanDiner()

        val mayaRes = A2UiSurfaceCompiler.compile(null, maya.intentState, maya.graph, emptySet(), autoMorphEnabled = false)
        val devonRes = A2UiSurfaceCompiler.compile(null, devon.intentState, devon.graph, emptySet(), autoMorphEnabled = false)

        val mayaTypes = mayaRes.workspace.nodes.map { it.type }.toSet()
        val devonTypes = devonRes.workspace.nodes.map { it.type }.toSet()

        assertTrue(A2UiPrimitiveType.WEEK_TIMELINE_STRIP.wireId in mayaTypes)
        assertTrue(A2UiPrimitiveType.SMART_CHECKLIST.wireId in mayaTypes)
        assertTrue(A2UiPrimitiveType.PANTRY_TICKER.wireId in mayaTypes)

        assertTrue(A2UiPrimitiveType.BUDGET_PULSE_GAUGE.wireId in devonTypes)
        assertTrue(A2UiPrimitiveType.DECISION_DECK.wireId in devonTypes)
        assertTrue(A2UiPrimitiveType.SPOT_MAP_CARD.wireId in devonTypes)

        assertTrue(mayaRes.workspace.attentionUsed <= 100)
        assertTrue(devonRes.workspace.attentionUsed <= 100)
    }

    @Test
    fun `checking grocery item emits updateDataModel without updateComponents churn`() {
        val maya = DemoScenarios.mayaHouseholdMom()
        val first = A2UiSurfaceCompiler.compile(null, maya.intentState, maya.graph, emptySet(), autoMorphEnabled = false)
        assertEquals("createSurface", first.wireEvents.first().messageType)

        val nextIntent = BayesianIntentEngine.applySignal(maya.intentState, SignalEvent.GroceryChecked("shop_gnocchi", true))
        val nextGraph = maya.graph.copy(
            shoppingList = maya.graph.shoppingList.map { if (it.itemId == "shop_gnocchi") it.copy(checked = true) else it },
        )
        val second = A2UiSurfaceCompiler.compile(first.workspace, nextIntent, nextGraph, emptySet(), autoMorphEnabled = false)

        assertEquals(1, second.wireEvents.size)
        assertEquals("updateDataModel", second.wireEvents.first().messageType)
        assertEquals(first.workspace.nodes.map { it.id }, second.workspace.nodes.map { it.id })
    }

    @Test
    fun `high dining spend surfaces cross-domain TradeoffNudgeBanner`() {
        val devon = DemoScenarios.devonUrbanDiner()
        val compiled = A2UiSurfaceCompiler.compile(null, devon.intentState, devon.graph, emptySet(), autoMorphEnabled = false)

        assertNotNull(compiled.workspace.activeNudge)
        assertEquals("COOK_RECOVERY", compiled.workspace.activeNudge?.actionType)
    }

    @Test
    fun `maya overspend emits calm BudgetPulseGauge proposal without disrupting home layout`() {
        val maya = DemoScenarios.mayaHouseholdMom()
        val initial = A2UiSurfaceCompiler.compile(null, maya.intentState, maya.graph, emptySet(), autoMorphEnabled = false)

        val nextIntent = BayesianIntentEngine.applySignal(
            maya.intentState,
            SignalEvent.ChefPromptSubmitted("Spent $118 out last night", com.pocketchef.demo.domain.model.ParsedChefIntent.OVERSPENT_DINING),
        )
        val overspentGraph = maya.graph.copy(
            budget = maya.graph.budget.copy(diningSpentCents = maya.graph.budget.diningSpentCents + 11800),
        )
        val after = A2UiSurfaceCompiler.compile(initial.workspace, nextIntent, overspentGraph, emptySet(), autoMorphEnabled = false)

        assertEquals(initial.workspace.nodes.map { it.type }, after.workspace.nodes.map { it.type })
        assertNotNull(after.workspace.pendingProposal)
        assertEquals(A2UiPrimitiveType.BUDGET_PULSE_GAUGE, after.workspace.pendingProposal?.primitive)
    }
}
