package com.cmp.geotimer.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CloudDone
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Replay
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.cmp.geotimer.domain.GeofenceTrigger
import com.cmp.geotimer.domain.LocationTimer
import com.cmp.geotimer.domain.TimerStateMachine
import com.cmp.geotimer.domain.TimerStatus
import java.util.Locale
import kotlin.math.roundToInt

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GeoTimerScreen(
    uiState: GeoTimerUiState,
    hasFineLocation: Boolean,
    hasBackgroundLocation: Boolean,
    hasNotificationPermission: Boolean,
    onRequestFineLocation: () -> Unit,
    onRequestBackgroundLocation: () -> Unit,
    onRequestNotifications: () -> Unit,
    onCreateTimer: (
        title: String,
        notes: String,
        placeName: String,
        latitude: Double,
        longitude: Double,
        radiusMeters: Float,
        trigger: GeofenceTrigger,
        durationSeconds: Long,
        onSuccess: () -> Unit
    ) -> Unit,
    onSimulateTrigger: (LocationTimer) -> Unit,
    onCompleteTimer: (String) -> Unit,
    onCancelTimer: (String) -> Unit,
    onRearmTimer: (String) -> Unit,
    onDeleteTimer: (String) -> Unit,
    onConnectGoogle: () -> Unit,
    onSyncNow: () -> Unit,
    onSignOut: () -> Unit,
    onClearError: () -> Unit
) {
    var showCreateSheet by remember { mutableStateOf(false) }
    var showSyncDialog by remember { mutableStateOf(false) }
    val snackbarHostState = remember { SnackbarHostState() }

    LaunchedEffect(uiState.errorMessage) {
        val message = uiState.errorMessage ?: return@LaunchedEffect
        snackbarHostState.showSnackbar(message)
        onClearError()
    }

    val isConnected = !uiState.syncPreferences.googleAccountEmail.isNullOrBlank()

    Scaffold(
        snackbarHost = { SnackbarHost(snackbarHostState) },
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("GeoTimer")
                        Text(
                            text = if (isConnected) {
                                "Google Tasks: ${uiState.syncPreferences.taskListTitle}"
                            } else {
                                "Location-only timers • Local"
                            },
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                },
                actions = {
                    if (isConnected) {
                        IconButton(onClick = onSyncNow, enabled = !uiState.isSyncing) {
                            if (uiState.isSyncing) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(20.dp),
                                    strokeWidth = 2.dp
                                )
                            } else {
                                Icon(Icons.Default.Sync, contentDescription = "Sync Google Tasks")
                            }
                        }
                    }
                    IconButton(onClick = { showSyncDialog = true }) {
                        Icon(
                            imageVector = Icons.Default.AccountCircle,
                            contentDescription = "Google Tasks Account"
                        )
                    }
                }
            )
        },
        floatingActionButton = {
            FloatingActionButton(onClick = { showCreateSheet = true }) {
                Icon(Icons.Default.Add, contentDescription = "New Location Timer")
            }
        }
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (!hasFineLocation || !hasBackgroundLocation || !hasNotificationPermission) {
                item {
                    PermissionsCard(
                        hasFineLocation = hasFineLocation,
                        hasBackgroundLocation = hasBackgroundLocation,
                        hasNotificationPermission = hasNotificationPermission,
                        onRequestFineLocation = onRequestFineLocation,
                        onRequestBackgroundLocation = onRequestBackgroundLocation,
                        onRequestNotifications = onRequestNotifications
                    )
                }
            }

            if (uiState.runningTimers.isEmpty() && uiState.armedTimers.isEmpty() && uiState.finishedTimers.isEmpty()) {
                item {
                    EmptyTimersCard(onCreateClick = { showCreateSheet = true })
                }
            }

            if (uiState.runningTimers.isNotEmpty()) {
                item { SectionHeader("Running (${uiState.runningTimers.size})") }
                items(uiState.runningTimers, key = { it.id }) { timer ->
                    RunningTimerCard(
                        timer = timer,
                        nowEpochMs = uiState.nowEpochMs,
                        onComplete = { onCompleteTimer(timer.id) },
                        onCancel = { onCancelTimer(timer.id) }
                    )
                }
            }

            if (uiState.armedTimers.isNotEmpty()) {
                item { SectionHeader("Armed Geofences (${uiState.armedTimers.size})") }
                items(uiState.armedTimers, key = { it.id }) { timer ->
                    ArmedTimerCard(
                        timer = timer,
                        onSimulateTrigger = { onSimulateTrigger(timer) },
                        onDelete = { onDeleteTimer(timer.id) }
                    )
                }
            }

            if (uiState.finishedTimers.isNotEmpty()) {
                item { SectionHeader("Completed & Cancelled (${uiState.finishedTimers.size})") }
                items(uiState.finishedTimers, key = { it.id }) { timer ->
                    FinishedTimerCard(
                        timer = timer,
                        onRearm = { onRearmTimer(timer.id) },
                        onDelete = { onDeleteTimer(timer.id) }
                    )
                }
            }

            item { Spacer(modifier = Modifier.height(72.dp)) }
        }
    }

    if (showCreateSheet) {
        CreateLocationTimerSheet(
            onDismiss = { showCreateSheet = false },
            onCreate = { title, notes, placeName, lat, lng, radius, trigger, durationSec ->
                onCreateTimer(
                    title,
                    notes,
                    placeName,
                    lat,
                    lng,
                    radius,
                    trigger,
                    durationSec
                ) {
                    showCreateSheet = false
                }
            }
        )
    }

    if (showSyncDialog) {
        GoogleSyncDialog(
            syncPrefs = uiState.syncPreferences,
            isSyncing = uiState.isSyncing,
            onConnectGoogle = {
                showSyncDialog = false
                onConnectGoogle()
            },
            onSyncNow = onSyncNow,
            onDisconnect = onSignOut,
            onDismiss = { showSyncDialog = false }
        )
    }
}

@Composable
private fun SectionHeader(title: String) {
    Text(
        text = title,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.primary,
        fontWeight = FontWeight.SemiBold
    )
}

@Composable
private fun PermissionsCard(
    hasFineLocation: Boolean,
    hasBackgroundLocation: Boolean,
    hasNotificationPermission: Boolean,
    onRequestFineLocation: () -> Unit,
    onRequestBackgroundLocation: () -> Unit,
    onRequestNotifications: () -> Unit
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                text = "Permissions Needed for Automatic Geofencing",
                style = MaterialTheme.typography.titleSmall
            )
            if (!hasFineLocation) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Precise Location", style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = onRequestFineLocation) { Text("Grant") }
                }
            } else if (!hasBackgroundLocation) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Allow All the Time (Background)", style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = onRequestBackgroundLocation) { Text("Grant") }
                }
            }
            if (!hasNotificationPermission) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Timer Alerts (Notifications)", style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = onRequestNotifications) { Text("Grant") }
                }
            }
        }
    }
}

@Composable
private fun EmptyTimersCard(onCreateClick: () -> Unit) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier.padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("No location timers yet", style = MaterialTheme.typography.titleMedium)
            Text(
                text = "Create a timer bound to a place. It stays armed until you arrive or leave, then counts down and syncs with Google Tasks.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Button(onClick = onCreateClick) {
                Icon(Icons.Default.Add, contentDescription = null)
                Spacer(modifier = Modifier.size(6.dp))
                Text("Create Location Timer")
            }
        }
    }
}

@Composable
private fun RunningTimerCard(
    timer: LocationTimer,
    nowEpochMs: Long,
    onComplete: () -> Unit,
    onCancel: () -> Unit
) {
    val remainingMs = TimerStateMachine.remainingMillis(timer, nowEpochMs)
    val totalMs = (timer.durationSeconds * 1000L).coerceAtLeast(1L)
    val progress = (remainingMs.toFloat() / totalMs.toFloat()).coerceIn(0f, 1f)

    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(timer.title, style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "${timer.placeName} • ${formatTrigger(timer.trigger)}",
                        style = MaterialTheme.typography.bodySmall
                    )
                }
                Text(
                    text = formatCountdown(remainingMs),
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold
                )
            }
            LinearProgressIndicator(
                progress = { progress },
                modifier = Modifier.fillMaxWidth()
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onComplete) {
                    Icon(Icons.Default.Check, contentDescription = null)
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Complete")
                }
                OutlinedButton(onClick = onCancel) {
                    Icon(Icons.Default.Close, contentDescription = null)
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Cancel")
                }
            }
        }
    }
}

@Composable
private fun ArmedTimerCard(
    timer: LocationTimer,
    onSimulateTrigger: () -> Unit,
    onDelete: () -> Unit
) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(timer.title, style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "${timer.placeName} (${timer.radiusMeters.roundToInt()}m)",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                SyncStatusIcon(timer)
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AssistChip(
                    onClick = {},
                    leadingIcon = { Icon(Icons.Default.LocationOn, contentDescription = null, modifier = Modifier.size(16.dp)) },
                    label = { Text("${formatTrigger(timer.trigger)} • ${timer.durationSeconds / 60}m") }
                )
            }

            if (timer.notes.isNotBlank()) {
                Text(
                    text = timer.notes,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                OutlinedButton(onClick = onSimulateTrigger) {
                    Icon(Icons.Default.PlayArrow, contentDescription = null)
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Test Trigger")
                }
                IconButton(onClick = onDelete) {
                    Icon(Icons.Default.Delete, contentDescription = "Delete Timer")
                }
            }
        }
    }
}

@Composable
private fun FinishedTimerCard(
    timer: LocationTimer,
    onRearm: () -> Unit,
    onDelete: () -> Unit
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(timer.title, style = MaterialTheme.typography.titleSmall)
                Text(
                    text = "${timer.placeName} • ${if (timer.status == TimerStatus.COMPLETED) "Completed" else "Cancelled"}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Row {
                IconButton(onClick = onRearm) {
                    Icon(Icons.Default.Replay, contentDescription = "Re-arm")
                }
                IconButton(onClick = onDelete) {
                    Icon(Icons.Default.Delete, contentDescription = "Delete")
                }
            }
        }
    }
}

@Composable
private fun SyncStatusIcon(timer: LocationTimer) {
    val icon = when {
        timer.googleTaskId != null && !timer.isDirty -> Icons.Default.CloudDone
        timer.googleTaskId != null && timer.isDirty -> Icons.Default.Refresh
        else -> Icons.Default.CloudOff
    }
    Icon(
        imageVector = icon,
        contentDescription = "Sync status",
        tint = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.size(18.dp)
    )
}

private fun formatTrigger(trigger: GeofenceTrigger): String = when (trigger) {
    GeofenceTrigger.ENTER -> "On Arrive"
    GeofenceTrigger.EXIT -> "On Leave"
}

private fun formatCountdown(remainingMs: Long): String {
    val totalSec = (remainingMs / 1000L).coerceAtLeast(0L)
    val hours = totalSec / 3600L
    val mins = (totalSec % 3600L) / 60L
    val secs = totalSec % 60L
    return if (hours > 0) {
        String.format(Locale.US, "%d:%02d:%02d", hours, mins, secs)
    } else {
        String.format(Locale.US, "%02d:%02d", mins, secs)
    }
}
