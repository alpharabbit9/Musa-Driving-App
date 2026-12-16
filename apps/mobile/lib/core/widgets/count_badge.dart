import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';

/// An unread count pinned to the top-right corner of [child] (an icon).
///
/// Motion (state indication, occasional): when the count goes from zero to
/// something it scales up from 0.25 and fades in, better-ui's contextual
/// cross-fade values (300ms, `cubic-bezier(0.2, 0, 0, 1)`), and it leaves
/// the same way. A changing number just swaps; it is not animated. Under
/// reduce motion only the opacity changes.
///
/// Decorative: the parent's semantics label carries the count.
class CountBadge extends StatefulWidget {
  const CountBadge({super.key, required this.count, required this.child});

  final int count;
  final Widget child;

  @override
  State<CountBadge> createState() => _CountBadgeState();
}

class _CountBadgeState extends State<CountBadge> {
  // Kept while the badge fades out, so it doesn't flash "0" on its way.
  late int _shown = widget.count;

  @override
  void didUpdateWidget(CountBadge oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.count > 0) _shown = widget.count;
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final visible = widget.count > 0;
    final text = _shown > 99 ? '99+' : '$_shown';
    final reduce = context.reduceMotion;

    final pill = Container(
      constraints: const BoxConstraints(minWidth: 16),
      height: 16,
      padding: const EdgeInsets.symmetric(horizontal: 4),
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: colors.dangerSolid,
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Text(
        text,
        maxLines: 1,
        style: context.type.caption.copyWith(
          color: colors.onDanger,
          fontWeight: FontWeight.w600,
          height: 1,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );

    return Stack(
      clipBehavior: Clip.none,
      children: [
        widget.child,
        Positioned(
          top: -6,
          // Starts just past the icon's centre line, like the system badge.
          left: AppSize.iconLg / 2 + 2,
          child: ExcludeSemantics(
            child: AnimatedOpacity(
              opacity: visible ? 1 : 0,
              duration: AppMotion.iconSwap,
              curve: AppMotion.easing,
              child: AnimatedScale(
                scale: visible || reduce ? 1 : 0.25,
                duration: reduce ? Duration.zero : AppMotion.iconSwap,
                curve: AppMotion.easing,
                // Grows out of the corner nearest the icon.
                alignment: Alignment.bottomLeft,
                child: pill,
              ),
            ),
          ),
        ),
      ],
    );
  }
}
