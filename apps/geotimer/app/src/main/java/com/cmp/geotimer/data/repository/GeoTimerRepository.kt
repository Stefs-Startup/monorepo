package com.cmp.geotimer.data.repository

import com.cmp.geotimer.data.local.LocationTimerDao
import com.cmp.geotimer.data.local.SyncPreferences
import com.cmp.geotimer.data.local.SyncPreferencesRepository
import com.cmp.geotimer.data.local.toDomain
import com.cmp.geotimer.data.local.toEntity
import com.cmp.geotimer.data.remote.GoogleTasksApiClient
import com.cmp.geotimer.domain.GeofenceTrigger
import com.cmp.geotimer.domain.GoogleTaskNotesCodec
import com.cmp.geotimer.domain.LocationTimer
import com.cmp.geotimer.domain.LocationTimerValidator
import com.cmp.geotimer.domain.RemoteTaskSnapshot
import com.cmp.geotimer.domain.SyncReconciler
import com.cmp.geotimer.domain.TimerStateMachine
import com.cmp.geotimer.domain.TimerStatus
import com.cmp.geotimer.domain.ValidationResult
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.util.UUID

interface GeofenceController {
    suspend fun register(timer: LocationTimer)
    suspend fun unregister(timerId: String)
    suspend fun syncActive(timers: List<LocationTimer>)
}

interface TimerAlarmScheduler {
    fun schedule(timerId: String, endsAtEpochMs: Long)
    fun cancel(timerId: String)
}

interface TimerNotifier {
    fun notifyTimerStarted(timer: LocationTimer)
    fun notifyTimerExpired(timer: LocationTimer)
}

class GeoTimerRepository(
    private val dao: LocationTimerDao,
    private val syncPrefs: SyncPreferencesRepository,
    private val apiClient: GoogleTasksApiClient,
    private val geofenceController: GeofenceController,
    private val alarmScheduler: TimerAlarmScheduler,
    private val notifier: TimerNotifier,
    private val clockMs: () -> Long = { System.currentTimeMillis() }
) {
    fun observeTimers(): Flow<List<LocationTimer>> =
        dao.observeVisibleTimers().map { list -> list.map { it.toDomain() } }

    fun observeSyncPreferences(): Flow<SyncPreferences> = syncPrefs.preferences

    suspend fun createTimer(
        title: String,
        notes: String,
        placeName: String,
        latitude: Double,
        longitude: Double,
        radiusMeters: Float,
        trigger: GeofenceTrigger,
        durationSeconds: Long
    ): Result<LocationTimer> {
        val validation = LocationTimerValidator.validateFields(
            title = title,
            placeName = placeName,
            latitude = latitude,
            longitude = longitude,
            radiusMeters = radiusMeters,
            durationSeconds = durationSeconds
        )
        if (validation is ValidationResult.Invalid) {
            return Result.failure(IllegalArgumentException(validation.errors.joinToString(" ")))
        }

        val now = clockMs()
        val prefs = syncPrefs.preferences.first()
        val timer = LocationTimer(
            id = UUID.randomUUID().toString(),
            title = title.trim(),
            notes = notes.trim(),
            placeName = placeName.trim(),
            latitude = latitude,
            longitude = longitude,
            radiusMeters = radiusMeters,
            trigger = trigger,
            durationSeconds = durationSeconds,
            status = TimerStatus.ARMED,
            googleTaskListId = prefs.taskListId,
            updatedAtEpochMs = now,
            isDirty = true,
            isDeleted = false
        )
        dao.upsert(timer.toEntity())
        geofenceController.register(timer)
        return Result.success(timer)
    }

    suspend fun handleGeofenceEvent(timerIds: List<String>, trigger: GeofenceTrigger) {
        val now = clockMs()
        for (id in timerIds) {
            val entity = dao.getById(id) ?: continue
            val current = entity.toDomain()
            val next = TimerStateMachine.onGeofenceEvent(current, trigger, now)
            if (next != current) {
                dao.upsert(next.toEntity())
                geofenceController.unregister(next.id)
                next.endsAtEpochMs?.let { alarmScheduler.schedule(next.id, it) }
                notifier.notifyTimerStarted(next)
            }
        }
    }

    suspend fun handleTimerExpired(timerId: String) {
        val entity = dao.getById(timerId) ?: return
        val current = entity.toDomain()
        val now = clockMs()
        val next = TimerStateMachine.checkExpiration(current, now)
        if (next != current) {
            dao.upsert(next.toEntity())
            alarmScheduler.cancel(next.id)
            notifier.notifyTimerExpired(next)
        }
    }

    suspend fun completeTimer(timerId: String) {
        val entity = dao.getById(timerId) ?: return
        val current = entity.toDomain()
        val next = TimerStateMachine.completeManually(current, clockMs())
        if (next != current) {
            dao.upsert(next.toEntity())
            geofenceController.unregister(next.id)
            alarmScheduler.cancel(next.id)
        }
    }

    suspend fun cancelTimer(timerId: String) {
        val entity = dao.getById(timerId) ?: return
        val current = entity.toDomain()
        val next = TimerStateMachine.cancel(current, clockMs())
        if (next != current) {
            dao.upsert(next.toEntity())
            geofenceController.unregister(next.id)
            alarmScheduler.cancel(next.id)
        }
    }

    suspend fun rearmTimer(timerId: String) {
        val entity = dao.getById(timerId) ?: return
        val current = entity.toDomain()
        val next = TimerStateMachine.rearm(current, clockMs())
        if (next != current) {
            dao.upsert(next.toEntity())
            alarmScheduler.cancel(next.id)
            geofenceController.register(next)
        }
    }

    suspend fun deleteTimer(timerId: String) {
        val entity = dao.getById(timerId) ?: return
        geofenceController.unregister(timerId)
        alarmScheduler.cancel(timerId)
        if (entity.googleTaskId.isNullOrBlank()) {
            dao.hardDeleteById(timerId)
        } else {
            dao.markDeleted(timerId, clockMs())
        }
    }

    suspend fun rehydrateActiveGeofencesAndAlarms() {
        val now = clockMs()
        val armed = dao.getByStatus(TimerStatus.ARMED.name).map { it.toDomain() }
        geofenceController.syncActive(armed)

        val running = dao.getByStatus(TimerStatus.RUNNING.name).map { it.toDomain() }
        for (timer in running) {
            val expired = TimerStateMachine.checkExpiration(timer, now)
            if (expired != timer) {
                dao.upsert(expired.toEntity())
                notifier.notifyTimerExpired(expired)
            } else {
                timer.endsAtEpochMs?.let { alarmScheduler.schedule(timer.id, it) }
            }
        }
    }

    suspend fun syncWithGoogleTasks(accessToken: String): Result<String> {
        val now = clockMs()
        val prefs = syncPrefs.preferences.first()
        val taskList = apiClient.ensureTaskList(accessToken, prefs.taskListTitle).getOrElse { err ->
            syncPrefs.recordSyncResult(now, "Sync failed: ${err.message}")
            return Result.failure(err)
        }
        syncPrefs.setTaskList(taskList.id, taskList.title)

        val remoteDtos = apiClient.fetchTasks(accessToken, taskList.id).getOrElse { err ->
            syncPrefs.recordSyncResult(now, "Sync failed: ${err.message}")
            return Result.failure(err)
        }

        val remoteSnapshots = remoteDtos.mapNotNull { dto ->
            val id = dto.id ?: return@mapNotNull null
            RemoteTaskSnapshot(
                id = id,
                title = dto.title,
                notes = dto.notes,
                isCompleted = dto.status == "completed",
                updatedAtEpochMs = GoogleTasksApiClient.parseRfc3339Millis(dto.updated) ?: 0L,
                completedAtEpochMs = GoogleTasksApiClient.parseRfc3339Millis(dto.completed)
            )
        }

        val localTimers = dao.getAllIncludingDeleted().map { it.toDomain() }
        val plan = SyncReconciler.reconcile(
            localTimers = localTimers,
            remoteTasks = remoteSnapshots,
            taskListId = taskList.id,
            nowEpochMs = now
        )

        var pushed = 0
        for (timer in plan.toPushCreate) {
            val encodedNotes = GoogleTaskNotesCodec.encode(timer)
            apiClient.createTask(
                accessToken = accessToken,
                taskListId = taskList.id,
                title = timer.title,
                notes = encodedNotes,
                isCompleted = timer.status == TimerStatus.COMPLETED,
                dueEpochMillis = timer.endsAtEpochMs
            ).onSuccess { created ->
                val remoteUpdated = GoogleTasksApiClient.parseRfc3339Millis(created.updated) ?: now
                dao.upsert(
                    timer.copy(
                        googleTaskId = created.id,
                        googleTaskListId = taskList.id,
                        updatedAtEpochMs = maxOf(timer.updatedAtEpochMs, remoteUpdated),
                        isDirty = false
                    ).toEntity()
                )
                pushed++
            }
        }

        for (timer in plan.toPushUpdate) {
            val remoteId = timer.googleTaskId ?: continue
            val encodedNotes = GoogleTaskNotesCodec.encode(timer)
            apiClient.patchTask(
                accessToken = accessToken,
                taskListId = taskList.id,
                googleTaskId = remoteId,
                title = timer.title,
                notes = encodedNotes,
                isCompleted = timer.status == TimerStatus.COMPLETED,
                dueEpochMillis = timer.endsAtEpochMs
            ).onSuccess { updated ->
                val remoteUpdated = GoogleTasksApiClient.parseRfc3339Millis(updated.updated) ?: now
                dao.upsert(
                    timer.copy(
                        googleTaskListId = taskList.id,
                        updatedAtEpochMs = maxOf(timer.updatedAtEpochMs, remoteUpdated),
                        isDirty = false
                    ).toEntity()
                )
                pushed++
            }
        }

        for (timer in plan.toPushDelete) {
            val remoteId = timer.googleTaskId ?: continue
            apiClient.deleteTask(accessToken, taskList.id, remoteId).onSuccess {
                dao.hardDeleteById(timer.id)
                pushed++
            }
        }

        if (plan.toUpsertLocal.isNotEmpty()) {
            dao.upsertAll(plan.toUpsertLocal.map { it.toEntity() })
        }
        for (id in plan.toDeleteLocalIds) {
            geofenceController.unregister(id)
            alarmScheduler.cancel(id)
            dao.hardDeleteById(id)
        }

        rehydrateActiveGeofencesAndAlarms()
        val summary = "Synced (${pushed} pushed, ${plan.toUpsertLocal.size} pulled)"
        syncPrefs.recordSyncResult(now, summary)
        return Result.success(summary)
    }
}
