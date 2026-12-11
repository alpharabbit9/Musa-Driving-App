import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../features/legal/privacy_notice_screen.dart';
import '../../features/admin/activity_log_screen.dart';
import '../../features/admin/admin_home_screen.dart';
import '../../features/admin/announcements_screen.dart';
import '../../features/admin/create_user_screen.dart';
import '../../features/admin/edit_user_screen.dart';
import '../../features/admin/platform_settings_screen.dart';
import '../../features/admin/registrations_screen.dart';
import '../../features/admin/sessions_screen.dart';
import '../../features/admin/user_details_screen.dart';
import '../../features/admin/users_screen.dart';
import '../../features/auth/blocked_screen.dart';
import '../../features/courses/course_detail_screen.dart';
import '../../features/courses/course_forms.dart';
import '../../features/courses/courses_screen.dart';
import '../../features/courses/group_screen.dart';
import '../../features/courses/instructors_screen.dart';
import '../../features/courses/pickers.dart';
import '../../features/auth/otp_screen.dart';
import '../../features/auth/phone_screen.dart';
import '../../features/auth/splash_screen.dart';
import '../../features/dev/gallery_screen.dart';
import '../../features/dev/livekit_spike/livekit_spike_screen.dart';
import '../../features/home/home_screens.dart';
import '../../features/meetings/join_screen.dart';
import '../../features/meetings/meeting_detail_screen.dart';
import '../../features/meetings/meeting_form_screen.dart';
import '../../features/meetings/meetings_screen.dart';
import '../../features/notifications/notification_settings_screen.dart';
import '../../features/notifications/notifications_screen.dart';
import '../../features/profile/edit_name_screen.dart';
import '../../features/profile/profile_screen.dart';
import '../../features/registration/registration_details_screen.dart';
import '../../features/registration/registration_pending_screen.dart';
import '../../features/settings/settings_screen.dart';
import '../../features/shell/role_shell.dart';
import '../auth/auth_controller.dart';
import '../auth/auth_models.dart';
import '../network/api_client.dart';
import '../widgets/widgets.dart';
import 'auth_redirect.dart';
import 'routes.dart';

/// App router. Every navigation passes [authRedirect], and the router
/// re-checks when something it depends on changes ([authRouteKey], or a
/// code being sent or dropped).
final appRouterProvider = Provider<GoRouter>((ref) {
  final config = ref.watch(appConfigProvider);

  final refresh = _RouterRefresh();
  ref.listen(
    authControllerProvider.select(authRouteKey),
    (_, _) => refresh.ping(),
  );
  ref.listen(
    otpChallengeProvider.select((challenge) => challenge != null),
    (_, _) => refresh.ping(),
  );
  ref.onDispose(refresh.dispose);

  final router = GoRouter(
    initialLocation: Routes.splash,
    debugLogDiagnostics: config.showDevTools,
    refreshListenable: refresh,
    redirect: (context, state) => authRedirect(
      auth: ref.read(authControllerProvider),
      location: state.matchedLocation,
      devTools: config.showDevTools,
      hasChallenge: ref.read(otpChallengeProvider) != null,
    ),
    routes: [
      GoRoute(
        path: Routes.splash,
        builder: (context, state) => const SplashScreen(),
      ),
      GoRoute(
        path: Routes.signIn,
        builder: (context, state) => const PhoneScreen(),
        routes: [
          GoRoute(path: 'code', builder: (context, state) => const OtpScreen()),
        ],
      ),
      GoRoute(
        path: Routes.blocked,
        builder: (context, state) => const BlockedScreen(),
      ),
      GoRoute(
        path: Routes.registrationDetails,
        builder: (context, state) => const RegistrationDetailsScreen(),
      ),
      GoRoute(
        path: Routes.registrationPending,
        builder: (context, state) => const RegistrationPendingScreen(),
      ),
      _roleShell(
        tabs: const [
          _Tab(
            Routes.studentHome,
            AppNavItem(label: 'Home', icon: LucideIcons.house),
            StudentHomeScreen(),
            routes: _memberHomeRoutes,
          ),
          _Tab(
            Routes.studentClasses,
            AppNavItem(label: 'Classes', icon: LucideIcons.calendarDays),
            MeetingsScreen(),
            routes: _classRoutes,
          ),
          _Tab(
            Routes.studentProfile,
            AppNavItem(label: 'Profile', icon: LucideIcons.circleUser),
            ProfileScreen(),
          ),
        ],
      ),
      _roleShell(
        tabs: const [
          _Tab(
            Routes.instructorHome,
            AppNavItem(label: 'Home', icon: LucideIcons.house),
            InstructorHomeScreen(),
            routes: _memberHomeRoutes,
          ),
          _Tab(
            Routes.instructorClasses,
            AppNavItem(label: 'Classes', icon: LucideIcons.calendarDays),
            MeetingsScreen(),
            routes: _classRoutes,
          ),
          _Tab(
            Routes.instructorProfile,
            AppNavItem(label: 'Profile', icon: LucideIcons.circleUser),
            ProfileScreen(),
          ),
        ],
      ),
      _roleShell(
        tabs: const [
          _Tab(
            Routes.adminHome,
            AppNavItem(label: 'Home', icon: LucideIcons.house),
            AdminHomeScreen(),
            routes: _notificationRoutes,
          ),
          _Tab(
            Routes.adminPeople,
            AppNavItem(label: 'People', icon: LucideIcons.users),
            UsersScreen(),
          ),
          _Tab(
            Routes.adminProfile,
            AppNavItem(label: 'Profile', icon: LucideIcons.circleUser),
            ProfileScreen(),
          ),
        ],
      ),
      ..._adminRoutes(),
      GoRoute(
        path: Routes.settings,
        builder: (context, state) => const SettingsScreen(),
      ),
      GoRoute(
        path: Routes.notificationSettings,
        builder: (context, state) => const NotificationSettingsScreen(),
      ),
      GoRoute(
        path: Routes.editName,
        builder: (context, state) => const EditNameScreen(),
      ),
      GoRoute(
        path: Routes.privacy,
        builder: (context, state) => const PrivacyNoticeScreen(),
      ),
      GoRoute(
        path: Routes.gallery,
        builder: (context, state) => const GalleryScreen(),
      ),
      GoRoute(
        path: Routes.liveKitSpike,
        builder: (context, state) => const LiveKitSpikeScreen(),
      ),
    ],
  );
  ref.onDispose(router.dispose);
  return router;
});

/// Admin tools opened on top of the admin tabs. The redirect keeps them to
/// admins (they sit under `/admin/`), and the API re-checks every call.
List<RouteBase> _adminRoutes() => [
  GoRoute(
    path: Routes.adminRegistrations,
    builder: (context, state) => const RegistrationsScreen(),
  ),
  GoRoute(
    path: Routes.adminUserNew,
    builder: (context, state) => const CreateUserScreen(),
  ),
  GoRoute(
    path: '/admin/users/:userId',
    builder: (context, state) =>
        UserDetailsScreen(userId: state.pathParameters['userId']!),
    routes: [
      GoRoute(
        path: 'edit',
        builder: (context, state) =>
            EditUserScreen(userId: state.pathParameters['userId']!),
      ),
    ],
  ),
  GoRoute(
    path: Routes.adminSessions,
    builder: (context, state) => SessionsScreen(
      userId: state.uri.queryParameters['userId'],
      userName: state.uri.queryParameters['name'],
    ),
  ),
  GoRoute(
    path: Routes.adminActivity,
    builder: (context, state) => ActivityLogScreen(
      targetId: state.uri.queryParameters['targetId'],
      targetName: state.uri.queryParameters['name'],
    ),
  ),
  GoRoute(
    path: Routes.adminCourses,
    builder: (context, state) => const CoursesScreen(),
    routes: [
      GoRoute(
        path: 'new',
        builder: (context, state) => const NewCourseScreen(),
      ),
      GoRoute(
        path: ':courseId',
        builder: (context, state) =>
            CourseDetailScreen(courseId: state.pathParameters['courseId']!),
        routes: [
          GoRoute(
            path: 'edit',
            builder: (context, state) =>
                EditCourseScreen(courseId: state.pathParameters['courseId']!),
          ),
          GoRoute(
            path: 'groups/new',
            builder: (context, state) =>
                NewGroupScreen(courseId: state.pathParameters['courseId']!),
          ),
        ],
      ),
    ],
  ),
  GoRoute(
    path: '/admin/groups/:groupId',
    builder: (context, state) =>
        GroupScreen(groupId: state.pathParameters['groupId']!),
    routes: [
      GoRoute(
        path: 'edit',
        builder: (context, state) =>
            EditGroupScreen(groupId: state.pathParameters['groupId']!),
      ),
    ],
  ),
  GoRoute(
    path: Routes.adminClasses,
    builder: (context, state) => const MeetingsScreen(),
    routes: _classRoutes(),
  ),
  GoRoute(
    path: Routes.adminInstructors,
    builder: (context, state) => const InstructorsScreen(),
  ),
  GoRoute(
    path: Routes.adminAnnouncements,
    builder: (context, state) => const AnnouncementsScreen(),
    routes: [
      GoRoute(
        path: 'new',
        builder: (context, state) => const NewAnnouncementScreen(),
      ),
      GoRoute(
        path: ':announcementId',
        builder: (context, state) => AnnouncementDetailScreen(
          announcementId: state.pathParameters['announcementId']!,
        ),
      ),
    ],
  ),
  GoRoute(
    path: Routes.adminPlatformSettings,
    builder: (context, state) => const PlatformSettingsScreen(),
  ),
  GoRoute(
    path: Routes.adminPickGroup,
    builder: (context, state) => const GroupPickerScreen(),
  ),
  GoRoute(
    path: '/admin/pick/person',
    builder: (context, state) => PersonPickerScreen(
      role: state.uri.queryParameters['role'] == Role.instructor.wire
          ? Role.instructor
          : Role.student,
    ),
  ),
];

/// Opened from a student's or instructor's Home, kept inside the Home tab
/// so the bottom bar stays: a group (`/student/groups/:id`) and the
/// notification list.
List<RouteBase> _memberHomeRoutes() => [
  GoRoute(
    path: 'groups/:groupId',
    builder: (context, state) =>
        GroupScreen(groupId: state.pathParameters['groupId']!),
  ),
  ..._notificationRoutes(),
];

/// The notification list (S6 / I11), from the bell on Home.
List<RouteBase> _notificationRoutes() => [
  GoRoute(
    path: 'notifications',
    builder: (context, state) => const NotificationsScreen(),
  ),
];

/// A class list's screens: new (scheduled, or instant with `?type=instant`),
/// a class, joining it (students) and editing it (hosts).
List<RouteBase> _classRoutes() => [
  GoRoute(
    path: 'new',
    builder: (context, state) => MeetingFormScreen.create(
      instant: state.uri.queryParameters['type'] == 'instant',
      groupId: state.uri.queryParameters['groupId'],
    ),
  ),
  GoRoute(
    path: ':meetingId',
    builder: (context, state) =>
        MeetingDetailScreen(meetingId: state.pathParameters['meetingId']!),
    routes: [
      GoRoute(
        path: 'join',
        builder: (context, state) =>
            JoinScreen(meetingId: state.pathParameters['meetingId']!),
      ),
      GoRoute(
        path: 'edit',
        builder: (context, state) => MeetingFormScreen.edit(
          meetingId: state.pathParameters['meetingId']!,
        ),
      ),
    ],
  ),
];

@immutable
class _Tab {
  const _Tab(this.path, this.item, this.screen, {this.routes});
  final String path;
  final AppNavItem item;
  final Widget screen;

  /// Screens opened on top of this tab, keeping the bottom bar.
  final List<RouteBase> Function()? routes;
}

/// One bottom-navigation shell; each tab keeps its own navigation stack.
StatefulShellRoute _roleShell({required List<_Tab> tabs}) {
  return StatefulShellRoute.indexedStack(
    builder: (context, state, shell) => RoleShell(
      navigationShell: shell,
      items: [for (final tab in tabs) tab.item],
    ),
    branches: [
      for (final tab in tabs)
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: tab.path,
              builder: (context, state) => tab.screen,
              routes: tab.routes?.call() ?? const [],
            ),
          ],
        ),
    ],
  );
}

class _RouterRefresh extends ChangeNotifier {
  void ping() => notifyListeners();
}
