import '../network/app_failure.dart';

/// Why the server ended a session. Sent as `details.reason` on
/// `401 SESSION_REVOKED`, so the app can say more than "signed out".
enum SessionEndReason {
  /// This device signed out (or the session was already gone).
  signedOut,

  /// The 30-day session ran out.
  expired,

  /// An admin ended the session (lost-device support, plan.md D4).
  revokedByAdmin,

  /// An old refresh token was used again: possible theft (ADR-006).
  security,

  accountSuspended,
  accountDeactivated,

  /// Approved, rejected or otherwise changed: sign in again to continue.
  accountChanged,

  /// A newer sign-in replaced this waiting-for-approval session.
  superseded,

  unknown,
}

/// The session is over; the stored tokens have been cleared.
class SessionEnded implements Exception {
  const SessionEnded(this.reason, [this.failure]);

  factory SessionEnded.fromFailure(ApiFailure failure) =>
      SessionEnded(sessionEndReasonOf(failure), failure);

  final SessionEndReason reason;
  final ApiFailure? failure;

  @override
  String toString() => 'SessionEnded($reason)';
}

SessionEndReason sessionEndReasonOf(ApiFailure failure) {
  if (failure.code == 'SESSION_EXPIRED') return SessionEndReason.expired;
  switch (failure.code) {
    case 'ACCOUNT_SUSPENDED':
      return SessionEndReason.accountSuspended;
    case 'ACCOUNT_DEACTIVATED':
      return SessionEndReason.accountDeactivated;
    case 'ACCOUNT_REJECTED':
    case 'ACCOUNT_PENDING_APPROVAL':
      return SessionEndReason.accountChanged;
  }
  final details = failure.details;
  final reason = details is Map ? details['reason'] : null;
  return switch (reason) {
    'LOGOUT' => SessionEndReason.signedOut,
    'EXPIRED' => SessionEndReason.expired,
    'ADMIN_REVOKED' => SessionEndReason.revokedByAdmin,
    'REFRESH_TOKEN_REUSE' => SessionEndReason.security,
    'ACCOUNT_SUSPENDED' => SessionEndReason.accountSuspended,
    'ACCOUNT_DEACTIVATED' => SessionEndReason.accountDeactivated,
    'ACCOUNT_STATUS_CHANGED' => SessionEndReason.accountChanged,
    'SUPERSEDED' => SessionEndReason.superseded,
    _ => SessionEndReason.unknown,
  };
}
