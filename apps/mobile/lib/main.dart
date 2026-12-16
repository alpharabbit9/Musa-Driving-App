import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app.dart';
import 'core/config/app_config.dart';
import 'core/monitoring/error_reporting.dart';
import 'core/network/api_client.dart';
import 'core/push/firebase_push_messaging.dart';
import 'core/push/push_messaging.dart';
import 'core/theme/system_ui.dart';
import 'core/theme/theme_controller.dart';
import 'core/utils/uk_time.dart';
import 'features/auth/splash_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Draw under transparent system bars (native status-bar integration).
  await AppSystemUi.enableEdgeToEdge();
  // Sora (the sign-in typeface) is bundled; its licence shows in the
  // licences page with the packages'.
  LicenseRegistry.addLicense(() async* {
    final text = await rootBundle.loadString('assets/fonts/OFL.txt');
    yield LicenseEntryWithLineBreaks(const ['Sora'], text);
  });
  Intl.defaultLocale = UkTime.locale;
  await UkTime.initialise();
  // Loaded before the first frame so the saved theme applies immediately.
  final preferences = await SharedPreferences.getInstance();
  // Null without the Firebase settings (see README): the app then runs
  // without push, and notifications still show in the app.
  final push = await FirebasePushMessaging.start();

  // Sentry only with a SENTRY_DSN in the build config; scrubbed either way.
  await ErrorReporting.run(() {
    // Keep the native launch screen up until the splash artwork is decoded,
    // so the splash appears whole (see SplashGate).
    SplashGate.hold();
    runApp(
      ProviderScope(
        overrides: [
          appConfigProvider.overrideWithValue(AppConfig.fromEnvironment()),
          sharedPreferencesProvider.overrideWithValue(preferences),
          if (push != null) pushMessagingProvider.overrideWithValue(push),
        ],
        child: const MusaApp(),
      ),
    );
  });
}
