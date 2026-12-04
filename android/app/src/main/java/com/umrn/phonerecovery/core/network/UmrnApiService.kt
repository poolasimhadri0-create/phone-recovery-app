package com.umrn.phonerecovery.core.network

import com.google.gson.Gson
import com.umrn.phonerecovery.BuildConfig
import com.umrn.phonerecovery.core.storage.SessionStore
import com.umrn.phonerecovery.data.model.*
import okhttp3.Authenticator
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response as OkHttpResponse
import okhttp3.Route
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import retrofit2.http.*
import java.util.concurrent.TimeUnit

interface UmrnApiService {
    @POST("api/v1/auth/email-otp/request")
    suspend fun requestEmailOtp(@Body body: EmailOtpRequest): DevOtpIssuedResponse

    @POST("api/v1/auth/email-otp/verify")
    suspend fun verifyEmailOtp(@Body body: EmailOtpVerifyRequest): TokenPairResponse

    @POST("api/v1/auth/whatsapp-otp/request")
    suspend fun requestWhatsAppOtp(@Body body: DevOtpRequest): DevOtpIssuedResponse

    @POST("api/v1/auth/whatsapp-otp/verify")
    suspend fun verifyWhatsAppOtp(@Body body: DevOtpVerifyRequest): TokenPairResponse

    @POST("api/v1/auth/dev-otp/request")
    suspend fun requestDevOtp(@Body body: DevOtpRequest): DevOtpIssuedResponse

    @POST("api/v1/auth/dev-otp/verify")
    suspend fun verifyDevOtp(@Body body: DevOtpVerifyRequest): TokenPairResponse

    @POST("api/v1/auth/register")
    suspend fun registerFirebase(@Body body: FirebaseTokenRequest): TokenPairResponse

    @POST("api/v1/auth/verify")
    suspend fun verifyFirebase(@Body body: FirebaseTokenRequest): TokenPairResponse

    @POST("api/v1/auth/recovery")
    suspend fun recoverAccount(@Body body: AccountRecoveryRequest): TokenPairResponse

    @POST("api/v1/auth/refresh")
    suspend fun refreshSession(@Body body: RefreshTokenRequest): TokenPairResponse

    @POST("api/v1/auth/recovery-codes")
    suspend fun generateRecoveryCodes(): RecoveryCodesResponse

    @POST("api/v1/auth/logout")
    suspend fun logout(): Response<Unit>

    @POST("api/v1/devices/enroll")
    suspend fun enrollDevice(@Body body: DeviceEnrollRequest): DeviceDto

    @GET("api/v1/devices")
    suspend fun listDevices(): DeviceListResponse

    @GET("api/v1/devices/{deviceId}")
    suspend fun getDevice(@Path("deviceId") deviceId: String): DeviceDto

    @DELETE("api/v1/devices/{deviceId}")
    suspend fun deleteDevice(@Path("deviceId") deviceId: String): Response<Unit>

    @POST("api/v1/devices/{deviceId}/location")
    suspend fun reportLocation(
        @Path("deviceId") deviceId: String,
        @Body body: LocationIngestRequest
    ): LocationSnapshotDto

    @GET("api/v1/devices/{deviceId}/last-location")
    suspend fun getLastLocation(@Path("deviceId") deviceId: String): LocationSnapshotDto

    @POST("api/v1/devices/{deviceId}/locate-request")
    suspend fun requestRemoteLocate(@Path("deviceId") deviceId: String): LocatePingResponse

    @POST("api/v1/devices/{deviceId}/heartbeat")
    suspend fun sendHeartbeat(@Path("deviceId") deviceId: String): DeviceDto

    @POST("api/v1/devices/{deviceId}/lost-mode")
    suspend fun enableLostMode(
        @Path("deviceId") deviceId: String,
        @Body body: LostModeRequest
    ): LostModeResponse

    @POST("api/v1/devices/{deviceId}/cancel-lost-mode")
    suspend fun cancelLostMode(@Path("deviceId") deviceId: String): DeviceDto

    @POST("api/v1/notifications/register-token")
    suspend fun registerFcmToken(@Body body: RegisterFcmTokenRequest): Response<Unit>

    @POST("api/v1/discovery/reports")
    suspend fun submitOfflineDiscoveryReport(@Body body: OfflineDiscoveryIngestRequestDto): Response<Unit>

    @POST("api/v1/assistant/chat")
    suspend fun assistantChat(@Body body: AssistantChatRequest): AssistantChatResponse

    @GET("api/v1/security/events")
    suspend fun getSecurityEvents(): List<SecurityEventDto>
}

object ApiClient {
    private val refreshLock = Any()
    private val gson = Gson()
    private val refreshClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    fun normalizedBaseUrl(): String {
        return if (BuildConfig.API_BASE_URL.endsWith("/")) {
            BuildConfig.API_BASE_URL
        } else {
            "${BuildConfig.API_BASE_URL}/"
        }
    }

    fun buildLiveWsUrl(deviceId: String, accessToken: String): String {
        val httpBase = normalizedBaseUrl().trimEnd('/')
        val wsBase = when {
            httpBase.startsWith("https://") -> "wss://${httpBase.removePrefix("https://")}"
            httpBase.startsWith("http://") -> "ws://${httpBase.removePrefix("http://")}"
            else -> httpBase
        }
        val encodedToken = java.net.URLEncoder.encode(accessToken, "UTF-8")
        return "$wsBase/api/v1/devices/$deviceId/live-ws?token=$encodedToken"
    }

    fun createWebSocketClient(): OkHttpClient {
        return OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.SECONDS)
            .pingInterval(25, TimeUnit.SECONDS)
            .build()
    }

    fun refreshAccessTokenBlocking(sessionStore: SessionStore, failedAccessToken: String? = null): String? {
        synchronized(refreshLock) {
            val latestToken = sessionStore.getAccessToken()
            if (!failedAccessToken.isNullOrBlank() && !latestToken.isNullOrBlank() && latestToken != failedAccessToken) {
                return latestToken
            }

            val refreshToken = sessionStore.getRefreshToken()?.takeIf { it.isNotBlank() } ?: return null
            val payloadJson = gson.toJson(RefreshTokenRequest(refreshToken))
            val req = Request.Builder()
                .url("${normalizedBaseUrl()}api/v1/auth/refresh")
                .post(payloadJson.toRequestBody("application/json; charset=utf-8".toMediaType()))
                .header("X-Umrn-No-Refresh", "1")
                .build()

            return try {
                refreshClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        return null
                    }
                    val bodyStr = resp.body?.string() ?: return null
                    val tokenPair = gson.fromJson(bodyStr, TokenPairResponse::class.java) ?: return null
                    val phone = tokenPair.user.phoneE164.ifBlank { sessionStore.getPhoneE164().orEmpty() }
                    sessionStore.saveSession(tokenPair.accessToken, tokenPair.refreshToken, phone)
                    tokenPair.accessToken
                }
            } catch (_: Exception) {
                null
            }
        }
    }

    private fun responseCount(response: OkHttpResponse): Int {
        var count = 1
        var prior = response.priorResponse
        while (prior != null) {
            count++
            prior = prior.priorResponse
        }
        return count
    }

    fun create(sessionStore: SessionStore): UmrnApiService {
        val authInterceptor = Interceptor { chain ->
            val token = sessionStore.getAccessToken()
            val req = if (!token.isNullOrBlank()) {
                chain.request().newBuilder()
                    .addHeader("Authorization", "Bearer $token")
                    .build()
            } else {
                chain.request()
            }
            chain.proceed(req)
        }

        val tokenAuthenticator = Authenticator { _: Route?, response: OkHttpResponse ->
            if (response.request.header("X-Umrn-No-Refresh") != null || responseCount(response) >= 2) {
                return@Authenticator null
            }
            val failedToken = response.request.header("Authorization")?.removePrefix("Bearer ")?.trim()
            val refreshed = refreshAccessTokenBlocking(sessionStore, failedToken) ?: return@Authenticator null
            response.request.newBuilder()
                .header("Authorization", "Bearer $refreshed")
                .build()
        }

        val logger = HttpLoggingInterceptor().apply {
            level = if (BuildConfig.DEBUG) HttpLoggingInterceptor.Level.BASIC else HttpLoggingInterceptor.Level.NONE
        }

        val client = OkHttpClient.Builder()
            .addInterceptor(authInterceptor)
            .authenticator(tokenAuthenticator)
            .addInterceptor(logger)
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build()

        return Retrofit.Builder()
            .baseUrl(normalizedBaseUrl())
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(UmrnApiService::class.java)
    }
}
