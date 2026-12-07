package com.pocketchef.demo

import com.pocketchef.demo.domain.a2ui.A2UiStoreState
import com.pocketchef.demo.domain.a2ui.A2UiSurfaceStore
import com.pocketchef.demo.domain.a2ui.JsonPointerStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class A2UiSurfaceStoreTest {

    @Test
    fun `full v1_0 wire lifecycle create updateComponents updateDataModel deleteSurface works`() {
        var state = A2UiStoreState()

        val createFrame = """
            {"version":"1.0","createSurface":{"surfaceId":"turn_1","catalogId":"pocketchef/relationship-ui/v1","dataModel":{"msg":"Hello"},"components":[{"id":"root","component":"ColumnShell","children":["b1"]},{"id":"b1","component":"ChefBubble","text":{"@path":"/msg"}}]}}
        """.trimIndent()
        val r1 = A2UiSurfaceStore.applyRawServerFrame(state, createFrame)
        assertNull(r1.error)
        assertEquals("turn_1", r1.createdSurfaceId)
        state = r1.state

        val updateCompFrame = """
            {"version":"1.0","updateComponents":{"surfaceId":"turn_1","components":[{"id":"root","component":"ColumnShell","children":["b1","q1"]},{"id":"q1","component":"QuickReplies","options":[]}]}}
        """.trimIndent()
        val r2 = A2UiSurfaceStore.applyRawServerFrame(state, updateCompFrame)
        assertNull(r2.error)
        state = r2.state
        assertEquals(listOf("b1", "q1"), A2UiSurfaceStore.orderedChildrenOf(state.surfaces.getValue("turn_1")).map { it.id })

        val updateDataFrame = """
            {"version":"1.0","updateDataModel":{"surfaceId":"turn_1","path":"/msg","value":"Updated text"}}
        """.trimIndent()
        val r3 = A2UiSurfaceStore.applyRawServerFrame(state, updateDataFrame)
        assertNull(r3.error)
        state = r3.state
        val surface = state.surfaces.getValue("turn_1")
        assertEquals("Updated text", JsonPointerStore.resolveString(surface.dataModel, surface.components.getValue("b1").props["text"]))

        val deleteFrame = """
            {"version":"1.0","deleteSurface":{"surfaceId":"turn_1"}}
        """.trimIndent()
        val r4 = A2UiSurfaceStore.applyRawServerFrame(state, deleteFrame)
        assertNull(r4.error)
        assertTrue(r4.state.surfaces.isEmpty())
    }

    @Test
    fun `orderedChildrenOf ignores cyclic and not-yet-arrived child ids safely`() {
        val state = A2UiStoreState()
        val frame = """
            {"version":"1.0","createSurface":{"surfaceId":"s1","components":[{"id":"root","component":"ColumnShell","children":["c1","missing_yet","root","c1"]},{"id":"c1","component":"ChefBubble","text":"Hi"}]}}
        """.trimIndent()
        val res = A2UiSurfaceStore.applyRawServerFrame(state, frame)
        assertNull(res.error)
        val ordered = A2UiSurfaceStore.orderedChildrenOf(res.state.surfaces.getValue("s1"))
        assertEquals(listOf("c1"), ordered.map { it.id })
    }

    @Test
    fun `malformed frames wrong version duplicate create and missing surface preserve state and log errors`() {
        var state = A2UiStoreState()
        val validCreate = """{"version":"1.0","createSurface":{"surfaceId":"my_kitchen","components":[{"id":"root","component":"ColumnShell"}]}}"""
        state = A2UiSurfaceStore.applyRawServerFrame(state, validCreate).state

        val badJson = A2UiSurfaceStore.applyRawServerFrame(state, "{not valid json")
        assertNotNull(badJson.error)
        assertEquals(state.surfaces, badJson.state.surfaces)

        val wrongVersion = A2UiSurfaceStore.applyRawServerFrame(badJson.state, """{"version":"0.8","deleteSurface":{"surfaceId":"my_kitchen"}}""")
        assertNotNull(wrongVersion.error)
        assertTrue("my_kitchen" in wrongVersion.state.surfaces)

        val dupCreate = A2UiSurfaceStore.applyRawServerFrame(wrongVersion.state, validCreate)
        assertNotNull(dupCreate.error)
        assertTrue(dupCreate.error!!.contains("INTEGRITY_ERROR"))

        val missingSurface = A2UiSurfaceStore.applyRawServerFrame(dupCreate.state, """{"version":"1.0","updateDataModel":{"surfaceId":"ghost","path":"/x","value":1}}""")
        assertNotNull(missingSurface.error)
        assertTrue(missingSurface.error!!.contains("MISSING_SURFACE"))
    }
}
