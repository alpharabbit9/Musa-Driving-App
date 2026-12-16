import 'package:flutter/material.dart';

/// Type scale (Design.md §4.2, revised for the Musa Platinum UI in §16), set
/// in Sora, the bundled brand typeface (assets/fonts, SIL OFL 1.1).
///
/// Sizes are logical pixels; Flutter applies the user's text-size setting
/// through MediaQuery's TextScaler, so these scale with Dynamic Type.
@immutable
class AppTypography extends ThemeExtension<AppTypography> {
  const AppTypography({
    required this.largeTitle,
    required this.title,
    required this.headline,
    required this.body,
    required this.bodyStrong,
    required this.callout,
    required this.subheadline,
    required this.footnote,
    required this.caption,
    required this.button,
    required this.section,
  });

  /// [fontFamily] is the platform's own system font as Material names it
  /// (Roboto on Android, the San Francisco font on iOS), so styles used
  /// directly, such as app bar titles and button labels, match text that
  /// inherits from the theme.
  factory AppTypography.withColor(Color color, {String? fontFamily}) {
    TextStyle style(
      double size,
      FontWeight weight,
      double height, [
      double tracking = 0,
    ]) => TextStyle(
      fontFamily: fontFamily,
      fontSize: size,
      fontWeight: weight,
      height: height,
      letterSpacing: tracking,
      color: color,
      leadingDistribution: TextLeadingDistribution.even,
    );

    return AppTypography(
      largeTitle: style(32, FontWeight.w600, 1.15, -0.6),
      title: style(24, FontWeight.w600, 1.2, -0.3),
      headline: style(18, FontWeight.w600, 1.3, -0.1),
      body: style(16, FontWeight.w400, 1.45),
      bodyStrong: style(16, FontWeight.w600, 1.45),
      callout: style(15, FontWeight.w400, 1.4),
      subheadline: style(14, FontWeight.w400, 1.4),
      footnote: style(12, FontWeight.w400, 1.35),
      caption: style(11, FontWeight.w500, 1.3, 0.1),
      button: style(16, FontWeight.w600, 1.2),
      section: style(20, FontWeight.w600, 1.25, -0.2),
    );
  }

  /// Rare, major page title (Design.md: 30–34 / 600–700).
  final TextStyle largeTitle;

  /// Main value or page heading (22–28 / 600).
  final TextStyle title;

  /// Screen and section headings (17–20 / 600).
  final TextStyle headline;

  /// Primary body content (15–17 / 400).
  final TextStyle body;
  final TextStyle bodyStrong;

  /// Supporting content (14–16).
  final TextStyle callout;

  /// Card and row descriptions (13–14).
  final TextStyle subheadline;

  /// Metadata and timestamps (11–12).
  final TextStyle footnote;

  /// Compact labels; use sparingly.
  final TextStyle caption;

  /// Button labels.
  final TextStyle button;

  /// Dashboard section headings ("Coming up").
  final TextStyle section;

  /// Maps the scale onto Material's TextTheme so built-in widgets match.
  TextTheme toTextTheme() => TextTheme(
    displaySmall: largeTitle,
    headlineSmall: title,
    titleLarge: headline,
    titleMedium: bodyStrong,
    titleSmall: subheadline.copyWith(fontWeight: FontWeight.w600),
    bodyLarge: body,
    bodyMedium: callout,
    bodySmall: subheadline,
    labelLarge: button,
    labelMedium: footnote,
    labelSmall: caption,
  );

  @override
  AppTypography copyWith() => this;

  @override
  AppTypography lerp(AppTypography? other, double t) =>
      t < 0.5 ? this : other ?? this;
}
