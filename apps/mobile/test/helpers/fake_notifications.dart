import 'dart:async';

import 'package:dio/dio.dart';
import 'package:musa_theory/core/network/paged.dart';
import 'package:musa_theory/core/push/push_messaging.dart';
import 'package:musa_theory/features/admin/data/admin_models.dart';
import 'package:musa_theory/features/admin/data/admin_notifications_api.dart';
import 'package:musa_theory/features/notifications/data/notifications_api.dart';

/// In-memory [NotificationsApi]: a person's notifications, preferences and
/// registered push tokens. Every call is recorded in [calls].
class FakeNotificationsApi extends NotificationsApi {
  FakeNotificationsApi() : super(Dio());

  final calls = <String>[];
  final items = <AppNotification>[];
  final registeredTokens = <(String token, String platform)>[];
  NotificationPreferences prefs = const NotificationPreferences(
    classReminders: true,
    classChanges: true,
    announcements: true,
  );
  int _next = 1;

  /// Adds a notification, newest first.
  AppNotification add({
    String? id,
    NotificationKind kind = NotificationKind.meetingReminder,
    required String title,
    String body = 'Today at 18:00 (UK time) · Tuesday evenings',
    String? meetingId,
    bool read = false,
    DateTime? at,
  }) {
    final when = at ?? DateTime.now().subtract(const Duration(minutes: 5));
    final notification = AppNotification(
      id: id ?? 'n-${_next++}',
      kind: kind,
      title: title,
      body: body,
      meetingId: meetingId,
      readAt: read ? when : null,
      createdAt: when,
    );
    items.insert(0, notification);
    return notification;
  }

  @override
  Future<Paged<AppNotification>> list({
    int page = 1,
    bool unreadOnly = false,
  }) async {
    calls.add('list${unreadOnly ? ' unread' : ''}');
    final shown = [
      for (final item in items)
        if (!unreadOnly || item.unread) item,
    ];
    return Paged(
      items: shown,
      page: 1,
      pageSize: NotificationsApi.pageSize,
      total: shown.length,
      totalPages: 1,
    );
  }

  @override
  Future<int> unreadCount() async => items.where((n) => n.unread).length;

  @override
  Future<AppNotification> markRead(String notificationId) async {
    calls.add('read $notificationId');
    final index = items.indexWhere((n) => n.id == notificationId);
    items[index] = items[index].markedRead(DateTime.now());
    return items[index];
  }

  @override
  Future<int> markAllRead() async {
    calls.add('read all');
    var updated = 0;
    for (var i = 0; i < items.length; i++) {
      if (items[i].unread) {
        items[i] = items[i].markedRead(DateTime.now());
        updated++;
      }
    }
    return updated;
  }

  @override
  Future<NotificationPreferences> preferences() async => prefs;

  @override
  Future<NotificationPreferences> updatePreferences(
    Map<String, bool> changes,
  ) async {
    calls.add('preferences $changes');
    prefs = NotificationPreferences(
      classReminders: changes['classReminders'] ?? prefs.classReminders,
      classChanges: changes['classChanges'] ?? prefs.classChanges,
      announcements: changes['announcements'] ?? prefs.announcements,
    );
    return prefs;
  }

  @override
  Future<void> registerPushToken(String token, String platform) async {
    calls.add('register $token');
    registeredTokens.add((token, platform));
  }

  @override
  Future<void> unregisterPushToken(String token) async {
    calls.add('unregister $token');
  }
}

/// Scripted push layer: tests set the permission answer and push messages
/// in through the stream controllers.
class FakePushMessaging implements PushMessaging {
  PushPermission current = PushPermission.notDetermined;

  /// What the system prompt answers.
  PushPermission answer = PushPermission.granted;
  String? currentToken = 'fcm-token-1';
  PushMessage? launchedFrom;
  int prompts = 0;

  final tokens = StreamController<String>.broadcast();
  final foreground = StreamController<PushMessage>.broadcast();
  final opened = StreamController<PushMessage>.broadcast();

  @override
  bool get available => true;

  @override
  String get platform => 'ANDROID';

  @override
  Future<PushPermission> permission() async => current;

  @override
  Future<PushPermission> requestPermission() async {
    prompts++;
    return current = answer;
  }

  @override
  Future<String?> token() async =>
      current == PushPermission.granted ? currentToken : null;

  @override
  Stream<String> get onTokenRefresh => tokens.stream;

  @override
  Stream<PushMessage> get onForegroundMessage => foreground.stream;

  @override
  Stream<PushMessage> get onOpened => opened.stream;

  @override
  Future<PushMessage?> initialMessage() async {
    final message = launchedFrom;
    launchedFrom = null;
    return message;
  }

  final dismissed = <String>[];

  @override
  Future<void> dismissClass(String meetingId) async => dismissed.add(meetingId);
}

const _admin = PersonRef(id: 'admin-1', name: 'Sam Patel');

DeliveryStats stats({
  int recipients = 0,
  int read = 0,
  int pushed = 0,
  int pending = 0,
  int failed = 0,
  int noPush = 0,
}) => DeliveryStats(
  recipients: recipients,
  read: read,
  pushed: pushed,
  pending: pending,
  failed: failed,
  noPush: noPush,
);

/// In-memory [AdminNotificationsApi] for A5 and A7.
class FakeAdminNotificationsApi extends AdminNotificationsApi {
  FakeAdminNotificationsApi() : super(Dio());

  final calls = <String>[];
  final sent = <Announcement>[];
  final settingsChanges = <Map<String, Object?>>[];
  String pushProvider = 'log';

  /// The server has video (LiveKit) set up.
  bool videoAvailable = true;

  /// When announcements are sent. Tests that compare pictures fix it.
  DateTime Function() clock = DateTime.now;
  PlatformSettingsValues values = const PlatformSettingsValues(
    retentionDays: _retentionDefaults,
    attendanceThresholdPercent: null,
    reminderOffsetsMinutes: [1440, 60],
    meetingCapacityDefault: 150,
    videoEnabled: false,
  );
  final updated = <String, ({DateTime at, PersonRef? by})>{};

  @override
  Future<NotificationsSummary> summary() async => NotificationsSummary(
    pushProvider: pushProvider,
    notifications: 42,
    pushSent: 30,
    pushPending: 0,
    pushFailed: 1,
    pushSkipped: 11,
    activeDevices: 18,
  );

  @override
  Future<Paged<Announcement>> announcements({int page = 1}) async => Paged(
    items: sent.reversed.toList(),
    page: 1,
    pageSize: 20,
    total: sent.length,
    totalPages: 1,
  );

  @override
  Future<Announcement> announcement(String id) async =>
      sent.firstWhere((a) => a.id == id);

  @override
  Future<Announcement> sendAnnouncement({
    required String title,
    required String body,
    required AnnouncementAudience audience,
    String? groupId,
  }) async {
    calls.add('send ${audience.wire} $title');
    final announcement = Announcement(
      id: 'a-${sent.length + 1}',
      title: title,
      body: body,
      audience: audience,
      groupId: groupId,
      groupName: groupId == null ? null : 'Tuesday evenings',
      createdBy: _admin,
      createdAt: clock(),
      dispatchedAt: clock(),
      stats: stats(recipients: 30, read: 4, pushed: 25, noPush: 5),
    );
    sent.add(announcement);
    return announcement;
  }

  @override
  Future<PlatformSettings> settings() async => PlatformSettings(
    values: values,
    defaults: const PlatformSettingsValues(
      attendanceThresholdPercent: null,
      reminderOffsetsMinutes: [1440, 60],
      meetingCapacityDefault: 150,
      videoEnabled: false,
    ),
    updated: Map.of(updated),
    maxReminders: 3,
    maxCapacity: 1000,
    videoAvailable: videoAvailable,
    retentionLimits: const {
      RetentionSetting.notifications: (min: 30, max: 1825),
      RetentionSetting.sessions: (min: 30, max: 730),
      RetentionSetting.securityEvents: (min: 90, max: 1825),
      RetentionSetting.rejectedAccounts: (min: 30, max: 730),
    },
  );

  @override
  Future<PlatformSettings> updateSettings(Map<String, Object?> changes) async {
    settingsChanges.add(changes);
    values = PlatformSettingsValues(
      attendanceThresholdPercent:
          changes.containsKey('attendanceThresholdPercent')
          ? changes['attendanceThresholdPercent'] as int?
          : values.attendanceThresholdPercent,
      reminderOffsetsMinutes:
          (changes['reminderOffsetsMinutes'] as List<int>?) ??
          values.reminderOffsetsMinutes,
      meetingCapacityDefault:
          (changes['meetingCapacityDefault'] as int?) ??
          values.meetingCapacityDefault,
      videoEnabled: (changes['videoEnabled'] as bool?) ?? values.videoEnabled,
      retentionDays: {
        for (final key in RetentionSetting.values)
          key: (changes[key.wire] as int?) ?? values.retentionDays[key]!,
      },
    );
    for (final key in changes.keys) {
      updated[key] = (at: DateTime.now(), by: _admin);
    }
    return settings();
  }
}

const _retentionDefaults = {
  RetentionSetting.notifications: 365,
  RetentionSetting.sessions: 90,
  RetentionSetting.securityEvents: 365,
  RetentionSetting.rejectedAccounts: 180,
};
