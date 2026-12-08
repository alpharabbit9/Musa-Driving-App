import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';

/// Build environment. Selected at build time with
/// `--dart-define-from-file=config/<env>.json` (see apps/mobile/README.md).
enum AppEnvironment { dev, staging, prod }

/// Compile-time configuration. Contains no secrets: anything in the app binary
/// can be extracted, so credentials always stay on the server.
@immutable
class AppConfig {
  const AppConfig({
    required this.environment,
    required this.apiBaseUrl,
    required this.showDevTools,
  });

  /// Reads `--dart-define` values baked in at build time.
  factory AppConfig.fromEnvironment() {
    const envName = String.fromEnvironment('APP_ENV', defaultValue: 'dev');
    const configuredUrl = String.fromEnvironment('API_BASE_URL');
    final environment = AppEnvironment.values.firstWhere(
      (value) => value.name == envName,
      orElse: () => AppEnvironment.dev,
    );

    return AppConfig(
      environment: environment,
      apiBaseUrl: configuredUrl.isNotEmpty
          ? configuredUrl
          : _defaultLocalApiUrl(environment),
      showDevTools: environment == AppEnvironment.dev,
    );
  }

  final AppEnvironment environment;

  /// Base URL of the Express API, without a trailing slash.
  final String apiBaseUrl;

  /// Developer-only screens (component gallery). Never shown in staging/prod.
  final bool showDevTools;

  bool get isProduction => environment == AppEnvironment.prod;

  /// Local API address for emulators when no URL is configured.
  /// The Android emulator reaches the host machine at 10.0.2.2; the iOS
  /// simulator shares the host's network. Physical phones need the
  /// computer's LAN address passed via API_BASE_URL.
  static String _defaultLocalApiUrl(AppEnvironment environment) {
    if (environment != AppEnvironment.dev) {
      throw StateError(
        'API_BASE_URL must be set for ${environment.name} builds.',
      );
    }
    if (!kIsWeb && Platform.isAndroid) return 'http://10.0.2.2:3000';
    return 'http://localhost:3000';
  }
}
