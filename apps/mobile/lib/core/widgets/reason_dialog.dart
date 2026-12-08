import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'app_button.dart';
import 'app_text_field.dart';

/// Asks for a reason before an action (reject, suspend, deactivate).
///
/// Returns the trimmed reason, an empty string when [required] is false and
/// the person left it blank, or `null` when they cancelled. The reason is
/// shown to the person affected, so [message] should say so.
Future<String?> showReasonDialog(
  BuildContext context, {
  required String title,
  required String message,
  required String confirmLabel,
  String fieldLabel = 'Reason',
  String? hint,
  bool required = true,
  bool destructive = false,
}) {
  return showDialog<String>(
    context: context,
    builder: (context) => _ReasonDialog(
      title: title,
      message: message,
      confirmLabel: confirmLabel,
      fieldLabel: fieldLabel,
      hint: hint,
      required: required,
      destructive: destructive,
    ),
  );
}

/// Same rules as the API: 3 to 500 characters.
const reasonMinLength = 3;
const reasonMaxLength = 500;

class _ReasonDialog extends StatefulWidget {
  const _ReasonDialog({
    required this.title,
    required this.message,
    required this.confirmLabel,
    required this.fieldLabel,
    required this.hint,
    required this.required,
    required this.destructive,
  });

  final String title;
  final String message;
  final String confirmLabel;
  final String fieldLabel;
  final String? hint;
  final bool required;
  final bool destructive;

  @override
  State<_ReasonDialog> createState() => _ReasonDialogState();
}

class _ReasonDialogState extends State<_ReasonDialog> {
  final _reason = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  void _submit() {
    final text = _reason.text.trim();
    if (text.isEmpty && !widget.required) {
      Navigator.of(context).pop('');
      return;
    }
    if (text.length < reasonMinLength) {
      setState(
        () => _error =
            'Give a short reason ($reasonMinLength characters or more).',
      );
      return;
    }
    Navigator.of(context).pop(text);
  }

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    return Dialog(
      insetPadding: const EdgeInsets.all(AppSpace.s6),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 400),
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(AppSpace.s6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Semantics(
                header: true,
                child: Text(widget.title, style: type.headline),
              ),
              const SizedBox(height: AppSpace.s2),
              Text(
                widget.message,
                style: type.callout.copyWith(
                  color: context.colors.textSecondary,
                ),
              ),
              const SizedBox(height: AppSpace.s5),
              AppTextField(
                label: widget.required
                    ? widget.fieldLabel
                    : '${widget.fieldLabel} (optional)',
                controller: _reason,
                hint: widget.hint,
                error: _error,
                autofocus: true,
                maxLength: reasonMaxLength,
                textInputAction: TextInputAction.done,
                onChanged: (_) {
                  if (_error != null) setState(() => _error = null);
                },
                onSubmitted: (_) => _submit(),
              ),
              const SizedBox(height: AppSpace.s6),
              AppButton(
                label: widget.confirmLabel,
                variant: widget.destructive
                    ? AppButtonVariant.destructive
                    : AppButtonVariant.primary,
                expand: true,
                onPressed: _submit,
              ),
              const SizedBox(height: AppSpace.s2),
              AppButton.tertiary(
                label: 'Cancel',
                expand: true,
                onPressed: () => Navigator.of(context).pop(),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
