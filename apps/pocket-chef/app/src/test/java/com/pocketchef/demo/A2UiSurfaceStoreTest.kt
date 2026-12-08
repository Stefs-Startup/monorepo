package com.pocketchef.demo

import com.pocketchef.demo.domain.a2ui.A2UiStoreState
import com.pocketchef.demo.domain.a2ui.A2UiSurfaceStore
import com.pocketchef.demo.domain.a2ui.JsonPointerStore
import com.pocketchef.demo.domain.a2ui.MY_KITCHEN_SURFACE_ID
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    fun `CulinaryNoteCard single and collection wire schemas resolve both @path and literal props`() {
        var state = A2UiStoreState()

        val singleTurnFrame = """
            {"version":"1.0","createSurface":{"surfaceId":"turn_2","catalogId":"pocketchef/relationship-ui/v1","dataModel":{"note":{"title":"Silky Cacio e Pepe","category":"Technique","summary":"Cool pan off heat before cheese.","bullets":["Save starchy water","Whisk gradually"],"saved":false}},"components":[{"id":"root","component":"ColumnShell","children":["chef_note"]},{"id":"chef_note","component":"CulinaryNoteCard","mode":"single","noteId":"note_cacio","title":{"@path":"/note/title"},"category":{"@path":"/note/category"},"summary":{"@path":"/note/summary"},"bullets":{"@path":"/note/bullets"},"saved":{"@path":"/note/saved"},"saveActionLabel":"Save to Chef's Notes","canRemove":false,"moduleId":"chef_notes"}]}}
        """.trimIndent()
        val r1 = A2UiSurfaceStore.applyRawServerFrame(state, singleTurnFrame)
        assertNull(r1.error)
        state = r1.state

        val noteComp = state.surfaces.getValue("turn_2").components.getValue("chef_note")
        val dm = state.surfaces.getValue("turn_2").dataModel
        assertEquals("Silky Cacio e Pepe", JsonPointerStore.resolveString(dm, noteComp.props["title"]))
        assertEquals(listOf("Save starchy water", "Whisk gradually"), JsonPointerStore.resolveStringList(dm, noteComp.props["bullets"]))
        assertFalse(JsonPointerStore.resolveBoolean(dm, noteComp.props["saved"], true))

        val savePatch = """{"version":"1.0","updateDataModel":{"surfaceId":"turn_2","path":"/note/saved","value":true}}"""
        val r2 = A2UiSurfaceStore.applyRawServerFrame(state, savePatch)
        assertNull(r2.error)
        state = r2.state
        assertTrue(JsonPointerStore.resolveBoolean(state.surfaces.getValue("turn_2").dataModel, noteComp.props["saved"], false))

        // Also test literal string/array values and My Kitchen collection mode
        val kitchenFrame = """
            {"version":"1.0","createSurface":{"surfaceId":"my_kitchen","catalogId":"pocketchef/relationship-ui/v1","dataModel":{"notes":{"items":[{"id":"note_cacio","title":"Silky Cacio e Pepe","category":"Technique","summary":"Cool off heat","bullets":["Whisk water"]}]}},"components":[{"id":"root","component":"ColumnShell","children":["mk_notes","lit_note"]},{"id":"mk_notes","component":"CulinaryNoteCard","mode":"collection","title":"Chef's Notes","notes":{"@path":"/notes/items"},"canRemove":true,"moduleId":"chef_notes"},{"id":"lit_note","component":"CulinaryNoteCard","mode":"single","noteId":"lit_1","title":"Literal Note","bullets":["Step A","Step B"],"saved":true}]}}
        """.trimIndent()
        val r3 = A2UiSurfaceStore.applyRawServerFrame(state, kitchenFrame)
        assertNull(r3.error)
        val mk = r3.state.surfaces.getValue(MY_KITCHEN_SURFACE_ID)
        assertEquals(1, JsonPointerStore.resolveObjectList(mk.dataModel, mk.components.getValue("mk_notes").props["notes"]).size)
        assertEquals("Literal Note", JsonPointerStore.resolveString(mk.dataModel, mk.components.getValue("lit_note").props["title"]))
        assertEquals(listOf("Step A", "Step B"), JsonPointerStore.resolveStringList(mk.dataModel, mk.components.getValue("lit_note").props["bullets"]))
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

        val unknownCompFrame = """
            {"version":"1.0","createSurface":{"surfaceId":"turn_unknown","components":[{"id":"root","component":"ColumnShell","children":["b1","future"]},{"id":"b1","component":"ChefBubble","text":"Safe text"},{"id":"future","component":"FutureHoloCard","foo":"bar"}]}}
        """.trimIndent()
        val unknownRes = A2UiSurfaceStore.applyRawServerFrame(missingSurface.state, unknownCompFrame)
        assertNotNull(unknownRes.error)
        assertTrue(unknownRes.error!!.contains("UNKNOWN_COMPONENT"))
        val ordered = A2UiSurfaceStore.orderedChildrenOf(unknownRes.state.surfaces.getValue("turn_unknown"))
        assertEquals(listOf("b1"), ordered.map { it.id })
    }
}
