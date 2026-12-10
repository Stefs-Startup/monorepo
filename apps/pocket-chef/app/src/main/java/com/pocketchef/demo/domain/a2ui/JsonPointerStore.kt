package com.pocketchef.demo.domain.a2ui

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

object JsonPointerStore {

    fun unescapeToken(token: String): String =
        token.replace("~1", "/").replace("~0", "~")

    fun tryParseTokens(pointer: String): Result<List<String>> {
        if (pointer.isEmpty() || pointer == "/") return Result.success(emptyList())
        if (!pointer.startsWith("/")) {
            return Result.failure(IllegalArgumentException("Invalid JSON Pointer '$pointer': non-empty pointer must start with '/'"))
        }
        val rawSegments = pointer.substring(1).split("/")
        return Result.success(rawSegments.map(::unescapeToken))
    }

    fun resolve(root: JsonElement, pointer: String): JsonElement? {
        val tokens = tryParseTokens(pointer).getOrNull() ?: return null
        var current: JsonElement = root
        for (token in tokens) {
            current = when (current) {
                is JsonObject -> current[token] ?: return null
                is JsonArray -> {
                    val idx = token.toIntOrNull() ?: return null
                    if (idx < 0 || idx >= current.size) return null
                    current[idx]
                }
                else -> return null
            }
        }
        return current
    }

    fun trySet(root: JsonObject, pointer: String, value: JsonElement): Result<JsonObject> {
        val tokens = tryParseTokens(pointer).getOrElse { return Result.failure(it) }
        if (tokens.isEmpty()) {
            val obj = value as? JsonObject
                ?: return Result.failure(IllegalArgumentException("Replacing root '/' requires a JsonObject value"))
            return Result.success(obj)
        }
        return setRecursive(root, tokens, 0, value).mapCatching { updated ->
            updated as? JsonObject ?: error("Root must remain a JsonObject")
        }
    }

    fun set(root: JsonObject, pointer: String, value: JsonElement): JsonObject =
        trySet(root, pointer, value).getOrThrow()

    private fun setRecursive(
        current: JsonElement,
        tokens: List<String>,
        depth: Int,
        value: JsonElement,
    ): Result<JsonElement> {
        val key = tokens[depth]
        val isLeaf = depth == tokens.lastIndex

        return when (current) {
            is JsonObject -> {
                if (isLeaf) {
                    val mutable = current.toMutableMap()
                    if (value is JsonNull) {
                        mutable.remove(key)
                    } else {
                        mutable[key] = value
                    }
                    Result.success(JsonObject(mutable))
                } else {
                    val existingChild = current[key]
                    val nextChild = when {
                        existingChild != null && existingChild !is JsonNull -> existingChild
                        value is JsonNull -> return Result.success(current)
                        else -> JsonObject(emptyMap())
                    }
                    val updatedChild = setRecursive(nextChild, tokens, depth + 1, value).getOrElse {
                        return Result.failure(it)
                    }
                    val mutable = current.toMutableMap()
                    mutable[key] = updatedChild
                    Result.success(JsonObject(mutable))
                }
            }

            is JsonArray -> {
                val idx = key.toIntOrNull()
                    ?: return Result.failure(IllegalArgumentException("Expected integer array index at '$key'"))
                if (idx < 0 || idx >= current.size) {
                    return Result.failure(IndexOutOfBoundsException("Array index $idx out of bounds (size=${current.size})"))
                }
                val mutable = current.toMutableList()
                if (isLeaf) {
                    if (value is JsonNull) {
                        mutable.removeAt(idx)
                    } else {
                        mutable[idx] = value
                    }
                } else {
                    val updatedChild = setRecursive(current[idx], tokens, depth + 1, value).getOrElse {
                        return Result.failure(it)
                    }
                    mutable[idx] = updatedChild
                }
                Result.success(JsonArray(mutable))
            }

            else -> Result.failure(IllegalArgumentException("Cannot traverse primitive at token '$key'"))
        }
    }

    fun resolveDynamicValue(dataModel: JsonObject, prop: JsonElement?): JsonElement? {
        if (prop == null) return null
        if (prop is JsonObject) {
            val pathEl = prop["@path"] as? JsonPrimitive
            if (pathEl != null && pathEl.isString) {
                return resolve(dataModel, pathEl.content)
            }
        }
        return prop
    }

    fun resolveString(dataModel: JsonObject, prop: JsonElement?, fallback: String = ""): String {
        val resolved = resolveDynamicValue(dataModel, prop) ?: return fallback
        val prim = resolved as? JsonPrimitive ?: return fallback
        return if (prim is JsonNull) fallback else prim.contentOrNull ?: fallback
    }

    fun resolveInt(dataModel: JsonObject, prop: JsonElement?, fallback: Int = 0): Int {
        val resolved = resolveDynamicValue(dataModel, prop) ?: return fallback
        val prim = resolved as? JsonPrimitive ?: return fallback
        return prim.intOrNull ?: fallback
    }

    fun resolveIntOrNull(dataModel: JsonObject, prop: JsonElement?): Int? {
        val resolved = resolveDynamicValue(dataModel, prop) ?: return null
        val prim = resolved as? JsonPrimitive ?: return null
        return if (prim is JsonNull) null else prim.intOrNull
    }

    fun resolveBoolean(dataModel: JsonObject, prop: JsonElement?, fallback: Boolean = false): Boolean {
        val resolved = resolveDynamicValue(dataModel, prop) ?: return fallback
        val prim = resolved as? JsonPrimitive ?: return fallback
        return prim.booleanOrNull ?: fallback
    }

    fun resolveObjectList(dataModel: JsonObject, prop: JsonElement?): List<JsonObject> {
        val resolved = resolveDynamicValue(dataModel, prop) as? JsonArray ?: return emptyList()
        return resolved.mapNotNull { it as? JsonObject }
    }

    fun resolveStringList(dataModel: JsonObject, prop: JsonElement?): List<String> {
        val resolved = resolveDynamicValue(dataModel, prop) as? JsonArray ?: return emptyList()
        return resolved.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p !is JsonNull }?.contentOrNull }
    }
}
