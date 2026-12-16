import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/theme/app_theme.dart';
import '../../../core/theme/tokens/app_tokens.dart';
import '../../../core/widgets/widgets.dart';
import '../data/moderation_models.dart';
import 'class_room_controller.dart';
import 'host_controls.dart';
import 'room_model.dart';

/// The host's parts of the class room sheets (plan.md Phase 11; I8): class
/// controls in "More", and one student's controls from the people list.

/// What the last host action did. A live region, so it is read out; it
/// lives in the sheet because a snack bar would sit behind it.
class HostOutcome extends StatelessWidget {
  const HostOutcome({super.key, required this.controls});

  final HostControls controls;

  @override
  Widget build(BuildContext context) {
    final outcome = controls.outcome;
    final colors = context.colors;
    return AnimatedSwitcher(
      duration: context.reduceMotion ? Duration.zero : AppMotion.fast,
      child: outcome == null
          ? const SizedBox.shrink()
          : Padding(
              key: ValueKey(outcome),
              padding: const EdgeInsets.only(bottom: AppSpace.s3),
              child: Semantics(
                liveRegion: true,
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpace.s3,
                    vertical: AppSpace.s3,
                  ),
                  decoration: BoxDecoration(
                    color: outcome.failed ? colors.dangerBg : colors.successBg,
                    borderRadius: BorderRadius.circular(AppRadius.md),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        outcome.failed
                            ? LucideIcons.circleAlert
                            : LucideIcons.circleCheck,
                        size: AppSize.iconSm,
                        color: outcome.failed
                            ? colors.dangerText
                            : colors.successText,
                      ),
                      const SizedBox(width: AppSpace.s2),
                      Expanded(
                        child: Text(
                          outcome.text,
                          style: context.type.callout.copyWith(
                            color: outcome.failed
                                ? colors.dangerText
                                : colors.successText,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
    );
  }
}

/// "More" for hosts: lock, mute everyone, and what students may use.
class HostClassControls extends StatelessWidget {
  const HostClassControls({super.key, required this.controls});

  final HostControls controls;

  @override
  Widget build(BuildContext context) {
    final c = controls;
    final busy = c.busy;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        HostOutcome(controls: c),
        GroupedSection(
          header: 'Class controls',
          footer:
              'While it’s locked, a student whose connection drops can’t '
              'come back in until you unlock it.',
          children: [
            AppSwitchRow(
              title: 'Lock the class',
              subtitle: c.locked ? 'No one else can join' : 'Students can join',
              leadingIcon: c.locked ? LucideIcons.lock : LucideIcons.lockOpen,
              value: c.locked,
              onChanged: busy ? null : c.setLocked,
            ),
            ListRow(
              title: 'Mute all students',
              subtitle: 'They can unmute themselves',
              leadingIcon: LucideIcons.micOff,
              showChevron: false,
              onTap: busy ? null : c.muteAll,
            ),
          ],
        ),
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          header: 'Students can use',
          footer: 'Applies at once, to everyone except hosts.',
          children: [
            for (final media in ClassMedia.values)
              AppSwitchRow(
                title: _title(media),
                leadingIcon: mediaIcon(media, on: c.allows(media)),
                value: c.allows(media),
                onChanged: busy
                    ? null
                    : (allowed) => c.setAllowed(media, allowed: allowed),
              ),
          ],
        ),
      ],
    );
  }
}

String _title(ClassMedia media) => switch (media) {
  ClassMedia.mic => 'Microphone',
  ClassMedia.camera => 'Camera',
  ClassMedia.screenShare => 'Screen share',
};

IconData mediaIcon(ClassMedia media, {required bool on}) => switch (media) {
  ClassMedia.mic => on ? LucideIcons.mic : LucideIcons.micOff,
  ClassMedia.camera => on ? LucideIcons.video : LucideIcons.videoOff,
  ClassMedia.screenShare =>
    on ? LucideIcons.screenShare : LucideIcons.screenShareOff,
};

/// One student's controls, over the people list.
Future<void> showStudentControls(
  BuildContext context, {
  required ClassRoomController controller,
  required HostControls controls,
  required String userId,
  required String name,
}) {
  controls.clearOutcome();
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    useSafeArea: true,
    builder: (context) => ListenableBuilder(
      listenable: Listenable.merge([controller, controls]),
      builder: (context, _) => StudentControlsPanel(
        person: controller.people.where((p) => p.userId == userId).firstOrNull,
        controls: controls,
        userId: userId,
        name: name,
      ),
    ),
  );
}

class StudentControlsPanel extends StatelessWidget {
  const StudentControlsPanel({
    super.key,
    required this.person,
    required this.controls,
    required this.userId,
    required this.name,
  });

  /// Null once they have left.
  final RoomPerson? person;
  final HostControls controls;
  final String userId;
  final String name;

  Future<void> _remove(BuildContext context) async {
    final ok = await showConfirmDialog(
      context,
      title: 'Remove $name?',
      message: 'They leave the class now. They can join again with the code.',
      confirmLabel: 'Remove from class',
      destructive: true,
    );
    if (!ok) return;
    final done = await controls.remove(userId, name);
    if (done && context.mounted) Navigator.of(context).pop();
  }

  Future<void> _ban(BuildContext context) async {
    final reason = await showReasonDialog(
      context,
      title: 'Remove $name for good?',
      message:
          'They leave now and can’t come back into this class unless a host '
          'lets them. Other classes aren’t affected. The reason is kept in '
          'the activity log; $name doesn’t see it.',
      required: false,
      hint: 'For example: kept interrupting',
      confirmLabel: 'Remove and block',
      destructive: true,
    );
    if (reason == null) return;
    final done = await controls.remove(
      userId,
      name,
      ban: true,
      reason: reason.isEmpty ? null : reason,
    );
    if (done && context.mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final colors = context.colors;
    final c = controls;
    final busy = c.busy;
    final here = person;
    final blocked = c.blockedFor(userId);
    final active = [
      if (here?.micOn ?? false) ClassMedia.mic,
      if (here?.hasCamera ?? false) ClassMedia.camera,
      if (here?.hasScreen ?? false) ClassMedia.screenShare,
    ];

    return SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(
        AppSpace.pageInset,
        0,
        AppSpace.pageInset,
        AppSpace.s6 + context.bottomInset,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(header: true, child: Text(name, style: type.title)),
          const SizedBox(height: AppSpace.s1),
          Text(
            here == null ? 'Not in the class now' : 'In the class now',
            style: type.footnote.copyWith(color: colors.textSecondary),
          ),
          const SizedBox(height: AppSpace.s4),
          HostOutcome(controls: c),
          if (active.isNotEmpty) ...[
            GroupedSection(
              header: 'On now',
              children: [
                for (final media in active)
                  ListRow(
                    title: switch (media) {
                      ClassMedia.mic => 'Mute',
                      ClassMedia.camera => 'Turn off camera',
                      ClassMedia.screenShare => 'Stop screen share',
                    },
                    subtitle: 'They can turn it back on',
                    leadingIcon: mediaIcon(media, on: false),
                    showChevron: false,
                    onTap: busy ? null : () => c.mute(userId, name, media),
                  ),
              ],
            ),
            const SizedBox(height: AppSpace.sectionGap),
          ],
          GroupedSection(
            header: 'Can use in this class',
            footer:
                'Switching one off lasts for the rest of this class, even '
                'if they leave and come back.',
            children: [
              for (final media in ClassMedia.values)
                AppSwitchRow(
                  title: _title(media),
                  subtitle: c.allows(media) ? null : 'Off for all students',
                  leadingIcon: mediaIcon(
                    media,
                    on: c.allows(media) && !blocked.contains(media),
                  ),
                  value: c.allows(media) && !blocked.contains(media),
                  onChanged: busy || !c.allows(media)
                      ? null
                      : (on) => c.setBlocked(userId, name, media, blocked: !on),
                ),
            ],
          ),
          const SizedBox(height: AppSpace.sectionGap),
          GroupedSection(
            children: [
              if (here != null)
                ListRow(
                  title: 'Remove from class',
                  subtitle: 'They can join again',
                  leadingIcon: LucideIcons.logOut,
                  destructive: true,
                  showChevron: false,
                  onTap: busy ? null : () => _remove(context),
                ),
              ListRow(
                title: 'Remove and block',
                subtitle: 'They can’t come back into this class',
                leadingIcon: LucideIcons.ban,
                destructive: true,
                showChevron: false,
                onTap: busy ? null : () => _ban(context),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
