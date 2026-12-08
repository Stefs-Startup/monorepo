package com.pocketchef.demo.ui

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.pocketchef.demo.data.DataStoreServerConfigRepository
import com.pocketchef.demo.data.EvalReporter
import com.pocketchef.demo.data.InMemoryServerConfigRepository
import com.pocketchef.demo.data.LocalChefAgentTransport
import com.pocketchef.demo.data.NoOpEvalReporter
import com.pocketchef.demo.data.OkHttpRemoteEvalClient
import com.pocketchef.demo.data.PersistedAppConfig
import com.pocketchef.demo.data.RemoteSseA2UiTransport
import com.pocketchef.demo.data.ServerConfigRepository
import com.pocketchef.demo.data.SwitchableChefTransport
import com.pocketchef.demo.domain.a2ui.A2UiAgentTransport
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiStoreState
import com.pocketchef.demo.domain.a2ui.A2UiStreamEvent
import com.pocketchef.demo.domain.a2ui.A2UiSurfaceStore
import com.pocketchef.demo.domain.a2ui.MY_KITCHEN_SURFACE_ID
import com.pocketchef.demo.domain.model.AgentBehaviorPolicy
import com.pocketchef.demo.domain.model.ConnectionState
import com.pocketchef.demo.domain.model.EvalRating
import com.pocketchef.demo.domain.model.EvalTag
import com.pocketchef.demo.domain.model.ImplicitSignalEvent
import com.pocketchef.demo.domain.model.RelationshipMemory
import com.pocketchef.demo.domain.model.TransportMode
import com.pocketchef.demo.domain.model.TurnEvalMeta
import com.pocketchef.demo.domain.model.TurnFeedbackSubmission
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.time.Instant
import java.util.UUID
import java.util.concurrent.atomic.AtomicReference

enum class AppTab(val label: String) {
    CHEF("Chef"),
    MY_KITCHEN("My Kitchen"),
}

sealed interface ChatTimelineItem {
    val id: String

    data class UserMessage(
        override val id: String,
        val text: String,
    ) : ChatTimelineItem

    data class AgentSurface(
        override val id: String,
        val surfaceId: String,
    ) : ChatTimelineItem
}

data class TurnFeedbackUiState(
    val rating: EvalRating? = null,
    val selectedTags: Set<EvalTag> = emptySet(),
    val comment: String = "",
    val submitted: Boolean = false,
    val queuedOffline: Boolean = false,
)

data class PocketChefUiState(
    val activeTab: AppTab = AppTab.CHEF,
    val storeState: A2UiStoreState = A2UiStoreState(),
    val chatTimeline: List<ChatTimelineItem> = emptyList(),
    val memory: RelationshipMemory = RelationshipMemory.empty(),
    val isStreaming: Boolean = false,
    val unseenKitchenCount: Int = 0,
    val memorySheetOpen: Boolean = false,
    val xraySheetOpen: Boolean = false,
    val serverSettingsOpen: Boolean = false,
    val connectionState: ConnectionState = ConnectionState.LOCAL_ONLY,
    val transportMode: TransportMode = TransportMode.AUTO_REMOTE,
    val serverUrl: String = "",
    val activePolicy: AgentBehaviorPolicy = AgentBehaviorPolicy(),
    val turnMetas: Map<String, TurnEvalMeta> = emptyMap(),
    val latestTurnMeta: TurnEvalMeta? = null,
    val turnFeedback: Map<String, TurnFeedbackUiState> = emptyMap(),
    val pendingEvalCount: Int = 0,
    val healthCheckStatus: String? = null,
    val isCheckingHealth: Boolean = false,
    val isFlushingEvals: Boolean = false,
    val fallbackNotice: String? = null,
)

class RuntimeConnectionRefs(
    initialUrl: String = "",
    initialMode: TransportMode = TransportMode.AUTO_REMOTE,
    initialSessionId: String = UUID.randomUUID().toString(),
) {
    val serverUrl = AtomicReference(initialUrl)
    val transportMode = AtomicReference(initialMode)
    val sessionId = AtomicReference(initialSessionId)
    val connectionState = MutableStateFlow(
        if (initialMode == TransportMode.LOCAL_ONLY || initialUrl.isBlank()) {
            ConnectionState.LOCAL_ONLY
        } else {
            ConnectionState.LIVE_SERVER
        },
    )
    val remotePolicyUpdates = MutableStateFlow<AgentBehaviorPolicy?>(null)
    val remoteTurnCompletedTick = MutableStateFlow(0)
}

class PocketChefViewModel(
    private val transport: A2UiAgentTransport,
    private val configRepository: ServerConfigRepository = InMemoryServerConfigRepository(),
    private val evalReporter: EvalReporter = NoOpEvalReporter,
    private val runtimeRefs: RuntimeConnectionRefs? = null,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) : ViewModel() {

    @Suppress("unused")
    constructor() : this(LocalChefAgentTransport(frameDelayMs = 85L))

    private val _uiState = MutableStateFlow(PocketChefUiState())
    val uiState: StateFlow<PocketChefUiState> = _uiState.asStateFlow()

    private val turnMutex = Mutex()
    private var nextUserBubbleSeq: Int = 1
    private var activeSessionId: String = UUID.randomUUID().toString()

    init {
        runtimeRefs?.let { refs ->
            viewModelScope.launch {
                refs.connectionState.collect { conn ->
                    _uiState.update { it.copy(connectionState = conn) }
                }
            }
            viewModelScope.launch {
                refs.remotePolicyUpdates.collect { policy ->
                    if (policy != null && policy.revision >= _uiState.value.activePolicy.revision) {
                        transport.applyCalibration(policy)
                        _uiState.update { it.copy(activePolicy = policy) }
                        configRepository.saveBehaviorPolicy(policy)
                    }
                }
            }
            viewModelScope.launch {
                refs.remoteTurnCompletedTick.collect { tick ->
                    if (tick > 0) {
                        flushEvalQueueInternal()
                    }
                }
            }
        }

        viewModelScope.launch {
            turnMutex.withLock {
                val config = withTimeoutOrNull(1000L) { configRepository.loadConfig() }
                    ?: PersistedAppConfig(sessionId = UUID.randomUUID().toString())
                activeSessionId = config.sessionId.ifBlank { UUID.randomUUID().toString() }
                runtimeRefs?.serverUrl?.set(config.serverUrl)
                runtimeRefs?.transportMode?.set(config.transportMode)
                runtimeRefs?.sessionId?.set(activeSessionId)

                val initialConn = computeBaselineConnectionState(config.serverUrl, config.transportMode)
                runtimeRefs?.connectionState?.value = initialConn

                transport.restoreState(config.relationshipMemory, config.behaviorPolicy)
                val pending = evalReporter.pendingCount()
                _uiState.update {
                    it.copy(
                        serverUrl = config.serverUrl,
                        transportMode = config.transportMode,
                        activePolicy = config.behaviorPolicy,
                        memory = config.relationshipMemory,
                        connectionState = initialConn,
                        pendingEvalCount = pending,
                        fallbackNotice = if (config.corruptMemoryRecovered) {
                            "Recovered cleanly from damaged local storage — started fresh."
                        } else null,
                    )
                }

                val hasRestoredData = config.memoryRestoredFromDisk && (
                    config.relationshipMemory.learnedFacts.isNotEmpty() ||
                        config.relationshipMemory.culinaryNotes.isNotEmpty() ||
                        config.relationshipMemory.graduatedModules.isNotEmpty()
                    )
                if (hasRestoredData) {
                    collectStream(transport.restoreSessionFlow(), clearFallbackNotice = false)
                } else {
                    collectStream(transport.startSession(), clearFallbackNotice = false)
                }
            }
            flushEvalQueueInternal()
        }
    }

    fun selectTab(tab: AppTab) {
        _uiState.update { state ->
            state.copy(
                activeTab = tab,
                unseenKitchenCount = if (tab == AppTab.MY_KITCHEN) 0 else state.unseenKitchenCount,
            )
        }
    }

    fun sendUserMessage(rawText: String) {
        val trimmed = rawText.trim()
        if (trimmed.isEmpty()) return
        viewModelScope.launch {
            turnMutex.withLock {
                appendUserBubble(trimmed)
                collectStream(transport.sendMessage(trimmed))
            }
        }
    }

    fun onA2UiAction(envelope: A2UiClientActionEnvelope) {
        if (envelope.action.name == "nav.openChef") {
            selectTab(AppTab.CHEF)
            return
        }
        viewModelScope.launch {
            turnMutex.withLock {
                dispatchActionInternal(envelope)
            }
        }
    }

    fun forgetFact(factId: String) {
        viewModelScope.launch {
            turnMutex.withLock {
                recordSignalAsync(
                    signalType = "fact_forgotten",
                    turnId = latestTurnSurfaceId(),
                    value = factId,
                )
                collectStream(transport.forgetFact(factId))
            }
        }
    }

    fun resetToDayOne() {
        viewModelScope.launch {
            turnMutex.withLock {
                activeSessionId = configRepository.clearSessionAndMemory()
                runtimeRefs?.sessionId?.set(activeSessionId)
                _uiState.update {
                    it.copy(
                        activeTab = AppTab.CHEF,
                        chatTimeline = emptyList(),
                        unseenKitchenCount = 0,
                        memorySheetOpen = false,
                        turnMetas = emptyMap(),
                        turnFeedback = emptyMap(),
                        latestTurnMeta = null,
                        fallbackNotice = null,
                    )
                }
                collectStream(transport.resetToDayOne())
            }
        }
    }

    fun setMemorySheetOpen(open: Boolean) {
        _uiState.update { it.copy(memorySheetOpen = open) }
    }

    fun setXraySheetOpen(open: Boolean) {
        _uiState.update { it.copy(xraySheetOpen = open) }
    }

    fun setServerSettingsOpen(open: Boolean) {
        _uiState.update { it.copy(serverSettingsOpen = open) }
        if (open) {
            viewModelScope.launch {
                val pending = evalReporter.pendingCount()
                _uiState.update { it.copy(pendingEvalCount = pending) }
            }
        }
    }

    fun updateServerConfig(url: String, mode: TransportMode) {
        viewModelScope.launch {
            val normalized = DataStoreServerConfigRepository.normalizeServerUrl(url)
            configRepository.saveServerUrl(normalized)
            configRepository.saveTransportMode(mode)
            runtimeRefs?.serverUrl?.set(normalized)
            runtimeRefs?.transportMode?.set(mode)
            val nextConn = computeBaselineConnectionState(normalized, mode)
            runtimeRefs?.connectionState?.value = nextConn
            _uiState.update {
                it.copy(
                    serverUrl = normalized,
                    transportMode = mode,
                    connectionState = nextConn,
                    healthCheckStatus = null,
                    fallbackNotice = null,
                )
            }
        }
    }

    fun testServerConnection(candidateUrl: String = _uiState.value.serverUrl) {
        viewModelScope.launch {
            val normalized = DataStoreServerConfigRepository.normalizeServerUrl(candidateUrl)
            _uiState.update { it.copy(isCheckingHealth = true, healthCheckStatus = "Checking $normalized...") }
            val result = evalReporter.checkHealth(normalized)
            val statusText = if (result.ok) {
                val provider = result.activeProvider ?: "remote"
                val rev = result.policyRevision ?: _uiState.value.activePolicy.revision
                "Connected • provider=$provider • calibration v$rev"
            } else {
                "Unavailable: ${result.errorMessage ?: "connection failed"}"
            }
            if (result.ok && result.activePolicy != null) {
                applyPolicySynchronously(result.activePolicy)
            }
            _uiState.update {
                it.copy(
                    isCheckingHealth = false,
                    healthCheckStatus = statusText,
                    connectionState = if (result.ok && _uiState.value.transportMode == TransportMode.AUTO_REMOTE) {
                        ConnectionState.LIVE_SERVER
                    } else {
                        it.connectionState
                    },
                )
            }
        }
    }

    fun selectTurnRating(surfaceId: String, rating: EvalRating) {
        if (rating == EvalRating.HELPFUL) {
            _uiState.update { state ->
                val current = state.turnFeedback[surfaceId] ?: TurnFeedbackUiState()
                state.copy(
                    turnFeedback = state.turnFeedback + (
                        surfaceId to current.copy(rating = EvalRating.HELPFUL)
                        ),
                )
            }
            submitTurnFeedback(surfaceId)
        } else {
            _uiState.update { state ->
                val current = state.turnFeedback[surfaceId] ?: TurnFeedbackUiState()
                state.copy(
                    turnFeedback = state.turnFeedback + (
                        surfaceId to current.copy(rating = EvalRating.COACH)
                        ),
                )
            }
        }
    }

    fun toggleTurnFeedbackTag(surfaceId: String, tag: EvalTag) {
        _uiState.update { state ->
            val current = state.turnFeedback[surfaceId] ?: TurnFeedbackUiState(rating = EvalRating.COACH)
            val nextTags = if (tag in current.selectedTags) {
                current.selectedTags - tag
            } else {
                current.selectedTags + tag
            }
            state.copy(
                turnFeedback = state.turnFeedback + (surfaceId to current.copy(selectedTags = nextTags)),
            )
        }
    }

    fun updateTurnFeedbackComment(surfaceId: String, comment: String) {
        val capped = comment.take(240)
        _uiState.update { state ->
            val current = state.turnFeedback[surfaceId] ?: TurnFeedbackUiState(rating = EvalRating.COACH)
            state.copy(
                turnFeedback = state.turnFeedback + (surfaceId to current.copy(comment = capped)),
            )
        }
    }

    fun submitTurnFeedback(surfaceId: String) {
        val stateSnapshot = _uiState.value
        val currentFb = stateSnapshot.turnFeedback[surfaceId] ?: return
        val rating = currentFb.rating ?: return
        val turnMeta = stateSnapshot.turnMetas[surfaceId]
        val submission = TurnFeedbackSubmission(
            eventId = "fb_${UUID.randomUUID()}",
            sessionId = activeSessionId,
            turnId = turnMeta?.turnId ?: surfaceId,
            rating = rating,
            tags = currentFb.selectedTags.toList(),
            comment = currentFb.comment.take(240),
            agentMode = turnMeta?.agentMode ?: "local_fallback",
            userTurnNumber = stateSnapshot.memory.userTurnCount,
            timestampIso = Instant.now().toString(),
        )

        // Synchronous local calibration before network upload completes (REQ-PC-15)
        val calibratedPolicy = stateSnapshot.activePolicy.applyLocalFeedback(submission)
        transport.applyCalibration(calibratedPolicy)

        _uiState.update { state ->
            state.copy(
                activePolicy = calibratedPolicy,
                turnFeedback = state.turnFeedback + (
                    surfaceId to currentFb.copy(
                        submitted = true,
                        queuedOffline = state.serverUrl.isBlank() || state.transportMode == TransportMode.LOCAL_ONLY,
                    )
                    ),
            )
        }

        viewModelScope.launch {
            configRepository.saveBehaviorPolicy(calibratedPolicy)
            val enqueued = evalReporter.enqueueFeedback(submission)
            _uiState.update { it.copy(pendingEvalCount = enqueued.pendingCount) }

            val url = _uiState.value.serverUrl
            val mode = _uiState.value.transportMode
            if (url.isNotBlank() && mode == TransportMode.AUTO_REMOTE) {
                val flushResult = evalReporter.flushPending(url)
                flushResult.updatedPolicy?.let { applyPolicySynchronously(it) }
                val stillQueued = flushResult.remainingCount > 0
                _uiState.update { state ->
                    val existing = state.turnFeedback[surfaceId] ?: currentFb
                    state.copy(
                        pendingEvalCount = flushResult.remainingCount,
                        turnFeedback = state.turnFeedback + (
                            surfaceId to existing.copy(
                                submitted = true,
                                queuedOffline = stillQueued,
                            )
                            ),
                    )
                }
            }
        }
    }

    fun flushEvalQueueNow() {
        viewModelScope.launch {
            flushEvalQueueInternal()
        }
    }

    private suspend fun flushEvalQueueInternal() {
        val url = _uiState.value.serverUrl
        val mode = _uiState.value.transportMode
        if (url.isBlank() || mode == TransportMode.LOCAL_ONLY) {
            val count = evalReporter.pendingCount()
            _uiState.update { it.copy(pendingEvalCount = count) }
            return
        }
        _uiState.update { it.copy(isFlushingEvals = true) }
        try {
            val res = evalReporter.flushPending(url)
            res.updatedPolicy?.let { applyPolicySynchronously(it) }
            _uiState.update { it.copy(pendingEvalCount = res.remainingCount) }
        } finally {
            _uiState.update { it.copy(isFlushingEvals = false) }
        }
    }

    private suspend fun applyPolicySynchronously(policy: AgentBehaviorPolicy) {
        if (policy.revision >= _uiState.value.activePolicy.revision) {
            transport.applyCalibration(policy)
            _uiState.update { it.copy(activePolicy = policy) }
            configRepository.saveBehaviorPolicy(policy)
        }
    }

    private suspend fun dispatchActionInternal(envelope: A2UiClientActionEnvelope) {
        val beforeGraduated = _uiState.value.memory.graduatedModules.size
        _uiState.update { state ->
            state.copy(storeState = A2UiSurfaceStore.recordClientAction(state.storeState, envelope))
        }
        recordImplicitSignalForAction(envelope)

        if (envelope.action.name == "chat.reply") {
            val replyText = envelope.action.context["text"]?.jsonPrimitive?.contentOrNull.orEmpty()
            if (replyText.isNotBlank()) {
                appendUserBubble(replyText)
            }
        }

        collectStream(transport.sendAction(envelope))
        val afterGraduated = _uiState.value.memory.graduatedModules.size
        if (afterGraduated > beforeGraduated && _uiState.value.activeTab == AppTab.CHEF) {
            _uiState.update { it.copy(unseenKitchenCount = it.unseenKitchenCount + (afterGraduated - beforeGraduated)) }
        }
    }

    private fun recordImplicitSignalForAction(envelope: A2UiClientActionEnvelope) {
        val name = envelope.action.name
        val ctx = envelope.action.context
        val turnId = envelope.action.surfaceId
        when (name) {
            "chat.reply" -> recordSignalAsync(
                signalType = "reply_chip_tapped",
                turnId = turnId,
                value = ctx["text"]?.jsonPrimitive?.contentOrNull,
            )
            "recipe.start", "recipe.pick" -> recordSignalAsync(
                signalType = "recipe_started",
                turnId = turnId,
                value = ctx["recipeId"]?.jsonPrimitive?.contentOrNull,
            )
            "plan.toggleStep" -> recordSignalAsync(
                signalType = "step_toggled",
                turnId = turnId,
                value = ctx["stepId"]?.jsonPrimitive?.contentOrNull,
            )
            "notes.save" -> recordSignalAsync(
                signalType = "note_saved",
                turnId = turnId,
                value = ctx["noteId"]?.jsonPrimitive?.contentOrNull,
            )
            "spot.pick" -> recordSignalAsync(
                signalType = "spot_picked",
                turnId = turnId,
                value = ctx["venueId"]?.jsonPrimitive?.contentOrNull,
            )
            "spot.veto" -> recordSignalAsync(
                signalType = "spot_vetoed",
                turnId = turnId,
                value = ctx["venueId"]?.jsonPrimitive?.contentOrNull,
                attributes = mapOf("reason" to ctx["reason"]?.jsonPrimitive?.contentOrNull.orEmpty()),
            )
            "surface.graduate" -> recordSignalAsync(
                signalType = "graduation_accepted",
                turnId = turnId,
                value = ctx["moduleId"]?.jsonPrimitive?.contentOrNull,
            )
            "surface.declineGraduate" -> recordSignalAsync(
                signalType = "graduation_declined",
                turnId = turnId,
                value = ctx["moduleId"]?.jsonPrimitive?.contentOrNull,
            )
        }
    }

    private fun recordSignalAsync(
        signalType: String,
        turnId: String,
        value: String? = null,
        attributes: Map<String, String> = emptyMap(),
    ) {
        viewModelScope.launch(ioDispatcher) {
            val signal = ImplicitSignalEvent(
                eventId = "sig_${UUID.randomUUID()}",
                sessionId = activeSessionId,
                turnId = turnId,
                signalType = signalType,
                value = value,
                attributes = attributes,
                timestampIso = Instant.now().toString(),
            )
            evalReporter.enqueueSignal(signal)
            val count = evalReporter.pendingCount()
            _uiState.update { it.copy(pendingEvalCount = count) }
        }
    }

    private suspend fun collectStream(
        stream: Flow<A2UiStreamEvent>,
        clearFallbackNotice: Boolean = true,
    ) {
        val startedMs = System.currentTimeMillis()
        var latestTurnSurfaceId: String? = null
        var pendingMeta: TurnEvalMeta? = null

        _uiState.update {
            it.copy(
                isStreaming = true,
                fallbackNotice = if (clearFallbackNotice) null else it.fallbackNotice,
            )
        }
        try {
            stream.collect { event ->
                when (event) {
                    is A2UiStreamEvent.Frame -> {
                        _uiState.update { state ->
                            val reduced = A2UiSurfaceStore.applyRawServerFrame(state.storeState, event.rawJson)
                            if (reduced.error != null) {
                                recordSignalAsync(
                                    signalType = "wire_error",
                                    turnId = latestTurnSurfaceId ?: "unknown",
                                    value = reduced.error,
                                )
                            }
                            val createdTurnSurface = reduced.createdSurfaceId?.takeIf { it != MY_KITCHEN_SURFACE_ID }
                            if (createdTurnSurface != null) {
                                latestTurnSurfaceId = createdTurnSurface
                            }
                            val nextTimeline = if (createdTurnSurface != null &&
                                state.chatTimeline.none { it is ChatTimelineItem.AgentSurface && it.surfaceId == createdTurnSurface }
                            ) {
                                state.chatTimeline + ChatTimelineItem.AgentSurface(id = "agent_$createdTurnSurface", surfaceId = createdTurnSurface)
                            } else {
                                state.chatTimeline
                            }
                            val metaSnapshot = pendingMeta
                            val updatedMetas = if (createdTurnSurface != null && metaSnapshot != null) {
                                state.turnMetas + (createdTurnSurface to metaSnapshot)
                            } else {
                                state.turnMetas
                            }
                            state.copy(
                                activeTab = if (createdTurnSurface != null) AppTab.CHEF else state.activeTab,
                                storeState = reduced.state,
                                chatTimeline = nextTimeline,
                                turnMetas = updatedMetas,
                            )
                        }
                    }

                    is A2UiStreamEvent.TurnMeta -> {
                        pendingMeta = event.meta
                        _uiState.update { state ->
                            val targetKey = latestTurnSurfaceId ?: event.meta.turnId
                            state.copy(
                                latestTurnMeta = event.meta,
                                turnMetas = state.turnMetas + (targetKey to event.meta) + (event.meta.turnId to event.meta),
                            )
                        }
                    }

                    is A2UiStreamEvent.MemorySync -> {
                        _uiState.update { it.copy(memory = event.memory) }
                    }

                    is A2UiStreamEvent.FallbackNotice -> {
                        _uiState.update { it.copy(fallbackNotice = event.message) }
                    }
                }
            }
        } finally {
            val snapshot = transport.currentMemorySnapshot()
            val policySnapshot = transport.currentPolicy()
            val elapsedMs = (System.currentTimeMillis() - startedMs).coerceAtLeast(0L)
            configRepository.saveMemory(snapshot)
            configRepository.saveBehaviorPolicy(policySnapshot)
            _uiState.update { state ->
                state.copy(
                    isStreaming = false,
                    memory = snapshot,
                    activePolicy = policySnapshot,
                )
            }
            if (latestTurnSurfaceId != null && latestTurnSurfaceId != "turn_1") {
                recordSignalAsync(
                    signalType = "turn_latency_ms",
                    turnId = latestTurnSurfaceId!!,
                    value = elapsedMs.toString(),
                )
            }
        }
    }

    private fun appendUserBubble(text: String) {
        val id = "user_${nextUserBubbleSeq++}"
        _uiState.update { state ->
            state.copy(chatTimeline = state.chatTimeline + ChatTimelineItem.UserMessage(id = id, text = text))
        }
    }

    private fun latestTurnSurfaceId(): String =
        _uiState.value.chatTimeline
            .filterIsInstance<ChatTimelineItem.AgentSurface>()
            .lastOrNull()?.surfaceId ?: "turn_1"

    private fun computeBaselineConnectionState(url: String, mode: TransportMode): ConnectionState = when {
        mode == TransportMode.LOCAL_ONLY || url.isBlank() -> ConnectionState.LOCAL_ONLY
        else -> ConnectionState.LIVE_SERVER
    }

    companion object {
        fun factory(context: Context): ViewModelProvider.Factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                val appContext = context.applicationContext
                val refs = RuntimeConnectionRefs()
                val configRepo = DataStoreServerConfigRepository(appContext)
                val localTransport = LocalChefAgentTransport(frameDelayMs = 85L)
                val remoteTransport = RemoteSseA2UiTransport(
                    baseUrlProvider = { refs.serverUrl.get() },
                    sessionIdProvider = { refs.sessionId.get() },
                )
                val switchable = SwitchableChefTransport(
                    remoteTransport = remoteTransport,
                    localTransport = localTransport,
                    baseUrlProvider = { refs.serverUrl.get() },
                    transportModeProvider = { refs.transportMode.get() },
                    onConnectionStateChanged = { refs.connectionState.value = it },
                    onRemoteTurnCompleted = { refs.remoteTurnCompletedTick.value += 1 },
                )
                val evalClient = OkHttpRemoteEvalClient(
                    queueFile = File(appContext.filesDir, "eval_queue.jsonl"),
                    onPolicyUpdated = { refs.remotePolicyUpdates.value = it },
                )
                return PocketChefViewModel(
                    transport = switchable,
                    configRepository = configRepo,
                    evalReporter = evalClient,
                    runtimeRefs = refs,
                ) as T
            }
        }
    }
}
