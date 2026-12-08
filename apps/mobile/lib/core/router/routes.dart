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
