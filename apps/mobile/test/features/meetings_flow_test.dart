import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/admin/data/admin_api.dart';
import 'package:musa_theory/features/groups/data/groups_api.dart';
import 'package:musa_theory/features/meetings/data/meetings_api.dart';
import 'package:musa_theory/features/meetings/data/meetings_models.dart';
import 'package:timezone/timezone.dart' as tz;

import '../helpers/fake_admin.dart';
import '../helpers/fake_auth.dart';
import '../helpers/fake_groups.dart';
import '../helpers/fake_meetings.dart';

/// Classes, scheduling and join codes (plan.md Phase 6) in the real app,
/// over fake APIs.
void main() {
  setUpAll(UkTime.initialise);

  late FakeAuthApi auth;
  late FakeSecureStore store;
  late FakeGroupsApi groups;
  late FakeMeetingsApi meetings;
  late List<String> shared;

  /// 18:30 on 15 June 2027 in London (BST, so 17:30 UTC).
  final summerEvening = DateTime.utc(2027, 6, 15, 17, 30);

  void signInAs(Role role, {String name = 'Amelia Clarke'}) {
    auth = FakeAuthApi()..onMe = () => fakeMe(roles: [role], name: name);
  }

  setUp(() {
    signInAs(Role.student);
    store = FakeSecureStore()..seedTokens();
    groups = FakeGroupsApi();
    groups
      ..addGroup('Tuesday evenings', id: 'g-1')
      ..ownGroupIds = ['g-1'];
    meetings = FakeMeetingsApi()..groups['g-1'] = 'Tuesday evenings';
    shared = [];
  });

  Future<void> pump(WidgetTester tester) async {
    tester.view.physicalSize = const Size(1200, 7200);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpMusaApp(
      auth,
      store,
      meetings: meetings,
      overrides: [
        adminApiProvider.overrideWithValue(FakeAdminApi()),
        groupsApiProvider.overrideWithValue(groups),
        shareTextProvider.overrideWithValue((text, {subject}) async {
          shared.add(text);
        }),
      ],
    );
  }

  testWidgets('an instructor schedules a class, gets the join code and '
      'shares it (Phase 6 exit criterion)', (tester) async {
    signInAs(Role.instructor, name: 'Ben Ward');
    meetings.viewer = (canManage: true, canRevoke: false, joinsAsHost: true);
    await pump(tester);

    await tapLabel(tester, 'Schedule a class');
    expect(find.text('Schedule a class'), findsWidgets);

    // Nothing is sent until the group and title are filled in.
    await tapLabel(tester, 'Schedule class');
    expect(find.text('Choose a group.'), findsOneWidget);
    expect(find.text('Use 2 characters or more.'), findsOneWidget);
    expect(meetings.calls, isEmpty);

    await tapLabel(tester, 'Choose a group');
    await tester.tap(find.byKey(const ValueKey('pick-g-1')));
    await tester.pumpSteps();
    expect(find.text('Tuesday evenings'), findsOneWidget);
    await enterField(tester, 'Title', '  Road   signs ');
    await tapLabel(tester, '1 hour 30 minutes');
    // The footer says which UK clock applies.
    expect(find.textContaining('UK time (GMT)'), findsOneWidget);
    await tapLabel(tester, 'Schedule class');

    expect(meetings.calls, hasLength(1));
    expect(
      meetings.calls.single,
      startsWith('create:g-1:SCHEDULED:Road signs:'),
    );
    expect(meetings.calls.single, endsWith(':90'));

    // The code and its link, with Share and Copy.
    expect(find.text('Class scheduled'), findsOneWidget);
    final code = meetings.issued.single;
    expect(find.text(code), findsOneWidget);
    await tapLabel(tester, 'Share link and code');
    expect(shared.single, contains('/join/$code'));
    expect(shared.single, contains('Road signs'));
    expect(shared.single, contains('UK time'));
    await tapLabel(tester, 'Done');

    // Then the class itself, with its code shown as active, not repeated.
    expect(find.text('Road signs'), findsOneWidget);
    expect(find.text('Code active'), findsOneWidget);
    expect(find.text(code), findsNothing);
    expect(find.text('Start class'), findsOneWidget);
  });

  testWidgets('starting a class now goes live at once', (tester) async {
    signInAs(Role.instructor, name: 'Ben Ward');
    meetings.viewer = (canManage: true, canRevoke: false, joinsAsHost: true);
    await pump(tester);

    await tapLabel(tester, 'Start a class now');
    await tapLabel(tester, 'Choose a group');
    await tester.tap(find.byKey(const ValueKey('pick-g-1')));
    await tester.pumpSteps();
    await enterField(tester, 'Title', 'Hazard perception');
    expect(find.text('Starts as soon as you tap Start class.'), findsOne);
    await tapLabel(tester, 'Start class');

    expect(
      meetings.calls.single,
      'create:g-1:INSTANT:Hazard perception:now:60',
    );
    expect(find.text('Class started'), findsOneWidget);
    await tapLabel(tester, 'Done');
    expect(find.text('Live'), findsWidgets);
    expect(find.text('End class'), findsOneWidget);
    // Video is off on this server: no way into a room.
    expect(find.text('Enter class'), findsNothing);
  });

  testWidgets('a host enters a live class from its page when video is on', (
    tester,
  ) async {
    signInAs(Role.instructor, name: 'Ben Ward');
    meetings
      ..viewer = (canManage: true, canRevoke: false, joinsAsHost: true)
      ..videoEnabled = true
      ..add(id: 'm-1', title: 'Road signs', startsAt: summerEvening);
    await pump(tester);
    await tapLabel(tester, 'Road signs');
    // Scheduled: start it first.
    expect(find.text('Enter class'), findsNothing);
    await tapLabel(tester, 'Start class');
    expect(find.textContaining('Then tap Enter class'), findsOneWidget);
    await tapLabel(tester, 'Start class');
    expect(find.text('Enter class'), findsOneWidget);
  });

  testWidgets('a class running past its planned end can still be joined', (
    tester,
  ) async {
    meetings.add(
      id: 'm-1',
      title: 'Road signs',
      startsAt: DateTime.now().subtract(const Duration(minutes: 70)),
      status: MeetingStatus.live,
    );
    await pump(tester);

    expect(find.textContaining('was due to end'), findsOneWidget);
    await tapLabel(tester, 'Road signs');
    expect(find.text('Enter join code'), findsOneWidget);
  });

  testWidgets('a student sees the class at its UK time, BST in summer', (
    tester,
  ) async {
    meetings.add(id: 'm-1', title: 'Road signs', startsAt: summerEvening);
    await pump(tester);

    expect(find.text('Road signs'), findsOneWidget);
    expect(find.textContaining('18:30–19:30'), findsOneWidget);
    await tapLabel(tester, 'Road signs');

    expect(find.text('Tuesday 15 June 2027'), findsOneWidget);
    expect(find.text('18:30–19:30'), findsOneWidget);
    expect(find.text('UK time (BST), wherever you are.'), findsOneWidget);
    // Students never manage or see a code; they enter one.
    expect(find.text('Join code'), findsNothing);
    expect(find.text('Start class'), findsNothing);
    expect(find.byTooltip('Edit class'), findsNothing);
    expect(find.text('Enter join code'), findsOneWidget);
  });

  testWidgets('join code entry formats the code and explains each refusal', (
    tester,
  ) async {
    meetings
      ..add(id: 'm-1', title: 'Road signs', startsAt: summerEvening)
      ..onJoin = (id, code) => switch (code) {
        'ABCD-EFGH' => eligibility(
          eligible: false,
          reason: JoinDenial.codeInvalid,
          message: 'That code isn’t right. Check it with your instructor.',
        ),
        'QRST-UVWX' => eligibility(
          eligible: false,
          reason: JoinDenial.notOpenYet,
          message: 'This class isn’t open yet.',
          opensAt: summerEvening.subtract(const Duration(minutes: 15)),
        ),
        'BANN-EDXX' => eligibility(
          eligible: false,
          reason: JoinDenial.banned,
          message: 'You’ve been removed from this class.',
        ),
        _ => eligibility(eligible: true, message: 'You can join this class.'),
      };
    await pump(tester);
    await tapLabel(tester, 'Road signs');
    await tapLabel(tester, 'Enter join code');

    // Too short: checked on the phone, nothing sent.
    await enterField(tester, 'Join code', 'abc');
    await tapLabel(tester, 'Check code');
    expect(find.text('Enter all 8 characters of the code.'), findsOneWidget);
    expect(meetings.calls, isEmpty);

    // Typed in lower case without the dash: sent as ABCD-EFGH.
    await enterField(tester, 'Join code', 'abcdefgh');
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller!.text,
      'ABCD-EFGH',
    );
    await tapLabel(tester, 'Check code');
    expect(meetings.calls.last, 'join:m-1:ABCD-EFGH');
    expect(
      find.text('That code isn’t right. Check it with your instructor.'),
      findsOneWidget,
    );

    await enterField(tester, 'Join code', 'QRSTUVWX');
    await tapLabel(tester, 'Check code');
    expect(find.text('Not open yet'), findsOneWidget);
    expect(find.text('Opens Tue 15 Jun, 18:15 UK time.'), findsOneWidget);

    await enterField(tester, 'Join code', 'BANNEDXX');
    await tapLabel(tester, 'Check code');
    expect(find.text('You can’t join this class'), findsOneWidget);
    expect(find.text('You’ve been removed from this class.'), findsOneWidget);

    await enterField(tester, 'Join code', 'GOODCODE');
    await tapLabel(tester, 'Check code');
    expect(find.text('Code accepted'), findsOneWidget);
    // Video is off: no "Enter class", and the app says why.
    expect(find.text('Enter class'), findsNothing);
    expect(find.textContaining('aren’t switched on yet'), findsOneWidget);
  });

  testWidgets('with video on, an accepted code leads into the class room, '
      'which waits for the host to start', (tester) async {
    meetings
      ..videoEnabled = true
      ..add(id: 'm-1', title: 'Road signs', startsAt: summerEvening);
    await pump(tester);
    await tapLabel(tester, 'Road signs');
    await tapLabel(tester, 'Enter join code');
    await enterField(tester, 'Join code', 'GOODCODE');
    await tapLabel(tester, 'Check code');
    expect(find.text('Code accepted'), findsOneWidget);
    expect(find.textContaining('hasn’t started yet'), findsOneWidget);

    await tapLabel(tester, 'Enter class');
    // The pre-join check: students start with the microphone off, and
    // this class (like the fake's) doesn't let students use the camera.
    expect(find.text('Ready to join?'), findsOneWidget);
    expect(find.text('Before you go in'), findsOneWidget);
    expect(find.text('Off when you go in'), findsOneWidget);
    expect(find.text('Turned off for students in this class'), findsOneWidget);
    expect(
      find.text('Your instructor sees when you join and leave.'),
      findsOneWidget,
    );

    // Not live yet: the room asks again with the same code and waits.
    await tapLabel(tester, 'Enter class');
    expect(meetings.calls.last, 'join:m-1:GOOD-CODE');
    expect(find.text('Waiting for the class to start'), findsOneWidget);

    // While waiting it reads the class every 15–20 s, not the join
    // endpoint, whose limits are sized for joining...
    int joins() => meetings.calls.where((c) => c.startsWith('join:')).length;
    final before = joins();
    await tester.pump(const Duration(seconds: 21));
    expect(joins(), before);
    expect(find.text('Waiting for the class to start'), findsOneWidget);

    // ...and asks to join once the host has started it.
    await meetings.start('m-1');
    await tester.pump(const Duration(seconds: 21));
    expect(joins(), before + 1);
    expect(meetings.calls.last, 'join:m-1:GOOD-CODE');

    await tapLabel(tester, 'Stop waiting');
    expect(find.text('Waiting for the class to start'), findsNothing);
    expect(find.text('Enter class'), findsOneWidget);
  });

  testWidgets('an admin makes a new join code, then revokes it', (
    tester,
  ) async {
    signInAs(Role.admin, name: 'Alex Morgan');
    meetings
      ..viewer = (canManage: true, canRevoke: true, joinsAsHost: true)
      ..add(id: 'm-1', title: 'Road signs', startsAt: summerEvening);
    await pump(tester);
    await tapLabel(tester, 'Road signs');

    expect(find.text('Code active'), findsOneWidget);
    await tapLabel(tester, 'Make a new code');
    expect(find.text('Make a new join code?'), findsOneWidget);
    await tapLabel(tester, 'Make new code');
    expect(meetings.calls, ['rotate:m-1']);
    expect(find.text('New join code'), findsOneWidget);
    await tapLabel(tester, 'Share link and code');
    expect(shared.single, contains(meetings.issued.single));
    await tapLabel(tester, 'Done');

    await tapLabel(tester, 'Revoke code');
    expect(find.text('Revoke the join code?'), findsOneWidget);
    await tapLabel(tester, 'Revoke code');
    expect(meetings.calls.last, 'revoke:m-1');
    expect(find.text('Join code revoked'), findsOneWidget);
    expect(find.text('No working code'), findsOneWidget);
    expect(find.text('Revoke code'), findsNothing);
  });

  testWidgets('an instructor can’t revoke, and cancels with a reason', (
    tester,
  ) async {
    signInAs(Role.instructor, name: 'Ben Ward');
    meetings
      ..viewer = (canManage: true, canRevoke: false, joinsAsHost: true)
      ..add(id: 'm-1', title: 'Road signs', startsAt: summerEvening);
    await pump(tester);
    await tapLabel(tester, 'Road signs');

    expect(find.text('Revoke code'), findsNothing);
    await tapLabel(tester, 'Cancel class');
    expect(find.text('Cancel Road signs?'), findsOneWidget);
    await tester.enterText(
      find.descendant(
        of: find.byType(Dialog),
        matching: find.byType(TextField),
      ),
      'Instructor unwell',
    );
    await tapLabel(tester, 'Cancel class');

    expect(meetings.calls, ['cancel:m-1:Instructor unwell']);
    expect(find.text('Class cancelled'), findsOneWidget);
    expect(find.text('Cancelled'), findsWidgets);
    expect(find.text('Instructor unwell'), findsOneWidget);
    // A cancelled class can't be started, edited or cancelled again.
    expect(find.text('Start class'), findsNothing);
    expect(find.byTooltip('Edit class'), findsNothing);
    expect(find.text('Enter join code'), findsNothing);
  });

  testWidgets('the week view lists the chosen day and moves by week', (
    tester,
  ) async {
    final today = UkTime.toLondon(DateTime.now());
    final noon = tz.TZDateTime(
      UkTime.london,
      today.year,
      today.month,
      today.day,
      12,
    );
    meetings.add(id: 'm-1', title: 'Road signs', startsAt: noon);
    await pump(tester);
    await tester.tap(find.text('Classes').last);
    await tester.pumpSteps();
    await tapLabel(tester, 'Week');

    expect(find.text('Road signs'), findsOneWidget);
    expect(find.text('12:00–13:00'), findsNothing); // shown in the subtitle
    expect(find.textContaining('12:00–13:00'), findsOneWidget);
    // Screen readers hear the day and its count, and can pick it.
    final todayCell = find.bySemanticsLabel(RegExp(r', today, 1 class$'));
    expect(
      tester.getSemantics(todayCell),
      isSemantics(isButton: true, isSelected: true, hasTapAction: true),
    );

    await tester.tap(find.byTooltip('Next week'));
    await tester.pumpSteps();
    expect(find.text('No classes this day'), findsOneWidget);
    await tester.tap(find.byTooltip('Previous week'));
    await tester.pumpSteps();
    expect(find.text('Road signs'), findsOneWidget);
  });

  testWidgets('Classes screens meet the tap-target, label and contrast '
      'guidelines', (tester) async {
    final handle = tester.ensureSemantics();
    signInAs(Role.instructor, name: 'Ben Ward');
    meetings
      ..viewer = (canManage: true, canRevoke: false, joinsAsHost: true)
      ..add(id: 'm-1', title: 'Road signs', startsAt: summerEvening);
    await pump(tester);
    await tester.tap(find.text('Classes').last);
    await tester.pumpSteps();
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(textContrastGuideline));

    await tapLabel(tester, 'Week');
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(textContrastGuideline));

    await tapLabel(tester, 'Upcoming');
    await tapLabel(tester, 'Road signs');
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(textContrastGuideline));
    handle.dispose();
  });

  test('statuses read as words, not just colours', () {
    expect(MeetingStatus.values.map((s) => s.label), [
      'Scheduled',
      'Live',
      'Finished',
      'Cancelled',
    ]);
  });
}
