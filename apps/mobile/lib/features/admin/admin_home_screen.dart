import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_models.dart';
import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../meetings/data/meetings_api.dart';
import '../home/dashboard_layout.dart';
import '../home/home_greeting.dart';
import '../meetings/upcoming_classes_section.dart';
import 'admin_labels.dart';
import 'data/admin_api.dart';
import 'data/admin_models.dart';

/// Admin dashboard (A1): registrations waiting for review first (the
/// image-backed hero, Design.md §16), then who is on the platform, then
/// classes and the admin tools. The quick theme toggle sits in the top bar
/// (plan.md §2.6).
class AdminHomeScreen extends ConsumerWidget {
  const AdminHomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final dashboard = ref.watch(adminDashboardProvider);

    return DashboardLayout(
      onRefresh: () async {
        ref.read(dataVersionProvider.notifier).bump();
        ref.invalidate(upcomingMeetingsProvider);
        await ref.read(adminDashboardProvider.future);
      },
      children: [
        const HomeGreeting(subtitle: 'Here’s your school at a glance.'),
        const SizedBox(height: AppSpace.s6),
        SizedBox(
          // Loading and error states need a bounded height here.
          height: dashboard.hasValue ? null : 320,
          child: AsyncBody(
            value: dashboard,
            onRetry: () => ref.invalidate(adminDashboardProvider),
            builder: (context, value) => _Dashboard(value),
          ),
        ),
      ],
    );
  }
}

class _Dashboard extends StatelessWidget {
  const _Dashboard(this.data);

  final AdminDashboard data;

  @override
  Widget build(BuildContext context) {
    final byRole = data.activeUsersByRole;
    final byStatus = data.usersByStatus;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _ReviewCard(pending: data.pendingRegistrations),
        dashboardSectionGap,
        const SectionHeader('People'),
        _StatRow(
          first: _Stat(
            label: 'Students',
            value: byRole[Role.student] ?? 0,
            icon: LucideIcons.graduationCap,
          ),
          second: _Stat(
            label: 'Instructors',
            value: byRole[Role.instructor] ?? 0,
            icon: LucideIcons.presentation,
          ),
        ),
        const SizedBox(height: AppSpace.s3),
        _StatRow(
          first: _Stat(
            label: 'Admins',
            value: byRole[Role.admin] ?? 0,
            icon: LucideIcons.shieldCheck,
          ),
          second: _Stat(
            label: 'Signed in now',
            value: data.activeSessions,
            icon: LucideIcons.smartphone,
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(
            AppSpace.s1,
            AppSpace.s2,
            AppSpace.s1,
            0,
          ),
          child: Text(
            'Active accounts. A person with two roles counts in both.',
            style: context.type.footnote.copyWith(
              color: context.colors.textSecondary,
            ),
          ),
        ),
        const UpcomingClassesSection(role: Role.admin, header: 'Classes'),
        dashboardSectionGap,
        const SectionHeader('Manage'),
        GroupedSection(
          children: [
            ListRow(
              title: 'All classes',
              subtitle: 'Every group’s classes and join codes',
              leadingIcon: LucideIcons.calendarRange,
              onTap: () => context.push(Routes.adminClasses),
            ),
            ListRow(
              title: 'Attendance',
              subtitle: 'Results for every class, and corrections',
              leadingIcon: LucideIcons.clipboardCheck,
              onTap: () => context.push(Routes.attendance(Role.admin)),
            ),
            ListRow(
              title: 'Groups',
              subtitle: 'Students, enrolments and instructors',
              leadingIcon: LucideIcons.usersRound,
              onTap: () => context.push(Routes.adminGroups),
            ),
            ListRow(
              title: 'Instructors',
              subtitle: 'Who teaches which group',
              leadingIcon: LucideIcons.graduationCap,
              onTap: () => context.push(Routes.adminInstructors),
            ),
            ListRow(
              title: 'Registrations',
              leadingIcon: LucideIcons.userCheck,
              value: '${data.pendingRegistrations}',
              showChevron: true,
              onTap: () => context.push(Routes.adminRegistrations),
            ),
            ListRow(
              title: 'People',
              subtitle: 'Students, instructors and admins',
              leadingIcon: LucideIcons.users,
              onTap: () => context.go(Routes.adminPeople),
            ),
            ListRow(
              title: 'Devices and sessions',
              subtitle: 'Sign out a lost or old device',
              leadingIcon: LucideIcons.smartphone,
              onTap: () => context.push(Routes.adminSessions),
            ),
            ListRow(
              title: 'Announcements',
              subtitle: 'News for everyone, a role or a group',
              leadingIcon: LucideIcons.megaphone,
              onTap: () => context.push(Routes.adminAnnouncements),
            ),
            ListRow(
              title: 'Platform settings',
              subtitle: 'Reminders, class size and attendance',
              leadingIcon: LucideIcons.slidersHorizontal,
              onTap: () => context.push(Routes.adminPlatformSettings),
            ),
            ListRow(
              title: 'Activity log',
              subtitle: 'Who changed what, and when',
              leadingIcon: LucideIcons.history,
              onTap: () => context.push(Routes.adminActivity),
            ),
          ],
        ),
        dashboardSectionGap,
        const SectionHeader('Accounts'),
        GroupedSection(
          children: [
            for (final status in const [
              AccountStatus.active,
              AccountStatus.pendingApproval,
              AccountStatus.suspended,
              AccountStatus.rejected,
              AccountStatus.deactivated,
            ])
              ListRow(title: status.label, value: '${byStatus[status] ?? 0}'),
          ],
        ),
      ],
    );
  }
}

/// The hero: how many registrations wait for review.
class _ReviewCard extends StatelessWidget {
  const _ReviewCard({required this.pending});

  final int pending;

  @override
  Widget build(BuildContext context) {
    final title = switch (pending) {
      0 => 'No registrations to review',
      1 => '1 registration to review',
      _ => '$pending registrations to review',
    };
    return HeroCard(
      icon: LucideIcons.userCheck,
      title: title,
      metaIcon: LucideIcons.inbox,
      meta: 'Registrations',
      caption: pending == 0
          ? 'New students will appear here.'
          : 'Students waiting for approval.',
      onTap: () => context.push(Routes.adminRegistrations),
      semanticLabel: '$title. Open registrations.',
    );
  }
}

class _Stat {
  const _Stat({required this.label, required this.value, required this.icon});
  final String label;
  final int value;
  final IconData icon;
}

/// Two equal-height stat cards side by side.
class _StatRow extends StatelessWidget {
  const _StatRow({required this.first, required this.second});

  final _Stat first;
  final _Stat second;

  @override
  Widget build(BuildContext context) {
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(child: _StatCard(first)),
          const SizedBox(width: AppSpace.s3),
          Expanded(child: _StatCard(second)),
        ],
      ),
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard(this.stat);

  final _Stat stat;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    return Semantics(
      label: '${stat.label}: ${stat.value}',
      excludeSemantics: true,
      child: AppCard(
        padding: const EdgeInsets.all(AppSpace.s4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            GlassIconTile(icon: stat.icon),
            const SizedBox(height: AppSpace.s3),
            Text(
              '${stat.value}',
              style: type.title.copyWith(
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
            const SizedBox(height: 2),
            Text(
              stat.label,
              style: type.subheadline.copyWith(
                fontSize: 13,
                color: colors.textSecondary,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
