import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/utils/uk_time.dart';

import '../helpers/guidelines.dart';
import '../helpers/screen_world.dart';

/// The Design.md §14 / plan.md Phase 12 checks on every screen, for every
/// role, in light and dark:
/// - 48dp tap targets (Android) and a label on everything tappable
/// - everything announced as a button works with a screen reader
/// - WCAG AA text contrast
/// - nothing overflows on a small phone (360 dp wide), at normal text size
///   and at 200%; any overflow is reported as a layout error and fails the
///   test
///
/// Flow tests check what screens do; this checks how they hold up.
void main() {
  setUpAll(UkTime.initialise);

  void phone(WidgetTester tester, {double textScale = 1}) {
    // A small Android phone, tall enough to build most rows.
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    tester.platformDispatcher.textScaleFactorTestValue = textScale;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  }

  for (final screen in allScreens) {
    group('$screen', () {
      for (final theme in const [ThemeMode.light, ThemeMode.dark]) {
        testWidgets('${theme.name}: targets, labels and contrast', (
          tester,
        ) async {
          phone(tester);
          final semantics = tester.ensureSemantics();
          await ScreenWorld(screen.who)
              .open(tester, screen.location, theme: theme);

          await expectAccessible(tester);
          semantics.dispose();
        });
      }

      testWidgets('200% text fits without overflow', (tester) async {
        phone(tester, textScale: 2);
        await ScreenWorld(screen.who)
            .open(tester, screen.location, theme: ThemeMode.light);
        final error = tester.takeException();
        expect(
          error,
          isNull,
          reason: error is FlutterError ? error.toStringDeep() : '$error',
        );
      });
    });
  }
}
