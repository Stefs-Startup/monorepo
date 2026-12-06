package com.cmp.geotimer.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.cmp.geotimer.data.local.SyncPreferences
import java.text.DateFormat
import java.util.Date

@Composable
fun GoogleSyncDialog(
    syncPrefs: SyncPreferences,
    isSyncing: Boolean,
    onConnectGoogle: () -> Unit,
    onSyncNow: () -> Unit,
    onDisconnect: () -> Unit,
    onDismiss: () -> Unit
) {
    val isConnected = !syncPrefs.googleAccountEmail.isNullOrBlank()
    val lastSyncText = syncPrefs.lastSyncEpochMs?.let {
        DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(it))
    } ?: "Never"

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Google Tasks Sync") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = if (isConnected) {
                        "Connected as ${syncPrefs.googleAccountEmail}"
                    } else {
                        "Not connected to a Google account."
                    },
                    style = MaterialTheme.typography.bodyMedium
                )
                Text(
                    text = "Target list: ${syncPrefs.taskListTitle}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Text(
                    text = "Last sync: $lastSyncText",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Text(
                    text = syncPrefs.lastSyncStatus,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary
                )
                Text(
                    text = "Location, trigger, and duration are stored in each Google Task's notes so two-way sync stays intact.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        confirmButton = {
            if (isConnected) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedButton(onClick = onDisconnect, enabled = !isSyncing) {
                        Text("Disconnect")
                    }
                    Button(onClick = onSyncNow, enabled = !isSyncing) {
                        Text(if (isSyncing) "Syncing..." else "Sync Now")
                    }
                }
            } else {
                Button(onClick = onConnectGoogle) {
                    Text("Connect Google")
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Close")
            }
        }
    )
}
