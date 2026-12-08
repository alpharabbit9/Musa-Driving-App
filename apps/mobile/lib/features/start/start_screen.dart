import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/api_client.dart';
import '../../core/network/app_failure.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'api_status.dart';

/// Phase 1 start screen: the brand, plus a live check that the app can
/// reach the API. Phase 3 replaces the status card with sign-in.
class StartScreen extends ConsumerWidget {
  const StartScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = context.colors;
    final type = context.type;
    final config = ref.watch(appConfigProvider);

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(
              horizontal: AppSpace.pageInset,
              vertical: AppSpace.s8,
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Center(child: AppLogo(size: 168)),
                  const SizedBox(height: AppSpace.s6),
                  Semantics(
                    header: true,
                    child: Text(
                      'Musa Driving Theory',
                      textAlign: TextAlign.center,
                      style: type.title,
                    ),
                  ),
                  const SizedBox(height: AppSpace.s2),
                  Text(
                    'Live theory classes with your instructor',
                    textAlign: TextAlign.center,
                    style: type.callout.copyWith(color: colors.textSecondary),
                  ),
                  const SizedBox(height: AppSpace.s8),
                  const _ApiStatusCard(),
                  if (config.showDevTools) ...[
                    const SizedBox(height: AppSpace.s4),
                    AppButton.tertiary(
                      label: 'Component gallery',
                      icon: LucideIcons.layoutGrid,
                      expand: true,
                      onPressed: () => context.push(Routes.gallery),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _ApiStatusCard extends ConsumerWidget {
  const _ApiStatusCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = context.colors;
    final type = context.type;
    final status = ref.watch(apiStatusProvider);
    final config = ref.watch(appConfigProvider);

    final (StatusPill pill, String detail) = switch (status) {
      AsyncData(:final value) when value.isOk => (
        const StatusPill(
          label: 'Connected',
          tone: StatusTone.success,
          icon: LucideIcons.check,
        ),
        'The app can reach the server.',
      ),
      AsyncError(:final error) => (
        const StatusPill(
          label: 'Not connected',
          tone: StatusTone.danger,
          icon: LucideIcons.circleAlert,
        ),
        error is AppFailure
            ? error.userMessage
            : 'Something went wrong. Please try again.',
      ),
      AsyncData() => (
        const StatusPill(label: 'Unexpected reply', tone: StatusTone.warning),
        'The server answered, but not as expected.',
      ),
      _ => (const StatusPill(label: 'Checking…'), 'Contacting the server.'),
    };

    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text('Server', style: type.bodyStrong)),
              const SizedBox(width: AppSpace.s3),
              Flexible(child: Semantics(liveRegion: true, child: pill)),
            ],
          ),
          const SizedBox(height: AppSpace.s2),
          Text(
            detail,
            style: type.subheadline.copyWith(color: colors.textSecondary),
          ),
          if (config.showDevTools) ...[
            const SizedBox(height: AppSpace.s1),
            Text(
              config.apiBaseUrl,
              style: type.footnote.copyWith(color: colors.textSecondary),
            ),
          ],
          const SizedBox(height: AppSpace.s4),
          AppButton.secondary(
            label: 'Check again',
            icon: LucideIcons.rotateCw,
            loading: status.isLoading,
            expand: true,
            onPressed: () => ref.invalidate(apiStatusProvider),
          ),
        ],
      ),
    );
  }
}
