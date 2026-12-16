import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:livekit_client/livekit_client.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/auth/auth_controller.dart';
import '../../../core/network/data_version.dart';
import '../../../core/push/phone_settings.dart';
import '../../../core/push/push_messaging.dart';
import '../../../core/theme/app_backdrop.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/theme/system_ui.dart';
import '../../../core/theme/tokens/app_tokens.dart';
import '../../../core/update/app_update.dart';
import '../../../core/utils/plural.dart';
import '../../../core/utils/uk_time.dart';
import '../../../core/widgets/widgets.dart';
import '../../profile/my_profile_controller.dart';
import '../data/meetings_api.dart';
import '../data/meetings_models.dart';
import '../meeting_widgets.dart';
import 'class_room_controller.dart';
import 'host_controls.dart';
import 'room_model.dart';
import 'room_sheets.dart';
import 'room_widgets.dart';

/// The class's video room (plan.md Phase 10; S5 / I7): a pre-join check of
/// camera and microphone, then the live room. Students arrive from the join
/// screen with their code; hosts from the class page.
///
/// Always drawn in Obsidian Glass (the dark theme): video reads best on a
/// dark surround, whatever the app's own theme.
class ClassRoomScreen extends ConsumerWidget {
  const ClassRoomScreen({super.key, required this.meetingId, this.code});

  final String meetingId;
  final String? code;

  static final _theme = AppTheme.dark();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(meetingProvider(meetingId));
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: AppSystemUi.onDark,
      child: Theme(
        data: _theme,
        // The Obsidian wave artwork under the pre-join and end pages; the
        // live room covers it with plain canvas so video stands out.
        child: AppBackdrop(
          // Once loaded, the room stays put while the class page data
          // refreshes underneath it (a reload must not restart the room).
          child: switch (detail) {
            AsyncValue(value: final value?) => _Room(
              detail: value,
              code: code,
              api: ref.read(meetingsApiProvider),
            ),
            AsyncError() => Scaffold(
              backgroundColor: Colors.transparent,
              appBar: AppBar(),
              body: ErrorState(
                message: 'We couldn’t open this class.',
                onRetry: () => ref.invalidate(meetingProvider(meetingId)),
              ),
            ),
            _ => const Scaffold(
              backgroundColor: Colors.transparent,
              body: LoadingState(),
            ),
          },
        ),
      ),
    );
  }
}

class _Room extends ConsumerStatefulWidget {
  const _Room({required this.detail, required this.code, required this.api});

  final MeetingDetail detail;
  final String? code;
  final MeetingsApi api;

  @override
  ConsumerState<_Room> createState() => _RoomState();
}

class _RoomState extends ConsumerState<_Room> {
  late final ClassRoomController _controller;
  HostControls? _hostControls;
  int _lastNotice = 0;
  bool _grid = false;
  RoomPhase? _lastPhase;
  late final ClassRoomOpen _roomOpen;

  MeetingSummary get _meeting => widget.detail.meeting;

  @override
  void initState() {
    super.initState();
    final detail = widget.detail;
    final host = detail.joinsAsHost;
    if (host) {
      _hostControls = HostControls(
        api: widget.api,
        meetingId: _meeting.id,
        settings: detail.settings,
        locked: detail.locked,
      )..addListener(_onChange);
    }
    _controller = ClassRoomController(
      api: widget.api,
      meetingId: _meeting.id,
      code: widget.code,
      asHost: host,
      canMic: host || detail.settings.allowStudentMic,
      canCamera: host || detail.settings.allowStudentCamera,
      host: _hostControls,
    )..addListener(_onChange);
    unawaited(_controller.start());
    // The phone's "Live now" notification has done its job.
    unawaited(ref.read(pushMessagingProvider).dismissClass(_meeting.id));
    _roomOpen = ref.read(classRoomOpenProvider.notifier);
    // Not while the page is being built (Riverpod's rule).
    scheduleMicrotask(_roomOpen.entered);
  }

  @override
  void dispose() {
    _controller
      ..removeListener(_onChange)
      ..dispose();
    _hostControls?.dispose();
    scheduleMicrotask(_roomOpen.left);
    super.dispose();
  }

  void _onChange() {
    if (!mounted) return;
    final c = _controller;
    if (c.noticeId != _lastNotice && c.notice != null) {
      _lastNotice = c.noticeId;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(c.notice!)));
    }
    if (c.phase != _lastPhase) {
      final was = _lastPhase;
      _lastPhase = c.phase;
      if (c.phase == RoomPhase.live) {
        unawaited(HapticFeedback.mediumImpact());
        SemanticsService.sendAnnouncement(
          View.of(context),
          'You’re in the class',
          Directionality.of(context),
        );
      }
      // Leaving on purpose goes straight back to the class page.
      if (c.phase == RoomPhase.closed && c.exit == RoomExit.left) {
        ref.read(dataVersionProvider.notifier).bump();
        Navigator.of(context).maybePop();
        return;
      }
      if (c.phase == RoomPhase.closed && was != RoomPhase.closed) {
        ref.read(dataVersionProvider.notifier).bump();
      }
    }
    setState(() {});
  }

  bool get _inside =>
      _controller.phase == RoomPhase.live ||
      _controller.phase == RoomPhase.rejoining;

  Future<void> _confirmLeave() async {
    if (widget.detail.joinsAsHost) {
      final choice = await showHostLeaveSheet(context);
      if (!mounted || choice == null) return;
      if (choice == HostLeaveChoice.end) {
        final problem = await _controller.endForEveryone();
        if (problem != null && mounted) {
          ScaffoldMessenger.of(context)
              .showSnackBar(SnackBar(content: Text(problem)));
        }
        return;
      }
      await _controller.leave();
      return;
    }
    final ok = await showConfirmDialog(
      context,
      title: 'Leave the class?',
      message: 'You can come back while it’s live.',
      confirmLabel: 'Leave class',
      destructive: true,
    );
    if (ok) await _controller.leave();
  }

  @override
  Widget build(BuildContext context) {
    final phase = _controller.phase;
    final body = switch (phase) {
      RoomPhase.preJoin ||
      RoomPhase.waiting ||
      RoomPhase.connecting => _PreJoin(
        controller: _controller,
        detail: widget.detail,
        name: _myName(),
      ),
      RoomPhase.live => LiveRoom(
        controller: _controller,
        meeting: _meeting,
        grid: _grid,
        onToggleLayout: () => setState(() => _grid = !_grid),
        onLeave: _confirmLeave,
        onShareLink: widget.detail.canManage
            ? () => unawaited(shareClassLink(context, ref, _meeting))
            : null,
      ),
      RoomPhase.rejoining => _Rejoining(onLeave: _controller.leave),
      RoomPhase.closed => _Closed(exit: _controller.exit),
      RoomPhase.failed => _Failed(
        message: _controller.problem ?? 'Something went wrong.',
        onRetry: _controller.enter,
      ),
    };
    return PopScope(
      canPop: !_inside,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && _inside) unawaited(_confirmLeave());
      },
      child: AnimatedSwitcher(
        duration: AppMotion.standard,
        switchInCurve: AppMotion.easing,
        switchOutCurve: AppMotion.easing,
        child: KeyedSubtree(
          key: ValueKey(
            phase == RoomPhase.waiting || phase == RoomPhase.connecting
                ? RoomPhase.preJoin
                : phase,
          ),
          child: body,
        ),
      ),
    );
  }

  String _myName() {
    final auth = ref.read(authControllerProvider);
    return auth is SignedIn ? (auth.me.name ?? '') : '';
  }
}

// ---- Pre-join ---------------------------------------------------------------

class _PreJoin extends ConsumerWidget {
  const _PreJoin({
    required this.controller,
    required this.detail,
    required this.name,
  });

  final ClassRoomController controller;
  final MeetingDetail detail;
  final String name;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = context.colors;
    final type = context.type;
    final meeting = detail.meeting;
    final c = controller;
    final waiting = c.phase == RoomPhase.waiting;
    final connecting = c.phase == RoomPhase.connecting;

    Future<void> openSettings() async {
      c.openedSettings();
      final opened = await ref.read(phoneSettingsProvider).openAppSettings();
      if (!opened && context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Open your phone’s Settings, find Musa Theory and allow the '
              'camera and microphone.',
            ),
          ),
        );
      }
    }

    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBar(title: const Text('Ready to join?')),
      body: FormLayout(
        note: waiting
            ? null
            : detail.joinsAsHost
            ? 'You join as the host.'
            : 'Your instructor sees when you join and leave.',
        action: waiting
            ? AppButton.secondary(
                label: 'Stop waiting',
                expand: true,
                onPressed: c.stopWaiting,
              )
            : AppButton(
                label: connecting ? 'Joining…' : 'Enter class',
                icon: LucideIcons.logIn,
                expand: true,
                loading: connecting,
                onPressed: c.enter,
              ),
        children: [
          Text(
            meeting.groupName,
            style: type.subheadline.copyWith(color: colors.textSecondary),
          ),
          const SizedBox(height: AppSpace.s1),
          Semantics(
            header: true,
            child: Text(meeting.title, style: type.title),
          ),
          const SizedBox(height: AppSpace.s1),
          Text(
            '${UkTime.shortDate(meeting.startsAt)}, ${timeRange(meeting)} '
            'UK time · ${meeting.host.displayName}',
            style: type.footnote.copyWith(color: colors.textSecondary),
          ),
          const SizedBox(height: AppSpace.s4),
          _Preview(
            controller: c,
            name: name,
            photoUrl: ref.watch(myProfileProvider).value?.photoUrl,
          ),
          if (waiting) ...[
            const SizedBox(height: AppSpace.s4),
            Semantics(
              liveRegion: true,
              child: AppCard(
                color: colors.infoBg,
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SizedBox.square(
                      dimension: AppSize.iconLg,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: colors.infoText,
                      ),
                    ),
                    const SizedBox(width: AppSpace.s3),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Waiting for the class to start',
                            style: type.headline.copyWith(
                              color: colors.infoText,
                            ),
                          ),
                          const SizedBox(height: AppSpace.s1),
                          Text(
                            'You’ll go in as soon as '
                            '${meeting.host.displayName} starts it. Keep '
                            'this screen open.',
                            style: type.body.copyWith(
                              color: colors.textPrimary,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
          const SizedBox(height: AppSpace.sectionGap),
          GroupedSection(
            header: 'Before you go in',
            children: [
              _DeviceRow(
                title: 'Camera',
                icon: LucideIcons.video,
                allowedInClass: c.canCamera,
                access: c.cameraAccess,
                on: c.wantCamera,
                onToggle: c.togglePreviewCamera,
                onOpenSettings: openSettings,
              ),
              _DeviceRow(
                title: 'Microphone',
                icon: LucideIcons.mic,
                allowedInClass: c.canMic,
                access: c.micAccess,
                on: c.wantMic,
                onToggle: c.togglePreviewMic,
                onOpenSettings: openSettings,
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _DeviceRow extends StatelessWidget {
  const _DeviceRow({
    required this.title,
    required this.icon,
    required this.allowedInClass,
    required this.access,
    required this.on,
    required this.onToggle,
    required this.onOpenSettings,
  });

  final String title;
  final IconData icon;
  final bool allowedInClass;
  final DeviceAccess access;
  final bool on;
  final VoidCallback onToggle;
  final VoidCallback onOpenSettings;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    if (!allowedInClass) {
      return ListRow(
        title: title,
        subtitle: 'Turned off for students in this class',
        leadingIcon: icon,
      );
    }
    if (access == DeviceAccess.blocked) {
      return ListRow(
        title: '$title blocked',
        subtitle: 'Allow it in your phone’s Settings, then come back',
        leadingIcon: icon,
        leadingColor: colors.danger,
        trailing: Text(
          'Settings',
          style: context.type.bodyStrong.copyWith(color: colors.textPrimary),
        ),
        onTap: onOpenSettings,
      );
    }
    return AppSwitchRow(
      title: title,
      subtitle: on ? 'On when you go in' : 'Off when you go in',
      leadingIcon: icon,
      value: on,
      onChanged: (_) => onToggle(),
    );
  }
}

/// The camera preview with quick mic and camera buttons over it.
class _Preview extends StatelessWidget {
  const _Preview({
    required this.controller,
    required this.name,
    required this.photoUrl,
  });

  final ClassRoomController controller;
  final String name;
  final String? photoUrl;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final track = c.previewCamera;
    final me = RoomPerson(
      identity: 'me',
      name: name.isEmpty ? 'You' : name,
      isHost: c.asHost,
      isLocal: true,
      micOn: c.wantMic,
      photoUrl: photoUrl,
    );
    // Square: big enough to check how you look, small enough that the
    // camera and microphone rows stay on screen.
    return AspectRatio(
      aspectRatio: 1,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(AppRadius.card),
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (track != null)
              Semantics(
                label: 'Your camera preview',
                image: true,
                child: VideoTrackRenderer(
                  track,
                  key: ValueKey(track.mediaStreamTrack.id),
                  fit: VideoViewFit.cover,
                ),
              )
            else
              PersonTile(person: me, large: true),
            // A soft shade under the buttons so their labels read over
            // any picture, bright or dark.
            const Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              height: 140,
              child: IgnorePointer(
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: [Color(0x00000000), Color(0x99000000)],
                    ),
                  ),
                ),
              ),
            ),
            Positioned(
              left: 0,
              right: 0,
              bottom: AppSpace.s4,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  if (c.canMic)
                    RoomControl(
                      icon: c.wantMic ? LucideIcons.mic : LucideIcons.micOff,
                      label: 'Mic',
                      semanticLabel: 'Microphone',
                      overVideo: true,
                      toggled: c.wantMic,
                      off: !c.wantMic,
                      onTap: c.micAccess == DeviceAccess.blocked
                          ? null
                          : c.togglePreviewMic,
                    ),
                  if (c.canCamera) ...[
                    const SizedBox(width: AppSpace.s4),
                    RoomControl(
                      icon: c.wantCamera
                          ? LucideIcons.video
                          : LucideIcons.videoOff,
                      label: 'Camera',
                      semanticLabel: 'Camera',
                      overVideo: true,
                      toggled: c.wantCamera,
                      off: !c.wantCamera,
                      onTap: c.cameraAccess == DeviceAccess.blocked
                          ? null
                          : c.togglePreviewCamera,
                    ),
                  ],
                  if (track != null) ...[
                    const SizedBox(width: AppSpace.s4),
                    RoomControl(
                      icon: LucideIcons.switchCamera,
                      label: 'Switch',
                      semanticLabel: 'Switch camera',
                      overVideo: true,
                      onTap: c.flipCamera,
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ---- Live -------------------------------------------------------------------

/// The class itself: everyone's pictures, and the controls under them.
class LiveRoom extends StatelessWidget {
  const LiveRoom({
    super.key,
    required this.controller,
    required this.meeting,
    required this.grid,
    required this.onToggleLayout,
    required this.onLeave,
    this.onShareLink,
  });

  final ClassRoomController controller;
  final MeetingSummary meeting;
  final bool grid;
  final VoidCallback onToggleLayout;
  final VoidCallback onLeave;

  /// Hosts: shows the class's link and code.
  final VoidCallback? onShareLink;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final c = controller;
    final people = c.people;
    final quality = c.quality;
    final weak =
        quality == ConnectionQuality.poor || quality == ConnectionQuality.lost;

    return Scaffold(
      backgroundColor: colors.canvas,
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(
                AppSpace.pageInset,
                AppSpace.s2,
                AppSpace.s3,
                AppSpace.s3,
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Semantics(
                          header: true,
                          child: Text(
                            meeting.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: type.headline,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Row(
                          children: [
                            Icon(
                              LucideIcons.radio,
                              size: 14,
                              color: colors.danger,
                            ),
                            const SizedBox(width: AppSpace.s1),
                            Flexible(
                              child: Text(
                                'Live · ${c.host?.locked ?? false ? 'Locked · ' : ''}'
                                '${countOf(c.headcount, 'person', 'people')} · '
                                '${meeting.isOverrunning(DateTime.now()) ? 'was due to end' : 'until'} '
                                '${UkTime.time(meeting.endsAt)}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: type.footnote.copyWith(
                                  color: colors.textSecondary,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: AppSpace.s2),
                  _LeaveButton(onPressed: onLeave),
                ],
              ),
            ),
            if (c.reconnecting)
              const RoomNotice(
                icon: LucideIcons.wifiOff,
                text: 'Connection lost. Reconnecting…',
                busy: true,
              )
            else if (weak)
              const RoomNotice(
                icon: LucideIcons.wifiLow,
                text: 'Your connection is weak. Video may pause.',
              ),
            Expanded(
              child: grid
                  ? GridLayout(people: people)
                  : FocusLayout(
                      people: people,
                      onStopSharing: c.toggleScreenShare,
                    ),
            ),
            _ControlBar(
              controller: c,
              grid: grid,
              onToggleLayout: onToggleLayout,
              onShareLink: onShareLink,
            ),
          ],
        ),
      ),
    );
  }
}

class _LeaveButton extends StatelessWidget {
  const _LeaveButton({required this.onPressed});

  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return Semantics(
      button: true,
      label: 'Leave class',
      onTap: onPressed,
      child: ExcludeSemantics(
        child: PressableScale(
          child: SizedBox(
            height: AppSize.minTouch,
            child: Center(
              child: Material(
                color: colors.dangerSolid,
                shape: const StadiumBorder(),
                child: InkWell(
                  customBorder: const StadiumBorder(),
                  onTap: onPressed,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: AppSpace.s4,
                      vertical: AppSpace.s2,
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          LucideIcons.phoneOff,
                          size: AppSize.iconSm,
                          color: colors.onDanger,
                        ),
                        const SizedBox(width: AppSpace.s2),
                        Text(
                          'Leave',
                          style: context.type.button.copyWith(
                            color: colors.onDanger,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _ControlBar extends StatelessWidget {
  const _ControlBar({
    required this.controller,
    required this.grid,
    required this.onToggleLayout,
    required this.onShareLink,
  });

  final ClassRoomController controller;
  final bool grid;
  final VoidCallback onToggleLayout;
  final VoidCallback? onShareLink;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final busy = c.busyMedia;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        AppSpace.s2,
        AppSpace.s3,
        AppSpace.s2,
        AppSpace.s3 + context.bottomInset,
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
        children: [
          RoomControl(
            icon: c.micOn ? LucideIcons.mic : LucideIcons.micOff,
            label: 'Mic',
            semanticLabel: c.canPublishMic
                ? 'Microphone'
                : 'Microphone, turned off by the host',
            toggled: c.micOn,
            off: !c.micOn,
            onTap: c.canPublishMic && !busy ? c.toggleMic : null,
          ),
          RoomControl(
            icon: c.cameraOn ? LucideIcons.video : LucideIcons.videoOff,
            label: 'Camera',
            semanticLabel: c.canPublishCamera
                ? 'Camera'
                : 'Camera, turned off by the host',
            toggled: c.cameraOn,
            off: !c.cameraOn,
            onTap: c.canPublishCamera && !busy ? c.toggleCamera : null,
          ),
          if (c.canShareScreen)
            RoomControl(
              icon: c.sharingScreen
                  ? LucideIcons.screenShareOff
                  : LucideIcons.screenShare,
              label: 'Share',
              semanticLabel: 'Share your screen',
              toggled: c.sharingScreen,
              onTap: busy ? null : c.toggleScreenShare,
            ),
          RoomControl(
            icon: LucideIcons.messageCircle,
            label: 'Chat',
            semanticLabel: c.unread == 0
                ? 'Chat'
                : 'Chat, ${countOf(c.unread, 'new message')}',
            badge: c.unread,
            onTap: () => showRoomChat(context, c),
          ),
          RoomControl(
            icon: LucideIcons.users,
            label: 'People',
            semanticLabel: 'People, ${c.headcount}',
            onTap: () => showRoomPeople(context, c),
          ),
          RoomControl(
            icon: LucideIcons.ellipsis,
            label: 'More',
            semanticLabel: 'More options',
            onTap: () => showRoomMore(
              context,
              controller: c,
              grid: grid,
              onToggleLayout: onToggleLayout,
              onShareLink: onShareLink,
            ),
          ),
        ],
      ),
    );
  }
}

// ---- Other states -----------------------------------------------------------

class _Rejoining extends StatelessWidget {
  const _Rejoining({required this.onLeave});

  final VoidCallback onLeave;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpace.pageInset),
          child: Column(
            children: [
              const Spacer(),
              Semantics(
                liveRegion: true,
                child: Column(
                  children: [
                    const SizedBox.square(
                      dimension: 40,
                      child: CircularProgressIndicator(strokeWidth: 3),
                    ),
                    const SizedBox(height: AppSpace.s6),
                    Text(
                      'Reconnecting to the class…',
                      style: type.title,
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: AppSpace.s2),
                    Text(
                      'Your connection dropped. We’ll bring you back in as '
                      'soon as it’s back.',
                      style: type.body.copyWith(color: colors.textSecondary),
                      textAlign: TextAlign.center,
                    ),
                  ],
                ),
              ),
              const Spacer(),
              AppButton.secondary(
                label: 'Leave class',
                icon: LucideIcons.logOut,
                expand: true,
                onPressed: onLeave,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Closed extends StatelessWidget {
  const _Closed({required this.exit});

  final RoomExit? exit;

  @override
  Widget build(BuildContext context) {
    final (icon, title, message) = switch (exit) {
      RoomExit.removed => (
        LucideIcons.userX,
        'You were removed from the class',
        'A host removed you. If you think this is a mistake, talk to your '
            'instructor.',
      ),
      RoomExit.otherDevice => (
        LucideIcons.smartphone,
        'You joined on another device',
        'You can be in a class on one device at a time.',
      ),
      _ => (
        LucideIcons.circleCheck,
        'The class has ended',
        'Thanks for joining.',
      ),
    };
    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBar(),
      body: EmptyState(
        icon: icon,
        title: title,
        message: message,
        actionLabel: 'Back to the class page',
        onAction: () => Navigator.of(context).maybePop(),
      ),
    );
  }
}

class _Failed extends StatelessWidget {
  const _Failed({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Colors.transparent,
    appBar: AppBar(),
    body: ErrorState(
      title: 'You couldn’t join the class',
      message: message,
      onRetry: onRetry,
    ),
  );
}
