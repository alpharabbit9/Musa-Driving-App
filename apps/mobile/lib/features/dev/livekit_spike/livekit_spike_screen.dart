import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_background/flutter_background.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' show Helper;
import 'package:livekit_client/livekit_client.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/network/app_failure.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/theme/tokens/app_tokens.dart';
import '../../../core/widgets/widgets.dart';
import 'spike_api.dart';

/// Phase 9 feasibility spike (plan.md). THROWAWAY: it answers "does LiveKit
/// work on our phones?" and is rebuilt properly in Phase 10. Dev builds only.
///
/// What it exercises:
///  - connect with a server-issued token, publish camera and microphone
///  - subscribe to others with adaptive stream + dynacast + simulcast
///  - an instructor-focused layout: the shared screen (or the host) large, a
///    strip of the other people small, so only the visible tiles are decoded
///  - screen share: Android (media-projection foreground service) and iOS
///    (Broadcast Upload Extension; see docs/LIVEKIT_SPIKE.md)
class LiveKitSpikeScreen extends ConsumerStatefulWidget {
  const LiveKitSpikeScreen({super.key});

  @override
  ConsumerState<LiveKitSpikeScreen> createState() => _LiveKitSpikeScreenState();
}

enum _Phase { idle, connecting, connected, failed }

class _LiveKitSpikeScreenState extends ConsumerState<LiveKitSpikeScreen> {
  Room? _room;
  EventsListener<RoomEvent>? _listener;
  _Phase _phase = _Phase.idle;
  String? _error;
  bool _isHost = false;
  bool _camera = false;
  bool _mic = false;
  bool _screen = false;
  final List<String> _log = [];

  @override
  void dispose() {
    unawaited(_disconnect());
    super.dispose();
  }

  void _note(String line) {
    final stamp = TimeOfDay.now().format(context);
    if (!mounted) return;
    setState(() {
      _log.insert(0, '$stamp  $line');
      if (_log.length > 40) _log.removeLast();
    });
  }

  Future<void> _connect() async {
    setState(() {
      _phase = _Phase.connecting;
      _error = null;
    });
    try {
      final conn = await ref.read(spikeApiProvider).connection();
      final room = Room(
        roomOptions: const RoomOptions(
          // Subscribe only to the quality the tile needs, and stop sending
          // layers nobody watches (plan.md Phase 9: simulcast / adaptive).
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
      final listener = room.createListener()
        ..on<RoomDisconnectedEvent>((e) {
          _note('Disconnected: ${e.reason?.name ?? 'unknown'}');
          if (mounted) setState(() => _phase = _Phase.idle);
        })
        ..on<RoomReconnectingEvent>((_) => _note('Reconnecting…'))
        ..on<RoomReconnectedEvent>((_) => _note('Reconnected'))
        ..on<ParticipantConnectedEvent>(
          (e) => _note('Joined: ${e.participant.identity}'),
        )
        ..on<ParticipantDisconnectedEvent>(
          (e) => _note('Left: ${e.participant.identity}'),
        )
        ..on<TrackSubscribedEvent>(
          (e) => _note(
            'Subscribed ${e.publication.source.name} from '
            '${e.participant.identity}',
          ),
        )
        ..on<LocalTrackPublishedEvent>(
          (e) => _note('Publishing ${e.publication.source.name}'),
        )
        ..on<LocalTrackUnpublishedEvent>(
          (e) => _note('Stopped ${e.publication.source.name}'),
        );
      room.addListener(() {
        if (mounted) setState(() {});
      });
      await room.connect(conn.url, conn.token);
      _room = room;
      _listener = listener;
      _isHost = conn.isHost;
      _note('Connected to ${conn.room} as ${conn.identity}');
      if (mounted) setState(() => _phase = _Phase.connected);
    } catch (error, stack) {
      debugPrint('LiveKit spike connect failed: $error\n$stack');
      await _disconnect();
      if (!mounted) return;
      setState(() {
        _phase = _Phase.failed;
        _error = error is AppFailure ? error.userMessage : error.toString();
      });
    }
  }

  Future<void> _disconnect() async {
    if (_screen && defaultTargetPlatform == TargetPlatform.android) {
      await _stopAndroidForegroundService();
    }
    final room = _room;
    final listener = _listener;
    _room = null;
    _listener = null;
    await listener?.dispose();
    await room?.disconnect();
    await room?.dispose();
    _camera = _mic = _screen = false;
  }

  Future<void> _toggleCamera() async {
    final next = !_camera;
    try {
      await _room?.localParticipant?.setCameraEnabled(next);
      setState(() => _camera = next);
    } catch (e) {
      _note('Camera failed: $e');
    }
  }

  Future<void> _toggleMic() async {
    final next = !_mic;
    try {
      await _room?.localParticipant?.setMicrophoneEnabled(next);
      setState(() => _mic = next);
    } catch (e) {
      _note('Microphone failed: $e');
    }
  }

  Future<void> _toggleScreen() async {
    final local = _room?.localParticipant;
    if (local == null) return;
    final next = !_screen;
    try {
      if (next && defaultTargetPlatform == TargetPlatform.android) {
        // Order matters on Android 14+: the person must agree to capture
        // first, then the media-projection foreground service starts, then the
        // capture track is created.
        final allowed = await Helper.requestCapturePermission();
        if (!allowed) {
          _note('Screen capture was not allowed');
          return;
        }
        if (!await _startAndroidForegroundService()) {
          _note('Could not start the screen-share service');
          return;
        }
      }
      await local.setScreenShareEnabled(next);
      if (!next && defaultTargetPlatform == TargetPlatform.android) {
        await _stopAndroidForegroundService();
      }
      setState(() => _screen = next);
    } catch (e) {
      _note('Screen share failed: $e');
      if (defaultTargetPlatform == TargetPlatform.android) {
        await _stopAndroidForegroundService();
      }
    }
  }

  Future<bool> _startAndroidForegroundService() async {
    const config = FlutterBackgroundAndroidConfig(
      notificationTitle: 'Musa Theory',
      notificationText: 'Sharing your screen',
      notificationImportance: AndroidNotificationImportance.normal,
      notificationIcon: AndroidResource(
        name: 'ic_notification',
        defType: 'drawable',
      ),
      // Not needed for a foreground service, and Google Play restricts it.
      shouldRequestBatteryOptimizationsOff: false,
    );
    final ready = await FlutterBackground.initialize(androidConfig: config);
    return ready && await FlutterBackground.enableBackgroundExecution();
  }

  Future<void> _stopAndroidForegroundService() async {
    if (FlutterBackground.isBackgroundExecutionEnabled) {
      await FlutterBackground.disableBackgroundExecution();
    }
  }

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final room = _room;
    return Scaffold(
      appBar: AppBar(title: const Text('LiveKit spike (Phase 9)')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(AppSpace.s4),
          children: [
            Text(
              'Throwaway test screen. Dev builds only.',
              style: type.footnote.copyWith(
                color: context.colors.textSecondary,
              ),
            ),
            const SizedBox(height: AppSpace.s4),
            if (_phase == _Phase.failed && _error != null) ...[
              AppCard(
                semanticLabel: 'Could not connect',
                child: Text(_error!, style: type.body),
              ),
              const SizedBox(height: AppSpace.s4),
            ],
            if (room == null || _phase != _Phase.connected)
              AppButton(
                label: _phase == _Phase.connecting ? 'Connecting…' : 'Connect',
                icon: LucideIcons.plug,
                loading: _phase == _Phase.connecting,
                expand: true,
                onPressed: _connect,
              )
            else ...[
              _Stage(room: room),
              const SizedBox(height: AppSpace.s4),
              Wrap(
                spacing: AppSpace.s3,
                runSpacing: AppSpace.s3,
                children: [
                  AppButton.secondary(
                    label: _camera ? 'Camera off' : 'Camera on',
                    icon: _camera ? LucideIcons.video : LucideIcons.videoOff,
                    onPressed: _toggleCamera,
                  ),
                  AppButton.secondary(
                    label: _mic ? 'Mute' : 'Unmute',
                    icon: _mic ? LucideIcons.mic : LucideIcons.micOff,
                    onPressed: _toggleMic,
                  ),
                  if (_isHost)
                    AppButton.secondary(
                      label: _screen ? 'Stop sharing' : 'Share screen',
                      icon: LucideIcons.screenShare,
                      onPressed: _toggleScreen,
                    ),
                  AppButton.destructive(
                    label: 'Leave',
                    icon: LucideIcons.logOut,
                    onPressed: () async {
                      await _disconnect();
                      if (mounted) setState(() => _phase = _Phase.idle);
                    },
                  ),
                ],
              ),
              const SizedBox(height: AppSpace.s4),
              _Summary(room: room, isHost: _isHost),
            ],
            const SizedBox(height: AppSpace.s4),
            Text('Events', style: type.headline),
            const SizedBox(height: AppSpace.s2),
            for (final line in _log)
              Padding(
                padding: const EdgeInsets.only(bottom: 2),
                child: Text(line, style: type.footnote),
              ),
          ],
        ),
      ),
    );
  }
}

/// The instructor-focused layout: one large tile (the shared screen if there
/// is one, otherwise the first person with video) and a strip of the rest.
class _Stage extends StatelessWidget {
  const _Stage({required this.room});

  final Room room;

  @override
  Widget build(BuildContext context) {
    final everyone = <Participant>[
      if (room.localParticipant != null) room.localParticipant!,
      ...room.remoteParticipants.values,
    ];
    final screen = [
      for (final p in everyone)
        for (final pub in p.videoTrackPublications)
          if (pub.source == TrackSource.screenShareVideo && pub.track != null)
            (p, pub),
    ];
    Participant? focus;
    TrackPublication? focusPub;
    if (screen.isNotEmpty) {
      focus = screen.first.$1;
      focusPub = screen.first.$2;
    } else {
      for (final p in everyone) {
        final cam = p.videoTrackPublications
            .where((t) => t.source == TrackSource.camera && t.track != null)
            .firstOrNull;
        if (cam != null) {
          focus = p;
          focusPub = cam;
          break;
        }
      }
    }
    final others = everyone.where((p) => p != focus).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AspectRatio(
          aspectRatio: 16 / 9,
          child: _Tile(participant: focus, publication: focusPub, large: true),
        ),
        const SizedBox(height: AppSpace.s2),
        SizedBox(
          height: 84,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: others.length,
            separatorBuilder: (_, _) => const SizedBox(width: AppSpace.s2),
            itemBuilder: (context, i) {
              final p = others[i];
              final cam = p.videoTrackPublications
                  .where((t) => t.source == TrackSource.camera)
                  .firstOrNull;
              return AspectRatio(
                aspectRatio: 4 / 3,
                child: _Tile(participant: p, publication: cam, large: false),
              );
            },
          ),
        ),
      ],
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({
    required this.participant,
    required this.publication,
    required this.large,
  });

  final Participant? participant;
  final TrackPublication? publication;
  final bool large;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final track = publication?.track;
    final label = participant == null
        ? 'Nobody is sharing video yet'
        : participant!.identity;
    return ClipRRect(
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: ColoredBox(
        color: colors.surfaceSecondary,
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (track is VideoTrack && publication?.muted != true)
              VideoTrackRenderer(
                track,
                fit: publication?.source == TrackSource.screenShareVideo
                    ? VideoViewFit.contain
                    : VideoViewFit.cover,
              )
            else
              Center(
                child: Icon(
                  LucideIcons.videoOff,
                  color: colors.textSecondary,
                  semanticLabel: 'No video',
                ),
              ),
            Positioned(
              left: AppSpace.s2,
              bottom: AppSpace.s2,
              right: AppSpace.s2,
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: context.type.footnote.copyWith(
                  color: track is VideoTrack
                      ? Colors.white
                      : colors.textSecondary,
                  shadows: track is VideoTrack
                      ? const [Shadow(blurRadius: 4)]
                      : null,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Numbers to copy into docs/LIVEKIT_SPIKE.md: who is here, the connection
/// quality, and what the first visible remote video is actually decoding.
class _Summary extends StatefulWidget {
  const _Summary({required this.room, required this.isHost});

  final Room room;
  final bool isHost;

  @override
  State<_Summary> createState() => _SummaryState();
}

class _SummaryState extends State<_Summary> {
  Timer? _timer;
  String _decoded = 'No remote video yet';

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 2), (_) => _poll());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _poll() async {
    final parts = <String>[];
    for (final p in widget.room.remoteParticipants.values) {
      for (final pub in p.videoTrackPublications) {
        final t = pub.track;
        if (t is RemoteVideoTrack && pub.subscribed) {
          final s = await t.getReceiverStats();
          if (s != null) {
            parts.add(
              '${pub.source.name}: ${s.frameWidth ?? '?'}×${s.frameHeight ?? '?'}'
              ' @ ${s.framesPerSecond?.round() ?? '?'} fps',
            );
          }
        }
      }
    }
    if (mounted && parts.isNotEmpty) {
      setState(() => _decoded = parts.take(4).join('\n'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final room = widget.room;
    final remote = room.remoteParticipants.length;
    final subscribed = [
      for (final p in room.remoteParticipants.values)
        for (final pub in p.videoTrackPublications)
          if (pub.subscribed) pub,
    ].length;
    return AppCard(
      semanticLabel: 'Connection summary',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'You are a ${widget.isHost ? 'host' : 'student'} · '
            '$remote other ${remote == 1 ? 'person' : 'people'} · '
            '$subscribed video ${subscribed == 1 ? 'track' : 'tracks'} subscribed',
            style: type.body,
          ),
          const SizedBox(height: AppSpace.s2),
          Text(
            'Your connection: '
            '${room.localParticipant?.connectionQuality.name ?? 'unknown'}',
            style: type.footnote,
          ),
          const SizedBox(height: AppSpace.s2),
          Text(_decoded, style: type.footnote),
        ],
      ),
    );
  }
}
