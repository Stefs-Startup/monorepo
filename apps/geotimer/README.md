# GeoTimer

An Android app (Kotlin + Jetpack Compose + Material 3) that creates **solely location-based countdown timers** and performs **two-way sync with Google Tasks**.

## Features
- **Location-Only Timers**: Every timer is bound to a geographic fence (`latitude`, `longitude`, `radiusMeters` 50m–5000m, and `Arrive` / `Leave` trigger) plus a countdown duration (1m–24h).
- **Native Geofencing & Alarms**: Uses Google Play Services `GeofencingClient` to arm fences, `AlarmManager` for countdown completion alerts, and `BOOT_COMPLETED` rehydration.
- **Two-Way Google Tasks Sync**:
  - Syncs with a dedicated **`Location Timers`** Google Tasks list (auto-created if missing).
  - Embeds location/trigger/duration metadata inside each task's `notes` between `---geotimer---` and `---/geotimer---` delimiters while preserving human notes above it.
  - Ignores plain non-GeoTimer tasks so non-location timers never enter the app.
  - Supports manual sync and periodic background sync via `WorkManager`.

## Local Build & Test
```bash
cd apps/geotimer
ANDROID_HOME=/Users/stefan/Library/Android/sdk ./gradlew :app:testDebugUnitTest --stacktrace
ANDROID_HOME=/Users/stefan/Library/Android/sdk ./gradlew :app:assembleDebug --stacktrace
ANDROID_HOME=/Users/stefan/Library/Android/sdk ./gradlew :app:lintDebug --stacktrace
```

## Google Cloud OAuth Setup (for Live Google Tasks Sync)
1. In Google Cloud Console, enable the **Google Tasks API**.
2. Configure the OAuth consent screen and add the `https://www.googleapis.com/auth/tasks` scope.
3. Create an **Android OAuth 2.0 Client ID** for package `com.cmp.geotimer` using your debug/release keystore SHA-1 fingerprint.
