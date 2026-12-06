package com.cmp.geotimer.platform

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.cmp.geotimer.MainActivity
import com.cmp.geotimer.data.repository.TimerNotifier
import com.cmp.geotimer.domain.GeofenceTrigger
import com.cmp.geotimer.domain.LocationTimer

class NotificationHelper(private val context: Context) : TimerNotifier {

    fun ensureChannels() {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val activeChannel = NotificationChannel(
            CHANNEL_ACTIVE,
            "Location Timer Started",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Notifies when arriving at or leaving a location starts a timer."
        }
        val completedChannel = NotificationChannel(
            CHANNEL_COMPLETED,
            "Location Timer Finished",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Alerts when a location-based countdown timer finishes."
        }
        manager.createNotificationChannel(activeChannel)
        manager.createNotificationChannel(completedChannel)
    }

    override fun notifyTimerStarted(timer: LocationTimer) {
        if (!hasNotificationPermission()) return
        val triggerVerb = if (timer.trigger == GeofenceTrigger.ENTER) "Arrived at" else "Left"
        val minutes = timer.durationSeconds / 60
        postNotification(
            id = timer.id.hashCode(),
            channelId = CHANNEL_ACTIVE,
            title = "${timer.title} started",
            body = "$triggerVerb ${timer.placeName} • ${minutes}m countdown running",
            highPriority = false
        )
    }

    override fun notifyTimerExpired(timer: LocationTimer) {
        if (!hasNotificationPermission()) return
        postNotification(
            id = timer.id.hashCode() + 1,
            channelId = CHANNEL_COMPLETED,
            title = "Timer finished: ${timer.title}",
            body = "${timer.placeName} countdown complete",
            highPriority = true
        )
    }

    private fun postNotification(
        id: Int,
        channelId: String,
        title: String,
        body: String,
        highPriority: Boolean
    ) {
        ensureChannels()
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentIntent = PendingIntent.getActivity(
            context,
            id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .setPriority(if (highPriority) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .build()

        try {
            NotificationManagerCompat.from(context).notify(id, notification)
        } catch (_: SecurityException) {
            // Permission revoked between check and notify
        }
    }

    private fun hasNotificationPermission(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
    }

    companion object {
        const val CHANNEL_ACTIVE = "geotimer_active"
        const val CHANNEL_COMPLETED = "geotimer_completed"
    }
}
