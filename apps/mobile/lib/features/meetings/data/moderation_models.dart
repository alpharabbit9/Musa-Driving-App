import 'package:flutter/foundation.dart';

import '../../admin/data/admin_models.dart';

/// Models for the host controls of a live class
/// (packages/api-contract/openapi.json: MeetingControls,
/// ParticipantControls, ModerationResult).

/// What a host can switch off for a student.
enum ClassMedia {
  mic('MICROPHONE', 'mic'),
  camera('CAMERA', 'camera'),
  screenShare('SCREEN_SHARE', 'screenShare');

  const ClassMedia(this.source, this.permission);

  /// Name in the mute call.
  final String source;

  /// Name in the permissions call.
  final String permission;
}

@immutable
class StudentControls {
  const StudentControls({
    required this.user,
    required this.banned,
    required this.blocked,
  });

  factory StudentControls.fromJson(Map<String, dynamic> json) {
    final blocked = json['blocked'] as Map<String, dynamic>;
    return StudentControls(
      user: PersonRef.fromJson(json['user'] as Map<String, dynamic>),
      banned: json['banned'] as bool,
      blocked: {
        for (final media in ClassMedia.values)
          if (blocked[media.permission] == true) media,
      },
    );
  }

  final PersonRef user;

  /// Removed, and can't come back into this class.
  final bool banned;

  /// What a host has switched off for this student only.
  final Set<ClassMedia> blocked;

  bool get isRestricted => banned || blocked.isNotEmpty;
}

@immutable
class ClassControls {
  const ClassControls({required this.locked, required this.restricted});

  factory ClassControls.fromJson(Map<String, dynamic> json) => ClassControls(
    locked: json['locked'] as bool,
    restricted: {
      for (final item in json['restricted'] as List)
        if (StudentControls.fromJson(item as Map<String, dynamic>)
            case final student)
          student.user.id: student,
    },
  );

  final bool locked;

  /// Only the students a host has restricted, by account id.
  final Map<String, StudentControls> restricted;
}
