package com.umrn.phonerecovery.data.model

import com.google.gson.annotations.SerializedName

data class DevOtpRequest(
    @SerializedName("phone_e164") val phoneE164: String,
    @SerializedName("accepted_terms") val acceptedTerms: Boolean = true
)

data class DevOtpIssuedResponse(
    @SerializedName("challenge_id") val challengeId: String,
    @SerializedName("expires_in_seconds") val expiresInSeconds: Int,
    @SerializedName("dev_otp_code") val devOtpCode: String?,
    val message: String
)

data class DevOtpVerifyRequest(
    @SerializedName("phone_e164") val phoneE164: String,
    val otp: String,
    @SerializedName("challenge_id") val challengeId: String,
    @SerializedName("accepted_terms") val acceptedTerms: Boolean = true
)

data class EmailOtpRequest(
    @SerializedName("phone_e164") val phoneE164: String,
    val email: String,
    @SerializedName("accepted_terms") val acceptedTerms: Boolean = true
)

data class EmailOtpVerifyRequest(
    @SerializedName("phone_e164") val phoneE164: String,
    val email: String,
    val otp: String,
    @SerializedName("challenge_id") val challengeId: String,
    @SerializedName("accepted_terms") val acceptedTerms: Boolean = true
)

data class FirebaseTokenRequest(
    @SerializedName("firebase_token") val firebaseToken: String,
    @SerializedName("accepted_terms") val acceptedTerms: Boolean = true,
    @SerializedName("trusted_device_label") val trustedDeviceLabel: String? = null
)

data class AccountRecoveryRequest(
    val method: String = "recovery_code",
    @SerializedName("phone_e164") val phoneE164: String,
    @SerializedName("recovery_code") val recoveryCode: String,
    @SerializedName("revoke_existing_sessions") val revokeExistingSessions: Boolean = false
)

data class RefreshTokenRequest(
    @SerializedName("refresh_token") val refreshToken: String
)

data class UserSummary(
    val id: String,
    @SerializedName("phone_e164") val phoneE164: String,
    val status: String,
    @SerializedName("passkey_enabled") val passkeyEnabled: Boolean,
    @SerializedName("unused_recovery_codes_count") val unusedRecoveryCodesCount: Int = 0
)

data class TokenPairResponse(
    @SerializedName("access_token") val accessToken: String,
    @SerializedName("refresh_token") val refreshToken: String,
    @SerializedName("expires_in_seconds") val expiresInSeconds: Int,
    val user: UserSummary
)

data class RecoveryCodesResponse(
    val codes: List<String>,
    val warning: String
)

data class DevicePermissionsDto(
    @SerializedName("location_granted") val locationGranted: Boolean,
    @SerializedName("notifications_granted") val notificationsGranted: Boolean,
    @SerializedName("battery_permitted") val batteryPermitted: Boolean = false
)

data class DeviceEnrollRequest(
    @SerializedName("device_name") val deviceName: String,
    val platform: String = "Android",
    val model: String,
    @SerializedName("os_version") val osVersion: String,
    @SerializedName("public_key") val publicKey: String,
    @SerializedName("key_algorithm") val keyAlgorithm: String = "ECDSA_P256",
    val permissions: DevicePermissionsDto
)

data class LocationSnapshotDto(
    @SerializedName("device_id") val deviceId: String?,
    val latitude: Double?,
    val longitude: Double?,
    @SerializedName("accuracy_meters") val accuracyMeters: Double?,
    @SerializedName("device_timestamp") val deviceTimestamp: String?,
    @SerializedName("server_received_at") val serverReceivedAt: String?,
    val source: String?,
    val freshness: String?,
    @SerializedName("is_stale") val isStale: Boolean?,
    @SerializedName("is_live") val isLive: Boolean?,
    @SerializedName("device_online") val deviceOnline: Boolean?,
    val available: Boolean? = true,
    val message: String? = null
)

data class DeviceDto(
    val id: String,
    @SerializedName("device_id") val deviceId: String,
    @SerializedName("device_name") val deviceName: String,
    val platform: String,
    val model: String?,
    @SerializedName("os_version") val osVersion: String?,
    val online: Boolean,
    @SerializedName("lost_mode_enabled") val lostModeEnabled: Boolean,
    @SerializedName("lost_mode_message") val lostModeMessage: String?,
    @SerializedName("location_permitted") val locationPermitted: Boolean,
    @SerializedName("last_seen_at") val lastSeenAt: String?,
    @SerializedName("last_location") val lastLocation: LocationSnapshotDto?,
    @SerializedName("ble_beacon_id") val bleBeaconId: String? = null,
    @SerializedName("offline_sms_contact_phone") val offlineSmsContactPhone: String? = null,
    @SerializedName("offline_sms_keyword") val offlineSmsKeyword: String? = null,
    @SerializedName("locate_pending") val locatePending: Boolean = false,
    @SerializedName("pending_command") val pendingCommand: String? = null
)

data class DeviceListResponse(
    val devices: List<DeviceDto>,
    val total: Int
)

data class LocationIngestRequest(
    val latitude: Double,
    val longitude: Double,
    val accuracy: Double?,
    val timestamp: String,
    val source: String,
    val nonce: String,
    @SerializedName("signature_b64") val signatureB64: String?
)

data class LocatePingResponse(
    @SerializedName("device_id") val deviceId: String,
    @SerializedName("ping_dispatched") val pingDispatched: Boolean,
    @SerializedName("tokens_targeted") val tokensTargeted: Int,
    @SerializedName("device_online") val deviceOnline: Boolean,
    @SerializedName("last_location") val lastLocation: LocationSnapshotDto?,
    @SerializedName("ws_targeted") val wsTargeted: Int = 0,
    val note: String
)

data class LostModeRequest(
    @SerializedName("lock_message") val lockMessage: String = "This device is protected by UMRN Lost Mode.",
    @SerializedName("duration_minutes") val durationMinutes: Int = 60
)

data class LostModeResponse(
    val device: DeviceDto,
    @SerializedName("recovery_session_id") val recoverySessionId: String,
    val status: String,
    @SerializedName("offline_notice") val offlineNotice: String?
)

data class RegisterFcmTokenRequest(
    @SerializedName("fcm_token") val fcmToken: String,
    @SerializedName("device_id") val deviceId: String?,
    val platform: String = "android"
)

data class OfflineDiscoveryIngestRequestDto(
    @SerializedName("ephemeral_identifier") val ephemeralIdentifier: String,
    @SerializedName("reporter_pseudonym") val reporterPseudonym: String,
    @SerializedName("report_nonce") val reportNonce: String,
    @SerializedName("encrypted_payload") val encryptedPayload: String,
    @SerializedName("integrity_mac") val integrityMac: String,
    @SerializedName("approx_latitude") val approxLatitude: Double?,
    @SerializedName("approx_longitude") val approxLongitude: Double?,
    @SerializedName("observed_at") val observedAt: String
)

data class AssistantChatRequest(
    val message: String,
    @SerializedName("device_id") val deviceId: String? = null
)

data class AssistantChatResponse(
    @SerializedName("conversation_id") val conversationId: String,
    val reply: String,
    val provider: String,
    @SerializedName("freshness_note") val freshnessNote: String?
)

data class SecurityEventDto(
    val id: String,
    @SerializedName("device_id") val deviceId: String?,
    @SerializedName("event_type") val eventType: String,
    val severity: String,
    val title: String,
    val description: String?,
    @SerializedName("created_at") val createdAt: String
)
