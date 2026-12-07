package com.umrn.phonerecovery.service

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.umrn.phonerecovery.UmrnApplication
import java.util.concurrent.TimeUnit

/**
 * Periodic 15-minute WorkManager job keeping last_seen_at and last-known location
 * updated when the device is powered on with network access.
 */
class PeriodicHeartbeatWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext as? UmrnApplication ?: return Result.success()
        if (app.sessionStore.getAccessToken().isNullOrBlank()) return Result.success()
        val deviceId = app.sessionStore.getEnrolledDeviceId()
        if (deviceId.isNullOrBlank()) return Result.success()

        // Sync Trusted Family Number & SMS Locate keyword silently even when persistent monitor is off
        runCatching {
            val deviceInfo = app.apiService.getDevice(deviceId)
            if (!deviceInfo.bleBeaconId.isNullOrBlank()) {
                app.sessionStore.saveBleBeaconId(deviceInfo.bleBeaconId)
            }
            if (!deviceInfo.offlineSmsContactPhone.isNullOrBlank() || app.sessionStore.getSmsTrustedPhone() == null) {
                app.sessionStore.saveSmsLocateConfig(
                    deviceInfo.offlineSmsContactPhone,
                    deviceInfo.offlineSmsKeyword
                )
            }
        }

        // Silently check pending remote locate commands and upload fresh signed GPS with zero notification banner
        val pendingReason = runCatching {
            val hb = app.apiService.sendHeartbeat(deviceId)
            if (hb.locatePending) hb.pendingCommand ?: "LOCATE_NOW" else null
        }.getOrNull()

        val ok = LocationCaptureHelper.captureAndUploadSignedLocation(
            context = applicationContext,
            sessionStore = app.sessionStore,
            apiService = app.apiService,
            reason = pendingReason ?: "PERIODIC_SYNC"
        )
        return if (ok) Result.success() else Result.retry()
    }

    companion object {
        private const val WORK_NAME = "umrn_periodic_protection_sync"

        fun schedule(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = PeriodicWorkRequestBuilder<PeriodicHeartbeatWorker>(
                15,
                TimeUnit.MINUTES
            )
                .setConstraints(constraints)
                .build()

            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request
            )
        }
    }
}
