package com.cmp.geotimer.data.local

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

private val Context.syncDataStore by preferencesDataStore(name = "geotimer_sync_prefs")

data class SyncPreferences(
    val googleAccountEmail: String? = null,
    val taskListId: String? = null,
    val taskListTitle: String = DEFAULT_TASK_LIST_TITLE,
    val lastSyncEpochMs: Long? = null,
    val lastSyncStatus: String = "Not synced yet"
) {
    companion object {
        const val DEFAULT_TASK_LIST_TITLE = "Location Timers"
    }
}

class SyncPreferencesRepository(private val context: Context) {

    private object Keys {
        val ACCOUNT_EMAIL = stringPreferencesKey("google_account_email")
        val TASK_LIST_ID = stringPreferencesKey("task_list_id")
        val TASK_LIST_TITLE = stringPreferencesKey("task_list_title")
        val LAST_SYNC_MS = longPreferencesKey("last_sync_epoch_ms")
        val LAST_SYNC_STATUS = stringPreferencesKey("last_sync_status")
    }

    val preferences: Flow<SyncPreferences> = context.syncDataStore.data.map { prefs ->
        SyncPreferences(
            googleAccountEmail = prefs[Keys.ACCOUNT_EMAIL],
            taskListId = prefs[Keys.TASK_LIST_ID],
            taskListTitle = prefs[Keys.TASK_LIST_TITLE] ?: SyncPreferences.DEFAULT_TASK_LIST_TITLE,
            lastSyncEpochMs = prefs[Keys.LAST_SYNC_MS],
            lastSyncStatus = prefs[Keys.LAST_SYNC_STATUS] ?: "Not synced yet"
        )
    }

    suspend fun setGoogleAccount(email: String?) {
        context.syncDataStore.edit { prefs ->
            if (email.isNullOrBlank()) {
                prefs.remove(Keys.ACCOUNT_EMAIL)
                prefs.remove(Keys.TASK_LIST_ID)
                prefs[Keys.LAST_SYNC_STATUS] = "Disconnected"
            } else {
                prefs[Keys.ACCOUNT_EMAIL] = email
            }
        }
    }

    suspend fun setTaskList(id: String, title: String) {
        context.syncDataStore.edit { prefs ->
            prefs[Keys.TASK_LIST_ID] = id
            prefs[Keys.TASK_LIST_TITLE] = title
        }
    }

    suspend fun recordSyncResult(epochMs: Long, statusMessage: String) {
        context.syncDataStore.edit { prefs ->
            prefs[Keys.LAST_SYNC_MS] = epochMs
            prefs[Keys.LAST_SYNC_STATUS] = statusMessage
        }
    }
}
