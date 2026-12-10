package com.cmp.geotimer.domain

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class GeoTimerTaskMetadata(
    val v: Int = 1,
    val place: String,
    val lat: Double,
    val lng: Double,
    val radius: Float,
    val trigger: GeofenceTrigger,
    val durationSec: Long
)

data class DecodedTaskNotes(
    val userNotes: String,
    val metadata: GeoTimerTaskMetadata
)

/**
 * Encodes and decodes GeoTimer location/duration metadata inside Google Tasks `notes`
 * while preserving any human-written notes above the metadata block.
 */
object GoogleTaskNotesCodec {
    private const val START_DELIMITER = "---geotimer---"
    private const val END_DELIMITER = "---/geotimer---"

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    fun encode(metadata: GeoTimerTaskMetadata, userNotes: String = ""): String {
        val payload = json.encodeToString(GeoTimerTaskMetadata.serializer(), metadata)
        val block = "$START_DELIMITER\n$payload\n$END_DELIMITER"
        val trimmedNotes = userNotes.trim()
        return if (trimmedNotes.isEmpty()) {
            block
        } else {
            "$trimmedNotes\n\n$block"
        }
    }

    fun encode(timer: LocationTimer): String = encode(
        metadata = GeoTimerTaskMetadata(
            place = timer.placeName,
            lat = timer.latitude,
            lng = timer.longitude,
            radius = timer.radiusMeters,
            trigger = timer.trigger,
            durationSec = timer.durationSeconds
        ),
        userNotes = timer.notes
    )

    fun decode(notes: String?): DecodedTaskNotes? {
        if (notes.isNullOrBlank()) return null
        val startIdx = notes.indexOf(START_DELIMITER)
        if (startIdx == -1) return null
        val contentStart = startIdx + START_DELIMITER.length
        val endIdx = notes.indexOf(END_DELIMITER, startIndex = contentStart)
        if (endIdx == -1) return null

        val jsonStr = notes.substring(contentStart, endIdx).trim()
        if (jsonStr.isEmpty()) return null

        val metadata = runCatching {
            json.decodeFromString(GeoTimerTaskMetadata.serializer(), jsonStr)
        }.getOrNull() ?: return null

        val validation = LocationTimerValidator.validateFields(
            title = "placeholder",
            placeName = metadata.place,
            latitude = metadata.lat,
            longitude = metadata.lng,
            radiusMeters = metadata.radius,
            durationSeconds = metadata.durationSec
        )
        if (validation is ValidationResult.Invalid) return null

        val userNotes = notes.substring(0, startIdx).trim()
        return DecodedTaskNotes(userNotes = userNotes, metadata = metadata)
    }
}
