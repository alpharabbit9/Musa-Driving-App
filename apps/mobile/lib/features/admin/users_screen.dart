import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_models.dart';
import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../auth/phone_number.dart';
import 'admin_labels.dart';
import 'data/admin_api.dart';
import 'data/admin_models.dart';
import '../../core/utils/plural.dart';

/// User Management (A2): everyone on the platform, A to Z, with search by
/// name or phone digits and filters by role and account status.
class UsersScreen extends ConsumerStatefulWidget {
  const UsersScreen({super.key});

  @override
  ConsumerState<UsersScreen> createState() => _UsersScreenState();
}

class _UsersScreenState extends ConsumerState<UsersScreen> {
  String _search = '';
  Role? _role;
  AccountStatus? _status;

  @override
  Widget build(BuildContext context) {
    final version = ref.watch(dataVersionProvider);
    final api = ref.watch(adminApiProvider);
    final filtered = _search.isNotEmpty || _role != null || _status != null;

    return Scaffold(
      appBar: AppBar(
        title: const Text('People'),
        actions: [
          IconButton(
            tooltip: 'Add a person',
            icon: const Icon(LucideIcons.userPlus, size: AppSize.iconMd),
            onPressed: () => context.push(Routes.adminUserNew),
          ),
          const SizedBox(width: AppSpace.s2),
        ],
      ),
      body: SafeArea(
        bottom: false,
        child: PagedListView<AdminUser>(
          reloadKey: (_search, _role, _status, version),
          fetch: (page) => api.users(
            search: _search,
            role: _role,
            status: _status,
            page: page,
          ),
          itemKey: (user) => user.id,
          countLabel: (count) => countOf(count, 'person', 'people'),
          endIcon: LucideIcons.usersRound,
          endActionLabel: 'Add a person',
          onEndAction: () => context.push(Routes.adminUserNew),
          header: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AppSearchField(
                hint: 'Name or phone number',
                semanticLabel: 'Search people',
                onChanged: (value) => setState(() => _search = value),
              ),
              const SizedBox(height: AppSpace.s2),
              FilterChips<Role?>(
                label: 'Role',
                selected: _role,
                onSelected: (role) => setState(() => _role = role),
                options: [
                  const FilterOption(null, 'Everyone'),
                  for (final role in const [
                    Role.student,
                    Role.instructor,
                    Role.admin,
                  ])
                    FilterOption(role, role.plural),
                ],
              ),
              FilterChips<AccountStatus?>(
                label: 'Account status',
                selected: _status,
                onSelected: (status) => setState(() => _status = status),
                options: [
                  const FilterOption(null, 'Any status'),
                  for (final status in AccountStatus.values)
                    FilterOption(status, status.shortLabel),
                ],
              ),
            ],
          ),
          empty: EmptyState(
            icon: LucideIcons.users,
            title: filtered ? 'No one matches' : 'No one here yet',
            message: filtered
                ? 'Try another name, or fewer filters.'
                : 'Add instructors and admins, or approve new students.',
          ),
          itemBuilder: (context, user) => ListRow(
            leading: PersonAvatar(
              name: user.displayName,
              photoUrl: user.photoUrl,
            ),
            title: user.displayName,
            subtitle: user.isErased
                ? 'Personal data erased'
                // A status pill leaves no room for both on one line.
                : [
                    displayPhone(user.phoneE164),
                    rolesLabel(user.roles),
                  ].join(user.status == AccountStatus.active ? ' · ' : '\n'),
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
