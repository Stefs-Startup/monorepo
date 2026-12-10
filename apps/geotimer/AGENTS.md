# GeoTimer (`apps/geotimer`) — Agent Guidelines

## Architecture: Functional Core, Imperative Shell
- **`domain/`** (`com.cmp.geotimer.domain`): Pure Kotlin only — zero `android.*` imports. Holds `LocationTimer`, `LocationTimerValidator`, `TimerStateMachine`, `GoogleTaskNotesCodec`, and `SyncReconciler`.
- **`data/`**: Room (`LocationTimerEntity`, `LocationTimerDao`, `GeoTimerDatabase`), DataStore (`SyncPreferencesRepository`), OkHttp REST (`GoogleTasksApiClient`), OAuth (`GoogleAuthManager`), and `GeoTimerRepository`.
- **`platform/`**: Android shell implementations (`PlayServicesGeofenceController`, `GeofenceBroadcastReceiver`, `AlarmManagerTimerScheduler`, `TimerExpiredReceiver`, `BootCompletedReceiver`, `NotificationHelper`, `GoogleTasksSyncWorker`).
- **`ui/`**: Jetpack Compose Material 3 screens (`GeoTimerScreen`, `CreateLocationTimerSheet`, `GoogleSyncDialog`) and `GeoTimerViewModel`.

## Core Invariant
Every timer in GeoTimer **must** be location-based: a non-blank `placeName`, valid WGS84 `latitude`/`longitude`, `radiusMeters` in `50f..5000f`, `GeofenceTrigger` (`ENTER` or `EXIT`), and `durationSeconds` in `60L..86_400L`. Never allow creating non-location timers, and ignore remote Google Tasks that lack valid `---geotimer---` metadata.

## Local Verification
```bash
cd apps/geotimer
ANDROID_HOME=/Users/stefan/Library/Android/sdk ./gradlew :app:testDebugUnitTest --stacktrace
ANDROID_HOME=/Users/stefan/Library/Android/sdk ./gradlew :app:assembleDebug --stacktrace
ANDROID_HOME=/Users/stefan/Library/Android/sdk ./gradlew :app:lintDebug --stacktrace
```
