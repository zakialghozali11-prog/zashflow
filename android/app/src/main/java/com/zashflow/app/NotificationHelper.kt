package com.zashflow.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

object NotificationHelper {
    const val CHANNEL_SOUND = "zashflow_reminders_v2"
    const val CHANNEL_SILENT = "zashflow_reminders_silent_v2"
    private const val LEGACY_CHANNEL_SOUND = "zashflow_reminders_v1"
    private const val LEGACY_CHANNEL_SILENT = "zashflow_reminders_silent_v1"

    const val EXTRA_NAVIGATE_VIEW = "navigate_view"
    const val EXTRA_NAVIGATE_USER = "navigate_user"
    const val EXTRA_NOTIF_ID = "notif_id"

    private const val PREFS_NAME = "zashflow_native_prefs"
    private const val KEY_PERM_ASKED = "notif_perm_asked"

    fun isXiaomiHyperOs(): Boolean {
        val mfr = (Build.MANUFACTURER ?: "").lowercase()
        val brand = (Build.BRAND ?: "").lowercase()
        return mfr.contains("xiaomi") || mfr.contains("redmi") || mfr.contains("poco") ||
            brand.contains("xiaomi") || brand.contains("redmi") || brand.contains("poco")
    }

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

        // Clean up legacy v1 channels so Settings stays tidy
        runCatching {
            manager.deleteNotificationChannel(LEGACY_CHANNEL_SOUND)
            manager.deleteNotificationChannel(LEGACY_CHANNEL_SILENT)
        }

        val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val soundChannel = NotificationChannel(
            CHANNEL_SOUND,
            "Pengingat Jadwal ZashFlow",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Notifikasi mengambang pengingat jadwal Les dan kegiatan ZashFlow"
            enableLights(true)
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 300, 120, 300, 120, 450)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setSound(soundUri, audioAttrs)
            setShowBadge(true)
        }

        val silentChannel = NotificationChannel(
            CHANNEL_SILENT,
            "Pengingat Jadwal (Senyap)",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Notifikasi mengambang pengingat jadwal ZashFlow tanpa suara"
            enableLights(true)
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 180, 80, 180)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setSound(null, null)
            setShowBadge(true)
        }

        manager.createNotificationChannel(soundChannel)
        manager.createNotificationChannel(silentChannel)
    }

    fun openFloatingChannelSettings(context: Context, silent: Boolean = false) {
        ensureChannels(context)
        val appNotifIntent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        }
        val opened = runCatching {
            context.startActivity(appNotifIntent)
            true
        }.getOrDefault(false)
        if (!opened && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channelId = if (silent) CHANNEL_SILENT else CHANNEL_SOUND
            val fallback = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                putExtra(Settings.EXTRA_CHANNEL_ID, channelId)
            }
            runCatching { context.startActivity(fallback) }
        }
    }

    fun markPermissionAsked(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_PERM_ASKED, true)
            .apply()
    }

    fun wasPermissionAsked(context: Context): Boolean {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_PERM_ASKED, false)
    }

    fun hasNotificationPermission(context: Context): Boolean {
        val runtimeGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        return runtimeGranted && NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    fun getPermissionState(context: Context): String {
        if (hasNotificationPermission(context)) return "granted"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val runtimeGranted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!runtimeGranted) {
                return if (wasPermissionAsked(context)) "denied" else "default"
            }
        }
        return if (NotificationManagerCompat.from(context).areNotificationsEnabled()) "granted" else "denied"
    }

    fun showReminderNotification(
        context: Context,
        title: String,
        body: String,
        tag: String,
        silent: Boolean,
        userId: String
    ): Boolean {
        ensureChannels(context)
        if (!hasNotificationPermission(context)) return false

        val notifId = tag.ifBlank { "zashflow-sched" }.hashCode()
        val channelId = if (silent) CHANNEL_SILENT else CHANNEL_SOUND

        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
            putExtra(EXTRA_NAVIGATE_VIEW, "schedule")
            putExtra(EXTRA_NAVIGATE_USER, userId.ifBlank { BuildConfig.APP_FLAVOR })
        }
        val openPending = PendingIntent.getActivity(
            context,
            notifId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val dismissIntent = Intent(context, DismissReceiver::class.java).apply {
            putExtra(EXTRA_NOTIF_ID, notifId)
        }
        val dismissPending = PendingIntent.getBroadcast(
            context,
            notifId xor 0x5A3F,
            dismissIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val largeIcon = runCatching {
            BitmapFactory.decodeResource(context.resources, R.drawable.ic_notif_large)
        }.getOrNull()

        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_zashflow)
            .setContentTitle(title.ifBlank { "Pengingat ZashFlow" })
            .setContentText(body.ifBlank { "Waktunya cek jadwal ZashFlow" })
            .setStyle(NotificationCompat.BigTextStyle().bigText(body.ifBlank { "Waktunya cek jadwal ZashFlow" }))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setGroup("zf_alert_$notifId")
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_ALL)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)
            .setContentIntent(openPending)
            .addAction(0, "Buka Jadwal", openPending)
            .addAction(0, "Tutup", dismissPending)
            .setVibrate(if (silent) longArrayOf(0, 180, 80, 180) else longArrayOf(0, 300, 120, 300, 120, 450))
            .setDefaults(if (silent) NotificationCompat.DEFAULT_VIBRATE else NotificationCompat.DEFAULT_ALL)

        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon)
        }

        return try {
            val nm = NotificationManagerCompat.from(context)
            nm.cancel(notifId)
            nm.notify(notifId, builder.build())
            true
        } catch (_: SecurityException) {
            false
        }
    }
}
