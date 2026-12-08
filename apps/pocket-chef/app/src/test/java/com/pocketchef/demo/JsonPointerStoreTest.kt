package com.pocketchef.demo

import com.pocketchef.demo.domain.a2ui.JsonPointerStore
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class JsonPointerStoreTest {

    @Test
    fun `resolve handles nested objects array indices and RFC 6901 escapes`() {
        val doc = buildJsonObject {
            put("a/b", buildJsonArray {
                add(JsonPrimitive("zero"))
                add(buildJsonObject { put("~til", 42) })
            })
            put("~01", "tilded")
        }

        assertEquals("zero", (JsonPointerStore.resolve(doc, "/a~1b/0") as JsonPrimitive).content)
        assertEquals(42, JsonPointerStore.resolveInt(doc, buildJsonObject { put("@path", "/a~1b/1/~0til") }))
        assertEquals("tilded", JsonPointerStore.resolveString(doc, buildJsonObject { put("@path", "/~001") }))
        assertNull(JsonPointerStore.resolve(doc, "/a~1b/99"))
    }

    @Test
    fun `trySet creates intermediate objects updates keys and deletes with JsonNull`() {
        val initial = buildJsonObject {
            put("spend", buildJsonObject { put("spentDollars", 40) })
        }

        val updated = JsonPointerStore.set(initial, "/spend/targetDollars", JsonPrimitive(220))
        assertEquals(40, JsonPointerStore.resolveInt(updated, buildJsonObject { put("@path", "/spend/spentDollars") }))
        assertEquals(220, JsonPointerStore.resolveInt(updated, buildJsonObject { put("@path", "/spend/targetDollars") }))

        val nested = JsonPointerStore.set(updated, "/graduate/groceries/accepted", JsonPrimitive(true))
        assertTrue(JsonPointerStore.resolveBoolean(nested, buildJsonObject { put("@path", "/graduate/groceries/accepted") }))

        val deleted = JsonPointerStore.set(nested, "/spend/targetDollars", JsonNull)
        assertNull(JsonPointerStore.resolve(deleted, "/spend/targetDollars"))
    }

    @Test
    fun `trySet rejects malformed pointer or traversing primitive`() {
        val doc = buildJsonObject { put("name", "Chef") }

        assertTrue(JsonPointerStore.trySet(doc, "no_leading_slash", JsonPrimitive(1)).isFailure)
        assertTrue(JsonPointerStore.trySet(doc, "/name/subkey", JsonPrimitive(1)).isFailure)
    }
}
