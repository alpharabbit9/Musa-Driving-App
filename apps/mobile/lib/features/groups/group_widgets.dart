import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'data/groups_models.dart';

/// "Archived" pill for groups admins can still see.
const archivedPill = StatusPill(label: 'Archived', icon: LucideIcons.archive);

/// The top of a group screen: an optional overline, the name, an archived
/// pill and the description.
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
    return Column(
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

/// One group in a list: its name, then its size and instructors on the line
/// below.
class GroupRow extends StatelessWidget {
  const GroupRow({
    super.key,
    required this.group,
    this.onTap,
    this.showStudents = true,
  });

  final GroupSummary group;
  final VoidCallback? onTap;

  /// Students don't need their class size.
  final bool showStudents;

  @override
  Widget build(BuildContext context) {
    final details = [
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

/// The dashboards' groups: a section heading, then each group on its own
/// frosted card (Design.md §16), or an empty message.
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
    final colors = context.colors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SectionHeader(header),
        if (groups.isEmpty)
          AppCard(
            padding: const EdgeInsets.all(AppSpace.s4),
            child: Row(
              children: [
                GlassIconTile(
                  icon: LucideIcons.usersRound,
                  color: colors.textSecondary,
                ),
                const SizedBox(width: AppSpace.s4),
                Expanded(
                  child: Text(
                    emptyTitle,
                    style: context.type.body.copyWith(
                      color: colors.textSecondary,
                    ),
                  ),
                ),
              ],
            ),
          )
        else
          for (var i = 0; i < groups.length; i++) ...[
            if (i > 0) const SizedBox(height: AppSpace.s3),
            _GroupCard(
              key: ValueKey(groups[i].id),
              group: groups[i],
              showStudents: showStudents,
              onTap: () => onOpen(groups[i]),
            ),
          ],
        if (footer != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.s1,
              AppSpace.s2,
              AppSpace.s1,
              0,
            ),
            child: Text(
              footer!,
              style: context.type.footnote.copyWith(
                color: colors.textSecondary,
              ),
            ),
          ),
      ],
    );
  }
}

class _GroupCard extends StatelessWidget {
  const _GroupCard({
    super.key,
    required this.group,
    required this.showStudents,
    required this.onTap,
  });

  final GroupSummary group;
  final bool showStudents;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final details = [
      if (showStudents) group.studentsLabel,
      group.instructorsLabel,
    ].join(' · ');
    return GlassRowCard(
      icon: LucideIcons.usersRound,
      title: group.name,
      lines: [details],
      trailing: group.archived ? archivedPill : null,
      onTap: onTap,
    );
  }
}
