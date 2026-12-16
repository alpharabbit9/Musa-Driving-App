import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_models.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../profile/my_profile_controller.dart';

/// "Hello, Amelia", a one-line overview and the person's photo: the first
/// lines of every role's Home (Design.md §11.2 and §16: greeting 32 /
/// SemiBold). The photo opens their profile, and invites them to add one
/// while they have none.
class HomeGreeting extends ConsumerWidget {
  const HomeGreeting({super.key, this.subtitle});

  /// e.g. "Here’s your teaching overview."
  final String? subtitle;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final me = auth is SignedIn ? auth.me : null;
    final name = (me?.name ?? '').trim();
    final firstName = name.split(RegExp(r'\s+')).first;
    final type = context.type;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.s1),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Semantics(
                  header: true,
                  child: Text(
                    firstName.isEmpty ? 'Welcome back' : 'Hello, $firstName',
                    style: type.largeTitle,
                  ),
                ),
                if (subtitle != null) ...[
                  const SizedBox(height: AppSpace.s1),
                  Text(
                    subtitle!,
                    style: type.body.copyWith(
                      color: context.colors.textSecondary,
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (me != null) ...[
            const SizedBox(width: AppSpace.s4),
            _MyPhoto(name: name, role: me.primaryRole),
          ],
        ],
      ),
    );
  }
}

class _MyPhoto extends ConsumerWidget {
  const _MyPhoto({required this.name, required this.role});

  final String name;
  final Role role;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(myProfileProvider).value;
    final photoUrl = profile?.photoUrl;
    final invite = profile != null && photoUrl == null;
    void open() => context.go(switch (role) {
      Role.admin => Routes.adminProfile,
      Role.instructor => Routes.instructorProfile,
      Role.student => Routes.studentProfile,
    });
    return Semantics(
      button: true,
      label: invite ? 'Add your profile photo' : 'My profile',
      onTap: open,
      child: ExcludeSemantics(
        child: PressableScale(
          child: FocusRing(
            borderRadius: BorderRadius.circular(AppRadius.pill),
            builder: (context, onFocusChange) => InkWell(
              onTap: open,
              onFocusChange: onFocusChange,
              customBorder: const CircleBorder(),
              child: Stack(
                clipBehavior: Clip.none,
                children: [
                  PersonAvatar(
                    name: name,
                    photoUrl: photoUrl,
                    size: AppSize.avatar,
                  ),
                  if (invite)
                    const Positioned(
                      right: -2,
                      bottom: -2,
                      child: PhotoBadge(icon: LucideIcons.plus),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
