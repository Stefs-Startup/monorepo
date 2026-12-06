package com.cmp.geotimer

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cmp.geotimer.ui.GeoTimerScreen
import com.cmp.geotimer.ui.GeoTimerViewModel
import com.cmp.geotimer.ui.theme.GeoTimerTheme

class MainActivity : ComponentActivity() {
    private val viewModel: GeoTimerViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        setContent {
            GeoTimerTheme {
                val uiState by viewModel.uiState.collectAsStateWithLifecycle()

                var hasFineLocation by remember { mutableStateOf(checkFineLocation()) }
                var hasBackgroundLocation by remember { mutableStateOf(checkBackgroundLocation()) }
                var hasNotifications by remember { mutableStateOf(checkNotifications()) }

                val fineLocationLauncher = rememberLauncherForActivityResult(
                    ActivityResultContracts.RequestMultiplePermissions()
                ) {
                    hasFineLocation = checkFineLocation()
                }

                val backgroundLocationLauncher = rememberLauncherForActivityResult(
                    ActivityResultContracts.RequestPermission()
                ) {
                    hasBackgroundLocation = checkBackgroundLocation()
                }

                val notificationLauncher = rememberLauncherForActivityResult(
                    ActivityResultContracts.RequestPermission()
                ) {
                    hasNotifications = checkNotifications()
                }

                val googleSignInLauncher = rememberLauncherForActivityResult(
                    ActivityResultContracts.StartActivityForResult()
                ) { result ->
                    viewModel.onGoogleSignInResult(result.data)
                }

                GeoTimerScreen(
                    uiState = uiState,
                    hasFineLocation = hasFineLocation,
                    hasBackgroundLocation = hasBackgroundLocation,
                    hasNotificationPermission = hasNotifications,
                    onRequestFineLocation = {
                        fineLocationLauncher.launch(
                            arrayOf(
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                            )
                        )
                    },
                    onRequestBackgroundLocation = {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            backgroundLocationLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                        }
                    },
                    onRequestNotifications = {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                        }
                    },
                    onCreateTimer = { title, notes, place, lat, lng, radius, trigger, durationSec, onSuccess ->
                        viewModel.createTimer(
                            title = title,
                            notes = notes,
                            placeName = place,
                            latitude = lat,
                            longitude = lng,
                            radiusMeters = radius,
                            trigger = trigger,
                            durationSeconds = durationSec,
                            onSuccess = onSuccess
                        )
                    },
                    onSimulateTrigger = viewModel::simulateTrigger,
                    onCompleteTimer = viewModel::completeTimer,
                    onCancelTimer = viewModel::cancelTimer,
                    onRearmTimer = viewModel::rearmTimer,
                    onDeleteTimer = viewModel::deleteTimer,
                    onConnectGoogle = {
                        googleSignInLauncher.launch(viewModel.getGoogleSignInIntent())
                    },
                    onSyncNow = viewModel::syncNow,
                    onSignOut = viewModel::signOut,
                    onClearError = viewModel::clearError
                )
            }
        }
    }

    private fun checkFineLocation(): Boolean =
        ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED

    private fun checkBackgroundLocation(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return true
        return ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_BACKGROUND_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun checkNotifications(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
    }
}
