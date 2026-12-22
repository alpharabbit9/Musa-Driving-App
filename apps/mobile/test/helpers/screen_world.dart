import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/app.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/push/push_messaging.dart';
import 'package:musa_theory/core/router/app_router.dart';
import 'package:musa_theory/core/router/routes.dart';
import 'package:musa_theory/core/theme/theme_controller.dart';
import 'package:musa_theory/core/widgets/widgets.dart';
import 'package:musa_theory/features/admin/data/admin_api.dart';
import 'package:musa_theory/features/admin/data/admin_models.dart';
import 'package:musa_theory/features/admin/data/admin_notifications_api.dart';
import 'package:musa_theory/features/attendance/data/attendance_api.dart';
import 'package:musa_theory/features/groups/data/groups_api.dart';
import 'package:musa_theory/features/groups/data/groups_models.dart';
import 'package:musa_theory/features/meetings/data/meetings_models.dart';
import 'package:musa_theory/features/notifications/data/notifications_api.dart';
import 'package:musa_theory/features/profile/data/profile_api.dart';
import 'package:musa_theory/features/profile/photo_picker.dart';

import 'fake_admin.dart';
import 'fake_attendance.dart';
import 'fake_auth.dart';
import 'fake_groups.dart';
import 'fake_meetings.dart';
import 'fake_notifications.dart';
import 'fake_profile.dart';
import 'fake_photos.dart';

/// One screen of the app as a given person sees it: where it lives and a
/// file-friendly name (used for golden images).
@immutable
class ScreenCase {
  const ScreenCase(this.who, this.name, this.location, {this.golden = true});

  final Who who;
  final String name;
  final String location;

  /// False for screens that show today's date or the time now (the week
  /// strip, a new class form), so their pictures would change every day.
  final bool golden;

  @override
  String toString() => '${who.name} · $name';
}

enum Who { signedOut, pending, student, instructor, admin }

/// Every screen, for every kind of person (plan.md §4). The dev-only
/// gallery and screens that need a live sign-in step
/// (code entry, blocked) are covered by their own flow tests.
final allScreens = <ScreenCase>[
  const ScreenCase(Who.signedOut, 'sign_in', Routes.signIn),
  const ScreenCase(Who.signedOut, 'privacy', Routes.privacy),
  const ScreenCase(Who.pending, 'waiting', Routes.registrationPending),

  const ScreenCase(Who.student, 'home', Routes.studentHome),
  const ScreenCase(Who.student, 'classes', Routes.studentClasses),
  ScreenCase(Who.student, 'class', Routes.classDetail(Role.student, 'm-1')),
  ScreenCase(Who.student, 'join', Routes.classJoin(Role.student, 'm-1')),
  ScreenCase(Who.student, 'join_by_code', Routes.joinByCode(Role.student)),
  // The video room's pre-join check (Phase 10). The live room itself needs
  // a LiveKit server, so it is checked on phones, not in pictures.
  ScreenCase(Who.student, 'class_room', Routes.classRoom(Role.student, 'm-1')),
  ScreenCase(Who.student, 'group', Routes.studentGroup('g-1')),
  ScreenCase(Who.student, 'attendance', Routes.attendance(Role.student)),
  ScreenCase(Who.student, 'notifications', Routes.notifications(Role.student)),
  const ScreenCase(Who.student, 'profile', Routes.studentProfile),
  const ScreenCase(Who.student, 'settings', Routes.settings),
  const ScreenCase(
    Who.student,
    'notification_settings',
    Routes.notificationSettings,
  ),
  const ScreenCase(Who.student, 'edit_name', Routes.editName),

  const ScreenCase(Who.instructor, 'home', Routes.instructorHome),
  const ScreenCase(Who.instructor, 'classes', Routes.instructorClasses),
  ScreenCase(
    Who.instructor,
    'class',
    Routes.classDetail(Role.instructor, 'm-1'),
  ),
  ScreenCase(
    Who.instructor,
    'schedule',
    Routes.classNew(Role.instructor),
    golden: false,
  ),
  ScreenCase(
    Who.instructor,
    'edit_class',
    Routes.classEdit(Role.instructor, 'm-1'),
  ),
  ScreenCase(Who.instructor, 'group', Routes.instructorGroup('g-1')),
  ScreenCase(Who.instructor, 'attendance', Routes.attendance(Role.instructor)),
  ScreenCase(
    Who.instructor,
    'class_attendance',
    Routes.classAttendance(Role.instructor, 'm-9'),
  ),

  const ScreenCase(Who.admin, 'home', Routes.adminHome),
  const ScreenCase(Who.admin, 'people', Routes.adminPeople),
  const ScreenCase(Who.admin, 'registrations', Routes.adminRegistrations),
  const ScreenCase(Who.admin, 'add_person', Routes.adminUserNew),
  ScreenCase(Who.admin, 'person', Routes.adminUser('st-1')),
  ScreenCase(Who.admin, 'edit_person', Routes.adminUserEdit('st-1')),
  const ScreenCase(Who.admin, 'sessions', Routes.adminSessions),
  const ScreenCase(Who.admin, 'activity', Routes.adminActivity),
  const ScreenCase(Who.admin, 'groups', Routes.adminGroups),
  const ScreenCase(Who.admin, 'add_group', Routes.adminGroupNew),
  ScreenCase(Who.admin, 'group', Routes.adminGroup('g-1')),
  ScreenCase(Who.admin, 'edit_group', Routes.adminGroupEdit('g-1')),
  const ScreenCase(Who.admin, 'instructors', Routes.adminInstructors),
  const ScreenCase(Who.admin, 'announcements', Routes.adminAnnouncements),
  const ScreenCase(Who.admin, 'new_announcement', Routes.adminAnnouncementNew),
  ScreenCase(Who.admin, 'announcement', Routes.adminAnnouncement('a-1')),
  const ScreenCase(
    Who.admin,
    'platform_settings',
    Routes.adminPlatformSettings,
  ),
  const ScreenCase(Who.admin, 'all_classes', Routes.adminClasses),
  ScreenCase(Who.admin, 'class', Routes.classDetail(Role.admin, 'm-1')),
  ScreenCase(Who.admin, 'attendance', Routes.attendance(Role.admin)),
  ScreenCase(
    Who.admin,
    'class_attendance',
    Routes.classAttendance(Role.admin, 'm-9'),
  ),
  ScreenCase(
    Who.admin,
    'attendance_record',
    Routes.classAttendancePerson(Role.admin, 'm-9', 'st-2'),
  ),
  ScreenCase(
    Who.admin,
    'student_attendance',
    Routes.studentAttendance(Role.admin, 'st-1'),
  ),
  const ScreenCase(Who.admin, 'pick_group', Routes.adminPickGroup),
  ScreenCase(Who.admin, 'pick_student', Routes.adminPickPerson(Role.student)),
  const ScreenCase(Who.admin, 'profile', Routes.adminProfile),
];

/// Fixed times, so pictures don't change from day to day: classes in June
/// 2027 (BST), history in 2025.
final _summerEvening = DateTime.utc(2027, 6, 15, 17, 30);
final _past = DateTime.utc(2025, 11, 4, 18);

/// Fake APIs filled with a small, realistic school, as [who] sees it.
class ScreenWorld {
  ScreenWorld(this.who) {
    final role = switch (who) {
      Who.admin => Role.admin,
      Who.instructor => Role.instructor,
      _ => Role.student,
    };
    auth = FakeAuthApi()
      ..onMe = () => who == Who.pending
          ? fakeMe(
              status: AccountStatus.pendingApproval,
              scope: SessionScope.statusOnly,
              name: 'Jack Thompson',
            )
          : fakeMe(
              roles: [role],
              name: switch (who) {
                Who.admin => 'Alex Morgan',
                Who.instructor => 'Ben Ward',
                _ => 'Amelia Clarke',
              },
            );
    store = FakeSecureStore();
    if (who != Who.signedOut) store.seedTokens();

    admin = FakeAdminApi()
      ..add(adminUser(id: 'user-1', name: 'Alex Morgan', roles: [Role.admin]))
      ..add(
        adminUser(id: 'st-1', name: 'Amelia Clarke', signedIn: true),
        session: adminSession(id: 's-1', userId: 'st-1'),
      )
      ..add(adminUser(id: 'st-2', name: 'Oliver Bennett'))
      ..add(
        adminUser(
          id: 'st-3',
          name: 'Rhys Evans',
          status: AccountStatus.suspended,
        ),
      )
      ..add(
        adminUser(
          id: 'p-1',
          name: 'Jack Thompson',
          status: AccountStatus.pendingApproval,
        ),
      )
      ..add(adminUser(id: 'in-1', name: 'Ben Ward', roles: [Role.instructor]));
    admin.audit = [
      AuditLogEntry(
        id: 'log-1',
        action: 'account.approved',
        actor: const PersonRef(id: 'user-1', name: 'Alex Morgan'),
        systemActor: null,
        targetType: 'user',
        targetId: 'st-2',
        targetName: 'Oliver Bennett',
        before: const {'status': 'PENDING_APPROVAL'},
        after: const {'status': 'ACTIVE'},
        metadata: null,
        requestId: 'req-1',
        createdAt: _past,
      ),
    ];

    groups = FakeGroupsApi()
      ..names.addAll({
        for (final user in admin.people.values) user.id: user.displayName,
      });
    final group = groups.addGroup('Tuesday evenings', id: 'g-1');
    groups
      ..students[group]!.addAll({
        'st-1': 'Amelia Clarke',
        'st-2': 'Oliver Bennett',
      })
      ..instructors[group]!['in-1'] = 'Ben Ward'
      ..ownGroupIds = [group]
      ..viewer = (canManage: who == Who.admin, canTeach: who != Who.student)
      ..removed[group] = [
        Enrollment(
          id: 'e-old',
          studentId: 'st-9',
          studentName: 'Harry Wilson',
          studentPhoneE164: '+447700900105',
          active: false,
          enrolledAt: _past,
          removedAt: _past.add(const Duration(days: 7)),
          removalReason: 'Moved to the Saturday group',
          removedBy: const PersonRef(id: 'user-1', name: 'Alex Morgan'),
        ),
      ];

    final manages = who == Who.admin || who == Who.instructor;
    meetings = FakeMeetingsApi()
      ..viewer = (
        canManage: manages,
        canRevoke: who == Who.admin,
        joinsAsHost: manages,
      )
      ..groups['g-1'] = 'Tuesday evenings'
      ..add(
        id: 'm-1',
        title: 'Road signs and markings',
        startsAt: _summerEvening,
        description: 'Bring the Highway Code. We cover warning signs first.',
      )
      ..add(
        id: 'm-2',
        title: 'Hazard perception',
        startsAt: _summerEvening.add(const Duration(days: 7)),
        minutes: 90,
      )
      ..add(
        id: 'm-3',
        title: 'Motorway rules',
        startsAt: _summerEvening.add(const Duration(days: 14)),
        status: MeetingStatus.cancelled,
        cancellationReason: 'Instructor unwell. We’ll add a new date.',
      );

    attendance = FakeAttendanceApi(admin: who == Who.admin);

    notifications = FakeNotificationsApi()
      ..add(title: 'Road signs and markings starts in 1 hour', meetingId: 'm-1')
      ..add(
        kind: NotificationKind.announcement,
        title: 'Office closed on Friday',
        body: 'The school office is closed this Friday. Classes go ahead.',
        read: true,
        at: _past,
      );

    adminNotifications = FakeAdminNotificationsApi();
    push = FakePushMessaging()..current = PushPermission.granted;
    profile = FakeProfileApi()
      ..photoUrl = switch (who) {
        Who.student => testPhoto('amelia'),
        Who.instructor => testPhoto('ben'),
        // Still to add one: Home invites them to.
        _ => null,
      };
  }

  final Who who;
  late final FakeAuthApi auth;
  late final FakeSecureStore store;
  late final FakeAdminApi admin;
  late final FakeGroupsApi groups;
  late final FakeMeetingsApi meetings;
  late final FakeAttendanceApi attendance;
  late final FakeNotificationsApi notifications;
  late final FakeAdminNotificationsApi adminNotifications;
  late final FakePushMessaging push;
  late final FakeProfileApi profile;
  final picker = FakePhotoPicker();
  final versions = FakeVersionPolicyApi();

  /// Opens the app as [who] in [theme], goes to [location] and lets it load.
  Future<void> open(
    WidgetTester tester,
    String location, {
    required ThemeMode theme,
  }) async {
    if (who == Who.admin) {
      adminNotifications.clock = () => _past;
      await adminNotifications.sendAnnouncement(
        title: 'Office closed on Friday',
        body: 'The school office is closed this Friday. Classes go ahead.',
        audience: AnnouncementAudience.everyone,
      );
    }
    PersonAvatar.debugImage = testPhotoImage;
    addTearDown(() => PersonAvatar.debugImage = null);
    await tester.pumpMusaApp(
      auth,
      store,
      meetings: meetings,
      notifications: notifications,
      versions: versions,
      preferences: {ThemeController.storageKey: theme.name},
      overrides: [
        adminApiProvider.overrideWithValue(admin),
        attendanceApiProvider.overrideWithValue(attendance),
        groupsApiProvider.overrideWithValue(groups),
        adminNotificationsApiProvider.overrideWithValue(adminNotifications),
        pushMessagingProvider.overrideWithValue(push),
        profileApiProvider.overrideWithValue(profile),
        photoPickerProvider.overrideWithValue(picker),
      ],
    );
    final container = ProviderScope.containerOf(
      tester.element(find.byType(MusaApp)),
    );
    final router = container.read(appRouterProvider);
    if (router.state.uri.toString() != location) {
      router.go(location);
      await tester.pumpSteps();
    }
    expect(
      router.state.uri.toString(),
      location,
      reason: 'the router sent $who somewhere else',
    );
  }
}
