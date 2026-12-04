package com.umrn.phonerecovery

import com.umrn.phonerecovery.service.UmrnBleMeshManager
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class UmrnBleTagTest {
    @Test
    fun `decodes and re-encodes 12-byte BLE beacon tag cleanly`() {
        val sample = "umrnble-0123456789abcdef00112233"
        val bytes = UmrnBleMeshManager.decodeBeaconTag(sample)!!
        assertEquals(12, bytes.size)
        assertArrayEquals(
            byteArrayOf(
                0x01, 0x23, 0x45, 0x67,
                0x89.toByte(), 0xab.toByte(), 0xcd.toByte(), 0xef.toByte(),
                0x00, 0x11, 0x22, 0x33
            ),
            bytes
        )
        assertEquals(sample, UmrnBleMeshManager.encodeBeaconTag(bytes))
        assertNull(UmrnBleMeshManager.decodeBeaconTag("invalid-short-tag"))
    }
}
