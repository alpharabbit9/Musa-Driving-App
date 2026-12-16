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
import '../admin/admin_actions.dart';
import '../admin/data/admin_models.dart';
import '../auth/phone_number.dart';
import '../meetings/meetings_screen.dart' show currentRole;
import 'group_widgets.dart';
import 'data/groups_api.dart';
import 'data/groups_models.dart';

/// One group, for everyone who may see it (A13 third level, I2):
/// - students see the description and their instructors
/// - instructors also see the class list
/// - admins also enrol and remove students, assign and remove
///   instructors, edit, and archive or restore the group
///
/// What each person may do comes from the API (`viewer`), which re-checks
/// every call anyway.
class GroupScreen extends ConsumerWidget {
  const GroupScreen({super.key, required this.groupId});

  final String groupId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(groupProvider(groupId));
    return Scaffold(
      appBar: AppBar(
        title: const Text('Group'),
        actions: [
          if (detail.value case final value?
              when value.canManage && !value.group.archived)
            IconButton(
              tooltip: 'Edit group',
              icon: const Icon(LucideIcons.pencil, size: AppSize.iconMd),
              onPressed: () => context.push(Routes.adminGroupEdit(groupId)),
            ),
          const SizedBox(width: AppSpace.s2),
        ],
      ),
      body: SafeArea(
        bottom: false,
        child: AsyncBody(
          value: detail,
          onRetry: () => ref.invalidate(groupProvider(groupId)),
          builder: (context, value) => _GroupDetails(value),
        ),
      ),
    );
  }
}

class _GroupDetails extends ConsumerStatefulWidget {
  const _GroupDetails(this.detail);

  final GroupDetail detail;

  @override
  ConsumerState<_GroupDetails> createState() => _GroupDetailsState();
}

class _GroupDetailsState extends ConsumerState<_GroupDetails> {
  /// A change is running, so no second one starts meanwhile.
  bool _busy = false;

  GroupSummary get _group => widget.detail.group;
  bool get _manage => widget.detail.canManage;
  GroupsApi get _api => ref.read(groupsApiProvider);

  Future<void> _run(
    Future<ChangeResult> Function() action,
    String done,
    String unchanged,
  ) async {
    if (_busy) return;
    setState(() => _busy = true);
    await runServerAction(
      context,
      ref,
      action: action,
      success: (result) => result.changed ? done : unchanged,
    );
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _enrol() async {
    final student = await context.push<AdminUser>(
      Routes.adminPickPerson(Role.student),
    );
    if (student == null || !mounted) return;
    await _run(
      () => _api.enrol(_group.id, student.id),
      '${student.displayName} enrolled',
      '${student.displayName} is already in this group',
    );
  }

  Future<void> _remove(Enrollment student) async {
    final reason = await showReasonDialog(
      context,
      title: 'Remove ${student.displayName}?',
      message:
          'They leave ${_group.name} and stop seeing its classes at once. '
          'Their past attendance and results are kept.',
      required: false,
      hint: 'For example: moved to another group',
      confirmLabel: 'Remove student',
      destructive: true,
    );
    if (reason == null || !mounted) return;
    await _run(
      () => _api.removeEnrollment(
        _group.id,
        student.studentId,
        reason: reason.isEmpty ? null : reason,
      ),
      '${student.displayName} removed',
      '${student.displayName} had already left',
    );
  }

  Future<void> _assign() async {
    final instructor = await context.push<AdminUser>(
      Routes.adminPickPerson(Role.instructor),
    );
    if (instructor == null || !mounted) return;
    await _run(
      () => _api.assignInstructor(_group.id, instructor.id),
      '${instructor.displayName} now teaches this group',
      '${instructor.displayName} already teaches this group',
    );
  }

  Future<void> _unassign(PersonRef instructor) async {
    final ok = await showConfirmDialog(
      context,
      title: 'Remove ${instructor.displayName}?',
      message:
          'They stop teaching ${_group.name} and no longer see its class '
          'list. Classes they already taught keep their name.',
      confirmLabel: 'Remove instructor',
      destructive: true,
    );
    if (!ok || !mounted) return;
    await _run(
      () => _api.unassignInstructor(_group.id, instructor.id),
      '${instructor.displayName} removed from this group',
      '${instructor.displayName} had already been removed',
    );
  }

  Future<void> _archive() async {
    final ok = await showConfirmDialog(
      context,
      title: 'Archive ${_group.name}?',
      message:
          'Its upcoming classes are cancelled, and they stay cancelled if '
          'you restore the group later. Its students and instructors stop '
          'seeing it. The class list and past classes are kept.',
      confirmLabel: 'Archive group',
      cancelLabel: 'Keep group',
      destructive: true,
    );
    if (!ok || !mounted) return;
    if (_busy) return;
    setState(() => _busy = true);
    await runServerAction(
      context,
      ref,
      action: () => _api.archiveGroup(_group.id),
      success: (result) => !result.changed
          ? 'The group was already archived'
          : switch (result.cancelledClasses) {
              0 => 'Group archived',
              1 => 'Group archived. 1 upcoming class cancelled',
              final n => 'Group archived. $n upcoming classes cancelled',
            },
    );
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _restore() async {
    final ok = await showConfirmDialog(
      context,
      title: 'Restore ${_group.name}?',
      message: 'Its students and instructors see it again.',
      confirmLabel: 'Restore group',
    );
    if (!ok || !mounted) return;
    await _run(
      () => _api.restoreGroup(_group.id),
      'Group restored',
      'The group was already active',
    );
  }

  @override
  Widget build(BuildContext context) {
    final group = _group;
    final manage = _manage && !group.archived;
    return ListView(
      padding: EdgeInsets.fromLTRB(
        AppSpace.pageInset,
        AppSpace.s4,
        AppSpace.pageInset,
        AppSpace.s8 + context.bottomInset,
      ),
      children: [
        RecordHeader(
          name: group.name,
          description: group.description,
          archived: group.archived,
        ),
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          header: group.instructors.length == 1 ? 'Instructor' : 'Instructors',
          children: [
            for (final instructor in group.instructors)
              ListRow(
                key: ValueKey('instructor-${instructor.id}'),
                title: instructor.displayName,
                leading: PersonAvatar(
                  name: instructor.displayName,
                  photoUrl: instructor.photoUrl,
                ),
                onTap: _manage
                    ? () => context.push(Routes.adminUser(instructor.id))
                    : null,
                trailing: manage
                    ? _RemoveButton(
                        tooltip: 'Remove ${instructor.displayName}',
                        onPressed: _busy ? null : () => _unassign(instructor),
                      )
                    : null,
              ),
            if (manage)
              ListRow(
                title: 'Assign an instructor',
                leadingIcon: LucideIcons.plus,
                onTap: _busy ? null : _assign,
              )
            else if (group.instructors.isEmpty)
              const ListRow(
                title: 'No instructor yet',
                leadingIcon: LucideIcons.graduationCap,
              ),
          ],
        ),
        if (widget.detail.canTeach) ...[
          const SizedBox(height: AppSpace.sectionGap),
          _ClassList(
            group: group,
            manage: manage,
            showPhone: _manage,
            busy: _busy,
            onEnrol: _enrol,
            onRemove: _remove,
          ),
        ],
        if (_manage) ...[
          const SizedBox(height: AppSpace.sectionGap),
          _PastStudents(group: group),
        ],
        if (_manage) ...[
          const SizedBox(height: AppSpace.sectionGap),
          GroupedSection(
            footer: group.archived
                ? 'Restoring brings its students and instructors back. '
                      'Classes cancelled when it was archived stay cancelled.'
                : null,
            children: [
              if (group.archived)
                ListRow(
                  title: 'Restore group',
                  leadingIcon: LucideIcons.archiveRestore,
                  showChevron: false,
                  onTap: _busy ? null : _restore,
                )
              else
                ListRow(
                  title: 'Archive group',
                  subtitle: 'When the class has finished',
                  leadingIcon: LucideIcons.archive,
                  destructive: true,
                  showChevron: false,
                  onTap: _busy ? null : _archive,
                ),
            ],
          ),
        ],
      ],
    );
  }
}

/// The students in the group now. Admins see phone numbers and can enrol
/// and remove; instructors see names only.
class _ClassList extends ConsumerWidget {
  const _ClassList({
    required this.group,
    required this.manage,
    required this.showPhone,
    required this.busy,
    required this.onEnrol,
    required this.onRemove,
  });

  final GroupSummary group;
  final bool manage;
  final bool showPhone;
  final bool busy;
  final VoidCallback onEnrol;
  final void Function(Enrollment student) onRemove;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final students = ref.watch(classListProvider(group.id));
    final colors = context.colors;
    final list = students.value;

    final rows = <Widget>[
      if (list != null)
        for (final student in list)
          ListRow(
            key: ValueKey('student-${student.studentId}'),
            title: student.displayName,
            subtitle: showPhone && student.studentPhoneE164 != null
                ? displayPhone(student.studentPhoneE164!)
                : null,
            leading: PersonAvatar(
              name: student.displayName,
              photoUrl: student.studentPhotoUrl,
            ),
            // Admins open the person; instructors their attendance.
            onTap: showPhone
                ? () => context.push(Routes.adminUser(student.studentId))
                : currentRole(ref) == Role.instructor
                ? () => context.push(
                    Routes.studentAttendance(
                      Role.instructor,
                      student.studentId,
                    ),
                  )
                : null,
            trailing: manage
                ? _RemoveButton(
                    tooltip: 'Remove ${student.displayName}',
                    onPressed: busy ? null : () => onRemove(student),
                  )
                : null,
          )
      else if (students.hasError)
        ListRow(
          title: 'Couldn’t load the class list',
          subtitle: 'Tap to try again',
          leadingIcon: LucideIcons.triangleAlert,
          leadingColor: colors.danger,
          onTap: () => ref.invalidate(classListProvider(group.id)),
        )
      else
        const LoadingRow(label: 'Loading the class list'),
      if (list != null && list.isEmpty && !manage)
        const ListRow(title: 'No students yet', leadingIcon: LucideIcons.user),
      if (manage)
        ListRow(
          title: 'Enrol a student',
          leadingIcon: LucideIcons.plus,
          onTap: busy ? null : onEnrol,
        ),
    ];

    return GroupedSection(
      header: list == null
          ? 'Students'
          : list.length == 1
          ? '1 student'
          : '${list.length} students',
      footer: manage
          ? 'Removing a student keeps their past attendance and results.'
          : null,
      children: rows,
    );
  }
}

/// Admins only: students who were removed from the group, with when, by
/// whom and why. Collapsed at first so the current class list stays on top.
class _PastStudents extends ConsumerStatefulWidget {
  const _PastStudents({required this.group});

  final GroupSummary group;

  @override
  ConsumerState<_PastStudents> createState() => _PastStudentsState();
}

class _PastStudentsState extends ConsumerState<_PastStudents> {
  bool _open = false;

  static String _details(Enrollment student) {
    final removedAt = student.removedAt;
    final by = student.removedBy?.displayName;
    final when = removedAt == null
        ? 'Removed'
        : 'Removed ${UkTime.date(removedAt)}';
    final reason = student.removalReason?.trim();
    return [
      by == null ? when : '$when by $by',
      if (reason != null && reason.isNotEmpty) '“$reason”',
    ].join('\n');
  }

  @override
  Widget build(BuildContext context) {
    final groupId = widget.group.id;
    final past = ref.watch(pastStudentsProvider(groupId));
    final colors = context.colors;
    final list = past.value;

    final List<Widget> rows;
    if (list != null) {
      rows = [
        if (list.isEmpty)
          const ListRow(
            title: 'No one has left this group',
            leadingIcon: LucideIcons.history,
          )
        else ...[
          Semantics(
            expanded: _open,
            child: ListRow(
              title: _open
                  ? 'Hide past students'
                  : list.length == 1
                  ? 'Show 1 past student'
                  : 'Show ${list.length} past students',
              leadingIcon: LucideIcons.history,
              showChevron: false,
              // One chevron that turns over, so the change reads as the
              // same control flipping, not a new icon.
              trailing: AnimatedRotation(
                turns: _open ? 0.5 : 0,
                duration: context.reduceMotion
                    ? Duration.zero
                    : AppMotion.standard,
                curve: AppMotion.easeOutStrong,
                child: Icon(
                  LucideIcons.chevronDown,
                  size: AppSize.iconMd,
                  color: colors.textTertiary,
                ),
              ),
              onTap: () => setState(() => _open = !_open),
            ),
          ),
          if (_open)
            for (final student in list)
              ListRow(
                key: ValueKey('past-${student.id}'),
                title: student.displayName,
                subtitle: _details(student),
                leadingIcon: LucideIcons.userX,
                onTap: () => context.push(Routes.adminUser(student.studentId)),
              ),
        ],
      ];
    } else if (past.hasError) {
      rows = [
        ListRow(
          title: 'Couldn’t load past students',
          subtitle: 'Tap to try again',
          leadingIcon: LucideIcons.triangleAlert,
          leadingColor: colors.danger,
          onTap: () => ref.invalidate(pastStudentsProvider(groupId)),
        ),
      ];
    } else {
      rows = const [LoadingRow(label: 'Loading past students')];
    }

    // The list opens and closes smoothly instead of jumping the page.
    return AnimatedSize(
      duration: context.reduceMotion ? Duration.zero : AppMotion.standard,
      curve: AppMotion.easeOutStrong,
      alignment: Alignment.topCenter,
      child: GroupedSection(
        header: 'Past students',
        footer: list != null && list.isNotEmpty
            ? 'Removed students keep their attendance and results. Enrol them '
                  'again to give back access.'
            : null,
        children: rows,
      ),
    );
  }
}

/// A 48dp icon button that removes someone, named for screen readers.
class _RemoveButton extends StatelessWidget {
  const _RemoveButton({required this.tooltip, required this.onPressed});

  final String tooltip;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      tooltip: tooltip,
      constraints: const BoxConstraints.tightFor(
        width: AppSize.minTouch,
        height: AppSize.minTouch,
      ),
      icon: Icon(
        LucideIcons.userMinus,
        size: AppSize.iconMd,
        color: context.colors.textSecondary,
      ),
      onPressed: onPressed,
    );
  }
}
