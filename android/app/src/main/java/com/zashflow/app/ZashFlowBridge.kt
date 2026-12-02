package com.zashflow.app

import android.webkit.JavascriptInterface

class ZashFlowBridge(private val activity: MainActivity) {

    @JavascriptInterface
    fun isNative(): Boolean = true

    @JavascriptInterface
    fun getPlatform(): String = "android"

    @JavascriptInterface
    fun getFlavor(): String = BuildConfig.APP_FLAVOR

    @JavascriptInterface
    fun getNotificationPermission(): String {
        return NotificationHelper.getPermissionState(activity)
    }

    @JavascriptInterface
    fun requestNotificationPermission() {
        activity.runOnUiThread {
            activity.requestNativeNotificationPermission(userInitiated = true)
        }
    }

    @JavascriptInterface
    fun showNotification(
        title: String,
        body: String,
        tag: String,
        silent: Boolean,
        userId: String
    ): Boolean {
        return NotificationHelper.showReminderNotification(
            context = activity.applicationContext,
            title = title,
            body = body,
            tag = tag,
            silent = silent,
            userId = userId
        )
    }

    @JavascriptInterface
    fun syncSchedule(jsonStr: String) {
        ReminderScheduler.saveAndSchedule(activity.applicationContext, jsonStr)
    }

    @JavascriptInterface
    fun setTheme(theme: String, userId: String) {
        activity.runOnUiThread {
            activity.applyNativeTheme(theme, userId)
        }
    }

    @JavascriptInterface
    fun saveBackupFile(filename: String, jsonStr: String): Boolean {
        activity.runOnUiThread {
            activity.exportBackupJson(filename, jsonStr)
        }
        return true
    }

    @JavascriptInterface
    fun isXiaomiDevice(): Boolean = NotificationHelper.isXiaomiHyperOs()

    @JavascriptInterface
    fun openFloatingSettings() {
        activity.runOnUiThread {
            NotificationHelper.openFloatingChannelSettings(activity, silent = false)
        }
    }
}
