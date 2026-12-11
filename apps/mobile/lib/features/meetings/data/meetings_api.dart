import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

import '../../../core/auth/auth_api.dart';
import '../../../core/network/data_version.dart';
import '../../../core/network/paged.dart';
import 'meetings_models.dart';

/// Calls to `/api/v1/meetings` (plan.md Phase 6). The API scopes every read
/// to the caller's groups and re-checks every change.
class MeetingsApi with EnvelopeCalls {
  MeetingsApi(this.dio);

  @override
  final Dio dio;

  static const _path = '/api/v1/meetings';
  static const pageSize = 20;

  Future<Paged<MeetingSummary>> meetings({
    MeetingWhen when = MeetingWhen.upcoming,
    DateTime? from,
    DateTime? to,
    String? groupId,
    int page = 1,
    int size = pageSize,
  }) => callPage(_path, {
    'when': when.wire,
    'from': from?.toUtc().toIso8601String(),
    'to': to?.toUtc().toIso8601String(),
    'groupId': groupId,
    'page': page,
    'pageSize': size,
  }, MeetingSummary.fromJson);

  Future<MeetingDetail> meeting(String meetingId) async =>
      MeetingDetail.fromJson(
        await callData((dio) => dio.get('$_path/$meetingId')),
      );

  Future<CreatedMeeting> create(MeetingDraft draft) async =>
      CreatedMeeting.fromJson(
        await callData((dio) => dio.post(_path, data: draft.toCreateJson())),
      );

  /// Only the fields that changed.
  Future<MeetingDetail> update(
    String meetingId,
    Map<String, Object?> changes,
  ) async => MeetingDetail.fromJson(
    await callData((dio) => dio.patch('$_path/$meetingId', data: changes)),
  );

  Future<MeetingDetail> start(String meetingId) async => MeetingDetail.fromJson(
    await callData((dio) => dio.post('$_path/$meetingId/start')),
  );

  Future<MeetingDetail> end(String meetingId) async => MeetingDetail.fromJson(
    await callData((dio) => dio.post('$_path/$meetingId/end')),
  );

  Future<MeetingDetail> cancel(String meetingId, {String? reason}) async =>
      MeetingDetail.fromJson(
        await callData(
          (dio) =>
              dio.post('$_path/$meetingId/cancel', data: {'reason': ?reason}),
        ),
      );

  Future<IssuedJoinCode> rotateJoinCode(String meetingId) async =>
      IssuedJoinCode.fromJson(
        await callData((dio) => dio.post('$_path/$meetingId/join-codes')),
      );

  /// Admins only. Returns whether a code was active.
  Future<bool> revokeJoinCode(String meetingId) async {
    final data = await callData(
      (dio) => dio.post('$_path/$meetingId/join-codes/revoke'),
    );
    return data['changed'] as bool? ?? false;
  }

  /// Checks every access rule; a refusal comes back with a reason.
  Future<JoinEligibility> checkJoin(String meetingId, {String? code}) async =>
      JoinEligibility.fromJson(
        await callData(
          (dio) => dio.post('$_path/$meetingId/join', data: {'code': ?code}),
        ),
      );
}

final meetingsApiProvider = Provider<MeetingsApi>(
  (ref) => MeetingsApi(ref.watch(authedDioProvider)),
);

/// One class, as the signed-in person may see it.
final meetingProvider = FutureProvider.autoDispose
    .family<MeetingDetail, String>((ref, meetingId) {
      ref.watch(dataVersionProvider);
      return ref.watch(meetingsApiProvider).meeting(meetingId);
    });

/// The next few classes, for the dashboards.
final upcomingMeetingsProvider =
    FutureProvider.autoDispose<List<MeetingSummary>>((ref) async {
      ref.watch(dataVersionProvider);
      final page = await ref
          .watch(meetingsApiProvider)
          .meetings(when: MeetingWhen.upcoming, size: 5);
      return page.items;
    });

/// Every class starting in [range] (a London day or week), soonest first.
final meetingsInRangeProvider = FutureProvider.autoDispose
    .family<List<MeetingSummary>, ({DateTime from, DateTime to})>((
      ref,
      range,
    ) async {
      ref.watch(dataVersionProvider);
      final page = await ref
          .watch(meetingsApiProvider)
          .meetings(
            when: MeetingWhen.all,
            from: range.from,
            to: range.to,
            size: 100,
          );
      return page.items;
    });

/// Opens the system share sheet. Replaced in tests.
typedef ShareText = Future<void> Function(String text, {String? subject});

final shareTextProvider = Provider<ShareText>(
  (ref) =>
      (text, {subject}) =>
          SharePlus.instance.share(ShareParams(text: text, subject: subject)),
);
