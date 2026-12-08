import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/network/app_failure.dart';
import '../../core/network/data_version.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../auth/phone_number.dart';
import '../profile/name_rules.dart';
import 'data/admin_api.dart';
import 'data/admin_models.dart';

/// Edit a person's name or mobile number (part of A15). Only the fields
/// that changed are sent.
class EditUserScreen extends ConsumerWidget {
  const EditUserScreen({super.key, required this.userId});

  final String userId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(adminUserProvider(userId));
    return Scaffold(
      appBar: AppBar(title: const Text('Edit details')),
      body: SafeArea(
        child: AsyncBody(
          value: detail,
          onRetry: () => ref.invalidate(adminUserProvider(userId)),
          // Keyed by person so the form starts from their saved details.
          builder: (context, value) =>
              _EditForm(key: ValueKey(value.user.id), user: value.user),
        ),
      ),
    );
  }
}

class _EditForm extends ConsumerStatefulWidget {
  const _EditForm({super.key, required this.user});

  final AdminUser user;

  @override
  ConsumerState<_EditForm> createState() => _EditFormState();
}

class _EditFormState extends ConsumerState<_EditForm> {
  late final _name = TextEditingController(text: widget.user.name ?? '');
  late final _phone = TextEditingController(
    text: displayPhone(widget.user.phoneE164),
  );
  String? _nameError;
  String? _phoneError;
  bool _saving = false;

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving) return;
    final name = normalisePersonName(_name.text);
    final phone = _phone.text.trim();
    final nameChanged = name != (widget.user.name ?? '');
    final phoneChanged =
        phone.replaceAll(' ', '') != widget.user.phoneE164 &&
        phone != displayPhone(widget.user.phoneE164);

    final nameProblem = nameChanged ? validatePersonName(name) : null;
    final phoneProblem = phone.isEmpty ? 'Enter their mobile number.' : null;
    setState(() {
      _nameError = nameProblem;
      _phoneError = phoneProblem;
    });
    if (nameProblem != null || phoneProblem != null) return;
    if (!nameChanged && !phoneChanged) {
      context.pop();
      return;
    }

    if (phoneChanged) {
      final ok = await showConfirmDialog(
        context,
        title: 'Change their mobile number?',
        message:
            'They sign in with this number from now on, and confirm it with '
            'a code the next time they sign in.',
        confirmLabel: 'Change number',
      );
      if (!ok || !mounted) return;
    }

    setState(() => _saving = true);
    try {
      await ref
          .read(adminApiProvider)
          .updateUser(
            widget.user.id,
            name: nameChanged ? name : null,
            phone: phoneChanged ? phone : null,
          );
      ref.read(dataVersionProvider.notifier).bump();
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('Details saved')));
      context.pop();
    } on AppFailure catch (failure) {
      if (!mounted) return;
      final code = failure is ApiFailure ? failure.code : '';
      setState(() {
        if (code == 'PHONE_INVALID' || code == 'ALREADY_EXISTS') {
          _phoneError = failure.userMessage;
        } else {
          _nameError = failure.userMessage;
        }
      });
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(AppSpace.pageInset),
      children: [
        AppTextField(
          label: 'Full name',
          controller: _name,
          error: _nameError,
          keyboardType: TextInputType.name,
          textInputAction: TextInputAction.next,
          maxLength: personNameMaxLength,
          onChanged: (_) {
            if (_nameError != null) setState(() => _nameError = null);
          },
        ),
        const SizedBox(height: AppSpace.s5),
        AppTextField(
          label: 'Mobile number',
          controller: _phone,
          error: _phoneError,
          helper: 'A new number is confirmed with a code at the next sign-in.',
          keyboardType: TextInputType.phone,
          textInputAction: TextInputAction.done,
          onChanged: (_) {
            if (_phoneError != null) setState(() => _phoneError = null);
          },
          onSubmitted: (_) => _save(),
        ),
        const SizedBox(height: AppSpace.s6),
        AppButton(
          label: 'Save',
          expand: true,
          loading: _saving,
          onPressed: _save,
        ),
      ],
    );
  }
}
