import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config/app_config.dart';
import 'app_failure.dart';

/// App configuration, overridden in `main.dart` with real build values.
final appConfigProvider = Provider<AppConfig>(
  (ref) => throw UnimplementedError('appConfigProvider must be overridden'),
);

/// Shared Dio instance for the Express API.
final dioProvider = Provider<Dio>((ref) {
  final config = ref.watch(appConfigProvider);
  final dio = createDio(config);
  ref.onDispose(dio.close);
  return dio;
});

/// Builds an HTTP client without credentials. Signed-in calls use
/// `authedDioProvider` (core/auth/auth_api.dart), which adds the token and
/// the single-flight refresh.
Dio createDio(AppConfig config) {
  final dio = Dio(
    BaseOptions(
      baseUrl: config.apiBaseUrl,
      connectTimeout: const Duration(seconds: 10),
      receiveTimeout: const Duration(seconds: 20),
      sendTimeout: const Duration(seconds: 20),
      contentType: Headers.jsonContentType,
      responseType: ResponseType.json,
    ),
  );

  if (!config.isProduction && kDebugMode) {
    dio.interceptors.add(_SafeLogInterceptor());
  }
  return dio;
}

/// Turns any error thrown by Dio into an [AppFailure].
AppFailure mapDioException(Object error) {
  if (error is AppFailure) return error;
  if (error is! DioException) return UnexpectedFailure(error);
  // An interceptor already decided what went wrong (e.g. the session ended).
  final cause = error.error;
  if (cause is AppFailure) return cause;

  switch (error.type) {
    case DioExceptionType.connectionTimeout:
    case DioExceptionType.sendTimeout:
    case DioExceptionType.receiveTimeout:
    case DioExceptionType.transformTimeout:
      return const TimeoutFailure();
    case DioExceptionType.connectionError:
      return const NetworkFailure();
    case DioExceptionType.badResponse:
      return _apiFailureFrom(error.response);
    case DioExceptionType.badCertificate:
    case DioExceptionType.cancel:
    case DioExceptionType.unknown:
      return UnexpectedFailure(error.error ?? error.type);
  }
}

ApiFailure _apiFailureFrom(Response<dynamic>? response) {
  final status = response?.statusCode ?? 0;
  final body = response?.data;
  if (body is Map && body['error'] is Map) {
    final error = body['error'] as Map;
    return ApiFailure(
      statusCode: status,
      code: error['code'] as String? ?? 'UNKNOWN',
      message: error['message'] as String? ?? 'Something went wrong.',
      requestId: error['requestId'] as String?,
      details: error['details'],
    );
  }
  return ApiFailure(
    statusCode: status,
    code: 'UNKNOWN',
    message: 'Something went wrong. Please try again.',
    requestId: response?.headers.value('x-request-id'),
  );
}

/// Logs method, path, status and request id only. Never bodies or headers,
/// which can contain phone numbers, OTPs and tokens.
class _SafeLogInterceptor extends Interceptor {
  @override
  void onResponse(
    Response<dynamic> response,
    ResponseInterceptorHandler handler,
  ) {
    debugPrint(
      '[api] ${response.requestOptions.method} ${response.requestOptions.path} '
      '→ ${response.statusCode} (${response.headers.value('x-request-id')})',
    );
    handler.next(response);
  }

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    debugPrint(
      '[api] ${err.requestOptions.method} ${err.requestOptions.path} '
      '→ ${err.response?.statusCode ?? err.type.name}',
    );
    handler.next(err);
  }
}
