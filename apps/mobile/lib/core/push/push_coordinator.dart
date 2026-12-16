import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../features/notifications/data/notifications_api.dart';
import '../auth/auth_controller.dart';
import '../auth/auth_models.dart';
import '../network/data_version.dart';
import '../router/app_router.dart';
import '../router/routes.dart';
import '../router/splash_continued.dart';
import 'push_banner.dart';
import 'push_messaging.dart';

/// Connects push notifications to the rest of the app (plan.md Phase 7):
///
/// - Once someone is signed in (or waiting for approval, so the "approved"
///   push can reach them), asks for permission the first time and registers
///   this phone's token with the API, again whenever Firebase rotates it.
///   Signing out ends the session on the server, which stops its pushes.
/// - A push that arrives while the app is open shows an in-app banner and
///   refreshes the unread badge.
/// - Tapping a push opens the class it is about, or the notification list.

/// Whether this phone lets the app show notifications. Re-read when the
/// screen showing it opens.
final pushPermissionProvider = FutureProvider.autoDispose<PushPermission>(
  (ref) => ref.watch(pushMessagingProvider).permission(),
);

/// Watched by the app root; lives as long as the app.
final pushCoordinatorProvider = Provider<PushCoordinator>((ref) {
  final coordinator = PushCoordinator(ref);
  ref.onDispose(coordinator.dispose);
  coordinator.start();
  return coordinator;
});

class PushCoordinator {
  PushCoordinator(this._ref);

  final Ref _ref;
  final _subscriptions = <StreamSubscription<Object?>>[];

  /// The (user, token) last sent to the API, so it is sent once.
  ({String userId, String token})? _registered;

  PushMessaging get _push => _ref.read(pushMessagingProvider);

  void start() {
    if (!_push.available) return;
    // Nothing happens over the launch splash (no permission prompt, no
    // opening a push's screen) until the person taps Continue.
    void onChange() {
      if (!_ref.read(splashContinuedProvider)) return;
      unawaited(_onAuth(_ref.read(authControllerProvider)));
    }

    _ref.listen<AuthState>(
      authControllerProvider,
      (previous, next) => onChange(),
      fireImmediately: true,
    );
    _ref.listen<bool>(splashContinuedProvider, (previous, next) => onChange());
    _subscriptions
      ..add(_push.onTokenRefresh.listen((_) => unawaited(_register())))
      ..add(_push.onForegroundMessage.listen(_onForeground))
      ..add(_push.onOpened.listen(open));
    unawaited(
      _push.initialMessage().then((message) {
        // Wait for the session to be restored before opening anything.
        if (message != null) _pendingOpen = message;
        _openPending();
      }),
    );
  }

  PushMessage? _pendingOpen;

  void dispose() {
    for (final subscription in _subscriptions) {
      unawaited(subscription.cancel());
    }
  }

  Future<void> _onAuth(AuthState auth) async {
    if (auth is! SignedIn) {
      _registered = null;
      return;
    }
    if (auth.me.hasFullAccess) _openPending();
    var permission = await _push.permission();
    if (permission == PushPermission.notDetermined) {
      permission = await _push.requestPermission();
    }
    if (permission == PushPermission.granted) await _register();
  }

  /// After the person allows notifications from Settings.
  Future<void> registerIfAllowed() async {
    if (await _push.permission() == PushPermission.granted) await _register();
  }

  Future<void> _register() async {
    final auth = _ref.read(authControllerProvider);
    if (auth is! SignedIn) return;
    final token = await _push.token();
    if (token == null) return;
    final key = (userId: auth.me.userId, token: token);
    if (_registered == key) return;
    try {
      await _ref
          .read(notificationsApiProvider)
          .registerPushToken(token, _push.platform);
      _registered = key;
    } on Object catch (error) {
      // Offline or the API is down: the next launch registers it.
      debugPrint('Push token not registered: $error');
    }
  }

  void _onForeground(PushMessage message) {
    _ref.read(dataVersionProvider.notifier).bump();
    final auth = _ref.read(authControllerProvider);
    if (message.title == null || auth is! SignedIn || _isOpen(message)) return;
    _ref.read(pushBannerProvider.notifier).show(message);
  }

  /// They're already in that class, or about to join it.
  bool _isOpen(PushMessage message) {
    final path = _ref.read(appRouterProvider).state.uri.path;
    final id = message.meetingId;
    return message.isLiveClass &&
        (path.endsWith('/$id/join') || path.endsWith('/$id/room'));
  }

  void _openPending() {
    final message = _pendingOpen;
    final auth = _ref.read(authControllerProvider);
    if (message == null || !_canOpen(auth)) return;
    _pendingOpen = null;
    open(message);
  }

  /// Signed in with full access, and past the launch splash.
  bool _canOpen(AuthState auth) =>
      auth is SignedIn &&
      auth.me.hasFullAccess &&
      _ref.read(splashContinuedProvider);

  /// Opens what [message] is about. Before sign-in finishes (and the
  /// splash's Continue is tapped) it waits.
  void open(PushMessage message) {
    final auth = _ref.read(authControllerProvider);
    if (auth is! SignedIn || !_canOpen(auth)) {
      _pendingOpen = message;
      return;
    }
    final notificationId = message.notificationId;
    if (notificationId != null) {
      unawaited(
        _ref
            .read(notificationsApiProvider)
            .markRead(notificationId)
            .then<void>((_) => _ref.read(dataVersionProvider.notifier).bump())
            .catchError((Object _) {}),
      );
    }
    // `go`, not `push`: a push can arrive on any screen, and the target
    // (a class in the Classes tab) must not be stacked on an unrelated one.
    _ref.read(appRouterProvider).go(pushTarget(message, auth.me.primaryRole));
  }
}

/// Where tapping [message] goes for someone whose main role is [role].
String pushTarget(PushMessage message, Role role) {
  final meetingId = message.meetingId;
  if (meetingId != null) {
    // "Join class": students go straight to the code. Hosts don't need one;
    // their way in is on the class page.
    return message.join && message.isLiveClass && role == Role.student
        ? Routes.classJoin(role, meetingId)
        : Routes.classDetail(role, meetingId);
  }
  if (message.type == 'registration.submitted' && role == Role.admin) {
    return Routes.adminRegistrations;
  }
  return Routes.notifications(role);
}
