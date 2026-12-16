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

/// A push the app received or the person tapped. Ids, and for a class its
/// name, group and times; anything else the app loads from the API.
@immutable
class PushMessage {
  const PushMessage({
    required this.type,
    this.title,
    this.body,
    this.meetingId,
    this.notificationId,
    this.meetingTitle,
    this.groupName,
    this.startsAt,
    this.endsAt,
    this.join = false,
  });

  static const meetingStarted = 'meeting.started';

  factory PushMessage.fromData(
    Map<String, dynamic> data, {
    String? title,
    String? body,
  }) => PushMessage(
    type: data['type'] as String? ?? '',
    // Android pushes are data only, with their text in the data too.
    title: title ?? data['title'] as String?,
    body: body ?? data['body'] as String?,
    meetingId: _id(data['meetingId']),
    notificationId: _id(data['notificationId']),
    meetingTitle: data['meetingTitle'] as String?,
    groupName: data['groupName'] as String?,
    startsAt: DateTime.tryParse(data['startsAt'] as String? ?? ''),
    endsAt: DateTime.tryParse(data['endsAt'] as String? ?? ''),
    join: data['join'] == 'true',
  );

  /// Ids become part of a route, so nothing else may pass for one.
  static String? _id(Object? value) =>
      value is String && RegExp(r'^[\w-]{1,64}$').hasMatch(value)
      ? value
      : null;

  final String type;
  final String? title;
  final String? body;
  final String? meetingId;
  final String? notificationId;
  final String? meetingTitle;
  final String? groupName;
  final DateTime? startsAt;
  final DateTime? endsAt;

  /// They tapped "Join class", not just the notification.
  final bool join;

  /// The same push, after tapping its Join button.
  PushMessage joining() => PushMessage(
    type: type,
    title: title,
    body: body,
    meetingId: meetingId,
    notificationId: notificationId,
    meetingTitle: meetingTitle,
    groupName: groupName,
    startsAt: startsAt,
    endsAt: endsAt,
    join: true,
  );

  /// A class anyone in the group can join right now.
  bool get isLiveClass => type == meetingStarted && meetingId != null;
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

  /// Clears a class's notification from the phone: they are in the class.
  Future<void> dismissClass(String meetingId);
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

  @override
  Future<void> dismissClass(String meetingId) async {}
}

/// Overridden in `main.dart` with Firebase when the build is configured.
final pushMessagingProvider = Provider<PushMessaging>(
  (ref) => const DisabledPushMessaging(),
);
