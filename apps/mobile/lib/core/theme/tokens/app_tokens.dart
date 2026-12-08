import 'package:flutter/animation.dart';

/// Spacing on a 4px base (Design.md §5).
abstract final class AppSpace {
  static const double s1 = 4;
  static const double s2 = 8;
  static const double s3 = 12;
  static const double s4 = 16;
  static const double s5 = 20;
  static const double s6 = 24;
  static const double s8 = 32;
  static const double s10 = 40;
  static const double s12 = 48;

  /// Horizontal screen inset on phones (Design.md §5.1: 16–20px).
  static const double pageInset = 20;

  /// Gap between major content groups (Design.md §5.1: 20–24px).
  static const double sectionGap = 24;
}

/// Corner radii (Design.md §6.1).
abstract final class AppRadius {
  static const double xs = 6;
  static const double sm = 10;
  static const double md = 14;
  static const double lg = 18;
  static const double xl = 22;
  static const double xxl = 28;
  static const double pill = 999;

  /// Nested surfaces: outer radius = inner radius + padding (+ border).
  /// Past 24px of padding the layers count as separate surfaces.
  static double concentric(double inner, double padding, {double border = 0}) =>
      padding > 24 ? inner : inner + padding + border;
}

// Elevation lives in AppColors.cardShadow, because it differs per theme
// (Design.md's one subtle shadow in light; none in dark).

/// Motion (Design.md §9.2). Exact values; see better-ui "Press scales to 0.96".
abstract final class AppMotion {
  static const fast = Duration(milliseconds: 120);
  static const standard = Duration(milliseconds: 200);
  static const emphasized = Duration(milliseconds: 280);

  /// Press feedback duration.
  static const press = Duration(milliseconds: 150);

  /// `cubic-bezier(0.2, 0, 0, 1)`
  static const easing = Cubic(0.2, 0, 0, 1);

  /// Pressed buttons and cards scale to this; disabled ones never do.
  static const pressScale = 0.96;

  // Theme switch (plan.md §2.6), values from the `animate` and `better-ui`
  // skills.

  /// Strong ease-out for entering/state toggles: `cubic-bezier(0.23,1,0.32,1)`.
  static const easeOutStrong = Cubic(0.23, 1, 0.32, 1);

  /// Strong ease-in-out for on-screen movement: `cubic-bezier(0.77,0,0.175,1)`.
  static const easeInOutStrong = Cubic(0.77, 0, 0.175, 1);

  /// Circle reveal from the bottom-left to the top-right corner.
  static const themeReveal = Duration(milliseconds: 500);

  /// Reduce-motion replacement for the reveal: an opacity cross-fade.
  static const themeRevealReduced = Duration(milliseconds: 200);

  /// Toggle thumb slide.
  static const toggle = Duration(milliseconds: 250);

  /// Contextual icon cross-fade (sun ↔ moon), better-ui exact value.
  static const iconSwap = Duration(milliseconds: 300);
}

/// Sizes that keep controls usable and consistent.
abstract final class AppSize {
  /// Minimum touch target: 48dp satisfies Android (48dp) and iOS (44pt).
  static const double minTouch = 48;

  /// Standard button and input height.
  static const double control = 52;

  /// Icon sizes (Design.md §8: 18–22px).
  static const double iconSm = 18;
  static const double iconMd = 20;
  static const double iconLg = 22;

  /// Avatar in the profile header.
  static const double avatar = 56;
}
