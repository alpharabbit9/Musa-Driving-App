import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'focus_ring.dart';
import 'glass.dart';
import 'pressable_scale.dart';

/// A glass card (Musa Platinum UI, Design.md §16): translucent gradient
/// fill over a lightly blurred backdrop, 1px rim, 24px corners, 20px
/// padding, and in light mode one soft shadow.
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
    this.radius = AppRadius.card,
    this.color,
  });

  final Widget child;
  final VoidCallback? onTap;
  final String? semanticLabel;
  final EdgeInsetsGeometry padding;
  final double radius;

  /// A solid fill instead of glass, for a card nested inside another
  /// surface (a sheet, a card) or one that must stand out.
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final borderRadius = BorderRadius.circular(radius);
    final content = Padding(padding: padding, child: child);

    final inner = Material(
      type: MaterialType.transparency,
      child: onTap == null
          ? content
          : FocusRing(
              borderRadius: borderRadius,
              builder: (context, onFocusChange) => InkWell(
                onTap: onTap,
                onFocusChange: onFocusChange,
                borderRadius: borderRadius,
                splashFactory: NoSplash.splashFactory,
                overlayColor: WidgetStateProperty.resolveWith(
                  (states) => states.contains(WidgetState.pressed)
                      ? colors.textPrimary.withValues(alpha: 0.04)
                      : Colors.transparent,
                ),
                child: content,
              ),
            ),
    );

    final card = color == null
        ? GlassSurface(radius: radius, child: inner)
        : ClipRRect(
            borderRadius: borderRadius,
            child: ColoredBox(color: color!, child: inner),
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
