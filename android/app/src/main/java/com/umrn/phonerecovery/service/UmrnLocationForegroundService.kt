package com.umrn.phonerecovery.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.umrn.phonerecovery.UmrnApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicInteger

/**
 * Short-lived foreground location service woken up by high-priority FCM push or
 * Offline SMS Locate so exact GPS coordinates are captured even while the screen is locked
 * and Data/Wi-Fi/Bluetooth are OFF.
 */
class UmrnLocationForegroundService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val activeTasks = AtomicInteger(0)

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannel()
        val notification = buildNotification()

        if (!LocationCaptureHelper.hasLocationPermission(applicationContext)) {
            if (intent?.action == ACTION_SMS_LOCATE_REPLY) {
                val destination = intent.getStringExtra(EXTRA_DESTINATION).orEmpty()
                val subId = intent.getIntExtra(EXTRA_SUB_ID, -1)
                if (destination.isNotBlank()) {
                    activeTasks.incrementAndGet()
                    scope.launch {
                        try {
                            UmrnSmsReceiver.executeSmsLocationReply(applicationContext, destination, subId)
                        } finally {
                            if (activeTasks.decrementAndGet() <= 0) stopSelf()
                        }
                    }
                    return START_NOT_STICKY
                }
            }
            stopSelf(startId)
            return START_NOT_STICKY
        }

        val started = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            true
        }.getOrDefault(false)

        if (!started) {
            stopSelf(startId)
            return START_NOT_STICKY
        }

        if (intent?.action == ACTION_SMS_LOCATE_REPLY) {
            val destination = intent.getStringExtra(EXTRA_DESTINATION).orEmpty()
            val subId = intent.getIntExtra(EXTRA_SUB_ID, -1)
            if (destination.isNotBlank()) {
                activeTasks.incrementAndGet()
                scope.launch {
                    try {
                        UmrnSmsReceiver.executeSmsLocationReply(applicationContext, destination, subId)
                    } finally {
                        if (activeTasks.decrementAndGet() <= 0) stopSelf()
                    }
                }
            } else if (activeTasks.get() == 0) {
                stopSelf(startId)
            }
            return START_NOT_STICKY
        }

        val reason = intent?.getStringExtra(EXTRA_REASON) ?: "FCM_WAKEUP"
        val app = application as UmrnApplication
        activeTasks.incrementAndGet()
        scope.launch {
            try {
                LocationCaptureHelper.captureAndUploadSignedLocation(
                    context = applicationContext,
                    sessionStore = app.sessionStore,
                    apiService = app.apiService,
                    reason = reason
                )
            } finally {
                if (activeTasks.decrementAndGet() <= 0) stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                "UMRN Recovery Protection",
                NotificationManager.IMPORTANCE_MIN
            ).apply {
                description = "Active during explicit Locate My Phone or Lost Mode recovery checks."
                setSound(null, null)
                enableVibration(false)
                setShowBadge(false)
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("UMRN Device Protection")
            .setContentText("Syncing authorized recovery location...")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "umrn_recovery_channel"
        private const val NOTIFICATION_ID = 7001
        private const val EXTRA_REASON = "reason"
        const val ACTION_SMS_LOCATE_REPLY = "com.umrn.phonerecovery.ACTION_SMS_LOCATE_REPLY"
        private const val EXTRA_DESTINATION = "destination"
        private const val EXTRA_SUB_ID = "sub_id"

        fun startForLocate(context: Context, reason: String) {
            val intent = Intent(context, UmrnLocationForegroundService::class.java).apply {
                putExtra(EXTRA_REASON, reason)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun startForSmsReply(context: Context, destination: String, subId: Int) {
            val intent = Intent(context, UmrnLocationForegroundService::class.java).apply {
                action = ACTION_SMS_LOCATE_REPLY
                putExtra(EXTRA_DESTINATION, destination)
                putExtra(EXTRA_SUB_ID, subId)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }
    }
}
