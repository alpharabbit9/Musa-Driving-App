import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/auth/auth_models.dart';
import '../../core/router/routes.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../notifications/notifications_screen.dart';
import '../courses/course_widgets.dart';
import '../courses/data/courses_api.dart';
import '../courses/data/courses_models.dart';
import '../meetings/data/meetings_api.dart';
import '../meetings/upcoming_classes_section.dart';

/// Student Home (S1): the next classes, then the groups they are in.
class StudentHomeScreen extends ConsumerWidget {
  const StudentHomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return _GroupsHome(
      provider: myGroupsProvider,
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

/// Instructor Home (I1): the next classes with quick actions, then the
/// groups they teach, each opening its class list.
class InstructorHomeScreen extends ConsumerWidget {
  const InstructorHomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return _GroupsHome(
      provider: teachingGroupsProvider,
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
    required this.header,
    required this.emptyTitle,
    required this.emptyFooter,
    required this.showStudents,
    required this.role,
    required this.open,
  });

  final FutureProvider<List<GroupSummary>> provider;
  final String header;
  final String emptyTitle;
  final String emptyFooter;
  final bool showStudents;
  final Role role;
  final void Function(GroupSummary group) open;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final groups = ref.watch(provider);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Home'),
        // Quick theme toggle on the dashboards (plan.md §2.6).
        actions: const [
          NotificationsBell(),
          AppThemeToggle(),
          SizedBox(width: AppSpace.s2),
        ],
      ),
      body: SafeArea(
        child: AsyncBody(
          value: groups,
          onRetry: () => ref.invalidate(provider),
          builder: (context, list) => RefreshIndicator(
            onRefresh: () {
              ref.invalidate(upcomingMeetingsProvider);
              return ref.refresh(provider.future);
            },
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(
                AppSpace.pageInset,
                AppSpace.s4,
                AppSpace.pageInset,
                AppSpace.s8,
              ),
              children: [
                UpcomingClassesSection(role: role),
                const SizedBox(height: AppSpace.sectionGap),
                GroupsSection(
                  header: header,
                  groups: list,
                  emptyTitle: emptyTitle,
                  footer: list.isEmpty ? emptyFooter : null,
                  showStudents: showStudents,
                  onOpen: open,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
