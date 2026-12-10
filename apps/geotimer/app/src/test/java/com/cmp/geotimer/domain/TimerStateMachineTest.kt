package com.cmp.geotimer.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TimerStateMachineTest {

    private fun armedTimer(trigger: GeofenceTrigger = GeofenceTrigger.ENTER) = LocationTimer(
        id = "t1",
        title = "Water plants",
        placeName = "Home",
        latitude = 37.42,
        longitude = -122.08,
        radiusMeters = 150f,
        trigger = trigger,
        durationSeconds = 600L,
        status = TimerStatus.ARMED,
        updatedAtEpochMs = 1_000L
    )

    @Test
    fun `matching geofence event transitions armed timer to running`() {
        val started = TimerStateMachine.onGeofenceEvent(
            timer = armedTimer(GeofenceTrigger.ENTER),
            event = GeofenceTrigger.ENTER,
            nowEpochMs = 10_000L
        )
        assertEquals(TimerStatus.RUNNING, started.status)
        assertEquals(10_000L, started.startedAtEpochMs)
        assertEquals(610_000L, started.endsAtEpochMs)
        assertEquals(600_000L, TimerStateMachine.remainingMillis(started, 10_000L))
    }

    @Test
    fun `non-matching geofence event leaves armed timer unchanged`() {
        val timer = armedTimer(GeofenceTrigger.ENTER)
        val next = TimerStateMachine.onGeofenceEvent(timer, GeofenceTrigger.EXIT, 10_000L)
        assertEquals(timer, next)
    }

    @Test
    fun `checkExpiration completes running timer at or after endsAt`() {
        val running = TimerStateMachine.onGeofenceEvent(armedTimer(), GeofenceTrigger.ENTER, 10_000L)
        val stillRunning = TimerStateMachine.checkExpiration(running, 609_999L)
        assertEquals(TimerStatus.RUNNING, stillRunning.status)

        val completed = TimerStateMachine.checkExpiration(running, 610_000L)
        assertEquals(TimerStatus.COMPLETED, completed.status)
        assertEquals(610_000L, completed.completedAtEpochMs)
    }

    @Test
    fun `rearm resets completed timer back to armed`() {
        val running = TimerStateMachine.onGeofenceEvent(armedTimer(), GeofenceTrigger.ENTER, 10_000L)
        val completed = TimerStateMachine.checkExpiration(running, 610_000L)
        val rearmed = TimerStateMachine.rearm(completed, 700_000L)
        assertEquals(TimerStatus.ARMED, rearmed.status)
        assertNull(rearmed.startedAtEpochMs)
        assertNull(rearmed.endsAtEpochMs)
        assertNull(rearmed.completedAtEpochMs)
    }
}
