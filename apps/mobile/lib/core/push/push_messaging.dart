import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Push notifications as the app sees them (plan.md Phase 7). The Firebase
/// implementation is in `firebase_push_messaging.dart`; builds without a
/// Firebase project (and tests) use [DisabledPushMessaging], so the app
/// still works with the in-app notification list alone.

/// Whether the phone lets this app show notifications.
enum PushPermission {
  /// Not asked yet (iOS, Android 13+).
  notDetermined,
  granted,
  denied,

  /// This build has no push (no Firebase project configured).
  unavailable,
}

/// A push the app received or the person tapped. Only IDs travel in it;
/// the app loads the details from the API.
@immutable
class PushMessage {
  const PushMessage({
    required this.type,
    this.title,
    this.body,
    this.meetingId,
    this.notificationId,
  });

  factory PushMessage.fromData(
    Map<String, dynamic> data, {
    String? title,
    String? body,
  }) => PushMessage(
    type: data['type'] as String? ?? '',
    title: title,
    body: body,
    meetingId: data['meetingId'] as String?,
    notificationId: data['notificationId'] as String?,
  );

  final String type;
  final String? title;
  final String? body;
  final String? meetingId;
  final String? notificationId;
}

abstract class PushMessaging {
  /// False when this build has no push at all.
  bool get available;

  /// `ANDROID` or `IOS`, as the API expects.
  String get platform;

  Future<PushPermission> permission();

  /// Shows the system prompt where the OS has one. Returns the result.
  Future<PushPermission> requestPermission();

  /// This install's FCM token, or null when push is off or unavailable.
  Future<String?> token();

  Stream<String> get onTokenRefresh;

  /// Pushes that arrive while the app is open (the OS shows nothing).
  Stream<PushMessage> get onForegroundMessage;

  /// Pushes the person tapped while the app was in the background.
  Stream<PushMessage> get onOpened;

  /// The push that launched the app from closed, if any (read once).
  Future<PushMessage?> initialMessage();
}

/// No push: the default, and what tests use unless they replace it.
class DisabledPushMessaging implements PushMessaging {
  const DisabledPushMessaging();

  @override
  bool get available => false;

  @override
  String get platform =>
      defaultTargetPlatform == TargetPlatform.iOS ? 'IOS' : 'ANDROID';

  @override
  Future<PushPermission> permission() async => PushPermission.unavailable;

  @override
  Future<PushPermission> requestPermission() async =>
      PushPermission.unavailable;

  @override
  Future<String?> token() async => null;

  @override
  Stream<String> get onTokenRefresh => const Stream.empty();

  @override
  Stream<PushMessage> get onForegroundMessage => const Stream.empty();

  @override
  Stream<PushMessage> get onOpened => const Stream.empty();

  @override
  Future<PushMessage?> initialMessage() async => null;
}

/// Overridden in `main.dart` with Firebase when the build is configured.
final pushMessagingProvider = Provider<PushMessaging>(
  (ref) => const DisabledPushMessaging(),
);
