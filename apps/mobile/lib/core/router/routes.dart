import '../auth/auth_models.dart';

/// Route paths. Use these constants, never string literals in screens.
abstract final class Routes {
  /// Restoring the session at launch.
  static const splash = '/splash';

  static const signIn = '/sign-in';
  static const signInCode = '/sign-in/code';

  /// Rejected, suspended, deactivated, or signed in on another device.
  static const blocked = '/blocked';

  /// This version of the app is too old for the server.
  static const updateRequired = '/update';

  static const registrationDetails = '/registration/details';
  static const registrationPending = '/registration/pending';

  static const studentHome = '/student';
  static const studentClasses = '/student/classes';
  static const studentProfile = '/student/profile';

  static const instructorHome = '/instructor';
  static const instructorClasses = '/instructor/classes';
  static const instructorProfile = '/instructor/profile';

  static const adminHome = '/admin';
  static const adminPeople = '/admin/people';
  static const adminProfile = '/admin/profile';

  // Admin tools, opened on top of the admin tabs (plan.md Phase 4–5).
  static const adminRegistrations = '/admin/registrations';
  static const adminUserNew = '/admin/users/new';
  static String adminUser(String userId) => '/admin/users/$userId';
  static String adminUserEdit(String userId) => '/admin/users/$userId/edit';
  static const adminSessions = '/admin/sessions';
  static String adminSessionsFor(String userId, String name) => Uri(
    path: adminSessions,
    queryParameters: {'userId': userId, 'name': name},
  ).toString();
  static const adminActivity = '/admin/activity';
  static String adminActivityFor(String targetId, String name) => Uri(
    path: adminActivity,
    queryParameters: {'targetId': targetId, 'name': name},
  ).toString();
  static const adminGroups = '/admin/groups';
  static const adminGroupNew = '/admin/groups/new';
  static String adminGroup(String groupId) => '/admin/groups/$groupId';
  static String adminGroupEdit(String groupId) => '/admin/groups/$groupId/edit';
  static const adminInstructors = '/admin/instructors';

  // Notifications management and platform settings (plan.md Phase 7).
  static const adminAnnouncements = '/admin/announcements';
  static const adminAnnouncementNew = '/admin/announcements/new';
  static String adminAnnouncement(String announcementId) =>
      '/admin/announcements/$announcementId';
  static const adminPlatformSettings = '/admin/settings';

  /// Pickers return what was picked to the screen that pushed them.
  static const adminPickGroup = '/admin/pick/group';
  static String adminPickPerson(Role role) => Uri(
    path: '/admin/pick/person',
    queryParameters: {'role': role.wire},
  ).toString();

  /// A group as its instructor or student sees it, on top of their Home tab.
  static String instructorGroup(String groupId) =>
      '$instructorHome/groups/$groupId';
  static String studentGroup(String groupId) => '$studentHome/groups/$groupId';

  // Classes (plan.md Phase 6). Students and instructors have them in their
  // Classes tab; admins open them from Home. Detail, join and edit screens
  // sit on top of the list.
  static const adminClasses = '/admin/classes';

  /// The list of classes for [role].
  static String classes(Role role) => switch (role) {
    Role.admin => adminClasses,
    Role.instructor => instructorClasses,
    Role.student => studentClasses,
  };

  static String classDetail(Role role, String meetingId) =>
      '${classes(role)}/$meetingId';

  /// "Join with a code" (Phase 13): the code finds the class. Class links
  /// open it too; their code never appears in the app's own address.
  static String joinByCode(Role role) => '${classes(role)}/join';
  static String classJoin(Role role, String meetingId) =>
      '${classes(role)}/$meetingId/join';
  static String classEdit(Role role, String meetingId) =>
      '${classes(role)}/$meetingId/edit';

  /// A class's video room (Phase 10), full screen over the tabs. A
  /// student's join code travels as the route's `extra`, never in the
  /// address.
  static String classRoom(Role role, String meetingId) =>
      '${classes(role)}/$meetingId/room';

  // Attendance (plan.md Phase 11).

  /// Students: their own. Instructors and admins: classes with totals.
  static String attendance(Role role) => '${homeFor(role)}/attendance';

  /// One class's students.
  static String classAttendance(Role role, String meetingId) =>
      '${classes(role)}/$meetingId/attendance';

  /// One student in one class.
  static String classAttendancePerson(
    Role role,
    String meetingId,
    String userId,
  ) => '${classes(role)}/$meetingId/attendance/$userId';

  /// One student's classes, for instructors and admins.
  static String studentAttendance(Role role, String userId) =>
      '${attendance(role)}/students/$userId';

  /// A new class: started now when [instant], otherwise scheduled.
  static String classNew(Role role, {bool instant = false, String? groupId}) =>
      Uri(
        path: '${classes(role)}/new',
        queryParameters: {if (instant) 'type': 'instant', 'groupId': ?groupId},
      ).toString();

  /// Shared by every role, opened on top of the role's tabs.
  static const settings = '/settings';

  /// The privacy notice: open to everyone, signed in or not (plan.md Phase 8).
  static const privacy = '/privacy';
  static const editName = '/profile/name';
  static const notificationSettings = '/settings/notifications';

  /// The notification list, on top of [role]'s Home tab so classes opened
  /// from it keep the bottom bar and Back returns to the list.
  static String notifications(Role role) => '${homeFor(role)}/notifications';

  /// Developer-only component gallery (dev builds).
  static const gallery = '/dev/gallery';

  /// The first tab of [role]'s shell.
  static String homeFor(Role role) => switch (role) {
    Role.admin => adminHome,
    Role.instructor => instructorHome,
    Role.student => studentHome,
  };
}
