import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/auth/auth_models.dart';
import '../../core/network/app_failure.dart';
import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../profile/name_rules.dart';
import 'data/admin_api.dart';

/// Create User (A3): a student, instructor or admin account that is active
/// straight away. The person proves the number is theirs with a code at
/// their first sign-in.
class CreateUserScreen extends ConsumerStatefulWidget {
  const CreateUserScreen({super.key});

  @override
  ConsumerState<CreateUserScreen> createState() => _CreateUserScreenState();
}

class _CreateUserScreenState extends ConsumerState<CreateUserScreen> {
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _roles = <Role>{Role.student};
  String? _nameError;
  String? _phoneError;
  String? _rolesError;
  bool _saving = false;

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _create() async {
    if (_saving) return;
    final nameProblem = _name.text.trim().isEmpty
        ? 'Enter their full name.'
        : validatePersonName(_name.text);
    final phoneProblem = _phone.text.trim().isEmpty
        ? 'Enter their mobile number.'
        : null;
    final rolesProblem = _roles.isEmpty ? 'Choose at least one role.' : null;
    setState(() {
      _nameError = nameProblem;
      _phoneError = phoneProblem;
      _rolesError = rolesProblem;
    });
    if (nameProblem != null || phoneProblem != null || rolesProblem != null) {
      return;
    }

    setState(() => _saving = true);
    try {
      final user = await ref
          .read(adminApiProvider)
          .createUser(
            name: normalisePersonName(_name.text),
            phone: _phone.text.trim(),
            roles: [
              for (final role in Role.values)
                if (_roles.contains(role)) role,
            ],
          );
      ref.read(dataVersionProvider.notifier).bump();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Account created for ${user.user.displayName}')),
      );
      context.pushReplacement(Routes.adminUser(user.user.id));
    } on AppFailure catch (failure) {
      if (!mounted) return;
      setState(() {
        if (failure is ApiFailure &&
            (failure.code == 'PHONE_INVALID' ||
                failure.code == 'ALREADY_EXISTS')) {
          _phoneError = failure.userMessage;
        } else if (failure is ApiFailure &&
            failure.code == 'VALIDATION_ERROR') {
          _nameError = failure.userMessage;
        } else {
          ScaffoldMessenger.of(context)
              .showSnackBar(SnackBar(content: Text(failure.userMessage)));
        }
      });
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _toggle(Role role, bool on) => setState(() {
    on ? _roles.add(role) : _roles.remove(role);
    _rolesError = null;
  });

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Add a person')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(
            AppSpace.pageInset,
            AppSpace.s4,
            AppSpace.pageInset,
            AppSpace.s8,
          ),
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
              hint: '07700 900123',
              helper:
                  'UK numbers can start with 07. Other countries need the '
                  'full number with +.',
              keyboardType: TextInputType.phone,
              textInputAction: TextInputAction.done,
              onChanged: (_) {
                if (_phoneError != null) setState(() => _phoneError = null);
              },
            ),
            const SizedBox(height: AppSpace.sectionGap),
            GroupedSection(
              header: 'Roles',
              footer: 'Admins can manage everything, including other admins.',
              children: [
                for (final role in const [
                  Role.student,
                  Role.instructor,
                  Role.admin,
                ])
                  AppSwitchRow(
                    title: role.label,
                    value: _roles.contains(role),
                    onChanged: (on) => _toggle(role, on),
                  ),
              ],
            ),
            if (_rolesError != null)
              Semantics(
                liveRegion: true,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(
                    AppSpace.s4,
                    AppSpace.s2,
                    AppSpace.s4,
                    0,
                  ),
                  child: Text(
                    _rolesError!,
                    style: context.type.subheadline.copyWith(
                      color: context.colors.dangerText,
                    ),
                  ),
                ),
              ),
            const SizedBox(height: AppSpace.sectionGap),
            AppButton(
              label: 'Create account',
              expand: true,
              loading: _saving,
              onPressed: _create,
            ),
            const SizedBox(height: AppSpace.s3),
            const _Note(
              'The account is active straight away. They sign in with a code '
              'sent to this number.',
            ),
          ],
        ),
      ),
    );
  }
}

class _Note extends StatelessWidget {
  const _Note(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Text(
    text,
    textAlign: TextAlign.center,
    style: context.type.footnote.copyWith(color: context.colors.textSecondary),
  );
}
