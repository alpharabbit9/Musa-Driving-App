import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_interceptor.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/auth/session_end.dart';
import 'package:musa_theory/core/auth/token_store.dart';
import 'package:musa_theory/core/network/api_client.dart';
import 'package:musa_theory/core/network/app_failure.dart';

import '../helpers/fake_auth.dart';

/// Answers requests from a script instead of the network.
class _ScriptedAdapter implements HttpClientAdapter {
  _ScriptedAdapter(this.handler);

  final Future<ResponseBody> Function(RequestOptions options) handler;
  final seenAuthHeaders = <String?>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) {
    seenAuthHeaders.add(options.headers['Authorization'] as String?);
    return handler(options);
  }

  @override
  void close({bool force = false}) {}
}

ResponseBody _json(int status, Object body) => ResponseBody.fromString(
  jsonEncode(body),
  status,
  headers: {
    Headers.contentTypeHeader: [Headers.jsonContentType],
  },
);

ResponseBody _ok() => _json(200, {
  'data': {'ok': true},
});

ResponseBody _error(int status, String code, [Object? details]) =>
    _json(status, {
      'error': {
        'code': code,
        'message': 'Server says $code',
        'details': details,
        'requestId': 'req_1',
      },
    });

DioException _refreshRefused(String code, [Object? details]) {
  final request = RequestOptions(path: '/api/v1/auth/session/refresh');
  return DioException(
    requestOptions: request,
    type: DioExceptionType.badResponse,
    response: Response(
      requestOptions: request,
      statusCode: 401,
      data: {
        'error': {'code': code, 'message': 'No', 'details': details},
      },
    ),
  );
}

void main() {
  late FakeSecureStore store;
  late TokenStore tokenStore;
  late List<SessionEnded> ended;
  late int refreshCalls;

  setUp(() {
    store = FakeSecureStore();
    tokenStore = TokenStore(store);
    ended = [];
    refreshCalls = 0;
  });

  ({Dio dio, _ScriptedAdapter adapter}) client({
    required Future<ResponseBody> Function(RequestOptions) server,
    required Future<AuthTokens> Function(String refreshToken) refresher,
  }) {
    final adapter = _ScriptedAdapter(server);
    final dio = Dio(BaseOptions(baseUrl: 'http://api.test'))
      ..httpClientAdapter = adapter;
    dio.interceptors.add(
      AuthInterceptor(
        tokens: tokenStore,
        refresher: (token) {
          refreshCalls++;
          return refresher(token);
        },
        retry: dio.fetch,
        onSessionEnded: ended.add,
      ),
    );
    return (dio: dio, adapter: adapter);
  }

  test('sends the stored access token', () async {
    store.seedTokens();
    final c = client(
      server: (_) async => _ok(),
      refresher: (_) async => tokens(),
    );
    await c.dio.get<dynamic>('/x');
    expect(c.adapter.seenAuthHeaders, ['Bearer access-1']);
    expect(refreshCalls, 0);
  });

  test('many requests with an expired token share one refresh', () async {
    store.seedTokens(
      accessExpiresAt: DateTime.now().subtract(const Duration(minutes: 1)),
    );
    final gate = Completer<AuthTokens>();
    final c = client(
      server: (_) async => _ok(),
      refresher: (token) {
        expect(token, 'refresh-1');
        return gate.future;
      },
    );

    final requests = [for (var i = 0; i < 5; i++) c.dio.get<dynamic>('/x')];
    await Future<void>.delayed(Duration.zero);
    gate.complete(tokens());
    await Future.wait(requests);

    expect(refreshCalls, 1);
    expect(c.adapter.seenAuthHeaders, everyElement('Bearer access-2'));
    expect(store.values['auth.refresh_token'], 'refresh-2');
  });

  test('TOKEN_EXPIRED → refresh once and retry with the new token', () async {
    store.seedTokens();
    final c = client(
      server: (options) async =>
          options.headers['Authorization'] == 'Bearer access-1'
          ? _error(401, 'TOKEN_EXPIRED')
          : _ok(),
      refresher: (_) async => tokens(),
    );
    final response = await c.dio.get<Map<String, dynamic>>('/x');
    expect(response.statusCode, 200);
    expect(refreshCalls, 1);
    expect(c.adapter.seenAuthHeaders, ['Bearer access-1', 'Bearer access-2']);
    expect(ended, isEmpty);
  });

  test('a refused refresh ends the session and says why', () async {
    store.seedTokens(
      accessExpiresAt: DateTime.now().subtract(const Duration(minutes: 1)),
    );
    final c = client(
      server: (_) async => _ok(),
      refresher: (_) async => throw _refreshRefused('SESSION_REVOKED', {
        'reason': 'REFRESH_TOKEN_REUSE',
      }),
    );

    final error = await c.dio
        .get<dynamic>('/x')
        .then<Object?>((_) => null, onError: (Object e) => e);
    expect(mapDioException(error!), isA<ApiFailure>());
    expect(ended.single.reason, SessionEndReason.security);
    expect(store.hasTokens, isFalse);
    // The request never left with a dead token.
    expect(c.adapter.seenAuthHeaders, isEmpty);
  });

  test(
    'offline during refresh → the request fails, the session stays',
    () async {
      store.seedTokens(
        accessExpiresAt: DateTime.now().subtract(const Duration(minutes: 1)),
      );
      final c = client(
        server: (_) async => _ok(),
        refresher: (_) async => throw DioException(
          requestOptions: RequestOptions(path: '/refresh'),
          type: DioExceptionType.connectionError,
        ),
      );

      final error = await c.dio
          .get<dynamic>('/x')
          .then<Object?>((_) => null, onError: (Object e) => e);
      expect(mapDioException(error!), isA<NetworkFailure>());
      expect(ended, isEmpty);
      expect(store.hasTokens, isTrue);
    },
  );

  test('a revoked session (not expiry) ends it without a refresh', () async {
    store.seedTokens();
    final c = client(
      server: (_) async =>
          _error(401, 'SESSION_REVOKED', {'reason': 'ADMIN_REVOKED'}),
      refresher: (_) async => tokens(),
    );

    final error = await c.dio
        .get<dynamic>('/x')
        .then<Object?>((_) => null, onError: (Object e) => e);
    final failure = mapDioException(error!) as ApiFailure;
    expect(failure.code, 'SESSION_REVOKED');
    expect(refreshCalls, 0);
    expect(ended.single.reason, SessionEndReason.revokedByAdmin);
    expect(store.hasTokens, isFalse);
  });

  test('other errors pass through untouched', () async {
    store.seedTokens();
    final c = client(
      server: (_) async => _error(403, 'FORBIDDEN'),
      refresher: (_) async => tokens(),
    );
    final error = await c.dio
        .get<dynamic>('/x')
        .then<Object?>((_) => null, onError: (Object e) => e);
    expect((mapDioException(error!) as ApiFailure).code, 'FORBIDDEN');
    expect(ended, isEmpty);
    expect(store.hasTokens, isTrue);
  });
}
