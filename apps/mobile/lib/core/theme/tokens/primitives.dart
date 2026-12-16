import 'dart:ui';

/// Layer 1: primitive palette. Raw values only, named by what they are,
/// never by what they're for. Widgets must NOT use these directly; they use
/// the semantic [AppColors] instead (design-system rule: no raw hex in
/// components).
///
/// Source: docs/Design (1).md §3. Values marked "a11y" are additions so text
/// and input borders meet WCAG 2.2 AA (Design.md §10); contrast ratios are
/// noted beside each.
abstract final class Palette {
  // Neutrals (Design.md §3.1)
  static const grey50 = Color(0xFFF5F5F7); // canvas
  static const grey100 = Color(0xFFF2F2F4); // surface-secondary
  static const grey150 = Color(0xFFEAEAED); // surface-tertiary
  static const grey200 = Color(0xFFE7E7EA); // separator
  static const grey250 = Color(0xFFE5E5E8); // border (decorative only, 1.26:1)
  static const grey500 = Color(
    0xFF86868B,
  ); // a11y: input border, 3.62:1 on white
  static const grey550 = Color(
    0xFF96969B,
  ); // text-tertiary, 2.94:1: placeholders only
  static const grey700 = Color(0xFF6F6F73); // text-secondary, 5.0:1 on white
  static const grey900 = Color(0xFF171717); // text-primary, 17.9:1 on white
  static const black = Color(0xFF000000);
  static const white = Color(0xFFFFFFFF);

  // Semantic hues (Design.md §3.2). The base hue is for icons, dots and
  // indicators (non-text, 3:1). The "deep" variant is for text on the soft
  // background (≥4.5:1), because the base hue alone fails as text.
  static const green500 = Color(0xFF34A56A);
  static const green700 = Color(0xFF1E7A4C); // a11y: 4.8:1 on green50
  static const green50 = Color(0xFFEAF6EF);

  static const blue500 = Color(0xFF3478D4);
  static const blue700 = Color(0xFF235FB0); // a11y: 5.5:1 on blue50
  static const blue50 = Color(0xFFEAF1FC);

  static const amber500 = Color(0xFFC78A2C);
  static const amber800 = Color(0xFF8A5A12); // a11y: 5.4:1 on amber50
  static const amber50 = Color(0xFFFBF3E5);

  static const red500 = Color(0xFFD65353);
  static const red700 = Color(
    0xFFB23A3A,
  ); // a11y: 5.2:1 on red50, white on it 5.9:1
  static const red50 = Color(0xFFFCECEC);

  // ---------------------------------------------------------------------
  // Dark theme (plan.md §2.6, ADR-008). Derived from Design.md: same roles,
  // no new hues. PROPOSED: needs product-owner sign-off before Phase 3.
  // Contrast ratios below are against darkGrey800 (dark surface).
  // ---------------------------------------------------------------------
  static const darkGrey950 = Color(0xFF0B0B0C); // canvas
  static const darkGrey800 = Color(0xFF1C1C1E); // surface
  static const darkGrey700 = Color(0xFF2C2C2E); // surface-secondary
  static const darkGrey600 = Color(0xFF3A3A3C); // surface-tertiary
  static const darkGrey650 = Color(0xFF38383A); // separator / border
  static const darkGrey400 = Color(0xFF8E8E93); // input border, 5.2:1
  static const darkGrey350 = Color(0xFF7C7C80); // placeholders only, 4.1:1
  static const darkGrey200 = Color(0xFFAEAEB2); // text-secondary, 7.7:1
  static const darkGrey50 = Color(0xFFF5F5F7); // text-primary, 15.6:1
  static const grey300 = Color(0xFFD1D1D6); // primary pressed (dark theme)

  static const darkGreen500 = Color(0xFF30D158);
  static const darkGreen300 = Color(0xFF5EDC85); // 8.9:1 on darkGreen900
  static const darkGreen900 = Color(0xFF10291A);

  static const darkBlue500 = Color(0xFF409CFF);
  static const darkBlue300 = Color(0xFF7AB8FF); // 7.6:1 on darkBlue900
  static const darkBlue900 = Color(0xFF0E2340);

  static const darkAmber500 = Color(0xFFFFB340);
  static const darkAmber300 = Color(0xFFFFC56B); // 10.0:1 on darkAmber900
  static const darkAmber900 = Color(0xFF2E2210);

  static const darkRed500 = Color(0xFFFF6961);
  static const darkRed300 = Color(0xFFFF8C86); // 7.2:1 on darkRed900
  static const darkRed900 = Color(0xFF3A1515);
  static const darkRed600 = Color(0xFFC93C3C); // destructive fill, white 5.0:1

  // ---------------------------------------------------------------------
  // Musa Platinum UI (2026-12-12, client brief; docs/Design (1).md §16).
  // Pearl Glass (light) and Obsidian Glass (dark). Contrast ratios are
  // against the matching card surface.
  // ---------------------------------------------------------------------
  static const pearl50 = Color(0xFFF4F5F8); // background, Pearl White
  static const pearl100 = Color(0xFFECEEF3); // secondary surface, Platinum
  static const pearl150 = Color(0xFFE8EAF0); // icon background, Silver Mist
  static const pearl175 = Color(0xFFE3E5EB); // active navigation
  static const pearl200 = Color(0xFFE5E7EB); // divider, Light Silver
  static const pearl250 = Color(0xFFDDE0E7); // border, Soft Silver
  // Graphite Grey. The brief gives #62656D; darkened (a11y) so secondary
  // text on the bare background artwork keeps 4.5:1 over its wave shading
  // (4.8:1 on its darkest 1%, 7.7:1 on white).
  static const pearl600 = Color(0xFF505359);
  static const pearl550 = Color(0xFF8A8D94); // placeholders only
  static const carbon = Color(0xFF141418); // Carbon Black, 18.6:1 on white
  static const pearlShadow = Color(0xFF182034); // shadow hue

  static const obsidian950 = Color(0xFF09090B); // background
  static const obsidian850 = Color(0xFF18191D); // card surface
  static const obsidian750 = Color(0xFF24252A); // elevated surface
  static const obsidian650 = Color(0xFF2E2F35); // tertiary surface
  static const obsidian500 = Color(0xFF3A3B41); // icon tile highlight
  static const zinc400 = Color(0xFFA1A1AA); // secondary text, 6.8:1
  static const zinc500 = Color(0xFF71717A); // placeholders only
  static const silver = Color(0xFFC0C0C0); // silver accent
}
