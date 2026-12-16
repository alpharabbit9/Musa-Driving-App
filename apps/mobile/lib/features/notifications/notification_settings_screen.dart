import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/app_failure.dart';
import '../../core/push/phone_settings.dart';
import '../../core/push/push_coordinator.dart';
import '../../core/push/push_messaging.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'data/notifications_api.dart';

/// Settings → Notifications: whether this phone allows notifications, and
/// which kinds also arrive as a push. Everything still appears in the
/// Notifications list; account messages always push.
class NotificationSettingsScreen extends ConsumerStatefulWidget {
  const NotificationSettingsScreen({super.key});

  @override
  ConsumerState<NotificationSettingsScreen> createState() =>
      _NotificationSettingsScreenState();
}

class _NotificationSettingsScreenState
    extends ConsumerState<NotificationSettingsScreen> {
  /// Switches flipped here, shown at once while the API saves them.
  final _pending = <String, bool>{};
  bool _asking = false;

  /// Coming back from the phone's Settings re-reads the permission, so the
  /// screen shows at once whether notifications were turned back on.
  late final AppLifecycleListener _lifecycle = AppLifecycleListener(
    onResume: () async {
      ref.invalidate(pushPermissionProvider);
      final now = await ref.read(pushPermissionProvider.future);
      if (mounted && now == PushPermission.granted) {
        await ref.read(pushCoordinatorProvider).registerIfAllowed();
      }
    },
  );

  @override
  void initState() {
    super.initState();
    _lifecycle;
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  Future<void> _openPhoneSettings() async {
    final opened = await ref
        .read(phoneSettingsProvider)
        .openNotificationSettings();
    if (opened || !mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        const SnackBar(
          content: Text(
            "Couldn't open Settings. Open your phone's Settings, then Apps, "
            'then Musa Theory.',
          ),
        ),
      );
  }

  Future<void> _set(String key, bool value) async {
    setState(() => _pending[key] = value);
    try {
      await ref.read(notificationsApiProvider).updatePreferences({key: value});
      ref.invalidate(notificationPreferencesProvider);
      await ref.read(notificationPreferencesProvider.future);
    } on AppFailure catch (failure) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text("Couldn't save that. ${failure.userMessage}")),
      );
    } finally {
      if (mounted) setState(() => _pending.remove(key));
    }
  }

  Future<void> _allow() async {
    setState(() => _asking = true);
    try {
      await ref.read(pushMessagingProvider).requestPermission();
      await ref.read(pushCoordinatorProvider).registerIfAllowed();
      ref.invalidate(pushPermissionProvider);
    } finally {
      if (mounted) setState(() => _asking = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final preferences = ref.watch(notificationPreferencesProvider);
    final permission = ref.watch(pushPermissionProvider).value;

    return Scaffold(
      appBar: AppBar(title: const Text('Notifications')),
      body: SafeArea(
        bottom: false,
        child: AsyncBody(
          value: preferences,
          onRetry: () => ref.invalidate(notificationPreferencesProvider),
          builder: (context, prefs) {
            bool value(String key, bool saved) => _pending[key] ?? saved;
            final pushOff = permission != PushPermission.granted;

            return ListView(
              padding: EdgeInsets.fromLTRB(
                AppSpace.pageInset,
                AppSpace.s4,
                AppSpace.pageInset,
                AppSpace.s8 + context.bottomInset,
              ),
              children: [
                GroupedSection(
                  header: 'This phone',
                  footer: switch (permission) {
                    PushPermission.denied =>
                      'Notifications are turned off for Musa Theory, so class '
                          'reminders can’t reach you. Turn them on in your '
                          'phone’s Settings, then come back here.',
                    PushPermission.unavailable =>
                      'Push notifications aren’t available in this version of '
                          'the app. You’ll still see everything in '
                          'Notifications.',
                    _ => null,
                  },
                  children: [
                    if (permission == PushPermission.notDetermined)
                      ListRow(
                        title: _asking ? 'Asking…' : 'Allow notifications',
                        subtitle: 'So reminders reach you before class',
                        leadingIcon: LucideIcons.bellRing,
                        onTap: _asking ? null : _allow,
                      )
                    else
                      ListRow(
                        title: 'Push notifications',
                        leadingIcon: pushOff
                            ? LucideIcons.bellOff
                            : LucideIcons.bell,
                        value: switch (permission) {
                          PushPermission.granted => 'On',
                          PushPermission.denied => 'Off',
                          PushPermission.unavailable => 'Not available',
                          _ => '…',
                        },
                      ),
                    if (permission == PushPermission.denied)
                      ListRow(
                        title: 'Open phone settings',
                        subtitle: 'Turn on notifications for Musa Theory',
                        leadingIcon: LucideIcons.settings,
                        trailing: Icon(
                          LucideIcons.externalLink,
                          size: AppSize.iconMd,
                          color: context.colors.textTertiary,
                        ),
                        onTap: _openPhoneSettings,
                      ),
                  ],
                ),
                const SizedBox(height: AppSpace.sectionGap),
                GroupedSection(
                  header: 'Send me a push for',
                  footer:
                      'Turning one off only stops the push. It still appears '
                      'in Notifications. Messages about your account are '
                      'always sent.',
                  children: [
                    AppSwitchRow(
                      title: 'Class reminders',
                      subtitle: 'Before each of your classes starts',
                      leadingIcon: LucideIcons.alarmClock,
                      value: value('classReminders', prefs.classReminders),
                      onChanged: (on) => _set('classReminders', on),
                    ),
                    AppSwitchRow(
                      title: 'Class changes',
                      subtitle: 'New, moved, cancelled or started classes',
                      leadingIcon: LucideIcons.calendarClock,
                      value: value('classChanges', prefs.classChanges),
                      onChanged: (on) => _set('classChanges', on),
                    ),
                    AppSwitchRow(
                      title: 'Announcements',
                      subtitle: 'News from the school',
                      leadingIcon: LucideIcons.megaphone,
                      value: value('announcements', prefs.announcements),
                      onChanged: (on) => _set('announcements', on),
                    ),
                  ],
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}
