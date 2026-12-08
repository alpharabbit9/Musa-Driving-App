import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Device preferences, loaded in `main.dart` before the first frame and
/// injected by overriding this provider.
final sharedPreferencesProvider = Provider<SharedPreferences>(
  (ref) =>
      throw UnimplementedError('sharedPreferencesProvider must be overridden'),
);

/// Light / Dark / System, saved on the device (not the server).
/// Default on first launch: System (plan.md §2.6, confirmed).
///
/// Read synchronously from preferences that were loaded before `runApp`,
/// so the app never flashes the wrong theme on launch.
class ThemeController extends Notifier<ThemeMode> {
  static const storageKey = 'appearance.themeMode';

  @override
  ThemeMode build() {
    final saved = ref.watch(sharedPreferencesProvider).getString(storageKey);
    return ThemeMode.values.firstWhere(
      (mode) => mode.name == saved,
      orElse: () => ThemeMode.system,
    );
  }

  /// Applies [mode] immediately and saves it. Use [ThemeRevealHost.switchTheme]
  /// from UI so a visible change plays the circular reveal.
  Future<void> setMode(ThemeMode mode) async {
    if (state == mode) return;
    state = mode;
    await ref.read(sharedPreferencesProvider).setString(storageKey, mode.name);
  }
}

final themeControllerProvider = NotifierProvider<ThemeController, ThemeMode>(
  ThemeController.new,
);

/// The brightness [mode] produces, given the phone's own setting.
Brightness resolveBrightness(ThemeMode mode, Brightness platform) =>
    switch (mode) {
      ThemeMode.system => platform,
      ThemeMode.light => Brightness.light,
      ThemeMode.dark => Brightness.dark,
    };
