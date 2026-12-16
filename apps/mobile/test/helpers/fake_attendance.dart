import 'package:dio/dio.dart';
import 'package:musa_theory/core/network/paged.dart';
import 'package:musa_theory/features/admin/data/admin_models.dart';
import 'package:musa_theory/features/attendance/data/attendance_api.dart';
import 'package:musa_theory/features/attendance/data/attendance_models.dart';
import 'package:musa_theory/features/meetings/data/meetings_models.dart';

import 'fake_photos.dart';

/// In-memory [AttendanceApi]: one finished class ("Hazard perception",
/// 4 Nov 2025, 18:00–19:00) with three students, and corrections that
/// really change the figures. Changes are recorded in [calls].
class FakeAttendanceApi extends AttendanceApi {
  FakeAttendanceApi({this.admin = false}) : super(Dio());

  final bool admin;
  final calls = <String>[];

  AttendanceState state = AttendanceState.ready;
  double? threshold = 75;

  static const meetingId = 'm-9';
  static final start = DateTime.utc(2025, 11, 4, 18);
  static final end = start.add(const Duration(hours: 1));
  static DateTime at(int minutes) => start.add(Duration(minutes: minutes));

  final names = {
    'st-1': 'Amelia Clarke',
    'st-2': 'Oliver Bennett',
    'st-3': 'Rhys Evans',
  };

  late final intervals = <String, List<AttendanceInterval>>{
    'st-1': [
      AttendanceInterval(
        id: 'i-1',
        joinedAt: at(0),
        leftAt: at(25),
        needsReview: false,
      ),
      AttendanceInterval(
        id: 'i-2',
        joinedAt: at(27),
        leftAt: at(60),
        needsReview: false,
      ),
    ],
    'st-2': [
      AttendanceInterval(
        id: 'i-3',
        joinedAt: at(5),
        leftAt: at(5),
        needsReview: true,
      ),
    ],
    'st-3': [],
  };
  int _next = 10;

  MeetingSummary get meeting => MeetingSummary(
    id: meetingId,
    title: 'Hazard perception',
    type: MeetingType.scheduled,
    status: state == AttendanceState.live
        ? MeetingStatus.live
        : MeetingStatus.ended,
    startsAt: start,
    endsAt: end,
    durationMinutes: 60,
    groupId: 'g-1',
    groupName: 'Tuesday evenings',
    host: PersonRef(
      id: 'in-1',
      name: 'Ben Ward',
      photoUrl: photoOf('Ben Ward'),
    ),
    startedAt: start,
    endedAt: end,
  );

  StudentAttendance student(String id) {
    final list = intervals[id]!;
    final seconds = list
        .where((i) => !i.needsReview)
        .fold(0, (sum, i) => sum + i.leftAt!.difference(i.joinedAt).inSeconds);
    final percentage = seconds / 36;
    final review = list.any((i) => i.needsReview);
    final min = threshold;
    return StudentAttendance(
      user: PersonRef(id: id, name: names[id], photoUrl: photoOf(names[id])),
      result: min == null || review || state != AttendanceState.ready
          ? AttendanceResult.pending
          : percentage >= min
          ? AttendanceResult.present
          : AttendanceResult.absent,
      percentage: percentage,
      attendedSeconds: seconds,
      needsReview: review,
      inClassNow: state == AttendanceState.live && id == 'st-1',
      firstJoinedAt: list.firstOrNull?.joinedAt,
      lastLeftAt: list.lastOrNull?.leftAt,
      connections: list.length,
    );
  }

  AttendanceTotals get totals {
    final students = [for (final id in names.keys) student(id)];
    int count(AttendanceResult result) =>
        students.where((s) => s.result == result).length;
    return AttendanceTotals(
      students: students.length,
      present: count(AttendanceResult.present),
      absent: count(AttendanceResult.absent),
      pending: count(AttendanceResult.pending),
      needsReview: students.where((s) => s.needsReview).length,
    );
  }

  static Paged<T> _page<T>(List<T> items) => Paged(
    items: items,
    page: 1,
    pageSize: 20,
    total: items.length,
    totalPages: 1,
  );

  @override
  Future<Paged<AttendanceMeeting>> meetings({
    bool needsReview = false,
    String query = '',
    int page = 1,
  }) async => _page([
    if ((!needsReview || totals.needsReview > 0) &&
        meeting.title.toLowerCase().contains(query.toLowerCase()))
      AttendanceMeeting(meeting: meeting, state: state, totals: totals),
  ]);

  @override
  Future<ClassAttendance> forMeeting(String meetingId) async => ClassAttendance(
    meeting: meeting,
    state: state,
    thresholdPercent: threshold,
    classSeconds: 3600,
    totals: totals,
    students: [for (final id in names.keys) student(id)],
  );

  @override
  Future<PersonAttendance> forPerson(String meetingId, String userId) async =>
      PersonAttendance(
        meeting: meeting,
        state: state,
        thresholdPercent: threshold,
        classSeconds: 3600,
        student: student(userId),
        intervals: intervals[userId]!,
        canCorrect: admin && state == AttendanceState.ready,
      );

  @override
  Future<AttendanceHistory> history({String? userId, int page = 1}) async {
    final who = student(userId ?? 'st-1');
    final record = AttendanceRecord(
      meeting: meeting,
      result: who.result,
      percentage: who.percentage,
      attendedSeconds: who.attendedSeconds,
      classSeconds: 3600,
      thresholdPercent: threshold,
      needsReview: who.needsReview,
    );
    int one(AttendanceResult result) => who.result == result ? 1 : 0;
    return AttendanceHistory(
      student: who.user,
      classes: 1,
      present: one(AttendanceResult.present),
      absent: one(AttendanceResult.absent),
      pending: one(AttendanceResult.pending),
      records: _page([record]),
    );
  }

  AttendanceInterval _corrected(
    String id,
    DateTime joinedAt,
    DateTime leftAt,
    String reason,
  ) => AttendanceInterval(
    id: id,
    joinedAt: joinedAt,
    leftAt: leftAt,
    needsReview: false,
    correction: AttendanceCorrection(
      reason: reason,
      by: const PersonRef(id: 'user-1', name: 'Alex Morgan'),
      at: end.add(const Duration(days: 1)),
    ),
  );

  static String _minutes(DateTime from, DateTime to) =>
      '${from.difference(start).inMinutes}-${to.difference(start).inMinutes}';

  @override
  Future<PersonAttendance> correct(
    String intervalId, {
    required DateTime joinedAt,
    required DateTime leftAt,
    required String reason,
  }) async {
    calls.add('correct:$intervalId:${_minutes(joinedAt, leftAt)}:$reason');
    for (final MapEntry(:key, :value) in intervals.entries) {
      final i = value.indexWhere((interval) => interval.id == intervalId);
      if (i < 0) continue;
      value[i] = _corrected(intervalId, joinedAt, leftAt, reason);
      return forPerson(meetingId, key);
    }
    throw StateError('No interval $intervalId');
  }

  @override
  Future<PersonAttendance> add(
    String meetingId,
    String userId, {
    required DateTime joinedAt,
    required DateTime leftAt,
    required String reason,
  }) async {
    calls.add('add:$userId:${_minutes(joinedAt, leftAt)}:$reason');
    intervals[userId]!.add(
      _corrected('i-${_next++}', joinedAt, leftAt, reason),
    );
    return forPerson(meetingId, userId);
  }
}
