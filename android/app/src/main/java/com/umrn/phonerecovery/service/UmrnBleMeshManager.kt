package com.umrn.phonerecovery.service

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.ParcelUuid
import android.provider.Settings
import android.util.Base64
import androidx.core.content.ContextCompat
import com.umrn.phonerecovery.UmrnApplication
import com.umrn.phonerecovery.data.model.OfflineDiscoveryIngestRequestDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.security.MessageDigest
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Pure Kotlin BLE beacon codec (safe to execute in JVM unit tests with zero Android dependencies).
 */
object UmrnBleCodec {
    fun decodeBeaconTag(bleBeaconId: String): ByteArray? {
        val hex = bleBeaconId.removePrefix("umrnble-").trim()
        if (hex.length != 24) return null
        return runCatching {
            ByteArray(12) { idx ->
                hex.substring(idx * 2, idx * 2 + 2).toInt(16).toByte()
            }
        }.getOrNull()
    }

    fun encodeBeaconTag(bytes: ByteArray): String {
        return "umrnble-" + bytes.joinToString("") { "%02x".format(it) }
    }

    fun sha256Hex(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}

/**
 * Privacy-preserving BLE Offline Crowd Discovery Network:
 * - Broadcasts this phone's compact 12-byte HMAC tag under service UUID 0xFE9A so nearby
 *   Mobile Recovery helper phones can detect it even when this phone has NO Mobile Data/Wi-Fi.
 * - Periodically performs short low-power BLE scans (5s) for OTHER Mobile Recovery beacons
 *   and submits unverified proximity sightings to `POST /api/v1/discovery/reports`.
 */
class UmrnBleMeshManager(private val context: Context) {

    private val seenCooldownMs = 120_000L
    private val lastReportedByEid = ConcurrentHashMap<String, Long>()
    private val serviceUuid: ParcelUuid by lazy {
        ParcelUuid.fromString("0000FE9A-0000-1000-8000-00805F9B34FB")
    }

    @Volatile
    private var advertisingActive = false
    @Volatile
    private var scanningActive = false
    @Volatile
    private var activeBeaconId: String? = null

    private var advertiserRef: BluetoothLeAdvertiser? = null
    private var scannerRef: BluetoothLeScanner? = null
    private var activeScanCallback: ScanCallback? = null

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
            advertisingActive = true
        }

        override fun onStartFailure(errorCode: Int) {
            advertisingActive = false
        }
    }

    private fun bluetoothAdapter(): BluetoothAdapter? {
        val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        return manager?.adapter
    }

    private fun hasAdvertisePermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.BLUETOOTH_ADVERTISE
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.BLUETOOTH
            ) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun hasScanPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.BLUETOOTH_SCAN
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            LocationCaptureHelper.hasLocationPermission(context) &&
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.BLUETOOTH
                ) == PackageManager.PERMISSION_GRANTED
        }
    }

    @SuppressLint("MissingPermission")
    fun startAdvertising(bleBeaconId: String?) {
        if (bleBeaconId.isNullOrBlank()) return
        if (advertisingActive && activeBeaconId == bleBeaconId) return
        val tagBytes = UmrnBleCodec.decodeBeaconTag(bleBeaconId) ?: return
        val adapter = bluetoothAdapter() ?: return
        if (!adapter.isEnabled || !hasAdvertisePermission()) return

        runCatching {
            val advertiser = adapter.bluetoothLeAdvertiser ?: return@runCatching
            if (advertisingActive) {
                advertiser.stopAdvertising(advertiseCallback)
                advertisingActive = false
            }

            val settings = AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_POWER)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
                .setConnectable(false)
                .setTimeout(0)
                .build()

            val data = AdvertiseData.Builder()
                .setIncludeDeviceName(false)
                .setIncludeTxPowerLevel(false)
                .addServiceData(serviceUuid, tagBytes)
                .build()

            advertiserRef = advertiser
            activeBeaconId = bleBeaconId
            advertiser.startAdvertising(settings, data, advertiseCallback)
        }
    }

    @SuppressLint("MissingPermission")
    fun stopAdvertising() {
        if (!advertisingActive) return
        runCatching {
            if (hasAdvertisePermission()) {
                advertiserRef?.stopAdvertising(advertiseCallback)
            }
        }
        advertisingActive = false
    }

    @SuppressLint("MissingPermission")
    suspend fun scanOnceAndReport(app: UmrnApplication, scope: CoroutineScope) {
        if (scanningActive) return
        if (app.sessionStore.getAccessToken().isNullOrBlank()) return
        val adapter = bluetoothAdapter() ?: return
        if (!adapter.isEnabled || !hasScanPermission()) return
        if (!LocationCaptureHelper.hasLocationPermission(context)) return

        val scanner = runCatching { adapter.bluetoothLeScanner }.getOrNull() ?: return
        val ownBeaconId = app.sessionStore.getBleBeaconId()
        val seenInWindow = HashSet<String>()

        val scanCallback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult?) {
                val record = result?.scanRecord ?: return
                val dataBytes = record.getServiceData(serviceUuid) ?: return
                if (dataBytes.size != 12) return
                val scannedEid = UmrnBleCodec.encodeBeaconTag(dataBytes)
                if (!ownBeaconId.isNullOrBlank() && scannedEid == ownBeaconId) return
                if (!seenInWindow.add(scannedEid)) return

                val nowMs = System.currentTimeMillis()
                val prevMs = lastReportedByEid[scannedEid] ?: 0L
                if (nowMs - prevMs < seenCooldownMs) return
                lastReportedByEid[scannedEid] = nowMs

                scope.launch {
                    uploadDiscoverySighting(app, scannedEid, result.rssi)
                }
            }

            override fun onScanFailed(errorCode: Int) {
                scanningActive = false
            }
        }

        val filter = ScanFilter.Builder()
            .setServiceData(serviceUuid, ByteArray(12), ByteArray(12))
            .build()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_POWER)
            .build()

        scannerRef = scanner
        activeScanCallback = scanCallback
        scanningActive = true
        val started = runCatching {
            scanner.startScan(listOf(filter), settings, scanCallback)
            true
        }.getOrDefault(false)

        if (!started) {
            scanningActive = false
            return
        }

        try {
            delay(5_000L)
        } finally {
            stopScanning()
        }
    }

    @SuppressLint("MissingPermission")
    fun stopScanning() {
        val cb = activeScanCallback
        if (scanningActive && cb != null) {
            runCatching {
                if (hasScanPermission()) {
                    scannerRef?.stopScan(cb)
                }
            }
        }
        activeScanCallback = null
        scanningActive = false
    }

    private suspend fun uploadDiscoverySighting(app: UmrnApplication, scannedEid: String, rssi: Int) {
        val loc = LocationCaptureHelper.getQuickCoordinates(context) ?: return
        val nonce = UUID.randomUUID().toString()
        val observedAt = Instant.now().toString()

        val reporterSeed = app.sessionStore.getEnrolledDeviceId()
            ?: Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
            ?: "android-helper"
        val reporterPseudonym = "helper-${UmrnBleCodec.sha256Hex(reporterSeed).take(16)}"

        val payloadJson = JSONObject().apply {
            put("eid", scannedEid)
            put("lat", loc.latitude)
            put("lng", loc.longitude)
            put("rssi", rssi)
            put("ts", observedAt)
        }.toString()
        val encryptedPayload = Base64.encodeToString(
            payloadJson.toByteArray(Charsets.UTF_8),
            Base64.NO_WRAP
        )
        val mac = UmrnBleCodec.sha256Hex("$scannedEid:$nonce:${loc.latitude}:${loc.longitude}:$observedAt")

        runCatching {
            app.apiService.submitOfflineDiscoveryReport(
                OfflineDiscoveryIngestRequestDto(
                    ephemeralIdentifier = scannedEid,
                    reporterPseudonym = reporterPseudonym,
                    reportNonce = nonce,
                    encryptedPayload = encryptedPayload,
                    integrityMac = mac,
                    approxLatitude = loc.latitude,
                    approxLongitude = loc.longitude,
                    observedAt = observedAt
                )
            )
        }
    }
}
