package com.umrn.phonerecovery.service

import android.app.Notification
import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.umrn.phonerecovery.UmrnApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/**
 * Listens to incoming RCS / Google Messages / carrier Messaging notifications when Notification
 * Access is granted so even RCS Chat messages like "locate" receive a direct GPS reply.
 */
class UmrnNotificationCommandService : NotificationListenerService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val recentReplies = ConcurrentHashMap<String, Long>()

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName.orEmpty()
        if (pkg !in MESSAGING_PACKAGES) return

        val app = application as? UmrnApplication ?: return
        val trustedPhone = app.sessionStore.getSmsTrustedPhone()
        if (trustedPhone.isNullOrBlank()) return

        val notification = sbn.notification ?: return
        val extras = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val messageText = extractLatestMessageText(extras)
        if (messageText.isBlank()) return

        // Never trigger on our own location reply echoes
        val low = messageText.lowercase(Locale.US)
        if (low.contains("umrn location:") || low.contains("maps.google.com/?q=") || low.contains("umrn alert:")) {
            return
        }

        val keyword = app.sessionStore.getSmsKeyword()
        if (!UmrnSmsCommandMatcher.keywordMatches(messageText, keyword)) return

        // Verify phone digits if the notification title/sender carries a number
        val titleDigits = UmrnSmsCommandMatcher.normalizeDigits(title)
        if (titleDigits.length >= 7 && !UmrnSmsCommandMatcher.phonesMatch(title, trustedPhone)) {
            app.sessionStore.setLastSmsStatus("Ignored RCS/Msg locate from non-trusted sender ($title).")
            return
        }

        val dedupKey = "${pkg}:${title}:${messageText.take(40)}"
        val now = System.currentTimeMillis()
        val prev = recentReplies[dedupKey]
        if (prev != null && (now - prev) < 30_000L) return
        recentReplies[dedupKey] = now

        val replyPair = findInlineReplyAction(notification)

        scope.launch {
            val loc = withTimeoutOrNull(20_000L) {
                LocationCaptureHelper.getQuickCoordinates(
                    context = applicationContext,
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
                "UMRN Alert: Phone reachable, waiting for GPS fix. Turn Location ON in phone settings."
            }

            var repliedViaRcs = false
            if (replyPair != null) {
                repliedViaRcs = sendInlineNotificationReply(replyPair.first, replyPair.second, replyText)
            }

            if (repliedViaRcs) {
                val coordLabel = if (loc != null) {
                    String.format(Locale.US, "%.5f, %.5f", loc.latitude, loc.longitude)
                } else {
                    "GPS pending"
                }
                app.sessionStore.setLastSmsStatus("Replied via RCS/Msg to $title ($coordLabel) at ${Instant.now()}")
            } else {
                // Fallback to SMS reply back to saved trusted family number
                UmrnSmsReceiver.executeSmsLocationReply(applicationContext, trustedPhone, subId = -1)
            }

            runCatching {
                withTimeoutOrNull(4_000L) {
                    LocationCaptureHelper.captureAndUploadSignedLocation(
                        context = applicationContext,
                        sessionStore = app.sessionStore,
                        apiService = app.apiService,
                        reason = "RCS_MESSAGE_LOCATE",
                        preferFastLastKnown = true
                    )
                }
            }
        }
    }

    private fun extractLatestMessageText(extras: Bundle): String {
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        if (text.isNotEmpty()) return text
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
        if (bigText.isNotEmpty()) return bigText
        return ""
    }

    private fun findInlineReplyAction(notification: Notification): Pair<Notification.Action, RemoteInput>? {
        val actions = notification.actions ?: return null
        for (action in actions) {
            val inputs = action.remoteInputs ?: continue
            for (input in inputs) {
                if (input.allowFreeFormInput) {
                    return action to input
                }
            }
        }
        return null
    }

    private fun sendInlineNotificationReply(
        action: Notification.Action,
        remoteInput: RemoteInput,
        replyText: String
    ): Boolean {
        return runCatching {
            val fillIn = Intent()
            val results = Bundle().apply {
                putCharSequence(remoteInput.resultKey, replyText)
            }
            RemoteInput.addResultsToIntent(arrayOf(remoteInput), fillIn, results)
            action.actionIntent.send(this, 0, fillIn)
            true
        }.getOrDefault(false)
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private val MESSAGING_PACKAGES = setOf(
            "com.google.android.apps.messaging",
            "com.android.mms",
            "com.coloros.mms",
            "com.oplus.mms",
            "com.samsung.android.messaging",
            "com.oneplus.mms"
        )
    }
}
