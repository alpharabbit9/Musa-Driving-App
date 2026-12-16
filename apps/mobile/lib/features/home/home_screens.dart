import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_models.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../groups/group_widgets.dart';
import '../groups/data/groups_api.dart';
import '../groups/data/groups_models.dart';
import '../meetings/data/meetings_api.dart';
import '../meetings/upcoming_classes_section.dart';
import 'dashboard_layout.dart';
import 'home_greeting.dart';

/// Student Home (S1): the next class as the hero, what comes after it, then
/// the groups they are in.
class StudentHomeScreen extends ConsumerWidget {
  const StudentHomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return _GroupsHome(
      provider: myGroupsProvider,
      subtitle: 'Here’s your learning overview.',
      header: 'Your groups',
      emptyTitle: 'You’re not in a group yet',
      emptyFooter:
          'Your school adds you to a group. You’ll see it here once they do.',
      showStudents: false,
      role: Role.student,
      open: (group) => context.push(Routes.studentGroup(group.id)),
    );
  }
}

/// Instructor Home (I1): the next class as the hero, the classes after it
/// with quick actions, then the groups they teach.
class InstructorHomeScreen extends ConsumerWidget {
  const InstructorHomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return _GroupsHome(
      provider: teachingGroupsProvider,
      subtitle: 'Here’s your teaching overview.',
      header: 'Groups you teach',
      emptyTitle: 'No groups yet',
      emptyFooter: 'An admin assigns you to groups. They appear here.',
      showStudents: true,
      role: Role.instructor,
      open: (group) => context.push(Routes.instructorGroup(group.id)),
    );
  }
}

class _GroupsHome extends ConsumerWidget {
  const _GroupsHome({
    required this.provider,
    required this.subtitle,
    required this.header,
    required this.emptyTitle,
    required this.emptyFooter,
    required this.showStudents,
    required this.role,
    required this.open,
  });

  final FutureProvider<List<GroupSummary>> provider;
  final String subtitle;
  final String header;
  final String emptyTitle;
  final String emptyFooter;
  final bool showStudents;
  final Role role;
  final void Function(GroupSummary group) open;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final groups = ref.watch(provider);
    return DashboardLayout(
      onRefresh: () {
        ref.invalidate(upcomingMeetingsProvider);
        return ref.refresh(provider.future);
      },
      children: [
        HomeGreeting(subtitle: subtitle),
        const SizedBox(height: AppSpace.s6),
        // The soonest class, then what comes after it.
        NextClassCard(role: role),
        UpcomingClassesSection(
          role: role,
          header: 'Coming up',
          skipFirst: true,
        ),
        dashboardSectionGap,
        switch (groups) {
          AsyncData(:final value) => GroupsSection(
            header: header,
            groups: value,
            emptyTitle: emptyTitle,
            footer: value.isEmpty ? emptyFooter : null,
            showStudents: showStudents,
            onOpen: open,
          ),
          AsyncError() => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SectionHeader(header),
              GlassRowCard(
                icon: LucideIcons.triangleAlert,
                iconColor: context.colors.danger,
                title: 'Couldn’t load your groups',
                lines: const ['Tap to try again'],
                onTap: () => ref.invalidate(provider),
              ),
            ],
          ),
          _ => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SectionHeader(header),
              const InfoCard(
                icon: LucideIcons.usersRound,
                title: 'Loading groups',
              ),
            ],
          ),
        },
        dashboardSectionGap,
        const SectionHeader('Attendance'),
        GlassRowCard(
          icon: LucideIcons.clipboardCheck,
          title: role == Role.student ? 'My attendance' : 'Class attendance',
          lines: [
            role == Role.student
                ? 'Your finished classes and results'
                : 'Who came, and for how long',
          ],
          onTap: () => context.push(Routes.attendance(role)),
        ),
      ],
    );
  }
}
