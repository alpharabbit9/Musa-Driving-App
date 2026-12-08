import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/router/routes.dart';
import '../../core/widgets/widgets.dart';
import 'data/courses_api.dart';
import 'record_form_screen.dart';

/// Add a course, then open it so its groups can be added.
class NewCourseScreen extends StatelessWidget {
  const NewCourseScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return RecordFormScreen(
      title: 'New course',
      nameLabel: 'Course name',
      nameHint: 'For example: Car theory test',
      saveLabel: 'Add course',
      successMessage: 'Course added',
      onSave: (ref, name, description) async =>
          (await ref
                  .read(coursesApiProvider)
                  .createCourse(name: name!, description: description))
              .id,
      afterSave: (context, id) =>
          context.pushReplacement(Routes.adminCourse(id)),
    );
  }
}

/// Change a course's name or description.
class EditCourseScreen extends ConsumerWidget {
  const EditCourseScreen({super.key, required this.courseId});

  final String courseId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(courseProvider(courseId));
    final course = detail.value?.course;
    if (course == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Edit course')),
        body: AsyncBody(
          value: detail,
          onRetry: () => ref.invalidate(courseProvider(courseId)),
          builder: (context, _) => const SizedBox.shrink(),
        ),
      );
    }
    return RecordFormScreen(
      title: 'Edit course',
      nameLabel: 'Course name',
      saveLabel: 'Save changes',
      successMessage: 'Course updated',
      initialName: course.name,
      initialDescription: course.description,
      onSave: (ref, name, description) async {
        if (name != null || description != null) {
          await ref
              .read(coursesApiProvider)
              .updateCourse(courseId, name: name, description: description);
        }
        return courseId;
      },
    );
  }
}

/// Add a group to a course, then open it so students can be enrolled.
class NewGroupScreen extends StatelessWidget {
  const NewGroupScreen({super.key, required this.courseId});

  final String courseId;

  @override
  Widget build(BuildContext context) {
    return RecordFormScreen(
      title: 'New group',
      nameLabel: 'Group name',
      nameHint: 'For example: Tuesday evenings',
      saveLabel: 'Add group',
      successMessage: 'Group added',
      onSave: (ref, name, description) async =>
          (await ref
                  .read(coursesApiProvider)
                  .createGroup(
                    courseId: courseId,
                    name: name!,
                    description: description,
                  ))
              .group
              .id,
      afterSave: (context, id) =>
          context.pushReplacement(Routes.adminGroup(id)),
    );
  }
}

/// Change a group's name or description.
class EditGroupScreen extends ConsumerWidget {
  const EditGroupScreen({super.key, required this.groupId});

  final String groupId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(groupProvider(groupId));
    final group = detail.value?.group;
    if (group == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Edit group')),
        body: AsyncBody(
          value: detail,
          onRetry: () => ref.invalidate(groupProvider(groupId)),
          builder: (context, _) => const SizedBox.shrink(),
        ),
      );
    }
    return RecordFormScreen(
      title: 'Edit group',
      nameLabel: 'Group name',
      saveLabel: 'Save changes',
      successMessage: 'Group updated',
      initialName: group.name,
      initialDescription: group.description,
      onSave: (ref, name, description) async {
        if (name != null || description != null) {
          await ref
              .read(coursesApiProvider)
              .updateGroup(groupId, name: name, description: description);
        }
        return groupId;
      },
    );
  }
}
