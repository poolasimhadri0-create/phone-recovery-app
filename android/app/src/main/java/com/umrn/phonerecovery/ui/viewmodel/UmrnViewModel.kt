package com.umrn.phonerecovery.ui.viewmodel

import android.app.Activity
import android.app.Application
import android.os.Build
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseException
import com.google.firebase.FirebaseTooManyRequestsException
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthException
import com.google.firebase.auth.FirebaseAuthInvalidCredentialsException
import com.google.firebase.auth.PhoneAuthCredential
import com.google.firebase.auth.PhoneAuthOptions
import com.google.firebase.auth.PhoneAuthProvider
import com.google.firebase.messaging.FirebaseMessaging
import com.umrn.phonerecovery.BuildConfig
import com.umrn.phonerecovery.UmrnApplication
import com.umrn.phonerecovery.core.crypto.DeviceKeyManager
import com.umrn.phonerecovery.data.model.*
import com.umrn.phonerecovery.service.LocationCaptureHelper
import com.umrn.phonerecovery.service.PeriodicHeartbeatWorker
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

private suspend fun <T> Task<T>.awaitResult(): T = suspendCancellableCoroutine { cont ->
    addOnSuccessListener { result -> cont.resume(result) }
    addOnFailureListener { exc -> cont.resumeWithException(exc) }
}

data class ChatItem(val role: String, val content: String)

data class UmrnUiState(
    val isAuthenticated: Boolean = false,
    val phoneE164: String = "",
    val email: String = "",
    val otpChannel: String = BuildConfig.OTP_CHANNEL,
    val enrolledDeviceId: String? = null,
    val otpChallengeId: String? = null,
    val devOtpHint: String? = null,
    val loading: Boolean = false,
    val error: String? = null,
    val statusMessage: String? = null,
    val devices: List<DeviceDto> = emptyList(),
    val selectedDevice: DeviceDto? = null,
    val activeLocation: LocationSnapshotDto? = null,
    val securityEvents: List<SecurityEventDto> = emptyList(),
    val recoveryCodes: List<String> = emptyList(),
    val unusedRecoveryCodesCount: Int = 0,
    val chatMessages: List<ChatItem> = emptyList()
)

class UmrnViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as UmrnApplication
    private val session = app.sessionStore
    private val api = app.apiService
    private var forceResendToken: PhoneAuthProvider.ForceResendingToken? = null

    private val _uiState = MutableStateFlow(
        UmrnUiState(
            isAuthenticated = !session.getAccessToken().isNullOrBlank(),
            phoneE164 = session.getPhoneE164() ?: "",
            enrolledDeviceId = session.getEnrolledDeviceId()
        )
    )
    val uiState: StateFlow<UmrnUiState> = _uiState.asStateFlow()

    init {
        if (_uiState.value.isAuthenticated) {
            refreshDashboard()
        }
    }

    fun resetOtpFlow() {
        forceResendToken = null
        _uiState.update {
            it.copy(otpChallengeId = null, devOtpHint = null, error = null, statusMessage = null)
        }
    }

    fun requestOtp(
        phoneE164: String,
        email: String = "",
        channel: String = BuildConfig.OTP_CHANNEL,
        activity: Activity? = null,
        onAutoVerified: (() -> Unit)? = null
    ) {
        val trimmedPhone = phoneE164.trim()
        val trimmedEmail = email.trim().lowercase()
        val activeChannel = channel.lowercase()
        viewModelScope.launch {
            _uiState.update { it.copy(loading = true, error = null, statusMessage = null) }
            if (BuildConfig.USE_DEV_OTP_AUTH || activeChannel == "email" || activeChannel == "whatsapp") {
                try {
                    val res = when {
                        BuildConfig.USE_DEV_OTP_AUTH -> api.requestDevOtp(DevOtpRequest(phoneE164 = trimmedPhone))
                        activeChannel == "email" -> api.requestEmailOtp(
                            EmailOtpRequest(phoneE164 = trimmedPhone, email = trimmedEmail)
                        )
                        else -> api.requestWhatsAppOtp(DevOtpRequest(phoneE164 = trimmedPhone))
                    }
                    _uiState.update {
                        it.copy(
                            loading = false,
                            phoneE164 = trimmedPhone,
                            email = trimmedEmail,
                            otpChannel = activeChannel,
                            otpChallengeId = res.challengeId,
                            devOtpHint = res.devOtpCode,
                            statusMessage = res.message
                        )
                    }
                } catch (e: Exception) {
                    _uiState.update { it.copy(loading = false, error = parseApiError(e, "Failed to send OTP")) }
                }
                return@launch
            }

            if (activity == null) {
                _uiState.update { it.copy(loading = false, error = "Activity context required for SMS verification.") }
                return@launch
            }

            val firebaseAuth = runCatching { FirebaseAuth.getInstance() }.getOrElse { exc ->
                _uiState.update {
                    it.copy(
                        loading = false,
                        error = "Firebase is not initialized yet. Place google-services.json in android/app/ first. (${exc.message})"
                    )
                }
                return@launch
            }

            val callbacks = object : PhoneAuthProvider.OnVerificationStateChangedCallbacks() {
                override fun onVerificationCompleted(credential: PhoneAuthCredential) {
                    viewModelScope.launch {
                        signInWithFirebaseCredential(credential, onAutoVerified ?: {})
                    }
                }

                override fun onVerificationFailed(e: FirebaseException) {
                    val friendly = when {
                        e is FirebaseAuthInvalidCredentialsException ->
                            "Invalid mobile number format. Include country code (e.g. +919000495107)."
                        e is FirebaseTooManyRequestsException ->
                            "Too many SMS OTP requests. Please wait and try again later."
                        (e as? FirebaseAuthException)?.errorCode == "ERROR_BILLING_NOT_ENABLED" ||
                            (e.message?.contains("BILLING", ignoreCase = true) == true) ->
                            "Firebase Blaze billing is required for real SMS OTPs on Firebase Console."
                        else -> e.localizedMessage ?: "SMS OTP verification failed."
                    }
                    _uiState.update { it.copy(loading = false, error = friendly) }
                }

                override fun onCodeSent(
                    verificationId: String,
                    token: PhoneAuthProvider.ForceResendingToken
                ) {
                    forceResendToken = token
                    _uiState.update {
                        it.copy(
                            loading = false,
                            phoneE164 = trimmedPhone,
                            otpChallengeId = verificationId,
                            devOtpHint = null,
                            statusMessage = "SMS OTP sent to $trimmedPhone via Firebase Phone Auth."
                        )
                    }
                }
            }

            try {
                val builder = PhoneAuthOptions.newBuilder(firebaseAuth)
                    .setPhoneNumber(trimmedPhone)
                    .setTimeout(120L, TimeUnit.SECONDS)
                    .setActivity(activity)
                    .setCallbacks(callbacks)
                forceResendToken?.let { builder.setForceResendingToken(it) }
                PhoneAuthProvider.verifyPhoneNumber(builder.build())
            } catch (e: Exception) {
                _uiState.update { it.copy(loading = false, error = e.message ?: "Unable to start SMS OTP.") }
            }
        }
    }

    private suspend fun signInWithFirebaseCredential(
        credential: PhoneAuthCredential,
        onSuccess: () -> Unit
    ) {
        try {
            val auth = FirebaseAuth.getInstance()
            val authResult = auth.signInWithCredential(credential).awaitResult()
            val firebaseUser = authResult.user
                ?: throw IllegalStateException("Firebase sign-in returned no user.")
            val tokenResult = firebaseUser.getIdToken(true).awaitResult()
            val idToken = tokenResult.token
                ?: throw IllegalStateException("Unable to read Firebase ID token.")

            val res = api.verifyFirebase(
                FirebaseTokenRequest(
                    firebaseToken = idToken,
                    acceptedTerms = true,
                    trustedDeviceLabel = "${Build.MANUFACTURER} ${Build.MODEL}"
                )
            )
            session.saveSession(res.accessToken, res.refreshToken, res.user.phoneE164)
            forceResendToken = null
            val initialCodes = if (res.user.unusedRecoveryCodesCount == 0) {
                runCatching { api.generateRecoveryCodes().codes }.getOrDefault(emptyList())
            } else {
                emptyList()
            }
            _uiState.update {
                it.copy(
                    loading = false,
                    isAuthenticated = true,
                    phoneE164 = res.user.phoneE164,
                    otpChallengeId = null,
                    devOtpHint = null,
                    recoveryCodes = initialCodes,
                    unusedRecoveryCodesCount = if (initialCodes.isNotEmpty()) initialCodes.size else res.user.unusedRecoveryCodesCount,
                    statusMessage = "Mobile number verified."
                )
            }
            refreshDashboard()
            onSuccess()
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    loading = false,
                    error = e.localizedMessage ?: "Invalid or expired OTP code."
                )
            }
        }
    }

    fun verifyOtp(otp: String, onSuccess: () -> Unit) {
        val challengeId = _uiState.value.otpChallengeId ?: return
        val phone = _uiState.value.phoneE164
        val email = _uiState.value.email
        val channel = _uiState.value.otpChannel
        viewModelScope.launch {
            _uiState.update { it.copy(loading = true, error = null) }
            if (BuildConfig.USE_DEV_OTP_AUTH || channel == "email" || channel == "whatsapp") {
                try {
                    val res = when {
                        BuildConfig.USE_DEV_OTP_AUTH -> api.verifyDevOtp(
                            DevOtpVerifyRequest(phoneE164 = phone, otp = otp.trim(), challengeId = challengeId)
                        )
                        channel == "email" -> api.verifyEmailOtp(
                            EmailOtpVerifyRequest(
                                phoneE164 = phone,
                                email = email,
                                otp = otp.trim(),
                                challengeId = challengeId
                            )
                        )
                        else -> api.verifyWhatsAppOtp(
                            DevOtpVerifyRequest(phoneE164 = phone, otp = otp.trim(), challengeId = challengeId)
                        )
                    }
                    session.saveSession(res.accessToken, res.refreshToken, res.user.phoneE164)
                    val initialCodes = if (res.user.unusedRecoveryCodesCount == 0) {
                        runCatching { api.generateRecoveryCodes().codes }.getOrDefault(emptyList())
                    } else {
                        emptyList()
                    }
                    _uiState.update {
                        it.copy(
                            loading = false,
                            isAuthenticated = true,
                            phoneE164 = res.user.phoneE164,
                            otpChallengeId = null,
                            devOtpHint = null,
                            recoveryCodes = initialCodes,
                            unusedRecoveryCodesCount = if (initialCodes.isNotEmpty()) initialCodes.size else res.user.unusedRecoveryCodesCount
                        )
                    }
                    refreshDashboard()
                    onSuccess()
                } catch (e: Exception) {
                    _uiState.update { it.copy(loading = false, error = parseApiError(e, "Invalid OTP")) }
                }
                return@launch
            }

            val credential = PhoneAuthProvider.getCredential(challengeId, otp.trim())
            signInWithFirebaseCredential(credential, onSuccess)
        }
    }

    fun recoverWithCode(phoneE164: String, recoveryCode: String, onSuccess: () -> Unit) {
        viewModelScope.launch {
            _uiState.update { it.copy(loading = true, error = null) }
            try {
                val res = api.recoverAccount(
                    AccountRecoveryRequest(
                        phoneE164 = phoneE164.trim(),
                        recoveryCode = recoveryCode.trim()
                    )
                )
                session.saveSession(res.accessToken, res.refreshToken, res.user.phoneE164)
                _uiState.update {
                    it.copy(
                        loading = false,
                        isAuthenticated = true,
                        phoneE164 = res.user.phoneE164,
                        statusMessage = "Recovered account securely."
                    )
                }
                refreshDashboard()
                onSuccess()
            } catch (e: Exception) {
                _uiState.update { it.copy(loading = false, error = e.message ?: "Recovery failed") }
            }
        }
    }

    private fun parseApiError(e: Exception, fallback: String): String {
        if (e is retrofit2.HttpException) {
            val raw = runCatching { e.response()?.errorBody()?.string() }.getOrNull()
            if (!raw.isNullOrBlank()) {
                val parsed = runCatching {
                    com.google.gson.JsonParser.parseString(raw).asJsonObject
                }.getOrNull()
                val msg = parsed?.get("message")?.asString ?: parsed?.get("detail")?.asString
                if (!msg.isNullOrBlank()) return msg
            }
        }
        return e.localizedMessage ?: fallback
    }

    fun enrollCurrentPhone(
        deviceName: String,
        locationGranted: Boolean,
        notificationsGranted: Boolean,
        batteryPermitted: Boolean = false,
        onSuccess: () -> Unit
    ) {
        viewModelScope.launch {
            _uiState.update { it.copy(loading = true, error = null) }
            try {
                val pubPem = DeviceKeyManager.ensureKeyPairAndGetPublicPem()
                val device = api.enrollDevice(
                    DeviceEnrollRequest(
                        deviceName = deviceName.ifBlank { "${Build.MANUFACTURER} ${Build.MODEL}" },
                        platform = "Android",
                        model = "${Build.MANUFACTURER} ${Build.MODEL}",
                        osVersion = "Android ${Build.VERSION.RELEASE}",
                        publicKey = pubPem,
                        permissions = DevicePermissionsDto(
                            locationGranted = locationGranted,
                            notificationsGranted = notificationsGranted,
                            batteryPermitted = batteryPermitted
                        )
                    )
                )
                session.saveEnrolledDeviceId(device.deviceId)
                registerFcmTokenIfAvailable(device.deviceId)
                PeriodicHeartbeatWorker.schedule(app.applicationContext)
                if (locationGranted) {
                    LocationCaptureHelper.captureAndUploadSignedLocation(
                        context = app.applicationContext,
                        sessionStore = session,
                        apiService = api,
                        reason = "ENROLL"
                    )
                }
                _uiState.update {
                    it.copy(
                        loading = false,
                        enrolledDeviceId = device.deviceId,
                        statusMessage = "${device.deviceName} enrolled & protected."
                    )
                }
                refreshDashboard()
                onSuccess()
            } catch (e: Exception) {
                _uiState.update { it.copy(loading = false, error = e.message ?: "Enrollment failed") }
            }
        }
    }

    private fun registerFcmTokenIfAvailable(deviceId: String) {
        try {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { fcmToken ->
                if (!fcmToken.isNullOrBlank()) {
                    viewModelScope.launch {
                        runCatching {
                            api.registerFcmToken(
                                RegisterFcmTokenRequest(
                                    fcmToken = fcmToken,
                                    deviceId = deviceId,
                                    platform = "android"
                                )
                            )
                        }
                    }
                }
            }
        } catch (_: Exception) {
            // Firebase google-services.json not yet configured
        }
    }

    fun refreshDashboard() {
        viewModelScope.launch {
            _uiState.update { it.copy(loading = true, error = null) }
            try {
                val list = api.listDevices().devices
                val events = runCatching { api.getSecurityEvents() }.getOrDefault(emptyList())
                val selected = _uiState.value.selectedDevice?.let { cur ->
                    list.find { it.deviceId == cur.deviceId }
                } ?: list.firstOrNull()
                _uiState.update {
                    it.copy(
                        loading = false,
                        devices = list,
                        selectedDevice = selected,
                        activeLocation = selected?.lastLocation,
                        securityEvents = events
                    )
                }
            } catch (e: Exception) {
                _uiState.update { it.copy(loading = false, error = e.message ?: "Failed to load devices") }
            }
        }
    }

    fun selectDevice(device: DeviceDto) {
        _uiState.update {
            it.copy(selectedDevice = device, activeLocation = device.lastLocation, statusMessage = null)
        }
    }

    fun locateSelectedDevice() {
        val target = _uiState.value.selectedDevice ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(loading = true, error = null) }
            try {
                if (target.deviceId == session.getEnrolledDeviceId()) {
                    LocationCaptureHelper.captureAndUploadSignedLocation(
                        context = app.applicationContext,
                        sessionStore = session,
                        apiService = api,
                        reason = "MANUAL_LOCATE"
                    )
                }
                val ping = api.requestRemoteLocate(target.deviceId)
                _uiState.update {
                    it.copy(
                        loading = false,
                        activeLocation = ping.lastLocation ?: it.activeLocation,
                        statusMessage = ping.note
                    )
                }
                if (ping.pingDispatched) {
                    delay(3000)
                    val refreshed = api.getLastLocation(target.deviceId)
                    if (refreshed.latitude != null) {
                        _uiState.update { it.copy(activeLocation = refreshed) }
                    }
                }
            } catch (e: Exception) {
                _uiState.update { it.copy(loading = false, error = e.message ?: "Locate failed") }
            }
        }
    }

    fun toggleLostMode(enable: Boolean) {
        val target = _uiState.value.selectedDevice ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(loading = true, error = null) }
            try {
                val updated = if (enable) {
                    api.enableLostMode(target.deviceId, LostModeRequest()).device
                } else {
                    api.cancelLostMode(target.deviceId)
                }
                _uiState.update { state ->
                    state.copy(
                        loading = false,
                        selectedDevice = updated,
                        devices = state.devices.map { if (it.deviceId == updated.deviceId) updated else it },
                        statusMessage = if (enable) "Lost Mode enabled" else "Lost Mode cancelled"
                    )
                }
            } catch (e: Exception) {
                _uiState.update { it.copy(loading = false, error = e.message ?: "Lost Mode update failed") }
            }
        }
    }

    fun generateRecoveryCodes() {
        viewModelScope.launch {
            _uiState.update { it.copy(loading = true, error = null) }
            try {
                val res = api.generateRecoveryCodes()
                _uiState.update {
                    it.copy(
                        loading = false,
                        recoveryCodes = res.codes,
                        unusedRecoveryCodesCount = res.codes.size
                    )
                }
            } catch (e: Exception) {
                _uiState.update { it.copy(loading = false, error = e.message ?: "Failed to generate codes") }
            }
        }
    }

    fun sendAiMessage(prompt: String) {
        if (prompt.isBlank()) return
        val deviceId = _uiState.value.selectedDevice?.deviceId
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    loading = true,
                    chatMessages = it.chatMessages + ChatItem("user", prompt)
                )
            }
            try {
                val res = api.assistantChat(AssistantChatRequest(message = prompt, deviceId = deviceId))
                _uiState.update {
                    it.copy(
                        loading = false,
                        chatMessages = it.chatMessages + ChatItem("assistant", res.reply)
                    )
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        loading = false,
                        chatMessages = it.chatMessages + ChatItem("assistant", "Error: ${e.message}")
                    )
                }
            }
        }
    }

    fun logout() {
        viewModelScope.launch {
            runCatching { api.logout() }
            session.clearSession()
            _uiState.value = UmrnUiState(isAuthenticated = false)
        }
    }
}
