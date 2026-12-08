import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/network/app_failure.dart';
import 'package:musa_theory/features/dev/gallery_screen.dart';
import 'package:musa_theory/features/start/api_status.dart';
import 'package:musa_theory/features/start/start_screen.dart';
import 'package:musa_theory/core/utils/uk_time.dart';

import '../helpers/pump.dart';

void main() {
  setUpAll(UkTime.initialise);

  testWidgets('start screen shows Connected when /health is ok', (
    tester,
  ) async {
    await tester.pumpThemed(
      const StartScreen(),
      scaffold: false,
      overrides: [
        apiStatusProvider.overrideWith(
          (ref) async => const ApiStatus(status: 'ok', requestId: 'req_1'),
        ),
      ],
    );
    await tester.pumpAndSettle();
    expect(find.text('Musa Driving Theory'), findsOneWidget);
    expect(find.text('Connected'), findsOneWidget);
    expect(find.text('Component gallery'), findsOneWidget);
  });

  testWidgets('start screen shows the failure message when offline', (
    tester,
  ) async {
    await tester.pumpThemed(
      const StartScreen(),
      scaffold: false,
      overrides: [
        apiStatusProvider.overrideWith(
          (ref) async => throw const NetworkFailure(),
        ),
      ],
    );
    await tester.pumpAndSettle();
    expect(find.text('Not connected'), findsOneWidget);
    expect(find.text(const NetworkFailure().userMessage), findsOneWidget);
  });

  // A tall viewport builds the whole (lazy) list at once, so every
  // component is laid out. The loading spinner never settles, so pump a
  // fixed time instead of pumpAndSettle.
  for (final scale in [1.0, 2.0]) {
    testWidgets(
      'gallery lays out every section at ${(scale * 100).round()}% text',
      (tester) async {
        tester.view.physicalSize = const Size(1170, 3 * 9000);
        tester.view.devicePixelRatio = 3;
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        addTearDown(tester.view.reset);
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

        await tester.pumpThemed(const GalleryScreen(), scaffold: false);
        await tester.pump(const Duration(milliseconds: 500));

        for (final section in [
          'Brand',
          'Buttons',
          'Status pills',
          'Grouped list',
          'Text fields',
          'Error state',
          'Loading state',
        ]) {
          expect(find.text(section), findsOneWidget, reason: section);
        }
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('start screen lays out at 200% text on a small phone', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(640, 1136); // 320x568 @2x
    tester.view.devicePixelRatio = 2;
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

    await tester.pumpThemed(
      const StartScreen(),
      scaffold: false,
      overrides: [
        apiStatusProvider.overrideWith(
          (ref) async => const ApiStatus(status: 'ok', requestId: null),
        ),
      ],
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });
}
