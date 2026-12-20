import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/theme/app_theme.dart';
import 'package:musa_theory/features/auth/particle_logo.dart';
import 'package:musa_theory/features/auth/splash_screen.dart';

/// The launch screen: the badge builds itself from particles on the dark
/// waves, in both themes; then the tagline and Continue appear.
Future<void> _pump(
  WidgetTester tester, {
  ThemeMode mode = ThemeMode.light,
  bool ready = true,
  VoidCallback? onContinue,
}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light(),
      darkTheme: AppTheme.dark(),
      themeMode: mode,
      home: SplashBrand(ready: ready, onContinue: onContinue),
    ),
  );
}

/// Frame by frame for [duration]: the intro's clock only moves a frame at
/// a time.
Future<void> _frames(WidgetTester tester, Duration duration) async {
  const frame = Duration(milliseconds: 16);
  for (var t = Duration.zero; t < duration; t += frame) {
    await tester.pump(frame);
  }
}

/// Lets the particles load (real I/O), then plays the intro to the end.
Future<void> _assemble(WidgetTester tester, {bool intro = true}) async {
  await tester.runAsync(
    () => Future<void>.delayed(const Duration(milliseconds: 600)),
  );
  await tester.pump();
  if (intro) await _frames(tester, ParticleLogo.intro);
  // The artwork fades in; the tagline and Continue enter.
  for (var i = 0; i < 6; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

final _artwork = find.byKey(const ValueKey('splash-logo-artwork'));

double _artworkOpacity(WidgetTester tester) => tester
    .widget<FadeTransition>(
      find.ancestor(of: _artwork, matching: find.byType(FadeTransition)).first,
    )
    .opacity
    .value;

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
      expect(find.bySemanticsLabel(SplashBrand.logoLabel), findsOneWidget);
      expect(find.text(SplashBrand.tagline), findsOneWidget);
    });
  }

  testWidgets('the badge is centred, with the tagline and Continue below', (
    tester,
  ) async {
    await _pump(tester);
    await _assemble(tester);
    final logo = tester.getRect(_artwork);
    final screen = tester.getRect(find.byType(Scaffold));
    final waves = tester.getRect(
      find.byWidgetPredicate((w) => w is Image && w.fit == BoxFit.fill),
    );
    expect(waves, screen);
    expect(logo.width, SplashBrand.logoWidth);
    expect(logo.center.dx, closeTo(screen.center.dx, 0.5));
    expect(logo.center.dy, closeTo(screen.center.dy, 0.5));
    final tagline = tester.getRect(find.text(SplashBrand.tagline));
    final button = tester.getRect(find.text('Continue'));
    // One line, even in the wide test font.
    expect(tagline.height, lessThan(30));
    expect(tagline.top, greaterThan(logo.bottom));
    expect(button.top, greaterThan(tagline.bottom));
  });

  testWidgets('Continue appears only once the badge is whole', (tester) async {
    var continued = 0;
    await _pump(tester, onContinue: () => continued++);
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 600)),
    );
    await tester.pump();
    // Mid-burst: dots only, nothing to tap.
    await _frames(tester, ParticleLogo.burst);
    expect(find.text('Continue'), findsNothing);
    expect(_artworkOpacity(tester), 0);

    await _frames(tester, ParticleLogo.intro);
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(_artworkOpacity(tester), 1);
    expect(find.text('Continue'), findsOneWidget);
    await tester.tap(find.text('Continue'));
    expect(continued, 1);
  });

  testWidgets('while the session loads, the bar stands in for Continue', (
    tester,
  ) async {
    await _pump(tester, ready: false);
    await _assemble(tester);
    expect(find.text('Continue'), findsNothing);
    expect(find.bySemanticsLabel('Signing you in'), findsOneWidget);
  });

  testWidgets('touching the badge bursts it; it comes back whole', (
    tester,
  ) async {
    await _pump(tester);
    await _assemble(tester);
    expect(_artworkOpacity(tester), 1);

    final logo = tester.getRect(_artwork);
    final gesture = await tester.startGesture(logo.center);
    await tester.pump(const Duration(milliseconds: 16));
    // The dots replace the artwork at once; Continue stays.
    expect(_artworkOpacity(tester), 0);
    expect(find.text('Continue'), findsOneWidget);

    // A finger held down, dragged or tapping again does not hold the dots
    // up: they are home on time.
    await _frames(tester, ParticleLogo.burst);
    await gesture.moveBy(const Offset(40, 20));
    await tester.tapAt(logo.center);
    await _frames(tester, ParticleLogo.intro - ParticleLogo.burst);
    await _frames(
      tester,
      ParticleLogo.reveal + const Duration(milliseconds: 64),
    );
    expect(_artworkOpacity(tester), 1);

    // Dragging on over the whole badge leaves it alone.
    await gesture.moveBy(const Offset(-60, 10));
    await _frames(tester, const Duration(milliseconds: 64));
    expect(_artworkOpacity(tester), 1);
    await gesture.up();
  });

  testWidgets('touching beside the badge does nothing', (tester) async {
    await _pump(tester);
    await _assemble(tester);
    await tester.tapAt(
      tester.getRect(_artwork).topCenter - const Offset(0, 40),
    );
    await _frames(tester, const Duration(milliseconds: 64));
    expect(_artworkOpacity(tester), 1);
  });

  testWidgets('a slow first frame slows the burst, never skips it', (
    tester,
  ) async {
    await _pump(tester);
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 600)),
    );
    await tester.pump();
    // Seconds of jank in one frame: still mid-intro afterwards.
    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(seconds: 5));
    expect(_artworkOpacity(tester), 0);
    expect(find.text('Continue'), findsNothing);
  });

  testWidgets('with reduce motion the badge is simply there', (tester) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await _pump(tester);
    await _assemble(tester, intro: false);
    expect(_artworkOpacity(tester), 1);
    expect(find.text('Continue'), findsOneWidget);

    // Touch does nothing.
    await tester.tap(_artwork, warnIfMissed: false);
    await tester.pump(const Duration(milliseconds: 16));
    expect(_artworkOpacity(tester), 1);
  });

  group('ParticleField', () {
    test('one dot per visible pixel, in its colour and place', () {
      // 2 × 2: opaque red, invisible, faint glow, half-transparent white.
      final rgba = Uint8List.fromList([
        255, 0, 0, 255, //
        0, 255, 0, 0, //
        0, 0, 255, 30, //
        255, 255, 255, 128, //
      ]);
      final field = ParticleField.fromRgba(
        rgba,
        columns: 2,
        rows: 2,
        size: const Size(20, 20),
      );
      expect(field.length, 2);
      expect(field.homes, [5, 5, 15, 15]);
      expect(field.colors[0], 0xFFFF0000.toSigned(32));
      // Brightened by half: 128 → 192.
      expect(field.colors[1], 0xC0FFFFFF.toSigned(32));
    });
  });

  group('SplashProgress', () {
    Future<void> pumpBar(WidgetTester tester) => tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: const Scaffold(body: Center(child: SplashProgress())),
      ),
    );

    testWidgets('tells screen readers what is happening', (tester) async {
      await pumpBar(tester);
      expect(find.bySemanticsLabel('Signing you in'), findsOneWidget);
    });

    testWidgets('slides, and stands still with reduce motion', (tester) async {
      await pumpBar(tester);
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
      addTearDown(
        tester.platformDispatcher.clearAccessibilityFeaturesTestValue,
      );
      await tester.pump();
      await tester.pump();
      final still = segment();
      await tester.pump(const Duration(milliseconds: 700));
      expect(segment().left, still.left);
      // Centred in the 96 dp track.
      final track = tester.getRect(find.byType(SplashProgress));
      expect(segment().center.dx, closeTo(track.center.dx, 0.5));
    });
  });
}
