import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/network/api_client.dart';
import '../../core/network/app_failure.dart';

/// Result of calling the API's `/health` endpoint.
class ApiStatus {
  const ApiStatus({required this.status, required this.requestId});

  final String status;
  final String? requestId;

  bool get isOk => status == 'ok';
}

/// Calls `GET /health` (process liveness only; it never wakes the database).
/// Throws an [AppFailure] the UI can show directly.
final apiStatusProvider = FutureProvider.autoDispose<ApiStatus>((ref) async {
  final dio = ref.watch(dioProvider);
  try {
    final response = await dio.get<Map<String, dynamic>>('/health');
    final data = response.data?['data'];
    if (data is! Map || data['status'] is! String) {
      throw const UnexpectedFailure('Unexpected /health response');
    }
    return ApiStatus(
      status: data['status'] as String,
      requestId: response.headers.value('x-request-id'),
    );
  } catch (error) {
    throw mapDioException(error);
  }
});
