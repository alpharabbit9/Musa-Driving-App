import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'focus_ring.dart';
import 'pressable_scale.dart';

/// White surface on the neutral canvas (Design.md §7.1): 18px radius,
/// 20px padding, no shadow or border by default.
///
/// Give it [onTap] only when the whole card is one action. Cards holding
/// several actions should leave [onTap] null and make each action its own
/// control. Provide [semanticLabel] for tappable cards so screen readers
/// announce the action, not just the contents.
class AppCard extends StatelessWidget {
  const AppCard({
    super.key,
    required this.child,
    this.onTap,
    this.semanticLabel,
    this.padding = const EdgeInsets.all(AppSpace.s5),
    this.radius = AppRadius.lg,
    this.elevated = false,
    this.outlined = false,
    this.color,
  });

  final Widget child;
  final VoidCallback? onTap;
  final String? semanticLabel;
  final EdgeInsetsGeometry padding;
  final double radius;

  /// Adds the single subtle shadow. Only for content floating above others.
  final bool elevated;

  /// Adds a subtle 1px border, only when surface contrast isn't enough.
  final bool outlined;

  /// Override the surface colour (e.g. the black summary card).
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(radius),
      side: outlined ? BorderSide(color: colors.border) : BorderSide.none,
    );

    final content = Padding(padding: padding, child: child);

    final card = DecoratedBox(
      decoration: ShapeDecoration(
        shape: shape,
        shadows: elevated ? colors.cardShadow : null,
      ),
      child: Material(
        color: color ?? colors.surface,
        shape: shape,
        clipBehavior: Clip.antiAlias,
        child: onTap == null
            ? content
            : FocusRing(
                borderRadius: BorderRadius.circular(radius),
                builder: (context, onFocusChange) => InkWell(
                  onTap: onTap,
                  onFocusChange: onFocusChange,
                  overlayColor: WidgetStateProperty.resolveWith(
                    (states) => states.contains(WidgetState.pressed)
                        ? colors.textPrimary.withValues(alpha: 0.04)
                        : Colors.transparent,
                  ),
                  child: content,
                ),
              ),
      ),
    );

    if (onTap == null) return card;
    return PressableScale(
      child: Semantics(
        button: true,
        label: semanticLabel,
        container: true,
        child: card,
      ),
    );
  }
}
