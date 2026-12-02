package com.zashflow.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat

class DismissReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val notifId = intent.getIntExtra(NotificationHelper.EXTRA_NOTIF_ID, 0)
        if (notifId != 0) {
            NotificationManagerCompat.from(context).cancel(notifId)
        }
    }
}
