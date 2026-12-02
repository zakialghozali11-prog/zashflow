package com.zashflow.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class ReminderReceiver : BroadcastReceiver() {
    companion object {
        const val EXTRA_TITLE = "title"
        const val EXTRA_BODY = "body"
        const val EXTRA_TAG = "tag"
        const val EXTRA_SILENT = "silent"
        const val EXTRA_USER_ID = "user_id"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "Pengingat Jadwal ZashFlow"
        val body = intent.getStringExtra(EXTRA_BODY) ?: "Waktunya bersiap untuk jadwalmu."
        val tag = intent.getStringExtra(EXTRA_TAG) ?: "zashflow-sched"
        val silent = intent.getBooleanExtra(EXTRA_SILENT, false)
        val userId = intent.getStringExtra(EXTRA_USER_ID) ?: BuildConfig.APP_FLAVOR

        NotificationHelper.showReminderNotification(
            context = context,
            title = title,
            body = body,
            tag = tag,
            silent = silent,
            userId = userId
        )

        ReminderScheduler.rescheduleFromPrefs(context)
    }
}
