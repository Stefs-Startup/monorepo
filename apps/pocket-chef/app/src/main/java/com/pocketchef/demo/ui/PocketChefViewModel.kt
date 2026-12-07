package com.pocketchef.demo.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.pocketchef.demo.data.LocalChefAgentTransport
import com.pocketchef.demo.domain.a2ui.A2UiAgentTransport
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiStoreState
import com.pocketchef.demo.domain.a2ui.A2UiSurfaceStore
import com.pocketchef.demo.domain.a2ui.LATEST_TURN_SURFACE
import com.pocketchef.demo.domain.a2ui.MY_KITCHEN_SURFACE_ID
import com.pocketchef.demo.domain.model.RelationshipMemory
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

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

data class PocketChefUiState(
    val activeTab: AppTab = AppTab.CHEF,
    val storeState: A2UiStoreState = A2UiStoreState(),
    val chatTimeline: List<ChatTimelineItem> = emptyList(),
    val memory: RelationshipMemory = RelationshipMemory.empty(),
    val isStreaming: Boolean = false,
    val isPlayingStory: Boolean = false,
    val unseenKitchenCount: Int = 0,
    val memorySheetOpen: Boolean = false,
    val xraySheetOpen: Boolean = false,
)

class PocketChefViewModel(
    private val transport: A2UiAgentTransport,
) : ViewModel() {

    @Suppress("unused")
    constructor() : this(LocalChefAgentTransport(frameDelayMs = 85L))

    private val _uiState = MutableStateFlow(PocketChefUiState())
    val uiState: StateFlow<PocketChefUiState> = _uiState.asStateFlow()

    private val turnMutex = Mutex()
    private var activeStoryJob: Job? = null
    private var nextUserBubbleSeq: Int = 1

    init {
        viewModelScope.launch {
            turnMutex.withLock {
                collectStream(transport.startSession())
            }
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
        cancelStoryPlayback()
        viewModelScope.launch {
            turnMutex.withLock {
                appendUserBubble(trimmed)
                collectStream(transport.sendMessage(trimmed))
            }
        }
    }

    fun startSpeedDate() {
        cancelStoryPlayback()
        _uiState.update { it.copy(activeTab = AppTab.CHEF) }
        viewModelScope.launch {
            turnMutex.withLock {
                appendUserBubble("Let's do a 60-second Speed Date")
                collectStream(transport.startSpeedDate())
            }
        }
    }

    fun onA2UiAction(envelope: A2UiClientActionEnvelope) {
        if (envelope.action.name == "nav.openChef") {
            selectTab(AppTab.CHEF)
            return
        }
        cancelStoryPlayback()
        viewModelScope.launch {
            turnMutex.withLock {
                dispatchActionInternal(envelope)
            }
        }
    }

    fun playSpeedDateStory(storyId: String, stepDelayMs: Long = 520L) {
        cancelStoryPlayback()
        val script = transport.storyPlaybackScript(storyId)
        if (script.isEmpty()) return

        activeStoryJob = viewModelScope.launch {
            _uiState.update { it.copy(isPlayingStory = true, activeTab = AppTab.CHEF) }
            try {
                turnMutex.withLock {
                    _uiState.update {
                        it.copy(
                            chatTimeline = emptyList(),
                            unseenKitchenCount = 0,
                        )
                    }
                    collectStream(transport.resetToDayOne())
                }
                for (turn in script) {
                    if (stepDelayMs > 0L) delay(stepDelayMs)
                    turnMutex.withLock {
                        if (turn.userMessage != null) {
                            appendUserBubble(turn.userMessage)
                            collectStream(transport.sendMessage(turn.userMessage))
                        } else if (turn.action != null) {
                            val latestSurface = _uiState.value.chatTimeline
                                .filterIsInstance<ChatTimelineItem.AgentSurface>()
                                .lastOrNull()?.surfaceId ?: "turn_1"
                            val resolvedEnvelope = if (turn.action.action.surfaceId == LATEST_TURN_SURFACE) {
                                turn.action.copy(action = turn.action.action.copy(surfaceId = latestSurface))
                            } else {
                                turn.action
                            }
                            dispatchActionInternal(resolvedEnvelope)
                        }
                    }
                }
            } finally {
                _uiState.update { it.copy(isPlayingStory = false) }
            }
        }
    }

    fun forgetFact(factId: String) {
        cancelStoryPlayback()
        viewModelScope.launch {
            turnMutex.withLock {
                collectStream(transport.forgetFact(factId))
            }
        }
    }

    fun resetToDayOne() {
        cancelStoryPlayback()
        viewModelScope.launch {
            turnMutex.withLock {
                _uiState.update {
                    it.copy(
                        activeTab = AppTab.CHEF,
                        chatTimeline = emptyList(),
                        unseenKitchenCount = 0,
                        memorySheetOpen = false,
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

    private suspend fun dispatchActionInternal(envelope: A2UiClientActionEnvelope) {
        val beforeGraduated = _uiState.value.memory.graduatedModules.size
        _uiState.update { state ->
            state.copy(storeState = A2UiSurfaceStore.recordClientAction(state.storeState, envelope))
        }
        if (envelope.action.name == "chat.reply") {
            val replyText = envelope.action.context["text"]?.jsonPrimitive?.contentOrNull.orEmpty()
            if (replyText.isNotBlank()) {
                appendUserBubble(replyText)
            }
        } else if (envelope.action.name == "speed_date.start") {
            appendUserBubble("60-sec Speed Date")
        }
        collectStream(transport.sendAction(envelope))
        val afterGraduated = _uiState.value.memory.graduatedModules.size
        if (afterGraduated > beforeGraduated && _uiState.value.activeTab == AppTab.CHEF) {
            _uiState.update { it.copy(unseenKitchenCount = it.unseenKitchenCount + (afterGraduated - beforeGraduated)) }
        }
    }

    private suspend fun collectStream(stream: Flow<String>) {
        _uiState.update { it.copy(isStreaming = true) }
        try {
            stream.collect { rawJson ->
                _uiState.update { state ->
                    val reduced = A2UiSurfaceStore.applyRawServerFrame(state.storeState, rawJson)
                    val newSurface = reduced.createdSurfaceId
                    val createdTurn = newSurface != null && newSurface != MY_KITCHEN_SURFACE_ID
                    val nextTimeline = if (newSurface != null && newSurface != MY_KITCHEN_SURFACE_ID &&
                        state.chatTimeline.none { it is ChatTimelineItem.AgentSurface && it.surfaceId == newSurface }
                    ) {
                        state.chatTimeline + ChatTimelineItem.AgentSurface(id = "agent_$newSurface", surfaceId = newSurface)
                    } else {
                        state.chatTimeline
                    }
                    state.copy(
                        activeTab = if (createdTurn) AppTab.CHEF else state.activeTab,
                        storeState = reduced.state,
                        chatTimeline = nextTimeline,
                    )
                }
            }
        } finally {
            val snapshot = transport.currentMemorySnapshot()
            _uiState.update { state ->
                state.copy(
                    isStreaming = false,
                    memory = snapshot,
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

    private fun cancelStoryPlayback() {
        val job = activeStoryJob
        if (job != null && job.isActive) {
            job.cancel()
        }
        activeStoryJob = null
        _uiState.update { it.copy(isPlayingStory = false) }
    }
}
