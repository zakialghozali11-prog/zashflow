package com.zashflow.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;

import androidx.appcompat.app.AppCompatDelegate;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SharedPreferences prefs = getSharedPreferences(
            ZashFlowNativeSettingsPlugin.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        String savedTheme = prefs.getString(ZashFlowNativeSettingsPlugin.KEY_THEME, "light");
        String savedUser = prefs.getString(ZashFlowNativeSettingsPlugin.KEY_USER, BuildConfig.APP_FLAVOR);

        AppCompatDelegate.setDefaultNightMode(
            "dark".equals(savedTheme) ? AppCompatDelegate.MODE_NIGHT_YES : AppCompatDelegate.MODE_NIGHT_NO
        );

        registerPlugin(ZashFlowNativeSettingsPlugin.class);
        super.onCreate(savedInstanceState);

        ZashFlowNativeSettingsPlugin.ensureFloatingChannel(this);
        ZashFlowNativeSettingsPlugin.applyWindowColors(getWindow(), savedTheme, savedUser);
    }
}
