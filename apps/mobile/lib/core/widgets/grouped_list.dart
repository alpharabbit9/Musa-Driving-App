import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'focus_ring.dart';

/// A group of related rows in one white container (Design.md §7.3):
/// "Use grouped white containers for related settings. Do not put every row
/// in a separate floating card."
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
          Padding(
            padding: const EdgeInsets.only(left: AppSpace.s4),
            child: Divider(color: colors.separator),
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
        ClipRRect(
          borderRadius: BorderRadius.circular(AppRadius.lg),
          child: ColoredBox(
            color: colors.surface,
            child: Column(mainAxisSize: MainAxisSize.min, children: rows),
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

    final row = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 56),
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpace.s4,
          vertical: AppSpace.s3,
        ),
        child: Row(
          children: [
            if (leadingIcon != null) ...[
              ExcludeSemantics(
                child: Icon(
                  leadingIcon,
                  size: AppSize.iconMd,
                  color: destructive
                      ? colors.dangerText
                      : (leadingColor ?? colors.textPrimary),
                ),
              ),
              const SizedBox(width: AppSpace.s3),
            ],
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(title, style: type.body.copyWith(color: titleColor)),
                  if (subtitle != null) ...[
                    const SizedBox(height: 2),
                    Text(
                      subtitle!,
                      style: type.subheadline.copyWith(
                        color: colors.textSecondary,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            if (trailing != null)
              Padding(
                padding: const EdgeInsets.only(left: AppSpace.s3),
                child: trailing,
              )
            else if (value != null)
              // Shares the width with the title at large text sizes and
              // wraps instead of pushing past the edge.
              Flexible(
                child: Padding(
                  padding: const EdgeInsets.only(left: AppSpace.s3),
                  child: Text(
                    value!,
                    textAlign: TextAlign.end,
                    style: type.callout.copyWith(color: colors.textSecondary),
                  ),
                ),
              ),
            if (chevron) ...[
              const SizedBox(width: AppSpace.s2),
              ExcludeSemantics(
                child: Icon(
                  LucideIcons.chevronRight,
                  size: AppSize.iconSm,
                  color: colors.textTertiary,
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
                  ? colors.surfaceSecondary
                  : Colors.transparent,
            ),
            child: Semantics(button: true, child: content),
          ),
        ),
      ),
    );
  }
}
