package com.cmp.geotimer.platform

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.cmp.geotimer.GeoTimerApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class BootCompletedReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val pendingResult = goAsync()
        val app = context.applicationContext as GeoTimerApplication
        CoroutineScope(Dispatchers.IO).launch {
            try {
                app.container.repository.rehydrateActiveGeofencesAndAlarms()
            } finally {
                pendingResult.finish()
            }
        }
    }
}
