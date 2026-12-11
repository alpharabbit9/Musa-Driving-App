import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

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

/// Shows a join code once, with Share (system sheet) and Copy. The code
/// can't be shown again: only its hash is stored (ADR-007).
Future<void> showJoinCodeSheet(
  BuildContext context, {
  required IssuedJoinCode code,
  required MeetingSummary meeting,
  required String heading,
}) {
  return showModalBottomSheet<void>(
    context: context,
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

  String get _shareText =>
      'Join code for “${meeting.title}” '
      '(${UkTime.shortDate(meeting.startsAt)}, ${timeRange(meeting)} UK time): '
      '${code.code}\n'
      'Open Musa Theory, go to Classes, choose the class and enter the code.';

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = context.colors;
    final type = context.type;
    return SafeArea(
      child: Padding(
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
              child: Semantics(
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
            ),
            const SizedBox(height: AppSpace.s3),
            Text(
              'Shown only now. If you lose it, make a new code: the old one '
              'stops working. Students also need to be in the group.',
              style: type.footnote.copyWith(color: colors.textSecondary),
            ),
            const SizedBox(height: AppSpace.s5),
            AppButton(
              label: 'Share code',
              icon: LucideIcons.share2,
              expand: true,
              onPressed: () => ref.read(shareTextProvider)(
                _shareText,
                subject: 'Join code: ${meeting.title}',
              ),
            ),
            const SizedBox(height: AppSpace.s3),
            AppButton.secondary(
              label: 'Copy code',
              icon: LucideIcons.copy,
              expand: true,
              onPressed: () async {
                final messenger = ScaffoldMessenger.of(context);
                await Clipboard.setData(ClipboardData(text: code.code));
                messenger.showSnackBar(
                  const SnackBar(content: Text('Join code copied')),
                );
              },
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
