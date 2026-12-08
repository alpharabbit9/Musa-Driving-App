import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/router/routes.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../admin/admin_actions.dart';
import 'course_widgets.dart';
import 'data/courses_api.dart';
import 'data/courses_models.dart';

/// Course Management (A13), second level: a course and its groups, with
/// editing, adding a group, and archiving or restoring the course.
class CourseDetailScreen extends ConsumerWidget {
  const CourseDetailScreen({super.key, required this.courseId});

  final String courseId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(courseProvider(courseId));
    return Scaffold(
      appBar: AppBar(
        title: const Text('Course'),
        actions: [
          if (detail.value case final value? when !value.course.archived)
            IconButton(
              tooltip: 'Edit course',
              icon: const Icon(LucideIcons.pencil, size: AppSize.iconMd),
              onPressed: () => context.push(Routes.adminCourseEdit(courseId)),
            ),
          const SizedBox(width: AppSpace.s2),
        ],
      ),
      body: SafeArea(
        child: AsyncBody(
          value: detail,
          onRetry: () => ref.invalidate(courseProvider(courseId)),
          builder: (context, value) => _CourseDetails(value),
        ),
      ),
    );
  }
}

class _CourseDetails extends ConsumerStatefulWidget {
  const _CourseDetails(this.detail);

  final CourseDetail detail;

  @override
  ConsumerState<_CourseDetails> createState() => _CourseDetailsState();
}

class _CourseDetailsState extends ConsumerState<_CourseDetails> {
  bool _busy = false;

  Course get _course => widget.detail.course;

  Future<void> _run(Future<ChangeResult> Function() action, String done) async {
    if (_busy) return;
    setState(() => _busy = true);
    await runServerAction(
      context,
      ref,
      action: action,
      success: (result) => result.changed ? done : 'No change needed',
    );
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _archive() async {
    final groups = _course.activeGroupCount;
    final ok = await showConfirmDialog(
      context,
      title: 'Archive ${_course.name}?',
      message: [
        if (groups > 0)
          groups == 1
              ? 'Its active group is archived too.'
              : 'Its $groups active groups are archived too.',
        'Students and instructors stop seeing it. Nothing is deleted, and '
            'you can restore it later.',
      ].join(' '),
      confirmLabel: 'Archive course',
      destructive: true,
    );
    if (!ok || !mounted) return;
    await _run(
      () => ref.read(coursesApiProvider).archiveCourse(_course.id),
      'Course archived',
    );
  }

  Future<void> _restore() async {
    final ok = await showConfirmDialog(
      context,
      title: 'Restore ${_course.name}?',
      message:
          'The course becomes active again. Its groups stay archived until '
          'you restore each one you still need.',
      confirmLabel: 'Restore course',
    );
    if (!ok || !mounted) return;
    await _run(
      () => ref.read(coursesApiProvider).restoreCourse(_course.id),
      'Course restored',
    );
  }

  @override
  Widget build(BuildContext context) {
    final course = _course;
    final groups = widget.detail.groups;
    return ListView(
      padding: const EdgeInsets.fromLTRB(
        AppSpace.pageInset,
        AppSpace.s4,
        AppSpace.pageInset,
        AppSpace.s8,
      ),
      children: [
        RecordHeader(
          name: course.name,
          description: course.description,
          archived: course.archived,
        ),
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          header: 'Groups',
          footer: course.archived
              ? 'Restore the course to add groups or restore its groups.'
              : 'A group is one class of students with its instructors.',
          children: [
            for (final group in groups)
              GroupRow(
                key: ValueKey(group.id),
                group: group,
                showCourse: false,
                onTap: () => context.push(Routes.adminGroup(group.id)),
              ),
            if (!course.archived)
              ListRow(
                title: 'Add a group',
                leadingIcon: LucideIcons.plus,
                onTap: () => context.push(Routes.adminGroupNew(course.id)),
              )
            else if (groups.isEmpty)
              const ListRow(
                title: 'No groups',
                leadingIcon: LucideIcons.usersRound,
              ),
          ],
        ),
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          children: [
            if (course.archived)
              ListRow(
                title: 'Restore course',
                leadingIcon: LucideIcons.archiveRestore,
                showChevron: false,
                onTap: _busy ? null : _restore,
              )
            else
              ListRow(
                title: 'Archive course',
                subtitle: 'When the course is no longer taught',
                leadingIcon: LucideIcons.archive,
                destructive: true,
                showChevron: false,
                onTap: _busy ? null : _archive,
              ),
          ],
        ),
      ],
    );
  }
}
