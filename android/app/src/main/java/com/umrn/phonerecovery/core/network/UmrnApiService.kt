package com.umrn.phonerecovery.core.network

import com.umrn.phonerecovery.BuildConfig
import com.umrn.phonerecovery.core.storage.SessionStore
import com.umrn.phonerecovery.data.model.*
import okhttp3.Interceptor
import okhttp3.OkHttpClient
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

    @POST("api/v1/assistant/chat")
    suspend fun assistantChat(@Body body: AssistantChatRequest): AssistantChatResponse

    @GET("api/v1/security/events")
    suspend fun getSecurityEvents(): List<SecurityEventDto>
}

object ApiClient {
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

        val logger = HttpLoggingInterceptor().apply {
            level = if (BuildConfig.DEBUG) HttpLoggingInterceptor.Level.BASIC else HttpLoggingInterceptor.Level.NONE
        }

        val client = OkHttpClient.Builder()
            .addInterceptor(authInterceptor)
            .addInterceptor(logger)
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build()

        val baseUrl = if (BuildConfig.API_BASE_URL.endsWith("/")) {
            BuildConfig.API_BASE_URL
        } else {
            "${BuildConfig.API_BASE_URL}/"
        }

        return Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(UmrnApiService::class.java)
    }
}
