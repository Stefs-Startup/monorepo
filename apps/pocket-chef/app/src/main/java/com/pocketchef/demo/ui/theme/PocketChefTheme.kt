package com.pocketchef.demo.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

@Immutable
data class PocketChefColorTokens(
    val background: Color,
    val surface: Color,
    val surfaceVariant: Color,
    val primary: Color,
    val onPrimary: Color,
    val primaryContainer: Color,
    val onPrimaryContainer: Color,
    val secondary: Color,
    val onSecondary: Color,
    val secondaryContainer: Color,
    val onSecondaryContainer: Color,
    val onSurface: Color,
    val onSurfaceVariant: Color,
    val border: Color,
    val warningContainer: Color,
    val onWarningContainer: Color,
    val error: Color,
    val onError: Color,
    val errorContainer: Color,
    val onErrorContainer: Color,
)

object PocketChefPalette {
    val Light = PocketChefColorTokens(
        background = Color(0xFFF7FAF7),
        surface = Color(0xFFFFFFFF),
        surfaceVariant = Color(0xFFEAF2EC),
        primary = Color(0xFF137333),
        onPrimary = Color(0xFFFFFFFF),
        primaryContainer = Color(0xFFD7EFE0),
        onPrimaryContainer = Color(0xFF073818),
        secondary = Color(0xFF065A82),
        onSecondary = Color(0xFFFFFFFF),
        secondaryContainer = Color(0xFFD8ECF8),
        onSecondaryContainer = Color(0xFF032B40),
        onSurface = Color(0xFF181E1A),
        onSurfaceVariant = Color(0xFF434D46),
        border = Color(0xFFD0DBD3),
        warningContainer = Color(0xFFFEF7E0),
        onWarningContainer = Color(0xFF704000),
        error = Color(0xFFB3261E),
        onError = Color(0xFFFFFFFF),
        errorContainer = Color(0xFFFCE8E6),
        onErrorContainer = Color(0xFF6E1410),
    )

    val Dark = PocketChefColorTokens(
        background = Color(0xFF0F1411),
        surface = Color(0xFF161D19),
        surfaceVariant = Color(0xFF222B25),
        primary = Color(0xFF81C995),
        onPrimary = Color(0xFF063014),
        primaryContainer = Color(0xFF0F4F24),
        onPrimaryContainer = Color(0xFFD7EFE0),
        secondary = Color(0xFF78C2E4),
        onSecondary = Color(0xFF03283B),
        secondaryContainer = Color(0xFF07415E),
        onSecondaryContainer = Color(0xFFD8ECF8),
        onSurface = Color(0xFFE6ECE8),
        onSurfaceVariant = Color(0xFFB7C4BC),
        border = Color(0xFF334038),
        warningContainer = Color(0xFF3D2E10),
        onWarningContainer = Color(0xFFF7D58B),
        error = Color(0xFFF2B8B5),
        onError = Color(0xFF601410),
        errorContainer = Color(0xFF5A1A16),
        onErrorContainer = Color(0xFFFCE8E6),
    )
}

fun PocketChefColorTokens.toMaterialColorScheme(isDark: Boolean): ColorScheme =
    if (isDark) {
        darkColorScheme(
            primary = primary,
            onPrimary = onPrimary,
            primaryContainer = primaryContainer,
            onPrimaryContainer = onPrimaryContainer,
            secondary = secondary,
            onSecondary = onSecondary,
            secondaryContainer = secondaryContainer,
            onSecondaryContainer = onSecondaryContainer,
            background = background,
            onBackground = onSurface,
            surface = surface,
            onSurface = onSurface,
            surfaceVariant = surfaceVariant,
            onSurfaceVariant = onSurfaceVariant,
            outline = border,
            error = error,
            onError = onError,
            errorContainer = errorContainer,
            onErrorContainer = onErrorContainer,
        )
    } else {
        lightColorScheme(
            primary = primary,
            onPrimary = onPrimary,
            primaryContainer = primaryContainer,
            onPrimaryContainer = onPrimaryContainer,
            secondary = secondary,
            onSecondary = onSecondary,
            secondaryContainer = secondaryContainer,
            onSecondaryContainer = onSecondaryContainer,
            background = background,
            onBackground = onSurface,
            surface = surface,
            onSurface = onSurface,
            surfaceVariant = surfaceVariant,
            onSurfaceVariant = onSurfaceVariant,
            outline = border,
            error = error,
            onError = onError,
            errorContainer = errorContainer,
            onErrorContainer = onErrorContainer,
        )
    }

val LocalPocketChefColors = staticCompositionLocalOf { PocketChefPalette.Light }

private val PocketChefTypography = Typography(
    headlineSmall = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.Bold, lineHeight = 28.sp),
    titleMedium = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold, lineHeight = 22.sp),
    titleSmall = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.SemiBold, lineHeight = 20.sp),
    bodyMedium = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Normal, lineHeight = 20.sp),
    bodySmall = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Normal, lineHeight = 16.sp),
    labelMedium = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Medium, lineHeight = 16.sp),
)

@Composable
fun PocketChefTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val tokens = if (darkTheme) PocketChefPalette.Dark else PocketChefPalette.Light
    androidx.compose.runtime.CompositionLocalProvider(LocalPocketChefColors provides tokens) {
        MaterialTheme(
            colorScheme = tokens.toMaterialColorScheme(darkTheme),
            typography = PocketChefTypography,
            content = content,
        )
    }
}
