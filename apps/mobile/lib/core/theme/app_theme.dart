import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';

import 'app_backdrop.dart';
import 'app_colors.dart';
import 'app_typography.dart';
import 'system_ui.dart';
import 'tokens/app_tokens.dart';

/// Builds the app's ThemeData from the semantic tokens. Material widgets are
/// restyled here so they match Design.md even where no custom component
/// exists (dialogs, snackbars, progress indicators, switches).
abstract final class AppTheme {
  static ThemeData light() => build(AppColors.light);

  /// Dark theme: Obsidian Glass (Design.md §16).
  static ThemeData dark() => build(AppColors.dark);

  /// The sign-in screen: always dark (it sits on the brand waves, like the
  /// splash).
  static ThemeData signIn() => build(AppColors.dark);

  /// Sora, bundled in assets/fonts (SIL OFL 1.1): the whole app's typeface
  /// (Musa Platinum UI, Design.md §16).
  static const font = 'Sora';

  static ThemeData build(AppColors colors, {String fontFamily = font}) {
    final type = AppTypography.withColor(
      colors.textPrimary,
      fontFamily: fontFamily,
    );
    final base = colors.isDark
        ? const ColorScheme.dark()
        : const ColorScheme.light();

    final scheme = base.copyWith(
      primary: colors.primary,
      onPrimary: colors.onPrimary,
      secondary: colors.textPrimary,
      onSecondary: colors.surface,
      error: colors.dangerText,
      onError: colors.onDanger,
      surface: colors.surface,
      onSurface: colors.textPrimary,
      onSurfaceVariant: colors.textSecondary,
      surfaceContainerLowest: colors.surface,
      surfaceContainerLow: colors.canvas,
      surfaceContainer: colors.surfaceSecondary,
      surfaceContainerHigh: colors.surfaceTertiary,
      outline: colors.borderStrong,
      outlineVariant: colors.separator,
      scrim: colors.scrim,
      surfaceTint: Colors.transparent,
    );

    return ThemeData(
      useMaterial3: true,
      brightness: colors.brightness,
      fontFamily: fontFamily,
      colorScheme: scheme,
      // Pages are transparent: each route paints the background artwork
      // itself (BackdropPageTransitionsBuilder below), so it moves with its
      // page during transitions.
      scaffoldBackgroundColor: Colors.transparent,
      textTheme: type.toTextTheme(),
      extensions: [colors, type],
      splashFactory: NoSplash.splashFactory,
      highlightColor: Colors.transparent,
      visualDensity: VisualDensity.standard,
      materialTapTargetSize: MaterialTapTargetSize.padded,
      dividerTheme: DividerThemeData(
        color: colors.separator,
        thickness: 1,
        space: 1,
      ),
      iconTheme: IconThemeData(color: colors.textPrimary, size: AppSize.iconMd),
      appBarTheme: AppBarTheme(
        backgroundColor: Colors.transparent,
        foregroundColor: colors.textPrimary,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: true,
        titleTextStyle: type.headline,
        systemOverlayStyle: AppSystemUi.forBrightness(colors.brightness),
      ),
      progressIndicatorTheme: ProgressIndicatorThemeData(
        color: colors.textPrimary,
        linearTrackColor: colors.surfaceTertiary,
        circularTrackColor: Colors.transparent,
      ),
      switchTheme: SwitchThemeData(
        // Design.md §7.5: green (success) for the enabled state.
        trackColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? colors.success
              : colors.surfaceTertiary,
        ),
        thumbColor: const WidgetStatePropertyAll(Colors.white),
        trackOutlineColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? Colors.transparent
              : colors.borderStrong,
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: colors.surface,
        surfaceTintColor: Colors.transparent,
        barrierColor: colors.scrim,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.sheet),
        ),
        titleTextStyle: type.headline,
        contentTextStyle: type.callout.copyWith(color: colors.textSecondary),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: colors.surface,
        surfaceTintColor: Colors.transparent,
        showDragHandle: true,
        dragHandleColor: colors.surfaceTertiary,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(
            top: Radius.circular(AppRadius.sheet),
          ),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: colors.textPrimary,
        contentTextStyle: type.callout.copyWith(color: colors.surface),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
        ),
      ),
      textSelectionTheme: TextSelectionThemeData(
        cursorColor: colors.textPrimary,
        selectionColor: colors.infoBg,
        selectionHandleColor: colors.textPrimary,
      ),
      pageTransitionsTheme: const PageTransitionsTheme(
        builders: {
          TargetPlatform.android: BackdropPageTransitionsBuilder(
            FadeForwardsPageTransitionsBuilder(),
          ),
          TargetPlatform.iOS: BackdropPageTransitionsBuilder(
            CupertinoPageTransitionsBuilder(),
          ),
        },
      ),
    );
  }
}

/// Shorthand accessors: `context.colors`, `context.type`.
extension AppThemeContext on BuildContext {
  AppColors get colors => Theme.of(this).extension<AppColors>()!;
  AppTypography get type => Theme.of(this).extension<AppTypography>()!;

  /// True when the user asked the OS to reduce motion. Movement and scale
  /// are skipped; opacity changes remain (better-ui reduced-motion rule).
  bool get reduceMotion => MediaQuery.disableAnimationsOf(this);
}
