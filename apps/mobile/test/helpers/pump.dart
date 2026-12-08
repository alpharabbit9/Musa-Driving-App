import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/config/app_config.dart';
import 'package:musa_theory/core/network/api_client.dart';
import 'package:musa_theory/core/theme/app_colors.dart';
import 'package:musa_theory/core/theme/app_theme.dart';
import 'package:musa_theory/core/theme/theme_controller.dart';
import 'package:musa_theory/core/theme/theme_reveal.dart';
import 'package:shared_preferences/shared_preferences.dart';

const testConfig = AppConfig(
  environment: AppEnvironment.dev,
  apiBaseUrl: 'http://localhost:3000',
  showDevTools: true,
);

/// Both themes, for tests that must pass in light and dark.
const bothThemes = {'light': AppColors.light, 'dark': AppColors.dark};

Future<SharedPreferences> testPreferences([
  Map<String, Object> values = const {},
]) async {
  SharedPreferences.setMockInitialValues(values);
  return SharedPreferences.getInstance();
}

extension PumpApp on WidgetTester {
  /// Pumps [child] in a fixed theme ([colors], light by default).
  Future<void> pumpThemed(
    Widget child, {
    List<Override> overrides = const [],
    bool scaffold = true,
    AppColors colors = AppColors.light,
  }) async {
    final preferences = await testPreferences();
    await pumpWidget(
      ProviderScope(
        overrides: [
          appConfigProvider.overrideWithValue(testConfig),
          sharedPreferencesProvider.overrideWithValue(preferences),
          ...overrides,
        ],
        child: MaterialApp(
          theme: AppTheme.build(colors),
          home: scaffold ? Scaffold(body: child) : child,
        ),
      ),
    );
  }

  /// Pumps [home] the way the real app is wired: light/dark themes driven by
  /// [themeControllerProvider], no theme tweening, and the reveal host.
  Future<void> pumpWithThemeSwitching(
    Widget home, {
    required SharedPreferences preferences,
  }) {
    return pumpWidget(
      ProviderScope(
        overrides: [
          appConfigProvider.overrideWithValue(testConfig),
          sharedPreferencesProvider.overrideWithValue(preferences),
        ],
        child: Consumer(
          builder: (context, ref, _) => MaterialApp(
            theme: AppTheme.light(),
            darkTheme: AppTheme.dark(),
            themeMode: ref.watch(themeControllerProvider),
            themeAnimationDuration: Duration.zero,
            builder: (context, child) => ThemeRevealHost(child: child!),
            home: home,
          ),
        ),
      ),
    );
  }
}
