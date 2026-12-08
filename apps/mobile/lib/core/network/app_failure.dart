import 'package:flutter/foundation.dart';

/// A failure the UI can show to the user. Every network or API error is
/// mapped to one of these, so screens never deal with raw exceptions.
@immutable
sealed class AppFailure implements Exception {
  const AppFailure();

  /// Short, plain-English message safe to show to students and instructors.
  String get userMessage;
}

/// The phone has no connection, or the server could not be reached.
final class NetworkFailure extends AppFailure {
  const NetworkFailure();

  @override
  String get userMessage =>
      "You're offline or the server can't be reached. Check your connection and try again.";
}

/// The request took too long.
final class TimeoutFailure extends AppFailure {
  const TimeoutFailure();

  @override
  String get userMessage =>
      'This is taking longer than expected. Please try again.';
}

/// The API answered with an error envelope
/// `{ error: { code, message, details, requestId } }`.
final class ApiFailure extends AppFailure {
  const ApiFailure({
    required this.statusCode,
    required this.code,
    required this.message,
    this.requestId,
    this.details,
  });

  final int statusCode;

  /// Stable machine-readable code, e.g. `ACTIVE_SESSION_EXISTS`.
  /// Branch on this, never on [message].
  final String code;
  final String message;

  /// Quote this when reporting a problem; it links to the server logs.
  final String? requestId;
  final Object? details;

  @override
  String get userMessage => message;

  @override
  String toString() => 'ApiFailure($statusCode, $code, requestId: $requestId)';
}

/// Anything unexpected (malformed response, bug).
final class UnexpectedFailure extends AppFailure {
  const UnexpectedFailure([this.cause]);

  final Object? cause;

  @override
  String get userMessage => 'Something went wrong. Please try again.';

  @override
  String toString() => 'UnexpectedFailure($cause)';
}
