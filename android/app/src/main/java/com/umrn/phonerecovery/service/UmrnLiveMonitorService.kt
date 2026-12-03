package com.umrn.phonerecovery.service

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.gson.JsonParser
import com.umrn.phonerecovery.MainActivity
import com.umrn.phonerecovery.UmrnApplication
import com.umrn.phonerecovery.core.network.ApiClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Persistent lightweight WebSocket + heartbeat monitor that keeps this device
 * connected to the UMRN recovery backend without requiring FCM, auto-refreshes
 * expired JWT tokens, and uploads fresh high-accuracy GPS coordinates the instant
 * a remote `LOCATE_NOW` or `LOST_MODE_ENABLED` command arrives.
 */
class UmrnLiveMonitorService : Service() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val wsClient by lazy { ApiClient.createWebSocketClient() }
    private var monitorLoopJob: Job? = null
    @Volatile
    private var activeWebSocket: WebSocket? = null
    private val uploadInFlight = AtomicBoolean(false)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        val app = application as UmrnApplication
        val token = app.sessionStore.getAccessToken()
        val deviceId = app.sessionStore.getEnrolledDeviceId()
        if (token.isNullOrBlank() || deviceId.isNullOrBlank() || !hasLocationPermission(this)) {
            stopSelf()
            return START_NOT_STICKY
        }

        if (monitorLoopJob?.isActive != true) {
            monitorLoopJob = serviceScope.launch {
                runCatching {
                    LocationCaptureHelper.captureAndUploadSignedLocation(
                        context = applicationContext,
                        sessionStore = app.sessionStore,
                        apiService = app.apiService,
                        reason = "LIVE_MONITOR_START"
                    )
                }
                maintainLiveChannel(app)
            }
        }
        return START_STICKY
    }

    private suspend fun maintainLiveChannel(app: UmrnApplication) {
        var backoffMs = 2_000L
        while (serviceScope.isActive) {
            val deviceId = app.sessionStore.getEnrolledDeviceId()
            val token = app.sessionStore.getAccessToken()
            if (deviceId.isNullOrBlank() || token.isNullOrBlank() || !hasLocationPermission(this)) {
                stopSelf()
                return
            }

            val closedSignal = kotlinx.coroutines.CompletableDeferred<Int>()
            val wsUrl = ApiClient.buildLiveWsUrl(deviceId, token)
            val req = Request.Builder().url(wsUrl).build()

            val socket = wsClient.newWebSocket(req, object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    backoffMs = 2_000L
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    handleServerMessage(app, text)
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(1000, null)
                    closedSignal.complete(code)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    closedSignal.complete(code)
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    val code = response?.code ?: -1
                    closedSignal.complete(code)
                }
            })
            activeWebSocket = socket

            val pingJob = serviceScope.launch {
                while (isActive && !closedSignal.isCompleted) {
                    delay(25_000L)
                    runCatching { socket.send("""{"type":"ping"}""") }
                }
            }

            val closeCode = closedSignal.await()
            pingJob.cancel()
            activeWebSocket = null

            if (closeCode == 4401 || closeCode == 401) {
                ApiClient.refreshAccessTokenBlocking(app.sessionStore, token)
            }

            // Heartbeat HTTP fallback in case WebSocket temporarily dropped while locate is pending
            val staleOrForbidden = runCatching {
                val hb = app.apiService.sendHeartbeat(deviceId)
                if (hb.locatePending) {
                    triggerImmediateGpsUpload(app, hb.pendingCommand ?: "LOCATE_NOW")
                }
                false
            }.getOrElse { err ->
                err is retrofit2.HttpException && (err.code() == 403 || err.code() == 404)
            }

            if (staleOrForbidden) {
                app.sessionStore.clearEnrolledDeviceId()
                stopSelf()
                return
            }

            delay(backoffMs)
            backoffMs = (backoffMs * 2).coerceAtMost(20_000L)
        }
    }

    private fun handleServerMessage(app: UmrnApplication, text: String) {
        val action = runCatching {
            val obj = JsonParser.parseString(text).asJsonObject
            if (obj.has("action")) obj.get("action").asString else null
        }.getOrNull() ?: return

        if (action == "LOCATE_NOW" || action == "LOST_MODE_ENABLED") {
            triggerImmediateGpsUpload(app, action)
        }
    }

    private fun triggerImmediateGpsUpload(app: UmrnApplication, reason: String) {
        if (!uploadInFlight.compareAndSet(false, true)) return
        serviceScope.launch {
            try {
                LocationCaptureHelper.captureAndUploadSignedLocation(
                    context = applicationContext,
                    sessionStore = app.sessionStore,
                    apiService = app.apiService,
                    reason = reason
                )
            } finally {
                uploadInFlight.set(false)
            }
        }
    }

    override fun onDestroy() {
        runCatching { activeWebSocket?.close(1000, "Service stopped") }
        activeWebSocket = null
        monitorLoopJob?.cancel()
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Mobile Recovery Live Protection",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps live Find My Phone location channel ready while location permission is enabled."
                setSound(null, null)
                enableVibration(false)
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Mobile Recovery Active")
            .setContentText("Device online — ready for Find My Phone locate requests")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "umrn_live_monitor_channel"
        private const val NOTIFICATION_ID = 7002

        fun hasLocationPermission(context: Context): Boolean {
            val fine = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
            val coarse = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_COARSE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
            return fine || coarse
        }

        fun startIfReady(context: Context) {
            val app = context.applicationContext as? UmrnApplication ?: return
            if (app.sessionStore.getAccessToken().isNullOrBlank()) return
            if (app.sessionStore.getEnrolledDeviceId().isNullOrBlank()) return
            if (!hasLocationPermission(context)) return

            val intent = Intent(context, UmrnLiveMonitorService::class.java)
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            }
        }

        fun stop(context: Context) {
            runCatching {
                context.stopService(Intent(context, UmrnLiveMonitorService::class.java))
            }
        }
    }
}
