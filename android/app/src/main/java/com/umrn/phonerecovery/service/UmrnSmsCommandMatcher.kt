package com.umrn.phonerecovery.service

import java.util.Locale

/**
 * Pure Kotlin SMS command & phone matcher for Offline SMS Locate (safe to run in JVM unit tests).
 */
object UmrnSmsCommandMatcher {

    fun normalizeDigits(raw: String?): String {
        if (raw.isNullOrBlank()) return ""
        return raw.filter { it.isDigit() }
    }

    fun phonesMatch(sender: String?, trustedPhone: String?): Boolean {
        val senderDigits = normalizeDigits(sender)
        val trustedDigits = normalizeDigits(trustedPhone)
        if (senderDigits.length < 7 || trustedDigits.length < 7) return false
        if (senderDigits == trustedDigits) return true
        if (senderDigits.length >= 10 && trustedDigits.length >= 10) {
            return senderDigits.takeLast(10) == trustedDigits.takeLast(10)
        }
        return false
    }

    fun keywordMatches(body: String?, keyword: String?): Boolean {
        val cleanKeyword = (keyword ?: "UMRN LOCATE").trim()
            .replace(Regex("\\s+"), " ")
            .uppercase(Locale.US)
        if (cleanKeyword.length < 3) return false
        val cleanBody = (body ?: "").trim()
            .replace(Regex("\\s+"), " ")
            .uppercase(Locale.US)
        if (cleanBody.isEmpty()) return false
        return cleanBody == cleanKeyword || cleanBody.startsWith("$cleanKeyword ")
    }

    fun matchesCommand(sender: String?, body: String?, trustedPhone: String?, keyword: String?): Boolean {
        return phonesMatch(sender, trustedPhone) && keywordMatches(body, keyword)
    }

    fun formatSmsLocationReply(lat: Double, lng: Double, accuracyMeters: Float?): String {
        val base = String.format(Locale.US, "UMRN Location: https://maps.google.com/?q=%.6f,%.6f", lat, lng)
        return if (accuracyMeters != null && accuracyMeters > 0f) {
            "$base (Acc ${accuracyMeters.toInt()}m)"
        } else {
            base
        }
    }
}
