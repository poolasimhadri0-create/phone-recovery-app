package com.umrn.phonerecovery

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import android.graphics.Bitmap
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.google.firebase.messaging.FirebaseMessaging
import com.umrn.phonerecovery.core.crypto.DeviceKeyManager
import com.umrn.phonerecovery.data.model.RegisterFcmTokenRequest
import com.umrn.phonerecovery.service.LocationCaptureHelper
import com.umrn.phonerecovery.service.PeriodicHeartbeatWorker
import com.umrn.phonerecovery.service.UmrnLiveMonitorService
import com.umrn.phonerecovery.ui.theme.UmrnTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private var webViewRef: WebView? = null
    private var pendingGeoOrigin: String? = null
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null
    private var loadErrorMessage by mutableStateOf<String?>(null)
    private var isLoading by mutableStateOf(true)

    private val foregroundPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { perms ->
        val locGranted = perms[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            perms[Manifest.permission.ACCESS_COARSE_LOCATION] == true ||
            LocationCaptureHelper.hasLocationPermission(this)

        pendingGeoCallback?.let { cb ->
            cb.invoke(pendingGeoOrigin, locGranted, false)
        }
        pendingGeoOrigin = null
        pendingGeoCallback = null
        if (locGranted) {
            UmrnLiveMonitorService.startIfReady(applicationContext)
        }

        if (locGranted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val bgGranted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_BACKGROUND_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
            if (!bgGranted) {
                backgroundPermLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            }
        }
    }

    private val backgroundPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        // Background GPS worker runs whenever OS grants background access
    }

    inner class UmrnAndroidBridge {
        @JavascriptInterface
        fun syncSession(accessToken: String?, refreshToken: String?, phone: String?) {
            val app = application as UmrnApplication
            if (!accessToken.isNullOrBlank()) {
                app.sessionStore.saveSession(
                    accessToken = accessToken,
                    refreshToken = refreshToken ?: "",
                    phoneE164 = phone ?: ""
                )
                if (!app.sessionStore.getEnrolledDeviceId().isNullOrBlank()) {
                    PeriodicHeartbeatWorker.schedule(applicationContext)
                    UmrnLiveMonitorService.startIfReady(applicationContext)
                }
            }
        }

        @JavascriptInterface
        fun clearSession() {
            val app = application as UmrnApplication
            app.sessionStore.clearSession()
            UmrnLiveMonitorService.stop(applicationContext)
        }

        @JavascriptInterface
        fun clearEnrolledDevice(deviceId: String?) {
            val app = application as UmrnApplication
            val current = app.sessionStore.getEnrolledDeviceId()
            if (deviceId.isNullOrBlank() || deviceId == current) {
                app.sessionStore.clearEnrolledDeviceId()
                UmrnLiveMonitorService.stop(applicationContext)
            }
        }

        @JavascriptInterface
        fun getSavedSessionJson(): String {
            val app = application as UmrnApplication
            val access = app.sessionStore.getAccessToken().orEmpty()
            val refresh = app.sessionStore.getRefreshToken().orEmpty()
            val phone = app.sessionStore.getPhoneE164().orEmpty()
            val deviceId = app.sessionStore.getEnrolledDeviceId().orEmpty()
            if (access.isBlank() && refresh.isBlank()) return "{}"
            return org.json.JSONObject().apply {
                put("accessToken", access)
                put("refreshToken", refresh)
                put("phone", phone)
                put("enrolledDeviceId", deviceId)
            }.toString()
        }

        @JavascriptInterface
        fun getPublicKeyPem(): String {
            return DeviceKeyManager.ensureKeyPairAndGetPublicPem()
        }

        @JavascriptInterface
        fun signCanonicalPayload(canonicalMessage: String?): String {
            if (canonicalMessage.isNullOrBlank()) return ""
            return DeviceKeyManager.signCanonicalPayload(canonicalMessage) ?: ""
        }

        @JavascriptInterface
        fun onDeviceEnrolled(deviceId: String?) {
            if (deviceId.isNullOrBlank()) return
            val app = application as UmrnApplication
            app.sessionStore.saveEnrolledDeviceId(deviceId)
            PeriodicHeartbeatWorker.schedule(applicationContext)
            UmrnLiveMonitorService.startIfReady(applicationContext)
            registerFcmTokenIfAvailable(deviceId)
            lifecycleScope.launch(Dispatchers.IO) {
                runCatching {
                    LocationCaptureHelper.captureAndUploadSignedLocation(
                        context = applicationContext,
                        sessionStore = app.sessionStore,
                        apiService = app.apiService,
                        reason = "ENROLL_BRIDGE"
                    )
                }
            }
        }

        @JavascriptInterface
        fun setBleBeaconId(bleBeaconId: String?) {
            if (bleBeaconId.isNullOrBlank()) return
            val app = application as UmrnApplication
            app.sessionStore.saveBleBeaconId(bleBeaconId)
        }

        @JavascriptInterface
        fun setSmsLocateConfig(trustedPhone: String?, keyword: String?) {
            val app = application as UmrnApplication
            app.sessionStore.saveSmsLocateConfig(trustedPhone, keyword)
        }

        @JavascriptInterface
        fun getEnrolledDeviceId(): String {
            val app = application as UmrnApplication
            return app.sessionStore.getEnrolledDeviceId().orEmpty()
        }

        @JavascriptInterface
        fun requestSmsPermissions() {
            runOnUiThread {
                val needed = mutableListOf<String>()
                listOf(
                    Manifest.permission.RECEIVE_SMS,
                    Manifest.permission.SEND_SMS
                ).forEach { perm ->
                    if (ContextCompat.checkSelfPermission(this@MainActivity, perm) != PackageManager.PERMISSION_GRANTED) {
                        needed.add(perm)
                    }
                }
                if (!LocationCaptureHelper.hasLocationPermission(this@MainActivity)) {
                    needed.add(Manifest.permission.ACCESS_FINE_LOCATION)
                    needed.add(Manifest.permission.ACCESS_COARSE_LOCATION)
                }
                if (needed.isNotEmpty()) {
                    foregroundPermLauncher.launch(needed.toTypedArray())
                }
            }
        }

        @JavascriptInterface
        fun openAppSettings() {
            runOnUiThread {
                runCatching {
                    val intent = Intent(
                        android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", packageName, null)
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                }
            }
        }

        @JavascriptInterface
        fun openRcsNotificationSettings() {
            runOnUiThread {
                runCatching {
                    val intent = Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                }
            }
        }

        @JavascriptInterface
        fun getSmsDiagnosticsJson(): String {
            val app = application as UmrnApplication
            val receiveSms = ContextCompat.checkSelfPermission(
                this@MainActivity,
                Manifest.permission.RECEIVE_SMS
            ) == PackageManager.PERMISSION_GRANTED
            val sendSms = ContextCompat.checkSelfPermission(
                this@MainActivity,
                Manifest.permission.SEND_SMS
            ) == PackageManager.PERMISSION_GRANTED
            val locGranted = LocationCaptureHelper.hasLocationPermission(this@MainActivity)
            val bgLocGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.ACCESS_BACKGROUND_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
            } else {
                locGranted
            }
            val enabledListeners = runCatching {
                android.provider.Settings.Secure.getString(
                    contentResolver,
                    "enabled_notification_listeners"
                ).orEmpty()
            }.getOrDefault("")
            val rcsListenerGranted = enabledListeners.contains(packageName)
            return org.json.JSONObject().apply {
                put("receiveSmsGranted", receiveSms)
                put("sendSmsGranted", sendSms)
                put("locationGranted", locGranted)
                put("backgroundLocationGranted", bgLocGranted)
                put("rcsListenerGranted", rcsListenerGranted)
                put("enrolledDeviceId", app.sessionStore.getEnrolledDeviceId().orEmpty())
                put("trustedPhone", app.sessionStore.getSmsTrustedPhone().orEmpty())
                put("keyword", app.sessionStore.getSmsKeyword())
                put("lastStatus", app.sessionStore.getLastSmsStatus())
            }.toString()
        }

        @JavascriptInterface
        fun testOfflineSmsNow(): String {
            val app = application as UmrnApplication
            val trustedPhone = app.sessionStore.getSmsTrustedPhone().orEmpty()
            if (trustedPhone.isBlank()) {
                val msg = "Save a Trusted Family Phone Number first."
                app.sessionStore.setLastSmsStatus(msg)
                return msg
            }
            app.sessionStore.setLastSmsStatus("Testing offline SMS reply to $trustedPhone...")
            lifecycleScope.launch(Dispatchers.IO) {
                com.umrn.phonerecovery.service.UmrnSmsReceiver.executeSmsLocationReply(
                    context = applicationContext,
                    destination = trustedPhone,
                    subId = -1
                )
            }
            return "Testing SMS reply to $trustedPhone..."
        }

        @JavascriptInterface
        fun setLiveNotificationEnabled(enabled: Boolean) {
            val app = application as UmrnApplication
            app.sessionStore.setLiveNotificationEnabled(enabled)
            if (enabled) {
                UmrnLiveMonitorService.startIfReady(applicationContext)
            } else {
                UmrnLiveMonitorService.stop(applicationContext)
            }
        }

        @JavascriptInterface
        fun requestNativePermissions() {
            runOnUiThread {
                requestAllRuntimePermissions()
            }
        }

        @JavascriptInterface
        fun getDeviceInfoJson(): String {
            val manu = Build.MANUFACTURER.orEmpty().trim()
            val model = Build.MODEL.orEmpty().trim()
            val friendlyName = when {
                model.isBlank() && manu.isBlank() -> "Android Device"
                manu.isBlank() -> model
                model.isBlank() -> manu
                model.startsWith(manu, ignoreCase = true) -> model
                else -> "${manu.uppercase()} $model"
            }
            return org.json.JSONObject().apply {
                put("deviceName", friendlyName)
                put("platform", "Android")
                put("model", friendlyName)
                put("osVersion", "Android ${Build.VERSION.RELEASE ?: "14"}")
            }.toString()
        }
    }

    private fun requestAllRuntimePermissions() {
        val needed = mutableListOf<String>()
        if (!LocationCaptureHelper.hasLocationPermission(this)) {
            needed.add(Manifest.permission.ACCESS_FINE_LOCATION)
            needed.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
        if ((application as UmrnApplication).sessionStore.isLiveNotificationEnabled() &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            listOf(
                Manifest.permission.BLUETOOTH_ADVERTISE,
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_CONNECT
            ).forEach { perm ->
                if (ContextCompat.checkSelfPermission(this, perm) != PackageManager.PERMISSION_GRANTED) {
                    needed.add(perm)
                }
            }
        }
        listOf(
            Manifest.permission.RECEIVE_SMS,
            Manifest.permission.SEND_SMS
        ).forEach { perm ->
            if (ContextCompat.checkSelfPermission(this, perm) != PackageManager.PERMISSION_GRANTED) {
                needed.add(perm)
            }
        }
        if (needed.isNotEmpty()) {
            foregroundPermLauncher.launch(needed.toTypedArray())
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED
        ) {
            backgroundPermLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
    }

    private fun registerFcmTokenIfAvailable(deviceId: String) {
        try {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
                if (!token.isNullOrBlank()) {
                    val app = application as UmrnApplication
                    lifecycleScope.launch(Dispatchers.IO) {
                        runCatching {
                            app.apiService.registerFcmToken(
                                RegisterFcmTokenRequest(
                                    fcmToken = token,
                                    deviceId = deviceId,
                                    platform = "android"
                                )
                            )
                        }
                    }
                }
            }
        } catch (_: Exception) {
            // Firebase optional until google-services.json is added
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val app = application as UmrnApplication
        val bootToken = app.sessionStore.getAccessToken()
        val bootDeviceId = app.sessionStore.getEnrolledDeviceId()
        if (!bootToken.isNullOrBlank() && !bootDeviceId.isNullOrBlank()) {
            PeriodicHeartbeatWorker.schedule(applicationContext)
            UmrnLiveMonitorService.startIfReady(applicationContext)
            lifecycleScope.launch(Dispatchers.IO) {
                runCatching {
                    val dev = app.apiService.getDevice(bootDeviceId)
                    if (!dev.bleBeaconId.isNullOrBlank()) {
                        app.sessionStore.saveBleBeaconId(dev.bleBeaconId)
                    }
                    if (!dev.offlineSmsContactPhone.isNullOrBlank() || app.sessionStore.getSmsTrustedPhone() == null) {
                        app.sessionStore.saveSmsLocateConfig(
                            dev.offlineSmsContactPhone,
                            dev.offlineSmsKeyword
                        )
                    }
                }
            }
        }

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    val wv = webViewRef
                    if (wv != null && wv.canGoBack()) {
                        wv.goBack()
                    } else {
                        finish()
                    }
                }
            }
        )

        val homeUrl = BuildConfig.API_BASE_URL.trimEnd('/') + "/"

        setContent {
            UmrnTheme {
                Surface(
                    modifier = Modifier
                        .fillMaxSize()
                        .systemBarsPadding(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    Box(modifier = Modifier.fillMaxSize()) {
                        AndroidView(
                            modifier = Modifier.fillMaxSize(),
                            factory = { ctx ->
                                WebView(ctx).apply {
                                    layoutParams = ViewGroup.LayoutParams(
                                        ViewGroup.LayoutParams.MATCH_PARENT,
                                        ViewGroup.LayoutParams.MATCH_PARENT
                                    )
                                    settings.javaScriptEnabled = true
                                    settings.domStorageEnabled = true
                                    settings.databaseEnabled = true
                                    settings.setGeolocationEnabled(true)
                                    settings.allowFileAccess = false
                                    settings.allowContentAccess = false
                                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                                    settings.cacheMode = WebSettings.LOAD_DEFAULT
                                    settings.userAgentString = "${settings.userAgentString} UMRNAndroidApp/1.0"

                                    addJavascriptInterface(UmrnAndroidBridge(), "UmrnAndroidBridge")

                                    webViewClient = object : WebViewClient() {
                                        override fun shouldOverrideUrlLoading(
                                            view: WebView?,
                                            request: WebResourceRequest?
                                        ): Boolean {
                                            val uri = request?.url ?: return false
                                            val host = uri.host.orEmpty()
                                            val appHost = Uri.parse(homeUrl).host.orEmpty()
                                            val isHttps = uri.scheme.equals("https", ignoreCase = true)
                                            // Keep embedded iframe loads (such as Google Maps embed & Firebase auth iframes) inside WebView
                                            if (isHttps && (request?.isForMainFrame == false || host == appHost || host.endsWith("firebaseapp.com") || (host.endsWith("google.com") && (uri.path?.contains("/_/auth") == true || uri.path?.startsWith("/maps/embed") == true)))) {
                                                return false
                                            }
                                            runCatching {
                                                startActivity(Intent(Intent.ACTION_VIEW, uri))
                                            }
                                            return true
                                        }

                                        override fun onPageStarted(
                                            view: WebView?,
                                            url: String?,
                                            favicon: Bitmap?
                                        ) {
                                            isLoading = true
                                            loadErrorMessage = null
                                        }

                                        override fun onPageFinished(view: WebView?, url: String?) {
                                            isLoading = false
                                        }

                                        override fun onReceivedError(
                                            view: WebView?,
                                            request: WebResourceRequest?,
                                            error: WebResourceError?
                                        ) {
                                            if (request?.isForMainFrame == true) {
                                                isLoading = false
                                                loadErrorMessage = error?.description?.toString()
                                                    ?: "Unable to connect to Mobile Recovery server."
                                            }
                                        }
                                    }

                                    webChromeClient = object : WebChromeClient() {
                                        override fun onGeolocationPermissionsShowPrompt(
                                            origin: String?,
                                            callback: GeolocationPermissions.Callback?
                                        ) {
                                            if (callback == null) return
                                            if (LocationCaptureHelper.hasLocationPermission(ctx)) {
                                                callback.invoke(origin, true, false)
                                            } else {
                                                pendingGeoOrigin = origin
                                                pendingGeoCallback = callback
                                                requestAllRuntimePermissions()
                                            }
                                        }

                                        override fun onPermissionRequest(request: PermissionRequest?) {
                                            val reqHost = request?.origin?.host.orEmpty()
                                            val appHost = Uri.parse(homeUrl).host.orEmpty()
                                            if (reqHost == appHost) {
                                                request?.grant(request.resources)
                                            } else {
                                                request?.deny()
                                            }
                                        }
                                    }

                                    loadUrl(homeUrl)
                                    webViewRef = this
                                }
                            }
                        )

                        if (isLoading) {
                            LinearProgressIndicator(
                                modifier = Modifier
                                    .align(Alignment.TopCenter)
                                    .fillMaxWidth()
                            )
                        }

                        loadErrorMessage?.let { errText ->
                            Surface(modifier = Modifier.fillMaxSize()) {
                                Column(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .padding(24.dp),
                                    verticalArrangement = Arrangement.Center,
                                    horizontalAlignment = Alignment.CenterHorizontally
                                ) {
                                    Text(
                                        text = "Connection Unavailable",
                                        style = MaterialTheme.typography.titleLarge,
                                        fontWeight = FontWeight.Bold
                                    )
                                    Text(
                                        text = errText,
                                        modifier = Modifier.padding(vertical = 12.dp),
                                        textAlign = TextAlign.Center,
                                        style = MaterialTheme.typography.bodyMedium
                                    )
                                    Button(onClick = {
                                        loadErrorMessage = null
                                        isLoading = true
                                        webViewRef?.loadUrl(homeUrl)
                                    }) {
                                        Text("Retry")
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
