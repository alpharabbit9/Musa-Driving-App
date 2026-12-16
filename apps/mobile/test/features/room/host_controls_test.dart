import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/theme/app_colors.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/meetings/data/meetings_models.dart';
import 'package:musa_theory/features/meetings/data/moderation_models.dart';
import 'package:musa_theory/features/meetings/room/class_room_controller.dart';
import 'package:musa_theory/features/meetings/room/host_controls.dart';
import 'package:musa_theory/features/meetings/room/room_model.dart';
import 'package:musa_theory/features/meetings/room/room_sheets.dart';

import '../../helpers/fake_auth.dart';
import '../../helpers/fake_meetings.dart';
import '../../helpers/pump.dart';

/// A class room with a fixed set of people and no live connection.
class _FakeRoom extends ClassRoomController {
  _FakeRoom({required super.api, super.host})
    : super(
        meetingId: 'm-1',
        code: null,
        asHost: host != null,
        canMic: true,
        canCamera: true,
      );

  @override
  List<RoomPerson> people = [
    const RoomPerson(
      identity: 'user:in-1',
      name: 'Ben Ward',
      isHost: true,
      isLocal: true,
      micOn: true,
    ),
    const RoomPerson(
      identity: 'user:st-1',
      name: 'Amelia Clarke',
      isHost: false,
      isLocal: false,
      micOn: true,
      hasCamera: true,
    ),
    const RoomPerson(
      identity: 'user:in-2',
      name: 'Alex Morgan',
      isHost: true,
      isLocal: false,
      micOn: false,
    ),
  ];
}

void main() {
  setUpAll(UkTime.initialise);

  group('noticing what a host did', () {
    HostAct? step(
      HostActWatch watch, {
      bool allowed = true,
      bool on = true,
      bool wanted = true,
      bool settled = true,
    }) => watch.update(
      allowed: allowed,
      on: on,
      wanted: wanted,
      settled: settled,
    );

    test('muted: it went off though the person wanted it on', () {
      final watch = HostActWatch();
      expect(step(watch), isNull);
      expect(step(watch, on: false), HostAct.muted);
      // Said once.
      expect(step(watch, on: false), isNull);
    });

    test('not when they muted themself', () {
      final watch = HostActWatch();
      step(watch);
      expect(step(watch, on: false, settled: false), isNull);
      expect(step(watch, on: false, wanted: false), isNull);
    });

    test('not when it goes off and on during a reconnect', () {
      final watch = HostActWatch();
      step(watch);
      expect(step(watch, on: false, settled: false), isNull);
      expect(step(watch), isNull);
    });

    test('blocked and allowed again', () {
      final watch = HostActWatch();
      step(watch);
      expect(step(watch, allowed: false, on: false), HostAct.blocked);
      expect(step(watch, allowed: false, on: false, wanted: false), isNull);
      expect(step(watch, on: false, wanted: false), HostAct.allowed);
    });

    test('a first look never says anything', () {
      expect(step(HostActWatch(), allowed: false, on: false), isNull);
    });
  });

  group('the sheets', () {
    late FakeMeetingsApi api;

    Future<_FakeRoom> open(
      WidgetTester tester, {
      bool asHost = true,
      bool more = false,
    }) async {
      tester.view.physicalSize = const Size(1200, 3600);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      api = FakeMeetingsApi()
        ..viewer = (canManage: true, canRevoke: false, joinsAsHost: true)
        ..names['st-1'] = 'Amelia Clarke'
        ..add(
          id: 'm-1',
          title: 'Road signs',
          startsAt: DateTime.utc(2027, 6, 15, 17, 30),
          status: MeetingStatus.live,
        );
      final room = _FakeRoom(
        api: api,
        host: asHost
            ? HostControls(
                api: api,
                meetingId: 'm-1',
                settings: api.settings['m-1']!,
                locked: false,
              )
            : null,
      );
      addTearDown(room.dispose);
      await tester.pumpThemed(
        colors: AppColors.dark,
        Builder(
          builder: (context) => Center(
            child: TextButton(
              onPressed: () => more
                  ? showRoomMore(
                      context,
                      controller: room,
                      grid: false,
                      onToggleLayout: () {},
                    )
                  : showRoomPeople(context, room),
              child: const Text('Open'),
            ),
          ),
        ),
      );
      await tapLabel(tester, 'Open');
      return room;
    }

    testWidgets('students get a plain list', (tester) async {
      await open(tester, asHost: false);
      await tapLabel(tester, 'Amelia Clarke');
      expect(find.text('Can use in this class'), findsNothing);
      expect(api.calls, isEmpty);
    });

    testWidgets('a host mutes and blocks a student', (tester) async {
      await open(tester);
      // Hosts can't be controlled.
      await tapLabel(tester, 'Alex Morgan');
      expect(find.text('Can use in this class'), findsNothing);

      await tapLabel(tester, 'Amelia Clarke');
      await tapLabel(tester, 'Mute');
      expect(api.calls.last, 'mute:st-1:MICROPHONE');
      expect(find.text('Amelia Clarke is muted.'), findsWidgets);

      await tapLabel(tester, 'Microphone');
      expect(api.calls.last, 'permission:st-1:mic:false');
      await tapLabel(tester, 'Microphone');
      expect(api.calls.last, 'permission:st-1:mic:true');
      // Off for the whole class: not a per-student choice.
      expect(find.text('Off for all students'), findsWidgets);
    });

    testWidgets('removing asks first; blocking lets them back in later', (
      tester,
    ) async {
      final room = await open(tester);
      await tapLabel(tester, 'Amelia Clarke');
      await tapLabel(tester, 'Remove from class');
      expect(find.text('Remove Amelia Clarke?'), findsOneWidget);
      await tapLabel(tester, 'Cancel');
      expect(api.calls, isEmpty);

      await tapLabel(tester, 'Remove and block');
      await tester.enterText(find.byType(TextField), 'Playing music');
      await tester.tap(find.text('Remove and block').last);
      await tester.pumpSteps();
      expect(api.calls.single, 'remove:st-1:true:Playing music');
      room.people = room.people.where((p) => p.userId != 'st-1').toList();

      expect(find.text('Removed from this class'), findsOneWidget);
      await tapLabel(tester, 'Let back in');
      expect(api.calls.last, 'unban:st-1');
      expect(find.text('Removed from this class'), findsNothing);
    });

    testWidgets('a refusal is shown in the sheet', (tester) async {
      await open(tester);
      api.refuse = 'They aren’t in the class now.';
      await tapLabel(tester, 'Amelia Clarke');
      await tapLabel(tester, 'Mute');
      expect(find.text('They aren’t in the class now.'), findsWidgets);
    });

    testWidgets('lock, mute all and what students can use', (tester) async {
      await open(tester, more: true);
      await tapLabel(tester, 'Lock the class');
      expect(find.text('No one else can join'), findsOneWidget);
      await tapLabel(tester, 'Mute all students');
      expect(find.text('1 student muted.'), findsOneWidget);
      await tapLabel(tester, 'Camera');
      expect(api.calls, [
        'lock:m-1',
        'muteAll:m-1',
        'update:m-1:allowStudentCamera',
      ]);
    });

    testWidgets('they hold up: targets, labels, contrast, 200% text', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      await open(tester, more: true);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      await expectLater(tester, meetsGuideline(textContrastGuideline));
      await tester.binding.handlePopRoute();
      await tester.pumpSteps();

      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await open(tester);
      await tapLabel(tester, 'Amelia Clarke');
      expect(tester.takeException(), isNull);
      semantics.dispose();
    });
  });

  test('controls are read from the API’s shape', () {
    final controls = ClassControls.fromJson(const {
      'locked': true,
      'restricted': [
        {
          'user': {'id': 'st-1', 'name': 'Amelia Clarke'},
          'banned': true,
          'blocked': {'mic': true, 'camera': false, 'screenShare': false},
          'capabilities': {'mic': false, 'camera': true, 'screenShare': false},
        },
      ],
    });
    expect(controls.locked, isTrue);
    expect(controls.restricted['st-1']!.blocked, {ClassMedia.mic});
    expect(controls.restricted['st-1']!.banned, isTrue);
  });
}
