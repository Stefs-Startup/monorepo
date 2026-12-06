package com.cmp.geotimer.data.remote

import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class GoogleTasksApiClientTest {

    private lateinit var server: MockWebServer
    private lateinit var client: GoogleTasksApiClient

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        client = GoogleTasksApiClient(baseUrl = server.url("/").toString())
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `ensureTaskList creates Location Timers list when missing`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"items":[{"id":"default-1","title":"My Tasks"}]}""")
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"id":"lt-list-1","title":"Location Timers"}""")
        )

        val result = client.ensureTaskList("token-123", "Location Timers")
        assertTrue(result.isSuccess)
        assertEquals("lt-list-1", result.getOrThrow().id)

        val firstReq = server.takeRequest()
        assertEquals("GET", firstReq.method)
        assertTrue(firstReq.path!!.startsWith("/tasks/v1/users/@me/lists"))
        assertEquals("Bearer token-123", firstReq.getHeader("Authorization"))

        val secondReq = server.takeRequest()
        assertEquals("POST", secondReq.method)
        assertEquals("/tasks/v1/users/@me/lists", secondReq.path)
    }

    @Test
    fun `createTask, patchTask, and deleteTask hit baseUrl endpoints`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"id":"task-99","title":"Tea timer","status":"needsAction","updated":"2026-12-04T12:00:00Z"}""")
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"id":"task-99","title":"Tea timer","status":"completed","updated":"2026-12-04T12:05:00Z"}""")
        )
        server.enqueue(MockResponse().setResponseCode(204))

        val created = client.createTask(
            accessToken = "token-123",
            taskListId = "lt-list-1",
            title = "Tea timer",
            notes = "---geotimer---\n{}",
            isCompleted = false
        )
        assertTrue(created.isSuccess)
        assertEquals("task-99", created.getOrThrow().id)

        val patched = client.patchTask(
            accessToken = "token-123",
            taskListId = "lt-list-1",
            googleTaskId = "task-99",
            title = "Tea timer",
            notes = "---geotimer---\n{}",
            isCompleted = true
        )
        assertTrue(patched.isSuccess)
        assertEquals("completed", patched.getOrThrow().status)

        val deleted = client.deleteTask("token-123", "lt-list-1", "task-99")
        assertTrue(deleted.isSuccess)

        assertEquals("POST", server.takeRequest().method)
        assertEquals("PATCH", server.takeRequest().method)
        assertEquals("DELETE", server.takeRequest().method)
    }
}
