package com.umrn.phonerecovery.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.umrn.phonerecovery.UmrnApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Handles device boot, app replacement, low battery, and power-off shutdown broadcasts:
 * - On boot/update: immediately restarts periodic heartbeat & live monitor service.
 * - On shutdown: captures and uploads a fast last-known signed GPS coordinate before OS halts.
 * - On low battery: uploads a high-accuracy emergency snapshot and ensures monitor is running.
 */
class UmrnBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val app = context.applicationContext as? UmrnApplication ?: return
        if (app.sessionStore.getAccessToken().isNullOrBlank() ||
            app.sessionStore.getEnrolledDeviceId().isNullOrBlank()
        ) {
            return
        }

        when (action) {
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED -> {
                PeriodicHeartbeatWorker.schedule(context.applicationContext)
                UmrnLiveMonitorService.startIfReady(context.applicationContext)
                val pendingResult = goAsync()
                CoroutineScope(Dispatchers.IO).launch {
                    try {
                        withTimeoutOrNull(4_000L) {
                            LocationCaptureHelper.captureAndUploadSignedLocation(
                                context = context.applicationContext,
                                sessionStore = app.sessionStore,
                                apiService = app.apiService,
                                reason = "DEVICE_BOOT_ONLINE"
                            )
                        }
                    } finally {
                        pendingResult.finish()
                    }
                }
            }

            Intent.ACTION_SHUTDOWN,
            "android.intent.action.QUICKBOOT_POWEROFF",
            "com.htc.intent.action.QUICKBOOT_POWEROFF" -> {
                val pendingResult = goAsync()
                CoroutineScope(Dispatchers.IO).launch {
                    try {
                        withTimeoutOrNull(2_500L) {
                            LocationCaptureHelper.captureAndUploadSignedLocation(
                                context = context.applicationContext,
                                sessionStore = app.sessionStore,
                                apiService = app.apiService,
                                reason = "DEVICE_SHUTDOWN",
                                preferFastLastKnown = true
                            )
                        }
                    } finally {
                        pendingResult.finish()
                    }
                }
            }

            Intent.ACTION_BATTERY_LOW -> {
                PeriodicHeartbeatWorker.schedule(context.applicationContext)
                UmrnLiveMonitorService.startIfReady(context.applicationContext)
                val pendingResult = goAsync()
                CoroutineScope(Dispatchers.IO).launch {
                    try {
                        withTimeoutOrNull(5_000L) {
                            LocationCaptureHelper.captureAndUploadSignedLocation(
                                context = context.applicationContext,
                                sessionStore = app.sessionStore,
                                apiService = app.apiService,
                                reason = "LOW_BATTERY_LAST_GASP"
                            )
                        }
                    } finally {
                        pendingResult.finish()
                    }
                }
            }
        }
    }
}
