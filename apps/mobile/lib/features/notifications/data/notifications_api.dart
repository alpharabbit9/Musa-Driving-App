import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_api.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/data_version.dart';
import '../../../core/network/paged.dart';

/// Calls to `/api/v1/notifications` (plan.md Phase 7, S6/I11): the signed-in
/// person's own notifications, push token and push preferences.

/// What a notification is about. Unknown types still show, as [other].
enum NotificationKind {
  accountApproved('account.approved'),
  accountRejected('account.rejected'),
  accountSuspended('account.suspended'),
  registrationSubmitted('registration.submitted'),
  meetingScheduled('meeting.scheduled'),
  meetingStarted('meeting.started'),
  meetingRescheduled('meeting.rescheduled'),
  meetingCancelled('meeting.cancelled'),
  meetingReminder('meeting.reminder'),
  announcement('announcement'),
  other('');

  const NotificationKind(this.wire);
  final String wire;

  static NotificationKind parse(Object? value) => NotificationKind.values
      .firstWhere((kind) => kind.wire == value, orElse: () => other);
}

@immutable
class AppNotification {
  const AppNotification({
    required this.id,
    required this.kind,
    required this.title,
    required this.body,
    required this.createdAt,
    this.meetingId,
    this.readAt,
  });

  factory AppNotification.fromJson(Map<String, dynamic> json) =>
      AppNotification(
        id: json['id'] as String,
        kind: NotificationKind.parse(json['type']),
        title: json['title'] as String,
        body: json['body'] as String,
        meetingId: json['meetingId'] as String?,
        readAt: json['readAt'] == null
            ? null
            : DateTime.parse(json['readAt'] as String),
        createdAt: DateTime.parse(json['createdAt'] as String),
      );

  final String id;
  final NotificationKind kind;
  final String title;
  final String body;
  final String? meetingId;
  final DateTime? readAt;
  final DateTime createdAt;

  bool get unread => readAt == null;

  AppNotification markedRead(DateTime at) => AppNotification(
    id: id,
    kind: kind,
    title: title,
    body: body,
    meetingId: meetingId,
    readAt: readAt ?? at,
    createdAt: createdAt,
  );
}

/// Push switches (Settings → Notifications). They mute the push only.
@immutable
class NotificationPreferences {
  const NotificationPreferences({
    required this.classReminders,
    required this.classChanges,
    required this.announcements,
  });

  factory NotificationPreferences.fromJson(Map<String, dynamic> json) =>
      NotificationPreferences(
        classReminders: json['classReminders'] as bool? ?? true,
        classChanges: json['classChanges'] as bool? ?? true,
        announcements: json['announcements'] as bool? ?? true,
      );

  final bool classReminders;
  final bool classChanges;
  final bool announcements;
}

class NotificationsApi with EnvelopeCalls {
  NotificationsApi(this.dio);

  @override
  final Dio dio;

  static const _path = '/api/v1/notifications';
  static const pageSize = 30;

  Future<Paged<AppNotification>> list({
    int page = 1,
    bool unreadOnly = false,
  }) => callPage(_path, {
    'page': page,
    'pageSize': pageSize,
    if (unreadOnly) 'unread': 'true',
  }, AppNotification.fromJson);

  Future<int> unreadCount() async {
    final data = await callData((dio) => dio.get('$_path/unread-count'));
    return (data['unread'] as num?)?.toInt() ?? 0;
  }

  Future<AppNotification> markRead(String notificationId) async =>
      AppNotification.fromJson(
        await callData((dio) => dio.post('$_path/$notificationId/read')),
      );

  Future<int> markAllRead() async {
    final data = await callData((dio) => dio.post('$_path/read-all'));
    return (data['updated'] as num?)?.toInt() ?? 0;
  }

  Future<NotificationPreferences> preferences() async =>
      NotificationPreferences.fromJson(
        await callData((dio) => dio.get('$_path/preferences')),
      );

  /// Only the switches that changed.
  Future<NotificationPreferences> updatePreferences(
    Map<String, bool> changes,
  ) async => NotificationPreferences.fromJson(
    await callData((dio) => dio.patch('$_path/preferences', data: changes)),
  );

  Future<void> registerPushToken(String token, String platform) async {
    await callData(
      (dio) => dio.post(
        '$_path/push-tokens',
        data: {'token': token, 'platform': platform},
      ),
    );
  }

  Future<void> unregisterPushToken(String token) async {
    try {
      await dio.post<void>(
        '$_path/push-tokens/unregister',
        data: {'token': token},
      );
    } catch (error) {
      throw mapDioException(error);
    }
  }
}

final notificationsApiProvider = Provider<NotificationsApi>(
  (ref) => NotificationsApi(ref.watch(authedDioProvider)),
);

/// The badge on the bell. Reloads after any change and after a push.
final unreadCountProvider = FutureProvider.autoDispose<int>((ref) {
  ref.watch(dataVersionProvider);
  return ref.watch(notificationsApiProvider).unreadCount();
});

final notificationPreferencesProvider =
    FutureProvider.autoDispose<NotificationPreferences>(
      (ref) => ref.watch(notificationsApiProvider).preferences(),
    );
