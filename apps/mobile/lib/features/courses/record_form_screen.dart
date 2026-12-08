import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/network/app_failure.dart';
import '../../core/network/data_version.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';

/// Name and optional description, for creating or editing a course or a
/// group. [onSave] gets only what changed (null when unchanged) and returns
/// the record's id; [afterSave] decides where to go next.
class RecordFormScreen extends ConsumerStatefulWidget {
  const RecordFormScreen({
    super.key,
    required this.title,
    required this.nameLabel,
    required this.saveLabel,
    required this.onSave,
    required this.successMessage,
    this.nameHint,
    this.initialName = '',
    this.initialDescription,
    this.afterSave,
  });

  final String title;
  final String nameLabel;
  final String? nameHint;
  final String saveLabel;
  final String initialName;
  final String? initialDescription;
  final String successMessage;
  final Future<String> Function(
    WidgetRef ref,
    String? name,
    String? description,
  )
  onSave;

  /// Defaults to going back.
  final void Function(BuildContext context, String id)? afterSave;

  @override
  ConsumerState<RecordFormScreen> createState() => _RecordFormScreenState();
}

/// Same limits as the API.
const _nameMin = 2;
const _nameMax = 120;
const _descriptionMax = 2000;

class _RecordFormScreenState extends ConsumerState<RecordFormScreen> {
  late final _name = TextEditingController(text: widget.initialName);
  late final _description = TextEditingController(
    text: widget.initialDescription ?? '',
  );
  String? _nameError;
  String? _descriptionError;
  bool _saving = false;

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving) return;
    final name = _name.text.trim().replaceAll(RegExp(r'\s+'), ' ');
    final description = _description.text.trim();
    final nameProblem = name.length < _nameMin
        ? 'Use $_nameMin characters or more.'
        : null;
    setState(() {
      _nameError = nameProblem;
      _descriptionError = null;
    });
    if (nameProblem != null) return;

    final nameChanged = name != widget.initialName;
    final descriptionChanged = description != (widget.initialDescription ?? '');
    setState(() => _saving = true);
    try {
      final id = await widget.onSave(
        ref,
        nameChanged ? name : null,
        descriptionChanged ? description : null,
      );
      ref.read(dataVersionProvider.notifier).bump();
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(widget.successMessage)));
      final next = widget.afterSave;
      next == null ? context.pop() : next(context, id);
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _nameError = failure.userMessage);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(AppSpace.pageInset),
          children: [
            AppTextField(
              label: widget.nameLabel,
              controller: _name,
              hint: widget.nameHint,
              error: _nameError,
              maxLength: _nameMax,
              autofocus: widget.initialName.isEmpty,
              textInputAction: TextInputAction.next,
              onChanged: (_) {
                if (_nameError != null) setState(() => _nameError = null);
              },
            ),
            const SizedBox(height: AppSpace.s5),
            AppTextField(
              label: 'Description (optional)',
              controller: _description,
              error: _descriptionError,
              helper: 'Shown to students and instructors.',
              maxLength: _descriptionMax,
              keyboardType: TextInputType.multiline,
              textInputAction: TextInputAction.newline,
            ),
            const SizedBox(height: AppSpace.s6),
            AppButton(
              label: widget.saveLabel,
              expand: true,
              loading: _saving,
              onPressed: _save,
            ),
          ],
        ),
      ),
    );
  }
}
