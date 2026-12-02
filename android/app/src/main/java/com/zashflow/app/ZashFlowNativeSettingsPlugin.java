package com.zashflow.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.Window;

import androidx.appcompat.app.AppCompatDelegate;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ZashFlowNativeSettings")
public class ZashFlowNativeSettingsPlugin extends Plugin {

    public static final String FLOATING_CHANNEL_ID = "zashflow_floating_alerts";
    public static final String FLOATING_CHANNEL_NAME = "ZashFlow Priority Alerts";
    public static final String FLOATING_CHANNEL_DESC = "Floating alerts for schedules and reminders.";
    public static final String PREFS_NAME = "zashflow_native_prefs";
    public static final String KEY_THEME = "app_theme";
    public static final String KEY_USER = "app_user";

    public static void ensureFloatingChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        NotificationChannel channel = new NotificationChannel(
            FLOATING_CHANNEL_ID,
            FLOATING_CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription(FLOATING_CHANNEL_DESC);
        channel.enableLights(true);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[]{0, 300, 120, 300, 120, 450});
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setSound(soundUri, attrs);
        channel.setShowBadge(true);

        manager.createNotificationChannel(channel);
    }

    public static boolean isXiaomiOem() {
        String mfr = Build.MANUFACTURER != null ? Build.MANUFACTURER.toLowerCase() : "";
        String brand = Build.BRAND != null ? Build.BRAND.toLowerCase() : "";
        return mfr.contains("xiaomi") || mfr.contains("redmi") || mfr.contains("poco")
            || brand.contains("xiaomi") || brand.contains("redmi") || brand.contains("poco");
    }

    @Override
    public void load() {
        super.load();
        ensureFloatingChannel(getContext());
    }

    @PluginMethod
    public void openFloatingNotificationSettings(PluginCall call) {
        Context context = getContext();
        ensureFloatingChannel(context);
        boolean opened = false;
        String target = "channel";
        Exception lastError = null;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                Intent channelIntent = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS);
                channelIntent.putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
                channelIntent.putExtra(Settings.EXTRA_CHANNEL_ID, FLOATING_CHANNEL_ID);
                channelIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(channelIntent);
                opened = true;
            } catch (Exception e) {
                lastError = e;
                opened = false;
            }
        }

        if (!opened) {
            target = "app_notifications";
            try {
                Intent appIntent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                appIntent.putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
                appIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(appIntent);
                opened = true;
            } catch (Exception e) {
                lastError = e;
                target = "app_details";
                try {
                    Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    details.setData(Uri.fromParts("package", context.getPackageName(), null));
                    details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(details);
                    opened = true;
                } catch (Exception e2) {
                    lastError = e2;
                    opened = false;
                }
            }
        }

        if (!opened) {
            call.reject(lastError != null && lastError.getMessage() != null
                ? lastError.getMessage()
                : "Unable to open notification settings");
            return;
        }

        JSObject ret = new JSObject();
        ret.put("opened", true);
        ret.put("target", target);
        call.resolve(ret);
    }

    @SuppressLint("BatteryLife")
    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        Context context = getContext();
        boolean opened = false;
        String target = "request_ignore";
        Exception lastError = null;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                Intent req = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                req.setData(Uri.parse("package:" + context.getPackageName()));
                req.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(req);
                opened = true;
            } catch (Exception e) {
                lastError = e;
                opened = false;
            }

            if (!opened) {
                target = "battery_list";
                try {
                    Intent listIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                    listIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(listIntent);
                    opened = true;
                } catch (Exception e) {
                    lastError = e;
                    opened = false;
                }
            }
        } else {
            JSObject ret = new JSObject();
            ret.put("opened", false);
            ret.put("supported", false);
            ret.put("target", "unsupported");
            call.resolve(ret);
            return;
        }

        if (!opened) {
            call.reject(lastError != null && lastError.getMessage() != null
                ? lastError.getMessage()
                : "Unable to open battery optimization settings");
            return;
        }

        JSObject ret = new JSObject();
        ret.put("opened", true);
        ret.put("supported", true);
        ret.put("target", target);
        call.resolve(ret);
    }

    @PluginMethod
    public void checkNotificationReadiness(PluginCall call) {
        Context context = getContext();
        ensureFloatingChannel(context);

        boolean notificationsEnabled = NotificationManagerCompat.from(context).areNotificationsEnabled();
        String permissionStatus;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED;
            permissionStatus = (granted && notificationsEnabled) ? "granted" : (notificationsEnabled ? "prompt" : "denied");
        } else {
            permissionStatus = notificationsEnabled ? "granted" : "denied";
        }

        int channelImportance = 5;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                NotificationChannel ch = manager.getNotificationChannel(FLOATING_CHANNEL_ID);
                if (ch != null) {
                    int rawImp = ch.getImportance();
                    channelImportance = rawImp >= NotificationManager.IMPORTANCE_HIGH ? 5 : rawImp;
                } else {
                    channelImportance = 0;
                }
            }
        }

        boolean isBatteryUnrestricted = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                isBatteryUnrestricted = pm.isIgnoringBatteryOptimizations(context.getPackageName());
            }
        }

        JSObject ret = new JSObject();
        ret.put("permissionStatus", permissionStatus);
        ret.put("channelImportance", channelImportance);
        ret.put("channelId", FLOATING_CHANNEL_ID);
        ret.put("isBatteryUnrestricted", isBatteryUnrestricted);
        ret.put("isNotificationsEnabled", notificationsEnabled);
        ret.put("isXiaomi", isXiaomiOem());
        ret.put("platform", "android");
        ret.put("flavor", BuildConfig.APP_FLAVOR);
        call.resolve(ret);
    }

    @PluginMethod
    public void getFlavor(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("flavor", BuildConfig.APP_FLAVOR);
        ret.put("platform", "android");
        call.resolve(ret);
    }

    @PluginMethod
    public void setTheme(PluginCall call) {
        String theme = "dark".equals(call.getString("theme")) ? "dark" : "light";
        String userId = "niza".equals(call.getString("userId")) ? "niza" : "zaki";

        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String prevTheme = prefs.getString(KEY_THEME, "light");
        prefs.edit()
            .putString(KEY_THEME, theme)
            .putString(KEY_USER, userId)
            .apply();

        getActivity().runOnUiThread(() -> {
            applyWindowColors(getActivity().getWindow(), theme, userId);
            if (!theme.equals(prevTheme)) {
                AppCompatDelegate.setDefaultNightMode(
                    "dark".equals(theme) ? AppCompatDelegate.MODE_NIGHT_YES : AppCompatDelegate.MODE_NIGHT_NO
                );
            }
        });

        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @SuppressWarnings("deprecation")
    public static void applyWindowColors(Window window, String theme, String userId) {
        if (window == null) return;
        boolean isDark = "dark".equals(theme);
        boolean isNiza = "niza".equals(userId);
        String bgHex = isDark ? (isNiza ? "#180412" : "#061121") : (isNiza ? "#FFE3F0" : "#EEF6FF");
        int bgColor = Color.parseColor(bgHex);
        window.getDecorView().setBackgroundColor(bgColor);
        window.setStatusBarColor(bgColor);
        window.setNavigationBarColor(bgColor);
        WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(window, window.getDecorView());
        controller.setAppearanceLightStatusBars(!isDark);
        controller.setAppearanceLightNavigationBars(!isDark);
    }
}
