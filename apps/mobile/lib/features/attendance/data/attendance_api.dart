import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_api.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/app_failure.dart';
import '../../../core/network/data_version.dart';
import '../../../core/network/paged.dart';
import 'attendance_models.dart';

/// Attendance calls (plan.md Phase 11). The API decides which classes and
/// students the signed-in person may see.
class AttendanceApi with EnvelopeCalls {
  AttendanceApi(this.dio);

  @override
  final Dio dio;

  static const pageSize = 20;

  /// Live and finished classes with their totals, newest first (hosts).
  Future<Paged<AttendanceMeeting>> meetings({
    bool needsReview = false,
    String query = '',
    int page = 1,
  }) => callPage('/api/v1/attendance/meetings', {
    if (needsReview) 'needsReview': 'true',
    'q': query,
    'page': page,
    'pageSize': pageSize,
  }, AttendanceMeeting.fromJson);

  Future<ClassAttendance> forMeeting(String meetingId) async =>
      ClassAttendance.fromJson(
        await callData(
          (dio) => dio.get('/api/v1/meetings/$meetingId/attendance'),
        ),
      );

  Future<PersonAttendance> forPerson(String meetingId, String userId) async =>
      PersonAttendance.fromJson(
        await callData(
          (dio) => dio.get('/api/v1/meetings/$meetingId/attendance/$userId'),
        ),
      );

  /// A student's finished classes, newest first. [userId] null: my own.
  Future<AttendanceHistory> history({String? userId, int page = 1}) async {
    try {
      final response = await dio.get<Map<String, dynamic>>(
        userId == null
            ? '/api/v1/users/me/attendance'
            : '/api/v1/attendance/students/$userId',
        queryParameters: {'page': page, 'pageSize': pageSize},
      );
      final body = response.data;
      if (body == null) throw const UnexpectedFailure('Empty response');
      return AttendanceHistory.fromEnvelope(body);
    } catch (error) {
      throw mapDioException(error);
    }
  }

  // Corrections (admins). The same joined and left time means "don't count
  // this time".

  Future<PersonAttendance> correct(
    String intervalId, {
    required DateTime joinedAt,
    required DateTime leftAt,
    required String reason,
  }) async => PersonAttendance.fromJson(
    await callData(
      (dio) => dio.post(
        '/api/v1/admin/attendance/$intervalId/correction',
        data: {
          'joinedAt': joinedAt.toUtc().toIso8601String(),
          'leftAt': leftAt.toUtc().toIso8601String(),
          'reason': reason,
        },
      ),
    ),
  );

  Future<PersonAttendance> add(
    String meetingId,
    String userId, {
    required DateTime joinedAt,
    required DateTime leftAt,
    required String reason,
  }) async => PersonAttendance.fromJson(
    await callData(
      (dio) => dio.post(
        '/api/v1/admin/attendance',
        data: {
          'meetingId': meetingId,
          'userId': userId,
          'joinedAt': joinedAt.toUtc().toIso8601String(),
          'leftAt': leftAt.toUtc().toIso8601String(),
          'reason': reason,
        },
      ),
    ),
  );
}

final attendanceApiProvider = Provider<AttendanceApi>(
  (ref) => AttendanceApi(ref.watch(authedDioProvider)),
);

final classAttendanceProvider = FutureProvider.autoDispose
    .family<ClassAttendance, String>((ref, meetingId) {
      ref.watch(dataVersionProvider);
      return ref.watch(attendanceApiProvider).forMeeting(meetingId);
    });

final personAttendanceProvider = FutureProvider.autoDispose
    .family<PersonAttendance, ({String meetingId, String userId})>((ref, key) {
      ref.watch(dataVersionProvider);
      return ref
          .watch(attendanceApiProvider)
          .forPerson(key.meetingId, key.userId);
    });
