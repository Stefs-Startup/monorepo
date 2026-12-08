package com.cmp.geotimer

import android.app.Application
import com.cmp.geotimer.data.local.GeoTimerDatabase
import com.cmp.geotimer.data.local.SyncPreferencesRepository
import com.cmp.geotimer.data.remote.GoogleAuthManager
import com.cmp.geotimer.data.remote.GoogleTasksApiClient
import com.cmp.geotimer.data.repository.GeoTimerRepository
import com.cmp.geotimer.platform.AlarmManagerTimerScheduler
import com.cmp.geotimer.platform.GoogleTasksSyncWorker
import com.cmp.geotimer.platform.NotificationHelper
import com.cmp.geotimer.platform.PlayServicesGeofenceController

class AppContainer(application: Application) {
    private val database = GeoTimerDatabase.create(application)
    val syncPrefs = SyncPreferencesRepository(application)
    val apiClient = GoogleTasksApiClient()
    val authManager = GoogleAuthManager(application)
    val geofenceController = PlayServicesGeofenceController(application)
    val alarmScheduler = AlarmManagerTimerScheduler(application)
    val notificationHelper = NotificationHelper(application)

    val repository = GeoTimerRepository(
        dao = database.locationTimerDao(),
        syncPrefs = syncPrefs,
        apiClient = apiClient,
        geofenceController = geofenceController,
        alarmScheduler = alarmScheduler,
        notifier = notificationHelper
    )
}

class GeoTimerApplication : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        container.notificationHelper.ensureChannels()
        GoogleTasksSyncWorker.schedulePeriodicSync(this)
    }
}
