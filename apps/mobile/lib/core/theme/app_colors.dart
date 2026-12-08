import 'package:flutter/material.dart';

import 'tokens/primitives.dart';

/// Layer 2: semantic colors, named by purpose. This is what widgets use:
/// `context.colors.textSecondary`, never `Palette.grey700`.
///
/// Two instances share the same names: [light] (Design.md) and [dark]
/// (derived from Design.md, plan.md §2.6). Widgets never check which theme
/// is active; they just read tokens.
@immutable
class AppColors extends ThemeExtension<AppColors> {
  const AppColors({
    required this.brightness,
    required this.canvas,
    required this.surface,
    required this.surfaceSecondary,
    required this.surfaceTertiary,
    required this.textPrimary,
    required this.textSecondary,
    required this.textTertiary,
    required this.separator,
    required this.border,
    required this.borderStrong,
    required this.primary,
    required this.onPrimary,
    required this.primaryPressed,
    required this.success,
    required this.successText,
    required this.successBg,
    required this.info,
    required this.infoText,
    required this.infoBg,
    required this.warning,
    required this.warningText,
    required this.warningBg,
    required this.danger,
    required this.dangerText,
    required this.dangerBg,
    required this.dangerSolid,
    required this.onDanger,
    required this.focusRing,
    required this.scrim,
    required this.imageOutline,
    required this.cardShadow,
  });

  static const light = AppColors(
    brightness: Brightness.light,
    canvas: Palette.grey50,
    surface: Palette.white,
    surfaceSecondary: Palette.grey100,
    surfaceTertiary: Palette.grey150,
    textPrimary: Palette.grey900,
    textSecondary: Palette.grey700,
    textTertiary: Palette.grey550,
    separator: Palette.grey200,
    border: Palette.grey250,
    borderStrong: Palette.grey500,
    primary: Palette.black,
    onPrimary: Palette.white,
    primaryPressed: Palette.grey900,
    success: Palette.green500,
    successText: Palette.green700,
    successBg: Palette.green50,
    info: Palette.blue500,
    infoText: Palette.blue700,
    infoBg: Palette.blue50,
    warning: Palette.amber500,
    warningText: Palette.amber800,
    warningBg: Palette.amber50,
    danger: Palette.red500,
    dangerText: Palette.red700,
    dangerBg: Palette.red50,
    dangerSolid: Palette.red700,
    onDanger: Palette.white,
    focusRing: Palette.blue500,
    scrim: Color(0x66000000),
    // better-ui: image outlines are pure black/white at 10%, never tinted.
    imageOutline: Color(0x1A000000),
    // Design.md §6.3: the single subtle shadow.
    cardShadow: [
      BoxShadow(color: Color(0x0A000000), offset: Offset(0, 2), blurRadius: 12),
    ],
  );

  /// PROPOSED dark palette (sign-off before Phase 3). Primary actions invert
  /// to white; depth comes from lighter surfaces instead of shadows.
  static const dark = AppColors(
    brightness: Brightness.dark,
    canvas: Palette.darkGrey950,
    surface: Palette.darkGrey800,
    surfaceSecondary: Palette.darkGrey700,
    surfaceTertiary: Palette.darkGrey600,
    textPrimary: Palette.darkGrey50,
    textSecondary: Palette.darkGrey200,
    textTertiary: Palette.darkGrey350,
    separator: Palette.darkGrey650,
    border: Palette.darkGrey650,
    borderStrong: Palette.darkGrey400,
    primary: Palette.white,
    onPrimary: Palette.black,
    primaryPressed: Palette.grey300,
    success: Palette.darkGreen500,
    successText: Palette.darkGreen300,
    successBg: Palette.darkGreen900,
    info: Palette.darkBlue500,
    infoText: Palette.darkBlue300,
    infoBg: Palette.darkBlue900,
    warning: Palette.darkAmber500,
    warningText: Palette.darkAmber300,
    warningBg: Palette.darkAmber900,
    danger: Palette.darkRed500,
    dangerText: Palette.darkRed300,
    dangerBg: Palette.darkRed900,
    dangerSolid: Palette.darkRed600,
    onDanger: Palette.white,
    focusRing: Palette.darkBlue500,
    scrim: Color(0x99000000),
    imageOutline: Color(0x1AFFFFFF),
    // Shadows don't read on dark backgrounds (plan.md §2.6).
    cardShadow: [],
  );

  final Brightness brightness;
  bool get isDark => brightness == Brightness.dark;

  /// Screen background.
  final Color canvas;

  /// Cards, sheets, grouped lists, inputs.
  final Color surface;

  /// Secondary buttons, subtle fills.
  final Color surfaceSecondary;
  final Color surfaceTertiary;

  /// Headings and essential text.
  final Color textPrimary;

  /// Metadata and supporting text (≥4.5:1 on canvas and surface).
  final Color textSecondary;

  /// Placeholders only. Never for essential information.
  final Color textTertiary;

  /// List dividers.
  final Color separator;

  /// Decorative outlines (cards), where the boundary isn't needed to use it.
  final Color border;

  /// Input and control boundaries (≥3:1 non-text contrast).
  final Color borderStrong;

  /// The one dominant action on a screen (black in light, white in dark).
  final Color primary;
  final Color onPrimary;
  final Color primaryPressed;

  /// Base hues: icons, dots and indicators.
  final Color success;
  final Color info;
  final Color warning;
  final Color danger;

  /// Text on the matching soft background (≥4.5:1).
  final Color successText;
  final Color infoText;
  final Color warningText;
  final Color dangerText;

  /// Soft backgrounds for pills and banners.
  final Color successBg;
  final Color infoBg;
  final Color warningBg;
  final Color dangerBg;

  /// Destructive button fill and its label.
  final Color dangerSolid;
  final Color onDanger;

  /// Keyboard/switch-access focus indicator.
  final Color focusRing;

  /// Behind dialogs and sheets.
  final Color scrim;

  /// 1px outline around photos (avatars).
  final Color imageOutline;

  /// Shadow for elevated cards; empty in dark mode.
  final List<BoxShadow> cardShadow;

  @override
  AppColors copyWith({Color? canvas, Color? surface, Color? primary}) =>
      AppColors(
        brightness: brightness,
        canvas: canvas ?? this.canvas,
        surface: surface ?? this.surface,
        surfaceSecondary: surfaceSecondary,
        surfaceTertiary: surfaceTertiary,
        textPrimary: textPrimary,
        textSecondary: textSecondary,
        textTertiary: textTertiary,
        separator: separator,
        border: border,
        borderStrong: borderStrong,
        primary: primary ?? this.primary,
        onPrimary: onPrimary,
        primaryPressed: primaryPressed,
        success: success,
        successText: successText,
        successBg: successBg,
        info: info,
        infoText: infoText,
        infoBg: infoBg,
        warning: warning,
        warningText: warningText,
        warningBg: warningBg,
        danger: danger,
        dangerText: dangerText,
        dangerBg: dangerBg,
        dangerSolid: dangerSolid,
        onDanger: onDanger,
        focusRing: focusRing,
        scrim: scrim,
        imageOutline: imageOutline,
        cardShadow: cardShadow,
      );

  /// Theme changes are not tweened (MaterialApp's theme animation is off and
  /// the circular reveal does the transition), so lerp just swaps halfway.
  @override
  AppColors lerp(AppColors? other, double t) => t < 0.5 ? this : other ?? this;
}
