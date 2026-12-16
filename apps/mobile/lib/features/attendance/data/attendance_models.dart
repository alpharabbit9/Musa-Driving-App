import 'package:flutter/foundation.dart';

import '../../../core/network/paged.dart';
import '../../admin/data/admin_models.dart';
import '../../meetings/data/meetings_models.dart';

/// Models for attendance (packages/api-contract/openapi.json:
/// MeetingAttendance, PersonAttendance, AttendanceMeeting,
/// AttendanceHistory).

DateTime _date(Object? value) => DateTime.parse(value as String);
DateTime? _dateOrNull(Object? value) =>
    value == null ? null : DateTime.parse(value as String);

enum AttendanceResult {
  present('PRESENT'),
  absent('ABSENT'),
  pending('PENDING');

  const AttendanceResult(this.wire);
  final String wire;

  static AttendanceResult parse(Object? value) => AttendanceResult.values
      .firstWhere((r) => r.wire == value, orElse: () => pending);
}

enum AttendanceState {
  notStarted('NOT_STARTED'),

  /// Figures so far.
  live('LIVE'),

  /// The class just ended; results follow in a few minutes.
  calculating('CALCULATING'),
  ready('READY');

  const AttendanceState(this.wire);
  final String wire;

  static AttendanceState parse(Object? value) => AttendanceState.values
      .firstWhere((s) => s.wire == value, orElse: () => notStarted);
}

@immutable
class AttendanceTotals {
  const AttendanceTotals({
    required this.students,
    required this.present,
    required this.absent,
    required this.pending,
    required this.needsReview,
  });

  factory AttendanceTotals.fromJson(Map<String, dynamic> json) =>
      AttendanceTotals(
        students: (json['students'] as num).toInt(),
        present: (json['present'] as num).toInt(),
        absent: (json['absent'] as num).toInt(),
        pending: (json['pending'] as num).toInt(),
        needsReview: (json['needsReview'] as num).toInt(),
      );

  final int students;
  final int present;
  final int absent;
  final int pending;

  /// Records an admin needs to check.
  final int needsReview;
}

/// One class in the attendance list, with its totals.
@immutable
class AttendanceMeeting {
  const AttendanceMeeting({
    required this.meeting,
    required this.state,
    required this.totals,
  });

  factory AttendanceMeeting.fromJson(
    Map<String, dynamic> json,
  ) => AttendanceMeeting(
    meeting: MeetingSummary.fromJson(json['meeting'] as Map<String, dynamic>),
    state: AttendanceState.parse(json['state']),
    totals: AttendanceTotals.fromJson(json['totals'] as Map<String, dynamic>),
  );

  final MeetingSummary meeting;
  final AttendanceState state;
  final AttendanceTotals totals;
}

/// One student in one class.
@immutable
class StudentAttendance {
  const StudentAttendance({
    required this.user,
    required this.result,
    required this.percentage,
    required this.attendedSeconds,
    required this.needsReview,
    required this.inClassNow,
    required this.firstJoinedAt,
    required this.lastLeftAt,
    required this.connections,
  });

  factory StudentAttendance.fromJson(Map<String, dynamic> json) =>
      StudentAttendance(
        user: PersonRef.fromJson(json['user'] as Map<String, dynamic>),
        result: AttendanceResult.parse(json['result']),
        percentage: (json['percentage'] as num).toDouble(),
        attendedSeconds: (json['attendedSeconds'] as num).toInt(),
        needsReview: json['needsReview'] as bool,
        inClassNow: json['inClassNow'] as bool,
        firstJoinedAt: _dateOrNull(json['firstJoinedAt']),
        lastLeftAt: _dateOrNull(json['lastLeftAt']),
        connections: (json['connections'] as num).toInt(),
      );

  final PersonRef user;
  final AttendanceResult result;

  /// 0–100.
  final double percentage;
  final int attendedSeconds;
  final bool needsReview;
  final bool inClassNow;
  final DateTime? firstJoinedAt;
  final DateTime? lastLeftAt;

  /// How many times they joined.
  final int connections;
}

/// Everyone's attendance for one class.
@immutable
class ClassAttendance {
  const ClassAttendance({
    required this.meeting,
    required this.state,
    required this.thresholdPercent,
    required this.classSeconds,
    required this.totals,
    required this.students,
  });

  factory ClassAttendance.fromJson(
    Map<String, dynamic> json,
  ) => ClassAttendance(
    meeting: MeetingSummary.fromJson(json['meeting'] as Map<String, dynamic>),
    state: AttendanceState.parse(json['state']),
    thresholdPercent: (json['thresholdPercent'] as num?)?.toDouble(),
    classSeconds: (json['meetingSeconds'] as num).toInt(),
    totals: AttendanceTotals.fromJson(json['totals'] as Map<String, dynamic>),
    students: [
      for (final item in json['students'] as List)
        StudentAttendance.fromJson(item as Map<String, dynamic>),
    ],
  );

  final MeetingSummary meeting;
  final AttendanceState state;

  /// The minimum percentage used. Null: none is set yet.
  final double? thresholdPercent;

  /// How long the class was live.
  final int classSeconds;
  final AttendanceTotals totals;
  final List<StudentAttendance> students;
}

/// An admin's change to a recorded time.
@immutable
class AttendanceCorrection {
  const AttendanceCorrection({
    required this.reason,
    required this.by,
    required this.at,
  });

  final String reason;
  final PersonRef? by;
  final DateTime at;
}

/// One stretch of time in the class.
@immutable
class AttendanceInterval {
  const AttendanceInterval({
    required this.id,
    required this.joinedAt,
    required this.leftAt,
    required this.needsReview,
    this.correction,
  });

  factory AttendanceInterval.fromJson(Map<String, dynamic> json) {
    final correction = json['correction'];
    return AttendanceInterval(
      id: json['id'] as String,
      joinedAt: _date(json['joinedAt']),
      leftAt: _dateOrNull(json['leftAt']),
      needsReview: json['needsReview'] as bool,
      correction: correction is Map<String, dynamic>
          ? AttendanceCorrection(
              reason: correction['reason'] as String,
              by: PersonRef.maybe(correction['by']),
              at: _date(correction['at']),
            )
          : null,
    );
  }

  final String id;
  final DateTime joinedAt;

  /// Null while they are in the class.
  final DateTime? leftAt;
  final bool needsReview;
  final AttendanceCorrection? correction;

  /// An admin decided this time doesn't count.
  bool get notCounted =>
      correction != null && leftAt != null && !leftAt!.isAfter(joinedAt);
}

/// One student in one class, with each time they joined and left.
@immutable
class PersonAttendance {
  const PersonAttendance({
    required this.meeting,
    required this.state,
    required this.thresholdPercent,
    required this.classSeconds,
    required this.student,
    required this.intervals,
    required this.canCorrect,
  });

  factory PersonAttendance.fromJson(Map<String, dynamic> json) =>
      PersonAttendance(
        meeting: MeetingSummary.fromJson(
          json['meeting'] as Map<String, dynamic>,
        ),
        state: AttendanceState.parse(json['state']),
        thresholdPercent: (json['thresholdPercent'] as num?)?.toDouble(),
        classSeconds: (json['meetingSeconds'] as num).toInt(),
        student: StudentAttendance.fromJson(
          json['student'] as Map<String, dynamic>,
        ),
        intervals: [
          for (final item in json['intervals'] as List)
            AttendanceInterval.fromJson(item as Map<String, dynamic>),
        ],
        canCorrect: json['canCorrect'] as bool,
      );

  final MeetingSummary meeting;
  final AttendanceState state;
  final double? thresholdPercent;
  final int classSeconds;
  final StudentAttendance student;
  final List<AttendanceInterval> intervals;

  /// Admins, once the class has ended.
  final bool canCorrect;
}

/// One class in a student's history.
@immutable
class AttendanceRecord {
  const AttendanceRecord({
    required this.meeting,
    required this.result,
    required this.percentage,
    required this.attendedSeconds,
    required this.classSeconds,
    required this.thresholdPercent,
    required this.needsReview,
  });

  factory AttendanceRecord.fromJson(Map<String, dynamic> json) =>
      AttendanceRecord(
        meeting: MeetingSummary.fromJson(
          json['meeting'] as Map<String, dynamic>,
        ),
        result: AttendanceResult.parse(json['result']),
        percentage: (json['percentage'] as num).toDouble(),
        attendedSeconds: (json['attendedSeconds'] as num).toInt(),
        classSeconds: (json['meetingSeconds'] as num).toInt(),
        thresholdPercent: (json['thresholdPercent'] as num?)?.toDouble(),
        needsReview: json['needsReview'] as bool,
      );

  final MeetingSummary meeting;
  final AttendanceResult result;
  final double percentage;
  final int attendedSeconds;
  final int classSeconds;
  final double? thresholdPercent;
  final bool needsReview;
}

/// One page of a student's history; the totals cover every class.
@immutable
class AttendanceHistory {
  const AttendanceHistory({
    required this.student,
    required this.classes,
    required this.present,
    required this.absent,
    required this.pending,
    required this.records,
  });

  factory AttendanceHistory.fromEnvelope(Map<String, dynamic> body) {
    final data = body['data'] as Map<String, dynamic>;
    final totals = data['totals'] as Map<String, dynamic>;
    return AttendanceHistory(
      student: PersonRef.fromJson(data['student'] as Map<String, dynamic>),
      classes: (totals['classes'] as num).toInt(),
      present: (totals['present'] as num).toInt(),
      absent: (totals['absent'] as num).toInt(),
      pending: (totals['pending'] as num).toInt(),
      records: Paged.fromEnvelope({
        'data': data['records'],
        'meta': body['meta'],
      }, AttendanceRecord.fromJson),
    );
  }

  final PersonRef student;
  final int classes;
  final int present;
  final int absent;
  final int pending;
  final Paged<AttendanceRecord> records;
}
