import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/network/api_client.dart';
import 'package:musa_theory/core/network/app_failure.dart';

void main() {
  final request = RequestOptions(path: '/x');

  DioException withType(DioExceptionType type) =>
      DioException(requestOptions: request, type: type);

  group('mapDioException', () {
    test('timeouts map to TimeoutFailure', () {
      for (final type in [
        DioExceptionType.connectionTimeout,
        DioExceptionType.sendTimeout,
        DioExceptionType.receiveTimeout,
        DioExceptionType.transformTimeout,
      ]) {
        expect(mapDioException(withType(type)), isA<TimeoutFailure>());
      }
    });

    test('connection errors map to NetworkFailure', () {
      expect(
        mapDioException(withType(DioExceptionType.connectionError)),
        isA<NetworkFailure>(),
      );
    });

    test('the API error envelope maps to ApiFailure', () {
      final failure = mapDioException(
        DioException(
          requestOptions: request,
          type: DioExceptionType.badResponse,
          response: Response(
            requestOptions: request,
            statusCode: 409,
            data: {
              'error': {
                'code': 'ACTIVE_SESSION_EXISTS',
                'message': 'You are signed in on another device.',
                'requestId': 'req_1',
              },
            },
          ),
        ),
      );
      expect(failure, isA<ApiFailure>());
      final api = failure as ApiFailure;
      expect(api.statusCode, 409);
      expect(api.code, 'ACTIVE_SESSION_EXISTS');
      expect(api.requestId, 'req_1');
      expect(api.userMessage, 'You are signed in on another device.');
    });

    test('a non-envelope error body still gives a safe message', () {
      final failure = mapDioException(
        DioException(
          requestOptions: request,
          type: DioExceptionType.badResponse,
          response: Response(
            requestOptions: request,
            statusCode: 502,
            data: '<html>',
          ),
        ),
      );
      expect((failure as ApiFailure).code, 'UNKNOWN');
      expect(failure.userMessage, contains('try again'));
    });

    test(
      'non-Dio errors map to UnexpectedFailure, AppFailures pass through',
      () {
        expect(mapDioException(StateError('x')), isA<UnexpectedFailure>());
        const network = NetworkFailure();
        expect(identical(mapDioException(network), network), isTrue);
      },
    );
  });
}
