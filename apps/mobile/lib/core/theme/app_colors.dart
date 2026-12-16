import 'package:flutter/material.dart';

import 'tokens/primitives.dart';

/// Layer 2: semantic colors, named by purpose. This is what widgets use:
/// `context.colors.textSecondary`, never `Palette.grey700`.
///
/// Two instances share the same names: [light] (Pearl Glass) and [dark]
/// (Obsidian Glass), the two themes of the Musa Platinum UI (Design.md
/// §16). Widgets never check which theme is active; they just read tokens.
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
    required this.glassFill,
    required this.glassRimTop,
    required this.glassRimBottom,
    required this.glassSheen,
    required this.glassLens,
    required this.floatingShadow,
    required this.glassLensBorder,
    required this.backdropAsset,
    required this.cardFill,
    required this.cardFillEnd,
    required this.cardBorder,
    required this.cardBlur,
    required this.iconTileTop,
    required this.iconTileBottom,
    required this.iconTileBorder,
    required this.iconTileShadow,
    required this.heroScrim,
    required this.heroText,
    required this.heroTextSecondary,
  });

  /// Pearl Glass (Musa Platinum UI, light): pearl-white canvas, snow-white
  /// cards at 92%, soft silver borders and one soft navy-tinted shadow.
  static const light = AppColors(
    brightness: Brightness.light,
    canvas: Palette.pearl50,
    surface: Palette.white,
    surfaceSecondary: Palette.pearl100,
    surfaceTertiary: Palette.pearl150,
    textPrimary: Palette.carbon,
    textSecondary: Palette.pearl600,
    textTertiary: Palette.pearl550,
    separator: Palette.pearl200,
    border: Palette.pearl250,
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
    // Pearl Glass card shadow: a crisp 1px contact shadow plus one soft
    // lift (#182034 at 6%, 24 blur, (0, 8)). Tight, so it never reads as glow.
    cardShadow: [
      BoxShadow(color: Color(0x0A182034), offset: Offset(0, 1), blurRadius: 2),
      BoxShadow(color: Color(0x0F182034), offset: Offset(0, 8), blurRadius: 24),
    ],
    // Liquid-glass tab bar. The fill stays opaque enough (85%) that labels
    // keep their contrast over the canvas and cards scrolling beneath.
    glassFill: Color(0xD9FFFFFF),
    glassRimTop: Color(0xF2FFFFFF),
    glassRimBottom: Color(0x24182034),
    glassSheen: Color(0x26FFFFFF),
    // Frosted silver: a flat, translucent platinum with a bright hairline
    // rim, no gradient.
    glassLens: Color(0xC7DADDE4),
    glassLensBorder: Color(0xF2FFFFFF),
    floatingShadow: [
      BoxShadow(color: Color(0x0F182034), offset: Offset(0, 1), blurRadius: 3),
      BoxShadow(
        color: Color(0x1A182034),
        offset: Offset(0, 10),
        blurRadius: 28,
      ),
    ],
    backdropAsset: 'assets/backgrounds/app_background_light.webp',
    cardFill: Color(0xF0FFFFFF),
    cardFillEnd: Color(0xE6FFFFFF),
    // Soft Silver at 70%, drawn as a 0.75px hairline.
    cardBorder: Color(0xB3D9DCE3),
    cardBlur: 10,
    iconTileTop: Palette.white,
    iconTileBottom: Palette.pearl150,
    iconTileBorder: Color(0xE6FFFFFF),
    // Soft neumorphic lift.
    iconTileShadow: [
      BoxShadow(color: Color(0x14182034), offset: Offset(0, 2), blurRadius: 6),
    ],
    // Pearl wash over the hero photo, strongest behind the text.
    heroScrim: [Color(0xF7F4F5F8), Color(0xE6F4F5F8), Color(0x00F4F5F8)],
    heroText: Palette.carbon,
    heroTextSecondary: Palette.pearl600,
  );

  /// Obsidian Glass (Musa Platinum UI, dark): near-black canvas, charcoal
  /// glass cards with a thin white rim. Depth comes from lighter surfaces
  /// and the rim, not shadows.
  static const dark = AppColors(
    brightness: Brightness.dark,
    canvas: Palette.obsidian950,
    surface: Palette.obsidian850,
    surfaceSecondary: Palette.obsidian750,
    surfaceTertiary: Palette.obsidian650,
    textPrimary: Palette.darkGrey50,
    textSecondary: Palette.zinc400,
    textTertiary: Palette.zinc500,
    separator: Color(0x17FFFFFF),
    border: Color(0x1AFFFFFF),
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
    glassFill: Color(0xD1141518),
    glassRimTop: Color(0x38FFFFFF),
    glassRimBottom: Color(0x0FFFFFFF),
    glassSheen: Color(0x08FFFFFF),
    // Frosted silver lens: a cool silver tint at 14%, hairline rim.
    glassLens: Color(0x24E6E8EE),
    glassLensBorder: Color(0x2EFFFFFF),
    floatingShadow: [
      BoxShadow(
        color: Color(0x99000000),
        offset: Offset(0, 10),
        blurRadius: 28,
      ),
    ],
    backdropAsset: 'assets/backgrounds/app_background_dark.webp',
    // Semi-transparent charcoal, a touch lighter at the top.
    cardFill: Color(0xD91E1F24),
    cardFillEnd: Color(0xCC141519),
    // White at 12%, drawn as a 0.75px hairline.
    cardBorder: Color(0x1FFFFFFF),
    cardBlur: 14,
    iconTileTop: Palette.obsidian500,
    iconTileBottom: Palette.obsidian750,
    iconTileBorder: Color(0x24FFFFFF),
    iconTileShadow: [],
    heroScrim: [Color(0xF00C0D10), Color(0xC70C0D10), Color(0x000C0D10)],
    heroText: Palette.darkGrey50,
    heroTextSecondary: Palette.zinc400,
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

  /// Liquid-glass floating tab bar: the translucent fill over the blurred
  /// content, the specular rim (bright at the top edge, faint at the
  /// bottom), the soft sheen across its upper half, the selected-tab lens,
  /// and the shadow that lifts it off the page.
  final Color glassFill;
  final Color glassRimTop;
  final Color glassRimBottom;
  final Color glassSheen;
  final Color glassLens;
  final List<BoxShadow> floatingShadow;

  /// Thin outline around the selected-tab lens.
  final Color glassLensBorder;

  /// Full-screen background artwork behind every page.
  final String backdropAsset;

  /// Glass cards ([AppCard], grouped lists): a top-to-bottom gradient fill
  /// over a blurred backdrop, with a 1px rim.
  final Color cardFill;
  final Color cardFillEnd;
  final Color cardBorder;

  /// Backdrop blur behind glass cards (sigma, logical pixels).
  final double cardBlur;

  /// Squircle icon containers: gradient and inner highlight.
  final Color iconTileTop;
  final Color iconTileBottom;
  final Color iconTileBorder;
  final List<BoxShadow> iconTileShadow;

  /// The hero card's wash over its photo, from the text edge to clear.
  final List<Color> heroScrim;
  final Color heroText;
  final Color heroTextSecondary;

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
        glassFill: glassFill,
        glassRimTop: glassRimTop,
        glassRimBottom: glassRimBottom,
        glassSheen: glassSheen,
        glassLens: glassLens,
        floatingShadow: floatingShadow,
        glassLensBorder: glassLensBorder,
        backdropAsset: backdropAsset,
        cardFill: cardFill,
        cardFillEnd: cardFillEnd,
        cardBorder: cardBorder,
        cardBlur: cardBlur,
        iconTileTop: iconTileTop,
        iconTileBottom: iconTileBottom,
        iconTileBorder: iconTileBorder,
        iconTileShadow: iconTileShadow,
        heroScrim: heroScrim,
        heroText: heroText,
        heroTextSecondary: heroTextSecondary,
      );

  /// Theme changes are not tweened (MaterialApp's theme animation is off and
  /// the circular reveal does the transition), so lerp just swaps halfway.
  @override
  AppColors lerp(AppColors? other, double t) => t < 0.5 ? this : other ?? this;
}
