import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/router/routes.dart';
import 'package:musa_theory/core/theme/app_colors.dart';
import 'package:musa_theory/core/theme/theme_controller.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/meetings/data/meetings_models.dart';
import 'package:musa_theory/features/meetings/room/class_room_controller.dart';
import 'package:musa_theory/features/meetings/room/class_room_screen.dart';
import 'package:musa_theory/features/meetings/room/host_controls.dart';
import 'package:musa_theory/features/meetings/room/room_model.dart';
import 'package:musa_theory/features/meetings/room/room_sheets.dart';

import '../helpers/fake_attendance.dart';
import '../helpers/fake_auth.dart';
import '../helpers/fake_meetings.dart';
import '../helpers/guidelines.dart';
import '../helpers/pump.dart';
import '../helpers/screen_world.dart';

/// The same checks as screen_audit_test.dart for the places a plain address
/// can't open: the steps of signing in, the blocked screen, the attendance
/// correction form, and the live class room with its sheets.
class _Room extends ClassRoomController {
  _Room({required super.api, required this.people, super.host})
    : super(
        meetingId: 'm-1',
        code: null,
        asHost: host != null,
        canMic: true,
        canCamera: true,
      );

  @override
  List<RoomPerson> people;
}

RoomPerson _person(
  String id,
  String name, {
  bool host = false,
  bool me = false,
  bool mic = false,
  bool speaking = false,
}) => RoomPerson(
  identity: 'user:$id',
  name: name,
  isHost: host,
  isLocal: me,
  micOn: mic,
  isSpeaking: speaking,
);

final _class = [
  _person('in-1', 'Ben Ward', host: true, me: true),
  _person('in-2', 'Alexandra Featherstonehaugh', host: true, mic: true),
  _person('st-1', 'Amelia Clarke', mic: true, speaking: true),
  for (var i = 2; i < 12; i++) _person('st-$i', 'Student Number $i'),
];

void main() {
  setUpAll(UkTime.initialise);

  void phone(WidgetTester tester, {double textScale = 1, bool tall = false}) {
    tester.view.physicalSize = Size(1080, tall ? 4800 : 2100);
    tester.view.devicePixelRatio = 3;
    tester.platformDispatcher.textScaleFactorTestValue = textScale;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  }

  /// Opens a step, then checks it at normal size in both themes and that it
  /// fits at 200% text.
  void audit(
    String name,
    Future<void> Function(WidgetTester tester, ThemeMode theme) open, {
    bool tall = true,
  }) {
    group(name, () {
      for (final theme in const [ThemeMode.light, ThemeMode.dark]) {
        testWidgets('${theme.name}: targets, labels and contrast', (
          tester,
        ) async {
          phone(tester, tall: tall);
          final semantics = tester.ensureSemantics();
          await open(tester, theme);
          expect(tester.takeException(), isNull);
          await expectAccessible(tester);
          semantics.dispose();
        });
      }
      testWidgets('200% text fits without overflow', (tester) async {
        phone(tester, textScale: 2, tall: tall);
        await open(tester, ThemeMode.light);
        final error = tester.takeException();
        expect(
          error,
          isNull,
          reason: error is FlutterError ? error.toStringDeep() : '$error',
        );
      });
    });
  }

  /// Large text pushes rows off a lazy list: scroll until [label] is built.
  Future<void> reach(WidgetTester tester, String label) async {
    for (var i = 0; i < 12 && find.text(label).evaluate().isEmpty; i++) {
      final screen = tester.view.physicalSize / tester.view.devicePixelRatio;
      await tester.dragFrom(
        Offset(screen.width / 2, screen.height * 0.7),
        const Offset(0, -200),
      );
      await tester.pumpSteps();
    }
  }

  Future<void> toCode(
    WidgetTester tester,
    ThemeMode theme,
    FakeAuthApi api,
  ) async {
    await tester.pumpMusaApp(
      api,
      FakeSecureStore(),
      preferences: {ThemeController.storageKey: theme.name},
    );
    await tester.enterText(find.byType(TextField), '07700 900123');
    await tapLabel(tester, 'Send code');
  }

  audit('code screen', (tester, theme) async {
    await toCode(tester, theme, FakeAuthApi());
    expect(find.text('Enter your code'), findsOneWidget);
  });

  audit('code screen after a wrong code', (tester, theme) async {
    final api = FakeAuthApi()
      ..onVerify = (_) => throw apiFailure(400, 'OTP_ATTEMPTS_EXCEEDED');
    await toCode(tester, theme, api);
    await tester.enterText(find.byType(TextField), '000000');
    await tester.pumpSteps();
  });

  audit('name step', (tester, theme) async {
    final api = FakeAuthApi()
      ..onVerify = (_) => SignInResult(
        newAccount: true,
        tokens: tokens(),
        me: fakeMe(
          status: AccountStatus.pendingApproval,
          scope: SessionScope.statusOnly,
          name: null,
        ),
      );
    await toCode(tester, theme, api);
    await tester.enterText(find.byType(TextField), '123456');
    await tester.pumpSteps();
    expect(find.text('Welcome'), findsOneWidget);
  });

  for (final code in [
    'ACTIVE_SESSION_EXISTS',
    'ACCOUNT_SUSPENDED',
    'ACCOUNT_REJECTED',
    'ACCOUNT_DEACTIVATED',
  ]) {
    audit('blocked: $code', (tester, theme) async {
      final api = FakeAuthApi()
        ..onVerify = (_) =>
            throw apiFailure(code == 'ACTIVE_SESSION_EXISTS' ? 409 : 403, code);
      await toCode(tester, theme, api);
      await tester.enterText(find.byType(TextField), '123456');
      await tester.pumpSteps();
      expect(find.text('Back to sign in'), findsOneWidget);
    });
  }

  audit('attendance correction', (tester, theme) async {
    await ScreenWorld(Who.admin).open(
      tester,
      Routes.classAttendancePerson(
        Role.admin,
        FakeAttendanceApi.meetingId,
        'st-2',
      ),
      theme: theme,
    );
    await reach(tester, 'Joined 18:05, leaving time unknown');
    await tapLabel(tester, 'Joined 18:05, leaving time unknown');
    await reach(tester, 'Save correction');
    await tapLabel(tester, 'Save correction');
    expect(find.textContaining('Give a short reason'), findsOneWidget);
  });

  /// The live room. It is always dark (people's faces, not the app, are the
  /// light on screen), but its colours come from the theme, so check both.
  Future<_Room> room(
    WidgetTester tester,
    ThemeMode theme, {
    List<RoomPerson>? people,
    bool asHost = true,
    bool grid = false,
  }) async {
    final api = FakeMeetingsApi()
      ..viewer = (canManage: true, canRevoke: false, joinsAsHost: asHost);
    final id = api.add(
      id: 'm-1',
      title: 'Road signs, markings and the Highway Code',
      startsAt: DateTime.utc(2027, 6, 15, 17, 30),
      status: MeetingStatus.live,
    );
    final detail = await api.meeting(id);
    final controller = _Room(
      api: api,
      people: people ?? _class,
      host: asHost
          ? HostControls(
              api: api,
              meetingId: 'm-1',
              settings: api.settings['m-1']!,
              locked: true,
            )
          : null,
    );
    addTearDown(controller.dispose);
    await tester.pumpThemed(
      colors: theme == ThemeMode.dark ? AppColors.dark : AppColors.light,
      scaffold: false,
      LiveRoom(
        controller: controller,
        meeting: detail.meeting,
        grid: grid,
        onToggleLayout: () {},
        onLeave: () {},
      ),
    );
    await tester.pumpSteps();
    return controller;
  }

  audit('live room, everyone', tall: false, (tester, theme) async {
    await room(tester, theme);
    expect(find.text('Leave'), findsOneWidget);
  });

  audit('live room, alone', tall: false, (tester, theme) async {
    await room(tester, theme, people: [_class.first]);
  });

  audit('live room, as a student', tall: false, (tester, theme) async {
    await room(
      tester,
      theme,
      asHost: false,
      people: [
        _person('st-1', 'Amelia Clarke', me: true),
        _person('in-1', 'Ben Ward', host: true, mic: true, speaking: true),
      ],
    );
  });

  audit('live room, grid', tall: false, (tester, theme) async {
    await room(tester, theme, grid: true);
  });

  audit('people sheet', tall: false, (tester, theme) async {
    final controller = await room(tester, theme);
    showRoomPeople(tester.element(find.byType(LiveRoom)), controller);
    await tester.pumpSteps();
    expect(find.textContaining('In the class'), findsWidgets);
  });

  audit('a student’s controls', tall: false, (tester, theme) async {
    final controller = await room(tester, theme);
    showRoomPeople(tester.element(find.byType(LiveRoom)), controller);
    await tester.pumpSteps();
    await reach(tester, 'Student Number 2');
    await tapLabel(tester, 'Student Number 2');
    expect(find.text('Can use in this class'), findsOneWidget);
  });

  audit('more sheet', tall: false, (tester, theme) async {
    final controller = await room(tester, theme);
    showRoomMore(
      tester.element(find.byType(LiveRoom)),
      controller: controller,
      grid: false,
      onToggleLayout: () {},
    );
    await tester.pumpSteps();
    expect(find.text('Lock the class'), findsOneWidget);
  });

  audit('chat sheet', tall: false, (tester, theme) async {
    final controller = await room(tester, theme);
    showRoomChat(tester.element(find.byType(LiveRoom)), controller);
    await tester.pumpSteps();
  });
}
