import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_api.dart';
import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_models.dart';
import '../../core/network/api_client.dart';
import '../../core/network/app_failure.dart';
import '../../core/router/routes.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'auth_layout.dart';
import 'phone_number.dart';

/// Enter the 6-digit code. The keyboard offers the code from the text
/// (one-time-code autofill); six digits submit on their own.
class OtpScreen extends ConsumerStatefulWidget {
  const OtpScreen({super.key});

  @override
  ConsumerState<OtpScreen> createState() => _OtpScreenState();
}

class _OtpScreenState extends ConsumerState<OtpScreen> {
  final _code = TextEditingController();
  late final Timer _ticker;
  DateTime _now = DateTime.now();
  String? _error;
  bool _verifying = false;
  bool _resending = false;

  /// The code expired or ran out of attempts: only a new one can help.
  bool _needsNewCode = false;

  @override
  void initState() {
    super.initState();
    // Drives the resend countdown.
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _now = DateTime.now());
    });
  }

  @override
  void dispose() {
    _ticker.cancel();
    _code.dispose();
    super.dispose();
  }

  Future<void> _verify() async {
    if (_verifying || _needsNewCode) return;
    final code = _code.text.trim();
    if (code.length != 6) {
      setState(() => _error = 'Enter the 6-digit code.');
      return;
    }
    setState(() {
      _verifying = true;
      _error = null;
    });
    try {
      // On success the router moves on to the next screen.
      await ref.read(authControllerProvider.notifier).verifyCode(code);
    } on ApiFailure catch (failure) {
      if (!mounted) return;
      setState(() {
        _error = otpErrorMessage(failure);
        _needsNewCode =
            failure.code == 'OTP_EXPIRED' ||
            failure.code == 'OTP_ATTEMPTS_EXCEEDED';
        _code.clear();
      });
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _error = failure.userMessage);
    } finally {
      if (mounted) setState(() => _verifying = false);
    }
  }

  Future<void> _resend(OtpChallenge challenge) async {
    setState(() {
      _resending = true;
      _error = null;
    });
    try {
      await ref
          .read(authControllerProvider.notifier)
          .requestCode(challenge.phoneE164);
      if (!mounted) return;
      _code.clear();
      setState(() => _needsNewCode = false);
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('We sent you a new code.')));
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _error = failure.userMessage);
    } finally {
      if (mounted) setState(() => _resending = false);
    }
  }

  void _changeNumber() {
    ref.read(otpChallengeProvider.notifier).set(null);
    context.go(Routes.signIn);
  }

  /// Development builds: read the code from the API's dev mailbox.
  Future<void> _fillFromDevMailbox(OtpChallenge challenge) async {
    final code = await ref
        .read(authApiProvider)
        .devLatestCode(challenge.phoneE164);
    if (!mounted) return;
    if (code == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No code in the dev mailbox.')),
      );
      return;
    }
    _code.text = code;
    await _verify();
  }

  @override
  Widget build(BuildContext context) {
    final challenge = ref.watch(otpChallengeProvider);
    final devTools = ref.watch(appConfigProvider).showDevTools;
    // Briefly null while the router leaves this screen.
    if (challenge == null) return const Scaffold();

    final canResend = !_now.isBefore(challenge.resendAvailableAt);
    final resendLabel = canResend
        ? 'Send a new code'
        : 'Send a new code in '
              '${_minutesSeconds(challenge.resendAvailableAt.difference(_now))}';

    return AuthLayout(
      appBar: AppBar(),
      children: [
        AuthHeading(
          title: 'Enter your code',
          message:
              'We sent a ${challenge.codeLength}-digit code to '
              '${displayPhone(challenge.phoneE164)}.',
        ),
        const SizedBox(height: AppSpace.s6),
        AppTextField(
          label: 'Code',
          controller: _code,
          error: _error,
          enabled: !_needsNewCode,
          autofocus: true,
          keyboardType: TextInputType.number,
          textInputAction: TextInputAction.done,
          autofillHints: const [AutofillHints.oneTimeCode],
          inputFormatters: [
            FilteringTextInputFormatter.digitsOnly,
            LengthLimitingTextInputFormatter(challenge.codeLength),
          ],
          maxLength: challenge.codeLength,
          onChanged: (value) {
            if (value.length == challenge.codeLength) _verify();
          },
          onSubmitted: (_) => _verify(),
        ),
        const SizedBox(height: AppSpace.s6),
        AppButton(
          label: 'Continue',
          expand: true,
          loading: _verifying,
          onPressed: _needsNewCode ? null : _verify,
        ),
        const SizedBox(height: AppSpace.s3),
        AppButton.secondary(
          label: resendLabel,
          icon: LucideIcons.rotateCw,
          expand: true,
          loading: _resending,
          onPressed: canResend ? () => _resend(challenge) : null,
        ),
        const SizedBox(height: AppSpace.s3),
        AppButton.tertiary(
          label: 'Change number',
          expand: true,
          onPressed: _changeNumber,
        ),
        if (devTools) ...[
          const SizedBox(height: AppSpace.s6),
          AppButton.tertiary(
            label: 'Fill code from dev mailbox',
            icon: LucideIcons.messageSquare,
            expand: true,
            onPressed: () => _fillFromDevMailbox(challenge),
          ),
        ],
      ],
    );
  }
}

/// What to tell the person about a refused code.
String otpErrorMessage(ApiFailure failure) {
  switch (failure.code) {
    case 'OTP_INVALID':
      final details = failure.details;
      final left = details is Map ? details['attemptsRemaining'] : null;
      if (left is int) {
        final attempts = left == 1 ? '1 attempt' : '$left attempts';
        return "That code isn't right. You have $attempts left.";
      }
      return "That code isn't right. Check it and try again.";
    case 'OTP_EXPIRED':
      return 'This code has expired. Send a new code to continue.';
    case 'OTP_ATTEMPTS_EXCEEDED':
      return 'Too many wrong codes. Send a new code to continue.';
    default:
      return failure.userMessage;
  }
}

String _minutesSeconds(Duration duration) {
  final seconds = (duration.inMilliseconds / 1000).ceil();
  final m = seconds ~/ 60;
  final s = (seconds % 60).toString().padLeft(2, '0');
  return '$m:$s';
}
