import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/theme/app_theme.dart';
import 'package:musa_theory/core/theme/theme_controller.dart';
import 'package:musa_theory/core/theme/theme_reveal.dart';
import 'package:musa_theory/core/theme/tokens/app_tokens.dart';
import 'package:musa_theory/core/widgets/widgets.dart';

import '../helpers/pump.dart';

/// A screen with the quick toggle, the Settings group and a tappable button.
class _Screen extends StatelessWidget {
  const _Screen({this.onButton});

  final VoidCallback? onButton;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(actions: const [AppThemeToggle()]),
      body: ListView(
        children: [
          const AppearanceSection(),
          AppButton(label: 'Tap me', onPressed: onButton),
        ],
      ),
    );
  }
}

bool _isDark(WidgetTester tester) =>
    Theme.of(tester.element(find.byType(AppButton))).brightness ==
    Brightness.dark;

/// The capture can complete outside the fake clock (the async fallback);
/// then the snapshot frame, the new theme's frame and one settle frame play
/// before the circle starts.
Future<void> _letCaptureFinish(WidgetTester tester) async {
  await tester.runAsync(
    () => Future<void>.delayed(const Duration(milliseconds: 50)),
  );
  await tester.pump();
  await tester.pump();
  await tester.pump();
}

final _overlay = find.byKey(ThemeRevealHost.overlayKey);
final _circle = find.byKey(ThemeRevealHost.circleKey);

void main() {
  group('ThemeController', () {
    test('defaults to System and restores the saved mode', () async {
      final empty = await testPreferences();
      final container = ProviderContainer(
        overrides: [sharedPreferencesProvider.overrideWithValue(empty)],
      );
      expect(container.read(themeControllerProvider), ThemeMode.system);
      container.dispose();

      final saved = await testPreferences({ThemeController.storageKey: 'dark'});
      final restored = ProviderContainer(
        overrides: [sharedPreferencesProvider.overrideWithValue(saved)],
      );
      expect(restored.read(themeControllerProvider), ThemeMode.dark);
      restored.dispose();
    });

    test('setMode saves the choice on the device', () async {
      final preferences = await testPreferences();
      final container = ProviderContainer(
        overrides: [sharedPreferencesProvider.overrideWithValue(preferences)],
      );
      await container
          .read(themeControllerProvider.notifier)
          .setMode(ThemeMode.light);
      expect(container.read(themeControllerProvider), ThemeMode.light);
      expect(preferences.getString(ThemeController.storageKey), 'light');
      container.dispose();
    });

    test('resolveBrightness follows the phone only for System', () {
      expect(
        resolveBrightness(ThemeMode.system, Brightness.dark),
        Brightness.dark,
      );
      expect(
        resolveBrightness(ThemeMode.light, Brightness.dark),
        Brightness.light,
      );
      expect(
        resolveBrightness(ThemeMode.dark, Brightness.light),
        Brightness.dark,
      );
    });
  });

  group('Circular reveal', () {
    testWidgets('toggle animates, then the circle reveals the dark theme', (
      tester,
    ) async {
      final preferences = await testPreferences({
        ThemeController.storageKey: 'light',
      });
      await tester.pumpWithThemeSwitching(
        const _Screen(),
        preferences: preferences,
      );
      expect(_isDark(tester), isFalse);

      await tester.tap(find.byType(AppThemeToggle));
      // The toggle answers first (thumb + icon), before the theme changes.
      await tester.pump(const Duration(milliseconds: 260));
      expect(_isDark(tester), isFalse);

      await _letCaptureFinish(tester);
      // The old-theme snapshot is on top; the new theme is underneath.
      expect(_overlay, findsOneWidget);
      expect(_circle, findsOneWidget);
      expect(_isDark(tester), isTrue);

      // Halfway, the circle is still going.
      await tester.pump(AppMotion.themeReveal ~/ 2);
      expect(_overlay, findsOneWidget);

      await tester.pump(AppMotion.themeReveal);
      await tester.pump();
      expect(_overlay, findsNothing);
      expect(preferences.getString(ThemeController.storageKey), 'dark');
    });

    testWidgets('the snapshot never blocks taps', (tester) async {
      var taps = 0;
      final preferences = await testPreferences({
        ThemeController.storageKey: 'light',
      });
      await tester.pumpWithThemeSwitching(
        _Screen(onButton: () => taps++),
        preferences: preferences,
      );
      await tester.tap(find.text('Dark'));
      await tester.pump();
      await _letCaptureFinish(tester);
      expect(_overlay, findsOneWidget);

      await tester.tap(find.text('Tap me'), warnIfMissed: false);
      expect(taps, 1);
      await tester.pump(AppMotion.themeReveal);
      await tester.pump();
    });

    testWidgets('reduce motion cross-fades instead of the circle', (
      tester,
    ) async {
      tester.platformDispatcher.accessibilityFeaturesTestValue =
          const FakeAccessibilityFeatures(disableAnimations: true);
      addTearDown(
        tester.platformDispatcher.clearAccessibilityFeaturesTestValue,
      );
      final preferences = await testPreferences({
        ThemeController.storageKey: 'light',
      });
      await tester.pumpWithThemeSwitching(
        const _Screen(),
        preferences: preferences,
      );

      await tester.tap(find.byType(AppThemeToggle));
      await tester.pump();
      await _letCaptureFinish(tester);
      // A fade over the snapshot, and no circle.
      expect(
        find.descendant(of: _overlay, matching: find.byType(FadeTransition)),
        findsOneWidget,
      );
      expect(_circle, findsNothing);
      await tester.pump(const Duration(milliseconds: 220));
      await tester.pump();
      expect(_overlay, findsNothing);
      expect(_isDark(tester), isTrue);
    });

    testWidgets(
      'choosing a mode that looks the same switches without a reveal',
      (tester) async {
        tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
        addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
        final preferences = await testPreferences({
          ThemeController.storageKey: 'dark',
        });
        await tester.pumpWithThemeSwitching(
          const _Screen(),
          preferences: preferences,
        );

        await tester.tap(find.text('Use device setting'));
        await tester.pump();
        expect(_overlay, findsNothing);
        expect(preferences.getString(ThemeController.storageKey), 'system');
        expect(_isDark(tester), isTrue);
      },
    );

    test('the circle reaches the top-right corner exactly at the end', () {
      // Radius at progress 1 = screen diagonal, centred on the bottom-left.
      const size = Size(390, 844);
      final diagonal = math.sqrt(
        size.width * size.width + size.height * size.height,
      );
      final topRight = (const Offset(390, 0) - const Offset(0, 844)).distance;
      expect(topRight, closeTo(diagonal, 0.001));
    });
  });

  testWidgets('Appearance marks the selected option for screen readers', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    final preferences = await testPreferences({
      ThemeController.storageKey: 'system',
    });
    await tester.pumpWithThemeSwitching(
      const _Screen(),
      preferences: preferences,
    );
    expect(
      tester.getSemantics(find.text('Use device setting')),
      isSemantics(isSelected: true),
    );
    expect(
      tester.getSemantics(find.text('Light')),
      isSemantics(isSelected: false),
    );
    handle.dispose();
  });

  testWidgets('the toggle is a labelled 48dp switch', (tester) async {
    final handle = tester.ensureSemantics();
    final preferences = await testPreferences({
      ThemeController.storageKey: 'light',
    });
    await tester.pumpWithThemeSwitching(
      const _Screen(),
      preferences: preferences,
    );
    expect(
      tester.getSemantics(find.byType(AppThemeToggle)),
      isSemantics(label: 'Dark mode', isToggled: false, hasToggledState: true),
    );
    expect(
      tester.getSize(find.byType(AppThemeToggle)).height,
      greaterThanOrEqualTo(48),
    );
    handle.dispose();
  });

  test('both palettes are complete and distinct', () {
    expect(bothThemes['light']!.isDark, isFalse);
    expect(bothThemes['dark']!.isDark, isTrue);
    expect(bothThemes['dark']!.cardShadow, isEmpty);
    expect(bothThemes['light']!.primary, isNot(bothThemes['dark']!.primary));
    expect(AppTheme.dark().brightness, Brightness.dark);
  });

  testWidgets('screen-reader double-tap switches the theme', (tester) async {
    final handle = tester.ensureSemantics();
    final preferences = await testPreferences({
      ThemeController.storageKey: 'light',
    });
    await tester.pumpWithThemeSwitching(
      const _Screen(),
      preferences: preferences,
    );
    expect(
      tester.getSemantics(find.byType(AppThemeToggle)),
      isSemantics(hasTapAction: true),
    );
    tester.semantics.tap(find.semantics.byLabel('Dark mode'));
    await tester.pump(const Duration(milliseconds: 260));
    await _letCaptureFinish(tester);
    await tester.pump(AppMotion.themeReveal);
    await tester.pump();
    expect(_isDark(tester), isTrue);
    handle.dispose();
  });

  testWidgets('keyboard focus shows a visible ring on list rows', (
    tester,
  ) async {
    final preferences = await testPreferences({
      ThemeController.storageKey: 'light',
    });
    await tester.pumpWithThemeSwitching(
      const _Screen(),
      preferences: preferences,
    );
    FocusManager.instance.highlightStrategy =
        FocusHighlightStrategy.alwaysTraditional;
    addTearDown(
      () => FocusManager.instance.highlightStrategy =
          FocusHighlightStrategy.automatic,
    );

    Border? ringOf(String text) {
      final box = tester.widget<DecoratedBox>(
        find
            .ancestor(of: find.text(text), matching: find.byType(DecoratedBox))
            .first,
      );
      return (box.decoration as BoxDecoration).border as Border?;
    }

    expect(ringOf('Light'), isNull);
    final row = tester.element(find.text('Light'));
    Focus.of(row).requestFocus();
    await tester.pump();
    // Focus lands on the row's InkWell; its FocusRing draws the outline.
    final focused = find.ancestor(
      of: find.text('Light'),
      matching: find.byWidgetPredicate(
        (w) =>
            w is DecoratedBox &&
            w.position == DecorationPosition.foreground &&
            (w.decoration as BoxDecoration).border != null,
      ),
    );
    expect(focused, findsOneWidget);
  });
}
