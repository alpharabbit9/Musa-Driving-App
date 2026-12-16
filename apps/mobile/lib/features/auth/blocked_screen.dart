import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'auth_layout.dart';

/// Why this account cannot get in, and what to do next. Rejected, suspended
/// and deactivated accounts, and a sign-in while another device is still
/// signed in (one device at a time, plan.md D4).
class BlockedScreen extends ConsumerWidget {
  const BlockedScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    // Briefly something else while the router leaves this screen.
    if (auth is! AccessBlocked) return const Scaffold();

    final colors = context.colors;
    final type = context.type;
    final copy = BlockedCopy.of(auth.kind);

    return AuthLayout(
      children: [
        Center(
          child: ExcludeSemantics(
            child: SizedBox.square(
              dimension: 64,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: copy.warning ? colors.warningBg : colors.dangerBg,
                  shape: BoxShape.circle,
                ),
                child: Icon(
                  copy.icon,
                  size: 28,
                  color: copy.warning ? colors.warningText : colors.dangerText,
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: AppSpace.s6),
        Semantics(
          header: true,
          child: Text(
            copy.title,
            textAlign: TextAlign.center,
            style: type.title,
          ),
        ),
        const SizedBox(height: AppSpace.s3),
        Text(
          copy.message,
          textAlign: TextAlign.center,
          style: type.callout.copyWith(color: colors.textSecondary),
        ),
        if (auth.reason != null && auth.reason!.trim().isNotEmpty) ...[
          const SizedBox(height: AppSpace.s6),
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Reason from the school', style: type.bodyStrong),
                const SizedBox(height: AppSpace.s1),
                Text(
                  auth.reason!,
                  style: type.callout.copyWith(color: colors.textSecondary),
                ),
              ],
            ),
          ),
        ],
        const SizedBox(height: AppSpace.s8),
        AppButton(
          label: 'Back to sign in',
          expand: true,
          onPressed: () =>
              ref.read(authControllerProvider.notifier).dismissBlock(),
        ),
      ],
    );
  }
}

/// Words and icon for each kind of block.
@immutable
class BlockedCopy {
  const BlockedCopy({
    required this.title,
    required this.message,
    required this.icon,
    this.warning = false,
  });

  factory BlockedCopy.of(BlockKind kind) => switch (kind) {
    BlockKind.signedInElsewhere => const BlockedCopy(
      title: 'Already signed in elsewhere',
      message:
          'Your account is signed in on another device. You can use one '
          'device at a time. Contact the school to sign out your other '
          'device.',
      icon: LucideIcons.smartphone,
      warning: true,
    ),
    BlockKind.signedInOnWebsite => const BlockedCopy(
      title: 'Signed in on the website',
      message:
          'Your account is open on the Musa website. You can use one device '
          'at a time. Sign out there, or close the page and try again in 30 '
          'minutes.',
      icon: LucideIcons.globe,
      warning: true,
    ),
    BlockKind.rejected => const BlockedCopy(
      title: 'Registration not approved',
      message:
          "The school didn't approve your registration. If you think this "
          'is a mistake, contact the school.',
      icon: LucideIcons.userX,
    ),
    BlockKind.suspended => const BlockedCopy(
      title: 'Account suspended',
      message:
          'The school has suspended your account. Contact the school to '
          'get access again.',
      icon: LucideIcons.ban,
    ),
    BlockKind.deactivated => const BlockedCopy(
      title: 'Account deactivated',
      message:
          'This account is no longer active. Contact the school if you need '
          'access again.',
      icon: LucideIcons.circleOff,
    ),
  };

  final String title;
  final String message;
  final IconData icon;

  /// Amber rather than red: nothing is wrong with the account itself.
  final bool warning;
}
