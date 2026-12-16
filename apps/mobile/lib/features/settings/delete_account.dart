import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/network/app_failure.dart';
import '../../core/widgets/widgets.dart';

/// Asks, then deletes the signed-in person's account (students and people
/// waiting for approval). Apple and Google both require this inside apps
/// people can register in. [onBusy] follows the request, so the screen can
/// hold its other buttons meanwhile. The router then returns to sign-in.
Future<void> deleteMyAccount(
  BuildContext context,
  WidgetRef ref, {
  required ValueChanged<bool> onBusy,
}) async {
  final confirmed = await showConfirmDialog(
    context,
    title: 'Delete your account?',
    message:
        'Your name, number, photo and notifications are erased and you leave '
        "your groups. Past attendance is kept without your name. This can't "
        'be undone: to come back you register again and wait for approval.',
    confirmLabel: 'Delete account',
    destructive: true,
  );
  if (!confirmed || !context.mounted) return;
  onBusy(true);
  try {
    await ref.read(authControllerProvider.notifier).deleteAccount();
  } on AppFailure catch (failure) {
    if (!context.mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text("Couldn't delete your account. ${failure.userMessage}"),
        ),
      );
  } finally {
    if (context.mounted) onBusy(false);
  }
}
