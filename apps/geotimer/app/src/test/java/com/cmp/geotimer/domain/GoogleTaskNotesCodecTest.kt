package com.cmp.geotimer.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class GoogleTaskNotesCodecTest {

    @Test
    fun `encode and decode round-trip preserves user notes and metadata`() {
        val metadata = GeoTimerTaskMetadata(
            place = "Gym",
            lat = 40.7128,
            lng = -74.0060,
            radius = 200f,
            trigger = GeofenceTrigger.EXIT,
            durationSec = 1800L
        )
        val encoded = GoogleTaskNotesCodec.encode(metadata, "Lock locker before leaving")
        val decoded = GoogleTaskNotesCodec.decode(encoded)

        assertNotNull(decoded)
        assertEquals("Lock locker before leaving", decoded!!.userNotes)
        assertEquals(metadata, decoded.metadata)
    }

    @Test
    fun `decode returns null for plain non-geotimer Google Task notes`() {
        assertNull(GoogleTaskNotesCodec.decode("Buy milk and eggs"))
        assertNull(GoogleTaskNotesCodec.decode(null))
    }

    @Test
    fun `decode returns null when metadata fails location bounds`() {
        val badNotes = """
            ---geotimer---
            {"v":1,"place":"","lat":200.0,"lng":0.0,"radius":10.0,"trigger":"ENTER","durationSec":5}
            ---/geotimer---
        """.trimIndent()
        assertNull(GoogleTaskNotesCodec.decode(badNotes))
    }
}
