import 'dart:async';

import 'package:dio/dio.dart';
import 'package:musa_theory/core/network/app_failure.dart';
import 'package:musa_theory/core/network/paged.dart';
import 'package:musa_theory/features/admin/data/admin_models.dart';
import 'package:musa_theory/features/meetings/data/meetings_api.dart';
import 'package:musa_theory/features/meetings/data/meetings_models.dart';
import 'package:musa_theory/features/meetings/data/moderation_models.dart';
import 'package:timezone/timezone.dart' as tz;
import 'package:musa_theory/core/utils/uk_time.dart';

import 'fake_photos.dart';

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

  /// Groups a new class may be made for: groupId → group name.
  final groups = <String, String>{};

  String add({
    String? id,
    required String title,
    required DateTime startsAt,
    int minutes = 60,
    MeetingStatus status = MeetingStatus.scheduled,
    MeetingType type = MeetingType.scheduled,
    String groupId = 'g-1',
    String groupName = 'Tuesday evenings',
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
      host: PersonRef(id: 'in-1', name: hostName, photoUrl: photoOf(hostName)),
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
    locked: locked.contains(id),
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
    return shared[id] = IssuedJoinCode(
      code: code,
      link: withLinks ? 'https://join.example.test/join/$code' : null,
      createdAt: DateTime.now().toUtc(),
    );
  }

  /// The code each class shows its hosts (Phase 13).
  final shared = <String, IssuedJoinCode>{};

  /// Whether this server has a join website.
  bool withLinks = true;

  /// Classes found by code alone, as `ABCD-EFGH`. Anything else is unknown.
  final byCode = <String, String>{};

  @override
  Future<SharedJoinCode> joinCode(String meetingId) async {
    calls.add('code:$meetingId');
    final active = codeActive[meetingId] ?? false;
    return SharedJoinCode(
      active: active,
      issued: active ? shared[meetingId] : null,
    );
  }

  @override
  Future<JoinEligibility> joinByCode(String code) async {
    calls.add('joinByCode:$code');
    final id = byCode[code];
    if (id == null) {
      throw const ApiFailure(
        statusCode: 404,
        code: 'JOIN_CODE_UNKNOWN',
        message: 'That code doesn’t match a class.',
      );
    }
    final answer = await onJoin(id, code);
    final m = meetingsById[id]!;
    return JoinEligibility(
      eligible: answer.eligible,
      reason: answer.reason,
      message: answer.message,
      asHost: viewer.joinsAsHost,
      opensAt: answer.opensAt,
      meetingStatus: m.status,
      meeting: JoinedMeeting(
        id: m.id,
        title: m.title,
        startsAt: m.startsAt,
        endsAt: m.endsAt,
      ),
    );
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
      groupName: group ?? 'Tuesday evenings',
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

  // Host controls (Phase 11).

  final locked = <String>{};
  final names = <String, String>{};
  final restricted = <String, StudentControls>{};

  /// Set to make every host action fail with this message.
  String? refuse;

  void _act(String call) {
    if (refuse != null) {
      throw ApiFailure(
        statusCode: 422,
        code: 'UNPROCESSABLE',
        message: refuse!,
      );
    }
    calls.add(call);
  }

  StudentControls _restrict(
    String userId, {
    bool? banned,
    Set<ClassMedia>? blocked,
  }) {
    final was = restricted[userId];
    return restricted[userId] = StudentControls(
      user: PersonRef(id: userId, name: names[userId]),
      banned: banned ?? was?.banned ?? false,
      blocked: blocked ?? was?.blocked ?? const {},
    );
  }

  @override
  Future<ClassControls> controls(String meetingId) async => ClassControls(
    locked: locked.contains(meetingId),
    restricted: {...restricted}..removeWhere((_, s) => !s.isRestricted),
  );

  @override
  Future<MeetingDetail> setLocked(
    String meetingId, {
    required bool locked,
  }) async {
    _act('${locked ? 'lock' : 'unlock'}:$meetingId');
    locked ? this.locked.add(meetingId) : this.locked.remove(meetingId);
    return detail(meetingId);
  }

  @override
  Future<int> muteAll(String meetingId) async {
    _act('muteAll:$meetingId');
    return 1;
  }

  @override
  Future<void> muteParticipant(
    String meetingId,
    String userId,
    ClassMedia media,
  ) async => _act('mute:$userId:${media.source}');

  @override
  Future<StudentControls> setParticipantPermission(
    String meetingId,
    String userId,
    ClassMedia media, {
    required bool allowed,
  }) async {
    _act('permission:$userId:${media.permission}:$allowed');
    final blocked = {...?restricted[userId]?.blocked};
    allowed ? blocked.remove(media) : blocked.add(media);
    return _restrict(userId, blocked: blocked);
  }

  @override
  Future<StudentControls> removeParticipant(
    String meetingId,
    String userId, {
    required bool ban,
    String? reason,
  }) async {
    _act('remove:$userId:$ban:${reason ?? ''}');
    return _restrict(userId, banned: ban);
  }

  @override
  Future<StudentControls> unbanParticipant(
    String meetingId,
    String userId,
  ) async {
    _act('unban:$userId');
    return _restrict(userId, banned: false);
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
