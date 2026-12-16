import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'data/attendance_models.dart';

/// Words and pieces shared by the attendance screens (S7, I9, I10, A9).

/// "74%". Rounded down, so a result just under the minimum never looks as
/// if it met it.
String percentLabel(double percentage) => '${percentage.floor()}%';

/// "55 of 60 min". Whole minutes, rounded down.
String attendedLabel(int attendedSeconds, int classSeconds) =>
    '${attendedSeconds ~/ 60} of ${classSeconds ~/ 60} min';

/// Text plus icon, never colour alone (Design.md §8.4).
StatusPill resultPill(AttendanceResult result, {required bool needsReview}) =>
    switch (result) {
      AttendanceResult.present => const StatusPill(
        label: 'Present',
        tone: StatusTone.success,
        icon: LucideIcons.circleCheck,
      ),
      AttendanceResult.absent => const StatusPill(
        label: 'Absent',
        tone: StatusTone.danger,
        icon: LucideIcons.circleX,
      ),
      AttendanceResult.pending when needsReview => const StatusPill(
        label: 'To check',
        tone: StatusTone.warning,
        icon: LucideIcons.circleAlert,
      ),
      AttendanceResult.pending => const StatusPill(
        label: 'Pending',
        icon: LucideIcons.clock,
      ),
    };

/// A short explanation in a tinted card: why figures aren't final, or what
/// an admin has to do.
class AttendanceNotice extends StatelessWidget {
  const AttendanceNotice({
    super.key,
    required this.icon,
    required this.text,
    this.warning = false,
  });

  final IconData icon;
  final String text;
  final bool warning;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return AppCard(
      color: warning ? colors.warningBg : colors.infoBg,
      padding: const EdgeInsets.all(AppSpace.s4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            icon,
            size: AppSize.iconMd,
            color: warning ? colors.warningText : colors.infoText,
          ),
          const SizedBox(width: AppSpace.s3),
          Expanded(
            child: Text(
              text,
              style: context.type.callout.copyWith(color: colors.textPrimary),
            ),
          ),
        ],
      ),
    );
  }
}

/// Counts side by side ("12 Present", "2 Absent"): one card, so they read
/// as one summary.
class AttendanceCounts extends StatelessWidget {
  const AttendanceCounts({super.key, required this.counts});

  final List<(String label, int value)> counts;

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final colors = context.colors;
    // At large text sizes the counts stack instead of squeezing.
    final stack = MediaQuery.textScalerOf(context).scale(1) > 1.5;
    Widget cell((String, int) count) => Semantics(
      label: '${count.$1}: ${count.$2}',
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpace.s1),
        child: Column(
          children: [
            Text(
              '${count.$2}',
              style: type.title.copyWith(
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
            const SizedBox(height: 2),
            Text(
              count.$1,
              textAlign: TextAlign.center,
              style: type.footnote.copyWith(color: colors.textSecondary),
            ),
          ],
        ),
      ),
    );
    return AppCard(
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpace.s3,
        vertical: AppSpace.s4,
      ),
      child: stack
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [for (final count in counts) cell(count)],
            )
          : Row(
              children: [
                for (final count in counts) Expanded(child: cell(count)),
              ],
            ),
    );
  }
}
