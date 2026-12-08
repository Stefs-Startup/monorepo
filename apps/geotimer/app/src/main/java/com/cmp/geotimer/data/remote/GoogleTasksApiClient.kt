package com.cmp.geotimer.data.remote

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

@Serializable
data class GoogleTaskListsResponse(
    val items: List<GoogleTaskListDto> = emptyList()
)

@Serializable
data class GoogleTaskListDto(
    val id: String,
    val title: String
)

@Serializable
data class GoogleTaskListCreatePayload(
    val title: String
)

@Serializable
data class GoogleTasksResponse(
    val items: List<GoogleTaskDto> = emptyList()
)

@Serializable
data class GoogleTaskDto(
    val id: String? = null,
    val title: String = "",
    val notes: String? = null,
    val status: String = "needsAction",
    val due: String? = null,
    val completed: String? = null,
    val updated: String? = null
)

@Serializable
data class GoogleTaskCreatePayload(
    val title: String,
    val notes: String? = null,
    val status: String = "needsAction",
    val due: String? = null
)

class GoogleTasksApiClient(
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build(),
    private val baseUrl: String = "https://tasks.googleapis.com"
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val normalizedBaseUrl = baseUrl.trimEnd('/')

    suspend fun fetchTaskLists(accessToken: String): Result<List<GoogleTaskListDto>> =
        withContext(Dispatchers.IO) {
            runCatching {
                val request = Request.Builder()
                    .url("$normalizedBaseUrl/tasks/v1/users/@me/lists?maxResults=100")
                    .addHeader("Authorization", "Bearer $accessToken")
                    .get()
                    .build()

                httpClient.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) {
                        throw IllegalStateException("Google Tasks API HTTP ${response.code}: ${response.message}")
                    }
                    val bodyStr = response.body?.string().orEmpty()
                    json.decodeFromString(GoogleTaskListsResponse.serializer(), bodyStr).items
                }
            }
        }

    suspend fun createTaskList(accessToken: String, title: String): Result<GoogleTaskListDto> =
        withContext(Dispatchers.IO) {
            runCatching {
                val payload = GoogleTaskListCreatePayload(title = title)
                val body = json.encodeToString(GoogleTaskListCreatePayload.serializer(), payload)
                val request = Request.Builder()
                    .url("$normalizedBaseUrl/tasks/v1/users/@me/lists")
                    .addHeader("Authorization", "Bearer $accessToken")
                    .post(body.toRequestBody(jsonMediaType))
                    .build()

                httpClient.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) {
                        throw IllegalStateException("Create task list failed (${response.code})")
                    }
                    val bodyStr = response.body?.string().orEmpty()
                    json.decodeFromString(GoogleTaskListDto.serializer(), bodyStr)
                }
            }
        }

    suspend fun ensureTaskList(
        accessToken: String,
        title: String = "Location Timers"
    ): Result<GoogleTaskListDto> {
        val listsResult = fetchTaskLists(accessToken)
        if (listsResult.isFailure) {
            return Result.failure(listsResult.exceptionOrNull()!!)
        }
        val existing = listsResult.getOrThrow().firstOrNull {
            it.title.equals(title, ignoreCase = true)
        }
        return if (existing != null) {
            Result.success(existing)
        } else {
            createTaskList(accessToken, title)
        }
    }

    suspend fun fetchTasks(
        accessToken: String,
        taskListId: String
    ): Result<List<GoogleTaskDto>> = withContext(Dispatchers.IO) {
        runCatching {
            val request = Request.Builder()
                .url("$normalizedBaseUrl/tasks/v1/lists/$taskListId/tasks?showCompleted=true&showHidden=true&maxResults=100")
                .addHeader("Authorization", "Bearer $accessToken")
                .get()
                .build()

            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    throw IllegalStateException("Google Tasks API HTTP ${response.code}: ${response.message}")
                }
                val bodyStr = response.body?.string().orEmpty()
                json.decodeFromString(GoogleTasksResponse.serializer(), bodyStr).items
            }
        }
    }

    suspend fun createTask(
        accessToken: String,
        taskListId: String,
        title: String,
        notes: String?,
        isCompleted: Boolean,
        dueEpochMillis: Long? = null
    ): Result<GoogleTaskDto> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = GoogleTaskCreatePayload(
                title = title,
                notes = notes?.ifBlank { null },
                status = if (isCompleted) "completed" else "needsAction",
                due = dueEpochMillis?.let(::formatRfc3339)
            )
            val bodyString = json.encodeToString(GoogleTaskCreatePayload.serializer(), payload)
            val request = Request.Builder()
                .url("$normalizedBaseUrl/tasks/v1/lists/$taskListId/tasks")
                .addHeader("Authorization", "Bearer $accessToken")
                .post(bodyString.toRequestBody(jsonMediaType))
                .build()

            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    throw IllegalStateException("Google Tasks create failed (${response.code})")
                }
                val bodyStr = response.body?.string().orEmpty()
                json.decodeFromString(GoogleTaskDto.serializer(), bodyStr)
            }
        }
    }

    suspend fun patchTask(
        accessToken: String,
        taskListId: String,
        googleTaskId: String,
        title: String,
        notes: String?,
        isCompleted: Boolean,
        dueEpochMillis: Long? = null
    ): Result<GoogleTaskDto> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = GoogleTaskCreatePayload(
                title = title,
                notes = notes?.ifBlank { null },
                status = if (isCompleted) "completed" else "needsAction",
                due = dueEpochMillis?.let(::formatRfc3339)
            )
            val bodyString = json.encodeToString(GoogleTaskCreatePayload.serializer(), payload)
            val request = Request.Builder()
                .url("$normalizedBaseUrl/tasks/v1/lists/$taskListId/tasks/$googleTaskId")
                .addHeader("Authorization", "Bearer $accessToken")
                .patch(bodyString.toRequestBody(jsonMediaType))
                .build()

            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    throw IllegalStateException("Google Tasks patch failed (${response.code})")
                }
                val bodyStr = response.body?.string().orEmpty()
                json.decodeFromString(GoogleTaskDto.serializer(), bodyStr)
            }
        }
    }

    suspend fun deleteTask(
        accessToken: String,
        taskListId: String,
        googleTaskId: String
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val request = Request.Builder()
                .url("$normalizedBaseUrl/tasks/v1/lists/$taskListId/tasks/$googleTaskId")
                .addHeader("Authorization", "Bearer $accessToken")
                .delete()
                .build()

            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful && response.code != 404 && response.code != 410) {
                    throw IllegalStateException("Google Tasks delete failed (${response.code})")
                }
            }
        }
    }

    companion object {
        fun parseRfc3339Millis(rfcString: String?): Long? {
            if (rfcString.isNullOrBlank()) return null
            return runCatching { Instant.parse(rfcString).toEpochMilli() }.getOrNull()
        }

        fun formatRfc3339(epochMs: Long): String =
            Instant.ofEpochMilli(epochMs).atOffset(ZoneOffset.UTC).format(DateTimeFormatter.ISO_INSTANT)
    }
}
