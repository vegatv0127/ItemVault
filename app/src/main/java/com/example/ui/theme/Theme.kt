package com.example.ui.theme

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

private val DarkColorScheme = darkColorScheme(
    primary = TerracottaDarkPrimary,
    onPrimary = TerracottaDarkOnPrimary,
    primaryContainer = TerracottaDarkContainer,
    onPrimaryContainer = TerracottaContainer,
    secondary = LightStoneText,
    onSecondary = ObsidianSecondary,
    secondaryContainer = DarkSurfaceVariant,
    onSecondaryContainer = LightStoneText,
    tertiary = TealDarkTertiary,
    onTertiary = TealDarkOnTertiary,
    tertiaryContainer = TealDarkContainer,
    onTertiaryContainer = TealContainer,
    background = ObsidianBackground,
    onBackground = LightStoneText,
    surface = DarkCardSurface,
    onSurface = LightStoneText,
    surfaceVariant = DarkSurfaceVariant,
    onSurfaceVariant = MutedDarkText,
    outline = DarkOutline,
    error = ErrorRedDark,
)

private val LightColorScheme = lightColorScheme(
    primary = TerracottaPrimary,
    onPrimary = Color.White,
    primaryContainer = TerracottaContainer,
    onPrimaryContainer = TerracottaOnContainer,
    secondary = ObsidianSecondary,
    onSecondary = StoneBackground,
    secondaryContainer = SlateContainer,
    onSecondaryContainer = ObsidianSecondary,
    tertiary = TealTertiary,
    onTertiary = Color.White,
    tertiaryContainer = TealContainer,
    onTertiaryContainer = TealOnContainer,
    background = StoneBackground,
    onBackground = ObsidianSecondary,
    surface = CrispSurface,
    onSurface = ObsidianSecondary,
    surfaceVariant = SandSurfaceVariant,
    onSurfaceVariant = MutedSlateText,
    outline = WarmOutline,
    error = ErrorRed,
)

val ItemVaultShapes = Shapes(
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(24.dp),
)

@Composable
fun ItemVaultTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    dynamicColor: Boolean = false,
    content: @Composable () -> Unit,
) {
    val colorScheme = when {
        dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> {
            val context = LocalContext.current
            if (darkTheme) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        }
        darkTheme -> DarkColorScheme
        else -> LightColorScheme
    }

    MaterialTheme(
        colorScheme = colorScheme,
        typography = Typography,
        shapes = ItemVaultShapes,
        content = content,
    )
}
