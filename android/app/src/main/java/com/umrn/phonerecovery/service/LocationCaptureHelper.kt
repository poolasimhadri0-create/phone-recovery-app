package com.umrn.phonerecovery.service

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Looper
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.umrn.phonerecovery.UmrnApplication
import com.umrn.phonerecovery.core.crypto.DeviceKeyManager
import com.umrn.phonerecovery.core.network.UmrnApiService
import com.umrn.phonerecovery.core.storage.SessionStore
import com.umrn.phonerecovery.data.model.LocationIngestRequest
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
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

    private fun persistLocationLocally(context: Context, loc: Location) {
        runCatching {
            val app = context.applicationContext as? UmrnApplication
            app?.sessionStore?.saveLastKnownLocation(
                lat = loc.latitude,
                lng = loc.longitude,
                accuracy = if (loc.hasAccuracy()) loc.accuracy else null,
                timeMs = loc.time
            )
        }
    }

    @Suppress("MissingPermission")
    private suspend fun getFreshGpsFixParallel(context: Context, timeoutMs: Long): Location? {
        val fusedClient = LocationServices.getFusedLocationProviderClient(context)
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager

        return withTimeoutOrNull(timeoutMs) {
            coroutineScope {
                val winner = CompletableDeferred<Location?>()

                val fusedJob = launch {
                    val loc = runCatching {
                        suspendCancellableCoroutine<Location?> { cont ->
                            val cts = CancellationTokenSource()
                            cont.invokeOnCancellation { cts.cancel() }
                            fusedClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cts.token)
                                .addOnSuccessListener { if (cont.isActive) cont.resume(it) }
                                .addOnFailureListener { if (cont.isActive) cont.resume(null) }
                        }
                    }.getOrNull()
                    if (loc != null) winner.complete(loc)
                }

                val gpsJob = launch {
                    val gpsEnabled = lm != null && runCatching {
                        lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
                    }.getOrDefault(false)
                    if (!gpsEnabled || lm == null) return@launch

                    val loc = runCatching {
                        suspendCancellableCoroutine<Location?> { cont ->
                            val listener = object : LocationListener {
                                override fun onLocationChanged(location: Location) {
                                    runCatching { lm.removeUpdates(this) }
                                    if (cont.isActive) cont.resume(location)
                                }

                                @Deprecated("Deprecated in Java")
                                override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
                                override fun onProviderEnabled(provider: String) {}
                                override fun onProviderDisabled(provider: String) {}
                            }
                            cont.invokeOnCancellation { runCatching { lm.removeUpdates(listener) } }
                            runCatching {
                                lm.requestLocationUpdates(
                                    LocationManager.GPS_PROVIDER,
                                    0L,
                                    0f,
                                    listener,
                                    Looper.getMainLooper()
                                )
                            }.onFailure {
                                if (cont.isActive) cont.resume(null)
                            }
                        }
                    }.getOrNull()
                    if (loc != null) winner.complete(loc)
                }

                val watcherJob = launch {
                    fusedJob.join()
                    gpsJob.join()
                    if (!winner.isCompleted) winner.complete(null)
                }

                val result = winner.await()
                fusedJob.cancel()
                gpsJob.cancel()
                watcherJob.cancel()
                result
            }
        }
    }

    @Suppress("MissingPermission")
    suspend fun getQuickCoordinates(
        context: Context,
        preferFresh: Boolean = false,
        freshTimeoutMs: Long = 18_000L
    ): Location? {
        val storeFallback = (context.applicationContext as? UmrnApplication)?.sessionStore?.getLastKnownLocation()
        if (!hasLocationPermission(context)) return storeFallback

        if (preferFresh) {
            val fresh = getFreshGpsFixParallel(context, freshTimeoutMs)
            if (fresh != null) {
                persistLocationLocally(context, fresh)
                return fresh
            }
        }

        val fusedClient = LocationServices.getFusedLocationProviderClient(context)
        val fusedCached: Location? = withTimeoutOrNull(2_000L) {
            suspendCancellableCoroutine<Location?> { cont ->
                fusedClient.lastLocation
                    .addOnSuccessListener { if (cont.isActive) cont.resume(it) }
                    .addOnFailureListener { if (cont.isActive) cont.resume(null) }
            }
        }

        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        val lmCached = if (lm != null) {
            listOf(
                LocationManager.GPS_PROVIDER,
                LocationManager.NETWORK_PROVIDER,
                LocationManager.PASSIVE_PROVIDER
            )
                .mapNotNull { provider -> runCatching { lm.getLastKnownLocation(provider) }.getOrNull() }
                .maxByOrNull { it.time }
        } else {
            null
        }

        val freshestCached = listOfNotNull(fusedCached, lmCached, storeFallback).maxByOrNull { it.time }
        if (freshestCached != null) {
            persistLocationLocally(context, freshestCached)
            return freshestCached
        }

        val balanced = withTimeoutOrNull(3_000L) {
            suspendCancellableCoroutine<Location?> { cont ->
                val cts = CancellationTokenSource()
                cont.invokeOnCancellation { cts.cancel() }
                fusedClient.getCurrentLocation(Priority.PRIORITY_BALANCED_POWER_ACCURACY, cts.token)
                    .addOnSuccessListener { if (cont.isActive) cont.resume(it) }
                    .addOnFailureListener { if (cont.isActive) cont.resume(null) }
            }
        }
        if (balanced != null) {
            persistLocationLocally(context, balanced)
            return balanced
        }
        return null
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
        persistLocationLocally(context, location)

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
