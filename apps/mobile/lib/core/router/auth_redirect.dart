import '../auth/auth_controller.dart';
import '../auth/auth_models.dart';
import 'routes.dart';

/// Where the app must go for [auth], or `null` to stay on [location].
///
/// Pure, so every guard is unit-tested (test/core/auth_redirect_test.dart):
/// - restoring → splash
/// - signed out → sign-in (the code screen only with a code on its way)
/// - blocked → the blocked screen
/// - waiting for approval → registration (name first, then pending)
/// - active → the shell of the person's role, plus Settings (with its
///   Notifications page) and Edit name;
///   another role's screens are never reachable by URL
/// - the privacy notice → always, once the session is restored
/// - dev tools → only in dev builds
String? authRedirect({
  required AuthState auth,
  required String location,
  required bool devTools,
  required bool hasChallenge,
}) {
  if (location.startsWith('/dev/') && devTools) return null;
  // Readable before signing in and whatever the account's state.
  if (location == Routes.privacy &&
      auth is! AuthRestoring &&
      auth is! AuthRestoreFailed) {
    return null;
  }

  final target = switch (auth) {
    AuthRestoring() || AuthRestoreFailed() => Routes.splash,
    SignedOut() =>
      location == Routes.signIn ||
              (location == Routes.signInCode && hasChallenge)
          ? location
          : Routes.signIn,
    AccessBlocked() => Routes.blocked,
    SignedIn(:final me) => _signedIn(me, location),
  };
  return target == location ? null : target;
}

/// The parts of [auth] that [authRedirect] depends on. The router refreshes
/// only when this changes: refreshing on every change (a new name, say)
/// would re-apply a stale location and undo a `pop` that just happened.
Object authRouteKey(AuthState auth) => switch (auth) {
  AuthRestoring() || AuthRestoreFailed() => 'restoring',
  SignedOut() => 'signed-out',
  AccessBlocked(:final kind) => ('blocked', kind),
  SignedIn(:final me) => (
    'signed-in',
    me.status,
    me.sessionScope,
    me.primaryRole,
    (me.name ?? '').trim().isNotEmpty,
  ),
};

String _signedIn(Me me, String location) {
  if (me.isPending) {
    final hasName = (me.name ?? '').trim().isNotEmpty;
    return hasName ? Routes.registrationPending : Routes.registrationDetails;
  }
  // The controller never leaves a limited session signed in; be safe anyway.
  if (!me.hasFullAccess) return Routes.signIn;

  final home = Routes.homeFor(me.primaryRole);
  final allowed =
      location == home ||
      location.startsWith('$home/') ||
      location == Routes.settings ||
      location == Routes.notificationSettings ||
      location == Routes.editName;
  return allowed ? location : home;
}
