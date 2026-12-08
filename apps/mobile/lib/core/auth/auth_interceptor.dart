import 'dart:async';

import 'package:dio/dio.dart';

import '../network/api_client.dart';
import '../network/app_failure.dart';
import 'auth_models.dart';
import 'session_end.dart';
import 'token_store.dart';

/// Adds the access token to every request and keeps the session alive
/// (ADR-006).
///
/// - Single-flight refresh: however many requests hit an expired token at
///   once, exactly one `POST /auth/session/refresh` runs; the others wait for
///   it and retry once with the new token. Two refreshes with one refresh
///   token would look like token theft and end the session.
/// - A `401` that is not "token expired", or a failed refresh, means the
///   session is over: tokens are cleared and [onSessionEnded] says why.
/// - Network failures never sign anyone out: the request just fails.
class AuthInterceptor extends Interceptor {
  AuthInterceptor({
    required this.tokens,
    required this.refresher,
    required this.retry,
    required this.onSessionEnded,
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  final TokenStore tokens;

  /// Calls `POST /auth/session/refresh`. Throws [DioException] on failure.
  final Future<AuthTokens> Function(String refreshToken) refresher;

  /// Sends a request again through the authenticated client.
  final Future<Response<dynamic>> Function(RequestOptions options) retry;

  final void Function(SessionEnded ended) onSessionEnded;
  final DateTime Function() _now;

  static const _retriedKey = 'auth.retried';

  /// Refresh a little early so a request never leaves with a token that
  /// expires on the way.
  static const _expiryMargin = Duration(seconds: 30);

  Future<AuthTokens>? _inFlight;

  /// Runs at most one refresh at a time; concurrent callers share it.
  Future<AuthTokens> refreshOnce() =>
      _inFlight ??= _refresh().whenComplete(() => _inFlight = null);

  Future<AuthTokens> _refresh() async {
    final current = await tokens.read();
    if (current == null) {
      throw const SessionEnded(SessionEndReason.signedOut);
    }
    try {
      final next = await refresher(current.refreshToken);
      await tokens.save(next);
      return next;
    } on DioException catch (error) {
      final failure = mapDioException(error);
      if (failure is ApiFailure &&
          (failure.statusCode == 401 || failure.statusCode == 403)) {
        await tokens.clear();
        final ended = SessionEnded.fromFailure(failure);
        onSessionEnded(ended);
        throw ended;
      }
      rethrow;
    }
  }

  @override
  Future<void> onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    try {
      var current = await tokens.read();
      if (current != null &&
          current.accessTokenExpiresAt.isBefore(_now().add(_expiryMargin))) {
        current = await refreshOnce();
      }
      if (current != null) {
        options.headers['Authorization'] = 'Bearer ${current.accessToken}';
      }
      handler.next(options);
    } on DioException catch (error) {
      handler.reject(error);
    } on SessionEnded catch (ended) {
      handler.reject(
        DioException(
          requestOptions: options,
          error:
              ended.failure ??
              const ApiFailure(
                statusCode: 401,
                code: 'SESSION_REVOKED',
                message: 'You have been signed out. Please sign in again.',
              ),
        ),
      );
    } on Object catch (error) {
      handler.reject(DioException(requestOptions: options, error: error));
    }
  }

  @override
  Future<void> onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    final failure = mapDioException(err);
    if (failure is! ApiFailure || failure.statusCode != 401) {
      handler.next(err);
      return;
    }

    final options = err.requestOptions;
    if (failure.code == 'TOKEN_EXPIRED' && options.extra[_retriedKey] != true) {
      try {
        final next = await refreshOnce();
        options.extra[_retriedKey] = true;
        options.headers['Authorization'] = 'Bearer ${next.accessToken}';
        handler.resolve(await retry(options));
      } on DioException catch (retryError) {
        handler.next(retryError);
      } on SessionEnded {
        handler.next(err);
      }
      return;
    }

    // Revoked, expired, invalid or missing: this session is over.
    await tokens.clear();
    onSessionEnded(SessionEnded.fromFailure(failure));
    handler.next(err);
  }
}
