import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../network/api_client.dart';
import '../network/app_failure.dart';
import 'auth_controller.dart';
import 'auth_interceptor.dart';
import 'auth_models.dart';
import 'token_store.dart';

/// Calls to `/api/v1/auth` and `/api/v1/users/me`. Every method throws an
/// [AppFailure] the UI can show; none of them logs request or response
/// bodies (phone numbers, codes and tokens).
class AuthApi {
  AuthApi({required Dio publicDio, required Dio authedDio})
    : _public = publicDio,
      _authed = authedDio;

  final Dio _public;
  final Dio _authed;

  static const _base = '/api/v1';

  Future<OtpChallenge> requestCode(String phone) async {
    final requestedAt = DateTime.now();
    final data = await _call(
      () => _public.post<Map<String, dynamic>>(
        '$_base/auth/otp/request',
        data: {'phone': phone},
      ),
    );
    return OtpChallenge.fromJson(data, requestedAt: requestedAt);
  }

  Future<SignInResult> verifyCode({
    required String challengeId,
    required String code,
    required DeviceDetails device,
  }) async {
    final data = await _call(
      () => _public.post<Map<String, dynamic>>(
        '$_base/auth/otp/verify',
        data: {
          'challengeId': challengeId,
          'code': code,
          'device': device.toJson(),
        },
      ),
    );
    return SignInResult.fromJson(data);
  }

  Future<Me> me() async => Me.fromJson(
    await _call(() => _authed.get<Map<String, dynamic>>('$_base/auth/me')),
  );

  Future<void> logout() async {
    try {
      await _authed.post<void>('$_base/auth/logout');
    } catch (error) {
      throw mapDioException(error);
    }
  }

  /// Deletes the signed-in account and its personal data for good.
  Future<void> deleteAccount() async {
    try {
      await _authed.delete<void>('$_base/auth/me');
    } catch (error) {
      throw mapDioException(error);
    }
  }

  Future<RegistrationStatus> registrationStatus() async =>
      RegistrationStatus.fromJson(
        await _call(
          () => _authed.get<Map<String, dynamic>>(
            '$_base/auth/registration-status',
          ),
        ),
      );

  Future<RegistrationStatus> submitName(String name) async =>
      RegistrationStatus.fromJson(
        await _call(
          () => _authed.patch<Map<String, dynamic>>(
            '$_base/auth/registration',
            data: {'name': name},
          ),
        ),
      );

  Future<Profile> updateName(String name) async => Profile.fromJson(
    await _call(
      () => _authed.patch<Map<String, dynamic>>(
        '$_base/users/me',
        data: {'name': name},
      ),
    ),
  );

  /// Development builds only: the newest code texted to [phoneE164], read
  /// from the API's dev mailbox (`GET /api/v1/dev/sms`, absent in production).
  Future<String?> devLatestCode(String phoneE164) async {
    try {
      final response = await _public.get<Map<String, dynamic>>(
        '$_base/dev/sms',
      );
      final messages = response.data?['data'];
      if (messages is! List) return null;
      for (final message in messages) {
        if (message is Map && message['to'] == phoneE164) {
          final match = RegExp(r'\b(\d{6})\b')
              .firstMatch(message['body'] as String? ?? '');
          return match?.group(1);
        }
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  /// Returns the envelope's `data` object.
  Future<Map<String, dynamic>> _call(
    Future<Response<Map<String, dynamic>>> Function() send,
  ) async {
    try {
      final response = await send();
      final data = response.data?['data'];
      if (data is Map<String, dynamic>) return data;
      throw const UnexpectedFailure('Response without a data object');
    } catch (error) {
      throw mapDioException(error);
    }
  }
}

/// `POST /auth/session/refresh` on a client without the auth interceptor
/// (no recursion). Throws [DioException] so the interceptor can tell a
/// network failure from an ended session.
Future<AuthTokens> refreshTokens(Dio publicDio, String refreshToken) async {
  final response = await publicDio.post<Map<String, dynamic>>(
    '/api/v1/auth/session/refresh',
    data: {'refreshToken': refreshToken},
  );
  final data = response.data?['data'];
  if (data is! Map<String, dynamic>) {
    throw DioException(
      requestOptions: response.requestOptions,
      error: const UnexpectedFailure('Refresh response without data'),
    );
  }
  return AuthTokens.fromJson(data);
}

/// Client for signed-in calls: token on every request, single-flight refresh,
/// and session-ended handling routed to the [AuthController].
final authedDioProvider = Provider<Dio>((ref) {
  final config = ref.watch(appConfigProvider);
  final publicDio = ref.watch(dioProvider);
  final dio = createDio(config);
  dio.interceptors.insert(
    0,
    AuthInterceptor(
      tokens: ref.watch(tokenStoreProvider),
      refresher: (refreshToken) => refreshTokens(publicDio, refreshToken),
      retry: dio.fetch,
      onSessionEnded: (ended) =>
          ref.read(authControllerProvider.notifier).sessionEnded(ended),
    ),
  );
  ref.onDispose(dio.close);
  return dio;
});

final authApiProvider = Provider<AuthApi>(
  (ref) => AuthApi(
    publicDio: ref.watch(dioProvider),
    authedDio: ref.watch(authedDioProvider),
  ),
);
