@Tags(['golden'])
library;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/utils/uk_time.dart';

import '../helpers/fake_auth.dart';
import '../helpers/screen_world.dart';

/// A picture of every screen in light and dark (plan.md §7 "Visual"), at
/// the size of a common Android phone (393 × 852 dp). A change that moves,
/// recolours or breaks a screen in either theme shows up as a failed
/// comparison with the image in `screens/`.
///
/// Screens that show today's date are left out (see [ScreenCase.golden]).
void main() {
  setUpAll(UkTime.initialise);

  for (final screen in allScreens.where((s) => s.golden)) {
    for (final theme in const [ThemeMode.light, ThemeMode.dark]) {
      testWidgets('$screen (${theme.name})', (tester) async {
        // 1× pixels keep the images small in the repository.
        tester.view.physicalSize = const Size(393, 852);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);

        await ScreenWorld(screen.who)
            .open(tester, screen.location, theme: theme);
        // Let images and fades finish.
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 50)),
        );
        await tester.pumpSteps(4);

        await expectLater(
          find.byType(MaterialApp),
          matchesGoldenFile(
            'screens/${screen.who.name}_${screen.name}_${theme.name}.png',
          ),
        );
      });
    }
  }
}
