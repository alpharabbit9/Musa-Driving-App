import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Native status-bar and navigation-bar integration (Design.md §16.8).
///
/// The app draws edge to edge: the background artwork runs under the
/// status bar and the Android gesture/navigation bar, which are fully
/// transparent, with icons that follow the theme. iOS takes only the
/// status-bar brightness; the rest is Android-only and ignored there.
abstract final class AppSystemUi {
  /// Call once at start-up, before the first frame.
  static Future<void> enableEdgeToEdge() =>
      SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);

  static const _base = SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    systemNavigationBarColor: Colors.transparent,
    systemNavigationBarDividerColor: Colors.transparent,
    // No grey scrim behind the bars: the artwork already keeps icons legible.
    systemStatusBarContrastEnforced: false,
    systemNavigationBarContrastEnforced: false,
  );

  /// Light icons over Obsidian Glass.
  static final SystemUiOverlayStyle onDark = _base.copyWith(
    statusBarIconBrightness: Brightness.light,
    statusBarBrightness: Brightness.dark, // iOS: dark content behind
    systemNavigationBarIconBrightness: Brightness.light,
  );

  /// Dark icons over Pearl Glass.
  static final SystemUiOverlayStyle onLight = _base.copyWith(
    statusBarIconBrightness: Brightness.dark,
    statusBarBrightness: Brightness.light, // iOS: light content behind
    systemNavigationBarIconBrightness: Brightness.dark,
  );

  /// The style for a page in the given theme brightness.
  static SystemUiOverlayStyle forBrightness(Brightness brightness) =>
      brightness == Brightness.dark ? onDark : onLight;
}
