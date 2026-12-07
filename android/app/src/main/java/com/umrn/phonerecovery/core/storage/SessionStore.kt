package com.umrn.phonerecovery.core.storage

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

class SessionStore(context: Context) {
    private val prefs: SharedPreferences = run {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            "umrn_secure_session_prefs",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    fun getAccessToken(): String? = prefs.getString(KEY_ACCESS_TOKEN, null)
    fun getRefreshToken(): String? = prefs.getString(KEY_REFRESH_TOKEN, null)
    fun getPhoneE164(): String? = prefs.getString(KEY_PHONE, null)
    fun getEnrolledDeviceId(): String? = prefs.getString(KEY_ENROLLED_DEVICE_ID, null)
    fun getBleBeaconId(): String? = prefs.getString(KEY_BLE_BEACON_ID, null)
    fun getSmsTrustedPhone(): String? = prefs.getString(KEY_SMS_TRUSTED_PHONE, null)
    fun getSmsKeyword(): String = prefs.getString(KEY_SMS_KEYWORD, null) ?: "LOCATE"
    fun getLastSmsStatus(): String = prefs.getString(KEY_LAST_SMS_STATUS, null) ?: ""
    fun isLiveNotificationEnabled(): Boolean = prefs.getBoolean(KEY_LIVE_NOTIFICATION_ENABLED, false)

    fun setLastSmsStatus(status: String) {
        prefs.edit().putString(KEY_LAST_SMS_STATUS, status.take(220)).apply()
    }

    fun saveLastKnownLocation(lat: Double, lng: Double, accuracy: Float?, timeMs: Long) {
        prefs.edit()
            .putString(KEY_LAST_LOC_LAT, lat.toString())
            .putString(KEY_LAST_LOC_LNG, lng.toString())
            .putFloat(KEY_LAST_LOC_ACC, accuracy ?: -1f)
            .putLong(KEY_LAST_LOC_TIME, timeMs)
            .apply()
    }

    fun getLastKnownLocation(): android.location.Location? {
        val lat = prefs.getString(KEY_LAST_LOC_LAT, null)?.toDoubleOrNull() ?: return null
        val lng = prefs.getString(KEY_LAST_LOC_LNG, null)?.toDoubleOrNull() ?: return null
        val acc = prefs.getFloat(KEY_LAST_LOC_ACC, -1f)
        val timeMs = prefs.getLong(KEY_LAST_LOC_TIME, 0L)
        return android.location.Location("umrn_cached_gps").apply {
            latitude = lat
            longitude = lng
            if (acc >= 0f) accuracy = acc
            time = if (timeMs > 0L) timeMs else System.currentTimeMillis()
        }
    }

    fun setLiveNotificationEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_LIVE_NOTIFICATION_ENABLED, enabled).apply()
    }

    fun saveSession(accessToken: String, refreshToken: String, phoneE164: String) {
        prefs.edit()
            .putString(KEY_ACCESS_TOKEN, accessToken)
            .putString(KEY_REFRESH_TOKEN, refreshToken)
            .putString(KEY_PHONE, phoneE164)
            .apply()
    }

    fun saveEnrolledDeviceId(deviceId: String) {
        prefs.edit().putString(KEY_ENROLLED_DEVICE_ID, deviceId).apply()
    }

    fun saveBleBeaconId(bleBeaconId: String) {
        prefs.edit().putString(KEY_BLE_BEACON_ID, bleBeaconId).apply()
    }

    fun saveSmsLocateConfig(trustedPhone: String?, keyword: String?) {
        val editor = prefs.edit()
        if (trustedPhone.isNullOrBlank()) {
            editor.remove(KEY_SMS_TRUSTED_PHONE)
        } else {
            editor.putString(KEY_SMS_TRUSTED_PHONE, trustedPhone.trim())
        }
        val cleanKw = keyword?.trim()?.uppercase()?.ifBlank { "LOCATE" } ?: "LOCATE"
        editor.putString(KEY_SMS_KEYWORD, cleanKw)
        editor.apply()
    }

    fun clearEnrolledDeviceId() {
        prefs.edit()
            .remove(KEY_ENROLLED_DEVICE_ID)
            .remove(KEY_BLE_BEACON_ID)
            .remove(KEY_SMS_TRUSTED_PHONE)
            .remove(KEY_SMS_KEYWORD)
            .apply()
    }

    fun clearSession() {
        prefs.edit().clear().apply()
    }

    companion object {
        private const val KEY_ACCESS_TOKEN = "access_token"
        private const val KEY_REFRESH_TOKEN = "refresh_token"
        private const val KEY_PHONE = "phone_e164"
        private const val KEY_ENROLLED_DEVICE_ID = "enrolled_device_id"
        private const val KEY_BLE_BEACON_ID = "ble_beacon_id"
        private const val KEY_SMS_TRUSTED_PHONE = "sms_trusted_phone"
        private const val KEY_SMS_KEYWORD = "sms_keyword"
        private const val KEY_LAST_SMS_STATUS = "last_sms_status"
        private const val KEY_LIVE_NOTIFICATION_ENABLED = "live_notification_enabled"
        private const val KEY_LAST_LOC_LAT = "last_loc_lat"
        private const val KEY_LAST_LOC_LNG = "last_loc_lng"
        private const val KEY_LAST_LOC_ACC = "last_loc_acc"
        private const val KEY_LAST_LOC_TIME = "last_loc_time"
    }
}
