import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/theme/app_theme.dart';
import '../../../core/theme/tokens/app_tokens.dart';
import '../../../core/utils/plural.dart';
import '../../../core/utils/uk_time.dart';
import '../../../core/widgets/widgets.dart';
import 'class_room_controller.dart';
import 'host_sheets.dart';
import 'room_model.dart';

/// The class room's bottom sheets: chat, people, more options and the
/// host's leave choice. Each one listens to the controller, so it stays
/// current while open.

Future<void> showRoomChat(
  BuildContext context,
  ClassRoomController controller,
) async {
  controller.chatOpen = true;
  try {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      useSafeArea: true,
      builder: (context) => _ChatSheet(controller: controller),
    );
  } finally {
    controller.chatOpen = false;
  }
}

class _ChatSheet extends StatefulWidget {
  const _ChatSheet({required this.controller});

  final ClassRoomController controller;

  @override
  State<_ChatSheet> createState() => _ChatSheetState();
}

class _ChatSheetState extends State<_ChatSheet> {
  final _text = TextEditingController();
  bool _sending = false;
  String? _error;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_sending || _text.text.trim().isEmpty) return;
    setState(() {
      _sending = true;
      _error = null;
    });
    final sent = await widget.controller.sendChat(_text.text);
    if (!mounted) return;
    setState(() {
      _sending = false;
      if (sent) {
        _text.clear();
      } else {
        _error = 'Your message wasn’t sent. Try again.';
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final keyboard = MediaQuery.viewInsetsOf(context).bottom;
    return SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.75,
      child: Padding(
        padding: EdgeInsets.only(bottom: keyboard),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpace.pageInset,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Semantics(
                    header: true,
                    child: Text('Class chat', style: type.title),
                  ),
                  const SizedBox(height: AppSpace.s1),
                  Text(
                    'Everyone in the class sees your messages. They aren’t '
                    'saved after the class.',
                    style: type.footnote.copyWith(color: colors.textSecondary),
                  ),
                ],
              ),
            ),
            const SizedBox(height: AppSpace.s3),
            Expanded(
              child: ListenableBuilder(
                listenable: widget.controller,
                builder: (context, _) {
                  final messages = widget.controller.messages;
                  if (messages.isEmpty) {
                    return const EmptyState(
                      icon: LucideIcons.messagesSquare,
                      title: 'No messages yet',
                      message: 'Ask a question or say hello.',
                    );
                  }
                  // Newest at the bottom, kept in view as messages arrive.
                  return ListView.builder(
                    reverse: true,
                    padding: const EdgeInsets.symmetric(
                      horizontal: AppSpace.pageInset,
                      vertical: AppSpace.s2,
                    ),
                    itemCount: messages.length,
                    itemBuilder: (context, i) {
                      final message = messages[messages.length - 1 - i];
                      return _Bubble(
                        key: ValueKey(message.id),
                        message: message,
                      );
                    },
                  );
                },
              ),
            ),
            Padding(
              padding: EdgeInsets.fromLTRB(
                AppSpace.pageInset,
                AppSpace.s2,
                AppSpace.s2,
                AppSpace.s3 + (keyboard > 0 ? 0 : context.bottomInset),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Expanded(
                    child: AppTextField(
                      label: 'Message',
                      controller: _text,
                      hint: 'Write a message',
                      error: _error,
                      maxLength: chatMaxLength,
                      textInputAction: TextInputAction.send,
                      onSubmitted: (_) => _send(),
                    ),
                  ),
                  const SizedBox(width: AppSpace.s1),
                  Padding(
                    padding: const EdgeInsets.only(bottom: AppSpace.s1),
                    child: IconButton(
                      tooltip: 'Send',
                      onPressed: _sending ? null : _send,
                      icon: const Icon(LucideIcons.sendHorizontal),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({super.key, required this.message});

  final RoomChatMessage message;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final mine = message.isMine;
    final time = UkTime.time(message.sentAt);
    return Semantics(
      label: '${mine ? 'You' : message.senderName} at $time: ${message.text}',
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.only(bottom: AppSpace.s3),
          child: Column(
            crossAxisAlignment: mine
                ? CrossAxisAlignment.end
                : CrossAxisAlignment.start,
            children: [
              Text(
                mine ? 'You · $time' : '${message.senderName} · $time',
                style: type.caption.copyWith(color: colors.textSecondary),
              ),
              const SizedBox(height: 2),
              ConstrainedBox(
                constraints: BoxConstraints(
                  maxWidth: MediaQuery.sizeOf(context).width * 0.78,
                ),
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: mine
                        ? colors.surfaceTertiary
                        : colors.surfaceSecondary,
                    borderRadius: BorderRadius.circular(AppRadius.lg),
                    border: Border.all(
                      color: colors.cardBorder,
                      width: AppStroke.hairline,
                    ),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: AppSpace.s3,
                      vertical: AppSpace.s2,
                    ),
                    child: SelectableText(message.text, style: type.body),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Who is in the class (I7). Hosts tap a student for their controls, and
/// see who was removed for good (I8); students get a plain list.
Future<void> showRoomPeople(
  BuildContext context,
  ClassRoomController controller,
) {
  final host = controller.host;
  host
    ?..clearOutcome()
    ..refresh();
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    useSafeArea: true,
    builder: (context) => SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.7,
      child: ListenableBuilder(
        listenable: Listenable.merge([controller, host]),
        builder: (context, _) {
          final people = orderPeople(controller.people);
          final removed = host?.removed ?? const [];
          final type = context.type;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: AppSpace.pageInset,
                ),
                child: Semantics(
                  header: true,
                  child: Text(
                    'In the class · '
                    '${countOf(people.length, 'person', 'people')}',
                    style: type.title,
                  ),
                ),
              ),
              const SizedBox(height: AppSpace.s3),
              if (host != null)
                Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpace.pageInset,
                  ),
                  child: HostOutcome(controls: host),
                ),
              Expanded(
                child: CustomScrollView(
                  slivers: [
                    SliverList.builder(
                      itemCount: people.length,
                      itemBuilder: (context, i) {
                        final person = people[i];
                        final userId = person.userId;
                        final manage =
                            host != null &&
                            !person.isHost &&
                            !person.isLocal &&
                            userId != null;
                        return PersonRow(
                          key: ValueKey(person.identity),
                          person: person,
                          onTap: manage
                              ? () => showStudentControls(
                                  context,
                                  controller: controller,
                                  controls: host,
                                  userId: userId,
                                  name: person.name,
                                )
                              : null,
                        );
                      },
                    ),
                    if (host != null && removed.isNotEmpty)
                      SliverPadding(
                        padding: const EdgeInsets.fromLTRB(
                          AppSpace.pageInset,
                          AppSpace.sectionGap,
                          AppSpace.pageInset,
                          0,
                        ),
                        sliver: SliverToBoxAdapter(
                          child: GroupedSection(
                            header: 'Removed from this class',
                            children: [
                              for (final student in removed)
                                ListRow(
                                  key: ValueKey('removed-${student.user.id}'),
                                  title: student.user.displayName,
                                  leadingIcon: LucideIcons.userX,
                                  trailing: AppButton.tertiary(
                                    label: 'Let back in',
                                    onPressed: host.busy
                                        ? null
                                        : () => host.letBackIn(
                                            student.user.id,
                                            student.user.displayName,
                                          ),
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ),
                    SliverPadding(
                      padding: EdgeInsets.only(
                        bottom: AppSpace.s6 + context.bottomInset,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    ),
  );
}

/// One person in the list: who they are and what they have on.
class PersonRow extends StatelessWidget {
  const PersonRow({super.key, required this.person, this.onTap});

  final RoomPerson person;

  /// Opens a student's controls (hosts).
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final colors = context.colors;
    final role = [
      if (person.isLocal) 'You',
      if (person.isHost) 'Host',
    ].join(' · ');
    return Semantics(
      label: [
        person.name,
        if (role.isNotEmpty) role,
        person.micOn ? 'microphone on' : 'microphone off',
        person.hasCamera ? 'camera on' : 'camera off',
        if (person.hasScreen) 'sharing their screen',
      ].join(', '),
      button: onTap != null,
      hint: onTap == null ? null : 'Opens their controls',
      onTap: onTap,
      child: ExcludeSemantics(
        child: ListTile(
          minTileHeight: 56,
          onTap: onTap,
          contentPadding: const EdgeInsets.symmetric(
            horizontal: AppSpace.pageInset,
          ),
          leading: PersonAvatar(name: person.name, photoUrl: person.photoUrl),
          title: Text(
            person.name,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: type.body,
          ),
          subtitle: role.isEmpty
              ? null
              : Text(
                  role,
                  style: type.footnote.copyWith(color: colors.textSecondary),
                ),
          trailing: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (person.hasScreen) ...[
                Icon(
                  LucideIcons.screenShare,
                  size: AppSize.iconSm,
                  color: colors.textPrimary,
                ),
                const SizedBox(width: AppSpace.s3),
              ],
              Icon(
                person.hasCamera ? LucideIcons.video : LucideIcons.videoOff,
                size: AppSize.iconSm,
                color: person.hasCamera
                    ? colors.textPrimary
                    : colors.textSecondary,
              ),
              const SizedBox(width: AppSpace.s3),
              Icon(
                person.micOn ? LucideIcons.mic : LucideIcons.micOff,
                size: AppSize.iconSm,
                color: person.micOn ? colors.textPrimary : colors.textSecondary,
              ),
              if (onTap != null) ...[
                const SizedBox(width: AppSpace.s3),
                Icon(
                  LucideIcons.chevronRight,
                  size: AppSize.iconSm,
                  color: colors.textSecondary,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Less-used controls: layout, audio output and camera; for hosts, the
/// class controls first (I8).
Future<void> showRoomMore(
  BuildContext context, {
  required ClassRoomController controller,
  required bool grid,
  required VoidCallback onToggleLayout,
  VoidCallback? onShareLink,
}) {
  final host = controller.host;
  host
    ?..clearOutcome()
    ..refresh();
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    useSafeArea: true,
    builder: (sheet) => ListenableBuilder(
      listenable: Listenable.merge([controller, host]),
      builder: (context, _) => SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          AppSpace.pageInset,
          0,
          AppSpace.pageInset,
          AppSpace.s6 + context.bottomInset,
        ),
        child: Column(
          children: [
            if (host != null) ...[
              if (onShareLink != null) ...[
                GroupedSection(
                  header: 'Invite',
                  children: [
                    ListRow(
                      title: 'Share link and code',
                      leadingIcon: LucideIcons.share2,
                      onTap: () {
                        Navigator.of(sheet).pop();
                        onShareLink();
                      },
                    ),
                  ],
                ),
                const SizedBox(height: AppSpace.sectionGap),
              ],
              HostClassControls(controls: host),
              const SizedBox(height: AppSpace.sectionGap),
            ],
            GroupedSection(
              header: host == null ? null : 'Your view',
              children: [
                ListRow(
                  title: grid
                      ? 'Show the speaker large'
                      : 'Show everyone in a grid',
                  leadingIcon: grid
                      ? LucideIcons.panelTop
                      : LucideIcons.layoutGrid,
                  onTap: () {
                    Navigator.of(sheet).pop();
                    onToggleLayout();
                  },
                ),
                ListRow(
                  title: controller.speakerOn
                      ? 'Use the phone earpiece'
                      : 'Use the loudspeaker',
                  subtitle: controller.speakerOn
                      ? 'Sound is on the loudspeaker'
                      : 'Sound is on the earpiece',
                  leadingIcon: controller.speakerOn
                      ? LucideIcons.ear
                      : LucideIcons.volume2,
                  onTap: controller.toggleSpeaker,
                ),
                if (controller.cameraOn)
                  ListRow(
                    title: 'Switch camera',
                    leadingIcon: LucideIcons.switchCamera,
                    onTap: controller.flipCamera,
                  ),
              ],
            ),
          ],
        ),
      ),
    ),
  );
}

/// What a host does when leaving: just leave (the class stays live and
/// they can come back) or end it for everyone.
enum HostLeaveChoice { leave, end }

Future<HostLeaveChoice?> showHostLeaveSheet(BuildContext context) =>
    showModalBottomSheet<HostLeaveChoice>(
      context: context,
      showDragHandle: true,
      useSafeArea: true,
      builder: (sheet) {
        final type = sheet.type;
        final colors = sheet.colors;
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.pageInset,
              0,
              AppSpace.pageInset,
              AppSpace.s4,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(
                  header: true,
                  child: Text('Leave the class?', style: type.title),
                ),
                const SizedBox(height: AppSpace.s1),
                Text(
                  'If you just leave, the class stays live and you can come '
                  'back. Ending it disconnects everyone.',
                  style: type.body.copyWith(color: colors.textSecondary),
                ),
                const SizedBox(height: AppSpace.s6),
                AppButton.destructive(
                  label: 'End class for everyone',
                  icon: LucideIcons.square,
                  expand: true,
                  onPressed: () => Navigator.of(sheet).pop(HostLeaveChoice.end),
                ),
                const SizedBox(height: AppSpace.s3),
                AppButton.secondary(
                  label: 'Leave, keep it live',
                  icon: LucideIcons.logOut,
                  expand: true,
                  onPressed: () =>
                      Navigator.of(sheet).pop(HostLeaveChoice.leave),
                ),
                const SizedBox(height: AppSpace.s3),
                AppButton.tertiary(
                  label: 'Stay in the class',
                  expand: true,
                  onPressed: () => Navigator.of(sheet).pop(),
                ),
              ],
            ),
          ),
        );
      },
    );
