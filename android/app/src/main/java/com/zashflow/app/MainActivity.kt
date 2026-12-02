package com.zashflow.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.JsResult
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.app.NotificationManagerCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    companion object {
        private const val PREFS_NAME = "zashflow_native_prefs"
        private const val KEY_THEME = "app_theme"
        private const val KEY_USER = "app_user"
        private const val KEY_AUTO_PROMPTED = "notif_auto_prompted"
        private const val KEY_HYPEROS_FLOAT_PROMPTED = "hyperos_float_prompted"
        private const val ASSET_HOST = "appassets.androidplatform.net"
    }

    private lateinit var webView: WebView
    private var pageLoaded = false
    private var pendingNavigateView: String? = null
    private var pendingNavigateUser: String? = null
    private var pendingExportJson: String? = null
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null

    private val notifPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val state = if (granted && NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            "granted"
        } else {
            NotificationHelper.getPermissionState(this)
        }
        if (state == "granted") {
            NotificationHelper.ensureChannels(this)
            ReminderScheduler.rescheduleFromPrefs(this)
            maybePromptXiaomiFloatingOnce()
        }
        dispatchPermissionToJs(state)
    }

    private val createBackupLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri ->
        val content = pendingExportJson
        pendingExportJson = null
        if (uri != null && content != null) {
            runCatching {
                contentResolver.openOutputStream(uri)?.use { stream ->
                    stream.write(content.toByteArray(Charsets.UTF_8))
                }
            }
        }
    }

    private val openFileLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = pendingFileCallback
        pendingFileCallback = null
        if (callback == null) return@registerForActivityResult
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(uris)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(R.style.Theme_ZashFlow)
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedTheme = prefs.getString(KEY_THEME, "light") ?: "light"
        val savedUser = prefs.getString(KEY_USER, BuildConfig.APP_FLAVOR) ?: BuildConfig.APP_FLAVOR

        AppCompatDelegate.setDefaultNightMode(
            if (savedTheme == "dark") AppCompatDelegate.MODE_NIGHT_YES
            else AppCompatDelegate.MODE_NIGHT_NO
        )

        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        NotificationHelper.ensureChannels(this)

        webView = WebView(this)
        setContentView(webView)
        applySystemColors(savedTheme, savedUser)

        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
        }
        webView.overScrollMode = WebView.OVER_SCROLL_NEVER
        webView.addJavascriptInterface(ZashFlowBridge(this), "ZashFlowNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url
                if (uri.host == ASSET_HOST) return false
                val scheme = uri.scheme?.lowercase() ?: ""
                if (scheme == "http" || scheme == "https" || scheme == "mailto") {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                    return true
                }
                return false
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                pageLoaded = true
                flushPendingNavigation()
                maybeAutoPromptNotificationPermission()
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    openFileLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    pendingFileCallback = null
                    false
                }
            }

            override fun onJsAlert(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle(getString(R.string.app_name))
                    .setMessage(message ?: "")
                    .setPositiveButton(android.R.string.ok) { _, _ -> result?.confirm() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }

            override fun onJsConfirm(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle(getString(R.string.app_name))
                    .setMessage(message ?: "")
                    .setPositiveButton(android.R.string.ok) { _, _ -> result?.confirm() }
                    .setNegativeButton(android.R.string.cancel) { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!pageLoaded) {
                    finish()
                    return
                }
                webView.evaluateJavascript(
                    "(function(){ return typeof window.__zashflowBack === 'function' ? !!window.__zashflowBack() : false; })()"
                ) { handled ->
                    if (handled != "true") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })

        captureNavigationIntent(intent)
        val startUrl = "https://$ASSET_HOST/assets/www/${BuildConfig.START_PAGE}"
        webView.loadUrl(startUrl)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        captureNavigationIntent(intent)
        flushPendingNavigation()
    }

    override fun onResume() {
        super.onResume()
        if (pageLoaded) {
            val state = NotificationHelper.getPermissionState(this)
            if (state == "granted") {
                ReminderScheduler.rescheduleFromPrefs(this)
            }
            dispatchPermissionToJs(state)
        }
    }

    override fun onDestroy() {
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
        webView.destroy()
        super.onDestroy()
    }

    fun applyNativeTheme(theme: String, userId: String) {
        val cleanTheme = if (theme == "dark") "dark" else "light"
        val cleanUser = if (userId == "niza") "niza" else "zaki"
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val prevTheme = prefs.getString(KEY_THEME, "light")
        prefs.edit()
            .putString(KEY_THEME, cleanTheme)
            .putString(KEY_USER, cleanUser)
            .apply()

        applySystemColors(cleanTheme, cleanUser)
        if (prevTheme != cleanTheme) {
            AppCompatDelegate.setDefaultNightMode(
                if (cleanTheme == "dark") AppCompatDelegate.MODE_NIGHT_YES
                else AppCompatDelegate.MODE_NIGHT_NO
            )
        }
    }

    @Suppress("DEPRECATION")
    private fun applySystemColors(theme: String, userId: String) {
        val isDark = theme == "dark"
        val isNiza = userId == "niza"
        val bgHex = when {
            isDark && isNiza -> "#180412"
            isDark -> "#061121"
            isNiza -> "#FFE3F0"
            else -> "#EEF6FF"
        }
        val bgColor = Color.parseColor(bgHex)
        window.decorView.setBackgroundColor(bgColor)
        if (::webView.isInitialized) {
            webView.setBackgroundColor(bgColor)
        }
        window.statusBarColor = bgColor
        window.navigationBarColor = bgColor

        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
    }

    fun requestNativeNotificationPermission(userInitiated: Boolean) {
        NotificationHelper.ensureChannels(this)
        if (NotificationHelper.hasNotificationPermission(this)) {
            ReminderScheduler.rescheduleFromPrefs(this)
            dispatchPermissionToJs("granted")
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val canPrompt = !NotificationHelper.wasPermissionAsked(this) ||
                shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)
            if (canPrompt) {
                NotificationHelper.markPermissionAsked(this)
                notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                return
            }
        }

        if (userInitiated) {
            openAppNotificationSettings()
        } else {
            dispatchPermissionToJs(NotificationHelper.getPermissionState(this))
        }
    }

    private fun maybeAutoPromptNotificationPermission() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.getBoolean(KEY_AUTO_PROMPTED, false)) {
            if (NotificationHelper.hasNotificationPermission(this)) {
                maybePromptXiaomiFloatingOnce()
            }
            return
        }
        prefs.edit().putBoolean(KEY_AUTO_PROMPTED, true).apply()
        if (!NotificationHelper.hasNotificationPermission(this)) {
            requestNativeNotificationPermission(userInitiated = false)
        } else {
            maybePromptXiaomiFloatingOnce()
        }
    }

    private fun maybePromptXiaomiFloatingOnce() {
        if (!NotificationHelper.isXiaomiHyperOs()) return
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.getBoolean(KEY_HYPEROS_FLOAT_PROMPTED, false)) return
        prefs.edit().putBoolean(KEY_HYPEROS_FLOAT_PROMPTED, true).apply()

        AlertDialog.Builder(this)
            .setTitle("Aktifkan Notifikasi Mengambang")
            .setMessage("HP Xiaomi/POCO mematikan popup mengambang secara bawaan untuk aplikasi baru. Ketuk tombol di bawah untuk langsung membuka pengaturan notifikasi dan menyalakan 'Floating notifications'.")
            .setPositiveButton("Aktifkan (1 Ketuk)") { _, _ ->
                if (pageLoaded) {
                    webView.evaluateJavascript(
                        "if (typeof window.__onZashFlowXiaomiFloatOpened === 'function') { window.__onZashFlowXiaomiFloatOpened(); }",
                        null
                    )
                }
                NotificationHelper.openFloatingChannelSettings(this, silent = false)
            }
            .setNegativeButton("Nanti", null)
            .show()
    }

    private fun openAppNotificationSettings() {
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        }
        runCatching { startActivity(intent) }
    }

    fun exportBackupJson(filename: String, jsonStr: String) {
        pendingExportJson = jsonStr
        val safeName = filename.ifBlank { "zashflow-backup.json" }
        createBackupLauncher.launch(safeName)
    }

    private fun dispatchPermissionToJs(state: String) {
        if (!pageLoaded) return
        val quoted = JSONObject.quote(state)
        webView.evaluateJavascript(
            "if (typeof window.__onZashFlowNativePerm === 'function') { window.__onZashFlowNativePerm($quoted); }",
            null
        )
    }

    private fun captureNavigationIntent(intent: Intent?) {
        val view = intent?.getStringExtra(NotificationHelper.EXTRA_NAVIGATE_VIEW)
        val user = intent?.getStringExtra(NotificationHelper.EXTRA_NAVIGATE_USER)
        if (!view.isNullOrBlank()) {
            pendingNavigateView = view
            pendingNavigateUser = user
        }
    }

    private fun flushPendingNavigation() {
        if (!pageLoaded) return
        val view = pendingNavigateView ?: return
        val user = pendingNavigateUser ?: BuildConfig.APP_FLAVOR
        pendingNavigateView = null
        pendingNavigateUser = null
        val qView = JSONObject.quote(view)
        val qUser = JSONObject.quote(user)
        webView.evaluateJavascript(
            "if (typeof window.__zashflowNavigate === 'function') { window.__zashflowNavigate($qView, $qUser); }",
            null
        )
    }
}
