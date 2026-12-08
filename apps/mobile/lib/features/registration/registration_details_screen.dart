import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/network/app_failure.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../auth/auth_layout.dart';
import '../profile/name_rules.dart';

/// First sign-in with a new number: the name the school sees when it
/// reviews the registration.
class RegistrationDetailsScreen extends ConsumerStatefulWidget {
  const RegistrationDetailsScreen({super.key});

  @override
  ConsumerState<RegistrationDetailsScreen> createState() =>
      _RegistrationDetailsScreenState();
}

class _RegistrationDetailsScreenState
    extends ConsumerState<RegistrationDetailsScreen> {
  final _name = TextEditingController();
  String? _error;
  bool _saving = false;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_saving) return;
    final problem = validatePersonName(_name.text);
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      // The router moves on to "waiting for approval".
      await ref
          .read(authControllerProvider.notifier)
          .submitRegistrationName(normalisePersonName(_name.text));
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _error = failure.userMessage);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _signOut() async {
    try {
      await ref.read(authControllerProvider.notifier).signOut();
    } on AppFailure catch (failure) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(failure.userMessage)));
    }
  }

  @override
  Widget build(BuildContext context) {
    return AuthLayout(
      children: [
        const AuthHeading(
          title: 'Welcome',
          message:
              "You're new here. Tell us your name so the school knows who "
              "you are. They'll review your registration.",
        ),
        const SizedBox(height: AppSpace.s6),
        AppTextField(
          label: 'Full name',
          controller: _name,
          hint: 'As the school knows you',
          error: _error,
          autofocus: true,
          keyboardType: TextInputType.name,
          textInputAction: TextInputAction.done,
          autofillHints: const [AutofillHints.name],
          maxLength: personNameMaxLength,
          onChanged: (_) {
            if (_error != null) setState(() => _error = null);
          },
          onSubmitted: (_) => _submit(),
        ),
        const SizedBox(height: AppSpace.s6),
        AppButton(
          label: 'Send registration',
          expand: true,
          loading: _saving,
          onPressed: _submit,
        ),
        const SizedBox(height: AppSpace.s3),
        AppButton.tertiary(
          label: 'Sign out',
          expand: true,
          onPressed: _signOut,
        ),
      ],
    );
  }
}
