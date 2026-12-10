package com.cmp.geotimer.domain

import org.junit.Assert.assertEquals
import org.junit.Test

class SyncReconcilerTest {

    private val sampleMetadata = GeoTimerTaskMetadata(
        place = "Office",
        lat = 37.7749,
        lng = -122.4194,
        radius = 150f,
        trigger = GeofenceTrigger.ENTER,
        durationSec = 900L
    )

    @Test
    fun `unsynced local timer is queued for remote creation`() {
        val local = LocationTimer(
            id = "local-1",
            title = "Standup prep",
            placeName = "Office",
            latitude = 37.7749,
            longitude = -122.4194,
            radiusMeters = 150f,
            trigger = GeofenceTrigger.ENTER,
            durationSeconds = 900L,
            updatedAtEpochMs = 5_000L
        )
        val plan = SyncReconciler.reconcile(
            localTimers = listOf(local),
            remoteTasks = emptyList(),
            taskListId = "list-1",
            nowEpochMs = 6_000L
        )
        assertEquals(listOf(local), plan.toPushCreate)
        assertEquals(0, plan.toUpsertLocal.size)
    }

    @Test
    fun `new remote geotimer task is pulled locally while non-geotimer task is ignored`() {
        val validRemote = RemoteTaskSnapshot(
            id = "gt-1",
            title = "Stretch",
            notes = GoogleTaskNotesCodec.encode(sampleMetadata, "Desk stretch"),
            isCompleted = false,
            updatedAtEpochMs = 10_000L,
            completedAtEpochMs = null
        )
        val plainTask = RemoteTaskSnapshot(
            id = "gt-plain",
            title = "Regular non-location task",
            notes = "No geotimer metadata",
            isCompleted = false,
            updatedAtEpochMs = 10_000L,
            completedAtEpochMs = null
        )
        val plan = SyncReconciler.reconcile(
            localTimers = emptyList(),
            remoteTasks = listOf(validRemote, plainTask),
            taskListId = "list-1",
            nowEpochMs = 11_000L
        )
        assertEquals(1, plan.toUpsertLocal.size)
        assertEquals("gt-1", plan.toUpsertLocal.first().googleTaskId)
        assertEquals("Desk stretch", plan.toUpsertLocal.first().notes)
    }

    @Test
    fun `newer remote completion updates local timer status`() {
        val local = LocationTimer(
            id = "local-1",
            title = "Stretch",
            placeName = "Office",
            latitude = 37.7749,
            longitude = -122.4194,
            radiusMeters = 150f,
            trigger = GeofenceTrigger.ENTER,
            durationSeconds = 900L,
            status = TimerStatus.ARMED,
            googleTaskId = "gt-1",
            googleTaskListId = "list-1",
            updatedAtEpochMs = 5_000L,
            isDirty = false
        )
        val remote = RemoteTaskSnapshot(
            id = "gt-1",
            title = "Stretch",
            notes = GoogleTaskNotesCodec.encode(sampleMetadata),
            isCompleted = true,
            updatedAtEpochMs = 9_000L,
            completedAtEpochMs = 9_000L
        )
        val plan = SyncReconciler.reconcile(
            localTimers = listOf(local),
            remoteTasks = listOf(remote),
            taskListId = "list-1",
            nowEpochMs = 10_000L
        )
        assertEquals(1, plan.toUpsertLocal.size)
        assertEquals(TimerStatus.COMPLETED, plan.toUpsertLocal.first().status)
    }

    @Test
    fun `deleted local timer with googleTaskId is queued for remote deletion`() {
        val deletedLocal = LocationTimer(
            id = "local-1",
            title = "Stretch",
            placeName = "Office",
            latitude = 37.7749,
            longitude = -122.4194,
            radiusMeters = 150f,
            trigger = GeofenceTrigger.ENTER,
            durationSeconds = 900L,
            googleTaskId = "gt-1",
            updatedAtEpochMs = 5_000L,
            isDeleted = true
        )
        val remote = RemoteTaskSnapshot(
            id = "gt-1",
            title = "Stretch",
            notes = GoogleTaskNotesCodec.encode(sampleMetadata),
            isCompleted = false,
            updatedAtEpochMs = 4_000L,
            completedAtEpochMs = null
        )
        val plan = SyncReconciler.reconcile(
            localTimers = listOf(deletedLocal),
            remoteTasks = listOf(remote),
            taskListId = "list-1",
            nowEpochMs = 6_000L
        )
        assertEquals(listOf(deletedLocal), plan.toPushDelete)
    }
}
