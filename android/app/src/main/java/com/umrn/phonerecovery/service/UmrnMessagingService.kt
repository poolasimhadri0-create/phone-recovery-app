package com.umrn.phonerecovery.service

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.umrn.phonerecovery.UmrnApplication
import com.umrn.phonerecovery.data.model.RegisterFcmTokenRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Receives high-priority FCM wake-up signals (`LOCATE_NOW`, `LOST_MODE_ENABLED`)
 * even when the device is idle or screen-locked, and keeps FCM token synced.
 */
class UmrnMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val app = application as? UmrnApplication ?: return
        if (app.sessionStore.getAccessToken().isNullOrBlank()) return
        val deviceId = app.sessionStore.getEnrolledDeviceId()

        CoroutineScope(Dispatchers.IO).launch {
            try {
                app.apiService.registerFcmToken(
                    RegisterFcmTokenRequest(
                        fcmToken = token,
                        deviceId = deviceId,
                        platform = "android"
                    )
                )
            } catch (_: Exception) {
                // Retry on next enrollment / app launch
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val action = message.data["action"] ?: return
        val app = application as? UmrnApplication ?: return
        val enrolledDeviceId = app.sessionStore.getEnrolledDeviceId() ?: return
        val targetDeviceId = message.data["device_id"]

        if (targetDeviceId != null && targetDeviceId != enrolledDeviceId) return

        if (action == "LOCATE_NOW" || action == "LOST_MODE_ENABLED") {
            UmrnLocationForegroundService.startForLocate(applicationContext, action)
        }
    }
}
