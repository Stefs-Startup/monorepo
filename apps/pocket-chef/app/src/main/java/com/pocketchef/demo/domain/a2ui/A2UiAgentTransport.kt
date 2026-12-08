package com.pocketchef.demo.domain.a2ui

import com.pocketchef.demo.domain.model.AgentBehaviorPolicy
import com.pocketchef.demo.domain.model.RelationshipMemory
import com.pocketchef.demo.domain.model.TurnEvalMeta
import kotlinx.coroutines.flow.Flow

sealed interface A2UiStreamEvent {
    data class Frame(val rawJson: String) : A2UiStreamEvent
    data class TurnMeta(val meta: TurnEvalMeta) : A2UiStreamEvent
    data class MemorySync(val memory: RelationshipMemory) : A2UiStreamEvent
    data class FallbackNotice(val message: String) : A2UiStreamEvent
}

/**
 * Pure JSONL transport boundary for A2UI v1.0 streams.
 * Local builds emit frames from LocalChefAgentEngine; remote builds stream identical
 * SSE JSONL payloads from @cmp/pocket-chef-api without changing A2UiSurfaceStore or the renderer.
 */
interface A2UiAgentTransport {
    fun startSession(): Flow<A2UiStreamEvent>
    fun restoreSessionFlow(): Flow<A2UiStreamEvent> = startSession()
    fun sendMessage(userText: String): Flow<A2UiStreamEvent>
    fun sendAction(action: A2UiClientActionEnvelope): Flow<A2UiStreamEvent>
    fun forgetFact(factId: String): Flow<A2UiStreamEvent>
    fun resetToDayOne(): Flow<A2UiStreamEvent>
    fun applyCalibration(policy: AgentBehaviorPolicy)
    fun restoreState(memory: RelationshipMemory, policy: AgentBehaviorPolicy = AgentBehaviorPolicy())
    fun currentMemorySnapshot(): RelationshipMemory
    fun currentPolicy(): AgentBehaviorPolicy
}
