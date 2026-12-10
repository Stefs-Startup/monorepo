package com.cmp.geotimer.ui

import android.app.Application
import android.content.Intent
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.cmp.geotimer.GeoTimerApplication
import com.cmp.geotimer.data.local.SyncPreferences
import com.cmp.geotimer.domain.GeofenceTrigger
import com.cmp.geotimer.domain.LocationTimer
import com.cmp.geotimer.domain.TimerStatus
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

data class GeoTimerUiState(
    val runningTimers: List<LocationTimer> = emptyList(),
    val armedTimers: List<LocationTimer> = emptyList(),
    val finishedTimers: List<LocationTimer> = emptyList(),
    val nowEpochMs: Long = System.currentTimeMillis(),
    val syncPreferences: SyncPreferences = SyncPreferences(),
    val isSyncing: Boolean = false,
    val errorMessage: String? = null
)

class GeoTimerViewModel(application: Application) : AndroidViewModel(application) {
    private val container = (application as GeoTimerApplication).container
    private val repository = container.repository
    private val authManager = container.authManager
    private val syncPrefs = container.syncPrefs

    private val isSyncing = MutableStateFlow(false)
    private val errorMessage = MutableStateFlow<String?>(null)

    private val tickerFlow = flow {
        while (true) {
            emit(System.currentTimeMillis())
            delay(1000L)
        }
    }

    val uiState: StateFlow<GeoTimerUiState> = combine(
        repository.observeTimers(),
        repository.observeSyncPreferences(),
        tickerFlow,
        isSyncing,
        errorMessage
    ) { timers, prefs, now, syncing, error ->
        GeoTimerUiState(
            runningTimers = timers.filter { it.status == TimerStatus.RUNNING },
            armedTimers = timers.filter { it.status == TimerStatus.ARMED },
            finishedTimers = timers.filter {
                it.status == TimerStatus.COMPLETED || it.status == TimerStatus.CANCELLED
            },
            nowEpochMs = now,
            syncPreferences = prefs,
            isSyncing = syncing,
            errorMessage = error
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000L),
        initialValue = GeoTimerUiState()
    )

    init {
        viewModelScope.launch {
            val signedInEmail = authManager.getLastSignedInAccount()?.email
            if (!signedInEmail.isNullOrBlank()) {
                syncPrefs.setGoogleAccount(signedInEmail)
            }
            repository.rehydrateActiveGeofencesAndAlarms()
        }
    }

    fun getGoogleSignInIntent(): Intent = authManager.getSignInIntent()

    fun onGoogleSignInResult(data: Intent?) {
        viewModelScope.launch {
            authManager.extractAccountFromIntent(data)
                .onSuccess { account ->
                    syncPrefs.setGoogleAccount(account.email)
                    syncNow()
                }
                .onFailure { err ->
                    errorMessage.value = err.message ?: "Google sign-in failed."
                }
        }
    }

    fun signOut() {
        viewModelScope.launch {
            authManager.signOut()
            syncPrefs.setGoogleAccount(null)
        }
    }

    fun createTimer(
        title: String,
        notes: String,
        placeName: String,
        latitude: Double,
        longitude: Double,
        radiusMeters: Float,
        trigger: GeofenceTrigger,
        durationSeconds: Long,
        onSuccess: () -> Unit
    ) {
        viewModelScope.launch {
            repository.createTimer(
                title = title,
                notes = notes,
                placeName = placeName,
                latitude = latitude,
                longitude = longitude,
                radiusMeters = radiusMeters,
                trigger = trigger,
                durationSeconds = durationSeconds
            ).onSuccess {
                errorMessage.value = null
                onSuccess()
                if (authManager.getLastSignedInAccount() != null) {
                    syncNow()
                }
            }.onFailure { err ->
                errorMessage.value = err.message ?: "Could not create location timer."
            }
        }
    }

    fun simulateTrigger(timer: LocationTimer) {
        viewModelScope.launch {
            repository.handleGeofenceEvent(listOf(timer.id), timer.trigger)
        }
    }

    fun completeTimer(timerId: String) {
        viewModelScope.launch {
            repository.completeTimer(timerId)
            if (authManager.getLastSignedInAccount() != null) syncNow()
        }
    }

    fun cancelTimer(timerId: String) {
        viewModelScope.launch {
            repository.cancelTimer(timerId)
        }
    }

    fun rearmTimer(timerId: String) {
        viewModelScope.launch {
            repository.rearmTimer(timerId)
            if (authManager.getLastSignedInAccount() != null) syncNow()
        }
    }

    fun deleteTimer(timerId: String) {
        viewModelScope.launch {
            repository.deleteTimer(timerId)
            if (authManager.getLastSignedInAccount() != null) syncNow()
        }
    }

    fun syncNow() {
        if (isSyncing.value) return
        viewModelScope.launch {
            isSyncing.value = true
            val tokenResult = authManager.getAccessToken()
            tokenResult.fold(
                onSuccess = { token ->
                    repository.syncWithGoogleTasks(token)
                        .onFailure { err -> errorMessage.value = err.message }
                },
                onFailure = { err ->
                    errorMessage.value = err.message ?: "Sign in to Google to sync."
                }
            )
            isSyncing.value = false
        }
    }

    fun clearError() {
        errorMessage.value = null
    }
}
