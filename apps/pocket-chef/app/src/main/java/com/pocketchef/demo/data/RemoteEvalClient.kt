package com.pocketchef.demo.data

import com.pocketchef.demo.domain.model.AgentBehaviorPolicy
import com.pocketchef.demo.domain.model.ImplicitSignalEvent
import com.pocketchef.demo.domain.model.TraceContextHelper
import com.pocketchef.demo.domain.model.TurnFeedbackSubmission
import com.pocketchef.demo.domain.model.ZeroPiiScrubber
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

data class EvalEnqueueResult(
    val queuedOffline: Boolean,
    val pendingCount: Int,
)

data class EvalFlushResult(
    val flushedCount: Int,
    val remainingCount: Int,
    val droppedMalformedCount: Int,
    val updatedPolicy: AgentBehaviorPolicy? = null,
    val lastError: String? = null,
)

data class ServerHealthResult(
    val ok: Boolean,
    val activeProvider: String? = null,
    val policyRevision: Int? = null,
    val activePolicy: AgentBehaviorPolicy? = null,
    val errorMessage: String? = null,
)

interface EvalReporter {
    suspend fun enqueueFeedback(submission: TurnFeedbackSubmission): EvalEnqueueResult
    suspend fun enqueueSignal(signal: ImplicitSignalEvent)
    suspend fun flushPending(baseUrl: String): EvalFlushResult
    suspend fun checkHealth(baseUrl: String): ServerHealthResult
    suspend fun pendingCount(): Int
}

object NoOpEvalReporter : EvalReporter {
    override suspend fun enqueueFeedback(submission: TurnFeedbackSubmission): EvalEnqueueResult =
        EvalEnqueueResult(queuedOffline = false, pendingCount = 0)

    override suspend fun enqueueSignal(signal: ImplicitSignalEvent) = Unit

    override suspend fun flushPending(baseUrl: String): EvalFlushResult =
        EvalFlushResult(flushedCount = 0, remainingCount = 0, droppedMalformedCount = 0)

    override suspend fun checkHealth(baseUrl: String): ServerHealthResult =
        ServerHealthResult(ok = false, errorMessage = "No server configured")

    override suspend fun pendingCount(): Int = 0
}

class OkHttpRemoteEvalClient(
    private val queueFile: File,
    private val client: OkHttpClient = defaultEvalClient(),
    private val backoffDelaysMs: List<Long> = listOf(1000L, 2000L, 4000L, 8000L),
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val onPolicyUpdated: (AgentBehaviorPolicy) -> Unit = {},
) : EvalReporter {

    private val queueMutex = Mutex()
    private val json = Json { ignoreUnknownKeys = true }
    var droppedMalformedCount: Int = 0
        private set

    override suspend fun enqueueFeedback(submission: TurnFeedbackSubmission): EvalEnqueueResult = withContext(ioDispatcher) {
        val scrubbed = submission.copy(
            sessionId = ZeroPiiScrubber.pseudonymizeIfNotUuid(submission.sessionId),
            comment = ZeroPiiScrubber.scrubSensitiveText(submission.comment).take(240),
        )
        val wrapper = buildJsonObject {
            put("kind", "feedback")
            put("eventId", scrubbed.eventId)
            put("payload", RemoteMemoryCodec.feedbackToJson(scrubbed))
        }
        val line = json.encodeToString(JsonObject.serializer(), wrapper)
        val count = queueMutex.withLock {
            appendBoundedLineLocked(line)
        }
        EvalEnqueueResult(queuedOffline = true, pendingCount = count)
    }

    override suspend fun enqueueSignal(signal: ImplicitSignalEvent) {
        withContext(ioDispatcher) {
            val scrubbed = signal.copy(
                sessionId = ZeroPiiScrubber.pseudonymizeIfNotUuid(signal.sessionId),
                value = signal.value?.let { ZeroPiiScrubber.scrubSensitiveText(it) },
                attributes = ZeroPiiScrubber.scrubAttributes(signal.attributes),
            )
            val wrapper = buildJsonObject {
                put("kind", "signal")
                put("eventId", scrubbed.eventId)
                put("payload", RemoteMemoryCodec.signalToJson(scrubbed))
            }
            val line = json.encodeToString(JsonObject.serializer(), wrapper)
            queueMutex.withLock {
                appendBoundedLineLocked(line)
            }
        }
    }

    override suspend fun pendingCount(): Int = withContext(ioDispatcher) {
        queueMutex.withLock { readQueueEntriesLocked().size }
    }

    override suspend fun flushPending(baseUrl: String): EvalFlushResult = withContext(ioDispatcher) {
        val trimmedUrl = baseUrl.trim().trimEnd('/')
        if (trimmedUrl.isBlank()) {
            val count = queueMutex.withLock { readQueueEntriesLocked().size }
            return@withContext EvalFlushResult(0, count, droppedMalformedCount, lastError = "Blank server URL")
        }

        val entries = queueMutex.withLock { readQueueEntriesLocked() }
        if (entries.isEmpty()) {
            return@withContext EvalFlushResult(0, 0, droppedMalformedCount)
        }

        var flushedTotal = 0
        var latestPolicy: AgentBehaviorPolicy? = null
        var lastError: String? = null
        val idsToRemove = mutableSetOf<String>()

        val feedbackBatches = entries.filter { it.kind == "feedback" }.chunked(MAX_BATCH_SIZE)
        for (batch in feedbackBatches) {
            val outcome = postBatchWithRetry("$trimmedUrl/api/v1/evals/feedback", batch)
            when (outcome) {
                is BatchOutcome.Accepted -> {
                    flushedTotal += batch.size
                    batch.forEach { idsToRemove += it.eventId }
                    outcome.policy?.let { latestPolicy = it }
                }
                is BatchOutcome.Poisoned -> {
                    droppedMalformedCount += batch.size
                    batch.forEach { idsToRemove += it.eventId }
                    lastError = outcome.message
                }
                is BatchOutcome.RetryExhausted -> {
                    lastError = outcome.message
                }
            }
        }

        val signalBatches = entries.filter { it.kind == "signal" }.chunked(MAX_BATCH_SIZE)
        for (batch in signalBatches) {
            val outcome = postBatchWithRetry("$trimmedUrl/api/v1/evals/signal", batch)
            when (outcome) {
                is BatchOutcome.Accepted -> {
                    flushedTotal += batch.size
                    batch.forEach { idsToRemove += it.eventId }
                    outcome.policy?.let { latestPolicy = it }
                }
                is BatchOutcome.Poisoned -> {
                    droppedMalformedCount += batch.size
                    batch.forEach { idsToRemove += it.eventId }
                    lastError = outcome.message
                }
                is BatchOutcome.RetryExhausted -> {
                    lastError = outcome.message
                }
            }
        }

        val remaining = queueMutex.withLock {
            if (idsToRemove.isNotEmpty()) {
                val current = readQueueEntriesLocked()
                val kept = current.filterNot { it.eventId in idsToRemove }
                rewriteAtomicLocked(kept.map { it.rawLine })
                kept.size
            } else {
                readQueueEntriesLocked().size
            }
        }

        latestPolicy?.let { onPolicyUpdated(it) }

        EvalFlushResult(
            flushedCount = flushedTotal,
            remainingCount = remaining,
            droppedMalformedCount = droppedMalformedCount,
            updatedPolicy = latestPolicy,
            lastError = lastError,
        )
    }

    override suspend fun checkHealth(baseUrl: String): ServerHealthResult = withContext(ioDispatcher) {
        val trimmedUrl = baseUrl.trim().trimEnd('/')
        if (trimmedUrl.isBlank()) {
            return@withContext ServerHealthResult(ok = false, errorMessage = "Enter a server URL first")
        }
        val trace = TraceContextHelper.createTraceContext()
        val request = Request.Builder()
            .url("$trimmedUrl/health")
            .header("traceparent", trace.traceparent)
            .get()
            .build()

        try {
            client.newCall(request).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    return@withContext ServerHealthResult(
                        ok = false,
                        errorMessage = "HTTP ${resp.code}",
                    )
                }
                val obj = json.parseToJsonElement(bodyStr).jsonObject
                val provider = (obj["activeProvider"] as? JsonPrimitive)?.contentOrNull
                    ?: (obj["provider"] as? JsonPrimitive)?.contentOrNull
                val policyObj = obj["activePolicy"] as? JsonObject
                val parsedPolicy = policyObj?.let { RemoteMemoryCodec.jsonToPolicy(it) }
                val rev = (obj["policyRevision"] as? JsonPrimitive)?.intOrNull
                    ?: parsedPolicy?.revision
                parsedPolicy?.let { onPolicyUpdated(it) }
                ServerHealthResult(
                    ok = true,
                    activeProvider = provider,
                    policyRevision = rev,
                    activePolicy = parsedPolicy,
                )
            }
        } catch (err: Throwable) {
            ServerHealthResult(ok = false, errorMessage = err.message ?: err::class.simpleName)
        }
    }

    private sealed interface BatchOutcome {
        data class Accepted(val policy: AgentBehaviorPolicy?) : BatchOutcome
        data class Poisoned(val message: String) : BatchOutcome
        data class RetryExhausted(val message: String) : BatchOutcome
    }

    private suspend fun postBatchWithRetry(url: String, batch: List<QueuedEntry>): BatchOutcome {
        val bodyJson = buildJsonObject {
            put("items", buildJsonArray {
                batch.forEach { add(it.payload) }
            })
        }
        val rawBody = json.encodeToString(JsonObject.serializer(), bodyJson)
        val maxAttempts = backoffDelaysMs.size + 1

        var lastMessage = "Unknown upload error"
        for (attempt in 0 until maxAttempts) {
            val trace = TraceContextHelper.createTraceContext()
            val request = Request.Builder()
                .url(url)
                .header("traceparent", trace.traceparent)
                .post(rawBody.toRequestBody("application/json; charset=utf-8".toMediaType()))
                .build()

            try {
                client.newCall(request).execute().use { resp ->
                    val respText = resp.body?.string().orEmpty()
                    if (resp.isSuccessful) {
                        val policy = RemoteMemoryCodec.parseJsonObject(respText)
                            ?.get("activePolicy")
                            ?.let { it as? JsonObject }
                            ?.let { RemoteMemoryCodec.jsonToPolicy(it) }
                        return BatchOutcome.Accepted(policy)
                    }
                    if (resp.code in setOf(400, 413, 422)) {
                        return BatchOutcome.Poisoned("HTTP ${resp.code}")
                    }
                    lastMessage = "HTTP ${resp.code}"
                }
            } catch (err: IOException) {
                lastMessage = err.message ?: err::class.simpleName.orEmpty()
            }

            if (attempt < backoffDelaysMs.size) {
                val backoffMs = backoffDelaysMs[attempt]
                if (backoffMs > 0L) delay(backoffMs)
            }
        }
        return BatchOutcome.RetryExhausted(lastMessage)
    }

    private data class QueuedEntry(
        val kind: String,
        val eventId: String,
        val payload: JsonObject,
        val rawLine: String,
    )

    private fun readQueueEntriesLocked(): List<QueuedEntry> {
        if (!queueFile.exists()) return emptyList()
        val lines = runCatching { queueFile.readLines(Charsets.UTF_8) }.getOrDefault(emptyList())
        return lines.mapNotNull { line ->
            val trimmed = line.trim()
            if (trimmed.isEmpty()) return@mapNotNull null
            runCatching {
                val obj = json.parseToJsonElement(trimmed).jsonObject
                QueuedEntry(
                    kind = obj["kind"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                    eventId = obj["eventId"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                    payload = obj["payload"]?.jsonObject ?: return@mapNotNull null,
                    rawLine = trimmed,
                )
            }.getOrNull()
        }
    }

    private fun appendBoundedLineLocked(newLine: String): Int {
        val currentLines = readQueueEntriesLocked().map { it.rawLine }.toMutableList()
        currentLines += newLine

        while (currentLines.size > MAX_QUEUE_LINES || totalBytes(currentLines) > MAX_QUEUE_BYTES) {
            if (currentLines.size <= 1) break
            currentLines.removeAt(0)
        }
        rewriteAtomicLocked(currentLines)
        return currentLines.size
    }

    private fun totalBytes(lines: List<String>): Int =
        lines.sumOf { it.toByteArray(Charsets.UTF_8).size + 1 }

    private fun rewriteAtomicLocked(lines: List<String>) {
        queueFile.parentFile?.mkdirs()
        val tmpFile = File(queueFile.parentFile, "${queueFile.name}.tmp")
        tmpFile.writeText(
            if (lines.isEmpty()) "" else lines.joinToString("\n") + "\n",
            Charsets.UTF_8,
        )
        if (!tmpFile.renameTo(queueFile)) {
            queueFile.writeText(tmpFile.readText(Charsets.UTF_8), Charsets.UTF_8)
            tmpFile.delete()
        }
    }

    companion object {
        const val MAX_QUEUE_LINES: Int = 500
        const val MAX_QUEUE_BYTES: Int = 524_288
        const val MAX_BATCH_SIZE: Int = 50

        fun defaultEvalClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .writeTimeout(5, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build()
    }
}
