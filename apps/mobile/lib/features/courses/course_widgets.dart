import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'data/courses_models.dart';

/// "Archived" pill for courses and groups admins can still see.
const archivedPill = StatusPill(label: 'Archived', icon: LucideIcons.archive);

/// The top of a course or group screen: an optional overline (the course a
/// group belongs to), the name, an archived pill and the description.
class RecordHeader extends StatelessWidget {
  const RecordHeader({
    super.key,
    required this.name,
    this.overline,
    this.description,
    this.archived = false,
  });

  final String name;
  final String? overline;
  final String? description;
  final bool archived;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final text = description?.trim() ?? '';
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.s1),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (overline != null) ...[
            Text(
              overline!,
              style: type.subheadline.copyWith(color: colors.textSecondary),
            ),
            const SizedBox(height: AppSpace.s1),
          ],
          Semantics(header: true, child: Text(name, style: type.title)),
          if (archived) ...[const SizedBox(height: AppSpace.s2), archivedPill],
          if (text.isNotEmpty) ...[
            const SizedBox(height: AppSpace.s3),
            Text(text, style: type.body.copyWith(color: colors.textSecondary)),
          ],
        ],
      ),
    );
  }
}

/// A row standing in for content that is still loading, inside a grouped
/// section, so the section keeps its place and header meanwhile.
class LoadingRow extends StatelessWidget {
  const LoadingRow({super.key, required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return ListRow(
      title: label,
      leadingIcon: LucideIcons.usersRound,
      trailing: const SizedBox.square(
        dimension: AppSize.iconMd,
        child: CircularProgressIndicator(strokeWidth: 2),
      ),
    );
  }
}

/// One group in a list: its name, then the course (when [showCourse]),
/// size and instructors on the line below.
class GroupRow extends StatelessWidget {
  const GroupRow({
    super.key,
    required this.group,
    this.onTap,
    this.showCourse = true,
    this.showStudents = true,
  });

  final GroupSummary group;
  final VoidCallback? onTap;
  final bool showCourse;

  /// Students don't need their class size.
  final bool showStudents;

  @override
  Widget build(BuildContext context) {
    final details = [
      if (showCourse) group.course.name,
      if (showStudents) group.studentsLabel,
      group.instructorsLabel,
    ];
    return ListRow(
      title: group.name,
      subtitle: details.join(' · '),
      leadingIcon: LucideIcons.usersRound,
      trailing: group.archived ? archivedPill : null,
      showChevron: onTap != null,
      onTap: onTap,
    );
  }
}

/// A grouped list of [groups] with an empty message, for dashboards and
/// person records.
class GroupsSection extends StatelessWidget {
  const GroupsSection({
    super.key,
    required this.header,
    required this.groups,
    required this.emptyTitle,
    required this.onOpen,
    this.footer,
    this.showStudents = true,
  });

  final String header;
  final List<GroupSummary> groups;
  final String emptyTitle;
  final String? footer;
  final void Function(GroupSummary group) onOpen;
  final bool showStudents;

  @override
  Widget build(BuildContext context) {
    return GroupedSection(
      header: header,
      footer: footer,
      children: groups.isEmpty
          ? [ListRow(title: emptyTitle, leadingIcon: LucideIcons.usersRound)]
          : [
              for (final group in groups)
                GroupRow(
                  key: ValueKey(group.id),
                  group: group,
                  showStudents: showStudents,
                  onTap: () => onOpen(group),
                ),
            ],
    );
  }
}
