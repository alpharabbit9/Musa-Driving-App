import 'dart:math' as math;
import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';

import '../theme/app_colors.dart';
import '../theme/app_theme.dart';
import '../theme/haptics.dart';
import '../theme/tokens/app_tokens.dart';
import 'count_badge.dart';
import 'focus_ring.dart';
import 'pressable_scale.dart';

/// One destination in the bottom navigation.
@immutable
class AppNavItem {
  const AppNavItem({
    required this.label,
    required this.icon,
    this.badgeCount = 0,
  });

  final String label;
  final IconData icon;

  /// Unread count shown as a small badge (0 hides it).
  final int badgeCount;
}

/// Bottom navigation as a slim floating glass capsule (Design.md §16.3,
/// iOS-style): the page scrolls on underneath, blurred through a
/// translucent fill, with a hairline rim and a soft shadow lifting it off
/// the page. 2–5 destinations, always labelled.
///
/// The selected tab sits in a frosted-silver "lens" (a flat translucent
/// fill and a hairline rim, no gradient) that glides to the tapped tab on
/// a critically damped spring (spatial consistency: where did the
/// selection go?). That is the only motion; icons and labels change colour
/// instantly, and a selection haptic confirms the switch. Under reduce
/// motion the lens jumps. The selected tab also has primary-coloured,
/// heavier text, so selection never relies on the lens alone.
///
/// Place it with [AppBottomNav.floating], which also tells the page how
/// much room to leave below its content.
class AppBottomNav extends StatelessWidget {
  const AppBottomNav({
    super.key,
    required this.items,
    required this.currentIndex,
    required this.onSelected,
  }) : assert(items.length >= 2 && items.length <= 5, 'Use 2–5 destinations.');

  final List<AppNavItem> items;
  final int currentIndex;
  final ValueChanged<int> onSelected;

  /// Height of the capsule: slim, but every tab keeps a 48dp target.
  static const double barHeight = 60;

  /// Gap between the lens and the capsule's edge.
  static const double lensInset = 4;

  /// Widest the capsule gets (tablets): a phone-sized bar, centred.
  static const double maxWidth = 440;

  /// Distance from the bottom of the screen to the capsule: the system
  /// gesture area when there is one, else a small margin.
  static double bottomGap(BuildContext context) =>
      math.max(MediaQuery.paddingOf(context).bottom, AppSpace.s3);

  /// Room the page must leave under its content so the last item can
  /// scroll clear of the bar.
  static double reservedHeight(BuildContext context) =>
      bottomGap(context) + barHeight;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final radius = BorderRadius.circular(AppRadius.pill);

    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: maxWidth),
      child: DecoratedBox(
        // The shadow sits outside the clip, so it isn't cut off.
        decoration: BoxDecoration(
          borderRadius: radius,
          boxShadow: colors.floatingShadow,
        ),
        child: ClipRRect(
          borderRadius: radius,
          child: BackdropFilter(
            // The "glass": what scrolls beneath is blurred, not hidden.
            filter: ImageFilter.blur(sigmaX: 24, sigmaY: 24),
            child: CustomPaint(
              foregroundPainter: _GlassRimPainter(colors),
              child: DecoratedBox(
                decoration: BoxDecoration(color: colors.glassFill),
                child: DecoratedBox(
                  // A soft sheen across the upper half, as light would catch a
                  // curved glass surface (a gradient replaces a box's colour,
                  // so it is its own layer).
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.center,
                      colors: [
                        colors.glassSheen,
                        colors.glassSheen.withAlpha(0),
                      ],
                    ),
                  ),
                  child: SizedBox(
                    height: barHeight,
                    child: Padding(
                      padding: const EdgeInsets.all(lensInset),
                      child: Stack(
                        fit: StackFit.expand,
                        children: [
                          _Lens(index: currentIndex, count: items.length),
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              for (var i = 0; i < items.length; i++)
                                Expanded(
                                  child: _NavButton(
                                    item: items[i],
                                    selected: i == currentIndex,
                                    position: 'Tab ${i + 1} of ${items.length}',
                                    onTap: () {
                                      if (i != currentIndex) {
                                        AppHaptics.selection();
                                      }
                                      onSelected(i);
                                    },
                                  ),
                                ),
                            ],
                          ),
                        ],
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

/// The selection lens: one tab wide, moved with a transform only
/// ([AnimatedSlide] translates by its own width, so index n is offset n).
class _Lens extends StatelessWidget {
  const _Lens({required this.index, required this.count});

  final int index;
  final int count;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return Positioned.fill(
      child: Align(
        alignment: Alignment.centerLeft,
        child: FractionallySizedBox(
          widthFactor: 1 / count,
          heightFactor: 1,
          child: AnimatedSlide(
            offset: Offset(index.toDouble(), 0),
            duration: context.reduceMotion
                ? Duration.zero
                : AppMotion.springDuration,
            curve: AppMotion.spring,
            child: DecoratedBox(
              decoration: BoxDecoration(
                // Frosted silver: flat, no gradient.
                color: colors.glassLens,
                // Concentric with the capsule: both are pills.
                borderRadius: BorderRadius.circular(AppRadius.pill),
                border: Border.all(
                  color: colors.glassLensBorder,
                  width: AppStroke.hairline,
                ),
                // Pearl Glass: a 1px contact shadow seats the lens.
                boxShadow: colors.isDark
                    ? null
                    : const [
                        BoxShadow(
                          color: Color(0x14182034),
                          offset: Offset(0, 1),
                          blurRadius: 2,
                        ),
                      ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The 1px specular rim: bright where light hits the top edge, fading to a
/// faint line at the bottom. Drawn on top so it reads as the glass edge.
class _GlassRimPainter extends CustomPainter {
  _GlassRimPainter(this.colors);

  final AppColors colors;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = (Offset.zero & size).deflate(AppStroke.hairline / 2);
    final rrect = RRect.fromRectAndRadius(
      rect,
      Radius.circular(size.height / 2),
    );
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = AppStroke.hairline
      ..shader = LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [colors.glassRimTop, colors.glassRimBottom],
      ).createShader(rect);
    canvas.drawRRect(rrect, paint);
  }

  @override
  bool shouldRepaint(_GlassRimPainter oldDelegate) =>
      oldDelegate.colors != colors;
}

class _NavButton extends StatelessWidget {
  const _NavButton({
    required this.item,
    required this.selected,
    required this.position,
    required this.onTap,
  });

  final AppNavItem item;
  final bool selected;
  final String position;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final color = selected ? colors.textPrimary : colors.textSecondary;
    final hasBadge = item.badgeCount > 0;
    final badgeText = item.badgeCount > 99 ? '99+' : '${item.badgeCount}';

    return Semantics(
      button: true,
      selected: selected,
      label: [
        item.label,
        if (hasBadge) '$badgeText unread',
        position,
      ].join(', '),
      // excludeSemantics drops the InkWell's own tap action, so give the
      // screen-reader node its own (double-tap must work).
      onTap: onTap,
      excludeSemantics: true,
      child: PressableScale(
        child: FocusRing(
          borderRadius: BorderRadius.circular(AppRadius.pill),
          builder: (context, onFocusChange) => InkWell(
            onTap: onTap,
            onFocusChange: onFocusChange,
            customBorder: const StadiumBorder(),
            splashFactory: NoSplash.splashFactory,
            overlayColor: const WidgetStatePropertyAll(Colors.transparent),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                CountBadge(
                  count: item.badgeCount,
                  child: Icon(item.icon, size: AppSize.iconMd, color: color),
                ),
                const SizedBox(height: 2),
                Text(
                  item.label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  // Navigation label: 12 / Medium (600 when selected).
                  style: context.type.footnote.copyWith(
                    color: color,
                    height: 1.2,
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
