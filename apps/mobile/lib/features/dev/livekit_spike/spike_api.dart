import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_api.dart';
import '../../../core/network/paged.dart';

/// What the API hands out for the Phase 9 spike room.
class SpikeConnection {
  const SpikeConnection({
    required this.url,
    required this.token,
    required this.room,
    required this.identity,
    required this.isHost,
  });

  factory SpikeConnection.fromJson(Map<String, dynamic> json) =>
      SpikeConnection(
        url: json['url'] as String,
        token: json['token'] as String,
        room: json['room'] as String,
        identity: json['identity'] as String,
        isHost: json['role'] == 'host',
      );

  final String url;
  final String token;
  final String room;
  final String identity;

  /// Decided by the server from the account's roles. Hosts may share their
  /// screen; students may not.
  final bool isHost;
}

/// `POST /api/v1/dev/livekit/token` (Phase 9 spike; the route exists only
/// where the API has LIVEKIT_SPIKE_ENABLED on). Throwaway: Phase 10 replaces it
/// with the meeting join.
class SpikeApi with EnvelopeCalls {
  SpikeApi(this.dio);

  @override
  final Dio dio;

  Future<SpikeConnection> connection() async => SpikeConnection.fromJson(
    await callData((dio) => dio.post('/api/v1/dev/livekit/token')),
  );
}

final spikeApiProvider = Provider<SpikeApi>(
  (ref) => SpikeApi(ref.watch(authedDioProvider)),
);
