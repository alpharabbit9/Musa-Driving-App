import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/network/app_failure.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../auth/auth_layout.dart';
import '../profile/data/profile_api.dart';
import '../profile/name_rules.dart';
import '../profile/photo_choice.dart';

/// First sign-in with a new number, in two steps: the name the school sees
/// when it reviews the registration, then an optional profile photo.
///
/// The name is sent last: sending it moves the router on to "waiting for
/// approval". The photo uploads as soon as it is picked (an applicant may
/// set their own photo), so the school sees it with the registration.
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

  /// false: the name step; true: the photo step.
  bool _photoStep = false;
  String? _photoUrl;
  bool _photoBusy = false;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  void _say(String text) => ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));

  void _continue() {
    final problem = validatePersonName(_name.text);
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _error = null;
      _photoStep = true;
    });
  }

  Future<void> _choosePhoto() async {
    if (_photoBusy || _saving) return;
    final hasPhoto = _photoUrl != null;
    final action = await showPhotoActionSheet(context, hasPhoto: hasPhoto);
    if (action == null || !mounted) return;
    final api = ref.read(profileApiProvider);

    if (action == PhotoAction.remove) {
      await _runPhoto(() async {
        await api.removePhoto();
        _photoUrl = null;
      });
      return;
    }

    final picked = await pickPhoto(ref, action, _say);
    if (picked == null || !mounted) return;
    await _runPhoto(() async {
      final photo = preparePhoto(picked);
      final profile = await api.uploadPhoto(photo.bytes, photo.type);
      _photoUrl = profile.photoUrl;
    });
  }

  Future<void> _runPhoto(Future<void> Function() action) async {
    setState(() => _photoBusy = true);
    try {
      await action();
    } on AppFailure catch (failure) {
      if (mounted) _say(failure.userMessage);
    } finally {
      if (mounted) setState(() => _photoBusy = false);
    }
  }

  Future<void> _submit() async {
    if (_saving || _photoBusy) return;
    setState(() => _saving = true);
    try {
      // The router moves on to "waiting for approval".
      await ref
          .read(authControllerProvider.notifier)
          .submitRegistrationName(normalisePersonName(_name.text));
    } on AppFailure catch (failure) {
      if (mounted) _say(failure.userMessage);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _back() {
    if (_saving || _photoBusy) return;
    setState(() => _photoStep = false);
  }

  Future<void> _signOut() async {
    try {
      await ref.read(authControllerProvider.notifier).signOut();
    } on AppFailure catch (failure) {
      if (!mounted) return;
      _say(failure.userMessage);
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      // Back on the photo step returns to the name.
      canPop: !_photoStep,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _back();
      },
      child: _photoStep ? _buildPhotoStep(context) : _buildNameStep(context),
    );
  }

  Widget _buildNameStep(BuildContext context) {
    return AuthLayout(
      children: [
        const _StepLabel('Step 1 of 2'),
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
          onSubmitted: (_) => _continue(),
        ),
        const SizedBox(height: AppSpace.s6),
        AppButton(label: 'Continue', expand: true, onPressed: _continue),
        const SizedBox(height: AppSpace.s3),
        AppButton.tertiary(
          label: 'Sign out',
          expand: true,
          onPressed: _signOut,
        ),
      ],
    );
  }

  Widget _buildPhotoStep(BuildContext context) {
    final hasPhoto = _photoUrl != null;
    final busy = _photoBusy || _saving;
    return AuthLayout(
      appBar: AppBar(leading: BackButton(onPressed: busy ? null : _back)),
      children: [
        const _StepLabel('Step 2 of 2'),
        const AuthHeading(
          title: 'Add a photo',
          message:
              'Optional. Your instructors and classmates see it in classes, '
              'and it helps the school recognise you.',
        ),
        const SizedBox(height: AppSpace.s8),
        Center(
          child: _PhotoButton(
            name: normalisePersonName(_name.text),
            photoUrl: _photoUrl,
            busy: _photoBusy,
            onTap: busy ? null : _choosePhoto,
          ),
        ),
        const SizedBox(height: AppSpace.s8),
        if (hasPhoto) ...[
          AppButton(
            label: 'Send registration',
            expand: true,
            loading: _saving,
            onPressed: _photoBusy ? null : _submit,
          ),
          const SizedBox(height: AppSpace.s3),
          AppButton.tertiary(
            label: 'Change photo',
            expand: true,
            onPressed: busy ? null : _choosePhoto,
          ),
        ] else ...[
          AppButton(
            label: 'Add a photo',
            expand: true,
            loading: _photoBusy,
            onPressed: _saving ? null : _choosePhoto,
          ),
          const SizedBox(height: AppSpace.s3),
          AppButton.tertiary(
            label: 'Skip for now',
            expand: true,
            loading: _saving,
            onPressed: _photoBusy ? null : _submit,
          ),
        ],
        const SizedBox(height: AppSpace.s2),
        Text(
          'You can add or change it later in your profile.',
          textAlign: TextAlign.center,
          style: context.type.footnote.copyWith(
            color: context.colors.textSecondary,
          ),
        ),
      ],
    );
  }
}

/// "Step 1 of 2" above the heading.
class _StepLabel extends StatelessWidget {
  const _StepLabel(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpace.s2),
      child: Text(
        text,
        style: context.type.footnote.copyWith(
          color: context.colors.textSecondary,
        ),
      ),
    );
  }
}

/// The large avatar on the photo step: the person's initials until a photo
/// is added, with a plus (add) or camera (change) badge.
class _PhotoButton extends StatelessWidget {
  const _PhotoButton({
    required this.name,
    required this.photoUrl,
    required this.busy,
    required this.onTap,
  });

  final String name;
  final String? photoUrl;
  final bool busy;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final hasPhoto = photoUrl != null;
    return Semantics(
      button: true,
      enabled: onTap != null,
      label: busy
          ? 'Uploading photo'
          : hasPhoto
          ? 'Change profile photo'
          : 'Add a profile photo',
      child: PressableScale(
        enabled: onTap != null,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              PersonAvatar(
                name: name,
                photoUrl: photoUrl,
                size: AppSize.avatarLarge,
                busy: busy,
              ),
              Positioned(
                right: 2,
                bottom: 2,
                child: PhotoBadge(
                  icon: hasPhoto ? LucideIcons.camera : LucideIcons.plus,
                  size: 32,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
