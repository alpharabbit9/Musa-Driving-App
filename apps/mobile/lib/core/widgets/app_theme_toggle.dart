import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/theme_reveal.dart';
import '../theme/tokens/app_tokens.dart';
import 'glass.dart';
import '../theme/haptics.dart';

/// Round glass light/dark button for dashboard top bars (plan.md §2.6,
/// Design.md §16). It shows the current theme: a moon in dark mode, a sun
/// in light.
///
/// On tap the sun turns into the moon (or back) first, so the tap is
/// answered at once; then the screen-wide circular reveal plays. Taps are
/// ignored while a switch is in progress. Under reduce motion the icon
/// only cross-fades.
class AppThemeToggle extends ConsumerStatefulWidget {
  const AppThemeToggle({super.key});

  @override
  ConsumerState<AppThemeToggle> createState() => _AppThemeToggleState();
}

class _AppThemeToggleState extends ConsumerState<AppThemeToggle> {
  /// The state shown while the toggle animates ahead of the theme switch.
  bool? _pendingDark;

  Future<void> _toggle() async {
    if (_pendingDark != null || ThemeRevealHost.isSwitching(context)) return;
    final toDark = !context.colors.isDark;
    AppHaptics.selection();
    setState(() => _pendingDark = toDark);
    if (!context.reduceMotion) await Future<void>.delayed(AppMotion.toggle);
    if (!mounted) return;
    await ThemeRevealHost.switchTheme(
      context,
      ref,
      toDark ? ThemeMode.dark : ThemeMode.light,
    );
    if (mounted) setState(() => _pendingDark = null);
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final reduce = context.reduceMotion;
    final dark = _pendingDark ?? colors.isDark;

    final icon = Icon(
      dark ? LucideIcons.moon : LucideIcons.sun,
      key: ValueKey(dark),
      size: AppSize.iconMd,
      color: colors.textPrimary,
    );

    return Semantics(
      button: true,
      toggled: dark,
      label: 'Dark mode',
      // The node's own tap action (excludeSemantics drops the InkWell's).
      onTap: _toggle,
      excludeSemantics: true,
      child: GlassRoundButton(
        onTap: _toggle,
        child: AnimatedSwitcher(
          duration: AppMotion.iconSwap,
          switchInCurve: AppMotion.easing,
          switchOutCurve: AppMotion.easing,
          transitionBuilder: (child, animation) {
            final fade = FadeTransition(opacity: animation, child: child);
            if (reduce) return fade;
            // better-ui icon cross-fade: scale 0.25 → 1, plus a quarter
            // turn so the sun "rolls" into the moon.
            return RotationTransition(
              turns: Tween(begin: -0.25, end: 0.0).animate(animation),
              child: ScaleTransition(
                scale: Tween(begin: 0.25, end: 1.0).animate(animation),
                child: fade,
              ),
            );
          },
          child: icon,
        ),
      ),
    );
  }
}
