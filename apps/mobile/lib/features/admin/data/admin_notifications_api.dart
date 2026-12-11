import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_api.dart';
import '../../../core/network/data_version.dart';
import '../../../core/network/paged.dart';
import 'admin_models.dart';

/// Announcements and delivery status (A7) and platform settings (A5),
/// plan.md Phase 7. Calls `/api/v1/admin/...`; the API allows admins only.

enum AnnouncementAudience {
  everyone('EVERYONE', 'Everyone'),
  students('STUDENTS', 'All students'),
  instructors('INSTRUCTORS', 'All instructors'),
  group('GROUP', 'One group');

  const AnnouncementAudience(this.wire, this.label);
  final String wire;
  final String label;

  static AnnouncementAudience parse(Object? value) => AnnouncementAudience
      .values
      .firstWhere((a) => a.wire == value, orElse: () => everyone);
}

@immutable
class DeliveryStats {
  const DeliveryStats({
    required this.recipients,
    required this.read,
    required this.pushed,
    required this.pending,
    required this.failed,
    required this.noPush,
  });

  factory DeliveryStats.fromJson(Map<String, dynamic> json) {
    int n(String key) => (json[key] as num?)?.toInt() ?? 0;
    return DeliveryStats(
      recipients: n('recipients'),
      read: n('read'),
      pushed: n('pushed'),
      pending: n('pending'),
      failed: n('failed'),
      noPush: n('noPush'),
    );
  }

  final int recipients;
  final int read;
  final int pushed;
  final int pending;
  final int failed;
  final int noPush;
}

@immutable
class Announcement {
  const Announcement({
    required this.id,
    required this.title,
    required this.body,
    required this.audience,
    required this.createdBy,
    required this.createdAt,
    required this.stats,
    this.groupId,
    this.groupName,
    this.dispatchedAt,
  });

  factory Announcement.fromJson(Map<String, dynamic> json) {
    final group = json['group'] as Map<String, dynamic>?;
    return Announcement(
      id: json['id'] as String,
      title: json['title'] as String,
      body: json['body'] as String,
      audience: AnnouncementAudience.parse(json['audience']),
      groupId: group?['id'] as String?,
      groupName: group?['name'] as String?,
      createdBy: PersonRef.fromJson(json['createdBy'] as Map<String, dynamic>),
      createdAt: DateTime.parse(json['createdAt'] as String),
      dispatchedAt: json['dispatchedAt'] == null
          ? null
          : DateTime.parse(json['dispatchedAt'] as String),
      stats: DeliveryStats.fromJson(json['stats'] as Map<String, dynamic>),
    );
  }

  final String id;
  final String title;
  final String body;
  final AnnouncementAudience audience;
  final String? groupId;
  final String? groupName;
  final PersonRef createdBy;
  final DateTime createdAt;
  final DateTime? dispatchedAt;
  final DeliveryStats stats;

  /// "Everyone", or the group's name.
  String get audienceLabel => audience == AnnouncementAudience.group
      ? (groupName ?? 'A group')
      : audience.label;

  bool get sending => dispatchedAt == null;
}

@immutable
class NotificationsSummary {
  const NotificationsSummary({
    required this.pushProvider,
    required this.notifications,
    required this.pushSent,
    required this.pushPending,
    required this.pushFailed,
    required this.pushSkipped,
    required this.activeDevices,
  });

  factory NotificationsSummary.fromJson(Map<String, dynamic> json) {
    final week = json['last7Days'] as Map<String, dynamic>;
    int n(String key) => (week[key] as num?)?.toInt() ?? 0;
    return NotificationsSummary(
      pushProvider: json['pushProvider'] as String? ?? 'none',
      notifications: n('notifications'),
      pushSent: n('pushSent'),
      pushPending: n('pushPending'),
      pushFailed: n('pushFailed'),
      pushSkipped: n('pushSkipped'),
      activeDevices: (json['activeDevices'] as num?)?.toInt() ?? 0,
    );
  }

  /// `fcm`, `log` (development) or `none` (pushes are skipped).
  final String pushProvider;
  final int notifications;
  final int pushSent;
  final int pushPending;
  final int pushFailed;
  final int pushSkipped;
  final int activeDevices;

  bool get pushConfigured => pushProvider == 'fcm';
}

@immutable
class PlatformSettingsValues {
  const PlatformSettingsValues({
    required this.attendanceThresholdPercent,
    required this.reminderOffsetsMinutes,
    required this.meetingCapacityDefault,
    required this.videoEnabled,
    this.retentionDays = const {},
  });

  factory PlatformSettingsValues.fromJson(Map<String, dynamic> json) =>
      PlatformSettingsValues(
        attendanceThresholdPercent: (json['attendanceThresholdPercent'] as num?)
            ?.toInt(),
        reminderOffsetsMinutes: [
          for (final value in json['reminderOffsetsMinutes'] as List)
            (value as num).toInt(),
        ],
        meetingCapacityDefault: (json['meetingCapacityDefault'] as num).toInt(),
        videoEnabled: json['videoEnabled'] as bool? ?? false,
        retentionDays: {
          for (final key in RetentionSetting.values)
            if (json[key.wire] case final num days) key: days.toInt(),
        },
      );

  final int? attendanceThresholdPercent;
  final List<int> reminderOffsetsMinutes;
  final int meetingCapacityDefault;
  final bool videoEnabled;

  /// How long the daily cleanup keeps each kind of record (UK GDPR).
  final Map<RetentionSetting, int> retentionDays;
}

/// The retention periods an admin can change (plan.md Phase 8).
enum RetentionSetting {
  notifications(
    'notificationRetentionDays',
    'Notifications',
    'Messages in people’s notification lists.',
  ),
  sessions(
    'sessionRetentionDays',
    'Ended sign-ins',
    'Signed-out devices in session history.',
  ),
  securityEvents(
    'securityEventRetentionDays',
    'Security records',
    'Failed sign-ins and other security checks.',
  ),
  rejectedAccounts(
    'rejectedAccountRetentionDays',
    'Rejected registrations',
    'Then their personal data is erased automatically.',
  );

  const RetentionSetting(this.wire, this.label, this.helper);
  final String wire;
  final String label;
  final String helper;
}

@immutable
class PlatformSettings {
  const PlatformSettings({
    required this.values,
    required this.defaults,
    required this.updated,
    required this.maxReminders,
    required this.maxCapacity,
    required this.videoAvailable,
    this.retentionLimits = const {},
  });

  factory PlatformSettings.fromJson(Map<String, dynamic> json) {
    final limits = json['limits'] as Map<String, dynamic>;
    final updated = <String, ({DateTime at, PersonRef? by})>{};
    (json['updated'] as Map<String, dynamic>? ?? {}).forEach((key, value) {
      final entry = value as Map<String, dynamic>;
      updated[key] = (
        at: DateTime.parse(entry['at'] as String),
        by: PersonRef.maybe(entry['by']),
      );
    });
    return PlatformSettings(
      values: PlatformSettingsValues.fromJson(
        json['values'] as Map<String, dynamic>,
      ),
      defaults: PlatformSettingsValues.fromJson(
        json['defaults'] as Map<String, dynamic>,
      ),
      updated: updated,
      maxReminders: (limits['maxReminders'] as num).toInt(),
      maxCapacity: (limits['maxCapacity'] as num).toInt(),
      videoAvailable: json['videoAvailable'] as bool? ?? false,
      retentionLimits: {
        for (final key in RetentionSetting.values)
          if ((limits['retention'] as Map?)?[key.wire] case final Map range)
            key: (
              min: (range['min'] as num).toInt(),
              max: (range['max'] as num).toInt(),
            ),
      },
    );
  }

  final PlatformSettingsValues values;
  final PlatformSettingsValues defaults;

  /// Per setting key: when it last changed and who changed it.
  final Map<String, ({DateTime at, PersonRef? by})> updated;
  final int maxReminders;
  final int maxCapacity;

  /// Allowed days for each retention setting the API knows.
  final Map<RetentionSetting, ({int min, int max})> retentionLimits;
  final bool videoAvailable;
}

class AdminNotificationsApi with EnvelopeCalls {
  AdminNotificationsApi(this.dio);

  @override
  final Dio dio;

  static const _path = '/api/v1/admin';

  Future<NotificationsSummary> summary() async => NotificationsSummary.fromJson(
    await callData((dio) => dio.get('$_path/notifications/summary')),
  );

  Future<Paged<Announcement>> announcements({int page = 1}) => callPage(
    '$_path/announcements',
    {'page': page, 'pageSize': 20},
    Announcement.fromJson,
  );

  Future<Announcement> announcement(String id) async => Announcement.fromJson(
    await callData((dio) => dio.get('$_path/announcements/$id')),
  );

  Future<Announcement> sendAnnouncement({
    required String title,
    required String body,
    required AnnouncementAudience audience,
    String? groupId,
  }) async => Announcement.fromJson(
    await callData(
      (dio) => dio.post(
        '$_path/announcements',
        data: {
          'title': title,
          'body': body,
          'audience': audience.wire,
          'groupId': ?groupId,
        },
      ),
    ),
  );

  Future<PlatformSettings> settings() async => PlatformSettings.fromJson(
    await callData((dio) => dio.get('$_path/settings')),
  );

  /// Only the settings that changed.
  Future<PlatformSettings> updateSettings(Map<String, Object?> changes) async =>
      PlatformSettings.fromJson(
        await callData((dio) => dio.patch('$_path/settings', data: changes)),
      );
}

final adminNotificationsApiProvider = Provider<AdminNotificationsApi>(
  (ref) => AdminNotificationsApi(ref.watch(authedDioProvider)),
);

final notificationsSummaryProvider =
    FutureProvider.autoDispose<NotificationsSummary>((ref) {
      ref.watch(dataVersionProvider);
      return ref.watch(adminNotificationsApiProvider).summary();
    });

final announcementProvider = FutureProvider.autoDispose
    .family<Announcement, String>((ref, id) {
      ref.watch(dataVersionProvider);
      return ref.watch(adminNotificationsApiProvider).announcement(id);
    });

final platformSettingsProvider = FutureProvider.autoDispose<PlatformSettings>((
  ref,
) {
  ref.watch(dataVersionProvider);
  return ref.watch(adminNotificationsApiProvider).settings();
});
