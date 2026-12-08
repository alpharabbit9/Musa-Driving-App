import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'app_button.dart';

/// Asks the user to confirm an action. Returns `true` only when they tap the
/// confirm button; dismissing or cancelling returns `false`.
///
/// For destructive actions set [destructive]: the confirm button turns red
/// and its label must say what happens ("Remove student", not "OK").
/// Buttons are stacked full-width so long labels never truncate and both
/// stay ≥ 48dp tall. Cancel is last, closest to the thumb.
Future<bool> showConfirmDialog(
  BuildContext context, {
  required String title,
  required String message,
  required String confirmLabel,
  String cancelLabel = 'Cancel',
  bool destructive = false,
}) async {
  final result = await showDialog<bool>(
    context: context,
    builder: (context) => _ConfirmDialog(
      title: title,
      message: message,
      confirmLabel: confirmLabel,
      cancelLabel: cancelLabel,
      destructive: destructive,
    ),
  );
  return result ?? false;
}

class _ConfirmDialog extends StatelessWidget {
  const _ConfirmDialog({
    required this.title,
    required this.message,
    required this.confirmLabel,
    required this.cancelLabel,
    required this.destructive,
  });

  final String title;
  final String message;
  final String confirmLabel;
  final String cancelLabel;
  final bool destructive;

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    return Dialog(
      insetPadding: const EdgeInsets.symmetric(
        horizontal: AppSpace.s6,
        vertical: AppSpace.s6,
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 400),
        child: Padding(
          padding: const EdgeInsets.all(AppSpace.s6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Semantics(header: true, child: Text(title, style: type.headline)),
              const SizedBox(height: AppSpace.s2),
              Text(
                message,
                style: type.callout.copyWith(
                  color: context.colors.textSecondary,
                ),
              ),
              const SizedBox(height: AppSpace.s6),
              AppButton(
                label: confirmLabel,
                variant: destructive
                    ? AppButtonVariant.destructive
                    : AppButtonVariant.primary,
                expand: true,
                onPressed: () => Navigator.of(context).pop(true),
              ),
              const SizedBox(height: AppSpace.s2),
              AppButton.tertiary(
                label: cancelLabel,
                expand: true,
                onPressed: () => Navigator.of(context).pop(false),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
