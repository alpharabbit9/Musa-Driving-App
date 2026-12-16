import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_models.dart';
import '../../core/widgets/widgets.dart';
import '../admin/admin_labels.dart';
import '../admin/data/admin_api.dart';
import '../admin/data/admin_models.dart';
import '../auth/phone_number.dart';
import 'group_widgets.dart';
import 'data/groups_api.dart';
import 'data/groups_models.dart';
import '../../core/utils/plural.dart';

/// Picks a student to enrol or an instructor to assign, and returns them to
/// the screen that opened it. Only people who can take part are pickable:
/// students who are active or waiting for approval, instructors who are
/// active. The API checks again.
class PersonPickerScreen extends ConsumerStatefulWidget {
  const PersonPickerScreen({super.key, required this.role});

  final Role role;

  @override
  ConsumerState<PersonPickerScreen> createState() => _PersonPickerState();
}

class _PersonPickerState extends ConsumerState<PersonPickerScreen> {
  String _search = '';

  bool _eligible(AdminUser user) =>
      user.status == AccountStatus.active ||
      (widget.role == Role.student &&
          user.status == AccountStatus.pendingApproval);

  @override
  Widget build(BuildContext context) {
    final api = ref.watch(adminApiProvider);
    final student = widget.role == Role.student;

    return Scaffold(
      appBar: AppBar(
        title: Text(student ? 'Enrol a student' : 'Assign an instructor'),
      ),
      body: SafeArea(
        bottom: false,
        child: PagedListView<AdminUser>(
          reloadKey: _search,
          fetch: (page) =>
              api.users(search: _search, role: widget.role, page: page),
          itemKey: (user) => user.id,
          countLabel: (count) => countOf(
            count,
            widget.role == Role.instructor ? 'instructor' : 'student',
          ),
          endIcon: LucideIcons.usersRound,
          header: AppSearchField(
            hint: 'Name or phone number',
            semanticLabel: student ? 'Search students' : 'Search instructors',
            onChanged: (value) => setState(() => _search = value),
          ),
          footer: student
              ? 'Students waiting for approval can be enrolled now.'
              : 'Only active instructors can be assigned.',
          empty: EmptyState(
            icon: LucideIcons.users,
            title: _search.isEmpty
                ? (student ? 'No students yet' : 'No instructors yet')
                : 'No one matches',
            message: _search.isEmpty
                ? (student
                      ? 'Students appear here once they sign up.'
                      : 'Give someone the instructor role on their record.')
                : 'Try another name or number.',
          ),
          itemBuilder: (context, user) {
            final eligible = _eligible(user);
            return ListRow(
              leading: PersonAvatar(
                name: user.displayName,
                photoUrl: user.photoUrl,
              ),
              title: user.displayName,
              subtitle: eligible
                  ? displayPhone(user.phoneE164)
                  : '${displayPhone(user.phoneE164)}\n'
                        'Can’t be ${student ? 'enrolled' : 'assigned'} while '
                        '${user.status.label.toLowerCase()}',
              trailing: user.status == AccountStatus.active
                  ? null
                  : user.status.pill,
              showChevron: false,
              onTap: eligible ? () => context.pop(user) : null,
            );
          },
        ),
      ),
    );
  }
}

/// Picks an active group, to enrol a student in or assign an instructor
/// to, and returns it to the screen that opened it.
class GroupPickerScreen extends ConsumerStatefulWidget {
  const GroupPickerScreen({super.key, this.title = 'Choose a group'});

  final String title;

  @override
  ConsumerState<GroupPickerScreen> createState() => _GroupPickerState();
}

class _GroupPickerState extends ConsumerState<GroupPickerScreen> {
  String _search = '';

  @override
  Widget build(BuildContext context) {
    final api = ref.watch(groupsApiProvider);
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: SafeArea(
        bottom: false,
        child: PagedListView<GroupSummary>(
          reloadKey: _search,
          fetch: (page) => api.groups(search: _search, page: page),
          itemKey: (group) => group.id,
          countLabel: (count) => countOf(count, 'group'),
          endIcon: LucideIcons.usersRound,
          header: AppSearchField(
            hint: 'Group name',
            semanticLabel: 'Search groups',
            onChanged: (value) => setState(() => _search = value),
          ),
          empty: EmptyState(
            icon: LucideIcons.usersRound,
            title: _search.isEmpty ? 'No groups yet' : 'No group matches',
            message: _search.isEmpty
                ? 'Add a group first, from Groups.'
                : 'Try another name.',
          ),
          itemBuilder: (context, group) =>
              GroupRow(group: group, onTap: () => context.pop(group)),
        ),
      ),
    );
  }
}
