package com.pocketchef.demo

import com.pocketchef.demo.domain.engine.WorkspaceStabilityGuard
import com.pocketchef.demo.domain.model.A2UiComponentNode
import com.pocketchef.demo.domain.model.A2UiPrimitiveType
import com.pocketchef.demo.domain.model.PrimitiveRenderStatus
import com.pocketchef.demo.domain.model.PrimitiveScoreBreakdown
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkspaceStabilityGuardTest {

    private fun breakdown(p: A2UiPrimitiveType, score: Float): PrimitiveScoreBreakdown =
        PrimitiveScoreBreakdown(p, score, 0f, 0f, score, PrimitiveRenderStatus.HIDDEN, "test")

    private fun node(p: A2UiPrimitiveType, pinned: Boolean = false): A2UiComponentNode =
        A2UiComponentNode("node_${p.wireId}", p.wireId, p.boundPointer, pinned = pinned)

    @Test
    fun `pinned card cannot be evicted even by higher scoring challenger`() {
        val previous = listOf(
            node(A2UiPrimitiveType.WEEK_TIMELINE_STRIP, pinned = true),
            node(A2UiPrimitiveType.SMART_CHECKLIST),
            node(A2UiPrimitiveType.PANTRY_TICKER),
            node(A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER),
        )
        val scored = listOf(
            breakdown(A2UiPrimitiveType.DECISION_DECK, 0.99f),
            breakdown(A2UiPrimitiveType.SMART_CHECKLIST, 0.70f),
            breakdown(A2UiPrimitiveType.PANTRY_TICKER, 0.65f),
            breakdown(A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER, 0.68f),
            breakdown(A2UiPrimitiveType.WEEK_TIMELINE_STRIP, 0.25f), // very low score, but pinned!
        )

        val resolved = WorkspaceStabilityGuard.resolveLayout(
            previousNodes = previous,
            pinnedTypes = setOf(A2UiPrimitiveType.WEEK_TIMELINE_STRIP),
            scored = scored,
            autoMorphEnabled = true,
        )

        assertTrue(A2UiPrimitiveType.WEEK_TIMELINE_STRIP in resolved.selectedPrimitives)
        assertTrue(resolved.selectedPrimitives.size <= WorkspaceStabilityGuard.MAX_HOME_CARDS)
        assertTrue(resolved.attentionUsed <= WorkspaceStabilityGuard.MAX_ATTENTION_BUDGET)
    }

    @Test
    fun `hysteresis blocks churn when challenger lead is below 0_12`() {
        val previous = listOf(
            node(A2UiPrimitiveType.WEEK_TIMELINE_STRIP), // 28
            node(A2UiPrimitiveType.SMART_CHECKLIST),     // 30
            node(A2UiPrimitiveType.PANTRY_TICKER),       // 20
            node(A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER), // 18 => total 96
        )
        val scored = listOf(
            breakdown(A2UiPrimitiveType.BUDGET_PULSE_GAUGE, 0.76f), // lead only +0.06 over PANTRY_TICKER
            breakdown(A2UiPrimitiveType.WEEK_TIMELINE_STRIP, 0.85f),
            breakdown(A2UiPrimitiveType.SMART_CHECKLIST, 0.82f),
            breakdown(A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER, 0.78f),
            breakdown(A2UiPrimitiveType.PANTRY_TICKER, 0.70f),
        )

        val resolved = WorkspaceStabilityGuard.resolveLayout(
            previousNodes = previous,
            pinnedTypes = emptySet(),
            scored = scored,
            autoMorphEnabled = true,
        )

        assertTrue(A2UiPrimitiveType.PANTRY_TICKER in resolved.selectedPrimitives)
        assertTrue(A2UiPrimitiveType.BUDGET_PULSE_GAUGE !in resolved.selectedPrimitives)
        assertNull(resolved.pendingProposal)
    }

    @Test
    fun `calm mode emits LayoutProposal instead of silent home swap when hysteresis clears`() {
        val previous = listOf(
            node(A2UiPrimitiveType.WEEK_TIMELINE_STRIP),
            node(A2UiPrimitiveType.SMART_CHECKLIST),
            node(A2UiPrimitiveType.PANTRY_TICKER),
            node(A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER),
        )
        val scored = listOf(
            breakdown(A2UiPrimitiveType.BUDGET_PULSE_GAUGE, 0.94f), // +0.34 lead over PANTRY_TICKER
            breakdown(A2UiPrimitiveType.WEEK_TIMELINE_STRIP, 0.85f),
            breakdown(A2UiPrimitiveType.SMART_CHECKLIST, 0.82f),
            breakdown(A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER, 0.78f),
            breakdown(A2UiPrimitiveType.PANTRY_TICKER, 0.60f),
        )

        val resolved = WorkspaceStabilityGuard.resolveLayout(
            previousNodes = previous,
            pinnedTypes = emptySet(),
            scored = scored,
            autoMorphEnabled = false,
        )

        assertNotNull("Expected calm-mode proposal", resolved.pendingProposal)
        assertEquals(A2UiPrimitiveType.BUDGET_PULSE_GAUGE, resolved.pendingProposal?.primitive)
        assertTrue("Incumbent layout must stay stable until user accepts", A2UiPrimitiveType.PANTRY_TICKER in resolved.selectedPrimitives)
    }

    @Test
    fun `incumbent card positions remain fixed when score ripple stays below hysteresis`() {
        val previous = listOf(
            node(A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER),
            node(A2UiPrimitiveType.WEEK_TIMELINE_STRIP),
            node(A2UiPrimitiveType.SMART_CHECKLIST),
            node(A2UiPrimitiveType.PANTRY_TICKER),
        )
        // Pantry ticker scores slightly above SmartChecklist on ripple, but order must remain unchanged
        val scored = listOf(
            breakdown(A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER, 0.90f),
            breakdown(A2UiPrimitiveType.WEEK_TIMELINE_STRIP, 0.85f),
            breakdown(A2UiPrimitiveType.PANTRY_TICKER, 0.80f),
            breakdown(A2UiPrimitiveType.SMART_CHECKLIST, 0.77f),
        )

        val resolved = WorkspaceStabilityGuard.resolveLayout(
            previousNodes = previous,
            pinnedTypes = emptySet(),
            scored = scored,
            autoMorphEnabled = true,
        )

        assertEquals(
            listOf(
                A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER,
                A2UiPrimitiveType.WEEK_TIMELINE_STRIP,
                A2UiPrimitiveType.SMART_CHECKLIST,
                A2UiPrimitiveType.PANTRY_TICKER,
            ),
            resolved.selectedPrimitives,
        )
    }
}
