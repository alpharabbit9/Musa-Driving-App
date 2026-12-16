import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'pressable_scale.dart';

/// Button variants (Design.md §7.2).
enum AppButtonVariant {
  /// Black, white label. One per screen: the main action.
  primary,

  /// Light grey, dark label. Supporting actions.
  secondary,

  /// Transparent, dark label. Low-emphasis actions.
  tertiary,

  /// Red fill with a label that says what will happen ("Remove student").
  /// Never relies on colour alone.
  destructive,
}

/// The app's button. Built on Material buttons, so focus, keyboard and
/// screen-reader behaviour come for free, then restyled to Design.md.
///
/// While [loading], the button is disabled (prevents double submits), keeps
/// its width (no layout jump) and announces "Loading" to screen readers.
class AppButton extends StatelessWidget {
  const AppButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.variant = AppButtonVariant.primary,
    this.icon,
    this.loading = false,
    this.expand = false,
  });

  const AppButton.secondary({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.loading = false,
    this.expand = false,
  }) : variant = AppButtonVariant.secondary;

  const AppButton.tertiary({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.loading = false,
    this.expand = false,
  }) : variant = AppButtonVariant.tertiary;

  const AppButton.destructive({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.loading = false,
    this.expand = false,
  }) : variant = AppButtonVariant.destructive;

  final String label;

  /// `null` disables the button.
  final VoidCallback? onPressed;
  final AppButtonVariant variant;

  /// Optional leading icon (Lucide).
  final IconData? icon;
  final bool loading;

  /// Fill the available width (forms, dialogs, bottom actions).
  final bool expand;

  bool get _enabled => onPressed != null && !loading;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;

    final (Color bg, Color fg, Color pressedBg) = switch (variant) {
      AppButtonVariant.primary => (
        colors.primary,
        colors.onPrimary,
        colors.primaryPressed,
      ),
      AppButtonVariant.secondary => (
        colors.surfaceSecondary,
        colors.textPrimary,
        colors.surfaceTertiary,
      ),
      AppButtonVariant.tertiary => (
        Colors.transparent,
        colors.textPrimary,
        colors.surfaceSecondary,
      ),
      AppButtonVariant.destructive => (
        colors.dangerSolid,
        colors.onDanger,
        colors.danger,
      ),
    };

    final disabledBg = variant == AppButtonVariant.tertiary
        ? Colors.transparent
        : colors.surfaceTertiary;

    // Optical alignment: 2px less padding on the icon side (better-ui).
    final padding = icon == null
        ? const EdgeInsets.symmetric(horizontal: AppSpace.s5)
        : const EdgeInsets.only(left: AppSpace.s5 - 2, right: AppSpace.s5);

    final style = ButtonStyle(
      minimumSize: const WidgetStatePropertyAll(
        Size(AppSize.minTouch, AppSize.control),
      ),
      padding: WidgetStatePropertyAll(padding),
      shape: const WidgetStatePropertyAll(
        RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(AppRadius.md)),
        ),
      ),
      textStyle: WidgetStatePropertyAll(type.button),
      elevation: const WidgetStatePropertyAll(0),
      overlayColor: const WidgetStatePropertyAll(Colors.transparent),
      splashFactory: NoSplash.splashFactory,
      animationDuration: AppMotion.fast,
      backgroundColor: WidgetStateProperty.resolveWith((states) {
        if (states.contains(WidgetState.disabled) && !loading) {
          return disabledBg;
        }
        if (states.contains(WidgetState.pressed)) return pressedBg;
        return bg;
      }),
      foregroundColor: WidgetStateProperty.resolveWith((states) {
        if (states.contains(WidgetState.disabled) && !loading) {
          return colors.textTertiary;
        }
        return fg;
      }),
      side: WidgetStateProperty.resolveWith((states) {
        if (states.contains(WidgetState.focused)) {
          return BorderSide(color: colors.focusRing, width: 2);
        }
        // The silver rim of the cards: in light, the fill alone is close to
        // the page behind it.
        if (variant == AppButtonVariant.secondary) {
          return BorderSide(
            color: colors.cardBorder,
            width: AppStroke.hairline,
          );
        }
        return BorderSide.none;
      }),
    );

    final content = _ButtonContent(
      label: label,
      icon: icon,
      loading: loading,
      color: _enabled || loading ? fg : colors.textTertiary,
    );

    Widget button = TextButton(
      onPressed: _enabled ? onPressed : null,
      style: style,
      child: content,
    );

    if (loading) {
      button = Semantics(
        label: label,
        value: 'Loading',
        child: ExcludeSemantics(child: button),
      );
    }

    if (expand) button = SizedBox(width: double.infinity, child: button);
    return PressableScale(enabled: _enabled, child: button);
  }
}

class _ButtonContent extends StatelessWidget {
  const _ButtonContent({
    required this.label,
    required this.icon,
    required this.loading,
    required this.color,
  });

  final String label;
  final IconData? icon;
  final bool loading;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final row = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (icon != null) ...[
          Icon(icon, size: AppSize.iconSm, color: color),
          const SizedBox(width: AppSpace.s2),
        ],
        Flexible(
          child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
        ),
      ],
    );

    // Keep the label in the layout (invisible) so the width doesn't change.
    return Stack(
      alignment: Alignment.center,
      children: [
        Opacity(opacity: loading ? 0 : 1, child: row),
        if (loading)
          SizedBox.square(
            dimension: AppSize.iconMd,
            child: CircularProgressIndicator(strokeWidth: 2, color: color),
          ),
      ],
    );
  }
}
