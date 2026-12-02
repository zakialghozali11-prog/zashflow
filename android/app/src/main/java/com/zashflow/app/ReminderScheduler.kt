package com.zashflow.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

object ReminderScheduler {
    private const val PREFS_NAME = "zashflow_native_prefs"
    private const val KEY_SCHEDULE_PAYLOAD = "schedule_payload"
    private const val KEY_SCHEDULED_CODES = "scheduled_codes"

    private val WIB_TZ: TimeZone = TimeZone.getTimeZone("Asia/Jakarta")
    private val DAYS = arrayOf("Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu")
    private val TIME_REGEX = Regex("""(\d{1,2})[:.](\d{2})(?:\s*[-–—]\s*(\d{1,2})[:.](\d{2}))?""")

    fun saveAndSchedule(context: Context, jsonStr: String) {
        if (jsonStr.isBlank()) return
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SCHEDULE_PAYLOAD, jsonStr)
            .apply()
        rescheduleFromPrefs(context)
    }

    fun rescheduleFromPrefs(context: Context) {
        NotificationHelper.ensureChannels(context)
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return

        cancelExistingAlarms(context, alarmManager)

        val raw = prefs.getString(KEY_SCHEDULE_PAYLOAD, null) ?: return
        val payload = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val enabled = payload.optBoolean("enabled", true)
        if (!enabled) return

        val userId = payload.optString("user", BuildConfig.APP_FLAVOR).ifBlank { BuildConfig.APP_FLAVOR }
        val userName = payload.optString("userName", if (userId == "niza") "Niza" else "Zaki")
        val leadMin = payload.optInt("leadMin", 30).coerceIn(1, 180)
        val silent = !payload.optBoolean("sound", true)
        val scheduleArr = payload.optJSONArray("schedule") ?: return
        if (scheduleArr.length() < 7) return

        val nowMs = System.currentTimeMillis()
        val isoFmt = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = WIB_TZ }
        val baseCal = Calendar.getInstance(WIB_TZ).apply {
            timeInMillis = nowMs
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }

        val scheduledCodes = mutableSetOf<String>()

        for (dayOffset in 0..7) {
            val dayCal = (baseCal.clone() as Calendar).apply {
                add(Calendar.DAY_OF_YEAR, dayOffset)
            }
            val dayStartMs = dayCal.timeInMillis
            val targetDayIdx = (dayCal.get(Calendar.DAY_OF_WEEK) + 5) % 7
            val dateIso = isoFmt.format(dayCal.time)
            val dayList: JSONArray = scheduleArr.optJSONArray(targetDayIdx) ?: continue

            for (i in 0 until dayList.length()) {
                val item = dayList.optJSONObject(i) ?: continue
                val type = item.optString("type", "").trim()
                if (type.equals("ppa", ignoreCase = true)) continue

                val title = item.optString("title", "").trim()
                val timeStr = item.optString("time", "").trim()
                if (title.isEmpty() || timeStr.isEmpty()) continue

                val startMin = parseStartMinutes(timeStr) ?: continue
                val rawId = item.optString("id", title)
                val safeId = rawId.replace(Regex("[^a-zA-Z0-9_-]"), "").take(32).ifEmpty { "les" }

                val preMs = dayStartMs + (startMin - leadMin) * 60_000L
                if (preMs > nowMs + 1_000L) {
                    val preTag = "zashflow-rem-$userId-$dateIso-$safeId-pre"
                    val preCode = preTag.hashCode()
                    scheduleExact(
                        context = context,
                        alarmManager = alarmManager,
                        requestCode = preCode,
                        fireAtMs = preMs,
                        title = "Pengingat $title · $leadMin menit lagi",
                        body = "${DAYS[targetDayIdx]} · $timeStr · $userName",
                        tag = preTag,
                        silent = silent,
                        userId = userId
                    )
                    scheduledCodes.add(preCode.toString())
                }

                val startMs = dayStartMs + startMin * 60_000L
                if (startMs > nowMs + 1_000L) {
                    val startTag = "zashflow-rem-$userId-$dateIso-$safeId-start"
                    val startCode = startTag.hashCode()
                    scheduleExact(
                        context = context,
                        alarmManager = alarmManager,
                        requestCode = startCode,
                        fireAtMs = startMs,
                        title = "Waktunya $title Sekarang",
                        body = "Dimulai sekarang · ${DAYS[targetDayIdx]} · $timeStr · $userName",
                        tag = startTag,
                        silent = silent,
                        userId = userId
                    )
                    scheduledCodes.add(startCode.toString())
                }
            }
        }

        prefs.edit().putStringSet(KEY_SCHEDULED_CODES, scheduledCodes).apply()
    }

    private fun parseStartMinutes(timeStr: String): Int? {
        val cleaned = timeStr.replace(Regex("WIB", RegexOption.IGNORE_CASE), "").trim()
        val match = TIME_REGEX.find(cleaned) ?: return null
        val hour = match.groupValues[1].toIntOrNull() ?: return null
        val minute = match.groupValues[2].toIntOrNull() ?: return null
        if (hour !in 0..23 || minute !in 0..59) return null
        return hour * 60 + minute
    }

    private fun cancelExistingAlarms(context: Context, alarmManager: AlarmManager) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val existing = prefs.getStringSet(KEY_SCHEDULED_CODES, emptySet()) ?: emptySet()
        for (codeStr in existing) {
            val code = codeStr.toIntOrNull() ?: continue
            val intent = Intent(context, ReminderReceiver::class.java)
            val pi = PendingIntent.getBroadcast(
                context,
                code,
                intent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            )
            if (pi != null) {
                alarmManager.cancel(pi)
                pi.cancel()
            }
        }
        prefs.edit().remove(KEY_SCHEDULED_CODES).apply()
    }

    private fun scheduleExact(
        context: Context,
        alarmManager: AlarmManager,
        requestCode: Int,
        fireAtMs: Long,
        title: String,
        body: String,
        tag: String,
        silent: Boolean,
        userId: String
    ) {
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            putExtra(ReminderReceiver.EXTRA_TITLE, title)
            putExtra(ReminderReceiver.EXTRA_BODY, body)
            putExtra(ReminderReceiver.EXTRA_TAG, tag)
            putExtra(ReminderReceiver.EXTRA_SILENT, silent)
            putExtra(ReminderReceiver.EXTRA_USER_ID, userId)
        }
        val pi = PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        try {
            alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAtMs, pi)
        } catch (_: SecurityException) {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAtMs, pi)
        }
    }
}
