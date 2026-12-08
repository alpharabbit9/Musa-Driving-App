import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';

/// Launch: restores the saved session (secure storage → `GET /auth/me`),
/// then the router moves on. If the server cannot be reached, says so and
/// offers a retry without signing anyone out.
class SplashScreen extends ConsumerWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);

    return Scaffold(
      body: SafeArea(
        child: switch (auth) {
          AuthRestoreFailed(:final failure) => ErrorState(
            title: "Couldn't connect",
            message: failure.userMessage,
            onRetry: () => ref.read(authControllerProvider.notifier).restore(),
          ),
          _ => const Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                AppLogo(size: 168),
                SizedBox(height: AppSpace.s8),
                LoadingState(label: 'Signing you in'),
              ],
            ),
          ),
        },
      ),
    );
  }
}
