package com.cmp.geotimer.platform

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.cmp.geotimer.GeoTimerApplication
import com.cmp.geotimer.domain.GeofenceTrigger
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class GeofenceBroadcastReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val event = GeofencingEvent.fromIntent(intent) ?: return
        if (event.hasError()) return

        val trigger = when (event.geofenceTransition) {
            Geofence.GEOFENCE_TRANSITION_ENTER -> GeofenceTrigger.ENTER
            Geofence.GEOFENCE_TRANSITION_EXIT -> GeofenceTrigger.EXIT
            else -> return
        }
        val timerIds = event.triggeringGeofences?.mapNotNull { it.requestId }.orEmpty()
        if (timerIds.isEmpty()) return

        val pendingResult = goAsync()
        val app = context.applicationContext as GeoTimerApplication
        CoroutineScope(Dispatchers.IO).launch {
            try {
                app.container.repository.handleGeofenceEvent(timerIds, trigger)
            } finally {
                pendingResult.finish()
            }
        }
    }
}
