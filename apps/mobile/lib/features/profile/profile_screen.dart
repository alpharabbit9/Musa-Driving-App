import 'package:flutter/foundation.dart';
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
import 'photo_picker.dart';

/// My Profile (S8 for students, A4 for admins; instructors share it): who
/// is signed in, the photo and name to edit, and the way to Settings.
class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

enum _PhotoAction { camera, library, remove }

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  bool _busy = false;

  Future<void> _changePhoto({required bool hasPhoto}) async {
    final action = await showModalBottomSheet<_PhotoAction>(
      context: context,
      // Above the floating tab bar, not under it.
      useRootNavigator: true,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(
            AppSpace.pageInset,
            0,
            AppSpace.pageInset,
            AppSpace.s4,
          ),
          child: GroupedSection(
            header: 'Profile photo',
            footer:
                'People in your groups and classes, and the school, can see '
                'it. Location details are removed before it is uploaded.',
            children: [
              ListRow(
                title: 'Take a photo',
                leadingIcon: LucideIcons.camera,
                onTap: () => Navigator.pop(context, _PhotoAction.camera),
                showChevron: false,
              ),
              ListRow(
                title: 'Choose from library',
                leadingIcon: LucideIcons.images,
                onTap: () => Navigator.pop(context, _PhotoAction.library),
                showChevron: false,
              ),
              if (hasPhoto)
                ListRow(
                  title: 'Remove photo',
                  leadingIcon: LucideIcons.trash2,
                  destructive: true,
                  onTap: () => Navigator.pop(context, _PhotoAction.remove),
                  showChevron: false,
                ),
            ],
          ),
        ),
      ),
    );
    if (action == null || !mounted) return;

    final controller = ref.read(myProfileProvider.notifier);
    final messenger = ScaffoldMessenger.of(context);
    void say(String text) => messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text)));

    if (action == _PhotoAction.remove) {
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

    final Uint8List? picked;
    try {
      picked = await ref
          .read(photoPickerProvider)
          .pick(
            action == _PhotoAction.camera
                ? PhotoSource.camera
                : PhotoSource.library,
          );
    } on Object {
      // Usually camera or photo access was turned off in the phone's settings.
      say(
        action == _PhotoAction.camera
            ? "Couldn't open the camera. Check camera access in your phone's settings."
            : "Couldn't open your photos. Check photo access in your phone's settings.",
      );
      return;
    }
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
