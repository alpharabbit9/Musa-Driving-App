import 'package:flutter/services.dart';

/// Haptic feedback, used sparingly (Design.md §16.8): only where a choice
/// changes state, the way native iOS and Android controls feel. Never on
/// ordinary taps that open a screen, and never twice for one action.
abstract final class AppHaptics {
  /// A selection moved: tab switch, filter chip, segmented choice, theme.
  static Future<void> selection() => HapticFeedback.selectionClick();

  /// A switch flipped on or off.
  static Future<void> toggle() => HapticFeedback.lightImpact();
}
