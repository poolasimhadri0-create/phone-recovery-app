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

    fun clearEnrolledDeviceId() {
        prefs.edit()
            .remove(KEY_ENROLLED_DEVICE_ID)
            .remove(KEY_BLE_BEACON_ID)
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
    }
}
