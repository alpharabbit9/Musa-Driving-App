import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'focus_ring.dart';
import '../theme/haptics.dart';

/// One choice in a [FilterChips] row.
@immutable
class FilterOption<T> {
  const FilterOption(this.value, this.label);
  final T value;
  final String label;
}

/// A single-choice row of pill filters that scrolls sideways. The selected
/// pill is black with a check mark, so the choice never relies on colour
/// alone, and it is announced as selected. Each pill keeps a 48dp touch
/// height around a 36dp visual pill.
class FilterChips<T> extends StatelessWidget {
  const FilterChips({
    super.key,
    required this.options,
    required this.selected,
    required this.onSelected,
    this.label,
  });

  final List<FilterOption<T>> options;
  final T selected;
  final ValueChanged<T> onSelected;

  /// Read before the options by screen readers, e.g. "Role".
  final String? label;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: label,
      container: label != null,
      explicitChildNodes: true,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        clipBehavior: Clip.none,
        child: Row(
          children: [
            for (final option in options)
              Padding(
                padding: const EdgeInsets.only(right: AppSpace.s2),
                child: _Pill(
                  label: option.label,
                  selected: option.value == selected,
                  onTap: () {
                    if (option.value != selected) AppHaptics.selection();
                    onSelected(option.value);
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final fg = selected ? colors.onPrimary : colors.textPrimary;
    final radius = BorderRadius.circular(AppRadius.pill);

    return Semantics(
      button: true,
      selected: selected,
      inMutuallyExclusiveGroup: true,
      label: label,
      onTap: onTap,
      excludeSemantics: true,
      // Taps just above or below the 36dp pill still count (48dp target).
      child: GestureDetector(
        behavior: HitTestBehavior.translucent,
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: AppSize.minTouch),
          child: Center(
            widthFactor: 1,
            heightFactor: 1,
            child: FocusRing(
              borderRadius: radius,
              builder: (context, onFocusChange) => Material(
                color: selected ? colors.primary : colors.surface,
                shape: RoundedRectangleBorder(
                  borderRadius: radius,
                  side: selected
                      ? BorderSide.none
                      : BorderSide(color: colors.border),
                ),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: onTap,
                  onFocusChange: onFocusChange,
                  splashFactory: NoSplash.splashFactory,
                  overlayColor: WidgetStateProperty.resolveWith(
                    (states) => states.contains(WidgetState.pressed)
                        ? colors.textPrimary.withValues(alpha: 0.06)
                        : Colors.transparent,
                  ),
                  child: AnimatedContainer(
                    duration: context.reduceMotion
                        ? Duration.zero
                        : AppMotion.standard,
                    curve: AppMotion.easing,
                    constraints: const BoxConstraints(minHeight: 36),
                    padding: EdgeInsets.only(
                      left: selected ? AppSpace.s3 - 2 : AppSpace.s4,
                      right: AppSpace.s4,
                    ),
                    alignment: Alignment.center,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (selected) ...[
                          Icon(LucideIcons.check, size: 16, color: fg),
                          const SizedBox(width: AppSpace.s1 + 2),
                        ],
                        Text(
                          label,
                          style: context.type.subheadline.copyWith(
                            color: fg,
                            fontWeight: FontWeight.w500,
                          ),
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
    );
  }
}
