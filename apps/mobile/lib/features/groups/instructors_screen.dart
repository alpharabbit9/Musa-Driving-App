import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_models.dart';
import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/widgets/widgets.dart';
import '../admin/admin_actions.dart';
import '../admin/admin_labels.dart';
import '../admin/data/admin_api.dart';
import '../admin/data/admin_models.dart';
import '../auth/phone_number.dart';
import 'group_widgets.dart';
import 'data/groups_api.dart';
import 'data/groups_models.dart';
import '../../core/utils/plural.dart';

/// Instructor Assignments (A12): every instructor, A to Z. Opening one
/// shows the groups they teach, where groups are assigned and removed.
class InstructorsScreen extends ConsumerStatefulWidget {
  const InstructorsScreen({super.key});

  @override
  ConsumerState<InstructorsScreen> createState() => _InstructorsScreenState();
}

class _InstructorsScreenState extends ConsumerState<InstructorsScreen> {
  String _search = '';

  @override
  Widget build(BuildContext context) {
    final version = ref.watch(dataVersionProvider);
    final api = ref.watch(adminApiProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Instructors')),
      body: SafeArea(
        bottom: false,
        child: PagedListView<AdminUser>(
          reloadKey: (_search, version),
          fetch: (page) =>
              api.users(search: _search, role: Role.instructor, page: page),
          itemKey: (user) => user.id,
          countLabel: (count) => countOf(count, 'instructor'),
          endIcon: LucideIcons.graduationCap,
          header: AppSearchField(
            hint: 'Name or phone number',
            semanticLabel: 'Search instructors',
            onChanged: (value) => setState(() => _search = value),
          ),
          footer: 'Open an instructor to change the groups they teach.',
          empty: EmptyState(
            icon: LucideIcons.graduationCap,
            title: _search.isEmpty ? 'No instructors yet' : 'No one matches',
            message: _search.isEmpty
                ? 'Give someone the instructor role on their record in '
                      'People.'
                : 'Try another name or number.',
          ),
          itemBuilder: (context, user) => ListRow(
            title: user.displayName,
            subtitle: displayPhone(user.phoneE164),
            leading: PersonAvatar(
              name: user.displayName,
              photoUrl: user.photoUrl,
            ),
            trailing: user.status == AccountStatus.active
                ? null
                : user.status.pill,
            showChevron: true,
            onTap: () => context.push(Routes.adminUser(user.id)),
          ),
        ),
      ),
    );
  }
}

/// A person's groups on their record (A15): the groups a student is in or
/// an instructor teaches, with a row to add one more.
class PersonGroupsSection extends ConsumerStatefulWidget {
  const PersonGroupsSection({
    super.key,
    required this.userId,
    required this.name,
    required this.instructor,
    required this.canAdd,
  });

  final String userId;
  final String name;

  /// Groups they teach, rather than groups they are in.
  final bool instructor;

  /// Whether their account can be enrolled or assigned now.
  final bool canAdd;

  @override
  ConsumerState<PersonGroupsSection> createState() =>
      _PersonGroupsSectionState();
}

class _PersonGroupsSectionState extends ConsumerState<PersonGroupsSection> {
  bool _busy = false;

  Future<void> _add() async {
    final group = await context.push<GroupSummary>(Routes.adminPickGroup);
    if (group == null || !mounted) return;
    setState(() => _busy = true);
    final api = ref.read(groupsApiProvider);
    await runServerAction(
      context,
      ref,
      action: () => widget.instructor
          ? api.assignInstructor(group.id, widget.userId)
          : api.enrol(group.id, widget.userId),
      success: (ChangeResult result) =>
          switch ((result.changed, widget.instructor)) {
            (true, true) => '${widget.name} now teaches ${group.name}',
            (true, false) => '${widget.name} enrolled in ${group.name}',
            (false, true) => '${widget.name} already teaches ${group.name}',
            (false, false) => '${widget.name} is already in ${group.name}',
          },
    );
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final groups = ref.watch(
      personGroupsProvider((
        userId: widget.userId,
        instructor: widget.instructor,
      )),
    );
    final list = groups.value;
    return GroupedSection(
      header: widget.instructor ? 'Groups they teach' : 'Groups they’re in',
      footer: widget.canAdd
          ? null
          : widget.instructor
          ? 'Only active instructors can be assigned.'
          : 'Reactivate this account to enrol them.',
      children: [
        if (list != null)
          for (final group in list)
            GroupRow(
              key: ValueKey(group.id),
              group: group,
              onTap: () => context.push(Routes.adminGroup(group.id)),
            )
        else if (groups.hasError)
          ListRow(
            title: 'Couldn’t load their groups',
            subtitle: 'Tap to try again',
            leadingIcon: LucideIcons.triangleAlert,
            onTap: () => ref.invalidate(
              personGroupsProvider((
                userId: widget.userId,
                instructor: widget.instructor,
              )),
            ),
          )
        else
          const LoadingRow(label: 'Loading groups'),
        if (list != null && list.isEmpty && !widget.canAdd)
          const ListRow(
            title: 'No groups',
            leadingIcon: LucideIcons.usersRound,
          ),
        if (widget.canAdd)
          ListRow(
            title: widget.instructor ? 'Assign to a group' : 'Enrol in a group',
            leadingIcon: LucideIcons.plus,
            onTap: _busy ? null : _add,
          ),
      ],
    );
  }
}
