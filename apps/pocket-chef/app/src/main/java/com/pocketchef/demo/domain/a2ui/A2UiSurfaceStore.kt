package com.pocketchef.demo.domain.a2ui

import kotlinx.serialization.json.JsonObject

data class SurfaceState(
    val surfaceId: String,
    val catalogId: String,
    val rootId: String = "root",
    val components: Map<String, A2UiComponentDef> = emptyMap(),
    val dataModel: JsonObject = JsonObject(emptyMap()),
    val sendDataModel: Boolean = true,
)

data class A2UiStoreState(
    val surfaces: Map<String, SurfaceState> = emptyMap(),
    val surfaceOrder: List<String> = emptyList(),
    val wireLog: List<A2UiWireFrameLog> = emptyList(),
    val nextSeq: Int = 1,
)

data class A2UiReduceResult(
    val state: A2UiStoreState,
    val createdSurfaceId: String? = null,
    val error: String? = null,
)

object A2UiSurfaceStore {
    private const val MAX_WIRE_LOG = 60

    val allowedComponents: Set<String> = setOf(
        "ColumnShell",
        "ChefBubble",
        "QuickReplies",
        "ActionStepCard",
        "ChoiceDeckCard",
        "GroceryListCard",
        "SpendPulseCard",
        "PantryNoteCard",
        "DiningSpotsCard",
        "GraduationOfferCard",
        "EmptyKitchenCard",
        "CulinaryNoteCard",
    )

    fun applyRawServerFrame(state: A2UiStoreState, rawJson: String): A2UiReduceResult {
        val envelope = A2UiWireCodec.decodeServerEnvelope(rawJson).getOrElse { err ->
            val msg = err.message ?: "Failed to decode A2UI envelope"
            return logError(state, messageType = "error", surfaceId = "-", rawJson = rawJson, error = msg)
        }

        val prettyRaw = A2UiWireCodec.formatPretty(rawJson)

        return when (envelope) {
            is A2UiServerEnvelope.CreateSurface -> {
                if (envelope.surfaceId in state.surfaces) {
                    return logError(
                        state = state,
                        messageType = envelope.messageType,
                        surfaceId = envelope.surfaceId,
                        rawJson = prettyRaw,
                        error = "INTEGRITY_ERROR: surface '${envelope.surfaceId}' already exists",
                    )
                }
                val unknown = envelope.components.filter { it.component !in allowedComponents }
                val validComponents = envelope.components.filter { it.component in allowedComponents }
                val surface = SurfaceState(
                    surfaceId = envelope.surfaceId,
                    catalogId = envelope.catalogId,
                    dataModel = envelope.dataModel ?: JsonObject(emptyMap()),
                    components = validComponents.associateBy { it.id },
                    sendDataModel = envelope.sendDataModel,
                )
                val unknownError = if (unknown.isNotEmpty()) {
                    "UNKNOWN_COMPONENT: ignored ${unknown.joinToString { "'${it.component}'" }}"
                } else null
                val logEntry = A2UiWireFrameLog(
                    seq = state.nextSeq,
                    direction = WireDirection.AGENT_TO_RENDERER,
                    messageType = envelope.messageType,
                    surfaceId = envelope.surfaceId,
                    summary = unknownError ?: "Created '${envelope.surfaceId}' (${validComponents.size} components)",
                    rawJson = prettyRaw,
                    error = unknownError,
                )
                A2UiReduceResult(
                    state = state.copy(
                        surfaces = state.surfaces + (envelope.surfaceId to surface),
                        surfaceOrder = state.surfaceOrder + envelope.surfaceId,
                        wireLog = (listOf(logEntry) + state.wireLog).take(MAX_WIRE_LOG),
                        nextSeq = state.nextSeq + 1,
                    ),
                    createdSurfaceId = envelope.surfaceId,
                    error = unknownError,
                )
            }

            is A2UiServerEnvelope.UpdateComponents -> {
                val existing = state.surfaces[envelope.surfaceId]
                    ?: return logError(
                        state = state,
                        messageType = envelope.messageType,
                        surfaceId = envelope.surfaceId,
                        rawJson = prettyRaw,
                        error = "MISSING_SURFACE: cannot updateComponents on '${envelope.surfaceId}'",
                    )
                val unknown = envelope.components.filter { it.component !in allowedComponents }
                val validComponents = envelope.components.filter { it.component in allowedComponents }
                val updatedSurface = existing.copy(
                    components = existing.components + validComponents.associateBy { it.id },
                )
                val unknownError = if (unknown.isNotEmpty()) {
                    "UNKNOWN_COMPONENT: ignored ${unknown.joinToString { "'${it.component}'" }}"
                } else null
                val logEntry = A2UiWireFrameLog(
                    seq = state.nextSeq,
                    direction = WireDirection.AGENT_TO_RENDERER,
                    messageType = envelope.messageType,
                    surfaceId = envelope.surfaceId,
                    summary = unknownError ?: "Updated ${validComponents.size} components on '${envelope.surfaceId}'",
                    rawJson = prettyRaw,
                    error = unknownError,
                )
                A2UiReduceResult(
                    state = state.copy(
                        surfaces = state.surfaces + (envelope.surfaceId to updatedSurface),
                        wireLog = (listOf(logEntry) + state.wireLog).take(MAX_WIRE_LOG),
                        nextSeq = state.nextSeq + 1,
                    ),
                    error = unknownError,
                )
            }

            is A2UiServerEnvelope.UpdateDataModel -> {
                val existing = state.surfaces[envelope.surfaceId]
                    ?: return logError(
                        state = state,
                        messageType = envelope.messageType,
                        surfaceId = envelope.surfaceId,
                        rawJson = prettyRaw,
                        error = "MISSING_SURFACE: cannot updateDataModel on '${envelope.surfaceId}'",
                    )
                val nextModel = JsonPointerStore.trySet(existing.dataModel, envelope.path, envelope.value)
                    .getOrElse { err ->
                        return logError(
                            state = state,
                            messageType = envelope.messageType,
                            surfaceId = envelope.surfaceId,
                            rawJson = prettyRaw,
                            error = "POINTER_ERROR at '${envelope.path}': ${err.message}",
                        )
                    }
                val updatedSurface = existing.copy(dataModel = nextModel)
                val logEntry = A2UiWireFrameLog(
                    seq = state.nextSeq,
                    direction = WireDirection.AGENT_TO_RENDERER,
                    messageType = envelope.messageType,
                    surfaceId = envelope.surfaceId,
                    summary = "Patched ${envelope.path} on '${envelope.surfaceId}'",
                    rawJson = prettyRaw,
                )
                A2UiReduceResult(
                    state = state.copy(
                        surfaces = state.surfaces + (envelope.surfaceId to updatedSurface),
                        wireLog = (listOf(logEntry) + state.wireLog).take(MAX_WIRE_LOG),
                        nextSeq = state.nextSeq + 1,
                    ),
                )
            }

            is A2UiServerEnvelope.DeleteSurface -> {
                if (envelope.surfaceId !in state.surfaces) {
                    return logError(
                        state = state,
                        messageType = envelope.messageType,
                        surfaceId = envelope.surfaceId,
                        rawJson = prettyRaw,
                        error = "MISSING_SURFACE: cannot deleteSurface '${envelope.surfaceId}'",
                    )
                }
                val logEntry = A2UiWireFrameLog(
                    seq = state.nextSeq,
                    direction = WireDirection.AGENT_TO_RENDERER,
                    messageType = envelope.messageType,
                    surfaceId = envelope.surfaceId,
                    summary = "Deleted surface '${envelope.surfaceId}'",
                    rawJson = prettyRaw,
                )
                A2UiReduceResult(
                    state = state.copy(
                        surfaces = state.surfaces - envelope.surfaceId,
                        surfaceOrder = state.surfaceOrder.filterNot { it == envelope.surfaceId },
                        wireLog = (listOf(logEntry) + state.wireLog).take(MAX_WIRE_LOG),
                        nextSeq = state.nextSeq + 1,
                    ),
                )
            }
        }
    }

    fun recordClientAction(state: A2UiStoreState, action: A2UiClientActionEnvelope): A2UiStoreState {
        val logEntry = A2UiWireFrameLog(
            seq = state.nextSeq,
            direction = WireDirection.RENDERER_TO_AGENT,
            messageType = "action",
            surfaceId = action.action.surfaceId,
            summary = "Action '${action.action.name}' from '${action.action.sourceComponentId}'",
            rawJson = A2UiWireCodec.encodeClientAction(action, pretty = true),
        )
        return state.copy(
            wireLog = (listOf(logEntry) + state.wireLog).take(MAX_WIRE_LOG),
            nextSeq = state.nextSeq + 1,
        )
    }

    fun orderedChildrenOf(surface: SurfaceState, parentId: String = surface.rootId): List<A2UiComponentDef> {
        val parent = surface.components[parentId] ?: return emptyList()
        val seen = mutableSetOf(parentId)
        val out = mutableListOf<A2UiComponentDef>()
        for (childId in parent.children) {
            if (seen.add(childId)) {
                surface.components[childId]?.let { out += it }
            }
        }
        return out
    }

    private fun logError(
        state: A2UiStoreState,
        messageType: String,
        surfaceId: String,
        rawJson: String,
        error: String,
    ): A2UiReduceResult {
        val logEntry = A2UiWireFrameLog(
            seq = state.nextSeq,
            direction = WireDirection.AGENT_TO_RENDERER,
            messageType = messageType,
            surfaceId = surfaceId,
            summary = error,
            rawJson = rawJson,
            error = error,
        )
        return A2UiReduceResult(
            state = state.copy(
                wireLog = (listOf(logEntry) + state.wireLog).take(MAX_WIRE_LOG),
                nextSeq = state.nextSeq + 1,
            ),
            error = error,
        )
    }
}
