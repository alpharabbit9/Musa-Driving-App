import 'dart:async';

import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';

/// Search input (Design.md §7.4): white surface, the search icon and the
/// clear control aligned inside the field. [onChanged] fires after the
/// person pauses typing ([debounce]), and at once when cleared.
class AppSearchField extends StatefulWidget {
  const AppSearchField({
    super.key,
    required this.hint,
    required this.onChanged,
    this.semanticLabel = 'Search',
    this.debounce = const Duration(milliseconds: 350),
  });

  final String hint;
  final String semanticLabel;
  final ValueChanged<String> onChanged;
  final Duration debounce;

  @override
  State<AppSearchField> createState() => _AppSearchFieldState();
}

class _AppSearchFieldState extends State<AppSearchField> {
  final _controller = TextEditingController();
  Timer? _timer;

  @override
  void dispose() {
    _timer?.cancel();
    _controller.dispose();
    super.dispose();
  }

  void _changed(String value) {
    setState(() {}); // shows or hides the clear button
    _timer?.cancel();
    _timer = Timer(widget.debounce, () => widget.onChanged(value.trim()));
  }

  void _clear() {
    _timer?.cancel();
    _controller.clear();
    setState(() {});
    widget.onChanged('');
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    OutlineInputBorder border(Color color, [double width = 1]) =>
        OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          borderSide: BorderSide(color: color, width: width),
        );

    return Semantics(
      textField: true,
      label: widget.semanticLabel,
      child: TextField(
        controller: _controller,
        onChanged: _changed,
        textInputAction: TextInputAction.search,
        style: type.body,
        decoration: InputDecoration(
          hintText: widget.hint,
          hintStyle: type.body.copyWith(color: colors.textSecondary),
          filled: true,
          fillColor: colors.surface,
          contentPadding: const EdgeInsets.symmetric(
            horizontal: AppSpace.s4,
            vertical: AppSpace.s3 + 2,
          ),
          prefixIcon: ExcludeSemantics(
            child: Icon(
              LucideIcons.search,
              size: AppSize.iconSm,
              color: colors.textSecondary,
            ),
          ),
          suffixIcon: _controller.text.isEmpty
              ? null
              : IconButton(
                  tooltip: 'Clear search',
                  onPressed: _clear,
                  icon: Icon(
                    LucideIcons.x,
                    size: AppSize.iconSm,
                    color: colors.textSecondary,
                  ),
                ),
          enabledBorder: border(colors.borderStrong),
          focusedBorder: border(colors.textPrimary, 2),
        ),
      ),
    );
  }
}
