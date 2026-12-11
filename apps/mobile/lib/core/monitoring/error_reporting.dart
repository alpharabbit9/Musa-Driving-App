import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:sentry_flutter/sentry_flutter.dart';

/// Crash and error reporting (plan.md Phase 8: Sentry for Flutter, data
/// scrubbed). On only when the build has a `SENTRY_DSN` (config/*.json).
///
/// Nothing personal is sent: no user details, screenshots, view hierarchy or
/// network bodies; phone numbers and codes are masked in every message; no
/// performance tracing.
abstract final class ErrorReporting {
  static const _dsn = String.fromEnvironment('SENTRY_DSN');
  static const _environment = String.fromEnvironment(
    'APP_ENV',
    defaultValue: 'dev',
  );

  static bool get enabled => _dsn.isNotEmpty;

  /// Starts Sentry around [appRunner], or just runs it without a DSN.
  static Future<void> run(FutureOr<void> Function() appRunner) async {
    if (!enabled) {
      await appRunner();
      return;
    }
    await SentryFlutter.init((options) {
      options
        ..dsn = _dsn
        ..environment = _environment
        ..sendDefaultPii = false
        ..attachScreenshot = false
        ..attachViewHierarchy = false
        ..tracesSampleRate = 0
        ..enableAutoPerformanceTracing = false
        ..maxBreadcrumbs = 30
        ..beforeSend = scrubEvent
        ..beforeBreadcrumb = scrubBreadcrumb;
    }, appRunner: appRunner);
  }
}

final _phone = RegExp(r'\+?\d[\d\s-]{8,16}\d');
final _code = RegExp(r'\b[A-Z0-9]{4}-[A-Z0-9]{4}\b|\b\d{6}\b');

/// Masks phone numbers and sign-in or join codes in free text.
@visibleForTesting
String scrubText(String text) =>
    text.replaceAll(_phone, '[number]').replaceAll(_code, '[code]');

@visibleForTesting
SentryEvent? scrubEvent(SentryEvent event, Hint hint) {
  event.user = null;
  event.request = null;
  final message = event.message;
  if (message != null) {
    event.message = SentryMessage(scrubText(message.formatted));
  }
  for (final exception in event.exceptions ?? const <SentryException>[]) {
    final value = exception.value;
    if (value != null) exception.value = scrubText(value);
  }
  return event;
}

@visibleForTesting
Breadcrumb? scrubBreadcrumb(Breadcrumb? crumb, Hint hint) {
  if (crumb == null) return null;
  // Console output and HTTP details can hold numbers or tokens.
  if (crumb.category == 'console' || crumb.type == 'http') return null;
  final message = crumb.message;
  if (message != null) crumb.message = scrubText(message);
  crumb.data = null;
  return crumb;
}
