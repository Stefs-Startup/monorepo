package com.cmp.geotimer.domain

import kotlinx.serialization.Serializable

@Serializable
enum class GeofenceTrigger {
    ENTER,
    EXIT
}

enum class TimerStatus {
    ARMED,
    RUNNING,
    COMPLETED,
    CANCELLED
}

data class LocationTimer(
    val id: String,
    val title: String,
    val notes: String = "",
    val placeName: String,
    val latitude: Double,
    val longitude: Double,
    val radiusMeters: Float,
    val trigger: GeofenceTrigger,
    val durationSeconds: Long,
    val status: TimerStatus = TimerStatus.ARMED,
    val startedAtEpochMs: Long? = null,
    val endsAtEpochMs: Long? = null,
    val completedAtEpochMs: Long? = null,
    val googleTaskId: String? = null,
    val googleTaskListId: String? = null,
    val updatedAtEpochMs: Long,
    val isDirty: Boolean = true,
    val isDeleted: Boolean = false
)

sealed interface ValidationResult {
    data object Valid : ValidationResult
    data class Invalid(val errors: List<String>) : ValidationResult
}

/**
 * Enforces the core invariant: every timer in GeoTimer must be bound to a valid
 * geographic fence and a bounded countdown duration.
 */
object LocationTimerValidator {
    const val MIN_RADIUS_METERS = 50f
    const val MAX_RADIUS_METERS = 5000f
    const val MIN_DURATION_SECONDS = 60L
    const val MAX_DURATION_SECONDS = 86_400L

    fun validateFields(
        title: String,
        placeName: String,
        latitude: Double,
        longitude: Double,
        radiusMeters: Float,
        durationSeconds: Long
    ): ValidationResult {
        val errors = mutableListOf<String>()
        if (title.isBlank()) {
            errors += "Title is required."
        }
        if (placeName.isBlank()) {
            errors += "Place name is required."
        }
        if (!latitude.isFinite() || latitude !in -90.0..90.0) {
            errors += "Latitude must be between -90.0 and 90.0."
        }
        if (!longitude.isFinite() || longitude !in -180.0..180.0) {
            errors += "Longitude must be between -180.0 and 180.0."
        }
        if (!radiusMeters.isFinite() || radiusMeters < MIN_RADIUS_METERS || radiusMeters > MAX_RADIUS_METERS) {
            errors += "Radius must be between ${MIN_RADIUS_METERS.toInt()}m and ${MAX_RADIUS_METERS.toInt()}m."
        }
        if (durationSeconds < MIN_DURATION_SECONDS || durationSeconds > MAX_DURATION_SECONDS) {
            errors += "Duration must be between 1 minute and 24 hours."
        }
        return if (errors.isEmpty()) ValidationResult.Valid else ValidationResult.Invalid(errors)
    }

    fun validate(timer: LocationTimer): ValidationResult =
        validateFields(
            title = timer.title,
            placeName = timer.placeName,
            latitude = timer.latitude,
            longitude = timer.longitude,
            radiusMeters = timer.radiusMeters,
            durationSeconds = timer.durationSeconds
        )
}
