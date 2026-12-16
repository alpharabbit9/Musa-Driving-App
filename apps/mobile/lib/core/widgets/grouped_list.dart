import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'focus_ring.dart';
import 'glass.dart';
import 'status_pill.dart';

/// A group of related rows in one glass container, iOS inset-grouped style
/// (Design.md §7.3 and §16): "Do not put every row in a separate floating
/// card." Thin dividers inset from both edges separate the rows.
class GroupedSection extends StatelessWidget {
  const GroupedSection({
    super.key,
    required this.children,
    this.header,
    this.footer,
  });

  final List<Widget> children;

  /// Sentence-case label above the group.
  final String? header;

  /// Optional explanation below the group.
  final String? footer;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;

    final rows = <Widget>[];
    for (var i = 0; i < children.length; i++) {
      rows.add(children[i]);
      if (i < children.length - 1) {
        // Divider inset to where the row text starts.
        rows.add(
          Divider(
            color: colors.separator,
            indent: AppSpace.s4,
            endIndent: AppSpace.s4,
          ),
        );
      }
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (header != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.s4,
              0,
              AppSpace.s4,
              AppSpace.s2,
            ),
            child: Semantics(
              header: true,
              child: Text(
                header!,
                style: type.subheadline.copyWith(
                  color: colors.textSecondary,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ),
          ),
        GlassSurface(
          child: ClipRRect(
            borderRadius: BorderRadius.circular(AppRadius.card),
            child: Material(
              type: MaterialType.transparency,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: AppSpace.s1),
                child: Column(mainAxisSize: MainAxisSize.min, children: rows),
              ),
            ),
          ),
        ),
        if (footer != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.s4,
              AppSpace.s2,
              AppSpace.s4,
              0,
            ),
            child: Text(
              footer!,
              style: type.footnote.copyWith(color: colors.textSecondary),
            ),
          ),
      ],
    );
  }
}

/// A settings/navigation row (Design.md §7.3): optional leading icon, label,
/// supporting text, trailing value or control, and a chevron when it opens
/// another screen. Minimum height 56 (touch target ≥ 48).
class ListRow extends StatelessWidget {
  const ListRow({
    super.key,
    required this.title,
    this.subtitle,
    this.leadingIcon,
    this.leading,
    this.leadingColor,
    this.value,
    this.trailing,
    this.onTap,
    this.showChevron,
    this.destructive = false,
    this.selected,
  });

  final String title;
  final String? subtitle;
  final IconData? leadingIcon;

  /// In place of [leadingIcon], e.g. a [PersonAvatar] on a row about a person.
  final Widget? leading;

  /// Icon colour override (e.g. semantic colour). Defaults to text primary.
  final Color? leadingColor;

  /// Short trailing text, e.g. "English (UK)".
  final String? value;

  /// Trailing control, e.g. a switch. Takes precedence over [value].
  final Widget? trailing;
  final VoidCallback? onTap;

  /// Defaults to true when [onTap] is set and there's no [trailing] control.
  final bool? showChevron;

  /// Destructive rows ("Sign out") use danger text plus a clear label.
  final bool destructive;

  /// For single-choice lists (e.g. Appearance): announced as selected /
  /// not selected. Pair it with a visible check mark.
  final bool? selected;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final titleColor = destructive ? colors.dangerText : colors.textPrimary;
    final chevron = showChevron ?? (onTap != null && trailing == null);
    final valueStyle = type.callout.copyWith(
      color: colors.textSecondary,
      fontFeatures: const [FontFeature.tabularFigures()],
    );

    // Title and value share the row in proportion to the width each needs.
    // When both fit, the title keeps its full line and the value sits flush
    // at the trailing edge; when they don't, both wrap instead of one
    // pushing the other off the row. (No LayoutBuilder: rows also appear
    // inside dialogs, which measure intrinsic sizes.)
    var titleFlex = 1;
    var valueFlex = 0;
    if (trailing == null && value != null) {
      final scaler = MediaQuery.textScalerOf(context);
      double width(String text, TextStyle style) {
        final painter = TextPainter(
          text: TextSpan(text: text, style: style),
          textDirection: Directionality.of(context),
          textScaler: scaler,
          maxLines: 1,
        )..layout();
        final w = painter.width;
        painter.dispose();
        return w;
      }

      final titleWidth = [
        width(title, type.body.copyWith(fontWeight: FontWeight.w500)),
        if (subtitle != null) width(subtitle!, type.subheadline),
      ].reduce((a, b) => a > b ? a : b);
      titleFlex = titleWidth.ceil().clamp(1, 100000);
      // The value's share includes the gap in front of it.
      valueFlex = (width(value!, valueStyle) + AppSpace.s3).ceil().clamp(
        1,
        100000,
      );
    }

    // At large text sizes a status moves under the text, where it fits.
    final stackStatus =
        trailing is StatusPill &&
        MediaQuery.textScalerOf(context).scale(1) > 1.3;

    final row = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 56),
      child: Padding(
        padding: EdgeInsets.symmetric(
          horizontal: AppSpace.s4,
          vertical: leadingIcon != null || leading != null
              ? AppSpace.s2
              : AppSpace.s3,
        ),
        child: Row(
          children: [
            if (leading != null) ...[
              leading!,
              const SizedBox(width: AppSpace.s4),
            ] else if (leadingIcon != null) ...[
              GlassIconTile(
                icon: leadingIcon!,
                color: destructive
                    ? colors.dangerText
                    : (leadingColor ?? colors.textPrimary),
              ),
              const SizedBox(width: AppSpace.s4),
            ],
            Expanded(
              flex: titleFlex,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    title,
                    style: type.body.copyWith(
                      color: titleColor,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  if (subtitle != null) ...[
                    const SizedBox(height: 2),
                    Text(
                      subtitle!,
                      style: type.subheadline.copyWith(
                        color: colors.textSecondary,
                      ),
                    ),
                  ],
                  if (stackStatus) ...[
                    const SizedBox(height: AppSpace.s2),
                    trailing!,
                  ],
                ],
              ),
            ),
            if (stackStatus)
              const SizedBox.shrink()
            else if (trailing != null)
              Padding(
                padding: const EdgeInsets.only(left: AppSpace.s3),
                child: trailing,
              )
            else if (value != null)
              // Right-aligned in its share of the row (see the flex above).
              Expanded(
                flex: valueFlex,
                child: Padding(
                  padding: const EdgeInsets.only(left: AppSpace.s3),
                  child: Text(
                    value!,
                    textAlign: TextAlign.end,
                    style: valueStyle,
                  ),
                ),
              ),
            if (chevron) ...[
              const SizedBox(width: AppSpace.s2),
              ExcludeSemantics(
                child: Icon(
                  LucideIcons.chevronRight,
                  size: AppSize.iconSm,
                  color: colors.textSecondary,
                ),
              ),
            ],
          ],
        ),
      ),
    );

    final content = selected == null
        ? row
        : Semantics(
            selected: selected,
            inMutuallyExclusiveGroup: true,
            child: row,
          );

    if (onTap == null) return MergeSemantics(child: content);

    // High-frequency control: instant background feedback, no motion.
    return MergeSemantics(
      child: FocusRing(
        builder: (context, onFocusChange) => Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: onTap,
            onFocusChange: onFocusChange,
            splashFactory: NoSplash.splashFactory,
            overlayColor: WidgetStateProperty.resolveWith(
              (states) => states.contains(WidgetState.pressed)
                  ? colors.textPrimary.withValues(alpha: 0.05)
                  : Colors.transparent,
            ),
            child: Semantics(button: true, child: content),
          ),
        ),
      ),
    );
  }
}
