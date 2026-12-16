import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import '../admin/admin_labels.dart';
import '../meetings/meetings_screen.dart';
import 'attendance_widgets.dart';
import 'correct_attendance_screen.dart';
import 'data/attendance_api.dart';
import 'data/attendance_models.dart';

/// One student in one class (I10, A9): the result, and each time they
/// joined and left. Admins correct a time or add a missing one here once
/// the class has ended.
class PersonAttendanceScreen extends ConsumerWidget {
  const PersonAttendanceScreen({
    super.key,
    required this.meetingId,
    required this.userId,
  });

  final String meetingId;
  final String userId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = personAttendanceProvider((
      meetingId: meetingId,
      userId: userId,
    ));
    return Scaffold(
      appBar: AppBar(title: const Text('Attendance record')),
      body: SafeArea(
        bottom: false,
        child: AsyncBody(
          value: ref.watch(provider),
          onRetry: () => ref.invalidate(provider),
          builder: (context, value) => _Record(value),
        ),
      ),
    );
  }
}

class _Record extends ConsumerWidget {
  const _Record(this.data);

  final PersonAttendance data;

  void _correct(BuildContext context, AttendanceInterval? interval) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) =>
            CorrectAttendanceScreen(record: data, interval: interval),
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = context.colors;
    final type = context.type;
    final student = data.student;
    final ready = data.state == AttendanceState.ready;
    final threshold = data.thresholdPercent;

    return ListView(
      padding: EdgeInsets.fromLTRB(
        AppSpace.pageInset,
        AppSpace.s4,
        AppSpace.pageInset,
        AppSpace.s8 + context.bottomInset,
      ),
      children: [
        Row(
          children: [
            PersonAvatar(
              name: student.user.displayName,
              photoUrl: student.user.photoUrl,
              size: AppSize.avatar,
            ),
            const SizedBox(width: AppSpace.s4),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Semantics(
                    header: true,
                    child: Text(student.user.displayName, style: type.title),
                  ),
                  const SizedBox(height: AppSpace.s1),
                  Text(
                    data.meeting.title,
                    style: type.subheadline.copyWith(
                      color: colors.textSecondary,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    whenLabel(data.meeting.startsAt),
                    style: type.footnote.copyWith(color: colors.textSecondary),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: AppSpace.s4),
        GroupedSection(
          footer: !ready
              ? 'Figures so far. The result follows a few minutes after the class ends.'
              : threshold == null
              ? 'No minimum percentage is set yet, so there is no result.'
              : 'Present means ${_number(threshold)}% of the class or more.',
          children: [
            if (ready)
              ListRow(
                title: 'Result',
                trailing: resultPill(
                  student.result,
                  needsReview: student.needsReview,
                ),
              ),
            ListRow(
              title: 'Time in class',
              value: attendedLabel(student.attendedSeconds, data.classSeconds),
            ),
            ListRow(
              title: 'Share of the class',
              value: percentLabel(student.percentage),
            ),
          ],
        ),
        if (student.needsReview) ...[
          const SizedBox(height: AppSpace.s4),
          AttendanceNotice(
            icon: LucideIcons.circleAlert,
            warning: true,
            text: data.canCorrect
                ? 'We couldn’t tell when they left for the time marked below. '
                      'It isn’t counted until you correct it.'
                : 'We couldn’t tell when they left for the time marked below. '
                      'It isn’t counted until an admin checks it.',
          ),
        ],
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          header: 'Times in class',
          footer: data.canCorrect && data.intervals.isNotEmpty
              ? 'Times are UK time. Tap one to correct it.'
              : 'Times are UK time.',
          children: [
            if (data.intervals.isEmpty)
              const ListRow(
                title: 'Never joined',
                leadingIcon: LucideIcons.circleOff,
              ),
            for (final interval in data.intervals)
              ListRow(
                key: ValueKey(interval.id),
                title: _span(interval),
                subtitle: _details(interval),
                leadingIcon: interval.notCounted
                    ? LucideIcons.circleOff
                    : interval.needsReview
                    ? LucideIcons.circleAlert
                    : LucideIcons.clock,
                leadingColor: interval.needsReview ? colors.warningText : null,
                onTap: data.canCorrect
                    ? () => _correct(context, interval)
                    : null,
              ),
            if (data.canCorrect)
              ListRow(
                title: 'Add a missing time',
                leadingIcon: LucideIcons.plus,
                onTap: () => _correct(context, null),
              ),
          ],
        ),
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          children: [
            ListRow(
              title: 'All their classes',
              subtitle: '${student.user.displayName}’s attendance',
              leadingIcon: LucideIcons.clipboardCheck,
              onTap: () => context.push(
                Routes.studentAttendance(currentRole(ref), student.user.id),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

String _number(double value) =>
    value == value.roundToDouble() ? '${value.round()}' : '$value';

String _span(AttendanceInterval interval) {
  final from = UkTime.time(interval.joinedAt);
  final left = interval.leftAt;
  if (interval.notCounted) return 'Joined $from, not counted';
  if (left == null) return '$from – in class now';
  if (interval.needsReview) return 'Joined $from, leaving time unknown';
  return '$from – ${UkTime.time(left)}';
}

String? _details(AttendanceInterval interval) {
  final correction = interval.correction;
  if (correction == null) {
    final left = interval.leftAt;
    if (interval.needsReview || left == null) return null;
    final minutes = left.difference(interval.joinedAt).inMinutes;
    return minutes == 0 ? 'Less than a minute' : '$minutes min';
  }
  final by = correction.by?.displayName ?? 'an admin';
  return 'Corrected by $by, ${whenLabel(correction.at)}\n'
      '“${correction.reason}”';
}
