package com.cmp.geotimer.domain

import java.util.UUID

data class RemoteTaskSnapshot(
    val id: String,
    val title: String,
    val notes: String?,
    val isCompleted: Boolean,
    val updatedAtEpochMs: Long,
    val completedAtEpochMs: Long?
)

data class SyncPlan(
    val toPushCreate: List<LocationTimer>,
    val toPushUpdate: List<LocationTimer>,
    val toPushDelete: List<LocationTimer>,
    val toUpsertLocal: List<LocationTimer>,
    val toDeleteLocalIds: List<String>
)

/**
 * Pure two-way reconciliation between local Room timers and a dedicated Google Tasks list.
 * Non-GeoTimer tasks on the remote list are ignored so non-location timers never enter the app.
 */
object SyncReconciler {

    fun reconcile(
        localTimers: List<LocationTimer>,
        remoteTasks: List<RemoteTaskSnapshot>,
        taskListId: String,
        nowEpochMs: Long
    ): SyncPlan {
        val toPushCreate = mutableListOf<LocationTimer>()
        val toPushUpdate = mutableListOf<LocationTimer>()
        val toPushDelete = mutableListOf<LocationTimer>()
        val toUpsertLocal = mutableListOf<LocationTimer>()
        val toDeleteLocalIds = mutableListOf<String>()

        val remoteById = remoteTasks.associateBy { it.id }
        val matchedRemoteIds = mutableSetOf<String>()

        for (local in localTimers) {
            val remoteId = local.googleTaskId
            if (remoteId.isNullOrBlank()) {
                if (local.isDeleted) {
                    toDeleteLocalIds += local.id
                } else {
                    toPushCreate += local
                }
                continue
            }

            if (local.isDeleted) {
                if (remoteById.containsKey(remoteId)) {
                    toPushDelete += local
                } else {
                    toDeleteLocalIds += local.id
                }
                matchedRemoteIds += remoteId
                continue
            }

            val remote = remoteById[remoteId]
            if (remote == null) {
                if (!local.isDirty) {
                    toDeleteLocalIds += local.id
                } else {
                    toPushCreate += local.copy(googleTaskId = null)
                }
                continue
            }

            matchedRemoteIds += remoteId
            if (local.isDirty && local.updatedAtEpochMs >= remote.updatedAtEpochMs) {
                toPushUpdate += local
            } else if (remote.updatedAtEpochMs > local.updatedAtEpochMs) {
                val decoded = GoogleTaskNotesCodec.decode(remote.notes)
                if (decoded == null) {
                    // Remote metadata missing or invalid; preserve local metadata and push local state
                    toPushUpdate += local
                } else {
                    val resolvedStatus = when {
                        remote.isCompleted -> TimerStatus.COMPLETED
                        local.status == TimerStatus.COMPLETED -> TimerStatus.ARMED
                        else -> local.status
                    }
                    val resolvedStarted = if (resolvedStatus == TimerStatus.ARMED) null else local.startedAtEpochMs
                    val resolvedEnds = if (resolvedStatus == TimerStatus.ARMED) null else local.endsAtEpochMs
                    val resolvedCompleted = if (remote.isCompleted) {
                        remote.completedAtEpochMs ?: local.completedAtEpochMs ?: nowEpochMs
                    } else {
                        null
                    }
                    val merged = local.copy(
                        title = remote.title.ifBlank { local.title },
                        notes = decoded.userNotes,
                        placeName = decoded.metadata.place,
                        latitude = decoded.metadata.lat,
                        longitude = decoded.metadata.lng,
                        radiusMeters = decoded.metadata.radius,
                        trigger = decoded.metadata.trigger,
                        durationSeconds = decoded.metadata.durationSec,
                        status = resolvedStatus,
                        startedAtEpochMs = resolvedStarted,
                        endsAtEpochMs = resolvedEnds,
                        completedAtEpochMs = resolvedCompleted,
                        googleTaskListId = taskListId,
                        updatedAtEpochMs = remote.updatedAtEpochMs,
                        isDirty = false
                    )
                    if (LocationTimerValidator.validate(merged) is ValidationResult.Valid) {
                        toUpsertLocal += merged
                    }
                }
            }
        }

        for (remote in remoteTasks) {
            if (remote.id in matchedRemoteIds) continue
            val decoded = GoogleTaskNotesCodec.decode(remote.notes) ?: continue
            val status = if (remote.isCompleted) TimerStatus.COMPLETED else TimerStatus.ARMED
            val candidate = LocationTimer(
                id = UUID.randomUUID().toString(),
                title = remote.title.ifBlank { decoded.metadata.place },
                notes = decoded.userNotes,
                placeName = decoded.metadata.place,
                latitude = decoded.metadata.lat,
                longitude = decoded.metadata.lng,
                radiusMeters = decoded.metadata.radius,
                trigger = decoded.metadata.trigger,
                durationSeconds = decoded.metadata.durationSec,
                status = status,
                completedAtEpochMs = if (remote.isCompleted) remote.completedAtEpochMs ?: nowEpochMs else null,
                googleTaskId = remote.id,
                googleTaskListId = taskListId,
                updatedAtEpochMs = remote.updatedAtEpochMs,
                isDirty = false,
                isDeleted = false
            )
            if (LocationTimerValidator.validate(candidate) is ValidationResult.Valid) {
                toUpsertLocal += candidate
            }
        }

        return SyncPlan(
            toPushCreate = toPushCreate,
            toPushUpdate = toPushUpdate,
            toPushDelete = toPushDelete,
            toUpsertLocal = toUpsertLocal,
            toDeleteLocalIds = toDeleteLocalIds
        )
    }
}
