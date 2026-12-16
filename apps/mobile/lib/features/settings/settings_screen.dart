import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_models.dart';
import '../../core/auth/device_details.dart';
import '../../core/network/app_failure.dart';
import '../../core/router/routes.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'delete_account.dart';

/// Settings (S9): Appearance, notifications, help, app version and sign out.
class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key});

  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  bool _signingOut = false;
  bool _deleting = false;

  Future<void> _signOut() async {
    final confirmed = await showConfirmDialog(
      context,
      title: 'Sign out?',
      message:
          "You'll need a new code sent to your phone to sign in again, on "
          'this device or another one.',
      confirmLabel: 'Sign out',
      destructive: true,
    );
    if (!confirmed || !mounted) return;
    setState(() => _signingOut = true);
    try {
      // The router returns to sign-in.
      await ref.read(authControllerProvider.notifier).signOut();
    } on AppFailure catch (failure) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text("Couldn't sign out. ${failure.userMessage}")),
      );
    } finally {
      if (mounted) setState(() => _signingOut = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final version = ref.watch(appVersionProvider).value ?? '…';
    final auth = ref.watch(authControllerProvider);
    // Instructor and admin accounts are made and closed by the school.
    final canDelete =
        auth is SignedIn && auth.me.roles.every((r) => r == Role.student);
    final busy = _signingOut || _deleting;

    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: SafeArea(
        bottom: false,
        child: ListView(
          padding: EdgeInsets.fromLTRB(
            AppSpace.pageInset,
            AppSpace.s4,
            AppSpace.pageInset,
            AppSpace.s8 + context.bottomInset,
          ),
          children: [
            const AppearanceSection(),
            const SizedBox(height: AppSpace.sectionGap),
            GroupedSection(
              children: [
                ListRow(
                  title: 'Notifications',
                  subtitle: 'Class reminders, changes and announcements',
                  leadingIcon: LucideIcons.bell,
                  onTap: () => context.push(Routes.notificationSettings),
                ),
              ],
            ),
            const SizedBox(height: AppSpace.sectionGap),
            const GroupedSection(
              header: 'Help',
              children: [
                ListRow(
                  title: 'Contact the school',
                  subtitle:
                      'For help with your account, classes or signing in, '
                      'speak to your instructor or the school office.',
                  leadingIcon: LucideIcons.lifeBuoy,
                ),
              ],
            ),
            const SizedBox(height: AppSpace.sectionGap),
            GroupedSection(
              header: 'About',
              children: [
                ListRow(
                  title: 'Privacy notice',
                  subtitle: 'What we keep about you, and your rights',
                  leadingIcon: LucideIcons.shieldCheck,
                  onTap: () => context.push(Routes.privacy),
                ),
                ListRow(
                  title: 'App version',
                  value: version,
                  leadingIcon: LucideIcons.info,
                ),
              ],
            ),
            const SizedBox(height: AppSpace.sectionGap),
            GroupedSection(
              children: [
                ListRow(
                  title: _signingOut ? 'Signing out…' : 'Sign out',
                  leadingIcon: LucideIcons.logOut,
                  destructive: true,
                  showChevron: false,
                  onTap: busy ? null : _signOut,
                ),
                if (canDelete)
                  ListRow(
                    title: _deleting ? 'Deleting…' : 'Delete account',
                    subtitle: 'Erase your details and leave the school',
                    leadingIcon: LucideIcons.trash2,
                    destructive: true,
                    showChevron: false,
                    onTap: busy
                        ? null
                        : () => deleteMyAccount(
                            context,
                            ref,
                            onBusy: (busy) => setState(() => _deleting = busy),
                          ),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
