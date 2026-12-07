package com.pocketchef.demo.data

import com.pocketchef.demo.domain.a2ui.A2UiAgentTransport
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.StoryPlaybackTurn
import com.pocketchef.demo.domain.engine.ChefEngineState
import com.pocketchef.demo.domain.engine.ChefEngineStepResult
import com.pocketchef.demo.domain.engine.LocalChefAgentEngine
import com.pocketchef.demo.domain.model.RelationshipMemory
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

class LocalChefAgentTransport(
    private val frameDelayMs: Long = 85L,
) : A2UiAgentTransport {

    private val stateLock = Any()
    private var engineState: ChefEngineState = ChefEngineState()

    override fun startSession(): Flow<String> = emitResult {
        LocalChefAgentEngine.startSession()
    }

    override fun sendMessage(userText: String): Flow<String> = emitResult {
        LocalChefAgentEngine.handleUserMessage(engineState, userText)
    }

    override fun sendAction(action: A2UiClientActionEnvelope): Flow<String> = emitResult {
        LocalChefAgentEngine.handleAction(engineState, action)
    }

    override fun startSpeedDate(): Flow<String> = emitResult {
        LocalChefAgentEngine.startSpeedDate(engineState)
    }

    override fun storyPlaybackScript(storyId: String): List<StoryPlaybackTurn> =
        LocalChefAgentEngine.storyPlaybackScript(storyId)

    override fun forgetFact(factId: String): Flow<String> = emitResult {
        LocalChefAgentEngine.forgetFact(engineState, factId)
    }

    override fun resetToDayOne(): Flow<String> = emitResult {
        LocalChefAgentEngine.resetToDayOne(engineState)
    }

    override fun currentMemorySnapshot(): RelationshipMemory = synchronized(stateLock) {
        engineState.memory
    }

    private fun emitResult(block: () -> ChefEngineStepResult): Flow<String> = flow {
        val step = synchronized(stateLock) {
            val result = block()
            engineState = result.nextState
            result
        }
        step.frames.forEachIndexed { index, frame ->
            if (index > 0 && frameDelayMs > 0L) {
                delay(frameDelayMs)
            }
            emit(frame)
        }
    }
}
