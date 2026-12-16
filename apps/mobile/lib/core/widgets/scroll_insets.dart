import 'package:flutter/widgets.dart';

/// Insets for pages that scroll under floating chrome.
extension ScrollInsets on BuildContext {
  /// The bottom inset a scrolling page should add after its last item.
  ///
  /// Inside the role shell this is the floating tab bar's room plus the
  /// system gesture area, so content scrolls on beneath the glass and
  /// still comes to rest clear of it. Under a [SafeArea] that already
  /// consumed the inset it is zero, so padding with it is always safe.
  double get bottomInset => MediaQuery.paddingOf(this).bottom;
}
