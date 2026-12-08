package com.pocketchef.demo

import androidx.compose.ui.graphics.Color
import com.pocketchef.demo.ui.theme.PocketChefColorTokens
import com.pocketchef.demo.ui.theme.PocketChefPalette
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

class ColorContrastAuditTest {

    private fun linearize(channel: Float): Double =
        if (channel <= 0.03928f) channel / 12.92 else ((channel + 0.055) / 1.055).pow(2.4)

    private fun relativeLuminance(color: Color): Double =
        0.2126 * linearize(color.red) + 0.7152 * linearize(color.green) + 0.0722 * linearize(color.blue)

    private fun contrastRatio(a: Color, b: Color): Double {
        val l1 = relativeLuminance(a)
        val l2 = relativeLuminance(b)
        return (max(l1, l2) + 0.05) / (min(l1, l2) + 0.05)
    }

    private fun auditPalette(name: String, t: PocketChefColorTokens) {
        val pairs = listOf(
            "onSurface/surface" to (t.onSurface to t.surface),
            "onSurface/background" to (t.onSurface to t.background),
            "onSurface/surfaceVariant" to (t.onSurface to t.surfaceVariant),
            "onSurfaceVariant/surface" to (t.onSurfaceVariant to t.surface),
            "onSurfaceVariant/background" to (t.onSurfaceVariant to t.background),
            "onSurfaceVariant/surfaceVariant" to (t.onSurfaceVariant to t.surfaceVariant),
            "primary/surface" to (t.primary to t.surface),
            "primary/background" to (t.primary to t.background),
            "onPrimary/primary" to (t.onPrimary to t.primary),
            "onPrimaryContainer/primaryContainer" to (t.onPrimaryContainer to t.primaryContainer),
            "secondary/surface" to (t.secondary to t.surface),
            "onSecondary/secondary" to (t.onSecondary to t.secondary),
            "onSecondaryContainer/secondaryContainer" to (t.onSecondaryContainer to t.secondaryContainer),
            "onWarningContainer/warningContainer" to (t.onWarningContainer to t.warningContainer),
            "onWarningContainer/background" to (t.onWarningContainer to t.background),
            "error/surface" to (t.error to t.surface),
            "onErrorContainer/errorContainer" to (t.onErrorContainer to t.errorContainer),
        )
        for ((label, pair) in pairs) {
            val ratio = contrastRatio(pair.first, pair.second)
            assertTrue(
                "$name palette pair $label failed WCAG AA (4.5:1): ratio=${"%.2f".format(ratio)}",
                ratio >= 4.5,
            )
        }
    }

    @Test
    fun `light and dark PocketChef palettes pass WCAG 2_2 AA text contrast`() {
        auditPalette("Light", PocketChefPalette.Light)
        auditPalette("Dark", PocketChefPalette.Dark)
    }
}
