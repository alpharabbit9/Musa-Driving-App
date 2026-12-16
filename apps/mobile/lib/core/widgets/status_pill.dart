import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';

/// Meaning of a status. Maps to the semantic colours only (Design.md §3.3).
enum StatusTone { neutral, success, info, warning, danger }

/// Compact status label, e.g. "Live", "Pending approval", "Cancelled".
///
/// Colour is never the only signal: the pill always carries a text label,
/// plus an icon or a dot. Text uses the darker `*Text` colours so it reaches
/// 4.5:1 on the soft background.
class StatusPill extends StatelessWidget {
  const StatusPill({
    super.key,
    required this.label,
    this.tone = StatusTone.neutral,
    this.icon,
  });

  final String label;
  final StatusTone tone;

  /// Optional Lucide icon. Without one, a small dot is shown.
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final (Color fg, Color bg, Color dot) = switch (tone) {
      StatusTone.neutral => (
        colors.textSecondary,
        colors.surfaceSecondary,
        colors.textSecondary,
      ),
      StatusTone.success => (
        colors.successText,
        colors.successBg,
        colors.success,
      ),
      StatusTone.info => (colors.infoText, colors.infoBg, colors.info),
      StatusTone.warning => (
        colors.warningText,
        colors.warningBg,
        colors.warning,
      ),
      StatusTone.danger => (colors.dangerText, colors.dangerBg, colors.danger),
    };

    return Semantics(
      label: 'Status: $label',
      excludeSemantics: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(AppRadius.pill),
          // Grey on the pearl page needs the cards' silver rim to show.
          border: tone == StatusTone.neutral
              ? Border.all(color: colors.cardBorder, width: AppStroke.hairline)
              : null,
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: AppSpace.s3 - 2,
            vertical: AppSpace.s1,
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (icon != null)
                Icon(icon, size: 14, color: fg)
              else
                SizedBox.square(
                  dimension: 6,
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: dot,
                      shape: BoxShape.circle,
                    ),
                  ),
                ),
              const SizedBox(width: AppSpace.s1 + 2),
              // Shrinks with an ellipsis at very large text sizes; screen
              // readers still get the full label from Semantics above.
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: context.type.footnote.copyWith(
                    color: fg,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
