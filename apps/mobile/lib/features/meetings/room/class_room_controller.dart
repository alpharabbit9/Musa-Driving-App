import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_background/flutter_background.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' show Helper;
import 'package:livekit_client/livekit_client.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../../../core/network/app_failure.dart';
import '../data/meetings_api.dart';
import '../data/meetings_models.dart';
import 'host_controls.dart';
import 'room_model.dart';

/// Where the class room is up to.
enum RoomPhase {
  /// Checking camera and microphone before going in.
  preJoin,

  /// Allowed in, but the host hasn't started the class: checks the class
  /// every [ClassRoomController.waitingRetry] and joins once it is live.
  waiting,

  /// Getting a ticket and connecting.
  connecting,

  /// In the class.
  live,

  /// The connection dropped for good; joining again with a new ticket.
  rejoining,

  /// Out of the room: the class ended, this person was removed, joined
  /// elsewhere, or left. [ClassRoomController.exit] says which.
  closed,

  /// Couldn't get in: [ClassRoomController.problem] says why.
  failed,
}

/// Camera or microphone access as the phone reports it.
enum DeviceAccess { unknown, allowed, blocked }

/// Runs one visit to a class's video room (plan.md Phase 10): the pre-join
/// check, the LiveKit connection, the person's own camera, microphone and
/// screen share, the meeting-wide chat and recovery from dropped
/// connections. The screen draws from it and calls its actions.
///
/// The ticket comes from `POST /meetings/:id/join`, which re-checks every
/// access rule each time; a fresh one is fetched for every new connection.
class ClassRoomController extends ChangeNotifier with WidgetsBindingObserver {
  ClassRoomController({
    required this.api,
    required this.meetingId,
    required this.code,
    required this.asHost,
    required this.canMic,
    required this.canCamera,
    this.host,
  }) : wantMic = asHost && canMic,
       wantCamera = asHost && canCamera {
    WidgetsBinding.instance.addObserver(this);
  }

  final MeetingsApi api;
  final String meetingId;

  /// The join code a student typed; hosts join without one.
  final String? code;
  final bool asHost;

  /// The host's controls; null for students.
  final HostControls? host;

  /// What this class lets this person publish (hosts: everything).
  final bool canMic;
  final bool canCamera;

  /// How often a waiting phone looks at the class (plus up to 5 s of
  /// jitter, so a whole class doesn't ask in step). It reads the class,
  /// not the join endpoint, whose limits are sized for joining.
  static const waitingRetry = Duration(seconds: 15);
  static final _jitter = Random();
  static const _rejoinDelays = [
    Duration(seconds: 2),
    Duration(seconds: 5),
    Duration(seconds: 10),
  ];
  static const _maxMessages = 200;

  RoomPhase _phase = RoomPhase.preJoin;
  RoomPhase get phase => _phase;

  RoomExit? _exit;
  RoomExit? get exit => _exit;

  String? _problem;
  String? get problem => _problem;

  /// A one-off message for a snack bar; [noticeId] changes with each one.
  String? _notice;
  int _noticeId = 0;
  String? get notice => _notice;
  int get noticeId => _noticeId;

  bool _disposed = false;
  Room? _room;
  EventsListener<RoomEvent>? _listener;
  Timer? _retry;
  int _rejoinAttempt = 0;
  bool _leaving = false;

  // ---- Pre-join ---------------------------------------------------------

  /// Choices made before entering, kept for every (re)connection.
  bool wantMic;
  bool wantCamera;
  CameraPosition _cameraPosition = CameraPosition.front;

  DeviceAccess _micAccess = DeviceAccess.unknown;
  DeviceAccess _cameraAccess = DeviceAccess.unknown;
  DeviceAccess get micAccess => _micAccess;
  DeviceAccess get cameraAccess => _cameraAccess;

  LocalVideoTrack? _previewCamera;
  LocalAudioTrack? _previewMic;
  LocalVideoTrack? get previewCamera => _previewCamera;
  bool _busyPreview = false;
  bool _checkAfterSettings = false;

  /// Starts the preview with the default choices (hosts: both on).
  Future<void> start() async {
    if (wantCamera) await _openPreviewCamera();
    if (wantMic) await _openPreviewMic();
  }

  Future<void> togglePreviewCamera() async {
    if (_busyPreview || !canCamera) return;
    _busyPreview = true;
    try {
      if (wantCamera) {
        wantCamera = false;
        await _closePreviewCamera();
      } else {
        await _openPreviewCamera();
      }
    } finally {
      _busyPreview = false;
      _changed();
    }
  }

  Future<void> togglePreviewMic() async {
    if (_busyPreview || !canMic) return;
    _busyPreview = true;
    try {
      if (wantMic) {
        wantMic = false;
        await _closePreviewMic();
      } else {
        await _openPreviewMic();
      }
    } finally {
      _busyPreview = false;
      _changed();
    }
  }

  /// Remembers to look again when the person comes back from Settings.
  void openedSettings() => _checkAfterSettings = true;

  Future<void> _openPreviewCamera() async {
    try {
      final track = await LocalVideoTrack.createCameraTrack(
        CameraCaptureOptions(
          cameraPosition: _cameraPosition,
          params: VideoParametersPresets.h540_169,
        ),
      );
      if (_disposed ||
          _phase != RoomPhase.preJoin && _phase != RoomPhase.waiting) {
        await _stopTrack(track);
        return;
      }
      _previewCamera = track;
      _cameraAccess = DeviceAccess.allowed;
      wantCamera = true;
    } catch (error) {
      debugPrint('Camera preview failed: $error');
      _cameraAccess = DeviceAccess.blocked;
      wantCamera = false;
    }
    _changed();
  }

  Future<void> _openPreviewMic() async {
    try {
      final track = await LocalAudioTrack.create();
      if (_disposed ||
          _phase != RoomPhase.preJoin && _phase != RoomPhase.waiting) {
        await _stopTrack(track);
        return;
      }
      _previewMic = track;
      _micAccess = DeviceAccess.allowed;
      wantMic = true;
    } catch (error) {
      debugPrint('Microphone check failed: $error');
      _micAccess = DeviceAccess.blocked;
      wantMic = false;
    }
    _changed();
  }

  Future<void> _closePreviewCamera() async {
    final track = _previewCamera;
    _previewCamera = null;
    _changed();
    if (track != null) await _stopTrack(track);
  }

  Future<void> _closePreviewMic() async {
    final track = _previewMic;
    _previewMic = null;
    if (track != null) await _stopTrack(track);
  }

  Future<void> _closePreviews() async {
    await _closePreviewCamera();
    await _closePreviewMic();
  }

  static Future<void> _stopTrack(LocalTrack track) async {
    try {
      await track.stop();
      await track.dispose();
    } catch (_) {
      // Already stopped.
    }
  }

  // ---- Entering ---------------------------------------------------------

  /// "Enter class": asks the API for a ticket and connects. Not live yet
  /// → waits and asks again. Refused → [problem].
  Future<void> enter() async {
    if (_phase == RoomPhase.connecting || _phase == RoomPhase.live) return;
    _retry?.cancel();
    _rejoinAttempt = 0;
    _problem = null;
    _exit = null;
    _setPhase(RoomPhase.connecting);
    await _join();
  }

  /// Stops waiting for the host and goes back to the preview.
  void stopWaiting() {
    _retry?.cancel();
    if (_phase == RoomPhase.waiting) _setPhase(RoomPhase.preJoin);
  }

  Future<void> _join() async {
    final JoinEligibility result;
    try {
      result = await api.checkJoin(meetingId, code: code);
    } on AppFailure catch (failure) {
      return _couldNotJoin(failure.userMessage, retryable: true);
    }
    if (_disposed || _leaving) return;
    if (!result.eligible) {
      if (result.reason == JoinDenial.notOpenYet) return _wait();
      return _refused(result);
    }
    final connection = result.connection;
    if (connection == null) {
      if (result.meetingStatus == MeetingStatus.live) {
        return _couldNotJoin(
          'Video isn’t switched on for classes yet. Ask an admin to turn it '
          'on in Settings.',
        );
      }
      return _wait();
    }
    await _connect(connection);
  }

  void _wait() {
    _setPhase(RoomPhase.waiting);
    _retry?.cancel();
    final delay = waitingRetry + Duration(milliseconds: _jitter.nextInt(5000));
    _retry = Timer(delay, () => unawaited(_checkStarted()));
  }

  /// While waiting: has the host started the class yet?
  Future<void> _checkStarted() async {
    if (_phase != RoomPhase.waiting) return;
    MeetingStatus status;
    try {
      status = (await api.meeting(meetingId)).meeting.status;
    } on AppFailure {
      // A blip: keep waiting and look again.
      if (_phase == RoomPhase.waiting) _wait();
      return;
    }
    if (_disposed || _phase != RoomPhase.waiting) return;
    switch (status) {
      case MeetingStatus.live:
        _setPhase(RoomPhase.connecting);
        await _join();
      case MeetingStatus.scheduled:
        _wait();
      case MeetingStatus.ended:
      case MeetingStatus.cancelled:
        _problem = status == MeetingStatus.cancelled
            ? 'This class was cancelled.'
            : 'This class has finished.';
        _setPhase(RoomPhase.failed);
    }
  }

  /// The API said no. A class that finished while reconnecting closes the
  /// room; any other refusal (removed from the group, banned, code
  /// revoked) is final and says why.
  void _refused(JoinEligibility result) {
    final over =
        result.meetingStatus == MeetingStatus.ended ||
        result.meetingStatus == MeetingStatus.cancelled;
    if (over && _phase == RoomPhase.rejoining) return _close(RoomExit.ended);
    _couldNotJoin(result.message);
  }

  /// [retryable] problems (network) are retried while rejoining.
  void _couldNotJoin(String message, {bool retryable = false}) {
    if (retryable &&
        _phase == RoomPhase.rejoining &&
        _rejoinAttempt < _rejoinDelays.length) {
      return _scheduleRejoin();
    }
    _problem = message;
    unawaited(_teardownRoom());
    _setPhase(RoomPhase.failed);
  }

  Future<void> _connect(RoomConnection connection) async {
    final room = Room(
      roomOptions: const RoomOptions(
        // Receive only the quality a tile needs and pause video nobody is
        // looking at (adaptive stream: tiles off screen aren't built, so
        // their video stops); stop sending layers nobody watches (dynacast).
        adaptiveStream: true,
        dynacast: true,
        defaultCameraCaptureOptions: CameraCaptureOptions(
          params: VideoParametersPresets.h540_169,
        ),
        defaultVideoPublishOptions: VideoPublishOptions(simulcast: true),
        defaultScreenShareCaptureOptions: ScreenShareCaptureOptions(
          useiOSBroadcastExtension: true,
          params: VideoParametersPresets.screenShareH1080FPS15,
        ),
      ),
    );
    final listener = room.createListener();
    listener
      ..on<RoomDisconnectedEvent>((event) => _onDisconnected(room, event))
      ..on<RoomReconnectingEvent>((_) => _setReconnecting(true))
      ..on<RoomAttemptReconnectEvent>((_) => _setReconnecting(true))
      ..on<RoomReconnectedEvent>((_) => _setReconnecting(false))
      ..on<DataReceivedEvent>(_onData)
      ..on<RoomEvent>((_) {
        _noticeHost();
        _changed();
      });
    try {
      await room.connect(connection.url, connection.token);
    } catch (error) {
      debugPrint('Class room connect failed: $error');
      await listener.dispose();
      await room.dispose();
      return _couldNotJoin(
        'We couldn’t connect to the class. Check your internet connection '
        'and try again.',
        retryable: true,
      );
    }
    if (_disposed || _leaving) {
      await listener.dispose();
      await room.disconnect();
      await room.dispose();
      return;
    }
    _room = room;
    _listener = listener;
    _micWatch.reset();
    _cameraWatch.reset();
    _reconnecting = false;
    _rejoinAttempt = 0;
    room.addListener(_changed);
    await _closePreviews();
    _setPhase(RoomPhase.live);
    unawaited(WakelockPlus.enable().catchError((_) {}));
    unawaited(host?.refresh());
    await _applySpeaker();
    await _publishChoices();
  }

  /// The connection [local] belonged to has gone: what the person chose
  /// stands for the next one.
  bool _dropped(LocalParticipant local) =>
      !identical(local, _room?.localParticipant);

  /// Turns the camera and microphone on as chosen before entering (or as
  /// they were before a dropped connection).
  Future<void> _publishChoices() async {
    final local = _room?.localParticipant;
    if (local == null) return;
    _busyMedia = true;
    if (wantMic && canPublishMic) {
      try {
        await local.setMicrophoneEnabled(true);
        _micAccess = DeviceAccess.allowed;
      } catch (error) {
        debugPrint('Microphone failed: $error');
        if (_dropped(local)) return;
        wantMic = false;
        _micAccess = DeviceAccess.blocked;
        _say('Your microphone couldn’t start. Check the app’s permissions.');
      }
    }
    if (wantCamera && canPublishCamera) {
      try {
        await local.setCameraEnabled(
          true,
          cameraCaptureOptions: _cameraOptions,
        );
        _cameraAccess = DeviceAccess.allowed;
      } catch (error) {
        debugPrint('Camera failed: $error');
        if (_dropped(local)) return;
        wantCamera = false;
        _cameraAccess = DeviceAccess.blocked;
        _say('Your camera couldn’t start. Check the app’s permissions.');
      }
    }
    if (_dropped(local)) return;
    _busyMedia = false;
    _noticeHost();
    _changed();
  }

  final _micWatch = HostActWatch();
  final _cameraWatch = HostActWatch();
  bool _wasSharing = false;

  /// Tells the person when a host mutes, limits or frees their microphone
  /// or camera, and keeps their choice in step: joining again after a
  /// dropped connection must not undo a host's mute.
  void _noticeHost() {
    if (_room == null || _phase != RoomPhase.live) return;
    final settled = !_busyMedia && !_reconnecting;
    final mic = _micWatch.update(
      allowed: canPublishMic,
      on: micOn,
      wanted: wantMic,
      settled: settled,
    );
    final camera = _cameraWatch.update(
      allowed: canPublishCamera,
      on: cameraOn,
      wanted: wantCamera && !_cameraPausedInBackground,
      settled: settled,
    );
    if (mic == HostAct.muted || mic == HostAct.blocked) wantMic = false;
    if (camera == HostAct.muted || camera == HostAct.blocked) {
      wantCamera = false;
      _cameraPausedInBackground = false;
    }
    final message = switch ((mic, camera)) {
      (HostAct.blocked, HostAct.blocked) =>
        'A host turned off your microphone and camera.',
      (HostAct.blocked, _) => 'A host turned off your microphone.',
      (_, HostAct.blocked) => 'A host turned off your camera.',
      (HostAct.muted, _) => 'A host muted you. Tap Mic when you want to speak.',
      (_, HostAct.muted) => 'A host turned off your camera.',
      (HostAct.allowed, _) => 'You can use your microphone again.',
      (_, HostAct.allowed) => 'You can use your camera again.',
      _ => null,
    };
    if (message != null) _say(message);

    // The screen share's background service ends with the share, also when
    // a host stopped it.
    if (settled) {
      if (_wasSharing && !sharingScreen) {
        unawaited(_stopForegroundService());
        _say('Your screen share was stopped.');
      }
      _wasSharing = sharingScreen;
    }
  }

  CameraCaptureOptions get _cameraOptions => CameraCaptureOptions(
    cameraPosition: _cameraPosition,
    params: VideoParametersPresets.h540_169,
  );

  void _onDisconnected(Room room, RoomDisconnectedEvent event) {
    if (!identical(room, _room) || _leaving || _disposed) return;
    final exit = exitFor(event.reason);
    debugPrint('Class room disconnected: ${event.reason}');
    if (exit == RoomExit.lost) {
      unawaited(_teardownRoom(keepChoices: true));
      _setPhase(RoomPhase.rejoining);
      _scheduleRejoin();
      return;
    }
    _close(exit);
  }

  void _scheduleRejoin() {
    if (_rejoinAttempt >= _rejoinDelays.length) {
      _problem =
          'We lost the connection to the class. Check your internet '
          'connection and try again.';
      _setPhase(RoomPhase.failed);
      return;
    }
    final delay = _rejoinDelays[_rejoinAttempt++];
    _setPhase(RoomPhase.rejoining);
    _retry?.cancel();
    _retry = Timer(delay, () {
      if (_phase == RoomPhase.rejoining) unawaited(_join());
    });
  }

  void _close(RoomExit exit) {
    _exit = exit;
    unawaited(_teardownRoom());
    _setPhase(RoomPhase.closed);
  }

  // ---- In the room ------------------------------------------------------

  Room? get room => _room;

  bool _reconnecting = false;

  /// LiveKit is restoring a brief drop by itself.
  bool get reconnecting => _reconnecting;

  void _setReconnecting(bool value) {
    if (_reconnecting == value) return;
    _reconnecting = value;
    _changed();
  }

  /// Everyone in the room, this phone included.
  List<RoomPerson> get people {
    final room = _room;
    if (room == null) return const [];
    final local = room.localParticipant;
    return [
      if (local != null) RoomPerson.from(local, isLocal: true),
      for (final remote in room.remoteParticipants.values)
        RoomPerson.from(remote, isLocal: false),
    ];
  }

  int get headcount =>
      (_room?.remoteParticipants.length ?? 0) +
      (_room?.localParticipant == null ? 0 : 1);

  /// This phone's connection, for the weak-connection notice.
  ConnectionQuality get quality =>
      _room?.localParticipant?.connectionQuality ?? ConnectionQuality.unknown;

  bool _allowed(String source, {required bool fallback}) {
    final permissions = _room?.localParticipant?.permissions;
    if (permissions == null) return fallback;
    if (!permissions.canPublish) return false;
    final sources = permissions.canPublishSources;
    // An empty list means every source is allowed.
    return sources.isEmpty ||
        sources.any((s) => s.name.toUpperCase() == source);
  }

  bool get canPublishMic => _allowed('MICROPHONE', fallback: canMic);
  bool get canPublishCamera => _allowed('CAMERA', fallback: canCamera);

  /// Screen share: allowed by the token, and Android only for now (iOS
  /// needs the broadcast extension added in Xcode; docs/LIVEKIT_SPIKE.md).
  bool get canShareScreen =>
      defaultTargetPlatform == TargetPlatform.android &&
      _allowed('SCREEN_SHARE', fallback: false) &&
      _room != null;

  bool get micOn => _room?.localParticipant?.isMicrophoneEnabled() ?? false;
  bool get cameraOn => _room?.localParticipant?.isCameraEnabled() ?? false;
  bool get sharingScreen =>
      _room?.localParticipant?.isScreenShareEnabled() ?? false;

  bool _speakerOn = true;
  bool get speakerOn => _speakerOn;

  bool _busyMedia = false;

  Future<void> toggleMic() => _media(() async {
    final next = !micOn;
    await _room?.localParticipant?.setMicrophoneEnabled(next);
    wantMic = next;
  }, 'Your microphone couldn’t start. Check the app’s permissions.');

  Future<void> toggleCamera() => _media(() async {
    final next = !cameraOn;
    await _room?.localParticipant?.setCameraEnabled(
      next,
      cameraCaptureOptions: _cameraOptions,
    );
    wantCamera = next;
    if (!next) _cameraPausedInBackground = false;
  }, 'Your camera couldn’t start. Check the app’s permissions.');

  /// Front ↔ back camera, live or in the preview.
  Future<void> flipCamera() => _media(() async {
    final next = _cameraPosition == CameraPosition.front
        ? CameraPosition.back
        : CameraPosition.front;
    var track = _previewCamera;
    if (track == null) {
      final publications =
          _room?.localParticipant?.videoTrackPublications ?? const [];
      for (final publication in publications) {
        if (publication.source == TrackSource.camera) {
          track = publication.track;
        }
      }
    }
    if (track == null) return;
    await track.setCameraPosition(next);
    _cameraPosition = next;
  }, 'The camera couldn’t switch.');

  Future<void> toggleSpeaker() => _media(() async {
    _speakerOn = !_speakerOn;
    await _applySpeaker();
  }, 'The audio output couldn’t change.');

  Future<void> _applySpeaker() async {
    final room = _room;
    if (room == null || kIsWeb) return;
    try {
      await AudioManager.instance.setSpeakerOutputPreferred(_speakerOn);
    } catch (error) {
      debugPrint('Speaker switch failed: $error');
    }
  }

  /// Screen share (hosts, Android). Order matters on Android 14+: the
  /// person agrees to capture first, then the media-projection foreground
  /// service starts, then the capture track is created.
  Future<void> toggleScreenShare() => _media(() async {
    final local = _room?.localParticipant;
    if (local == null) return;
    if (sharingScreen) {
      await local.setScreenShareEnabled(false);
      _wasSharing = false;
      await _stopForegroundService();
      return;
    }
    if (!await Helper.requestCapturePermission()) return;
    if (!await _startForegroundService()) {
      _say('Screen sharing couldn’t start on this phone.');
      return;
    }
    try {
      await local.setScreenShareEnabled(true);
    } catch (_) {
      await _stopForegroundService();
      rethrow;
    }
  }, 'Screen sharing couldn’t start.');

  Future<void> _media(Future<void> Function() action, String failure) async {
    if (_busyMedia) return;
    _busyMedia = true;
    _changed();
    try {
      await action();
    } catch (error) {
      debugPrint('Class room media action failed: $error');
      _say(failure);
    } finally {
      _busyMedia = false;
      _noticeHost();
      _changed();
    }
  }

  bool get busyMedia => _busyMedia;

  static Future<bool> _startForegroundService() async {
    if (defaultTargetPlatform != TargetPlatform.android) return true;
    const config = FlutterBackgroundAndroidConfig(
      notificationTitle: 'Musa Theory',
      notificationText: 'Sharing your screen with the class',
      notificationImportance: AndroidNotificationImportance.normal,
      notificationIcon: AndroidResource(
        name: 'ic_notification',
        defType: 'drawable',
      ),
      // Not needed for a foreground service, and Google Play restricts it.
      shouldRequestBatteryOptimizationsOff: false,
    );
    try {
      final ready = await FlutterBackground.initialize(androidConfig: config);
      return ready && await FlutterBackground.enableBackgroundExecution();
    } catch (error) {
      debugPrint('Foreground service failed: $error');
      return false;
    }
  }

  static Future<void> _stopForegroundService() async {
    if (defaultTargetPlatform != TargetPlatform.android) return;
    try {
      if (FlutterBackground.isBackgroundExecutionEnabled) {
        await FlutterBackground.disableBackgroundExecution();
      }
    } catch (_) {
      // Not running.
    }
  }

  // ---- Chat -------------------------------------------------------------

  final List<RoomChatMessage> _messages = [];
  List<RoomChatMessage> get messages => List.unmodifiable(_messages);

  int _unread = 0;
  int get unread => _unread;

  bool _chatOpen = false;
  set chatOpen(bool open) {
    _chatOpen = open;
    if (open) _unread = 0;
    _changed();
  }

  int _sent = 0;

  /// Sends [text] to everyone in the room. False if it couldn't be sent.
  Future<bool> sendChat(String text) async {
    final local = _room?.localParticipant;
    final trimmed = text.trim();
    if (local == null || trimmed.isEmpty) return false;
    final body = trimmed.length > chatMaxLength
        ? trimmed.substring(0, chatMaxLength)
        : trimmed;
    final now = DateTime.now();
    final id = '${local.identity}-${now.microsecondsSinceEpoch}-${_sent++}';
    try {
      await local.publishData(
        encodeChat(id: id, text: body, sentAt: now),
        reliable: true,
        topic: chatTopic,
      );
    } catch (error) {
      debugPrint('Chat send failed: $error');
      return false;
    }
    _addMessage(
      RoomChatMessage(
        id: id,
        senderIdentity: local.identity,
        senderName: local.name,
        text: body,
        sentAt: now,
        isMine: true,
      ),
    );
    return true;
  }

  void _onData(DataReceivedEvent event) {
    if (event.topic != chatTopic) return;
    final identity = event.participant?.identity ?? event.participantIdentity;
    final name =
        event.participant?.name ??
        _room?.remoteParticipants.values
            .where((p) => p.identity == identity)
            .firstOrNull
            ?.name ??
        'Participant';
    final message = decodeChat(
      event.data,
      senderIdentity: identity,
      senderName: name.trim().isEmpty ? 'Participant' : name,
    );
    if (message == null) return;
    if (_messages.any((m) => m.id == message.id)) return;
    _addMessage(message);
    if (!_chatOpen) _unread++;
    _changed();
  }

  void _addMessage(RoomChatMessage message) {
    _messages.add(message);
    if (_messages.length > _maxMessages) _messages.removeAt(0);
    _changed();
  }

  // ---- Leaving ----------------------------------------------------------

  /// Leaves the room; the class carries on for everyone else.
  Future<void> leave() async {
    _leaving = true;
    _exit = RoomExit.left;
    _retry?.cancel();
    await _teardownRoom();
    await _closePreviews();
    _setPhase(RoomPhase.closed);
  }

  /// Hosts: ends the class for everyone (the API closes the room), then
  /// leaves. Returns the reason when the API refused, else null.
  Future<String?> endForEveryone() async {
    try {
      await api.end(meetingId);
    } on AppFailure catch (failure) {
      return failure.userMessage;
    }
    _leaving = true;
    _exit = RoomExit.ended;
    _retry?.cancel();
    await _teardownRoom();
    _setPhase(RoomPhase.closed);
    return null;
  }

  Future<void> _teardownRoom({bool keepChoices = false}) async {
    final room = _room;
    final listener = _listener;
    _room = null;
    _listener = null;
    _reconnecting = false;
    if (room == null) return;
    room.removeListener(_changed);
    final switching = _busyMedia;
    _busyMedia = false;
    if (keepChoices && !switching) {
      // Remember what was on, to turn it back on after joining again. While
      // a device was still starting, the choice itself is what to keep.
      wantMic = room.localParticipant?.isMicrophoneEnabled() ?? wantMic;
      wantCamera =
          (room.localParticipant?.isCameraEnabled() ?? false) ||
          _cameraPausedInBackground;
    }
    if (room.localParticipant?.isScreenShareEnabled() ?? false) {
      await _stopForegroundService();
    }
    unawaited(WakelockPlus.disable().catchError((_) {}));
    await listener?.dispose();
    try {
      await room.disconnect();
    } catch (_) {
      // Already gone.
    }
    await room.dispose();
  }

  // ---- Phone lifecycle --------------------------------------------------

  bool _cameraPausedInBackground = false;

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    switch (state) {
      case AppLifecycleState.paused:
      case AppLifecycleState.hidden:
        // Phones stop the camera in the background anyway; turning it off
        // shows others the initials tile instead of a frozen picture.
        if (_phase == RoomPhase.live && cameraOn) {
          _cameraPausedInBackground = true;
          unawaited(
            _room?.localParticipant
                ?.setCameraEnabled(false)
                .catchError((_) => null),
          );
        }
      case AppLifecycleState.resumed:
        if (_cameraPausedInBackground && _phase == RoomPhase.live) {
          _cameraPausedInBackground = false;
          unawaited(
            _room?.localParticipant
                ?.setCameraEnabled(true, cameraCaptureOptions: _cameraOptions)
                .catchError((_) => null),
          );
        }
        if (_checkAfterSettings &&
            (_phase == RoomPhase.preJoin || _phase == RoomPhase.waiting)) {
          _checkAfterSettings = false;
          if (_cameraAccess == DeviceAccess.blocked && canCamera) {
            unawaited(_openPreviewCamera());
          }
          if (_micAccess == DeviceAccess.blocked && canMic) {
            unawaited(_openPreviewMic());
          }
        }
      case AppLifecycleState.inactive:
      case AppLifecycleState.detached:
        break;
    }
  }

  // ---- Plumbing ---------------------------------------------------------

  void _say(String message) {
    _notice = message;
    _noticeId++;
    _changed();
  }

  void _setPhase(RoomPhase phase) {
    _phase = phase;
    _changed();
  }

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _leaving = true;
    _retry?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_teardownRoom());
    unawaited(_closePreviews());
    super.dispose();
  }
}
