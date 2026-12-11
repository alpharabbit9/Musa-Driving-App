import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_models.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/widgets.dart';
import 'data/meetings_api.dart';
import 'meeting_widgets.dart';

/// The next few classes, for the dashboards (S1, I1, A1). Hosts also get
/// "Schedule a class" and "Start a class now".
class UpcomingClassesSection extends ConsumerWidget {
  const UpcomingClassesSection({
    super.key,
    required this.role,
    this.header = 'Next classes',
    this.limit = 3,
  });

  final Role role;
  final String header;
  final int limit;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final upcoming = ref.watch(upcomingMeetingsProvider);
    final hosts = role != Role.student;
    final list = upcoming.value;
    return GroupedSection(
      header: header,
      footer: hosts ? null : 'Times are UK time.',
      children: [
        if (list != null)
          for (final meeting in list.take(limit))
            MeetingRow(
              key: ValueKey('next-${meeting.id}'),
              meeting: meeting,
              onTap: () => context.push(Routes.classDetail(role, meeting.id)),
            )
        else if (upcoming.hasError)
          ListRow(
            title: 'Couldn’t load classes',
            subtitle: 'Tap to try again',
            leadingIcon: LucideIcons.triangleAlert,
            leadingColor: context.colors.danger,
            onTap: () => ref.invalidate(upcomingMeetingsProvider),
          )
        else
          const ListRow(
            title: 'Loading classes',
            leadingIcon: LucideIcons.calendarDays,
          ),
        if (list != null && list.isEmpty && !hosts)
          const ListRow(
            title: 'No classes scheduled',
            leadingIcon: LucideIcons.calendarDays,
          ),
        if (list != null && list.length > limit)
          ListRow(
            title: 'All classes',
            leadingIcon: LucideIcons.calendarRange,
            onTap: () => context.push(Routes.classes(role)),
          ),
        if (hosts) ...[
          ListRow(
            title: 'Schedule a class',
            leadingIcon: LucideIcons.calendarPlus,
            onTap: () => context.push(Routes.classNew(role)),
          ),
          ListRow(
            title: 'Start a class now',
            leadingIcon: LucideIcons.radio,
            onTap: () => context.push(Routes.classNew(role, instant: true)),
          ),
        ],
      ],
    );
  }
}
