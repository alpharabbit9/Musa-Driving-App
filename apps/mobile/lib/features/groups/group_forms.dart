import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/router/routes.dart';
import '../../core/widgets/widgets.dart';
import 'data/groups_api.dart';
import 'record_form_screen.dart';

/// Add a group, then open it so students can be enrolled.
class NewGroupScreen extends StatelessWidget {
  const NewGroupScreen({super.key});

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
                  .read(groupsApiProvider)
                  .createGroup(name: name!, description: description))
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
              .read(groupsApiProvider)
              .updateGroup(groupId, name: name, description: description);
        }
        return groupId;
      },
    );
  }
}
