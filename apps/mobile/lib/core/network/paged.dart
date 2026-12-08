import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import 'api_client.dart';
import 'app_failure.dart';

/// One page of a list endpoint:
/// `{ data: [...], meta: { page, pageSize, total, totalPages } }`.
@immutable
class Paged<T> {
  const Paged({
    required this.items,
    required this.page,
    required this.pageSize,
    required this.total,
    required this.totalPages,
  });

  factory Paged.fromEnvelope(
    Map<String, dynamic> body,
    T Function(Map<String, dynamic> json) parse,
  ) {
    final data = body['data'];
    final meta = body['meta'];
    if (data is! List || meta is! Map) {
      throw const UnexpectedFailure('Response without a data list');
    }
    return Paged(
      items: [for (final item in data) parse(item as Map<String, dynamic>)],
      page: (meta['page'] as num?)?.toInt() ?? 1,
      pageSize: (meta['pageSize'] as num?)?.toInt() ?? data.length,
      total: (meta['total'] as num?)?.toInt() ?? data.length,
      totalPages: (meta['totalPages'] as num?)?.toInt() ?? 1,
    );
  }

  final List<T> items;
  final int page;
  final int pageSize;
  final int total;
  final int totalPages;

  bool get hasMore => page < totalPages;
}

/// Shared request helpers for feature APIs on the signed-in client. Every
/// method throws an [AppFailure]; none logs request or response bodies.
mixin EnvelopeCalls {
  Dio get dio;

  /// The envelope's `data` object.
  Future<Map<String, dynamic>> callData(
    Future<Response<dynamic>> Function(Dio dio) send,
  ) async {
    try {
      final response = await send(dio);
      final body = response.data;
      final data = body is Map ? body['data'] : null;
      if (data is Map<String, dynamic>) return data;
      throw const UnexpectedFailure('Response without a data object');
    } catch (error) {
      throw mapDioException(error);
    }
  }

  /// A paged list.
  Future<Paged<T>> callPage<T>(
    String path,
    Map<String, Object?> query,
    T Function(Map<String, dynamic> json) parse,
  ) async {
    try {
      final response = await dio.get<Map<String, dynamic>>(
        path,
        queryParameters: {
          for (final entry in query.entries)
            if (entry.value != null && entry.value != '')
              entry.key: entry.value,
        },
      );
      final body = response.data;
      if (body == null) throw const UnexpectedFailure('Empty response');
      return Paged.fromEnvelope(body, parse);
    } catch (error) {
      throw mapDioException(error);
    }
  }

  /// A list returned in full, without paging (`{ data: [...] }`).
  Future<List<T>> callDataList<T>(
    String path,
    T Function(Map<String, dynamic> json) parse,
  ) async {
    try {
      final response = await dio.get<dynamic>(path);
      final body = response.data;
      final data = body is Map ? body['data'] : null;
      if (data is! List) {
        throw const UnexpectedFailure('Response without a data list');
      }
      return [for (final item in data) parse(item as Map<String, dynamic>)];
    } catch (error) {
      throw mapDioException(error);
    }
  }
}
