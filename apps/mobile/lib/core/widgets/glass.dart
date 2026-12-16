import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'focus_ring.dart';
import 'pressable_scale.dart';

/// The Musa Platinum UI glass surface (Design.md §16): a translucent
/// gradient fill over a lightly blurred backdrop, a 1px rim, 24px corners
/// and, in light mode only, one soft shadow.
///
/// Kept restrained on purpose: matte fills, a thin rim, no sheen.
class GlassSurface extends StatelessWidget {
  const GlassSurface({
    super.key,
    required this.child,
    this.radius = AppRadius.card,
    this.shadow = true,
  });

  final Widget child;
  final double radius;

  /// The light theme's soft shadow. Off for surfaces nested in a card.
  final bool shadow;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final borderRadius = BorderRadius.circular(radius);
    return DecoratedBox(
      // Outside the clip, so the shadow isn't cut off.
      decoration: BoxDecoration(
        borderRadius: borderRadius,
        boxShadow: shadow ? colors.cardShadow : null,
      ),
      child: ClipRRect(
        borderRadius: borderRadius,
        child: BackdropFilter.grouped(
          filter: ImageFilter.blur(
            sigmaX: colors.cardBlur,
            sigmaY: colors.cardBlur,
          ),
          child: DecoratedBox(
            decoration: BoxDecoration(
              borderRadius: borderRadius,
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [colors.cardFill, colors.cardFillEnd],
              ),
              border: Border.all(
                color: colors.cardBorder,
                width: AppStroke.hairline,
              ),
            ),
            child: child,
          ),
        ),
      ),
    );
  }
}

/// A squircle icon container: soft silver gradient, inner highlight rim,
/// monochrome outline icon (Design.md §16, "glass icon containers").
class GlassIconTile extends StatelessWidget {
  const GlassIconTile({
    super.key,
    required this.icon,
    this.size = AppSize.tile,
    this.color,
  });

  final IconData icon;
  final double size;

  /// Icon colour override (semantic rows); defaults to primary text.
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return ExcludeSemantics(
      child: SizedBox.square(
        dimension: size,
        child: DecoratedBox(
          decoration: ShapeDecoration(
            shape: RoundedSuperellipseBorder(
              borderRadius: BorderRadius.circular(
                size >= AppSize.tileLg ? AppRadius.tile + 2 : AppRadius.tile,
              ),
              side: BorderSide(
                color: colors.iconTileBorder,
                width: AppStroke.hairline,
              ),
            ),
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [colors.iconTileTop, colors.iconTileBottom],
            ),
            shadows: colors.iconTileShadow,
          ),
          child: Icon(
            icon,
            size: size >= AppSize.tileLg ? AppSize.iconLg + 2 : AppSize.iconMd,
            color: color ?? colors.textPrimary,
          ),
        ),
      ),
    );
  }
}

/// A round glass button for dashboard top bars (notifications, theme):
/// 44px visual inside a 48dp touch target.
class GlassRoundButton extends StatelessWidget {
  const GlassRoundButton({super.key, required this.child, required this.onTap});

  final Widget child;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return SizedBox.square(
      dimension: AppSize.minTouch,
      child: Center(
        child: PressableScale(
          child: FocusRing(
            borderRadius: BorderRadius.circular(AppRadius.pill),
            builder: (context, onFocusChange) => DecoratedBox(
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                boxShadow: colors.iconTileShadow,
              ),
              child: ClipOval(
                child: Material(
                  color: Colors.transparent,
                  child: Ink(
                    width: AppSize.roundButton,
                    height: AppSize.roundButton,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [colors.cardFill, colors.cardFillEnd],
                      ),
                      border: Border.all(
                        color: colors.cardBorder,
                        width: AppStroke.hairline,
                      ),
                    ),
                    child: InkWell(
                      onTap: onTap,
                      onFocusChange: onFocusChange,
                      customBorder: const CircleBorder(),
                      splashFactory: NoSplash.splashFactory,
                      overlayColor: WidgetStateProperty.resolveWith(
                        (states) => states.contains(WidgetState.pressed)
                            ? colors.textPrimary.withValues(alpha: 0.06)
                            : Colors.transparent,
                      ),
                      child: Center(child: child),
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

/// A dashboard section heading ("Coming up"): 20/600, primary text.
class SectionHeader extends StatelessWidget {
  const SectionHeader(this.title, {super.key});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppSpace.s1,
        0,
        AppSpace.s1,
        AppSpace.s3,
      ),
      child: Semantics(
        header: true,
        child: Text(title, style: context.type.section),
      ),
    );
  }
}

/// One item as its own frosted card: icon tile, title, up to two lines of
/// detail, chevron. For short dashboard lists ("Coming up", groups).
class GlassRowCard extends StatelessWidget {
  const GlassRowCard({
    super.key,
    required this.icon,
    required this.title,
    required this.onTap,
    this.lines = const [],
    this.trailing,
    this.iconColor,
    this.semanticLabel,
  });

  final IconData icon;
  final String title;
  final List<String> lines;
  final VoidCallback onTap;

  /// Shown before the chevron, e.g. a status pill.
  final Widget? trailing;
  final Color? iconColor;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    return GlassTapCard(
      onTap: onTap,
      semanticLabel: semanticLabel ?? [title, ...lines].join(', '),
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpace.s4,
        vertical: AppSpace.s4,
      ),
      child: ExcludeSemantics(
        child: Row(
          children: [
            GlassIconTile(icon: icon, color: iconColor),
            const SizedBox(width: AppSpace.s4),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    title,
                    style: type.body.copyWith(fontWeight: FontWeight.w500),
                  ),
                  for (final line in lines) ...[
                    const SizedBox(height: 2),
                    Text(
                      line,
                      style: type.subheadline.copyWith(
                        fontSize: 13,
                        color: colors.textSecondary,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ],
              ),
            ),
            if (trailing != null) ...[
              const SizedBox(width: AppSpace.s2),
              trailing!,
            ],
            const SizedBox(width: AppSpace.s2),
            Icon(
              LucideIcons.chevronRight,
              size: AppSize.iconMd,
              color: colors.textSecondary,
            ),
          ],
        ),
      ),
    );
  }
}

/// A whole-card action on the glass surface, with press feedback.
class GlassTapCard extends StatelessWidget {
  const GlassTapCard({
    super.key,
    required this.child,
    required this.onTap,
    required this.semanticLabel,
    this.padding = const EdgeInsets.all(AppSpace.s5),
  });

  final Widget child;
  final VoidCallback onTap;
  final String semanticLabel;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final radius = BorderRadius.circular(AppRadius.card);
    return PressableScale(
      child: Semantics(
        button: true,
        container: true,
        label: semanticLabel,
        child: GlassSurface(
          child: Material(
            color: Colors.transparent,
            child: FocusRing(
              borderRadius: radius,
              builder: (context, onFocusChange) => InkWell(
                onTap: onTap,
                onFocusChange: onFocusChange,
                borderRadius: radius,
                splashFactory: NoSplash.splashFactory,
                overlayColor: WidgetStateProperty.resolveWith(
                  (states) => states.contains(WidgetState.pressed)
                      ? colors.textPrimary.withValues(alpha: 0.04)
                      : Colors.transparent,
                ),
                child: Padding(padding: padding, child: child),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The featured, image-backed card at the top of each dashboard: a photo
/// on the right, washed out behind the text on the left (dark in Obsidian,
/// pearl in Pearl Glass), a squircle icon, a large title, one meta line
/// and a round glass chevron.
class HeroCard extends StatelessWidget {
  const HeroCard({
    super.key,
    required this.icon,
    required this.title,
    required this.semanticLabel,
    this.onTap,
    this.metaIcon,
    this.meta,
    this.caption,
    this.image,
  });

  /// Close-up of a road's dashed lane markings (tool/make_hero_road.py):
  /// dusk for Obsidian Glass, pale daylight asphalt for Pearl Glass.
  static const heroRoadImage = 'assets/images/hero_road.webp';
  static const heroRoadDayImage = 'assets/images/hero_road_day.webp';

  final IconData icon;
  final String title;
  final IconData? metaIcon;
  final String? meta;

  /// Under the meta line, past its icon.
  final String? caption;
  final VoidCallback? onTap;
  final String semanticLabel;

  /// Defaults to the road photo for the current theme.
  final ImageProvider? image;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final radius = BorderRadius.circular(AppRadius.card);

    final content = Padding(
      padding: const EdgeInsets.all(AppSpace.s5),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              GlassIconTile(icon: icon, size: AppSize.tileLg),
              const SizedBox(width: AppSpace.s4),
              Expanded(
                child: Padding(
                  // Room for the image to show on the right.
                  padding: const EdgeInsets.only(right: AppSpace.s8),
                  child: Text(
                    title,
                    style: type.title.copyWith(color: colors.heroText),
                  ),
                ),
              ),
            ],
          ),
          if (meta != null) ...[
            const SizedBox(height: AppSpace.s4),
            Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Icon(
                            metaIcon ?? LucideIcons.calendar,
                            size: AppSize.iconMd,
                            color: colors.heroText,
                          ),
                          const SizedBox(width: AppSpace.s3),
                          Flexible(
                            child: Text(
                              meta!,
                              style: type.callout.copyWith(
                                color: colors.heroText,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                      if (caption != null) ...[
                        const SizedBox(height: AppSpace.s1),
                        Padding(
                          padding: const EdgeInsets.only(
                            left: AppSize.iconMd + AppSpace.s3,
                          ),
                          child: Text(
                            caption!,
                            style: type.subheadline.copyWith(
                              color: colors.heroTextSecondary,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                if (onTap != null) ...[
                  const SizedBox(width: AppSpace.s3),
                  const _HeroChevron(),
                ],
              ],
            ),
          ] else if (onTap != null)
            const Align(
              alignment: Alignment.centerRight,
              child: _HeroChevron(),
            ),
        ],
      ),
    );

    final card = DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: radius,
        boxShadow: colors.cardShadow,
      ),
      child: ClipRRect(
        borderRadius: radius,
        child: Stack(
          children: [
            Positioned.fill(child: ColoredBox(color: colors.surface)),
            // The photo fills the card's right side, under the wash.
            Positioned.fill(
              child: Image(
                image:
                    image ??
                    AssetImage(
                      colors.isDark ? heroRoadImage : heroRoadDayImage,
                    ),
                fit: BoxFit.cover,
                alignment: Alignment.centerRight,
                excludeFromSemantics: true,
                gaplessPlayback: true,
              ),
            ),
            Positioned.fill(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.centerLeft,
                    end: Alignment.centerRight,
                    colors: colors.heroScrim,
                    stops: const [0, 0.5, 0.92],
                  ),
                ),
              ),
            ),
            Material(
              type: MaterialType.transparency,
              child: onTap == null
                  ? content
                  : FocusRing(
                      borderRadius: radius,
                      builder: (context, onFocusChange) => InkWell(
                        onTap: onTap,
                        onFocusChange: onFocusChange,
                        borderRadius: radius,
                        splashFactory: NoSplash.splashFactory,
                        overlayColor: WidgetStateProperty.resolveWith(
                          (states) => states.contains(WidgetState.pressed)
                              ? colors.textPrimary.withValues(alpha: 0.05)
                              : Colors.transparent,
                        ),
                        child: content,
                      ),
                    ),
            ),
            // Silver rim and the 10% image outline (better-ui), on top.
            Positioned.fill(
              child: IgnorePointer(
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    borderRadius: radius,
                    border: Border.all(
                      color: colors.cardBorder,
                      width: AppStroke.hairline,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );

    final labelled = Semantics(
      button: onTap != null,
      container: true,
      label: semanticLabel,
      excludeSemantics: true,
      onTap: onTap,
      child: card,
    );
    return onTap == null ? labelled : PressableScale(child: labelled);
  }
}

class _HeroChevron extends StatelessWidget {
  const _HeroChevron();

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return SizedBox.square(
      dimension: 36,
      child: DecoratedBox(
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: colors.isDark
              ? Colors.white.withValues(alpha: 0.14)
              : Colors.white.withValues(alpha: 0.72),
          border: Border.all(
            color: colors.isDark
                ? Colors.white.withValues(alpha: 0.22)
                : colors.cardBorder,
            width: AppStroke.hairline,
          ),
        ),
        child: Icon(
          LucideIcons.chevronRight,
          size: AppSize.iconSm,
          color: colors.heroText,
        ),
      ),
    );
  }
}
