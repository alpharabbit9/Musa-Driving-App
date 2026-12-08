import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/theme_reveal.dart';
import '../theme/tokens/app_tokens.dart';
import 'focus_ring.dart';

/// Compact light/dark switch for dashboard top bars (plan.md §2.6).
///
/// On tap the thumb slides and the sun turns into the moon (or back) first,
/// so the tap is answered at once; then the screen-wide circular reveal
/// plays. Taps are ignored while a switch is in progress. Under reduce
/// motion the thumb jumps and the icon only cross-fades.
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

    const trackWidth = 56.0;
    const trackHeight = 32.0;
    const thumb = 26.0;

    final icon = Icon(
      dark ? LucideIcons.moon : LucideIcons.sun,
      key: ValueKey(dark),
      size: 16,
      color: colors.textPrimary,
    );

    return Semantics(
      button: true,
      toggled: dark,
      label: 'Dark mode',
      // The node's own tap action (excludeSemantics drops InkResponse's).
      onTap: _toggle,
      excludeSemantics: true,
      child: FocusRing(
        borderRadius: BorderRadius.circular(AppRadius.pill),
        builder: (context, onFocusChange) => InkResponse(
          onTap: _toggle,
          onFocusChange: onFocusChange,
          radius: 28,
          splashFactory: NoSplash.splashFactory,
          highlightColor: Colors.transparent,
          child: ConstrainedBox(
            // 48dp touch target around the smaller visual track.
            constraints: const BoxConstraints(
              minWidth: AppSize.minTouch,
              minHeight: AppSize.minTouch,
            ),
            child: Center(
              widthFactor: 1,
              child: Container(
                width: trackWidth,
                height: trackHeight,
                // 1px border + 2px gap around the 26px thumb = 32px track.
                padding: const EdgeInsets.all((trackHeight - thumb) / 2 - 1),
                decoration: BoxDecoration(
                  color: colors.surfaceTertiary,
                  borderRadius: BorderRadius.circular(AppRadius.pill),
                  // WCAG 1.4.11: the control's edge needs 3:1 on the app bar.
                  border: Border.all(color: colors.borderStrong),
                ),
                child: AnimatedAlign(
                  alignment: dark
                      ? Alignment.centerRight
                      : Alignment.centerLeft,
                  duration: reduce ? Duration.zero : AppMotion.toggle,
                  curve: AppMotion.easeOutStrong,
                  child: SizedBox.square(
                    dimension: thumb,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: colors.surface,
                        shape: BoxShape.circle,
                        boxShadow: colors.cardShadow,
                      ),
                      child: Center(
                        child: AnimatedSwitcher(
                          duration: AppMotion.iconSwap,
                          switchInCurve: AppMotion.easing,
                          switchOutCurve: AppMotion.easing,
                          transitionBuilder: (child, animation) {
                            final fade = FadeTransition(
                              opacity: animation,
                              child: child,
                            );
                            if (reduce) return fade;
                            // better-ui icon cross-fade: scale 0.25 → 1,
                            // plus a quarter turn so the sun "rolls" into the moon.
                            return RotationTransition(
                              turns: Tween(
                                begin: -0.25,
                                end: 0.0,
                              ).animate(animation),
                              child: ScaleTransition(
                                scale: Tween(
                                  begin: 0.25,
                                  end: 1.0,
                                ).animate(animation),
                                child: fade,
                              ),
                            );
                          },
                          child: icon,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
