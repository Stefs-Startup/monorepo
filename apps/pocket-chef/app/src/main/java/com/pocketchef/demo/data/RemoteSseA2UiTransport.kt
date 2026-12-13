package com.pocketchef.demo.data

import com.pocketchef.demo.domain.a2ui.A2UiAgentTransport
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiStreamEvent
import com.pocketchef.demo.domain.engine.AllergenFirewall
import com.pocketchef.demo.domain.model.AgentBehaviorPolicy
import com.pocketchef.demo.domain.model.ConnectionState
import com.pocketchef.demo.domain.model.RelationshipMemory
import com.pocketchef.demo.domain.model.TraceContextHelper
import com.pocketchef.demo.domain.model.TransportMode
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

class RemoteStreamException(message: String, cause: Throwable? = null) : IOException(message, cause)

class RemoteSseA2UiTransport(
    private val baseUrlProvider: () -> String,
    private val sessionIdProvider: () -> String,
    private val client: OkHttpClient = defaultSseClient(),
    private val firstFrameTimeoutMs: Long = 15_000L,
    private val deviceContextProvider: () -> DeviceContextWire = { DeviceContextWire() },
) : A2UiAgentTransport {

    private val stateLock = Any()
    private var memorySnapshot: RelationshipMemory = RelationshipMemory.empty()
    private var policySnapshot: AgentBehaviorPolicy = AgentBehaviorPolicy()

    override fun startSession(): Flow<A2UiStreamEvent> = streamTurn(
        inputType = "start",
        text = null,
        action = null,
        factId = null,
    )

    override fun sendMessage(userText: String): Flow<A2UiStreamEvent> = streamTurn(
        inputType = "message",
        text = userText,
        action = null,
        factId = null,
    )

    override fun sendAction(action: A2UiClientActionEnvelope): Flow<A2UiStreamEvent> = streamTurn(
        inputType = "action",
        text = null,
        action = action,
        factId = null,
    )

    override fun forgetFact(factId: String): Flow<A2UiStreamEvent> = streamTurn(
        inputType = "forget_fact",
        text = null,
        action = null,
        factId = factId,
    )

    override fun resetToDayOne(): Flow<A2UiStreamEvent> {
        val resetMem = RelationshipMemory.empty()
        synchronized(stateLock) { memorySnapshot = resetMem }
        return streamTurn(
            inputType = "reset",
            text = null,
            action = null,
            factId = null,
        )
    }

    override fun applyCalibration(policy: AgentBehaviorPolicy) {
        synchronized(stateLock) {
            policySnapshot = policy
        }
    }

    override fun restoreState(memory: RelationshipMemory, policy: AgentBehaviorPolicy) {
        synchronized(stateLock) {
            memorySnapshot = memory
            policySnapshot = policy
        }
    }

    override fun currentMemorySnapshot(): RelationshipMemory = synchronized(stateLock) {
        memorySnapshot
    }

    override fun currentPolicy(): AgentBehaviorPolicy = synchronized(stateLock) {
        policySnapshot
    }

    /**
     * Fetches canonical cross-surface session state (`GET /api/v1/sessions/:sessionId`)
     * for 1:1 Web <-> Android continuity and hydrates local memory + policy snapshots.
     */
    suspend fun fetchSession(
        sessionId: String = sessionIdProvider(),
    ): Result<RemoteSessionSnapshot> = withContext(Dispatchers.IO) {
        runCatching {
            val baseUrl = baseUrlProvider().trim().trimEnd('/')
            if (baseUrl.isBlank()) {
                throw RemoteStreamException("Server URL is blank")
            }
            val cleanId = sessionId.trim()
            if (cleanId.isBlank()) {
                throw RemoteStreamException("Session ID is blank")
            }
            val encodedId = URLEncoder.encode(cleanId, "UTF-8").replace("+", "%20")
            val trace = TraceContextHelper.createTraceContext()
            val request = Request.Builder()
                .url("$baseUrl/api/v1/sessions/$encodedId")
                .header("Accept", "application/json")
                .header("traceparent", trace.traceparent)
                .header("X-Pocket-Chef-Surface", deviceContextProvider().surface)
                .get()
                .build()

            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    throw RemoteStreamException("HTTP ${response.code} from /api/v1/sessions/$cleanId")
                }
                val rawBody = response.body?.string()
                    ?: throw RemoteStreamException("Empty response body from /api/v1/sessions/$cleanId")
                val snapshot = RemoteMemoryCodec.decodeSessionSnapshot(rawBody).getOrThrow()
                synchronized(stateLock) {
                    memorySnapshot = snapshot.memory
                    policySnapshot = snapshot.policy
                }
                snapshot
            }
        }
    }

    private fun streamTurn(
        inputType: String,
        text: String?,
        action: A2UiClientActionEnvelope?,
        factId: String?,
    ): Flow<A2UiStreamEvent> = callbackFlow {
        val baseUrl = baseUrlProvider().trim().trimEnd('/')
        if (baseUrl.isBlank()) {
            throw RemoteStreamException("Server URL is blank")
        }
        val currentMem = synchronized(stateLock) { memorySnapshot }
        val deviceCtx = deviceContextProvider()
        val payload = RemoteMemoryCodec.encodeChefStreamRequest(
            sessionId = sessionIdProvider(),
            inputType = inputType,
            text = text,
            action = action,
            factId = factId,
            memory = currentMem,
            deviceContext = deviceCtx,
        )
        val trace = TraceContextHelper.createTraceContext()
        val request = Request.Builder()
            .url("$baseUrl/api/v1/chef/stream")
            .header("Accept", "text/event-stream")
            .header("Cache-Control", "no-cache")
            .header("traceparent", trace.traceparent)
            .header("X-Pocket-Chef-Surface", deviceCtx.surface)
            .post(payload.toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()

        val call = client.newCall(request)
        val firstEventReceived = CompletableDeferred<Unit>()
        val timeoutFuture = timeoutScheduler.schedule(
            {
                if (!firstEventReceived.isCompleted) {
                    call.cancel()
                }
            },
            firstFrameTimeoutMs,
            TimeUnit.MILLISECONDS,
        )

        val ioJob = launch(Dispatchers.IO) {
            try {
                call.execute().use { response ->
                    if (!response.isSuccessful) {
                        throw RemoteStreamException("HTTP ${response.code} from /api/v1/chef/stream")
                    }
                    val source = response.body?.source()
                        ?: throw RemoteStreamException("Empty response body from /api/v1/chef/stream")

                    var eventType = "message"
                    val dataLines = mutableListOf<String>()

                    suspend fun dispatchEvent() {
                        if (dataLines.isEmpty()) {
                            eventType = "message"
                            return
                        }
                        val data = dataLines.joinToString("\n")
                        dataLines.clear()
                        firstEventReceived.complete(Unit)
                        timeoutFuture.cancel(false)

                        when (eventType) {
                            "meta" -> {
                                RemoteMemoryCodec.decodeTurnMeta(data)?.let { meta ->
                                    send(A2UiStreamEvent.TurnMeta(meta))
                                }
                            }
                            "a2ui", "message" -> {
                                val activeAllergens = synchronized(stateLock) { memorySnapshot.hardAllergens }
                                val audit = AllergenFirewall.inspectWireFrames(listOf(data), activeAllergens)
                                if (!audit.safe) {
                                    val first = audit.violations.first()
                                    throw RemoteStreamException(
                                        "AllergenFirewall blocked unsafe remote frame (${first.allergen.name}: ${first.matchedKeyword})",
                                    )
                                }
                                send(A2UiStreamEvent.Frame(data))
                            }
                            "memory" -> {
                                RemoteMemoryCodec.decodeMemoryFromEvent(data)?.let { synced ->
                                    synchronized(stateLock) { memorySnapshot = synced }
                                    send(A2UiStreamEvent.MemorySync(synced))
                                }
                            }
                            "done" -> {
                                RemoteMemoryCodec.decodeTurnMeta(data)?.let { doneMeta ->
                                    send(A2UiStreamEvent.TurnMeta(doneMeta))
                                }
                                RemoteMemoryCodec.decodeMemoryFromDoneEvent(data)?.let { synced ->
                                    synchronized(stateLock) { memorySnapshot = synced }
                                    send(A2UiStreamEvent.MemorySync(synced))
                                }
                            }
                            "error" -> {
                                val msg = RemoteMemoryCodec.parseJsonObject(data)
                                    ?.get("message")?.toString()
                                    ?: "Remote stream error"
                                throw RemoteStreamException(msg)
                            }
                        }
                        eventType = "message"
                    }

                    while (!source.exhausted()) {
                        val line = source.readUtf8Line() ?: break
                        if (line.isEmpty()) {
                            dispatchEvent()
                        } else if (line.startsWith(":")) {
                            // SSE keepalive comment
                        } else if (line.startsWith("event:")) {
                            eventType = line.removePrefix("event:").trim()
                        } else if (line.startsWith("data:")) {
                            dataLines += line.removePrefix("data:").trimStart()
                        }
                    }
                    dispatchEvent()
                    firstEventReceived.complete(Unit)
                    timeoutFuture.cancel(false)
                    close()
                }
            } catch (err: Throwable) {
                firstEventReceived.complete(Unit)
                timeoutFuture.cancel(false)
                close(err)
            }
        }

        awaitClose {
            timeoutFuture.cancel(false)
            call.cancel()
            ioJob.cancel()
        }
    }

    companion object {
        private val timeoutScheduler: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r ->
            Thread(r, "pocketchef-sse-watchdog").apply { isDaemon = true }
        }

        fun defaultSseClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .writeTimeout(5, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .build()
    }
}

class SwitchableChefTransport(
    private val remoteTransport: RemoteSseA2UiTransport,
    private val localTransport: LocalChefAgentTransport,
    private val baseUrlProvider: () -> String,
    private val transportModeProvider: () -> TransportMode,
    private val onConnectionStateChanged: (ConnectionState) -> Unit = {},
    private val onRemoteTurnCompleted: () -> Unit = {},
) : A2UiAgentTransport {

    private var activeMemory: RelationshipMemory = RelationshipMemory.empty()
    private var activePolicy: AgentBehaviorPolicy = AgentBehaviorPolicy()

    override fun startSession(): Flow<A2UiStreamEvent> = executeWithFallback(
        remoteFlow = { remoteTransport.startSession() },
        localFlow = { localTransport.startSession() },
    )

    override fun restoreSessionFlow(): Flow<A2UiStreamEvent> = flow {
        val mode = transportModeProvider()
        val url = baseUrlProvider().trim()
        onConnectionStateChanged(
            if (mode == TransportMode.LOCAL_ONLY || url.isBlank()) ConnectionState.LOCAL_ONLY
            else ConnectionState.LIVE_SERVER,
        )
        localTransport.restoreState(activeMemory, activePolicy)
        localTransport.restoreSessionFlow().collect { event ->
            if (event is A2UiStreamEvent.MemorySync) {
                activeMemory = event.memory
                remoteTransport.restoreState(activeMemory, activePolicy)
            }
            emit(event)
        }
    }

    override fun sendMessage(userText: String): Flow<A2UiStreamEvent> = executeWithFallback(
        remoteFlow = { remoteTransport.sendMessage(userText) },
        localFlow = { localTransport.sendMessage(userText) },
    )

    override fun sendAction(action: A2UiClientActionEnvelope): Flow<A2UiStreamEvent> = executeWithFallback(
        remoteFlow = { remoteTransport.sendAction(action) },
        localFlow = { localTransport.sendAction(action) },
    )

    override fun forgetFact(factId: String): Flow<A2UiStreamEvent> = executeWithFallback(
        remoteFlow = { remoteTransport.forgetFact(factId) },
        localFlow = { localTransport.forgetFact(factId) },
    )

    override fun resetToDayOne(): Flow<A2UiStreamEvent> {
        activeMemory = RelationshipMemory.empty()
        localTransport.restoreState(activeMemory, activePolicy)
        remoteTransport.restoreState(activeMemory, activePolicy)
        return executeWithFallback(
            remoteFlow = { remoteTransport.resetToDayOne() },
            localFlow = { localTransport.resetToDayOne() },
        )
    }

    override fun applyCalibration(policy: AgentBehaviorPolicy) {
        activePolicy = policy
        localTransport.applyCalibration(policy)
        remoteTransport.applyCalibration(policy)
    }

    override fun restoreState(memory: RelationshipMemory, policy: AgentBehaviorPolicy) {
        activeMemory = memory
        activePolicy = policy
        localTransport.restoreState(memory, policy)
        remoteTransport.restoreState(memory, policy)
    }

    override fun currentMemorySnapshot(): RelationshipMemory = activeMemory

    override fun currentPolicy(): AgentBehaviorPolicy = activePolicy

    private fun executeWithFallback(
        remoteFlow: () -> Flow<A2UiStreamEvent>,
        localFlow: () -> Flow<A2UiStreamEvent>,
    ): Flow<A2UiStreamEvent> = flow {
        val mode = transportModeProvider()
        val url = baseUrlProvider().trim()
        if (mode == TransportMode.LOCAL_ONLY || url.isBlank()) {
            onConnectionStateChanged(ConnectionState.LOCAL_ONLY)
            localTransport.restoreState(activeMemory, activePolicy)
            localFlow().collect { event ->
                if (event is A2UiStreamEvent.MemorySync) {
                    activeMemory = event.memory
                    remoteTransport.restoreState(activeMemory, activePolicy)
                }
                emit(event)
            }
            return@flow
        }

        remoteTransport.restoreState(activeMemory, activePolicy)
        var emittedFrames = 0
        var remoteFailed = false
        var failureMessage = ""

        try {
            remoteFlow().collect { event ->
                when (event) {
                    is A2UiStreamEvent.Frame -> {
                        emittedFrames++
                        emit(event)
                    }
                    is A2UiStreamEvent.MemorySync -> {
                        activeMemory = event.memory
                        localTransport.restoreState(activeMemory, activePolicy)
                        emit(event)
                    }
                    is A2UiStreamEvent.TurnMeta -> emit(event)
                    is A2UiStreamEvent.FallbackNotice -> emit(event)
                }
            }
        } catch (err: Throwable) {
            remoteFailed = true
            failureMessage = err.message ?: err::class.simpleName.orEmpty()
        }

        if (!remoteFailed) {
            onConnectionStateChanged(ConnectionState.LIVE_SERVER)
            onRemoteTurnCompleted()
            return@flow
        }

        onConnectionStateChanged(ConnectionState.OFFLINE_FALLBACK)
        emit(A2UiStreamEvent.FallbackNotice("Remote unavailable ($failureMessage) — switched to local Chef"))
        if (emittedFrames == 0) {
            localTransport.restoreState(activeMemory, activePolicy)
            localFlow().collect { event ->
                if (event is A2UiStreamEvent.MemorySync) {
                    activeMemory = event.memory
                    remoteTransport.restoreState(activeMemory, activePolicy)
                }
                emit(event)
            }
        }
    }
}
