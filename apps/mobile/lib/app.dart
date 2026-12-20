import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/push/push_banner.dart';
import 'core/push/push_coordinator.dart';
import 'core/router/app_router.dart';
import 'core/theme/app_backdrop.dart';
import 'core/theme/app_theme.dart';
import 'core/theme/theme_controller.dart';
import 'core/theme/theme_reveal.dart';

class MusaApp extends ConsumerWidget {
  const MusaApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Registers this phone for pushes and handles them (Phase 7).
    final pushes = ref.watch(pushCoordinatorProvider);
    return MaterialApp.router(
      title: 'Musa Driving Theory Training Center',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(),
      darkTheme: AppTheme.dark(),
      themeMode: ref.watch(themeControllerProvider),
      // No colour tweening between themes: the circular reveal is the
      // transition, and tweening every colour at once smears (better-ui).
      themeAnimationDuration: Duration.zero,
      // UK English: dd/MM/yyyy dates, Monday-first calendars.
      locale: const Locale('en', 'GB'),
      supportedLocales: const [Locale('en', 'GB')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      routerConfig: ref.watch(appRouterProvider),
      // The background artwork sits under every page (pages are
      // transparent), inside the reveal host so a theme switch captures it.
      // A push that arrives while the app is open slides in over them.
      builder: (context, child) => ThemeRevealHost(
        child: PushBannerHost(
          onOpen: pushes.open,
          child: AppBackdrop(child: child!),
        ),
      ),
    );
  }
}
