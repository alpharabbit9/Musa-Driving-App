import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

import 'drawn_notifications.dart';
import 'push_messaging.dart';

/// Firebase Cloud Messaging (Android, and iOS through APNs).
///
/// The Firebase project is configured at build time with `--dart-define`
/// values (`config/<env>.json`), not with google-services.json or
/// GoogleService-Info.plist, so builds without a project still compile and
/// simply have no push. These values identify the app to Firebase; they are
/// not secrets (the server's service-account key is).
class FirebasePushMessaging implements PushMessaging {
  FirebasePushMessaging._(this._messaging) {
    // iOS draws its own notifications, so Firebase reports those taps;
    // Android's are drawn by this app (ClassNotifications.kt).
    FirebaseMessaging.onMessageOpenedApp.map(_toMessage).listen(_opened.add);
    _drawn.onOpened(_opened.add);
  }

  final FirebaseMessaging _messaging;
  final _drawn = DrawnNotifications();
  final _opened = StreamController<PushMessage>.broadcast();

  /// Starts Firebase if this build is configured for it; otherwise null.
  static Future<FirebasePushMessaging?> start() async {
    final options = firebaseOptionsFromEnvironment();
    if (options == null) return null;
    try {
      await Firebase.initializeApp(options: options);
      final messaging = FirebaseMessaging.instance;
      // iOS: show a banner even while the app is open? No: the app shows
      // its own in-app banner instead, so the OS stays quiet in front.
      await messaging.setForegroundNotificationPresentationOptions();
      return FirebasePushMessaging._(messaging);
    } on Object catch (error) {
      // A broken Firebase setup must never stop the app from starting.
      debugPrint('Push unavailable: $error');
      return null;
    }
  }

  @override
  bool get available => true;

  @override
  String get platform =>
      defaultTargetPlatform == TargetPlatform.iOS ? 'IOS' : 'ANDROID';

  @override
  Future<PushPermission> permission() async =>
      _map((await _messaging.getNotificationSettings()).authorizationStatus);

  @override
  Future<PushPermission> requestPermission() async =>
      _map((await _messaging.requestPermission()).authorizationStatus);

  @override
  Future<String?> token() async {
    try {
      // The registration token is what the API's FCM HTTP v1 sender
      // targets (`message.token`). The newer register()/onRegistered pair
      // hands out installation IDs for a different send path, so the token
      // API stays until the server moves too.
      // ignore: deprecated_member_use
      return await _messaging.getToken();
    } on Object catch (error) {
      // No network, or (iOS) no APNs token yet: try again next launch.
      debugPrint('No push token: $error');
      return null;
    }
  }

  @override
  // ignore: deprecated_member_use
  Stream<String> get onTokenRefresh => _messaging.onTokenRefresh;

  @override
  Stream<PushMessage> get onForegroundMessage =>
      FirebaseMessaging.onMessage.map(_toMessage);

  @override
  Stream<PushMessage> get onOpened => _opened.stream;

  @override
  Future<PushMessage?> initialMessage() async {
    final drawn = await _drawn.takeOpened();
    if (drawn != null) return drawn;
    final message = await _messaging.getInitialMessage();
    return message == null ? null : _toMessage(message);
  }

  @override
  Future<void> dismissClass(String meetingId) => _drawn.dismissClass(meetingId);

  static PushMessage _toMessage(RemoteMessage message) => PushMessage.fromData(
    message.data,
    title: message.notification?.title,
    body: message.notification?.body,
  );

  static PushPermission _map(AuthorizationStatus status) => switch (status) {
    AuthorizationStatus.authorized ||
    AuthorizationStatus.provisional => PushPermission.granted,
    AuthorizationStatus.denied ||
    AuthorizationStatus.deniedPermanently => PushPermission.denied,
    AuthorizationStatus.notDetermined => PushPermission.notDetermined,
  };
}

/// Firebase options from `--dart-define`, or null when push isn't set up.
FirebaseOptions? firebaseOptionsFromEnvironment() {
  const projectId = String.fromEnvironment('FIREBASE_PROJECT_ID');
  const senderId = String.fromEnvironment('FIREBASE_MESSAGING_SENDER_ID');
  const androidApiKey = String.fromEnvironment('FIREBASE_ANDROID_API_KEY');
  const androidAppId = String.fromEnvironment('FIREBASE_ANDROID_APP_ID');
  const iosApiKey = String.fromEnvironment('FIREBASE_IOS_API_KEY');
  const iosAppId = String.fromEnvironment('FIREBASE_IOS_APP_ID');
  const iosBundleId = String.fromEnvironment('FIREBASE_IOS_BUNDLE_ID');
  if (kIsWeb || projectId.isEmpty || senderId.isEmpty) return null;

  final ios = defaultTargetPlatform == TargetPlatform.iOS;
  final apiKey = ios ? iosApiKey : androidApiKey;
  final appId = ios ? iosAppId : androidAppId;
  if (apiKey.isEmpty || appId.isEmpty) return null;
  return FirebaseOptions(
    apiKey: apiKey,
    appId: appId,
    messagingSenderId: senderId,
    projectId: projectId,
    iosBundleId: ios && iosBundleId.isNotEmpty ? iosBundleId : null,
  );
}
