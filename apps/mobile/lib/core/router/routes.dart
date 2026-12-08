import '../auth/auth_models.dart';

/// Route paths. Use these constants, never string literals in screens.
abstract final class Routes {
  /// Restoring the session at launch.
  static const splash = '/splash';

  static const signIn = '/sign-in';
  static const signInCode = '/sign-in/code';

  /// Rejected, suspended, deactivated, or signed in on another device.
  static const blocked = '/blocked';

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
  static const adminCourses = '/admin/courses';
  static const adminCourseNew = '/admin/courses/new';
  static String adminCourse(String courseId) => '/admin/courses/$courseId';
  static String adminCourseEdit(String courseId) =>
      '/admin/courses/$courseId/edit';
  static String adminGroupNew(String courseId) =>
      '/admin/courses/$courseId/groups/new';
  static String adminGroup(String groupId) => '/admin/groups/$groupId';
  static String adminGroupEdit(String groupId) => '/admin/groups/$groupId/edit';
  static const adminInstructors = '/admin/instructors';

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

  /// Shared by every role, opened on top of the role's tabs.
  static const settings = '/settings';
  static const editName = '/profile/name';

  /// Developer-only component gallery (dev builds).
  static const gallery = '/dev/gallery';

  /// The first tab of [role]'s shell.
  static String homeFor(Role role) => switch (role) {
    Role.admin => adminHome,
    Role.instructor => instructorHome,
    Role.student => studentHome,
  };
}
