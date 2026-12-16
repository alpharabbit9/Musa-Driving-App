import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/router/routes.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/attendance/attendance_widgets.dart';
import 'package:musa_theory/features/attendance/correct_attendance_screen.dart';
import 'package:musa_theory/features/attendance/data/attendance_models.dart';

import '../helpers/fake_attendance.dart';
import '../helpers/fake_auth.dart';
import '../helpers/screen_world.dart';

/// Attendance screens (plan.md Phase 11; S7, I9, I10, A9) in the real app,
/// over a fake API.
void main() {
  setUpAll(UkTime.initialise);

  Future<ScreenWorld> open(
    WidgetTester tester,
    Who who,
    String location, {
    void Function(FakeAttendanceApi api)? arrange,
  }) async {
    tester.view.physicalSize = const Size(1200, 5400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final world = ScreenWorld(who);
    arrange?.call(world.attendance);
    await world.open(tester, location, theme: ThemeMode.light);
    return world;
  }

  testWidgets('a student sees their own results from Home', (tester) async {
    await open(tester, Who.student, Routes.studentHome);
    await tapLabel(tester, 'My attendance');
    expect(find.text('Hazard perception'), findsOneWidget);
    expect(find.textContaining('96% · 58 of 60 min'), findsOneWidget);
    expect(find.text('Present'), findsWidgets);
    expect(find.text('1 class'), findsOneWidget);
  });

  testWidgets('a student is told the school is checking, not what to check', (
    tester,
  ) async {
    await open(
      tester,
      Who.student,
      Routes.attendance(Role.student),
      arrange: (api) => api.threshold = null,
    );
    expect(find.textContaining('still being checked'), findsOneWidget);
    expect(find.text('To check'), findsNothing);
  });

  testWidgets('an instructor goes from the class list to one student', (
    tester,
  ) async {
    await open(tester, Who.instructor, Routes.attendance(Role.instructor));
    expect(find.textContaining('1 of 3 present'), findsOneWidget);
    expect(find.text('1 to check'), findsOneWidget);

    await tapLabel(tester, 'Hazard perception');
    expect(find.text('Oliver Bennett'), findsOneWidget);
    expect(find.text('Didn’t join'), findsOneWidget);
    expect(find.textContaining('An admin checks'), findsOneWidget);

    await tapLabel(tester, 'Amelia Clarke');
    expect(find.text('18:00 – 18:25'), findsOneWidget);
    expect(find.text('18:27 – 19:00'), findsOneWidget);
    expect(
      find.textContaining('Present means 75% of the class'),
      findsOneWidget,
    );
    // Only admins correct.
    expect(find.text('Add a missing time'), findsNothing);

    await tapLabel(tester, 'All their classes');
    expect(find.text('Amelia Clarke'), findsOneWidget);
    expect(find.textContaining('96%'), findsOneWidget);
  });

  testWidgets('the class list filters and searches', (tester) async {
    await open(
      tester,
      Who.instructor,
      Routes.attendance(Role.instructor),
      arrange: (api) => api.intervals['st-2']!.clear(),
    );
    await tapLabel(tester, 'To check');
    expect(find.text('Nothing to check'), findsOneWidget);
    await tapLabel(tester, 'All classes');
    await tester.enterText(find.byType(TextField), 'motorway');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpSteps();
    expect(find.text('No class with that title'), findsOneWidget);
  });

  testWidgets('a class filters by result', (tester) async {
    await open(
      tester,
      Who.admin,
      Routes.classAttendance(Role.admin, FakeAttendanceApi.meetingId),
    );
    await tester.tap(find.text('Absent').last);
    await tester.pumpSteps();
    // The chip row comes before the rows, so pick the chip by its place.
    expect(find.text('Rhys Evans'), findsOneWidget);
  });

  testWidgets('a live class shows who is in it now', (tester) async {
    await open(
      tester,
      Who.instructor,
      Routes.classAttendance(Role.instructor, FakeAttendanceApi.meetingId),
      arrange: (api) => api.state = AttendanceState.live,
    );
    expect(find.textContaining('Figures so far'), findsOneWidget);
    expect(find.text('In class'), findsOneWidget);
    expect(find.text('Absent'), findsNothing);
  });

  testWidgets('an admin corrects an uncertain time, with a reason', (
    tester,
  ) async {
    final world = await open(
      tester,
      Who.admin,
      Routes.classAttendancePerson(
        Role.admin,
        FakeAttendanceApi.meetingId,
        'st-2',
      ),
    );
    expect(find.text('To check'), findsOneWidget);
    await tapLabel(tester, 'Joined 18:05, leaving time unknown');

    // The end of the class is offered as the leaving time.
    expect(find.text('18:05'), findsOneWidget);
    expect(find.text('19:00'), findsOneWidget);
    await tapLabel(tester, 'Save correction');
    expect(find.textContaining('Give a short reason'), findsOneWidget);
    expect(world.attendance.calls, isEmpty);

    await tester.enterText(find.byType(TextField), 'Instructor confirmed');
    await tapLabel(tester, 'Save correction');
    expect(world.attendance.calls, ['correct:i-3:5-60:Instructor confirmed']);
    expect(find.text('18:05 – 19:00'), findsOneWidget);
    expect(find.text('Present'), findsOneWidget);
    expect(find.textContaining('Corrected by Alex Morgan'), findsOneWidget);
    expect(find.textContaining('Oliver Bennett: 91%'), findsOneWidget);
  });

  testWidgets('an admin stops a time counting and adds a missing one', (
    tester,
  ) async {
    final world = await open(
      tester,
      Who.admin,
      Routes.classAttendancePerson(
        Role.admin,
        FakeAttendanceApi.meetingId,
        'st-1',
      ),
    );
    await tapLabel(tester, '18:27 – 19:00');
    await tapLabel(tester, 'Count this time');
    await tester.enterText(find.byType(TextField), 'Not them');
    await tapLabel(tester, 'Save correction');
    expect(world.attendance.calls.single, 'correct:i-2:27-27:Not them');
    expect(find.text('Joined 18:27, not counted'), findsOneWidget);
    expect(find.text('Absent'), findsOneWidget);

    await tapLabel(tester, 'Add a missing time');
    await tester.enterText(find.byType(TextField), 'Shared a phone');
    await tapLabel(tester, 'Add time');
    expect(world.attendance.calls.last, 'add:st-1:0-60:Shared a phone');
  });

  test('labels never round up to the minimum', () {
    expect(percentLabel(74.99), '74%');
    expect(percentLabel(75), '75%');
    expect(attendedLabel(3599, 3600), '59 of 60 min');
  });

  test(
    'a picked time lands on the class’s day, or the next after midnight',
    () {
      final evening = DateTime.utc(2026, 7, 1, 17); // 18:00 BST
      expect(
        instantInClass(const TimeOfDay(hour: 18, minute: 30), evening).toUtc(),
        DateTime.utc(2026, 7, 1, 17, 30),
      );
      final late = DateTime.utc(2026, 12, 1, 23, 30);
      expect(
        instantInClass(const TimeOfDay(hour: 0, minute: 20), late).toUtc(),
        DateTime.utc(2026, 12, 2, 0, 20),
      );
      expect(
        instantInClass(const TimeOfDay(hour: 23, minute: 0), late).toUtc(),
        DateTime.utc(2026, 12, 1, 23),
      );
    },
  );
}
