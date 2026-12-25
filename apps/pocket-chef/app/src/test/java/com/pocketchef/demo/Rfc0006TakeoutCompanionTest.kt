package com.pocketchef.demo

import com.pocketchef.demo.data.RemoteMemoryCodec
import com.pocketchef.demo.domain.model.MicroCheckOutcome
import com.pocketchef.demo.domain.model.RelationshipMemory
import com.pocketchef.demo.domain.model.TakeoutAxes
import com.pocketchef.demo.domain.model.TakeoutRejectionReason
import com.pocketchef.demo.domain.model.TrustStage
import com.pocketchef.demo.domain.model.buildHabitMirrorInsight
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Rfc0006TakeoutCompanionTest {

    @Test
    fun `trust stage progresses across sessions`() {
        assertEquals(TrustStage.LISTENING_AND_WARMTH, TrustStage.fromTurnCount(0))
        assertEquals(TrustStage.LISTENING_AND_WARMTH, TrustStage.fromTurnCount(3))
        assertEquals(TrustStage.CURIOUS_REFLECTION, TrustStage.fromTurnCount(4))
        assertEquals(TrustStage.CURIOUS_REFLECTION, TrustStage.fromTurnCount(10))
        assertEquals(TrustStage.IDEAL_FLOW_PARTNERSHIP, TrustStage.fromTurnCount(11))
    }

    @Test
    fun `1-tap rejection reasons update hidden weights and top priorities`() {
        val initial = TakeoutAxes()
        val afterTooHeavy = initial.applyRejectionReason(TakeoutRejectionReason.TOO_HEAVY_TONIGHT)
        assertTrue(afterTooHeavy.tastyHealthy > initial.tastyHealthy)
        assertTrue(afterTooHeavy.portion < initial.portion)

        val afterTooFar = afterTooHeavy.applyRejectionReason(TakeoutRejectionReason.TOO_FAR)
        assertTrue(afterTooFar.speed > afterTooHeavy.speed)
        assertTrue(afterTooFar.topPriorities(2).containsAll(listOf("Tasty-Healthy", "Fast")))
    }

    @Test
    fun `post-meal micro-check updates axes within bounds`() {
        var axes = TakeoutAxes()
        repeat(10) {
            axes = axes.applyMicroCheck(MicroCheckOutcome.GREAT_VALUE)
        }
        assertEquals(1.0, axes.value, 0.0001)

        val afterTooHeavy = axes.applyMicroCheck(MicroCheckOutcome.TOO_HEAVY)
        assertTrue(afterTooHeavy.tastyHealthy > 0.5)
        assertTrue(afterTooHeavy.portion < 0.5)
    }

    @Test
    fun `habit mirror is silent in stage 1 and active in stage 2 and 3`() {
        val axes = TakeoutAxes().applyMicroCheck(MicroCheckOutcome.TOO_HEAVY)
        assertNull(buildHabitMirrorInsight(TrustStage.LISTENING_AND_WARMTH, axes, recentVetoCount = 2))

        val stage2 = buildHabitMirrorInsight(TrustStage.CURIOUS_REFLECTION, axes, recentVetoCount = 2)
        assertNotNull(stage2)
        assertEquals(TrustStage.CURIOUS_REFLECTION, stage2?.stage)

        val stage3 = buildHabitMirrorInsight(TrustStage.IDEAL_FLOW_PARTNERSHIP, axes, recentVetoCount = 3)
        assertNotNull(stage3)
        assertTrue(stage3?.observation?.contains("3 recent skips") == true)
    }

    @Test
    fun `remote memory codec preserves takeoutAxes across wire round-trip`() {
        val updatedAxes = TakeoutAxes().applyMicroCheck(MicroCheckOutcome.TOO_HEAVY)
        val original = RelationshipMemory(userTurnCount = 5, takeoutAxes = updatedAxes)
        val encoded = RemoteMemoryCodec.encodeMemory(original)
        val decoded = RemoteMemoryCodec.decodeMemorySafe(encoded).getOrThrow()
        assertEquals(updatedAxes.tastyHealthy, decoded.takeoutAxes.tastyHealthy, 0.0001)
        assertEquals(updatedAxes.portion, decoded.takeoutAxes.portion, 0.0001)
        assertEquals(TrustStage.CURIOUS_REFLECTION, decoded.trustStage)
    }
}
