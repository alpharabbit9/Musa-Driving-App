import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/app_failure.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import 'data/meetings_api.dart';
import 'data/meetings_models.dart';

/// Text plus icon, never colour alone (Design.md §8.4).
StatusPill meetingStatusPill(MeetingStatus status) => switch (status) {
  MeetingStatus.scheduled => StatusPill(
    label: status.label,
    icon: LucideIcons.calendarClock,
  ),
  MeetingStatus.live => StatusPill(
    label: status.label,
    tone: StatusTone.success,
    icon: LucideIcons.radio,
  ),
  MeetingStatus.ended => StatusPill(
    label: status.label,
    icon: LucideIcons.circleCheck,
  ),
  MeetingStatus.cancelled => StatusPill(
    label: status.label,
    tone: StatusTone.danger,
    icon: LucideIcons.circleX,
  ),
};

/// `18:00–19:30`, in UK time.
String timeRange(MeetingSummary meeting) =>
    '${UkTime.time(meeting.startsAt)}–${UkTime.time(meeting.endsAt)}';

/// `90 minutes`, `1 hour`, `2 hours 30 minutes`.
String durationLabel(int minutes) {
  final hours = minutes ~/ 60;
  final rest = minutes % 60;
  final parts = [
    if (hours > 0) hours == 1 ? '1 hour' : '$hours hours',
    if (rest > 0) '$rest minutes',
  ];
  return minutes < 60 ? '$minutes minutes' : parts.join(' ');
}

/// One class in a list: title, then day and time, then the group.
class MeetingRow extends StatelessWidget {
  const MeetingRow({
    super.key,
    required this.meeting,
    required this.onTap,
    this.showDate = true,
  });

  final MeetingSummary meeting;
  final VoidCallback onTap;

  /// Off when the list is already one day.
  final bool showDate;

  @override
  Widget build(BuildContext context) {
    final when = showDate
        ? '${UkTime.shortDate(meeting.startsAt)}, ${timeRange(meeting)}'
        : timeRange(meeting);
    final emphasise =
        meeting.status == MeetingStatus.live ||
        meeting.status == MeetingStatus.cancelled;
    return ListRow(
      title: meeting.title,
      subtitle: '$when\n${meeting.groupName}',
      leadingIcon: meeting.status == MeetingStatus.live
          ? LucideIcons.radio
          : LucideIcons.calendarDays,
      trailing: emphasise ? meetingStatusPill(meeting.status) : null,
      showChevron: true,
      onTap: onTap,
    );
  }
}

/// Fetches [meeting]'s current code and shows it to its host, who can share
/// it at any time (ADR-007, Phase 13). Says so when there is none to show.
Future<void> shareClassLink(
  BuildContext context,
  WidgetRef ref,
  MeetingSummary meeting,
) async {
  final messenger = ScaffoldMessenger.of(context);
  void say(String text) => messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
  try {
    final shared = await ref.read(meetingsApiProvider).joinCode(meeting.id);
    if (!context.mounted) return;
    final code = shared.issued;
    if (code == null) {
      say(
        shared.active
            ? 'This code was made before codes could be shown again. Make a '
                  'new one to share it.'
            : 'No code works for this class. Make a new one to share it.',
      );
      return;
    }
    await showJoinCodeSheet(
      context,
      code: code,
      meeting: meeting,
      heading: code.link == null ? 'Share code' : 'Share link and code',
    );
  } on AppFailure catch (failure) {
    if (context.mounted) say(failure.userMessage);
  }
}

/// Shows a join code and its link, with Share (system sheet) and Copy.
Future<void> showJoinCodeSheet(
  BuildContext context, {
  required IssuedJoinCode code,
  required MeetingSummary meeting,
  required String heading,
}) {
  return showModalBottomSheet<void>(
    context: context,
    // Above the floating tab bar, not under it.
    useRootNavigator: true,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (context) =>
        _JoinCodeSheet(code: code, meeting: meeting, heading: heading),
  );
}

class _JoinCodeSheet extends ConsumerWidget {
  const _JoinCodeSheet({
    required this.code,
    required this.meeting,
    required this.heading,
  });

  final IssuedJoinCode code;
  final MeetingSummary meeting;
  final String heading;

  String get _shareText {
    final what =
        '“${meeting.title}” '
        '(${UkTime.shortDate(meeting.startsAt)}, ${timeRange(meeting)} UK '
        'time)';
    final link = code.link;
    return link == null
        ? 'Join code for $what: ${code.code}\n'
              'Open Musa Theory, tap “Join with a code” and enter it.'
        : 'Join $what:\n$link\n'
              'Or enter the code ${code.code} in the Musa Theory app.';
  }

  Future<void> _copy(BuildContext context, String text, String done) async {
    final messenger = ScaffoldMessenger.of(context);
    await Clipboard.setData(ClipboardData(text: text));
    messenger.showSnackBar(SnackBar(content: Text(done)));
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = context.colors;
    final type = context.type;
    final link = code.link;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
          AppSpace.pageInset,
          0,
          AppSpace.pageInset,
          AppSpace.s6,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(header: true, child: Text(heading, style: type.title)),
            const SizedBox(height: AppSpace.s2),
            Text(
              meeting.title,
              style: type.body.copyWith(color: colors.textSecondary),
            ),
            const SizedBox(height: AppSpace.s5),
            AppCard(
              color: colors.surfaceSecondary,
              padding: const EdgeInsets.symmetric(vertical: AppSpace.s6),
              child: Column(
                children: [
                  Semantics(
                    label: 'Join code ${code.code.split('').join(' ')}',
                    excludeSemantics: true,
                    child: Text(
                      code.code,
                      textAlign: TextAlign.center,
                      style: type.largeTitle.copyWith(
                        letterSpacing: 4,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                  if (link != null) ...[
                    const SizedBox(height: AppSpace.s2),
                    Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: AppSpace.s4,
                      ),
                      child: Text(
                        link.replaceFirst(RegExp('^https?://'), ''),
                        textAlign: TextAlign.center,
                        style: type.footnote.copyWith(
                          color: colors.textSecondary,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: AppSpace.s3),
            Text(
              link == null
                  ? 'Only approved students in the group can join with it.'
                  : 'The link opens the class in the app, or in a browser '
                        'without it. Only approved students in the group can '
                        'join.',
              style: type.footnote.copyWith(color: colors.textSecondary),
            ),
            const SizedBox(height: AppSpace.s5),
            AppButton(
              label: link == null ? 'Share code' : 'Share link and code',
              icon: LucideIcons.share2,
              expand: true,
              onPressed: () => ref.read(shareTextProvider)(
                _shareText,
                subject: 'Join code: ${meeting.title}',
              ),
            ),
            const SizedBox(height: AppSpace.s3),
            if (link != null) ...[
              AppButton.secondary(
                label: 'Copy link',
                icon: LucideIcons.link,
                expand: true,
                onPressed: () => _copy(context, link, 'Link copied'),
              ),
              const SizedBox(height: AppSpace.s3),
            ],
            AppButton.secondary(
              label: 'Copy code',
              icon: LucideIcons.copy,
              expand: true,
              onPressed: () => _copy(context, code.code, 'Join code copied'),
            ),
            const SizedBox(height: AppSpace.s2),
            AppButton.tertiary(
              label: 'Done',
              expand: true,
              onPressed: () => Navigator.of(context).pop(),
            ),
          ],
        ),
      ),
    );
  }
}
