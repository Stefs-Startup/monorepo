package com.cmp.geotimer.data.local

import androidx.room.Entity
import androidx.room.PrimaryKey
import com.cmp.geotimer.domain.GeofenceTrigger
import com.cmp.geotimer.domain.LocationTimer
import com.cmp.geotimer.domain.TimerStatus

@Entity(tableName = "location_timers")
data class LocationTimerEntity(
    @PrimaryKey val id: String,
    val title: String,
    val notes: String,
    val placeName: String,
    val latitude: Double,
    val longitude: Double,
    val radiusMeters: Float,
    val trigger: String,
    val durationSeconds: Long,
    val status: String,
    val startedAtEpochMs: Long?,
    val endsAtEpochMs: Long?,
    val completedAtEpochMs: Long?,
    val googleTaskId: String?,
    val googleTaskListId: String?,
    val updatedAtEpochMs: Long,
    val isDirty: Boolean,
    val isDeleted: Boolean
)

fun LocationTimerEntity.toDomain(): LocationTimer = LocationTimer(
    id = id,
    title = title,
    notes = notes,
    placeName = placeName,
    latitude = latitude,
    longitude = longitude,
    radiusMeters = radiusMeters,
    trigger = runCatching { GeofenceTrigger.valueOf(trigger) }.getOrDefault(GeofenceTrigger.ENTER),
    durationSeconds = durationSeconds,
    status = runCatching { TimerStatus.valueOf(status) }.getOrDefault(TimerStatus.ARMED),
    startedAtEpochMs = startedAtEpochMs,
    endsAtEpochMs = endsAtEpochMs,
    completedAtEpochMs = completedAtEpochMs,
    googleTaskId = googleTaskId,
    googleTaskListId = googleTaskListId,
    updatedAtEpochMs = updatedAtEpochMs,
    isDirty = isDirty,
    isDeleted = isDeleted
)

fun LocationTimer.toEntity(): LocationTimerEntity = LocationTimerEntity(
    id = id,
    title = title,
    notes = notes,
    placeName = placeName,
    latitude = latitude,
    longitude = longitude,
    radiusMeters = radiusMeters,
    trigger = trigger.name,
    durationSeconds = durationSeconds,
    status = status.name,
    startedAtEpochMs = startedAtEpochMs,
    endsAtEpochMs = endsAtEpochMs,
    completedAtEpochMs = completedAtEpochMs,
    googleTaskId = googleTaskId,
    googleTaskListId = googleTaskListId,
    updatedAtEpochMs = updatedAtEpochMs,
    isDirty = isDirty,
    isDeleted = isDeleted
)
