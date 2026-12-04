package com.umrn.phonerecovery.service

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Telephony
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import com.umrn.phonerecovery.UmrnApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Listens for incoming SMS from the configured Trusted Family Number containing the secret
 * command (default "UMRN LOCATE") and replies with a GPS Google Maps link even when Data & Wi-Fi are OFF.
 */
class UmrnSmsReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val app = context.applicationContext as? UmrnApplication ?: return
        val trustedPhone = app.sessionStore.getSmsTrustedPhone()
        if (trustedPhone.isNullOrBlank()) return
        val keyword = app.sessionStore.getSmsKeyword()

        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        if (messages.isEmpty()) return

        // Group multi-part SMS messages by originating sender
        val groupedBySender = LinkedHashMap<String, StringBuilder>()
        for (sms in messages) {
            val sender = sms.originatingAddress?.trim().orEmpty()
            val body = sms.messageBody.orEmpty()
            if (sender.isNotEmpty()) {
                groupedBySender.getOrPut(sender) { StringBuilder() }.append(body)
            }
        }

        val matchingSender = groupedBySender.entries.firstOrNull { (sender, bodyBuilder) ->
            UmrnSmsCommandMatcher.matchesCommand(sender, bodyBuilder.toString(), trustedPhone, keyword)
        }?.key ?: return

        val pendingResult = goAsync()
        val appCtx = context.applicationContext
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val loc = withTimeoutOrNull(10_000L) {
                    LocationCaptureHelper.getQuickCoordinates(appCtx, preferFresh = true)
                }
                val replyText = if (loc != null) {
                    UmrnSmsCommandMatcher.formatSmsLocationReply(
                        lat = loc.latitude,
                        lng = loc.longitude,
                        accuracyMeters = if (loc.hasAccuracy()) loc.accuracy else null
                    )
                } else {
                    "UMRN Alert: Phone is reachable on SIM network, waiting for GPS fix. Try again outdoors."
                }
                sendSmsReplySafely(appCtx, matchingSender, replyText)

                // Best-effort backend sync if internet happens to be reachable
                runCatching {
                    withTimeoutOrNull(4_000L) {
                        LocationCaptureHelper.captureAndUploadSignedLocation(
                            context = appCtx,
                            sessionStore = app.sessionStore,
                            apiService = app.apiService,
                            reason = "OFFLINE_SMS_LOCATE",
                            preferFastLastKnown = true
                        )
                    }
                }
            } finally {
                pendingResult.finish()
            }
        }
    }

    private fun sendSmsReplySafely(context: Context, destination: String, message: String) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            return
        }
        runCatching {
            val smsManager: SmsManager? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(SmsManager::class.java)
            } else {
                @Suppress("DEPRECATION")
                SmsManager.getDefault()
            }
            smsManager?.sendTextMessage(destination, null, message, null, null)
        }
    }
}
