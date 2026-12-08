package com.cmp.geotimer.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.cmp.geotimer.domain.GeofenceTrigger
import com.cmp.geotimer.domain.LocationTimerValidator
import com.cmp.geotimer.domain.ValidationResult
import com.google.android.gms.location.LocationServices
import kotlin.math.roundToInt

@SuppressLint("MissingPermission")
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CreateLocationTimerSheet(
    onDismiss: () -> Unit,
    onCreate: (
        title: String,
        notes: String,
        placeName: String,
        latitude: Double,
        longitude: Double,
        radiusMeters: Float,
        trigger: GeofenceTrigger,
        durationSeconds: Long
    ) -> Unit
) {
    val context = LocalContext.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var title by remember { mutableStateOf("") }
    var placeName by remember { mutableStateOf("") }
    var notes by remember { mutableStateOf("") }
    var latText by remember { mutableStateOf("") }
    var lngText by remember { mutableStateOf("") }
    var radiusMeters by remember { mutableFloatStateOf(150f) }
    var trigger by remember { mutableStateOf(GeofenceTrigger.ENTER) }
    var durationMinutesText by remember { mutableStateOf("15") }
    var validationErrors by remember { mutableStateOf<List<String>>(emptyList()) }
    var locationHint by remember { mutableStateOf<String?>(null) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = "New Location Timer",
                style = MaterialTheme.typography.titleLarge
            )
            Text(
                text = "Starts a countdown only when you arrive at or leave this place.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            OutlinedTextField(
                value = title,
                onValueChange = { title = it },
                label = { Text("Timer Title") },
                placeholder = { Text("e.g. Laundry check, Stretch break") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            OutlinedTextField(
                value = placeName,
                onValueChange = { placeName = it },
                label = { Text("Place Name") },
                placeholder = { Text("e.g. Home, Office, Gym") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            OutlinedButton(
                onClick = {
                    val hasFine = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.ACCESS_FINE_LOCATION
                    ) == PackageManager.PERMISSION_GRANTED
                    if (!hasFine) {
                        locationHint = "Grant location permission first to read GPS."
                        return@OutlinedButton
                    }
                    val fused = LocationServices.getFusedLocationProviderClient(context)
                    fused.lastLocation.addOnSuccessListener { loc ->
                        if (loc != null) {
                            latText = "%.5f".format(loc.latitude)
                            lngText = "%.5f".format(loc.longitude)
                            locationHint = "Filled from current GPS fix."
                        } else {
                            locationHint = "No cached GPS fix yet; enter coordinates manually."
                        }
                    }.addOnFailureListener {
                        locationHint = "Could not read GPS location."
                    }
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Icon(Icons.Default.MyLocation, contentDescription = null)
                Spacer(modifier = Modifier.padding(horizontal = 4.dp))
                Text("Use Current Location")
            }

            if (locationHint != null) {
                Text(
                    text = locationHint!!,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                OutlinedTextField(
                    value = latText,
                    onValueChange = { latText = it },
                    label = { Text("Latitude") },
                    placeholder = { Text("37.4220") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.weight(1f)
                )
                OutlinedTextField(
                    value = lngText,
                    onValueChange = { lngText = it },
                    label = { Text("Longitude") },
                    placeholder = { Text("-122.0841") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.weight(1f)
                )
            }

            Column {
                Text(
                    text = "Geofence Radius: ${radiusMeters.roundToInt()}m",
                    style = MaterialTheme.typography.labelLarge
                )
                Slider(
                    value = radiusMeters,
                    onValueChange = { radiusMeters = it },
                    valueRange = 50f..1000f,
                    steps = 18
                )
            }

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Trigger When", style = MaterialTheme.typography.labelLarge)
                SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
                    SegmentedButton(
                        selected = trigger == GeofenceTrigger.ENTER,
                        onClick = { trigger = GeofenceTrigger.ENTER },
                        shape = SegmentedButtonDefaults.itemShape(index = 0, count = 2)
                    ) {
                        Text("Arrive")
                    }
                    SegmentedButton(
                        selected = trigger == GeofenceTrigger.EXIT,
                        onClick = { trigger = GeofenceTrigger.EXIT },
                        shape = SegmentedButtonDefaults.itemShape(index = 1, count = 2)
                    ) {
                        Text("Leave")
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Countdown Duration", style = MaterialTheme.typography.labelLarge)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(5, 15, 30, 60).forEach { preset ->
                        FilterChip(
                            selected = durationMinutesText == preset.toString(),
                            onClick = { durationMinutesText = preset.toString() },
                            label = { Text("${preset}m") }
                        )
                    }
                }
                OutlinedTextField(
                    value = durationMinutesText,
                    onValueChange = { durationMinutesText = it.filter { ch -> ch.isDigit() } },
                    label = { Text("Minutes (1 - 1440)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth()
                )
            }

            OutlinedTextField(
                value = notes,
                onValueChange = { notes = it },
                label = { Text("Notes (optional)") },
                modifier = Modifier.fillMaxWidth(),
                maxLines = 2
            )

            if (validationErrors.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    validationErrors.forEach { err ->
                        Text(
                            text = "• $err",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error
                        )
                    }
                }
            }

            Button(
                onClick = {
                    val lat = latText.toDoubleOrNull() ?: Double.NaN
                    val lng = lngText.toDoubleOrNull() ?: Double.NaN
                    val minutes = durationMinutesText.toLongOrNull() ?: 0L
                    val durationSec = minutes * 60L
                    val roundedRadius = radiusMeters.roundToInt().toFloat()

                    val result = LocationTimerValidator.validateFields(
                        title = title,
                        placeName = placeName,
                        latitude = lat,
                        longitude = lng,
                        radiusMeters = roundedRadius,
                        durationSeconds = durationSec
                    )
                    when (result) {
                        is ValidationResult.Valid -> {
                            validationErrors = emptyList()
                            onCreate(
                                title,
                                notes,
                                placeName,
                                lat,
                                lng,
                                roundedRadius,
                                trigger,
                                durationSec
                            )
                        }
                        is ValidationResult.Invalid -> {
                            validationErrors = result.errors
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Arm Location Timer")
            }

            Spacer(modifier = Modifier.height(16.dp))
        }
    }
}
