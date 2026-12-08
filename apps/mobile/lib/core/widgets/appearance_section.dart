import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/theme_controller.dart';
import '../theme/theme_reveal.dart';
import '../theme/tokens/app_tokens.dart';
import 'grouped_list.dart';

/// "Appearance" settings group (plan.md §2.6): Light, Dark or the phone's
/// own setting. The selected row shows a check mark and is announced as
/// selected, so the choice never relies on colour.
class AppearanceSection extends ConsumerWidget {
  const AppearanceSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final selected = ref.watch(themeControllerProvider);

    Widget option(
      ThemeMode mode,
      String title,
      IconData icon, {
      String? subtitle,
    }) {
      final isSelected = mode == selected;
      return ListRow(
        title: title,
        subtitle: subtitle,
        leadingIcon: icon,
        showChevron: false,
        selected: isSelected,
        trailing: isSelected
            ? Icon(
                LucideIcons.check,
                size: AppSize.iconMd,
                color: context.colors.textPrimary,
              )
            : const SizedBox(width: AppSize.iconMd),
        onTap: () => ThemeRevealHost.switchTheme(context, ref, mode),
      );
    }

    return GroupedSection(
      header: 'Appearance',
      children: [
        option(ThemeMode.light, 'Light', LucideIcons.sun),
        option(ThemeMode.dark, 'Dark', LucideIcons.moon),
        option(
          ThemeMode.system,
          'Use device setting',
          LucideIcons.smartphone,
          subtitle: 'Matches your phone’s light or dark mode',
        ),
      ],
    );
  }
}
