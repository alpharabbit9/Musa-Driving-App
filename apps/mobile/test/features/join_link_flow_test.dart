import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/app.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/router/join_link.dart';
import 'package:musa_theory/core/router/splash_continued.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/admin/data/admin_api.dart';
import 'package:musa_theory/features/groups/data/groups_api.dart';
import 'package:musa_theory/features/meetings/data/meetings_api.dart';
import 'package:musa_theory/features/meetings/data/meetings_models.dart';
import 'package:musa_theory/features/meetings/room/class_room_screen.dart';

import '../helpers/fake_admin.dart';
import '../helpers/fake_auth.dart';
import '../helpers/fake_groups.dart';
import '../helpers/fake_meetings.dart';
import '../helpers/guidelines.dart';

/// Joining with a code alone, and class links that open the app (plan.md
/// Phase 13, ADR-011), in the real app over fake APIs.
void main() {
  setUpAll(UkTime.initialise);

  const link = 'https://join.example.test/join/ABCD-EFGH';

  late FakeAuthApi auth;
  late FakeSecureStore store;
  late FakeMeetingsApi meetings;
  late List<String> shared;

  setUp(() {
    auth = FakeAuthApi()..onMe = fakeMe;
    store = FakeSecureStore()..seedTokens();
    shared = [];
    meetings = FakeMeetingsApi()
      ..videoEnabled = true
      ..add(
        id: 'm-1',
        title: 'Road signs',
        startsAt: DateTime.utc(2027, 6, 15, 17, 30),
        status: MeetingStatus.live,
      )
      ..byCode['ABCD-EFGH'] = 'm-1';
  });

  Future<void> pump(WidgetTester tester, {bool splashContinued = true}) async {
    tester.view.physicalSize = const Size(1200, 5400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpMusaApp(
      auth,
      store,
      meetings: meetings,
      splashContinued: splashContinued,
      overrides: [
        adminApiProvider.overrideWithValue(FakeAdminApi()),
        groupsApiProvider.overrideWithValue(FakeGroupsApi()),
        shareTextProvider.overrideWithValue((text, {subject}) async {
          shared.add(text);
        }),
      ],
    );
  }

  /// The phone hands the running app a link, as Android and iOS do.
  Future<void> openLink(WidgetTester tester, [String url = link]) async {
    final message = const JSONMethodCodec().encodeMethodCall(
      MethodCall('pushRouteInformation', {'location': url, 'state': null}),
    );
    unawaited(
      tester.binding.defaultBinaryMessenger.handlePlatformMessage(
        'flutter/navigation',
        message,
        (_) {},
      ),
    );
    await tester.pumpSteps();
  }

  /// The app is started by tapping a link.
  void coldStartWith(WidgetTester tester, String url) {
    tester.platformDispatcher.defaultRouteNameTestValue = url;
    addTearDown(tester.platformDispatcher.clearDefaultRouteNameTestValue);
  }

  test('reads the code from a link however it was copied', () {
    expect(joinCodeFromPath('/join/ABCD-EFGH'), 'ABCD-EFGH');
    expect(joinCodeFromPath('/join/abcdefgh'), 'ABCD-EFGH');
    expect(joinCodeFromPath('/join/ABCD-EFGH/'), 'ABCD-EFGH');
    expect(joinCodeFromPath('/join/ABCD%20EFGH'), 'ABCD-EFGH');
    expect(joinCodeFromPath('/join/ABCD'), isNull);
    expect(joinCodeFromPath('/join/%zz'), isNull);
    expect(joinCodeFromPath('/student/classes'), isNull);
  });

  test('a held link is taken once', () {
    final links = JoinLinks()..hold('/join/ABCD-EFGH');
    expect(links.waiting, isTrue);
    expect(links.take(), 'ABCD-EFGH');
    expect(links.waiting, isFalse);
    expect(links.take(), isNull);
  });

  testWidgets('a student joins from Home with the code alone', (tester) async {
    await pump(tester);
    await tapLabel(tester, 'Join with a code');
    await enterField(tester, 'Join code', 'wrongone');
    await tapLabel(tester, 'Check code');
    expect(find.text('That code doesn’t match a class.'), findsOneWidget);
    expect(find.text('Enter class'), findsNothing);

    await enterField(tester, 'Join code', 'abcdefgh');
    await tapLabel(tester, 'Check code');
    expect(meetings.calls.last, 'joinByCode:ABCD-EFGH');
    expect(find.text('Code accepted'), findsOneWidget);
    expect(find.text('Road signs'), findsOneWidget);
    await tapLabel(tester, 'Enter class');
    expect(find.byType(ClassRoomScreen), findsOneWidget);
    expect(
      tester.widget<ClassRoomScreen>(find.byType(ClassRoomScreen)).code,
      'ABCD-EFGH',
    );
  });

  testWidgets('Classes has it too, for students and hosts', (tester) async {
    await pump(tester);
    await tapLabel(tester, 'Classes');
    await tapLabel(tester, 'Join with a code');
    expect(find.text('Check code'), findsOneWidget);
  });

  testWidgets('a student outside the group is refused without the class '
      'page', (tester) async {
    meetings.onJoin = (_, _) => eligibility(
      eligible: false,
      reason: JoinDenial.notEnrolled,
      message: 'You’re not in this class’s group.',
    );
    await pump(tester);
    await openLink(tester);
    expect(find.text('You can’t join this class'), findsOneWidget);
    expect(find.text('You’re not in this class’s group.'), findsOneWidget);
    expect(find.text('Enter class'), findsNothing);
  });

  testWidgets('a host’s code leads to the class page to start it', (
    tester,
  ) async {
    auth.onMe = () => fakeMe(roles: [Role.instructor]);
    meetings
      ..viewer = (canManage: true, canRevoke: false, joinsAsHost: true)
      ..add(
        id: 'm-2',
        title: 'Roundabouts',
        startsAt: DateTime.utc(2027, 6, 16, 17, 30),
      )
      ..byCode['QRST-UVWX'] = 'm-2';
    await pump(tester);
    await openLink(tester, 'https://join.example.test/join/QRST-UVWX');
    await tapLabel(tester, 'Open class to start it');
    expect(find.text('Start class'), findsOneWidget);
  });

  testWidgets('signed in: a link opens the class, once', (tester) async {
    await pump(tester);
    await openLink(tester);
    expect(meetings.calls, ['joinByCode:ABCD-EFGH']);
    expect(find.text('Code accepted'), findsOneWidget);

    // Back, and moving on, never opens it again.
    await tapLabel(tester, 'Home');
    await tapLabel(tester, 'Join with a code');
    expect(meetings.calls, ['joinByCode:ABCD-EFGH']);
  });

  testWidgets('a second link replaces the first on the open screen', (
    tester,
  ) async {
    meetings
      ..add(
        id: 'm-2',
        title: 'Roundabouts',
        startsAt: DateTime.utc(2027, 6, 16, 17, 30),
      )
      ..byCode['QRST-UVWX'] = 'm-2';
    await pump(tester);
    await openLink(tester);
    await openLink(tester, 'https://join.example.test/join/QRST-UVWX');
    expect(meetings.calls, ['joinByCode:ABCD-EFGH', 'joinByCode:QRST-UVWX']);
    expect(find.text('Roundabouts'), findsOneWidget);
  });

  testWidgets('a link with half a code asks for the code', (tester) async {
    await pump(tester);
    await openLink(tester, 'https://join.example.test/join/ABCD');
    expect(find.textContaining('doesn’t have a full code'), findsOneWidget);
    expect(meetings.calls, isEmpty);
  });

  testWidgets('cold start: the link waits for Continue, then opens', (
    tester,
  ) async {
    coldStartWith(tester, link);
    await pump(tester, splashContinued: false);
    expect(meetings.calls, isEmpty);

    final app = tester.element(find.byType(MusaApp));
    ProviderScope.containerOf(app)
        .read(splashContinuedProvider.notifier)
        .proceed();
    await tester.pumpSteps();
    expect(meetings.calls, ['joinByCode:ABCD-EFGH']);
    expect(find.text('Code accepted'), findsOneWidget);
  });

  testWidgets('signed out: the link waits through sign-in', (tester) async {
    store = FakeSecureStore();
    coldStartWith(tester, link);
    await pump(tester);
    expect(find.text('Sign in, then we’ll open your class.'), findsOneWidget);
    expect(meetings.calls, isEmpty);

    await tester.enterText(find.byType(TextField), '07700 900123');
    await tapLabel(tester, 'Send code');
    await tester.enterText(find.byType(TextField), '123456');
    await tester.pumpSteps();
    expect(meetings.calls, ['joinByCode:ABCD-EFGH']);
    expect(find.text('Road signs'), findsOneWidget);
  });

  testWidgets('waiting for approval: the link stays closed', (tester) async {
    auth.onMe = () => fakeMe(
      status: AccountStatus.pendingApproval,
      scope: SessionScope.statusOnly,
    );
    await pump(tester);
    await openLink(tester);
    expect(meetings.calls, isEmpty);
    expect(find.text('Check code'), findsNothing);
    final app = tester.element(find.byType(MusaApp));
    expect(
      ProviderScope.containerOf(app).read(joinLinksProvider).waiting,
      isTrue,
    );
  });

  testWidgets('a host shares the link and code at any time', (tester) async {
    auth.onMe = () => fakeMe(roles: [Role.instructor], name: 'Ben Ward');
    meetings
      ..viewer = (canManage: true, canRevoke: false, joinsAsHost: true)
      ..shared['m-1'] = IssuedJoinCode(
        code: 'ABCD-EFGH',
        link: link,
        createdAt: DateTime.utc(2026, 12, 1),
      );
    await pump(tester);
    await tapLabel(tester, 'Road signs');
    await tapLabel(tester, 'Share link and code');
    expect(meetings.calls, ['code:m-1']);
    expect(find.text('ABCD-EFGH'), findsOneWidget);
    expect(find.text('join.example.test/join/ABCD-EFGH'), findsOneWidget);
    await tester.tap(find.text('Share link and code').last);
    await tester.pumpSteps();
    expect(shared.single, contains(link));
    expect(shared.single, contains('enter the code ABCD-EFGH'));
  });

  testWidgets('an old code that can’t be shown says to make a new one', (
    tester,
  ) async {
    auth.onMe = () => fakeMe(roles: [Role.instructor], name: 'Ben Ward');
    meetings.viewer = (canManage: true, canRevoke: false, joinsAsHost: true);
    await pump(tester);
    await tapLabel(tester, 'Road signs');
    await tapLabel(tester, 'Share link and code');
    expect(find.textContaining('before codes could be shown'), findsOneWidget);
  });

  testWidgets('blocked by the website: says where and how long', (
    tester,
  ) async {
    auth.onVerify = (_) => throw apiFailure(
      409,
      'ACTIVE_SESSION_EXISTS',
      details: {'signedInOn': 'WEB'},
    );
    store = FakeSecureStore();
    await pump(tester);
    await tester.enterText(find.byType(TextField), '07700 900123');
    await tapLabel(tester, 'Send code');
    await tester.enterText(find.byType(TextField), '123456');
    await tester.pumpSteps();
    expect(find.text('Signed in on the website'), findsOneWidget);
    expect(find.textContaining('30 minutes'), findsOneWidget);
  });

  testWidgets('the found class meets the tap-target, label and contrast '
      'guidelines', (tester) async {
    final handle = tester.ensureSemantics();
    await pump(tester);
    await openLink(tester);
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(textContrastGuideline));
    await expectLater(tester, meetsGuideline(buttonsWorkGuideline));
    handle.dispose();
  });
}
