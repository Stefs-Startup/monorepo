package com.cmp.geotimer.platform

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.cmp.geotimer.GeoTimerApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class TimerExpiredReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val timerId = intent.getStringExtra(AlarmManagerTimerScheduler.EXTRA_TIMER_ID) ?: return
        val pendingResult = goAsync()
        val app = context.applicationContext as GeoTimerApplication
        CoroutineScope(Dispatchers.IO).launch {
            try {
                app.container.repository.handleTimerExpired(timerId)
            } finally {
                pendingResult.finish()
            }
        }
    }
}
