import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';

/// Text input (Design.md §7.4): visible label outside the field, white
/// surface, a 3:1 boundary, and an inline error below the field that pairs
/// colour with an icon and text, so it never relies on colour alone.
class AppTextField extends StatelessWidget {
  const AppTextField({
    super.key,
    required this.label,
    this.controller,
    this.hint,
    this.helper,
    this.error,
    this.prefix,
    this.keyboardType,
    this.textInputAction,
    this.inputFormatters,
    this.autofillHints,
    this.enabled = true,
    this.autofocus = false,
    this.obscureText = false,
    this.maxLength,
    this.minLines,
    this.maxLines = 1,
    this.onChanged,
    this.onSubmitted,
  });

  final String label;
  final TextEditingController? controller;

  /// Placeholder describing the expected input. Never a replacement for [label].
  final String? hint;
  final String? helper;

  /// Inline error for this field. Set after the user leaves the field or
  /// submits, not on the first keystroke.
  final String? error;

  /// Fixed prefix, e.g. a country code.
  final Widget? prefix;
  final TextInputType? keyboardType;
  final TextInputAction? textInputAction;
  final List<TextInputFormatter>? inputFormatters;
  final Iterable<String>? autofillHints;
  final bool enabled;
  final bool autofocus;
  final bool obscureText;
  final int? maxLength;

  /// For longer text, e.g. a message: grows from [minLines] to [maxLines].
  final int? minLines;
  final int? maxLines;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final hasError = error != null && error!.isNotEmpty;

    OutlineInputBorder border(Color color, [double width = 1]) =>
        OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          borderSide: BorderSide(color: color, width: width),
        );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        // Label, helper and error sit at the field's text inset, the same
        // inset as grouped-section headers, so a form's left edge is one line.
        Padding(
          padding: const EdgeInsets.fromLTRB(
            AppSpace.s4,
            0,
            AppSpace.s4,
            AppSpace.s2,
          ),
          child: Text(
            label,
            style: type.subheadline.copyWith(
              color: enabled ? colors.textPrimary : colors.textSecondary,
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
        TextField(
          controller: controller,
          enabled: enabled,
          autofocus: autofocus,
          obscureText: obscureText,
          keyboardType: keyboardType,
          textInputAction: textInputAction,
          inputFormatters: inputFormatters,
          autofillHints: autofillHints,
          maxLength: maxLength,
          minLines: minLines,
          maxLines: maxLines,
          onChanged: onChanged,
          onSubmitted: onSubmitted,
          style: type.body,
          decoration: InputDecoration(
            // The visible label above is linked for screen readers here.
            labelText: null,
            semanticCounterText: '',
            counterText: '',
            hintText: hint,
            // Hints are real text, so they need 4.5:1 too (textTertiary fails).
            hintStyle: type.body.copyWith(color: colors.textSecondary),
            prefixIcon: prefix == null
                ? null
                : Padding(
                    padding: const EdgeInsets.only(
                      left: AppSpace.s4,
                      right: AppSpace.s2,
                    ),
                    child: DefaultTextStyle(style: type.body, child: prefix!),
                  ),
            prefixIconConstraints: const BoxConstraints(
              minWidth: 0,
              minHeight: 0,
            ),
            filled: true,
            fillColor: enabled ? colors.surface : colors.surfaceSecondary,
            isDense: false,
            contentPadding: const EdgeInsets.symmetric(
              horizontal: AppSpace.s4,
              vertical: AppSpace.s4,
            ),
            enabledBorder: border(
              hasError ? colors.dangerText : colors.borderStrong,
            ),
            focusedBorder: border(
              hasError ? colors.dangerText : colors.textPrimary,
              2,
            ),
            disabledBorder: border(colors.border),
            errorBorder: border(colors.dangerText),
            focusedErrorBorder: border(colors.dangerText, 2),
          ),
        ),
        if (hasError)
          Semantics(
            liveRegion: true,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(
                AppSpace.s4,
                AppSpace.s2,
                AppSpace.s4,
                0,
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: Icon(
                      LucideIcons.circleAlert,
                      size: 16,
                      color: colors.dangerText,
                    ),
                  ),
                  const SizedBox(width: AppSpace.s1 + 2),
                  Expanded(
                    child: Text(
                      error!,
                      style: type.subheadline.copyWith(
                        color: colors.dangerText,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          )
        else if (helper != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.s4,
              AppSpace.s2,
              AppSpace.s4,
              0,
            ),
            child: Text(
              helper!,
              style: type.subheadline.copyWith(color: colors.textSecondary),
            ),
          ),
      ],
    );
  }
}
