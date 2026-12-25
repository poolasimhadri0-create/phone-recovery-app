package com.umrn.phonerecovery

import com.umrn.phonerecovery.service.UmrnSmsCommandMatcher
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UmrnSmsCommandMatcherTest {
    @Test
    fun `matches normalized trusted number and secret keyword case-insensitively`() {
        assertTrue(
            UmrnSmsCommandMatcher.matchesCommand(
                sender = "+919876543210",
                body = "  umrn   locate ",
                trustedPhone = "98765-43210",
                keyword = "UMRN LOCATE"
            )
        )
        assertTrue(
            UmrnSmsCommandMatcher.matchesCommand(
                sender = "09876543210",
                body = "UMRN LOCATE now",
                trustedPhone = "+91 9876543210",
                keyword = "UMRN LOCATE"
            )
        )
        assertTrue(
            UmrnSmsCommandMatcher.matchesCommand(
                sender = "+919876543210",
                body = "umrnlocate!",
                trustedPhone = "9876543210",
                keyword = "UMRN LOCATE"
            )
        )
        assertTrue(
            UmrnSmsCommandMatcher.matchesCommand(
                sender = "+919876543210",
                body = "locate",
                trustedPhone = "9876543210",
                keyword = "LOCATE"
            )
        )
        assertTrue(
            UmrnSmsCommandMatcher.matchesCommand(
                sender = "+919876543210",
                body = "Please send location now",
                trustedPhone = "9876543210",
                keyword = "UMRN LOCATE"
            )
        )
    }

    @Test
    fun `blocks unknown numbers short spam codes and wrong keywords`() {
        assertFalse(
            UmrnSmsCommandMatcher.matchesCommand(
                sender = "+919111122222",
                body = "UMRN LOCATE",
                trustedPhone = "+919876543210",
                keyword = "UMRN LOCATE"
            )
        )
        assertFalse(
            UmrnSmsCommandMatcher.matchesCommand(
                sender = "12345",
                body = "UMRN LOCATE",
                trustedPhone = "12345",
                keyword = "UMRN LOCATE"
            )
        )
        assertFalse(
            UmrnSmsCommandMatcher.matchesCommand(
                sender = "+919876543210",
                body = "Hi where are you",
                trustedPhone = "+919876543210",
                keyword = "UMRN LOCATE"
            )
        )
    }

    @Test
    fun `matches custom keyword inside short sentence`() {
        assertTrue(
            UmrnSmsCommandMatcher.matchesCommand(
                sender = "+919876543210",
                body = "Hey PIN123 please",
                trustedPhone = "9876543210",
                keyword = "PIN123"
            )
        )
    }

    @Test
    fun `formats google maps sms link with us decimal precision`() {
        assertEquals(
            "UMRN Location: https://maps.google.com/?q=17.443500,78.377200 (Acc 12m)",
            UmrnSmsCommandMatcher.formatSmsLocationReply(17.4435, 78.3772, 12.4f)
        )
        assertEquals(
            "UMRN Location: https://maps.google.com/?q=17.443500,78.377200 (Acc 12m) [Cached 5m ago]",
            UmrnSmsCommandMatcher.formatSmsLocationReply(17.4435, 78.3772, 12.4f, ageMinutes = 5L)
        )
    }
}
