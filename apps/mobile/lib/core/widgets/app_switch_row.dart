import 'package:flutter/material.dart';

import 'grouped_list.dart';
import '../theme/haptics.dart';

/// A settings row with a switch (Design.md §7.5). The whole row toggles, so
/// the touch target is the row, not just the small switch. Screen readers
/// hear the title, subtitle and on/off state as one control.
class AppSwitchRow extends StatelessWidget {
  const AppSwitchRow({
    super.key,
    required this.title,
    required this.value,
    required this.onChanged,
    this.subtitle,
    this.leadingIcon,
  });

  final String title;
  final String? subtitle;
  final IconData? leadingIcon;
  final bool value;

  /// `null` disables the row.
  final ValueChanged<bool>? onChanged;

  void _flip(bool next) {
    AppHaptics.toggle();
    onChanged!(next);
  }

  @override
  Widget build(BuildContext context) {
    final enabled = onChanged != null;
    return Semantics(
      toggled: value,
      enabled: enabled,
      child: Opacity(
        opacity: enabled ? 1 : 0.5,
        child: ListRow(
          title: title,
          subtitle: subtitle,
          leadingIcon: leadingIcon,
          showChevron: false,
          onTap: enabled ? () => _flip(!value) : null,
          trailing: ExcludeSemantics(
            child: Switch(value: value, onChanged: enabled ? _flip : null),
          ),
        ),
      ),
    );
  }
}
