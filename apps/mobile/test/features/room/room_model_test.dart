import 'package:flutter_test/flutter_test.dart';
import 'package:livekit_client/livekit_client.dart' show DisconnectReason;
import 'package:musa_theory/features/meetings/data/meetings_models.dart';
import 'package:musa_theory/features/meetings/room/room_model.dart';

RoomPerson person(
  String name, {
  bool host = false,
  bool local = false,
  bool camera = false,
  bool screen = false,
  bool speaking = false,
  DateTime? spoke,
  bool mic = true,
}) => RoomPerson(
  identity: 'user:$name',
  name: name,
  isHost: host,
  isLocal: local,
  micOn: mic,
  isSpeaking: speaking,
  lastSpokeAt: spoke,
  hasCamera: camera,
  hasScreen: screen,
);

/// The class room's rules, apart from the live connection (plan.md
/// Phase 10): who is on stage, the strip and grid order, chat packets and
/// how a disconnect ends.
void main() {
  group('stage', () {
    test('a shared screen wins, a host’s before anyone else’s', () {
      final people = [
        person('Me', local: true, camera: true),
        person('Sam', screen: true),
        person('Ben', host: true, camera: true, screen: true),
      ];
      final stage = pickStage(people)!;
      expect(stage.kind, StageKind.screen);
      expect(stage.person.name, 'Ben');
    });

    test('my own screen share shows a notice, not a mirror', () {
      final stage = pickStage([
        person('Ben', host: true, local: true, screen: true),
        person('Sam', camera: true),
      ])!;
      expect(stage.kind, StageKind.ownScreen);
    });

    test('then the host’s camera, then whoever spoke last on camera', () {
      final now = DateTime(2026, 12, 15, 18);
      final withHost = [
        person('Me', local: true, camera: true),
        person('Ana', camera: true, speaking: true),
        person('Ben', host: true, camera: true),
      ];
      expect(pickStage(withHost)!.person.name, 'Ben');

      final noHostCamera = [
        person('Me', local: true, camera: true),
        person('Ben', host: true),
        person('Ana', camera: true, spoke: now),
        person('Cy', camera: true, spoke: now.add(const Duration(seconds: 5))),
      ];
      expect(pickStage(noHostCamera)!.person.name, 'Cy');
    });

    test('a host without video before other people; me only when alone', () {
      expect(
        pickStage([
          person('Me', local: true, camera: true),
          person('Ana'),
          person('Ben', host: true),
        ])!.person.name,
        'Ben',
      );
      final alone = pickStage([person('Me', local: true, camera: true)])!;
      expect(alone.person.isLocal, isTrue);
      expect(pickStage(const []), isNull);
    });
  });

  test('the strip drops the stage camera but keeps a screen sharer’s face', () {
    final people = [
      person('Zed'),
      person('Me', local: true),
      person('Ben', host: true, camera: true),
      person('Ana', camera: true),
    ];
    final byCamera = pickStage(people);
    expect(stripPeople(people, byCamera).map((p) => p.label), [
      'You',
      'Ana',
      'Zed',
    ]);

    final sharing = [...people, person('Sam', screen: true, camera: true)];
    final byScreen = pickStage(sharing);
    expect(byScreen!.kind, StageKind.screen);
    expect(stripPeople(sharing, byScreen).map((p) => p.label), [
      'You',
      'Ben',
      'Ana',
      'Sam',
      'Zed',
    ]);
  });

  test('the order: me, hosts, speaking, recent speakers, camera, name', () {
    final now = DateTime(2026, 12, 15, 18);
    final ordered = orderPeople([
      person('dave'),
      person('Cara', camera: true),
      person('Bo', spoke: now),
      person('Ali', speaking: true),
      person('Host', host: true),
      person('Me', local: true),
      person('Abe'),
    ]);
    expect(ordered.map((p) => p.label), [
      'You',
      'Host',
      'Ali',
      'Bo',
      'Cara',
      'Abe',
      'dave',
    ]);
  });

  test('grid pages hold six', () {
    final people = [for (var i = 0; i < 13; i++) person('P$i')];
    final pages = gridPages(people);
    expect(pages.map((p) => p.length), [6, 6, 1]);
    expect(gridPages(const []), isEmpty);
  });

  test('the person holding the phone is “You”', () {
    expect(person('Me', local: true).label, 'You');
  });

  group('chat packets', () {
    test('round-trip in LiveKit’s chat format', () {
      final sentAt = DateTime.fromMillisecondsSinceEpoch(1765821600000);
      final data = encodeChat(id: 'm1', text: 'Hello', sentAt: sentAt);
      final message = decodeChat(
        data,
        senderIdentity: 'user:1',
        senderName: 'Ana',
      )!;
      expect(message.id, 'm1');
      expect(message.text, 'Hello');
      expect(message.sentAt, sentAt);
      expect(message.senderName, 'Ana');
      expect(message.isMine, isFalse);
    });

    test('ignores junk and empty text, and cuts long text', () {
      expect(
        decodeChat([1, 2, 3], senderIdentity: 'x', senderName: 'X'),
        isNull,
      );
      expect(
        decodeChat(
          encodeChat(id: 'e', text: '   ', sentAt: DateTime.now()),
          senderIdentity: 'x',
          senderName: 'X',
        ),
        isNull,
      );
      final long = decodeChat(
        encodeChat(id: 'l', text: 'a' * 900, sentAt: DateTime.now()),
        senderIdentity: 'x',
        senderName: 'X',
      )!;
      expect(long.text.length, chatMaxLength);
    });
  });

  test('how a disconnect ends', () {
    expect(exitFor(DisconnectReason.clientInitiated), RoomExit.left);
    expect(exitFor(DisconnectReason.roomDeleted), RoomExit.ended);
    expect(exitFor(DisconnectReason.participantRemoved), RoomExit.removed);
    expect(exitFor(DisconnectReason.duplicateIdentity), RoomExit.otherDevice);
    expect(exitFor(DisconnectReason.signalingConnectionFailure), RoomExit.lost);
    expect(exitFor(null), RoomExit.lost);
  });

  test('the join answer carries the room connection when there is one', () {
    final json = {
      'eligible': true,
      'reason': null,
      'message': 'You can join this class.',
      'role': 'STUDENT',
      'opensAt': null,
      'meeting': {
        'id': 'm1',
        'title': 'Road signs',
        'status': 'LIVE',
        'startsAt': '2026-12-15T18:00:00.000Z',
        'endsAt': '2026-12-15T19:00:00.000Z',
      },
      'connection': {
        'url': 'wss://example.livekit.cloud',
        'token': 'jwt',
        'room': 'meeting-m1',
        'identity': 'user:u1',
        'expiresAt': '2026-12-15T18:10:00.000Z',
      },
    };
    final withRoom = JoinEligibility.fromJson(json);
    expect(withRoom.connection!.room, 'meeting-m1');
    expect(withRoom.connection!.expiresAt, DateTime.utc(2026, 12, 15, 18, 10));
    final without = JoinEligibility.fromJson({...json, 'connection': null});
    expect(without.connection, isNull);
  });
}
