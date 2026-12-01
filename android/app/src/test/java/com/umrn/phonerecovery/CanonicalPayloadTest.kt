package com.umrn.phonerecovery

import com.umrn.phonerecovery.core.crypto.DeviceKeyManager
import org.junit.Assert.assertEquals
import org.junit.Test

class CanonicalPayloadTest {
    @Test
    fun buildsDeterministicCanonicalLocationMessageMatchingBackend() {
        val canonical = DeviceKeyManager.buildCanonicalLocationMessage(
            deviceId = "UMRN-DEV-41D3CD61",
            latitude = 17.4435,
            longitude = 78.3772,
            epochSeconds = 1796113500L,
            nonce = "nonce-android-01"
        )
        assertEquals(
            "UMRN-DEV-41D3CD61:17.443500:78.377200:1796113500:nonce-android-01",
            canonical
        )
    }
}
