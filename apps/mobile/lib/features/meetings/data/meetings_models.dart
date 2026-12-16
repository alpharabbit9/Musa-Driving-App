import 'package:flutter/foundation.dart';

import '../../admin/data/admin_models.dart';

/// Models for classes (meetings), join codes and join eligibility
/// (packages/api-contract/openapi.json: MeetingSummary, MeetingDetail,
/// CreatedMeeting, IssuedJoinCode, JoinEligibility).

DateTime _date(Object? value) => DateTime.parse(value as String);
DateTime? _dateOrNull(Object? value) =>
    value == null ? null : DateTime.parse(value as String);

/// SCHEDULED → LIVE → ENDED, or SCHEDULED → CANCELLED.
enum MeetingStatus {
  scheduled('SCHEDULED', 'Scheduled'),
  live('LIVE', 'Live'),
  ended('ENDED', 'Finished'),
  cancelled('CANCELLED', 'Cancelled');

  const MeetingStatus(this.wire, this.label);
  final String wire;
  final String label;

  static MeetingStatus parse(Object? value) => MeetingStatus.values.firstWhere(
    (status) => status.wire == value,
    orElse: () => MeetingStatus.scheduled,
  );
}

enum MeetingType {
  instant('INSTANT'),
  scheduled('SCHEDULED');

  const MeetingType(this.wire);
  final String wire;

  static MeetingType parse(Object? value) =>
      value == 'INSTANT' ? MeetingType.instant : MeetingType.scheduled;
}

/// Which classes a list shows.
enum MeetingWhen {
  upcoming('upcoming'),
  past('past'),
  all('all');

  const MeetingWhen(this.wire);
  final String wire;
}

@immutable
class MeetingSummary {
  const MeetingSummary({
    required this.id,
    required this.title,
    required this.type,
    required this.status,
    required this.startsAt,
    required this.endsAt,
    required this.durationMinutes,
    required this.groupId,
    required this.groupName,
    required this.host,
    this.startedAt,
    this.endedAt,
    this.cancelledAt,
    this.cancellationReason,
  });

  factory MeetingSummary.fromJson(Map<String, dynamic> json) {
    final group = json['group'] as Map<String, dynamic>;
    return MeetingSummary(
      id: json['id'] as String,
      title: json['title'] as String,
      type: MeetingType.parse(json['type']),
      status: MeetingStatus.parse(json['status']),
      startsAt: _date(json['startsAt']),
      endsAt: _date(json['endsAt']),
      durationMinutes: (json['durationMinutes'] as num).toInt(),
      groupId: group['id'] as String,
      groupName: group['name'] as String,
      host: PersonRef.fromJson(json['host'] as Map<String, dynamic>),
      startedAt: _dateOrNull(json['startedAt']),
      endedAt: _dateOrNull(json['endedAt']),
      cancelledAt: _dateOrNull(json['cancelledAt']),
      cancellationReason: json['cancellationReason'] as String?,
    );
  }

  final String id;
  final String title;
  final MeetingType type;
  final MeetingStatus status;
  final DateTime startsAt;
  final DateTime endsAt;
  final int durationMinutes;
  final String groupId;
  final String groupName;
  final PersonRef host;
  final DateTime? startedAt;
  final DateTime? endedAt;
  final DateTime? cancelledAt;
  final String? cancellationReason;

  /// Still to happen or happening now. A live class that runs past its
  /// planned end goes on until a host, or the server a little later, ends it.
  bool isUpcoming(DateTime now) =>
      status == MeetingStatus.live ||
      (status == MeetingStatus.scheduled && endsAt.isAfter(now));

  /// Live, and past the time it was planned to end.
  bool isOverrunning(DateTime now) =>
      status == MeetingStatus.live && !endsAt.isAfter(now);
}

@immutable
class MeetingSettings {
  const MeetingSettings({
    required this.capacity,
    required this.effectiveCapacity,
    required this.allowStudentMic,
    required this.allowStudentCamera,
    required this.allowStudentScreenShare,
  });

  factory MeetingSettings.fromJson(Map<String, dynamic> json) =>
      MeetingSettings(
        capacity: (json['capacity'] as num?)?.toInt(),
        effectiveCapacity: (json['effectiveCapacity'] as num).toInt(),
        allowStudentMic: json['allowStudentMic'] as bool,
        allowStudentCamera: json['allowStudentCamera'] as bool,
        allowStudentScreenShare: json['allowStudentScreenShare'] as bool,
      );

  final int? capacity;
  final int effectiveCapacity;
  final bool allowStudentMic;
  final bool allowStudentCamera;
  final bool allowStudentScreenShare;
}

/// Whether the class has a working join code. Never the code itself: it
/// is shown once, when made.
@immutable
class JoinCodeStatus {
  const JoinCodeStatus({required this.active, required this.createdAt});

  factory JoinCodeStatus.fromJson(Map<String, dynamic> json) => JoinCodeStatus(
    active: json['active'] as bool,
    createdAt: _dateOrNull(json['createdAt']),
  );

  final bool active;
  final DateTime? createdAt;
}

@immutable
class MeetingDetail {
  const MeetingDetail({
    required this.meeting,
    required this.description,
    required this.settings,
    required this.joinCode,
    required this.canManage,
    required this.canRotateJoinCode,
    required this.canRevokeJoinCode,
    required this.joinsAsHost,
    required this.videoEnabled,
    this.locked = false,
  });

  factory MeetingDetail.fromJson(Map<String, dynamic> json) {
    final viewer = json['viewer'] as Map<String, dynamic>;
    final features = json['features'] as Map<String, dynamic>? ?? const {};
    final joinCode = json['joinCode'];
    return MeetingDetail(
      meeting: MeetingSummary.fromJson(json),
      description: json['description'] as String?,
      settings: MeetingSettings.fromJson(
        json['settings'] as Map<String, dynamic>,
      ),
      joinCode: joinCode is Map<String, dynamic>
          ? JoinCodeStatus.fromJson(joinCode)
          : null,
      canManage: viewer['canManage'] as bool,
      canRotateJoinCode: viewer['canRotateJoinCode'] as bool,
      canRevokeJoinCode: viewer['canRevokeJoinCode'] as bool,
      joinsAsHost: viewer['joinsAsHost'] as bool,
      videoEnabled: features['videoEnabled'] as bool? ?? false,
      locked: json['locked'] as bool? ?? false,
    );
  }

  final MeetingSummary meeting;
  final String? description;
  final MeetingSettings settings;

  /// Hosts only.
  final JoinCodeStatus? joinCode;
  final bool canManage;
  final bool canRotateJoinCode;
  final bool canRevokeJoinCode;
  final bool joinsAsHost;

  /// Off until video arrives (Phase 10): "Enter class" stays hidden.
  final bool videoEnabled;

  /// A host stopped anyone else from joining (Phase 11).
  final bool locked;
}

/// A join code as made, with the link that opens it.
@immutable
class IssuedJoinCode {
  const IssuedJoinCode({
    required this.code,
    required this.createdAt,
    this.link,
  });

  factory IssuedJoinCode.fromJson(Map<String, dynamic> json) => IssuedJoinCode(
    code: json['code'] as String,
    link: json['link'] as String?,
    createdAt: _date(json['createdAt']),
  );

  final String code;
  final DateTime createdAt;

  /// Opens the class in the app, or on the join website. Null when this
  /// server has no website.
  final String? link;
}

/// The class's current code, for a host to share again (Phase 13).
@immutable
class SharedJoinCode {
  const SharedJoinCode({required this.active, this.issued});

  factory SharedJoinCode.fromJson(Map<String, dynamic> json) => SharedJoinCode(
    active: json['active'] as bool,
    issued: json['code'] == null ? null : IssuedJoinCode.fromJson(json),
  );

  final bool active;

  /// Null when no code works, or the working one was made before codes could
  /// be shown again: a new one has to be made.
  final IssuedJoinCode? issued;
}

@immutable
class CreatedMeeting {
  const CreatedMeeting({required this.detail, required this.joinCode});

  factory CreatedMeeting.fromJson(Map<String, dynamic> json) => CreatedMeeting(
    detail: MeetingDetail.fromJson(json['meeting'] as Map<String, dynamic>),
    joinCode: IssuedJoinCode.fromJson(json['joinCode'] as Map<String, dynamic>),
  );

  final MeetingDetail detail;
  final IssuedJoinCode joinCode;
}

/// Why a join was refused (JoinDenialReason in the contract).
enum JoinDenial {
  cancelled('MEETING_CANCELLED'),
  ended('MEETING_ENDED'),
  locked('MEETING_LOCKED'),
  codeRequired('CODE_REQUIRED'),
  codeInvalid('CODE_INVALID'),
  notEnrolled('NOT_ENROLLED'),
  banned('BANNED'),
  notOpenYet('NOT_OPEN_YET'),
  full('MEETING_FULL'),
  other('');

  const JoinDenial(this.wire);
  final String wire;

  static JoinDenial? parse(Object? value) => value == null
      ? null
      : JoinDenial.values.firstWhere(
          (reason) => reason.wire == value,
          orElse: () => JoinDenial.other,
        );

  /// The person can fix it by typing the code again.
  bool get isCodeProblem =>
      this == JoinDenial.codeInvalid || this == JoinDenial.codeRequired;
}

@immutable
class JoinEligibility {
  const JoinEligibility({
    required this.eligible,
    required this.reason,
    required this.message,
    required this.asHost,
    required this.opensAt,
    required this.meetingStatus,
    this.meeting,
    this.connection,
  });

  factory JoinEligibility.fromJson(Map<String, dynamic> json) {
    final meeting = json['meeting'] as Map<String, dynamic>;
    final connection = json['connection'];
    return JoinEligibility(
      eligible: json['eligible'] as bool,
      reason: JoinDenial.parse(json['reason']),
      message: json['message'] as String,
      asHost: json['role'] == 'HOST',
      opensAt: _dateOrNull(json['opensAt']),
      meetingStatus: MeetingStatus.parse(meeting['status']),
      meeting: JoinedMeeting.fromJson(meeting),
      connection: connection is Map<String, dynamic>
          ? RoomConnection.fromJson(connection)
          : null,
    );
  }

  final bool eligible;
  final JoinDenial? reason;
  final String message;
  final bool asHost;
  final DateTime? opensAt;
  final MeetingStatus meetingStatus;

  /// Which class the code belongs to.
  final JoinedMeeting? meeting;

  /// How to enter the video room: set only when [eligible], the class is
  /// live and video is on for this server. Null otherwise (for example
  /// before the host starts the class).
  final RoomConnection? connection;
}

/// The class a join check was about.
@immutable
class JoinedMeeting {
  const JoinedMeeting({
    required this.id,
    required this.title,
    required this.startsAt,
    required this.endsAt,
  });

  factory JoinedMeeting.fromJson(Map<String, dynamic> json) => JoinedMeeting(
    id: json['id'] as String,
    title: json['title'] as String,
    startsAt: _date(json['startsAt']),
    endsAt: _date(json['endsAt']),
  );

  final String id;
  final String title;
  final DateTime startsAt;
  final DateTime endsAt;
}

/// A short-lived ticket into the class's video room (LiveKit). The token
/// works for 10 minutes and only to connect; ask the join endpoint again
/// for a new one when reconnecting from scratch.
@immutable
class RoomConnection {
  const RoomConnection({
    required this.url,
    required this.token,
    required this.room,
    required this.identity,
    required this.expiresAt,
  });

  factory RoomConnection.fromJson(Map<String, dynamic> json) => RoomConnection(
    url: json['url'] as String,
    token: json['token'] as String,
    room: json['room'] as String,
    identity: json['identity'] as String,
    expiresAt: _date(json['expiresAt']),
  );

  final String url;
  final String token;
  final String room;
  final String identity;
  final DateTime expiresAt;
}

/// What the class form sends. [startsAtLocal] is London wall-clock time
/// (`YYYY-MM-DDTHH:mm`); the API converts it, so GMT/BST is handled there.
@immutable
class MeetingDraft {
  const MeetingDraft({
    required this.groupId,
    required this.title,
    required this.type,
    required this.durationMinutes,
    this.description,
    this.startsAtLocal,
    this.allowStudentMic = true,
    this.allowStudentCamera = false,
    this.allowStudentScreenShare = false,
  });

  final String groupId;
  final String title;
  final String? description;
  final MeetingType type;
  final String? startsAtLocal;
  final int durationMinutes;
  final bool allowStudentMic;
  final bool allowStudentCamera;
  final bool allowStudentScreenShare;

  Map<String, Object?> toCreateJson() => {
    'groupId': groupId,
    'title': title,
    if (description != null && description!.isNotEmpty)
      'description': description,
    'type': type.wire,
    if (type == MeetingType.scheduled) 'startsAtLocal': startsAtLocal,
    'durationMinutes': durationMinutes,
    'allowStudentMic': allowStudentMic,
    'allowStudentCamera': allowStudentCamera,
    'allowStudentScreenShare': allowStudentScreenShare,
  };
}
