package com.pocketchef.demo.domain.a2ui

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

const val A2UI_PROTOCOL_VERSION: String = "1.0"
const val POCKET_CHEF_CATALOG_ID: String = "pocketchef/relationship-ui/v1"
const val MY_KITCHEN_SURFACE_ID: String = "my_kitchen"
const val LATEST_TURN_SURFACE: String = "__latest_turn__"

enum class WireDirection(val badge: String) {
    AGENT_TO_RENDERER("A->R"),
    RENDERER_TO_AGENT("R->A"),
}

data class A2UiComponentDef(
    val id: String,
    val component: String,
    val children: List<String> = emptyList(),
    val props: JsonObject = JsonObject(emptyMap()),
) {
    fun toWireJson(): JsonObject = buildJsonObject {
        put("id", id)
        put("component", component)
        if (children.isNotEmpty()) {
            put("children", buildJsonArray { children.forEach { add(JsonPrimitive(it)) } })
        }
        props.forEach { (k, v) ->
            if (k != "id" && k != "component" && k != "children") {
                put(k, v)
            }
        }
    }

    companion object {
        fun fromWireJson(obj: JsonObject): Result<A2UiComponentDef> {
            val id = obj["id"]?.let { (it as? JsonPrimitive)?.contentOrNull }?.takeIf { it.isNotBlank() }
                ?: return Result.failure(IllegalArgumentException("Component missing non-blank 'id'"))
            val component = obj["component"]?.let { (it as? JsonPrimitive)?.contentOrNull }?.takeIf { it.isNotBlank() }
                ?: return Result.failure(IllegalArgumentException("Component '$id' missing non-blank 'component'"))

            val childrenElement = obj["children"]
            val children = if (childrenElement == null || childrenElement is JsonNull) {
                emptyList()
            } else {
                val arr = childrenElement as? JsonArray
                    ?: return Result.failure(IllegalArgumentException("Component '$id' has non-array 'children'"))
                arr.map { el ->
                    val str = (el as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
                        ?: return Result.failure(IllegalArgumentException("Component '$id' has non-string child id"))
                    str
                }
            }

            val extraProps = buildJsonObject {
                obj.forEach { (k, v) ->
                    if (k != "id" && k != "component" && k != "children") {
                        put(k, v)
                    }
                }
            }
            return Result.success(A2UiComponentDef(id = id, component = component, children = children, props = extraProps))
        }
    }
}

sealed interface A2UiServerEnvelope {
    val surfaceId: String
    val messageType: String

    data class CreateSurface(
        override val surfaceId: String,
        val catalogId: String = POCKET_CHEF_CATALOG_ID,
        val sendDataModel: Boolean = true,
        val components: List<A2UiComponentDef> = emptyList(),
        val dataModel: JsonObject? = null,
    ) : A2UiServerEnvelope {
        override val messageType: String = "createSurface"
    }

    data class UpdateComponents(
        override val surfaceId: String,
        val components: List<A2UiComponentDef>,
    ) : A2UiServerEnvelope {
        override val messageType: String = "updateComponents"
    }

    data class UpdateDataModel(
        override val surfaceId: String,
        val path: String = "/",
        val value: JsonElement,
    ) : A2UiServerEnvelope {
        override val messageType: String = "updateDataModel"
    }

    data class DeleteSurface(
        override val surfaceId: String,
    ) : A2UiServerEnvelope {
        override val messageType: String = "deleteSurface"
    }
}

@Serializable
data class A2UiActionBody(
    val name: String,
    val surfaceId: String,
    val sourceComponentId: String,
    val context: JsonObject = JsonObject(emptyMap()),
)

@Serializable
data class A2UiClientActionEnvelope(
    val version: String = A2UI_PROTOCOL_VERSION,
    val action: A2UiActionBody,
)

data class A2UiWireFrameLog(
    val seq: Int,
    val direction: WireDirection,
    val messageType: String,
    val surfaceId: String,
    val summary: String,
    val rawJson: String,
    val error: String? = null,
)

object A2UiWireCodec {
    private val compactJson = Json { encodeDefaults = true }
    private val prettyJson = Json { prettyPrint = true }

    private val allowedMessageKeys = setOf(
        "createSurface",
        "updateComponents",
        "updateDataModel",
        "deleteSurface",
    )

    fun encodeServerEnvelope(envelope: A2UiServerEnvelope, pretty: Boolean = false): String {
        val obj = buildJsonObject {
            put("version", A2UI_PROTOCOL_VERSION)
            when (envelope) {
                is A2UiServerEnvelope.CreateSurface -> put("createSurface", buildJsonObject {
                    put("surfaceId", envelope.surfaceId)
                    put("catalogId", envelope.catalogId)
                    put("sendDataModel", envelope.sendDataModel)
                    if (envelope.dataModel != null) {
                        put("dataModel", envelope.dataModel)
                    }
                    if (envelope.components.isNotEmpty()) {
                        put("components", buildJsonArray {
                            envelope.components.forEach { add(it.toWireJson()) }
                        })
                    }
                })
                is A2UiServerEnvelope.UpdateComponents -> put("updateComponents", buildJsonObject {
                    put("surfaceId", envelope.surfaceId)
                    put("components", buildJsonArray {
                        envelope.components.forEach { add(it.toWireJson()) }
                    })
                })
                is A2UiServerEnvelope.UpdateDataModel -> put("updateDataModel", buildJsonObject {
                    put("surfaceId", envelope.surfaceId)
                    put("path", envelope.path)
                    put("value", envelope.value)
                })
                is A2UiServerEnvelope.DeleteSurface -> put("deleteSurface", buildJsonObject {
                    put("surfaceId", envelope.surfaceId)
                })
            }
        }
        val formatter = if (pretty) prettyJson else compactJson
        return formatter.encodeToString(JsonObject.serializer(), obj)
    }

    fun formatPretty(rawJson: String): String =
        runCatching {
            val element = compactJson.parseToJsonElement(rawJson)
            prettyJson.encodeToString(JsonElement.serializer(), element)
        }.getOrElse { rawJson }

    fun decodeServerEnvelope(rawJson: String): Result<A2UiServerEnvelope> {
        val parsed = runCatching { compactJson.parseToJsonElement(rawJson).jsonObject }
            .getOrElse { return Result.failure(IllegalArgumentException("Malformed JSON envelope: ${it.message}")) }

        val version = parsed["version"]?.jsonPrimitive?.contentOrNull
        if (version != A2UI_PROTOCOL_VERSION) {
            return Result.failure(IllegalArgumentException("Unsupported A2UI version '$version'; expected '$A2UI_PROTOCOL_VERSION'"))
        }

        val messageKeys = parsed.keys.filter { it != "version" }
        if (messageKeys.size != 1 || messageKeys.first() !in allowedMessageKeys) {
            return Result.failure(
                IllegalArgumentException("Envelope must contain exactly one A2UI message key; found $messageKeys"),
            )
        }

        return when (val key = messageKeys.first()) {
            "createSurface" -> parseCreateSurface(parsed.getValue(key))
            "updateComponents" -> parseUpdateComponents(parsed.getValue(key))
            "updateDataModel" -> parseUpdateDataModel(parsed.getValue(key))
            "deleteSurface" -> parseDeleteSurface(parsed.getValue(key))
            else -> Result.failure(IllegalArgumentException("Unknown message type '$key'"))
        }
    }

    fun encodeClientAction(action: A2UiClientActionEnvelope, pretty: Boolean = false): String {
        val obj = buildJsonObject {
            put("version", action.version)
            put("action", buildJsonObject {
                put("name", action.action.name)
                put("surfaceId", action.action.surfaceId)
                put("sourceComponentId", action.action.sourceComponentId)
                put("context", action.action.context)
            })
        }
        val formatter = if (pretty) prettyJson else compactJson
        return formatter.encodeToString(JsonObject.serializer(), obj)
    }

    private fun parseCreateSurface(el: JsonElement): Result<A2UiServerEnvelope.CreateSurface> {
        val body = el as? JsonObject
            ?: return Result.failure(IllegalArgumentException("createSurface payload must be a JSON object"))
        val surfaceId = (body["surfaceId"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: return Result.failure(IllegalArgumentException("createSurface missing 'surfaceId'"))
        val catalogId = (body["catalogId"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: POCKET_CHEF_CATALOG_ID
        val sendDataModel = (body["sendDataModel"] as? JsonPrimitive)?.booleanOrNull ?: true
        val initialDataModel = when (val dm = body["dataModel"]) {
            null, is JsonNull -> null
            is JsonObject -> dm
            else -> return Result.failure(IllegalArgumentException("createSurface 'dataModel' must be an object"))
        }
        val components = when (val comps = body["components"]) {
            null, is JsonNull -> emptyList()
            is JsonArray -> comps.map { item ->
                val obj = item as? JsonObject
                    ?: return Result.failure(IllegalArgumentException("createSurface component entry must be an object"))
                A2UiComponentDef.fromWireJson(obj).getOrElse { return Result.failure(it) }
            }
            else -> return Result.failure(IllegalArgumentException("createSurface 'components' must be an array"))
        }
        return Result.success(
            A2UiServerEnvelope.CreateSurface(
                surfaceId = surfaceId,
                catalogId = catalogId,
                sendDataModel = sendDataModel,
                components = components,
                dataModel = initialDataModel,
            ),
        )
    }

    private fun parseUpdateComponents(el: JsonElement): Result<A2UiServerEnvelope.UpdateComponents> {
        val body = el as? JsonObject
            ?: return Result.failure(IllegalArgumentException("updateComponents payload must be a JSON object"))
        val surfaceId = (body["surfaceId"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: return Result.failure(IllegalArgumentException("updateComponents missing 'surfaceId'"))
        val arr = body["components"] as? JsonArray
            ?: return Result.failure(IllegalArgumentException("updateComponents missing 'components' array"))
        val components = arr.map { item ->
            val obj = item as? JsonObject
                ?: return Result.failure(IllegalArgumentException("updateComponents entry must be an object"))
            A2UiComponentDef.fromWireJson(obj).getOrElse { return Result.failure(it) }
        }
        return Result.success(A2UiServerEnvelope.UpdateComponents(surfaceId = surfaceId, components = components))
    }

    private fun parseUpdateDataModel(el: JsonElement): Result<A2UiServerEnvelope.UpdateDataModel> {
        val body = el as? JsonObject
            ?: return Result.failure(IllegalArgumentException("updateDataModel payload must be a JSON object"))
        val surfaceId = (body["surfaceId"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: return Result.failure(IllegalArgumentException("updateDataModel missing 'surfaceId'"))
        val path = (body["path"] as? JsonPrimitive)?.contentOrNull ?: "/"
        val value = body["value"]
            ?: return Result.failure(IllegalArgumentException("updateDataModel missing 'value'"))
        return Result.success(A2UiServerEnvelope.UpdateDataModel(surfaceId = surfaceId, path = path, value = value))
    }

    private fun parseDeleteSurface(el: JsonElement): Result<A2UiServerEnvelope.DeleteSurface> {
        val body = el as? JsonObject
            ?: return Result.failure(IllegalArgumentException("deleteSurface payload must be a JSON object"))
        val surfaceId = (body["surfaceId"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: return Result.failure(IllegalArgumentException("deleteSurface missing 'surfaceId'"))
        return Result.success(A2UiServerEnvelope.DeleteSurface(surfaceId = surfaceId))
    }
}
