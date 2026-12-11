import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/theme/app_theme.dart';
import 'package:musa_theory/features/auth/splash_screen.dart';

/// The launch screen: the client's dark artwork on pure black, in both themes.
Future<void> _pump(
  WidgetTester tester, {
  ThemeMode mode = ThemeMode.light,
}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light(),
      darkTheme: AppTheme.dark(),
      themeMode: mode,
      home: const SplashBrand(),
    ),
  );
}

void main() {
  for (final mode in [ThemeMode.light, ThemeMode.dark]) {
    testWidgets('is black with the logo and tagline in ${mode.name} mode', (
      tester,
    ) async {
      await _pump(tester, mode: mode);

      expect(
        tester.widget<Scaffold>(find.byType(Scaffold)).backgroundColor,
        Colors.black,
      );
      expect(
        find.bySemanticsLabel('Musa Driving Theory Training Center logo'),
        findsOneWidget,
      );
      expect(find.text(SplashBrand.tagline), findsOneWidget);
    });
  }

  testWidgets('centres the logo like the native launch screen', (tester) async {
    await _pump(tester);
    final logo = tester.getRect(find.byType(Image));
    final screen = tester.getRect(find.byType(Scaffold));
    expect(logo.width, SplashBrand.logoWidth);
    expect(logo.center.dx, closeTo(screen.center.dx, 0.5));
    expect(logo.center.dy, closeTo(screen.center.dy, 0.5));
    // The tagline sits below the badge, the bar below that.
    final tagline = tester.getRect(find.text(SplashBrand.tagline));
    final bar = tester.getRect(find.byType(SplashProgress));
    // One line, even in the wide test font.
    expect(tagline.height, lessThan(30));
    expect(tagline.top, greaterThan(logo.bottom));
    expect(bar.top, greaterThan(tagline.bottom));
  });

  testWidgets('the bar tells screen readers what is happening', (tester) async {
    await _pump(tester);
    expect(find.bySemanticsLabel('Signing you in'), findsOneWidget);
  });

  testWidgets('the bar slides, and stands still with reduce motion', (
    tester,
  ) async {
    await _pump(tester);
    Rect segment() => tester.getRect(
      find.descendant(
        of: find.byType(SplashProgress),
        matching: find.byType(FractionallySizedBox),
      ),
    );
    final start = segment();
    // A visible segment: 40% of the 96 dp track, as tall as the track.
    expect(start.height, SplashProgress.height);
    expect(
      start.width,
      closeTo(SplashProgress.width * SplashProgress.segment, 0.5),
    );
    await tester.pump(const Duration(milliseconds: 500));
    expect(segment().left, isNot(start.left));

    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await tester.pump();
    await tester.pump();
    final still = segment();
    await tester.pump(const Duration(milliseconds: 700));
    expect(segment().left, still.left);
    // Centred in the 96 dp track.
    final track = tester.getRect(find.byType(SplashProgress));
    expect(segment().center.dx, closeTo(track.center.dx, 0.5));
  });
}
