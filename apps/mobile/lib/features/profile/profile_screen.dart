import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/router/routes.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../auth/phone_number.dart';

/// My Profile (S8 for students, A4 for admins; instructors share it): who
/// is signed in, the name to edit, and the way to Settings.
class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    if (auth is! SignedIn) return const Scaffold();
    final me = auth.me;
    final name = (me.name ?? '').trim().isEmpty ? 'Add your name' : me.name!;
    final phone = displayPhone(me.phoneE164);
    final roles = me.roles.map((role) => role.label).join(', ');

    return Scaffold(
      appBar: AppBar(title: const Text('My profile')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(
            AppSpace.pageInset,
            AppSpace.s4,
            AppSpace.pageInset,
            AppSpace.s8,
          ),
          children: [
            ProfileHeader(
              name: name,
              subtitle: phone,
              pill: StatusPill(
                label: me.primaryRole.label,
                icon: LucideIcons.badgeCheck,
              ),
            ),
            const SizedBox(height: AppSpace.sectionGap),
            GroupedSection(
              header: 'Account',
              footer:
                  'To change your mobile number, contact the school. It is '
                  'how you sign in.',
              children: [
                ListRow(
                  title: 'Name',
                  value: me.name,
                  leadingIcon: LucideIcons.user,
                  onTap: () => context.push(Routes.editName),
                  showChevron: true,
                ),
                ListRow(
                  title: 'Mobile number',
                  value: phone,
                  leadingIcon: LucideIcons.phone,
                ),
                ListRow(
                  title: me.roles.length > 1 ? 'Roles' : 'Role',
                  value: roles.isEmpty ? me.primaryRole.label : roles,
                  leadingIcon: LucideIcons.idCard,
                ),
              ],
            ),
            const SizedBox(height: AppSpace.sectionGap),
            GroupedSection(
              children: [
                ListRow(
                  title: 'Settings',
                  subtitle: 'Appearance, help and sign out',
                  leadingIcon: LucideIcons.settings,
                  onTap: () => context.push(Routes.settings),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
