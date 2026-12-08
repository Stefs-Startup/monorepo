package com.pocketchef.demo.data

import com.pocketchef.demo.domain.a2ui.A2UiAgentTransport
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiStreamEvent
import com.pocketchef.demo.domain.engine.ChefEngineState
import com.pocketchef.demo.domain.engine.ChefEngineStepResult
import com.pocketchef.demo.domain.engine.LocalChefAgentEngine
import com.pocketchef.demo.domain.model.AgentBehaviorPolicy
import com.pocketchef.demo.domain.model.RelationshipMemory
import com.pocketchef.demo.domain.model.TraceContextHelper
import com.pocketchef.demo.domain.model.TurnEvalMeta
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

class LocalChefAgentTransport(
    private val frameDelayMs: Long = 85L,
) : A2UiAgentTransport {

    private val stateLock = Any()
    private var engineState: ChefEngineState = ChefEngineState()

    override fun startSession(): Flow<A2UiStreamEvent> = emitResult(
        block = {
            val policy = engineState.policy
            LocalChefAgentEngine.startSession(policy)
        },
    )

    override fun restoreSessionFlow(): Flow<A2UiStreamEvent> = emitResult(
        block = {
            LocalChefAgentEngine.restoreSession(engineState.memory, engineState.policy)
        },
    )

    override fun sendMessage(userText: String): Flow<A2UiStreamEvent> = emitResult(
        block = { LocalChefAgentEngine.handleUserMessage(engineState, userText) },
    )

    override fun sendAction(action: A2UiClientActionEnvelope): Flow<A2UiStreamEvent> = emitResult(
        block = { LocalChefAgentEngine.handleAction(engineState, action) },
    )

    override fun forgetFact(factId: String): Flow<A2UiStreamEvent> = emitResult(
        block = { LocalChefAgentEngine.forgetFact(engineState, factId) },
    )

    override fun resetToDayOne(): Flow<A2UiStreamEvent> = emitResult(
        block = { LocalChefAgentEngine.resetToDayOne(engineState) },
    )

    override fun applyCalibration(policy: AgentBehaviorPolicy) {
        synchronized(stateLock) {
            engineState = engineState.copy(policy = policy)
        }
    }

    override fun restoreState(memory: RelationshipMemory, policy: AgentBehaviorPolicy) {
        synchronized(stateLock) {
            engineState = engineState.copy(
                memory = memory,
                policy = policy,
            )
        }
    }

    override fun currentMemorySnapshot(): RelationshipMemory = synchronized(stateLock) {
        engineState.memory
    }

    override fun currentPolicy(): AgentBehaviorPolicy = synchronized(stateLock) {
        engineState.policy
    }

    private fun emitResult(block: () -> ChefEngineStepResult): Flow<A2UiStreamEvent> = flow {
        val startedMs = System.currentTimeMillis()
        val trace = TraceContextHelper.createTraceContext()
        val (step, policy, latestTurnId) = synchronized(stateLock) {
            val result = block()
            engineState = result.nextState
            val lastSurface = result.nextState.createdTurnSurfaces.lastOrNull() ?: "turn_1"
            Triple(result, result.nextState.policy, lastSurface)
        }
        emit(
            A2UiStreamEvent.TurnMeta(
                TurnEvalMeta(
                    turnId = latestTurnId,
                    traceId = trace.traceId,
                    agentMode = "local_fallback",
                    calibrationVersion = policy.revision,
                    activeDirectives = policy.activeDirectives,
                    fallbackUsed = false,
                ),
            ),
        )
        step.frames.forEachIndexed { index, frame ->
            if (index > 0 && frameDelayMs > 0L) {
                delay(frameDelayMs)
            }
            emit(A2UiStreamEvent.Frame(frame))
        }
        val elapsedMs = (System.currentTimeMillis() - startedMs).coerceAtLeast(0L)
        emit(
            A2UiStreamEvent.TurnMeta(
                TurnEvalMeta(
                    turnId = latestTurnId,
                    traceId = trace.traceId,
                    agentMode = "local_fallback",
                    calibrationVersion = policy.revision,
                    activeDirectives = policy.activeDirectives,
                    fallbackUsed = false,
                    latencyMs = elapsedMs,
                ),
            ),
        )
        emit(A2UiStreamEvent.MemorySync(step.nextState.memory))
    }
}
