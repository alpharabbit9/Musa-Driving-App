import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:livekit_client/livekit_client.dart';

/// The class room's view of the people in it, the chat format and the
/// layout rules, kept free of the live connection so they can be tested.

/// One person in the room, as the screen draws them.
@immutable
class RoomPerson {
  const RoomPerson({
    required this.identity,
    required this.name,
    required this.isHost,
    required this.isLocal,
    required this.micOn,
    this.photoUrl,
    this.isSpeaking = false,
    this.lastSpokeAt,
    this.camera,
    this.screen,
    this.hasCamera = false,
    this.hasScreen = false,
  });

  /// Reads what the screen needs from a LiveKit participant. The host role
  /// and the photo link come from the token's attributes, set by the API.
  factory RoomPerson.from(Participant participant, {required bool isLocal}) {
    VideoTrack? video(TrackSource source) {
      for (final publication in participant.videoTrackPublications) {
        if (publication.source != source || publication.muted) continue;
        final track = publication.track;
        if (track is VideoTrack) return track;
      }
      return null;
    }

    bool publishing(TrackSource source) => participant.videoTrackPublications
        .any((p) => p.source == source && !p.muted);

    final name = participant.name.trim();
    return RoomPerson(
      identity: participant.identity,
      name: name.isEmpty ? 'Participant' : name,
      isHost: participant.attributes['role'] == 'host',
      photoUrl: participant.attributes['photo'],
      isLocal: isLocal,
      micOn: participant.isMicrophoneEnabled(),
      isSpeaking: participant.isSpeaking,
      lastSpokeAt: participant.lastSpokeAt,
      camera: video(TrackSource.camera),
      screen: video(TrackSource.screenShareVideo),
      hasCamera: publishing(TrackSource.camera),
      hasScreen: publishing(TrackSource.screenShareVideo),
    );
  }

  final String identity;

  /// The account id: the API makes identities `user:<id>`.
  String? get userId =>
      identity.startsWith('user:') ? identity.substring(5) : null;

  final String name;
  final bool isHost;
  final bool isLocal;
  final bool micOn;

  /// Their profile photo, shown while the camera is off.
  final String? photoUrl;
  final bool isSpeaking;
  final DateTime? lastSpokeAt;

  /// The camera picture, when it is on and received. Null otherwise.
  final VideoTrack? camera;

  /// The shared screen, when this person shares one and it is received.
  final VideoTrack? screen;

  /// True while the camera or screen is published, even before the
  /// picture arrives (and in tests, where there is no picture).
  final bool hasCamera;
  final bool hasScreen;

  /// "You" for the person holding the phone.
  String get label => isLocal ? 'You' : name;
}

/// What fills the large area of the focus layout.
enum StageKind {
  /// Someone else's shared screen.
  screen,

  /// This phone is sharing its screen: a notice, not a mirror of itself.
  ownScreen,

  /// A person's camera (or their initials when it is off).
  person,
}

@immutable
class Stage {
  const Stage(this.kind, this.person);
  final StageKind kind;
  final RoomPerson person;
}

/// Who goes on the stage, in order of preference:
/// 1. a shared screen from someone else (a host's first);
/// 2. this phone's own screen share;
/// 3. a host's camera, then whoever spoke last with their camera on;
/// 4. a host without video, then anyone else;
/// 5. the person holding the phone, when they are alone.
Stage? pickStage(List<RoomPerson> people) {
  final others = people.where((p) => !p.isLocal).toList();
  final local = people.where((p) => p.isLocal).firstOrNull;

  final sharing = others.where((p) => p.hasScreen).toList()
    ..sort((a, b) => _hostFirst(a, b));
  if (sharing.isNotEmpty) return Stage(StageKind.screen, sharing.first);
  if (local != null && local.hasScreen) {
    return Stage(StageKind.ownScreen, local);
  }

  final hostWithCamera = others.where((p) => p.isHost && p.hasCamera);
  if (hostWithCamera.isNotEmpty) {
    return Stage(StageKind.person, hostWithCamera.first);
  }
  final withCamera = others.where((p) => p.hasCamera).toList()
    ..sort(_recentSpeakerFirst);
  if (withCamera.isNotEmpty) return Stage(StageKind.person, withCamera.first);

  final host = others.where((p) => p.isHost);
  if (host.isNotEmpty) return Stage(StageKind.person, host.first);
  if (others.isNotEmpty) {
    final sorted = [...others]..sort(_recentSpeakerFirst);
    return Stage(StageKind.person, sorted.first);
  }
  return local == null ? null : Stage(StageKind.person, local);
}

/// Everyone for the strip under the stage: the stage person drops out
/// when the stage shows their camera (a shared screen keeps the sharer's
/// face in the strip). Order: you, hosts, then whoever spoke most
/// recently, then cameras on, then by name.
List<RoomPerson> stripPeople(List<RoomPerson> people, Stage? stage) {
  final skip = stage?.kind == StageKind.person ? stage!.person.identity : null;
  return orderPeople(people.where((p) => p.identity != skip).toList());
}

/// The order used by the strip, the grid and the people list.
List<RoomPerson> orderPeople(List<RoomPerson> people) =>
    [...people]..sort((a, b) {
      if (a.isLocal != b.isLocal) return a.isLocal ? -1 : 1;
      final host = _hostFirst(a, b);
      if (host != 0) return host;
      final spoke = _recentSpeakerFirst(a, b);
      if (spoke != 0) return spoke;
      if (a.hasCamera != b.hasCamera) return a.hasCamera ? -1 : 1;
      return a.name.toLowerCase().compareTo(b.name.toLowerCase());
    });

int _hostFirst(RoomPerson a, RoomPerson b) =>
    a.isHost == b.isHost ? 0 : (a.isHost ? -1 : 1);

int _recentSpeakerFirst(RoomPerson a, RoomPerson b) {
  if (a.isSpeaking != b.isSpeaking) return a.isSpeaking ? -1 : 1;
  final at = a.lastSpokeAt;
  final bt = b.lastSpokeAt;
  if (at == null && bt == null) return 0;
  if (at == null) return 1;
  if (bt == null) return -1;
  return bt.compareTo(at);
}

/// Splits [people] into grid pages of [perPage].
List<List<RoomPerson>> gridPages(List<RoomPerson> people, {int perPage = 6}) {
  final pages = <List<RoomPerson>>[];
  for (var i = 0; i < people.length; i += perPage) {
    pages.add(
      people.sublist(
        i,
        i + perPage > people.length ? people.length : i + perPage,
      ),
    );
  }
  return pages;
}

/// Chat travels over LiveKit's data channel on LiveKit's own chat topic and
/// format, so a future web client built on LiveKit's components reads it
/// too. Only people in the room see a message; nothing is stored.
const chatTopic = 'lk-chat-topic';

/// The longest message the app sends or shows.
const chatMaxLength = 500;

@immutable
class RoomChatMessage {
  const RoomChatMessage({
    required this.id,
    required this.senderIdentity,
    required this.senderName,
    required this.text,
    required this.sentAt,
    required this.isMine,
  });

  final String id;
  final String senderIdentity;
  final String senderName;
  final String text;
  final DateTime sentAt;
  final bool isMine;
}

List<int> encodeChat({
  required String id,
  required String text,
  required DateTime sentAt,
}) => utf8.encode(
  jsonEncode({
    'id': id,
    'timestamp': sentAt.millisecondsSinceEpoch,
    'message': text,
  }),
);

/// Reads a chat packet; null when it isn't one (or is empty). Over-long
/// text is cut to [chatMaxLength].
RoomChatMessage? decodeChat(
  List<int> data, {
  required String senderIdentity,
  required String senderName,
  DateTime? receivedAt,
}) {
  try {
    final json = jsonDecode(utf8.decode(data));
    if (json is! Map<String, dynamic>) return null;
    final raw = json['message'];
    if (raw is! String) return null;
    final text = raw.trim();
    if (text.isEmpty) return null;
    final stamp = json['timestamp'];
    final id = json['id'];
    final at = receivedAt ?? DateTime.now();
    return RoomChatMessage(
      id: id is String && id.isNotEmpty
          ? id
          : '$senderIdentity-${at.microsecondsSinceEpoch}',
      senderIdentity: senderIdentity,
      senderName: senderName,
      text: text.length > chatMaxLength
          ? text.substring(0, chatMaxLength)
          : text,
      sentAt: stamp is num
          ? DateTime.fromMillisecondsSinceEpoch(stamp.toInt())
          : at,
      isMine: false,
    );
  } on FormatException {
    return null;
  }
}

/// What a host did to this phone's microphone or camera.
enum HostAct { muted, blocked, allowed }

/// Notices when a host mutes or limits this phone, by comparing what the
/// room says with what the person asked for (plan.md Phase 11). One for
/// the microphone, one for the camera.
class HostActWatch {
  bool? _allowed;
  bool _on = false;

  /// [settled] is false while the phone itself is changing the device or
  /// reconnecting: a drop then isn't the host's doing.
  HostAct? update({
    required bool allowed,
    required bool on,
    required bool wanted,
    required bool settled,
  }) {
    if (!settled) return null;
    final wasAllowed = _allowed;
    final wasOn = _on;
    _allowed = allowed;
    _on = on;
    if (wasAllowed != null && wasAllowed != allowed) {
      return allowed ? HostAct.allowed : HostAct.blocked;
    }
    if (wasOn && !on && wanted && allowed) return HostAct.muted;
    return null;
  }

  /// A new connection starts from what it finds.
  void reset() {
    _allowed = null;
    _on = false;
  }
}

/// How the connection to the room ended.
enum RoomExit {
  /// This phone left.
  left,

  /// The class was ended (the room was closed).
  ended,

  /// A host removed this person.
  removed,

  /// The same account joined from another phone.
  otherDevice,

  /// The network dropped and LiveKit gave up: worth joining again.
  lost,
}

RoomExit exitFor(DisconnectReason? reason) => switch (reason) {
  DisconnectReason.clientInitiated => RoomExit.left,
  DisconnectReason.roomDeleted => RoomExit.ended,
  DisconnectReason.participantRemoved => RoomExit.removed,
  DisconnectReason.duplicateIdentity => RoomExit.otherDevice,
  _ => RoomExit.lost,
};
