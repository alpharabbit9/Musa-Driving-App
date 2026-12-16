import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_models.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import 'data/meetings_api.dart';
import 'data/meetings_models.dart';
import 'meeting_widgets.dart';

/// The next few classes, for the dashboards (S1, I1, A1), each on its own
/// frosted card. Below, one grouped card: "Join with a code" for everyone,
/// with "Schedule a class" and "Start a class now" for hosts (Design.md §16).
///
/// With [skipFirst], the soonest class is left out because a
/// [NextClassCard] above already shows it, and an empty list is left to
/// that card too.
class UpcomingClassesSection extends ConsumerWidget {
  const UpcomingClassesSection({
    super.key,
    required this.role,
    this.header = 'Next classes',
    this.limit = 3,
    this.skipFirst = false,
  });

  final Role role;
  final String header;
  final int limit;
  final bool skipFirst;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final upcoming = ref.watch(upcomingMeetingsProvider);
    final hosts = role != Role.student;
    final all = upcoming.value;
    final list = all == null || !skipFirst ? all : all.skip(1).toList();

    final cards = <Widget>[
      if (list != null)
        for (final meeting in list.take(limit))
          MeetingCard(
            key: ValueKey('next-${meeting.id}'),
            meeting: meeting,
            onTap: () => context.push(Routes.classDetail(role, meeting.id)),
          )
      else if (upcoming.hasError)
        GlassRowCard(
          icon: LucideIcons.triangleAlert,
          iconColor: context.colors.danger,
          title: 'Couldn’t load classes',
          lines: const ['Tap to try again'],
          onTap: () => ref.invalidate(upcomingMeetingsProvider),
        )
      else
        const InfoCard(
          icon: LucideIcons.calendarDays,
          title: 'Loading classes',
        ),
      // The hero card shows "No classes scheduled" when it can.
      if (all != null && all.isEmpty && !skipFirst)
        const InfoCard(
          icon: LucideIcons.calendarDays,
          title: 'No classes scheduled',
        ),
    ];

    final actions = <Widget>[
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
      ListRow(
        title: 'Join with a code',
        leadingIcon: LucideIcons.keyRound,
        onTap: () => context.push(Routes.joinByCode(role)),
      ),
    ];

    return Padding(
      padding: const EdgeInsets.only(top: AppSpace.s8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (cards.isNotEmpty) ...[
            SectionHeader(header),
            for (var i = 0; i < cards.length; i++) ...[
              if (i > 0) const SizedBox(height: AppSpace.s3),
              cards[i],
            ],
          ],
          if (actions.isNotEmpty) ...[
            if (cards.isNotEmpty) const SizedBox(height: AppSpace.s4),
            GroupedSection(children: actions),
          ],
          if (!hosts && cards.isNotEmpty) const _Footnote('Times are UK time.'),
        ],
      ),
    );
  }
}

/// One class on its own frosted card: title, day and time, group.
class MeetingCard extends StatelessWidget {
  const MeetingCard({super.key, required this.meeting, required this.onTap});

  final MeetingSummary meeting;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final when =
        '${UkTime.shortDate(meeting.startsAt)} · ${timeRange(meeting)}';
    final emphasise =
        meeting.status == MeetingStatus.live ||
        meeting.status == MeetingStatus.cancelled;
    return GlassRowCard(
      icon: meeting.status == MeetingStatus.live
          ? LucideIcons.radio
          : LucideIcons.calendarDays,
      title: meeting.title,
      lines: [when, meeting.groupName],
      trailing: emphasise ? meetingStatusPill(meeting.status) : null,
      semanticLabel:
          '${meeting.title}, ${emphasise ? '${meeting.status.label}, ' : ''}'
          '$when UK time, ${meeting.groupName}',
      onTap: onTap,
    );
  }
}

/// A non-interactive frosted card for loading and empty states.
class InfoCard extends StatelessWidget {
  const InfoCard({super.key, required this.icon, required this.title});

  final IconData icon;
  final String title;

  @override
  Widget build(BuildContext context) {
    return AppCard(
      padding: const EdgeInsets.all(AppSpace.s4),
      child: Row(
        children: [
          GlassIconTile(icon: icon, color: context.colors.textSecondary),
          const SizedBox(width: AppSpace.s4),
          Expanded(
            child: Text(
              title,
              style: context.type.body.copyWith(
                color: context.colors.textSecondary,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _Footnote extends StatelessWidget {
  const _Footnote(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppSpace.s1,
        AppSpace.s2,
        AppSpace.s1,
        0,
      ),
      child: Text(
        text,
        style: context.type.footnote.copyWith(
          color: context.colors.textSecondary,
        ),
      ),
    );
  }
}

/// The image-backed hero at the top of student and instructor Home
/// (Design.md §16): the soonest class, or the one running now. When there
/// is no class it says so; while the list loads, or if it fails, it stays
/// out of the way and the section below reports instead.
class NextClassCard extends ConsumerWidget {
  const NextClassCard({super.key, required this.role});

  final Role role;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(upcomingMeetingsProvider).value;
    if (list == null) return const SizedBox.shrink();
    if (list.isEmpty) {
      return HeroCard(
        icon: LucideIcons.calendarDays,
        title: 'No classes scheduled',
        metaIcon: LucideIcons.calendar,
        meta: role == Role.student ? 'Nothing booked yet' : 'Nothing planned',
        caption: role == Role.student
            ? 'Your next class will appear here.'
            : 'Schedule one below.',
        semanticLabel: 'No classes scheduled.',
      );
    }
    final meeting = list.first;
    final live = meeting.status == MeetingStatus.live;
    final when = live
        ? meeting.isOverrunning(DateTime.now())
              ? 'Live now · was due to end ${UkTime.time(meeting.endsAt)}'
              : 'Live now · until ${UkTime.time(meeting.endsAt)}'
        : '${UkTime.shortDate(meeting.startsAt)} · ${timeRange(meeting)}';

    return HeroCard(
      icon: LucideIcons.trafficCone,
      title: meeting.title,
      metaIcon: live ? LucideIcons.radio : LucideIcons.calendar,
      meta: when,
      caption: meeting.groupName,
      onTap: () => context.push(Routes.classDetail(role, meeting.id)),
      semanticLabel:
          '${live ? 'Class running now' : 'Next class'}: ${meeting.title}, '
          '$when UK time, ${meeting.groupName}. Open class.',
    );
  }
}
