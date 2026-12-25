package com.umrn.phonerecovery.service

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.PowerManager
import android.provider.Telephony
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import androidx.core.content.ContextCompat
import com.umrn.phonerecovery.UmrnApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.util.Locale
import java.util.UUID
import kotlin.coroutines.resume

/**
 * Listens for incoming SMS from the configured Trusted Family Number containing the secret
 * command (default "UMRN LOCATE") and replies with a GPS Google Maps link even when Data & Wi-Fi are OFF.
 */
class UmrnSmsReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val app = context.applicationContext as? UmrnApplication ?: return
        val trustedPhone = app.sessionStore.getSmsTrustedPhone()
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

        if (trustedPhone.isNullOrBlank()) {
            val keywordHit = groupedBySender.values.any { UmrnSmsCommandMatcher.keywordMatches(it.toString(), keyword) }
            if (keywordHit) {
                app.sessionStore.setLastSmsStatus("Received $keyword SMS, but Trusted Family Number is not synced to this phone yet.")
            }
            return
        }

        val matchingSender = groupedBySender.entries.firstOrNull { (sender, bodyBuilder) ->
            UmrnSmsCommandMatcher.matchesCommand(sender, bodyBuilder.toString(), trustedPhone, keyword)
        }?.key
        if (matchingSender == null) {
            val keywordHitSender = groupedBySender.entries.firstOrNull { (_, bodyBuilder) ->
                UmrnSmsCommandMatcher.keywordMatches(bodyBuilder.toString(), keyword)
            }?.key
            if (keywordHitSender != null) {
                app.sessionStore.setLastSmsStatus("Ignored $keyword from non-trusted number ($keywordHitSender). Saved trusted: $trustedPhone")
            }
            return
        }

        val subId = extractSubscriptionId(intent)
        val appCtx = context.applicationContext
        app.sessionStore.setLastSmsStatus("Locate SMS received from $matchingSender, acquiring GPS...")

        val startedForeground = if (LocationCaptureHelper.hasLocationPermission(appCtx)) {
            runCatching {
                UmrnLocationForegroundService.startForSmsReply(appCtx, matchingSender, subId)
                true
            }.getOrDefault(false)
        } else {
            false
        }
        if (startedForeground) {
            return
        }

        val pendingResult = goAsync()
        val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "umrn:sms_locate")?.apply {
            setReferenceCounted(false)
            runCatching { acquire(28_000L) }
        }

        CoroutineScope(Dispatchers.IO).launch {
            try {
                executeSmsLocationReply(appCtx, matchingSender, subId)
            } finally {
                runCatching { if (wakeLock?.isHeld == true) wakeLock.release() }
                pendingResult.finish()
            }
        }
    }

    private fun extractSubscriptionId(intent: Intent): Int {
        val extras = intent.extras ?: return -1
        for (key in listOf("android.telephony.extra.SUBSCRIPTION_INDEX", "subscription")) {
            val intVal = extras.getInt(key, -1)
            if (intVal >= 0) return intVal
            val longVal = extras.getLong(key, -1L)
            if (longVal >= 0L && longVal <= Int.MAX_VALUE) return longVal.toInt()
        }
        return -1
    }

    companion object {
        private fun describeSmsError(code: Int): String = when (code) {
            Activity.RESULT_OK -> "Sent successfully"
            SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "Failed (check SIM SMS pack or App Settings)"
            SmsManager.RESULT_ERROR_RADIO_OFF -> "Failed (Airplane mode is ON)"
            SmsManager.RESULT_ERROR_NULL_PDU -> "Failed (SMS format error)"
            SmsManager.RESULT_ERROR_NO_SERVICE -> "Failed (No SIM mobile signal)"
            SmsManager.RESULT_ERROR_LIMIT_EXCEEDED -> "Failed (Daily SMS limit reached)"
            else -> "Failed (error $code)"
        }

        private fun resolveSmsManager(context: Context, subId: Int): SmsManager? {
            val targetSubId = if (subId >= 0) {
                subId
            } else {
                val def = SubscriptionManager.getDefaultSmsSubscriptionId()
                if (def != SubscriptionManager.INVALID_SUBSCRIPTION_ID) def else -1
            }
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val base = context.getSystemService(SmsManager::class.java)
                if (targetSubId >= 0 && base != null) base.createForSubscriptionId(targetSubId) else base
            } else {
                @Suppress("DEPRECATION")
                if (targetSubId >= 0) SmsManager.getSmsManagerForSubscriptionId(targetSubId) else SmsManager.getDefault()
            }
        }

        private suspend fun sendSmsAndAwaitResult(
            context: Context,
            destination: String,
            message: String,
            subId: Int
        ): Pair<Boolean, String> {
            val appCtx = context.applicationContext
            if (ContextCompat.checkSelfPermission(appCtx, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
                return false to "SEND_SMS_DENIED"
            }
            val smsManager = resolveSmsManager(appCtx, subId)
                ?: return false to "NO_SMS_MANAGER"

            val sentAction = "com.umrn.phonerecovery.SMS_SENT_${UUID.randomUUID()}"
            val resultCode: Int? = withTimeoutOrNull(15_000L) {
                suspendCancellableCoroutine<Int> { cont ->
                    val receiver = object : BroadcastReceiver() {
                        override fun onReceive(c: Context?, i: Intent?) {
                            val code = this.resultCode
                            runCatching { appCtx.unregisterReceiver(this) }
                            if (cont.isActive) cont.resume(code)
                        }
                    }
                    runCatching {
                        ContextCompat.registerReceiver(
                            appCtx,
                            receiver,
                            IntentFilter(sentAction),
                            ContextCompat.RECEIVER_NOT_EXPORTED
                        )
                    }.onFailure {
                        if (cont.isActive) cont.resume(-999)
                        return@suspendCancellableCoroutine
                    }
                    cont.invokeOnCancellation { runCatching { appCtx.unregisterReceiver(receiver) } }

                    val sentIntent = Intent(sentAction).setPackage(appCtx.packageName)
                    val sentPi = PendingIntent.getBroadcast(
                        appCtx,
                        UUID.randomUUID().hashCode(),
                        sentIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )

                    runCatching {
                        val parts = smsManager.divideMessage(message)
                        if (parts.size > 1) {
                            val sentIntents = ArrayList<PendingIntent>(parts.size)
                            parts.forEachIndexed { idx, _ ->
                                val partPi = if (idx == parts.lastIndex) {
                                    sentPi
                                } else {
                                    PendingIntent.getBroadcast(
                                        appCtx,
                                        UUID.randomUUID().hashCode(),
                                        Intent("${sentAction}_PART_$idx").setPackage(appCtx.packageName),
                                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                                    )
                                }
                                sentIntents.add(partPi)
                            }
                            smsManager.sendMultipartTextMessage(destination, null, parts, sentIntents, null)
                        } else {
                            smsManager.sendTextMessage(destination, null, message, sentPi, null)
                        }
                    }.onFailure { _ ->
                        runCatching { appCtx.unregisterReceiver(receiver) }
                        if (cont.isActive) cont.resume(-998)
                    }
                }
            }

            return when (resultCode) {
                Activity.RESULT_OK -> true to "DELIVERED_TO_CARRIER_OK"
                null -> false to "SENT_CALLBACK_TIMEOUT (SIM may have no default SMS / balance / ColorOS background SMS block)"
                -998 -> false to "SEND_EXCEPTION (Dual-SIM default SMS not selected)"
                -999 -> false to "RECEIVER_REGISTER_FAILED"
                else -> false to describeSmsError(resultCode)
            }
        }

        private fun isNetworkAvailable(context: Context): Boolean {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
            val active = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(active) ?: return false
            return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }

        private fun buildSubscriptionCandidates(primarySubId: Int): List<Int> {
            val ordered = LinkedHashSet<Int>()
            if (primarySubId >= 0) ordered.add(primarySubId)
            val defaults = listOf(
                runCatching { SubscriptionManager.getDefaultSmsSubscriptionId() }.getOrDefault(-1),
                runCatching { SubscriptionManager.getDefaultSubscriptionId() }.getOrDefault(-1),
                runCatching { SubscriptionManager.getDefaultVoiceSubscriptionId() }.getOrDefault(-1),
                runCatching { SubscriptionManager.getDefaultDataSubscriptionId() }.getOrDefault(-1)
            )
            defaults.filter { it >= 0 && it != SubscriptionManager.INVALID_SUBSCRIPTION_ID }
                .forEach { ordered.add(it) }
            if (ordered.isEmpty()) ordered.add(-1)
            return ordered.toList()
        }

        suspend fun executeSmsLocationReply(context: Context, destination: String, subId: Int = -1): String {
            val appCtx = context.applicationContext
            val app = appCtx as? UmrnApplication ?: return "App context unavailable"

            if (ContextCompat.checkSelfPermission(appCtx, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
                val msg = "Blocked: SEND_SMS permission is not granted on this phone."
                app.sessionStore.setLastSmsStatus(msg)
                return msg
            }

            val loc = withTimeoutOrNull(20_000L) {
                LocationCaptureHelper.getQuickCoordinates(
                    context = appCtx,
                    preferFresh = true,
                    freshTimeoutMs = 18_000L
                )
            }
            val replyText = if (loc != null) {
                val ageMinutes = if (loc.time > 0L) {
                    ((System.currentTimeMillis() - loc.time).coerceAtLeast(0L)) / 60_000L
                } else {
                    null
                }
                UmrnSmsCommandMatcher.formatSmsLocationReply(
                    lat = loc.latitude,
                    lng = loc.longitude,
                    accuracyMeters = if (loc.hasAccuracy()) loc.accuracy else null,
                    ageMinutes = ageMinutes
                )
            } else {
                "UMRN Alert: Phone is reachable on SIM network, waiting for GPS fix. Turn Location ON in phone settings."
            }

            val candidates = buildSubscriptionCandidates(subId)
            var ok = false
            var detail = "NO_SIM_CANDIDATES"
            for ((index, candidateSub) in candidates.withIndex()) {
                val attempt = sendSmsAndAwaitResult(appCtx, destination, replyText, candidateSub)
                ok = attempt.first
                detail = if (index == 0) attempt.second else "${attempt.second} (fallback SIM)"
                if (ok) break
            }

            val statusSummary = if (ok && loc != null) {
                "SMS sent to $destination (${String.format(Locale.US, "%.5f, %.5f", loc.latitude, loc.longitude)}) • $detail at ${Instant.now()}"
            } else if (ok) {
                "Sent waiting-for-GPS SMS to $destination • $detail"
            } else {
                "SMS failed to $destination • $detail"
            }
            app.sessionStore.setLastSmsStatus(statusSummary)

            if (isNetworkAvailable(appCtx)) {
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
            }
            return statusSummary
        }
    }
}
