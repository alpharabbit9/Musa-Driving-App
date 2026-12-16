import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_models.dart';
import '../../core/network/app_failure.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../auth/auth_layout.dart';
import '../settings/delete_account.dart';

/// Registered and waiting for the school to approve. "Check status" asks
/// the server; once approved the person signs in again for full access.
class RegistrationPendingScreen extends ConsumerStatefulWidget {
  const RegistrationPendingScreen({super.key});

  @override
  ConsumerState<RegistrationPendingScreen> createState() =>
      _RegistrationPendingScreenState();
}

class _RegistrationPendingScreenState
    extends ConsumerState<RegistrationPendingScreen> {
  bool _checking = false;
  bool _signingOut = false;
  bool _deleting = false;

  void _say(String message) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _check() async {
    setState(() => _checking = true);
    try {
      final status = await ref
          .read(authControllerProvider.notifier)
          .checkRegistration();
      // Approved, rejected or signed out: the router takes over.
      if (mounted && status == AccountStatus.pendingApproval) {
        _say('Still waiting for the school to approve your registration.');
      }
    } on AppFailure catch (failure) {
      if (mounted) _say(failure.userMessage);
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  Future<void> _signOut() async {
    setState(() => _signingOut = true);
    try {
      await ref.read(authControllerProvider.notifier).signOut();
    } on AppFailure catch (failure) {
      if (mounted) _say(failure.userMessage);
    } finally {
      if (mounted) setState(() => _signingOut = false);
    }
  }

  /// People waiting for approval can't reach Settings, so the Appearance
  /// choices (Light, Dark or the phone's setting) open in a sheet here.
  Future<void> _appearance() => showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    // Only as tall as the three choices.
    isScrollControlled: true,
    builder: (context) => const SafeArea(
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          AppSpace.pageInset,
          0,
          AppSpace.pageInset,
          AppSpace.s6,
        ),
        child: AppearanceSection(),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    final name = auth is SignedIn ? auth.me.name : null;
    final colors = context.colors;
    final type = context.type;

    return AuthLayout(
      // Same quick theme toggle as the dashboards (plan.md §2.6).
      appBar: AppBar(
        automaticallyImplyLeading: false,
        actions: const [
          AppThemeToggle(),
          SizedBox(width: AppSpace.s2),
        ],
      ),
      children: [
        Center(
          child: ExcludeSemantics(
            child: SizedBox.square(
              dimension: 64,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: colors.infoBg,
                  shape: BoxShape.circle,
                ),
                child: Icon(
                  LucideIcons.hourglass,
                  size: 28,
                  color: colors.infoText,
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: AppSpace.s6),
        Semantics(
          header: true,
          child: Text(
            'Waiting for approval',
            textAlign: TextAlign.center,
            style: type.title,
          ),
        ),
        const SizedBox(height: AppSpace.s3),
        Text(
          name == null
              ? 'The school will review your registration.'
              : 'Thanks, ${name.split(' ').first}. The school will review '
                    'your registration.',
          textAlign: TextAlign.center,
          style: type.callout.copyWith(color: colors.textSecondary),
        ),
        const SizedBox(height: AppSpace.s2),
        Text(
          'Check back later. Once approved, sign in again to start.',
          textAlign: TextAlign.center,
          style: type.callout.copyWith(color: colors.textSecondary),
        ),
        const SizedBox(height: AppSpace.s4),
        const Center(
          child: StatusPill(
            label: 'Pending approval',
            tone: StatusTone.info,
            icon: LucideIcons.clock,
          ),
        ),
        const SizedBox(height: AppSpace.s8),
        AppButton(
          label: 'Check status',
          icon: LucideIcons.rotateCw,
          expand: true,
          loading: _checking,
          onPressed: _signingOut || _deleting ? null : _check,
        ),
        const SizedBox(height: AppSpace.s3),
        AppButton.tertiary(
          label: 'Sign out',
          expand: true,
          loading: _signingOut,
          onPressed: _checking || _deleting ? null : _signOut,
        ),
        const SizedBox(height: AppSpace.s3),
        AppButton.tertiary(
          label: 'Appearance',
          icon: LucideIcons.sunMoon,
          expand: true,
          onPressed: _appearance,
        ),
        const SizedBox(height: AppSpace.s3),
        AppButton.tertiary(
          label: 'Delete account',
          icon: LucideIcons.trash2,
          expand: true,
          loading: _deleting,
          onPressed: _checking || _signingOut
              ? null
              : () => deleteMyAccount(
                  context,
                  ref,
                  onBusy: (busy) => setState(() => _deleting = busy),
                ),
        ),
      ],
    );
  }
}
