import 'dart:async';

import 'package:dio/dio.dart';
import 'package:musa_theory/core/network/paged.dart';
import 'package:musa_theory/features/admin/data/admin_models.dart';
import 'package:musa_theory/features/meetings/data/meetings_api.dart';
import 'package:musa_theory/features/meetings/data/meetings_models.dart';
import 'package:timezone/timezone.dart' as tz;
import 'package:musa_theory/core/utils/uk_time.dart';

/// In-memory [MeetingsApi]: classes, their join codes and scripted join
/// checks, with every change recorded in [calls].
class FakeMeetingsApi extends MeetingsApi {
  FakeMeetingsApi() : super(Dio());

  final calls = <String>[];
  final meetingsById = <String, MeetingSummary>{};
  final descriptions = <String, String?>{};
  final settings = <String, MeetingSettings>{};
  final codeActive = <String, bool>{};

  /// What `viewer` says about the signed-in person.
  ({bool canManage, bool canRevoke, bool joinsAsHost}) viewer = (
    canManage: false,
    canRevoke: false,
    joinsAsHost: false,
  );
  bool videoEnabled = false;

  /// Answers to `checkJoin`, by code (normalised, upper-case with dash).
  FutureOr<JoinEligibility> Function(String meetingId, String? code) onJoin = (
    id,
    code,
  ) => eligibility(eligible: true, message: 'You can join.');

  /// Codes handed out by create and rotate, in order.
  final issued = <String>[];
  int _next = 1;

  /// Groups a new class may be made for: groupId → (group, course) names.
  final groups = <String, ({String name, String course})>{};

  String add({
    String? id,
    required String title,
    required DateTime startsAt,
    int minutes = 60,
    MeetingStatus status = MeetingStatus.scheduled,
    MeetingType type = MeetingType.scheduled,
    String groupId = 'g-1',
    String groupName = 'Tuesday evenings',
    String courseName = 'Car theory test',
    String hostName = 'Ben Ward',
    String? description,
    String? cancellationReason,
  }) {
    final meetingId = id ?? 'm-${_next++}';
    meetingsById[meetingId] = MeetingSummary(
      id: meetingId,
      title: title,
      type: type,
      status: status,
      startsAt: startsAt.toUtc(),
      endsAt: startsAt.toUtc().add(Duration(minutes: minutes)),
      durationMinutes: minutes,
      groupId: groupId,
      groupName: groupName,
      courseName: courseName,
      host: PersonRef(id: 'in-1', name: hostName),
      cancellationReason: cancellationReason,
      cancelledAt: status == MeetingStatus.cancelled
          ? DateTime.utc(2026, 12, 1, 9)
          : null,
    );
    descriptions[meetingId] = description;
    settings[meetingId] = const MeetingSettings(
      capacity: null,
      effectiveCapacity: 150,
      allowStudentMic: true,
      allowStudentCamera: false,
      allowStudentScreenShare: false,
    );
    codeActive[meetingId] =
        status == MeetingStatus.scheduled || status == MeetingStatus.live;
    return meetingId;
  }

  MeetingDetail detail(String id) => MeetingDetail(
    meeting: meetingsById[id]!,
    description: descriptions[id],
    settings: settings[id]!,
    joinCode: viewer.canManage
        ? JoinCodeStatus(
            active: codeActive[id] ?? false,
            createdAt: (codeActive[id] ?? false)
                ? DateTime.utc(2026, 12, 1, 9)
                : null,
          )
        : null,
    canManage: viewer.canManage,
    canRotateJoinCode: viewer.canManage,
    canRevokeJoinCode: viewer.canRevoke,
    joinsAsHost: viewer.joinsAsHost,
    videoEnabled: videoEnabled,
  );

  MeetingSummary _with(
    String id, {
    MeetingStatus? status,
    String? title,
    String? reason,
    int? minutes,
  }) {
    final m = meetingsById[id]!;
    final duration = minutes ?? m.durationMinutes;
    return meetingsById[id] = MeetingSummary(
      id: m.id,
      title: title ?? m.title,
      type: m.type,
      status: status ?? m.status,
      startsAt: m.startsAt,
      endsAt: m.startsAt.add(Duration(minutes: duration)),
      durationMinutes: duration,
      groupId: m.groupId,
      groupName: m.groupName,
      courseName: m.courseName,
      host: m.host,
      cancellationReason: reason ?? m.cancellationReason,
      cancelledAt: status == MeetingStatus.cancelled
          ? DateTime.now().toUtc()
          : m.cancelledAt,
    );
  }

  IssuedJoinCode _issue(String id) {
    final code = 'ABCD-EF${(_next++).toString().padLeft(2, '2')}';
    issued.add(code);
    codeActive[id] = true;
    return IssuedJoinCode(code: code, createdAt: DateTime.now().toUtc());
  }

  @override
  Future<Paged<MeetingSummary>> meetings({
    MeetingWhen when = MeetingWhen.upcoming,
    DateTime? from,
    DateTime? to,
    String? groupId,
    int page = 1,
    int size = MeetingsApi.pageSize,
  }) async {
    final now = DateTime.now();
    final items =
        meetingsById.values.where((m) {
          final upcoming = m.isUpcoming(now);
          if (when == MeetingWhen.upcoming && !upcoming) return false;
          if (when == MeetingWhen.past && upcoming) return false;
          if (from != null && m.startsAt.isBefore(from)) return false;
          if (to != null && !m.startsAt.isBefore(to)) return false;
          return groupId == null || m.groupId == groupId;
        }).toList()..sort(
          (a, b) => when == MeetingWhen.past
              ? b.startsAt.compareTo(a.startsAt)
              : a.startsAt.compareTo(b.startsAt),
        );
    final shown = items.take(size).toList();
    return Paged(
      items: shown,
      page: 1,
      pageSize: size,
      total: items.length,
      totalPages: 1,
    );
  }

  @override
  Future<MeetingDetail> meeting(String meetingId) async => detail(meetingId);

  @override
  Future<CreatedMeeting> create(MeetingDraft draft) async {
    calls.add(
      'create:${draft.groupId}:${draft.type.wire}:${draft.title}:'
      '${draft.startsAtLocal ?? 'now'}:${draft.durationMinutes}',
    );
    final group = groups[draft.groupId];
    final DateTime start;
    final local = draft.startsAtLocal;
    if (local == null) {
      start = DateTime.now();
    } else {
      final date = DateTime.parse(local);
      start = tz.TZDateTime(
        UkTime.london,
        date.year,
        date.month,
        date.day,
        date.hour,
        date.minute,
      );
    }
    final id = add(
      title: draft.title,
      startsAt: start,
      minutes: draft.durationMinutes,
      type: draft.type,
      status: draft.type == MeetingType.instant
          ? MeetingStatus.live
          : MeetingStatus.scheduled,
      groupId: draft.groupId,
      groupName: group?.name ?? 'Tuesday evenings',
      courseName: group?.course ?? 'Car theory test',
      hostName: 'Ben Ward',
      description: draft.description,
    );
    return CreatedMeeting(detail: detail(id), joinCode: _issue(id));
  }

  @override
  Future<MeetingDetail> update(
    String meetingId,
    Map<String, Object?> changes,
  ) async {
    calls.add('update:$meetingId:${changes.keys.join(',')}');
    _with(
      meetingId,
      title: changes['title'] as String?,
      minutes: changes['durationMinutes'] as int?,
    );
    return detail(meetingId);
  }

  @override
  Future<MeetingDetail> start(String meetingId) async {
    calls.add('start:$meetingId');
    _with(meetingId, status: MeetingStatus.live);
    return detail(meetingId);
  }

  @override
  Future<MeetingDetail> end(String meetingId) async {
    calls.add('end:$meetingId');
    _with(meetingId, status: MeetingStatus.ended);
    codeActive[meetingId] = false;
    return detail(meetingId);
  }

  @override
  Future<MeetingDetail> cancel(String meetingId, {String? reason}) async {
    calls.add('cancel:$meetingId:${reason ?? ''}');
    _with(meetingId, status: MeetingStatus.cancelled, reason: reason);
    codeActive[meetingId] = false;
    return detail(meetingId);
  }

  @override
  Future<IssuedJoinCode> rotateJoinCode(String meetingId) async {
    calls.add('rotate:$meetingId');
    return _issue(meetingId);
  }

  @override
  Future<bool> revokeJoinCode(String meetingId) async {
    calls.add('revoke:$meetingId');
    final was = codeActive[meetingId] ?? false;
    codeActive[meetingId] = false;
    return was;
  }

  @override
  Future<JoinEligibility> checkJoin(String meetingId, {String? code}) async {
    calls.add('join:$meetingId:${code ?? ''}');
    return onJoin(meetingId, code);
  }
}

JoinEligibility eligibility({
  required bool eligible,
  required String message,
  JoinDenial? reason,
  DateTime? opensAt,
  MeetingStatus status = MeetingStatus.scheduled,
}) => JoinEligibility(
  eligible: eligible,
  reason: reason,
  message: message,
  asHost: false,
  opensAt: opensAt,
  meetingStatus: status,
);
