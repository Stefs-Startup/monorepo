package com.cmp.geotimer.domain

/**
 * Pure state transitions for location-triggered countdown timers.
 */
object TimerStateMachine {

    fun onGeofenceEvent(
        timer: LocationTimer,
        event: GeofenceTrigger,
        nowEpochMs: Long
    ): LocationTimer {
        if (timer.isDeleted || timer.status != TimerStatus.ARMED || timer.trigger != event) {
            return timer
        }
        return timer.copy(
            status = TimerStatus.RUNNING,
            startedAtEpochMs = nowEpochMs,
            endsAtEpochMs = nowEpochMs + timer.durationSeconds * 1000L,
            completedAtEpochMs = null,
            updatedAtEpochMs = nowEpochMs,
            isDirty = true
        )
    }

    fun remainingMillis(timer: LocationTimer, nowEpochMs: Long): Long = when (timer.status) {
        TimerStatus.RUNNING -> ((timer.endsAtEpochMs ?: nowEpochMs) - nowEpochMs).coerceAtLeast(0L)
        TimerStatus.ARMED -> timer.durationSeconds * 1000L
        TimerStatus.COMPLETED, TimerStatus.CANCELLED -> 0L
    }

    fun checkExpiration(timer: LocationTimer, nowEpochMs: Long): LocationTimer {
        if (timer.isDeleted || timer.status != TimerStatus.RUNNING) {
            return timer
        }
        val endsAt = timer.endsAtEpochMs ?: return timer
        if (nowEpochMs < endsAt) {
            return timer
        }
        return timer.copy(
            status = TimerStatus.COMPLETED,
            completedAtEpochMs = nowEpochMs,
            updatedAtEpochMs = nowEpochMs,
            isDirty = true
        )
    }

    fun completeManually(timer: LocationTimer, nowEpochMs: Long): LocationTimer {
        if (timer.isDeleted || timer.status == TimerStatus.COMPLETED) {
            return timer
        }
        return timer.copy(
            status = TimerStatus.COMPLETED,
            completedAtEpochMs = nowEpochMs,
            updatedAtEpochMs = nowEpochMs,
            isDirty = true
        )
    }

    fun cancel(timer: LocationTimer, nowEpochMs: Long): LocationTimer {
        if (timer.isDeleted || timer.status == TimerStatus.CANCELLED) {
            return timer
        }
        return timer.copy(
            status = TimerStatus.CANCELLED,
            endsAtEpochMs = null,
            updatedAtEpochMs = nowEpochMs,
            isDirty = true
        )
    }

    fun rearm(timer: LocationTimer, nowEpochMs: Long): LocationTimer {
        if (timer.isDeleted || (timer.status != TimerStatus.COMPLETED && timer.status != TimerStatus.CANCELLED)) {
            return timer
        }
        return timer.copy(
            status = TimerStatus.ARMED,
            startedAtEpochMs = null,
            endsAtEpochMs = null,
            completedAtEpochMs = null,
            updatedAtEpochMs = nowEpochMs,
            isDirty = true
        )
    }
}
