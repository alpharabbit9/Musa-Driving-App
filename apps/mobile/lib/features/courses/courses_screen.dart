import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'course_widgets.dart';
import 'data/courses_api.dart';
import 'data/courses_models.dart';

/// Course Management (A13), first level: every course A to Z, with search
/// and a switch between active and archived courses.
class CoursesScreen extends ConsumerStatefulWidget {
  const CoursesScreen({super.key});

  @override
  ConsumerState<CoursesScreen> createState() => _CoursesScreenState();
}

class _CoursesScreenState extends ConsumerState<CoursesScreen> {
  String _search = '';
  StatusFilter _status = StatusFilter.active;

  @override
  Widget build(BuildContext context) {
    final version = ref.watch(dataVersionProvider);
    final api = ref.watch(coursesApiProvider);
    final archived = _status == StatusFilter.archived;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Courses'),
        actions: [
          IconButton(
            tooltip: 'Add a course',
            icon: const Icon(LucideIcons.plus, size: AppSize.iconMd),
            onPressed: () => context.push(Routes.adminCourseNew),
          ),
          const SizedBox(width: AppSpace.s2),
        ],
      ),
      body: SafeArea(
        child: PagedListView<Course>(
          reloadKey: (_search, _status, version),
          fetch: (page) =>
              api.courses(status: _status, search: _search, page: page),
          itemKey: (course) => course.id,
          header: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AppSearchField(
                hint: 'Course name',
                semanticLabel: 'Search courses',
                onChanged: (value) => setState(() => _search = value),
              ),
              const SizedBox(height: AppSpace.s2),
              FilterChips<StatusFilter>(
                label: 'Show',
                selected: _status,
                onSelected: (status) => setState(() => _status = status),
                options: const [
                  FilterOption(StatusFilter.active, 'Active'),
                  FilterOption(StatusFilter.archived, 'Archived'),
                ],
              ),
            ],
          ),
          empty: EmptyState(
            icon: LucideIcons.bookOpen,
            title: _search.isNotEmpty
                ? 'No course matches'
                : archived
                ? 'No archived courses'
                : 'No courses yet',
            message: _search.isNotEmpty
                ? 'Try another name.'
                : archived
                ? 'Courses you archive are kept here.'
                : 'Add a course, then add its groups.',
            actionLabel: _search.isEmpty && !archived ? 'Add a course' : null,
            onAction: _search.isEmpty && !archived
                ? () => context.push(Routes.adminCourseNew)
                : null,
          ),
          itemBuilder: (context, course) => ListRow(
            title: course.name,
            subtitle: course.archived
                ? null
                : course.activeGroupCount == 1
                ? '1 active group'
                : '${course.activeGroupCount} active groups',
            leadingIcon: LucideIcons.bookOpen,
            trailing: course.archived ? archivedPill : null,
            showChevron: true,
            onTap: () => context.push(Routes.adminCourse(course.id)),
          ),
        ),
      ),
    );
  }
}
