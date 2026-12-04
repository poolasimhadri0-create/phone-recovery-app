package com.umrn.phonerecovery.service

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.umrn.phonerecovery.core.crypto.DeviceKeyManager
import com.umrn.phonerecovery.core.network.UmrnApiService
import com.umrn.phonerecovery.core.storage.SessionStore
import com.umrn.phonerecovery.data.model.LocationIngestRequest
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.util.UUID
import kotlin.coroutines.resume

object LocationCaptureHelper {

    fun hasLocationPermission(context: Context): Boolean {
        val fine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    @Suppress("MissingPermission")
    suspend fun getQuickCoordinates(context: Context, preferFresh: Boolean = false): Location? {
        if (!hasLocationPermission(context)) return null
        val fusedClient = LocationServices.getFusedLocationProviderClient(context)
        if (preferFresh) {
            val fresh = withTimeoutOrNull(5_000L) {
                suspendCancellableCoroutine<Location?> { cont ->
                    val cts = CancellationTokenSource()
                    cont.invokeOnCancellation { cts.cancel() }
                    fusedClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cts.token)
                        .addOnSuccessListener { cont.resume(it) }
                        .addOnFailureListener { cont.resume(null) }
                }
            }
            if (fresh != null) return fresh
        }
        val cached: Location? = suspendCancellableCoroutine<Location?> { cont ->
            fusedClient.lastLocation
                .addOnSuccessListener { cont.resume(it) }
                .addOnFailureListener { cont.resume(null) }
        }
        return cached ?: withTimeoutOrNull(3_000L) {
            suspendCancellableCoroutine<Location?> { cont ->
                val cts = CancellationTokenSource()
                cont.invokeOnCancellation { cts.cancel() }
                fusedClient.getCurrentLocation(Priority.PRIORITY_BALANCED_POWER_ACCURACY, cts.token)
                    .addOnSuccessListener { cont.resume(it) }
                    .addOnFailureListener { cont.resume(null) }
            }
        }
    }

    @Suppress("MissingPermission")
    suspend fun captureAndUploadSignedLocation(
        context: Context,
        sessionStore: SessionStore,
        apiService: UmrnApiService,
        reason: String,
        preferFastLastKnown: Boolean = false
    ): Boolean {
        val deviceId = sessionStore.getEnrolledDeviceId() ?: return false
        if (sessionStore.getAccessToken().isNullOrBlank()) return false
        if (!hasLocationPermission(context)) return false

        val fusedClient = LocationServices.getFusedLocationProviderClient(context)
        val location: Location? = if (preferFastLastKnown) {
            val fastLoc: Location? = suspendCancellableCoroutine<Location?> { cont ->
                fusedClient.lastLocation
                    .addOnSuccessListener { cont.resume(it) }
                    .addOnFailureListener { cont.resume(null) }
            }
            fastLoc ?: withTimeoutOrNull(1800L) {
                suspendCancellableCoroutine<Location?> { cont ->
                    val cts = CancellationTokenSource()
                    cont.invokeOnCancellation { cts.cancel() }
                    fusedClient.getCurrentLocation(Priority.PRIORITY_BALANCED_POWER_ACCURACY, cts.token)
                        .addOnSuccessListener { cont.resume(it) }
                        .addOnFailureListener { cont.resume(null) }
                }
            }
        } else {
            suspendCancellableCoroutine { cont ->
                val cts = CancellationTokenSource()
                cont.invokeOnCancellation { cts.cancel() }
                fusedClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cts.token)
                    .addOnSuccessListener { loc ->
                        if (loc != null) {
                            cont.resume(loc)
                        } else {
                            fusedClient.lastLocation
                                .addOnSuccessListener { fallback -> cont.resume(fallback) }
                                .addOnFailureListener { cont.resume(null) }
                        }
                    }
                    .addOnFailureListener {
                        fusedClient.lastLocation
                            .addOnSuccessListener { fallback -> cont.resume(fallback) }
                            .addOnFailureListener { cont.resume(null) }
                    }
            }
        }

        if (location == null) {
            return try {
                apiService.sendHeartbeat(deviceId)
                true
            } catch (_: Exception) {
                false
            }
        }

        val epochSec = location.time / 1000L
        val isoTs = Instant.ofEpochSecond(epochSec).toString()
        val nonce = UUID.randomUUID().toString()
        val canonical = DeviceKeyManager.buildCanonicalLocationMessage(
            deviceId = deviceId,
            latitude = location.latitude,
            longitude = location.longitude,
            epochSeconds = epochSec,
            nonce = nonce
        )
        val sigB64 = DeviceKeyManager.signCanonicalPayload(canonical)

        return try {
            apiService.reportLocation(
                deviceId = deviceId,
                body = LocationIngestRequest(
                    latitude = location.latitude,
                    longitude = location.longitude,
                    accuracy = if (location.hasAccuracy()) location.accuracy.toDouble() else null,
                    timestamp = isoTs,
                    source = "Android Fused GPS ($reason)",
                    nonce = nonce,
                    signatureB64 = sigB64
                )
            )
            true
        } catch (_: Exception) {
            false
        }
    }
}
