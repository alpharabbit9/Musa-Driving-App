import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/router/routes.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../../core/network/app_failure.dart';
import '../auth/phone_number.dart';
import 'my_profile_controller.dart';
import 'photo_choice.dart';

/// My Profile (S8 for students, A4 for admins; instructors share it): who
/// is signed in, the photo and name to edit, and the way to Settings.
class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  bool _busy = false;

  Future<void> _changePhoto({required bool hasPhoto}) async {
    final action = await showPhotoActionSheet(context, hasPhoto: hasPhoto);
    if (action == null || !mounted) return;

    final controller = ref.read(myProfileProvider.notifier);
    final messenger = ScaffoldMessenger.of(context);
    void say(String text) => messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text)));

    if (action == PhotoAction.remove) {
      final ok = await showConfirmDialog(
        context,
        title: 'Remove your photo?',
        message: 'Your initials show instead. You can add a photo again later.',
        confirmLabel: 'Remove photo',
        destructive: true,
      );
      if (!ok || !mounted) return;
      await _run(() => controller.removePhoto(), say, 'Photo removed');
      return;
    }

    final picked = await pickPhoto(ref, action, say);
    if (picked == null || !mounted) return;
    final photo = picked;
    await _run(() => controller.setPhoto(photo), say, 'Photo updated');
  }

  Future<void> _run(
    Future<void> Function() action,
    void Function(String) say,
    String done,
  ) async {
    setState(() => _busy = true);
    try {
      await action();
      say(done);
    } on AppFailure catch (failure) {
      say(failure.userMessage);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    if (auth is! SignedIn) return const Scaffold();
    // The photo link comes from GET /users/me; the header works without it.
    final profile = ref.watch(myProfileProvider).value;
    final photoUrl = profile?.photoUrl;
    final me = auth.me;
    final name = (me.name ?? '').trim().isEmpty ? 'Add your name' : me.name!;
    final phone = displayPhone(me.phoneE164);
    final roles = me.roles.map((role) => role.label).join(', ');

    return Scaffold(
      appBar: AppBar(title: const Text('My profile')),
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
            ProfileHeader(
              name: name,
              subtitle: phone,
              photoUrl: photoUrl,
              photoBusy: _busy,
              onPhotoTap: profile == null
                  ? null
                  : () => _changePhoto(hasPhoto: photoUrl != null),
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
                  title: 'Photo',
                  value: photoUrl == null ? 'Add' : 'Change',
                  leadingIcon: LucideIcons.circleUserRound,
                  onTap: profile == null || _busy
                      ? null
                      : () => _changePhoto(hasPhoto: photoUrl != null),
                  showChevron: true,
                ),
                ListRow(
                  title: 'Name',
                  value: me.name,
                  leadingIcon: LucideIcons.user,
                  onTap: () => context.push(Routes.editName),
                  showChevron: true,
                ),
                ListRow(
                  title: 'Mobile',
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
