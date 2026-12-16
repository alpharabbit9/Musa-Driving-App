import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'data/groups_api.dart';
import 'data/groups_models.dart';
import 'group_widgets.dart';
import '../../core/utils/plural.dart';

/// Group Management (A13): every group A to Z, with search and a switch
/// between active and archived groups. The school teaches one course
/// (Driving Theory), so groups are the top level: there is no course above
/// them.
class GroupsScreen extends ConsumerStatefulWidget {
  const GroupsScreen({super.key});

  @override
  ConsumerState<GroupsScreen> createState() => _GroupsScreenState();
}

class _GroupsScreenState extends ConsumerState<GroupsScreen> {
  String _search = '';
  StatusFilter _status = StatusFilter.active;

  @override
  Widget build(BuildContext context) {
    final version = ref.watch(dataVersionProvider);
    final api = ref.watch(groupsApiProvider);
    final archived = _status == StatusFilter.archived;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Groups'),
        actions: [
          IconButton(
            tooltip: 'Add a group',
            icon: const Icon(LucideIcons.plus, size: AppSize.iconMd),
            onPressed: () => context.push(Routes.adminGroupNew),
          ),
          const SizedBox(width: AppSpace.s2),
        ],
      ),
      body: SafeArea(
        bottom: false,
        child: PagedListView<GroupSummary>(
          reloadKey: (_search, _status, version),
          fetch: (page) =>
              api.groups(status: _status, search: _search, page: page),
          itemKey: (group) => group.id,
          countLabel: (count) => countOf(count, 'group'),
          endIcon: LucideIcons.usersRound,
          endActionLabel: archived ? null : 'Add a group',
          onEndAction: () => context.push(Routes.adminGroupNew),
          header: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AppSearchField(
                hint: 'Group name',
                semanticLabel: 'Search groups',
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
            icon: LucideIcons.usersRound,
            title: _search.isNotEmpty
                ? 'No group matches'
                : archived
                ? 'No archived groups'
                : 'No groups yet',
            message: _search.isNotEmpty
                ? 'Try another name.'
                : archived
                ? 'Groups you archive are kept here.'
                : 'A group is one class of students with its instructors. '
                      'Add one, then enrol its students.',
            actionLabel: _search.isEmpty && !archived ? 'Add a group' : null,
            onAction: _search.isEmpty && !archived
                ? () => context.push(Routes.adminGroupNew)
                : null,
          ),
          itemBuilder: (context, group) => GroupRow(
            group: group,
            onTap: () => context.push(Routes.adminGroup(group.id)),
          ),
        ),
      ),
    );
  }
}
