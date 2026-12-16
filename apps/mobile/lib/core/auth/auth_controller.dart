import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../network/app_failure.dart';
import 'auth_api.dart';
import 'auth_models.dart';
import 'device_details.dart';
import 'session_end.dart';
import 'token_store.dart';

/// Where the app stands with sign-in. The router reads this to decide which
/// screen may show (core/router/auth_redirect.dart).
@immutable
sealed class AuthState {
  const AuthState();
}

/// Reading stored tokens and asking the server who we are (splash).
final class AuthRestoring extends AuthState {
  const AuthRestoring();
}

/// The server could not be reached while restoring. Tokens are kept, so
/// "Try again" can still restore the session.
final class AuthRestoreFailed extends AuthState {
  const AuthRestoreFailed(this.failure);
  final AppFailure failure;
}

final class SignedOut extends AuthState {
  const SignedOut({this.notice});

  /// Why the person is back at sign-in, if it was not their own choice.
  final SignInNotice? notice;
}

/// Sign-in was refused, or the account was blocked while signed in.
final class AccessBlocked extends AuthState {
  const AccessBlocked(this.kind, {this.reason});
  final BlockKind kind;

  /// The school's reason, when an admin gave one.
  final String? reason;
}

final class SignedIn extends AuthState {
  const SignedIn(this.me);
  final Me me;
}

enum BlockKind {
  rejected,
  suspended,
  deactivated,
  signedInElsewhere,

  /// The other sign-in is on the join website (ADR-006, Phase 13).
  signedInOnWebsite,
}

/// Shown on the sign-in screen after the app signed someone out.
enum SignInNotice {
  sessionExpired('Your session has ended. Please sign in again.'),
  revokedByAdmin('The school signed you out. Sign in again to continue.'),
  security('For your security you have been signed out. Please sign in again.'),
  accountChanged('Your account has changed. Please sign in again.'),
  superseded('You signed in on another device. Sign in again to use this one.'),
  approved('Your registration is approved. Sign in to get started.'),
  signedOut('You have been signed out. Please sign in again.'),
  accountDeleted('Your account and personal details have been deleted.');

  const SignInNotice(this.message);
  final String message;
}

/// The code sent by the last "Send code" (phone screen → code screen).
class OtpChallengeNotifier extends Notifier<OtpChallenge?> {
  @override
  OtpChallenge? build() => null;

  void set(OtpChallenge? challenge) => state = challenge;
}

final otpChallengeProvider =
    NotifierProvider<OtpChallengeNotifier, OtpChallenge?>(
      OtpChallengeNotifier.new,
    );

final authControllerProvider = NotifierProvider<AuthController, AuthState>(
  AuthController.new,
);

/// Sign-in, session restore and sign-out (ADR-006, plan.md Phase 3).
///
/// Methods throw [AppFailure] for problems the current screen should show
/// (wrong code, offline). Outcomes that change where the person is, such as
/// a blocked account, are set as [state] instead, and the router follows.
class AuthController extends Notifier<AuthState> {
  bool _restoring = false;

  AuthApi get _api => ref.read(authApiProvider);
  TokenStore get _tokens => ref.read(tokenStoreProvider);

  @override
  AuthState build() {
    scheduleMicrotask(restore);
    return const AuthRestoring();
  }

  /// Splash: stored tokens → `GET /auth/me`. Safe to call again (retry).
  Future<void> restore() async {
    if (_restoring) return;
    _restoring = true;
    state = const AuthRestoring();
    try {
      final stored = await _tokens.read();
      if (stored == null) {
        state = const SignedOut();
        return;
      }
      await _land(await _api.me());
    } on ApiFailure catch (failure) {
      if (failure.statusCode == 401 || failure.statusCode == 403) {
        // Normally the interceptor has already cleared tokens and called
        // [sessionEnded]; this covers anything it let through.
        if (state is AuthRestoring) {
          await _tokens.clear();
          _applyEnded(SessionEnded.fromFailure(failure));
        }
      } else {
        state = AuthRestoreFailed(failure);
      }
    } on AppFailure catch (failure) {
      state = AuthRestoreFailed(failure);
    } finally {
      _restoring = false;
    }
  }

  /// Sends a sign-in code. [phoneE164] is the full number, e.g. +447700900123.
  Future<OtpChallenge> requestCode(String phoneE164) async {
    final challenge = await _api.requestCode(phoneE164);
    ref.read(otpChallengeProvider.notifier).set(challenge);
    return challenge;
  }

  /// Checks the code. On success the person is signed in (or waiting for
  /// approval); a refused account becomes [AccessBlocked]. Throws
  /// [AppFailure] for a wrong, expired or used-up code.
  Future<void> verifyCode(String code) async {
    final challenge = ref.read(otpChallengeProvider);
    if (challenge == null) {
      throw const ApiFailure(
        statusCode: 400,
        code: 'OTP_EXPIRED',
        message: 'This code has expired. Request a new one.',
      );
    }
    final device = await ref.read(deviceDetailsProvider.future);
    try {
      final result = await _api.verifyCode(
        challengeId: challenge.challengeId,
        code: code,
        device: device,
      );
      await _tokens.save(result.tokens);
      await _tokens.saveLastPhone(result.me.phoneE164);
      ref.read(otpChallengeProvider.notifier).set(null);
      await _land(result.me);
    } on ApiFailure catch (failure) {
      final blocked = _blockedBy(failure);
      if (blocked == null) rethrow;
      // The code was right, so the number is theirs: "Back to sign in"
      // offers it again (e.g. after the school signs out the other device).
      await _tokens.saveLastPhone(challenge.phoneE164);
      ref.read(otpChallengeProvider.notifier).set(null);
      state = blocked;
    }
  }

  /// Ends the session on the server, then forgets it here. If the server
  /// cannot be reached the tokens are kept and the failure is thrown: a
  /// session left open on the server would block the next sign-in
  /// (one device at a time, plan.md D4).
  Future<void> signOut() async {
    try {
      await _api.logout();
    } on ApiFailure catch (failure) {
      // Already over on the server: nothing left to end.
      if (failure.statusCode != 401) rethrow;
    }
    await _tokens.clear();
    state = const SignedOut();
  }

  /// Deletes this person's account, then forgets them on this phone too.
  Future<void> deleteAccount() async {
    await _api.deleteAccount();
    await _tokens.clear();
    await _tokens.forgetLastPhone();
    state = const SignedOut(notice: SignInNotice.accountDeleted);
  }

  /// Called by the auth interceptor once it has cleared the tokens.
  void sessionEnded(SessionEnded ended) {
    if (state is SignedOut || state is AccessBlocked) return;
    _applyEnded(ended);
  }

  Future<void> refreshMe() async => _land(await _api.me());

  Future<void> updateName(String name) async {
    final profile = await _api.updateName(name);
    final current = state;
    if (current is SignedIn) {
      state = SignedIn(current.me.copyWith(name: profile.name));
    }
  }

  /// Registration step: the name the school sees when approving.
  Future<void> submitRegistrationName(String name) async {
    final status = await _api.submitName(name);
    final current = state;
    if (current is SignedIn) {
      state = SignedIn(current.me.copyWith(name: status.name));
    }
  }

  /// Pending screen "Check status". Returns the current status; once
  /// approved, the waiting session is ended and the person signs in again
  /// for a full session.
  Future<AccountStatus> checkRegistration() async {
    final status = await _api.registrationStatus();
    if (status.status == AccountStatus.active) {
      await _endWaitingSession();
      state = const SignedOut(notice: SignInNotice.approved);
    }
    return status.status;
  }

  /// "Back to sign in" from a blocked screen.
  void dismissBlock() => state = const SignedOut();

  Future<void> _land(Me me) async {
    if (me.status == AccountStatus.active &&
        me.sessionScope == SessionScope.statusOnly) {
      // Approved since this waiting session began: it cannot open the app.
      await _endWaitingSession();
      state = const SignedOut(notice: SignInNotice.approved);
      return;
    }
    state = SignedIn(me);
  }

  /// Best effort: a waiting (status-only) session never blocks a new
  /// sign-in, so a failed logout here is harmless.
  Future<void> _endWaitingSession() async {
    try {
      await _api.logout();
    } on AppFailure {
      // Ignored; see above.
    }
    await _tokens.clear();
  }

  void _applyEnded(SessionEnded ended) {
    final failure = ended.failure;
    final blocked = failure == null ? null : _blockedBy(failure);
    if (blocked != null) {
      state = blocked;
      return;
    }
    state = switch (ended.reason) {
      SessionEndReason.accountSuspended => const AccessBlocked(
        BlockKind.suspended,
      ),
      SessionEndReason.accountDeactivated => const AccessBlocked(
        BlockKind.deactivated,
      ),
      SessionEndReason.signedOut => const SignedOut(),
      SessionEndReason.expired => const SignedOut(
        notice: SignInNotice.sessionExpired,
      ),
      SessionEndReason.revokedByAdmin => const SignedOut(
        notice: SignInNotice.revokedByAdmin,
      ),
      SessionEndReason.security => const SignedOut(
        notice: SignInNotice.security,
      ),
      SessionEndReason.accountChanged => const SignedOut(
        notice: SignInNotice.accountChanged,
      ),
      SessionEndReason.superseded => const SignedOut(
        notice: SignInNotice.superseded,
      ),
      SessionEndReason.unknown => const SignedOut(
        notice: SignInNotice.signedOut,
      ),
    };
  }
}

/// The blocked screen a refusal leads to, or `null` if [failure] is not one.
AccessBlocked? _blockedBy(ApiFailure failure) {
  final details = failure.details;
  final reason = details is Map && details['reason'] is String
      ? details['reason'] as String
      : null;
  return switch (failure.code) {
    'ACCOUNT_REJECTED' => AccessBlocked(BlockKind.rejected, reason: reason),
    'ACCOUNT_SUSPENDED' => AccessBlocked(BlockKind.suspended, reason: reason),
    'ACCOUNT_DEACTIVATED' => AccessBlocked(
      BlockKind.deactivated,
      reason: reason,
    ),
    'ACTIVE_SESSION_EXISTS' => AccessBlocked(
      details is Map && details['signedInOn'] == 'WEB'
          ? BlockKind.signedInOnWebsite
          : BlockKind.signedInElsewhere,
    ),
    _ => null,
  };
}
