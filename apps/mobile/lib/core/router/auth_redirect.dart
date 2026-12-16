import '../auth/auth_controller.dart';
import '../auth/auth_models.dart';
import 'routes.dart';

/// Where the app must go for [auth], or `null` to stay on [location].
///
/// Pure, so every guard is unit-tested (test/core/auth_redirect_test.dart):
/// - restoring, or Continue not yet tapped on the splash → splash
/// - the server no longer accepts this version → the update screen
/// - signed out → sign-in (the code screen only with a code on its way)
/// - blocked → the blocked screen
/// - waiting for approval → registration (name first, then pending)
/// - active → the shell of the person's role, plus Settings (with its
///   Notifications page) and Edit name;
///   another role's screens are never reachable by URL
/// - a class link that opened the app → held until the person is active,
///   then "Join with a code"
/// - the privacy notice → always, once the session is restored
/// - dev tools → only in dev builds
String? authRedirect({
  required AuthState auth,
  required String location,
  required bool devTools,
  required bool hasChallenge,
  required bool splashContinued,
  bool joinLinkWaiting = false,
  bool updateRequired = false,
}) {
  if (location.startsWith('/dev/') && devTools) return null;
  // The launch splash stays until its Continue button is tapped.
  if (!splashContinued) return location == Routes.splash ? null : Routes.splash;
  // Before the session: an old app may not even be able to restore one.
  if (updateRequired) {
    return location == Routes.updateRequired ? null : Routes.updateRequired;
  }
  // Readable before signing in and whatever the account's state.
  if (location == Routes.privacy &&
      auth is! AuthRestoring &&
      auth is! AuthRestoreFailed) {
    return null;
  }

  // A class link goes first once the person may use it; until then it waits.
  if (joinLinkWaiting && auth is SignedIn && auth.me.hasFullAccess) {
    final join = Routes.joinByCode(auth.me.primaryRole);
    return location == join ? null : join;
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
