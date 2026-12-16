import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/network/app_failure.dart';
import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import 'data/notifications_api.dart';
import '../../core/utils/plural.dart';

/// Notifications (S6 / I11): everything the app has told this person,
/// newest first. Unread ones are bold with a dot; opening one marks it read
/// and goes to the class it is about.
class NotificationsScreen extends ConsumerStatefulWidget {
  const NotificationsScreen({super.key});

  @override
  ConsumerState<NotificationsScreen> createState() =>
      _NotificationsScreenState();
}

class _NotificationsScreenState extends ConsumerState<NotificationsScreen> {
  bool _unreadOnly = false;
  bool _markingAll = false;

  /// Opened here, shown as read without reloading the list.
  final _readHere = <String>{};

  Future<void> _markAllRead() async {
    setState(() => _markingAll = true);
    try {
      await ref.read(notificationsApiProvider).markAllRead();
      _readHere.clear();
      ref.read(dataVersionProvider.notifier).bump();
    } on AppFailure catch (failure) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text("Couldn't mark them read. ${failure.userMessage}"),
        ),
      );
    } finally {
      if (mounted) setState(() => _markingAll = false);
    }
  }

  void _open(AppNotification notification) {
    if (notification.unread && !_readHere.contains(notification.id)) {
      setState(() => _readHere.add(notification.id));
      unawaited(
        ref
            .read(notificationsApiProvider)
            .markRead(notification.id)
            // Refreshes the bell; the row already shows as read.
            .then<void>((_) => ref.invalidate(unreadCountProvider))
            .catchError((Object _) {
              if (mounted) setState(() => _readHere.remove(notification.id));
            }),
      );
    }
    final meetingId = notification.meetingId;
    final auth = ref.read(authControllerProvider);
    if (meetingId != null && auth is SignedIn) {
      unawaited(
        context.push(Routes.classDetail(auth.me.primaryRole, meetingId)),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final version = ref.watch(dataVersionProvider);
    final api = ref.watch(notificationsApiProvider);
    final unread = ref.watch(unreadCountProvider).value ?? 0;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Notifications'),
        actions: [
          // An icon with a name, not a text button: a text label doesn't
          // fit beside the title at large text sizes.
          if (unread > 0)
            IconButton(
              tooltip: _markingAll ? 'Marking all read' : 'Mark all read',
              icon: const Icon(LucideIcons.checkCheck, size: AppSize.iconMd),
              onPressed: _markingAll ? null : _markAllRead,
            ),
          const SizedBox(width: AppSpace.s2),
        ],
      ),
      body: SafeArea(
        bottom: false,
        child: PagedListView<AppNotification>(
          reloadKey: (_unreadOnly, version),
          fetch: (page) => api.list(page: page, unreadOnly: _unreadOnly),
          itemKey: (notification) => notification.id,
          countLabel: (count) => countOf(count, 'notification'),
          endIcon: LucideIcons.bell,
          header: FilterChips<bool>(
            label: 'Show',
            selected: _unreadOnly,
            onSelected: (value) => setState(() => _unreadOnly = value),
            options: const [
              FilterOption(false, 'All'),
              FilterOption(true, 'Unread'),
            ],
          ),
          footer:
              'Times are UK time. '
              'Choose which ones also come as a push in Settings.',
          empty: EmptyState(
            icon: LucideIcons.bell,
            title: _unreadOnly ? 'All caught up' : 'No notifications yet',
            message: _unreadOnly
                ? null
                : 'Class reminders, changes and news from the school '
                      'will appear here.',
          ),
          itemBuilder: (context, notification) => NotificationRow(
            notification: notification,
            read: !notification.unread || _readHere.contains(notification.id),
            onTap: () => _open(notification),
          ),
        ),
      ),
    );
  }
}

/// One notification: an icon for its kind, title, message and when.
class NotificationRow extends StatelessWidget {
  const NotificationRow({
    super.key,
    required this.notification,
    required this.read,
    required this.onTap,
    this.now,
  });

  final AppNotification notification;
  final bool read;
  final VoidCallback onTap;

  /// For tests; defaults to the current time.
  final DateTime? now;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final (icon, tone) = _look(notification.kind);
    final (fg, bg) = switch (tone) {
      StatusTone.danger => (colors.dangerText, colors.dangerBg),
      StatusTone.success => (colors.successText, colors.successBg),
      StatusTone.warning => (colors.warningText, colors.warningBg),
      StatusTone.info => (colors.infoText, colors.infoBg),
      StatusTone.neutral => (colors.textPrimary, colors.surfaceSecondary),
    };
    final when = notificationTime(notification.createdAt, now: now);

    return Semantics(
      button: true,
      label: [
        if (!read) 'Unread.',
        '${notification.title}.',
        notification.body,
        when,
      ].join(' '),
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 72),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.s4,
              AppSpace.s3,
              AppSpace.s3,
              AppSpace.s3,
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(color: bg, shape: BoxShape.circle),
                  alignment: Alignment.center,
                  child: Icon(icon, size: AppSize.iconSm, color: fg),
                ),
                const SizedBox(width: AppSpace.s3),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        notification.title,
                        style: read ? type.body : type.bodyStrong,
                      ),
                      const SizedBox(height: 2),
                      Text(
                        notification.body,
                        maxLines: 4,
                        overflow: TextOverflow.ellipsis,
                        style: type.subheadline.copyWith(
                          color: colors.textSecondary,
                        ),
                      ),
                      const SizedBox(height: AppSpace.s1),
                      Text(
                        when,
                        style: type.footnote.copyWith(
                          color: colors.textSecondary,
                        ),
                      ),
                    ],
                  ),
                ),
                SizedBox(
                  width: AppSpace.s5,
                  child: Padding(
                    padding: const EdgeInsets.only(top: 7),
                    child: AnimatedOpacity(
                      opacity: read ? 0 : 1,
                      duration: context.reduceMotion
                          ? Duration.zero
                          : AppMotion.standard,
                      child: Align(
                        alignment: Alignment.topRight,
                        child: Container(
                          width: 10,
                          height: 10,
                          decoration: BoxDecoration(
                            color: colors.info,
                            shape: BoxShape.circle,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  static (IconData, StatusTone) _look(NotificationKind kind) => switch (kind) {
    NotificationKind.meetingReminder => (
      LucideIcons.alarmClock,
      StatusTone.info,
    ),
    NotificationKind.meetingScheduled => (
      LucideIcons.calendarPlus,
      StatusTone.neutral,
    ),
    NotificationKind.meetingStarted => (LucideIcons.play, StatusTone.success),
    NotificationKind.meetingRescheduled => (
      LucideIcons.calendarClock,
      StatusTone.warning,
    ),
    NotificationKind.meetingCancelled => (
      LucideIcons.calendarX,
      StatusTone.danger,
    ),
    NotificationKind.accountApproved => (
      LucideIcons.badgeCheck,
      StatusTone.success,
    ),
    NotificationKind.accountRejected => (LucideIcons.userX, StatusTone.danger),
    NotificationKind.accountSuspended => (
      LucideIcons.shieldAlert,
      StatusTone.danger,
    ),
    NotificationKind.registrationSubmitted => (
      LucideIcons.userPlus,
      StatusTone.neutral,
    ),
    NotificationKind.announcement => (
      LucideIcons.megaphone,
      StatusTone.neutral,
    ),
    NotificationKind.other => (LucideIcons.bell, StatusTone.neutral),
  };
}

/// "Just now", "5 min ago", "Today, 18:00", "Yesterday, 09:15", then the
/// date: all in UK time.
String notificationTime(DateTime instant, {DateTime? now}) {
  final current = now ?? DateTime.now();
  final age = current.difference(instant);
  if (age.inMinutes < 1) return 'Just now';
  if (age.inMinutes < 60) return '${age.inMinutes} min ago';
  final day = UkTime.toLondon(instant);
  final today = UkTime.toLondon(current);
  final dayStart = DateTime(day.year, day.month, day.day);
  final todayStart = DateTime(today.year, today.month, today.day);
  final days = todayStart.difference(dayStart).inDays;
  if (days == 0) return 'Today, ${UkTime.time(instant)}';
  if (days == 1) return 'Yesterday, ${UkTime.time(instant)}';
  if (day.year != today.year) {
    return '${UkTime.date(instant)}, ${UkTime.time(instant)}';
  }
  return UkTime.dateTime(instant);
}

/// The bell in the Home top bar, with the unread count.
class NotificationsBell extends ConsumerWidget {
  const NotificationsBell({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = context.colors;
    final count = ref.watch(unreadCountProvider).value ?? 0;
    final label = count == 0 ? 'Notifications' : 'Notifications, $count unread';

    void open() {
      final auth = ref.read(authControllerProvider);
      if (auth is SignedIn) {
        unawaited(context.push(Routes.notifications(auth.me.primaryRole)));
      }
    }

    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      onTap: open,
      child: Tooltip(
        message: label,
        child: GlassRoundButton(
          onTap: open,
          child: CountBadge(
            count: count,
            child: Icon(
              LucideIcons.bell,
              size: AppSize.iconLg,
              color: colors.textPrimary,
            ),
          ),
        ),
      ),
    );
  }
}
