import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'focus_ring.dart';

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

/// Bottom navigation (Design.md §7.6): white bar, thin top separator,
/// 2–5 destinations, always labelled. The selected item uses the primary
/// text colour and a heavier label, so it never relies on colour alone.
/// Tab switches are high-frequency, so there is no animation.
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

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: colors.surface,
        border: Border(top: BorderSide(color: colors.separator)),
      ),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 64,
          child: Row(
            children: [
              for (var i = 0; i < items.length; i++)
                Expanded(
                  child: _NavButton(
                    item: items[i],
                    selected: i == currentIndex,
                    position: 'Tab ${i + 1} of ${items.length}',
                    onTap: () => onSelected(i),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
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
      child: FocusRing(
        borderRadius: BorderRadius.circular(AppRadius.sm),
        builder: (context, onFocusChange) => InkWell(
          onTap: onTap,
          onFocusChange: onFocusChange,
          splashFactory: NoSplash.splashFactory,
          overlayColor: const WidgetStatePropertyAll(Colors.transparent),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Badge(
                isLabelVisible: hasBadge,
                backgroundColor: colors.dangerSolid,
                textColor: colors.onDanger,
                label: Text(badgeText),
                child: Icon(item.icon, size: AppSize.iconLg, color: color),
              ),
              const SizedBox(height: AppSpace.s1),
              Text(
                item.label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: context.type.caption.copyWith(
                  color: color,
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
