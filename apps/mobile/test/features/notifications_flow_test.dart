import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/app.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/push/push_coordinator.dart';
import 'package:musa_theory/core/push/push_messaging.dart';
import 'package:musa_theory/core/router/app_router.dart';
import 'package:musa_theory/core/router/routes.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/admin/data/admin_api.dart';
import 'package:musa_theory/features/admin/data/admin_notifications_api.dart';
import 'package:musa_theory/features/admin/platform_settings_screen.dart';
import 'package:musa_theory/features/courses/data/courses_api.dart';
import 'package:musa_theory/features/notifications/data/notifications_api.dart';
import 'package:musa_theory/features/notifications/notifications_screen.dart';

import '../helpers/fake_admin.dart';
import '../helpers/fake_auth.dart';
import '../helpers/fake_courses.dart';
import '../helpers/fake_meetings.dart';
import '../helpers/fake_notifications.dart';

/// Notifications, push and platform settings (plan.md Phase 7) in the real
/// app, over fake APIs and a fake push layer.
void main() {
  setUpAll(UkTime.initialise);

  late FakeAuthApi auth;
  late FakeSecureStore store;
  late FakeCoursesApi courses;
  late FakeMeetingsApi meetings;
  late FakeNotificationsApi notifications;
  late FakeAdminNotificationsApi adminNotifications;
  late FakePushMessaging push;

  final summerEvening = DateTime.utc(2027, 6, 15, 17, 30);

  void signInAs(Role role) {
    auth = FakeAuthApi()..onMe = () => fakeMe(roles: [role]);
  }

  setUp(() {
    signInAs(Role.student);
    store = FakeSecureStore()..seedTokens();
    courses = FakeCoursesApi();
    meetings = FakeMeetingsApi()
      ..add(id: 'm-1', title: 'Road signs', startsAt: summerEvening);
    notifications = FakeNotificationsApi();
    adminNotifications = FakeAdminNotificationsApi();
    push = FakePushMessaging();
  });

  Future<void> pump(WidgetTester tester) async {
    tester.view.physicalSize = const Size(1200, 7200);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpMusaApp(
      auth,
      store,
      meetings: meetings,
      notifications: notifications,
      overrides: [
        adminApiProvider.overrideWithValue(FakeAdminApi()),
        coursesApiProvider.overrideWithValue(courses),
        adminNotificationsApiProvider.overrideWithValue(adminNotifications),
        pushMessagingProvider.overrideWithValue(push),
      ],
    );
  }

  ProviderContainer container(WidgetTester tester) =>
      ProviderScope.containerOf(tester.element(find.byType(MusaApp)));

  Future<void> go(WidgetTester tester, String location) async {
    container(tester).read(appRouterProvider).go(location);
    await tester.pumpSteps();
  }

  testWidgets('the bell shows the unread count; opening a reminder marks '
      'it read and opens the class', (tester) async {
    notifications
      ..add(title: 'Class reminder: Road signs', meetingId: 'm-1')
      ..add(
        kind: NotificationKind.announcement,
        title: 'Office closed on Friday',
        body: 'We reopen on Monday.',
      )
      ..add(title: 'Old news', read: true);
    await pump(tester);

    expect(find.bySemanticsLabel('Notifications, 2 unread'), findsOneWidget);

    await tester.tap(find.bySemanticsLabel('Notifications, 2 unread'));
    await tester.pumpSteps();
    expect(find.text('Notifications'), findsWidgets);
    expect(find.text('Office closed on Friday'), findsOneWidget);
    expect(
      find.bySemanticsLabel(RegExp(r'^Unread\. Class reminder: Road signs')),
      findsOneWidget,
    );
    expect(find.bySemanticsLabel(RegExp(r'^Old news')), findsOneWidget);

    await tester.tap(find.text('Class reminder: Road signs'));
    await tester.pumpSteps();
    expect(notifications.calls, contains('read ${notifications.items[2].id}'));
    expect(find.text('Tuesday 15 June 2027'), findsOneWidget);
  });

  testWidgets('Mark all read clears the list and the badge', (tester) async {
    notifications
      ..add(title: 'Class cancelled: Road signs', meetingId: 'm-1')
      ..add(title: 'You’re approved', kind: NotificationKind.accountApproved);
    await pump(tester);
    await go(tester, Routes.notifications(Role.student));

    await tapLabel(tester, 'Mark all read');
    expect(notifications.calls, contains('read all'));
    expect(find.text('Mark all read'), findsNothing);
    expect(find.bySemanticsLabel(RegExp(r'^Unread\.')), findsNothing);

    await tapLabel(tester, 'Unread');
    expect(find.text('All caught up'), findsOneWidget);
  });

  testWidgets('after sign-in the app asks once for permission and registers '
      'the token, again when it changes', (tester) async {
    await pump(tester);

    expect(push.prompts, 1);
    expect(notifications.registeredTokens, [('fcm-token-1', 'ANDROID')]);

    push
      ..currentToken = 'fcm-token-2'
      ..tokens.add('fcm-token-2');
    await tester.pumpSteps();
    expect(notifications.registeredTokens.last, ('fcm-token-2', 'ANDROID'));
    expect(push.prompts, 1);
  });

  testWidgets('no permission → nothing is registered', (tester) async {
    push.answer = PushPermission.denied;
    await pump(tester);
    expect(push.prompts, 1);
    expect(notifications.registeredTokens, isEmpty);

    await go(tester, Routes.notificationSettings);
    expect(find.text('Off'), findsOneWidget);
    expect(
      find.textContaining('turn them on in your phone’s Settings'),
      findsOneWidget,
    );
  });

  testWidgets('a push while the app is open shows a banner that opens the '
      'class', (tester) async {
    await pump(tester);
    notifications.add(title: 'Class time changed: Road signs', id: 'n-9');

    push.foreground.add(
      const PushMessage(
        type: 'meeting.rescheduled',
        title: 'Class time changed: Road signs',
        body: 'Now Tue 15 Jun, 18:30–19:30 (UK time)',
        meetingId: 'm-1',
        notificationId: 'n-9',
      ),
    );
    await tester.pumpSteps();
    expect(
      find.textContaining('Class time changed: Road signs'),
      findsOneWidget,
    );
    // The badge refreshed.
    expect(find.bySemanticsLabel('Notifications, 1 unread'), findsOneWidget);

    await tester.tap(find.text('View'));
    await tester.pumpSteps();
    expect(notifications.calls, contains('read n-9'));
    expect(find.text('Tuesday 15 June 2027'), findsOneWidget);
  });

  testWidgets('tapping a push (cancellation) opens the class', (tester) async {
    await pump(tester);
    push.opened.add(
      const PushMessage(type: 'meeting.cancelled', meetingId: 'm-1'),
    );
    await tester.pumpSteps();
    expect(find.text('Tuesday 15 June 2027'), findsOneWidget);
  });

  testWidgets('a push that launched the app opens once signed in', (
    tester,
  ) async {
    push.launchedFrom = const PushMessage(
      type: 'announcement',
      title: 'Office closed',
    );
    notifications.add(
      kind: NotificationKind.announcement,
      title: 'Office closed',
      body: 'Back on Monday.',
    );
    await pump(tester);
    expect(find.text('Back on Monday.'), findsOneWidget);
  });

  testWidgets('Settings → Notifications: switches save only the push choice', (
    tester,
  ) async {
    push.current = PushPermission.granted;
    await pump(tester);
    await go(tester, Routes.settings);
    await tapLabel(tester, 'Notifications');

    expect(find.text('Push notifications'), findsOneWidget);
    expect(find.text('On'), findsOneWidget);

    await tester.tap(find.text('Class reminders'));
    await tester.pumpSteps();
    expect(
      notifications.calls,
      contains('preferences {classReminders: false}'),
    );
    expect(notifications.prefs.classReminders, isFalse);
    expect(notifications.prefs.classChanges, isTrue);
  });

  testWidgets('Settings → Notifications offers the prompt when not asked yet', (
    tester,
  ) async {
    push.answer = PushPermission.notDetermined;
    await pump(tester);
    await go(tester, Routes.notificationSettings);
    expect(find.text('Allow notifications'), findsOneWidget);

    push.answer = PushPermission.granted;
    await tapLabel(tester, 'Allow notifications');
    expect(find.text('On'), findsOneWidget);
    expect(notifications.registeredTokens, [('fcm-token-1', 'ANDROID')]);
  });

  group('admin', () {
    setUp(() => signInAs(Role.admin));

    testWidgets('sends an announcement and sees how it was delivered (A7)', (
      tester,
    ) async {
      await pump(tester);
      await tapLabel(tester, 'Announcements');

      expect(find.text('Last 7 days'), findsOneWidget);
      expect(find.text('Push: test mode'), findsOneWidget);
      expect(find.text('No announcements yet'), findsOneWidget);

      await tapLabel(tester, 'New announcement');
      await tapLabel(tester, 'All students');
      await tapLabel(tester, 'Send announcement');
      expect(find.text('Add a title.'), findsOneWidget);
      expect(find.text('Write the message.'), findsOneWidget);
      expect(adminNotifications.calls, isEmpty);

      await enterField(tester, 'Title', 'Office closed on Friday');
      await enterField(tester, 'Message', 'We reopen on Monday at 9:00.');
      await tapLabel(tester, 'Send announcement');
      expect(find.text('Send announcement?'), findsOneWidget);
      expect(find.textContaining('It goes to all students'), findsOneWidget);
      await tapLabel(tester, 'Send');

      expect(adminNotifications.calls, [
        'send STUDENTS Office closed on Friday',
      ]);
      expect(find.text('Announcement'), findsOneWidget);
      expect(find.text('We reopen on Monday at 9:00.'), findsOneWidget);
      expect(find.text('Recipients'), findsOneWidget);
      expect(find.text('30'), findsOneWidget);

      // Back on the list, with its read count.
      await tester.pageBack();
      await tester.pumpSteps();
      expect(find.text('4 of 30 read'), findsOneWidget);
    });

    testWidgets('a group announcement needs a group', (tester) async {
      await pump(tester);
      await go(tester, Routes.adminAnnouncementNew);
      await tapLabel(tester, 'One group');
      await enterField(tester, 'Title', 'Room change');
      await enterField(tester, 'Message', 'Room 2 tonight.');
      await tapLabel(tester, 'Send announcement');
      expect(find.text('Choose a group.'), findsOneWidget);
      expect(adminNotifications.calls, isEmpty);
    });

    testWidgets('platform settings: reminders, class size, attendance (A5)', (
      tester,
    ) async {
      await pump(tester);
      await tapLabel(tester, 'Platform settings');

      expect(find.text('1 day before'), findsOneWidget);
      expect(find.text('No changes to save.'), findsOneWidget);
      // Video can't be turned on before Phase 10.
      expect(find.textContaining('later update'), findsOneWidget);

      await tapLabel(tester, '15 minutes before');
      // Three chosen: the others can't be picked.
      await tapLabel(tester, '2 days before');
      expect(adminNotifications.settingsChanges, isEmpty);

      await enterField(tester, 'Default class size', '0');
      await tapLabel(tester, 'Save changes');
      expect(find.text('Use a number from 1 to 1000.'), findsOneWidget);
      expect(adminNotifications.settingsChanges, isEmpty);

      await enterField(tester, 'Default class size', '40');
      await tester.tap(find.text('Attendance target'));
      await tester.pumpSteps();
      await enterField(tester, 'Target', '80');
      await tapLabel(tester, 'Save changes');

      expect(adminNotifications.settingsChanges, [
        {
          'reminderOffsetsMinutes': [1440, 60, 15],
          'meetingCapacityDefault': 40,
          'attendanceThresholdPercent': 80,
        },
      ]);
      expect(find.text('Settings saved'), findsOneWidget);
      expect(find.textContaining('Changed by Sam Patel'), findsWidgets);
    });
  });

  group('labels', () {
    test('notification times are relative, then UK dates', () {
      final now = DateTime.utc(2027, 6, 15, 17, 30); // 18:30 BST
      expect(notificationTime(now, now: now), 'Just now');
      expect(
        notificationTime(now.subtract(const Duration(minutes: 5)), now: now),
        '5 min ago',
      );
      expect(
        notificationTime(DateTime.utc(2027, 6, 15, 8), now: now),
        'Today, 09:00',
      );
      expect(
        notificationTime(DateTime.utc(2027, 6, 14, 22, 30), now: now),
        'Yesterday, 23:30',
      );
      expect(
        notificationTime(DateTime.utc(2027, 6, 1, 9), now: now),
        'Tue 1 Jun, 10:00',
      );
      expect(
        notificationTime(DateTime.utc(2026, 12, 1, 9), now: now),
        '01/12/2026, 09:00',
      );
    });

    test('pushes open the class, registrations or the list', () {
      const cancelled = PushMessage(type: 'meeting.cancelled', meetingId: 'm');
      expect(pushTarget(cancelled, Role.student), '/student/classes/m');
      expect(pushTarget(cancelled, Role.admin), '/admin/classes/m');
      expect(
        pushTarget(
          const PushMessage(type: 'registration.submitted'),
          Role.admin,
        ),
        Routes.adminRegistrations,
      );
      expect(
        pushTarget(const PushMessage(type: 'announcement'), Role.student),
        Routes.notifications(Role.student),
      );
    });

    test('reminder offsets read naturally', () {
      expect(reminderLabel(15), '15 minutes');
      expect(reminderLabel(60), '1 hour');
      expect(reminderLabel(120), '2 hours');
      expect(reminderLabel(1440), '1 day');
      expect(reminderLabel(2880), '2 days');
    });
  });
}
