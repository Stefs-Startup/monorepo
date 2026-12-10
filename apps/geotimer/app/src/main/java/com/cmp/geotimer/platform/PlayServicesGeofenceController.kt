package com.cmp.geotimer.platform

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.cmp.geotimer.data.repository.GeofenceController
import com.cmp.geotimer.domain.GeofenceTrigger
import com.cmp.geotimer.domain.LocationTimer
import com.cmp.geotimer.domain.TimerStatus
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingClient
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationServices
import kotlinx.coroutines.tasks.await

class PlayServicesGeofenceController(
    private val context: Context
) : GeofenceController {

    private val client: GeofencingClient by lazy {
        LocationServices.getGeofencingClient(context)
    }

    private fun geofencePendingIntent(): PendingIntent {
        val intent = Intent(context, GeofenceBroadcastReceiver::class.java)
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getBroadcast(context, 0, intent, flags)
    }

    private fun hasFineLocationPermission(): Boolean =
        ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED

    @SuppressLint("MissingPermission")
    override suspend fun register(timer: LocationTimer) {
        if (timer.status != TimerStatus.ARMED || timer.isDeleted) return
        if (!hasFineLocationPermission()) return

        val transitionType = when (timer.trigger) {
            GeofenceTrigger.ENTER -> Geofence.GEOFENCE_TRANSITION_ENTER
            GeofenceTrigger.EXIT -> Geofence.GEOFENCE_TRANSITION_EXIT
        }
        val geofence = Geofence.Builder()
            .setRequestId(timer.id)
            .setCircularRegion(timer.latitude, timer.longitude, timer.radiusMeters)
            .setExpirationDuration(Geofence.NEVER_EXPIRE)
            .setTransitionTypes(transitionType)
            .build()

        val request = GeofencingRequest.Builder()
            .setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_ENTER)
            .addGeofence(geofence)
            .build()

        runCatching {
            client.addGeofences(request, geofencePendingIntent()).await()
        }
    }

    override suspend fun unregister(timerId: String) {
        runCatching {
            client.removeGeofences(listOf(timerId)).await()
        }
    }

    @SuppressLint("MissingPermission")
    override suspend fun syncActive(timers: List<LocationTimer>) {
        runCatching { client.removeGeofences(geofencePendingIntent()).await() }
        if (!hasFineLocationPermission()) return
        val armed = timers.filter { it.status == TimerStatus.ARMED && !it.isDeleted }
        if (armed.isEmpty()) return

        val geofences = armed.map { timer ->
            val transitionType = when (timer.trigger) {
                GeofenceTrigger.ENTER -> Geofence.GEOFENCE_TRANSITION_ENTER
                GeofenceTrigger.EXIT -> Geofence.GEOFENCE_TRANSITION_EXIT
            }
            Geofence.Builder()
                .setRequestId(timer.id)
                .setCircularRegion(timer.latitude, timer.longitude, timer.radiusMeters)
                .setExpirationDuration(Geofence.NEVER_EXPIRE)
                .setTransitionTypes(transitionType)
                .build()
        }

        val request = GeofencingRequest.Builder()
            .setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_ENTER)
            .addGeofences(geofences)
            .build()

        runCatching {
            client.addGeofences(request, geofencePendingIntent()).await()
        }
    }
}
