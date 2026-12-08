import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'app_button.dart';

/// Shared layout for empty and error states: icon, title, message, action.
class _MessageState extends StatelessWidget {
  const _MessageState({
    required this.icon,
    required this.iconColor,
    required this.iconBg,
    required this.title,
    required this.message,
    this.action,
    this.liveRegion = false,
  });

  final IconData icon;
  final Color iconColor;
  final Color iconBg;
  final String title;
  final String? message;
  final Widget? action;
  final bool liveRegion;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;

    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpace.s8,
          vertical: AppSpace.s6,
        ),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 360),
          child: Semantics(
            liveRegion: liveRegion,
            container: true,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ExcludeSemantics(
                  child: SizedBox.square(
                    dimension: 56,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: iconBg,
                        shape: BoxShape.circle,
                      ),
                      child: Icon(
                        icon,
                        size: AppSize.iconLg + 2,
                        color: iconColor,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: AppSpace.s4),
                Text(title, textAlign: TextAlign.center, style: type.headline),
                if (message != null) ...[
                  const SizedBox(height: AppSpace.s2),
                  Text(
                    message!,
                    textAlign: TextAlign.center,
                    style: type.callout.copyWith(color: colors.textSecondary),
                  ),
                ],
                if (action != null) ...[
                  const SizedBox(height: AppSpace.s6),
                  action!,
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Nothing to show yet, with a hint of what to do next
/// ("No meetings yet. Your instructor will add you to one.").
class EmptyState extends StatelessWidget {
  const EmptyState({
    super.key,
    required this.title,
    this.message,
    this.icon = LucideIcons.inbox,
    this.actionLabel,
    this.onAction,
  });

  final String title;
  final String? message;
  final IconData icon;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return _MessageState(
      icon: icon,
      iconColor: colors.textSecondary,
      iconBg: colors.surfaceSecondary,
      title: title,
      message: message,
      action: actionLabel == null
          ? null
          : AppButton.secondary(label: actionLabel!, onPressed: onAction),
    );
  }
}

/// Something failed. Says what happened in plain words and offers a retry.
/// Announced to screen readers when it appears.
class ErrorState extends StatelessWidget {
  const ErrorState({
    super.key,
    required this.message,
    this.title = "Couldn't load this",
    this.onRetry,
    this.retryLabel = 'Try again',
    this.reference,
  });

  final String title;
  final String message;
  final VoidCallback? onRetry;
  final String retryLabel;

  /// Request id to quote to support.
  final String? reference;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final fullMessage = reference == null
        ? message
        : '$message\nReference: $reference';
    return _MessageState(
      icon: LucideIcons.cloudOff,
      iconColor: colors.dangerText,
      iconBg: colors.dangerBg,
      title: title,
      message: fullMessage,
      liveRegion: true,
      action: onRetry == null
          ? null
          : AppButton(
              label: retryLabel,
              icon: LucideIcons.rotateCw,
              onPressed: onRetry,
            ),
    );
  }
}

/// Loading indicator for a whole screen or section. Announces [label] to
/// screen readers. Prefer skeletons for lists once real screens exist.
class LoadingState extends StatelessWidget {
  const LoadingState({super.key, this.label = 'Loading'});

  final String label;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Semantics(
        label: label,
        liveRegion: true,
        child: const SizedBox.square(
          dimension: 28,
          child: CircularProgressIndicator(strokeWidth: 2.5),
        ),
      ),
    );
  }
}
