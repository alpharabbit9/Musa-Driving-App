import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/widgets/widgets.dart';
import '../auth/phone_number.dart';
import 'admin_labels.dart';
import 'data/admin_api.dart';
import 'data/admin_models.dart';
import '../../core/utils/plural.dart';

/// Pending Accounts (A14): new students waiting for approval, oldest first,
/// or past rejections. Open a person to approve or reject them.
class RegistrationsScreen extends ConsumerStatefulWidget {
  const RegistrationsScreen({super.key});

  @override
  ConsumerState<RegistrationsScreen> createState() =>
      _RegistrationsScreenState();
}

class _RegistrationsScreenState extends ConsumerState<RegistrationsScreen> {
  RegistrationQueue _queue = RegistrationQueue.waiting;

  @override
  Widget build(BuildContext context) {
    final version = ref.watch(dataVersionProvider);
    final api = ref.watch(adminApiProvider);
    final waiting = _queue == RegistrationQueue.waiting;

    return Scaffold(
      appBar: AppBar(title: const Text('Registrations')),
      body: SafeArea(
        bottom: false,
        child: PagedListView<AdminUser>(
          reloadKey: (_queue, version),
          fetch: (page) => api.registrations(queue: _queue, page: page),
          itemKey: (user) => user.id,
          countLabel: (count) => countOf(count, 'registration'),
          endIcon: LucideIcons.userPlus,
          header: FilterChips<RegistrationQueue>(
            label: 'Show',
            selected: _queue,
            onSelected: (queue) => setState(() => _queue = queue),
            options: const [
              FilterOption(RegistrationQueue.waiting, 'Waiting'),
              FilterOption(RegistrationQueue.rejected, 'Rejected'),
            ],
          ),
          footer: waiting
              ? 'Oldest first. Approved students sign in again to start '
                    'using the app.'
              : null,
          empty: EmptyState(
            icon: waiting ? LucideIcons.userCheck : LucideIcons.userX,
            title: waiting ? 'All caught up' : 'No rejected registrations',
            message: waiting
                ? 'New students appear here after they sign up with their '
                      'mobile number.'
                : null,
          ),
          itemBuilder: (context, user) => ListRow(
            title: user.displayName,
            subtitle: waiting
                ? '${displayPhone(user.phoneE164)}\n'
                      'Signed up ${whenLabel(user.createdAt)}'
                : '${displayPhone(user.phoneE164)}\n'
                      '${user.statusReason ?? 'No reason given'}',
            leading: PersonAvatar(
              name: user.displayName,
              photoUrl: user.photoUrl,
            ),
            onTap: () => context.push(Routes.adminUser(user.id)),
          ),
        ),
      ),
    );
  }
}
