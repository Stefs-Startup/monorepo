package com.cmp.geotimer.platform

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.cmp.geotimer.data.repository.TimerAlarmScheduler

class AlarmManagerTimerScheduler(private val context: Context) : TimerAlarmScheduler {

    private val alarmManager: AlarmManager?
        get() = context.getSystemService(AlarmManager::class.java)

    override fun schedule(timerId: String, endsAtEpochMs: Long) {
        val manager = alarmManager ?: return
        val pending = buildPendingIntent(timerId)
        val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            manager.canScheduleExactAlarms()
        } else {
            true
        }
        if (canExact) {
            try {
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endsAtEpochMs, pending)
                return
            } catch (_: SecurityException) {
                // Fall back to inexact allow-while-idle
            }
        }
        manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endsAtEpochMs, pending)
    }

    override fun cancel(timerId: String) {
        alarmManager?.cancel(buildPendingIntent(timerId))
    }

    private fun buildPendingIntent(timerId: String): PendingIntent {
        val intent = Intent(context, TimerExpiredReceiver::class.java).apply {
            putExtra(EXTRA_TIMER_ID, timerId)
        }
        return PendingIntent.getBroadcast(
            context,
            timerId.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    companion object {
        const val EXTRA_TIMER_ID = "extra_timer_id"
    }
}
