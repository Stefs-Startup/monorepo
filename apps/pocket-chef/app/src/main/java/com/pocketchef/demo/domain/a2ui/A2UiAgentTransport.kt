package com.pocketchef.demo.domain.a2ui

import com.pocketchef.demo.domain.model.RelationshipMemory
import kotlinx.coroutines.flow.Flow

data class StoryPlaybackTurn(
    val userMessage: String? = null,
    val action: A2UiClientActionEnvelope? = null,
)

/**
 * Pure JSONL transport boundary for A2UI v1.0 streams.
 * Local builds emit frames from LocalChefAgentEngine; remote builds can drop in an SSE client
 * streaming identical JSONL payloads without changing A2UiSurfaceStore or the Compose renderer.
 */
interface A2UiAgentTransport {
    fun startSession(): Flow<String>
    fun sendMessage(userText: String): Flow<String>
    fun sendAction(action: A2UiClientActionEnvelope): Flow<String>
    fun startSpeedDate(): Flow<String>
    fun storyPlaybackScript(storyId: String): List<StoryPlaybackTurn>
    fun forgetFact(factId: String): Flow<String>
    fun resetToDayOne(): Flow<String>
    fun currentMemorySnapshot(): RelationshipMemory
}
