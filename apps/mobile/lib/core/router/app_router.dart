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
import '../../features/attendance/attendance_history_screen.dart';
import '../../features/attendance/attendance_meetings_screen.dart';
import '../../features/attendance/class_attendance_screen.dart';
import '../../features/attendance/person_attendance_screen.dart';
import '../../features/auth/blocked_screen.dart';
import '../../features/groups/group_forms.dart';
import '../../features/groups/groups_screen.dart';
import '../../features/groups/group_screen.dart';
import '../../features/groups/instructors_screen.dart';
import '../../features/groups/pickers.dart';
import '../../features/auth/otp_screen.dart';
import '../../features/auth/phone_screen.dart';
import '../../features/auth/splash_screen.dart';
import '../../features/dev/gallery_screen.dart';
import '../../features/home/home_screens.dart';
import '../../features/meetings/join_screen.dart';
import '../../features/meetings/room/class_room_screen.dart';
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
import '../../features/update/update_required_screen.dart';
import '../auth/auth_controller.dart';
import '../auth/auth_models.dart';
import '../network/api_client.dart';
import '../update/app_update.dart';
import '../widgets/widgets.dart';
import 'auth_redirect.dart';
import 'join_link.dart';
import 'routes.dart';
import 'splash_continued.dart';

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
  ref.listen(splashContinuedProvider, (_, _) => refresh.ping());
  ref.listen(updateDueProvider, (_, _) => refresh.ping());
  ref.onDispose(refresh.dispose);

  // The app's top navigator, for screens that cover the tabs (one per
  // router, so a rebuilt router never shares it).
  final root = GlobalKey<NavigatorState>(debugLabel: 'root');
  final router = GoRouter(
    navigatorKey: root,
    initialLocation: Routes.splash,
    debugLogDiagnostics: config.showDevTools,
    refreshListenable: refresh,
    redirect: (context, state) {
      final links = ref.read(joinLinksProvider);
      final location = state.matchedLocation;
      // A class link from outside the app (ADR-011): keep its code, then go
      // wherever the person may go now.
      if (location.startsWith(joinLinkPrefix)) links.hold(location);
      return authRedirect(
        auth: ref.read(authControllerProvider),
        location: location,
        devTools: config.showDevTools,
        hasChallenge: ref.read(otpChallengeProvider) != null,
        splashContinued: ref.read(splashContinuedProvider),
        joinLinkWaiting: links.waiting,
        updateRequired: ref.read(updateDueProvider),
      );
    },
    routes: [
      // Class links. The redirect above always sends them on.
      GoRoute(
        path: '$joinLinkPrefix:code',
        builder: (context, state) => const SizedBox.shrink(),
      ),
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
        path: Routes.updateRequired,
        builder: (context, state) => const UpdateRequiredScreen(),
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
        tabs: [
          const _Tab(
            Routes.studentHome,
            AppNavItem(label: 'Home', icon: LucideIcons.house),
            StudentHomeScreen(),
            routes: _studentHomeRoutes,
          ),
          _Tab(
            Routes.studentClasses,
            const AppNavItem(label: 'Classes', icon: LucideIcons.calendarDays),
            const MeetingsScreen(),
            routes: () => _classRoutes(root),
          ),
          const _Tab(
            Routes.studentProfile,
            AppNavItem(label: 'Profile', icon: LucideIcons.circleUser),
            ProfileScreen(),
          ),
        ],
      ),
      _roleShell(
        tabs: [
          const _Tab(
            Routes.instructorHome,
            AppNavItem(label: 'Home', icon: LucideIcons.house),
            InstructorHomeScreen(),
            routes: _instructorHomeRoutes,
          ),
          _Tab(
            Routes.instructorClasses,
            const AppNavItem(label: 'Classes', icon: LucideIcons.calendarDays),
            const MeetingsScreen(),
            routes: () => _classRoutes(root),
          ),
          const _Tab(
            Routes.instructorProfile,
            AppNavItem(label: 'Profile', icon: LucideIcons.circleUser),
            ProfileScreen(),
          ),
        ],
      ),
      _roleShell(
        tabs: [
          const _Tab(
            Routes.adminHome,
            AppNavItem(label: 'Home', icon: LucideIcons.house),
            AdminHomeScreen(),
            routes: _adminHomeRoutes,
          ),
          _Tab(
            Routes.adminClasses,
            const AppNavItem(label: 'Classes', icon: LucideIcons.calendarDays),
            const MeetingsScreen(),
            routes: () => _classRoutes(root),
          ),
          const _Tab(
            Routes.adminPeople,
            AppNavItem(label: 'People', icon: LucideIcons.users),
            UsersScreen(),
          ),
          const _Tab(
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
    path: Routes.adminGroups,
    builder: (context, state) => const GroupsScreen(),
    routes: [
      // 'new' comes before ':groupId' so it isn't read as a group id.
      GoRoute(path: 'new', builder: (context, state) => const NewGroupScreen()),
      GoRoute(
        path: ':groupId',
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
    ],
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

/// Students: their own attendance.
List<RouteBase> _studentHomeRoutes() => [
  ..._memberHomeRoutes(),
  GoRoute(
    path: 'attendance',
    builder: (context, state) => const AttendanceHistoryScreen(),
  ),
];

List<RouteBase> _instructorHomeRoutes() => [
  ..._memberHomeRoutes(),
  ..._attendanceRoutes(),
];

List<RouteBase> _adminHomeRoutes() => [
  ..._notificationRoutes(),
  ..._attendanceRoutes(),
];

/// Attendance for hosts: classes with totals, and one student's classes.
List<RouteBase> _attendanceRoutes() => [
  GoRoute(
    path: 'attendance',
    builder: (context, state) => const AttendanceMeetingsScreen(),
    routes: [
      GoRoute(
        path: 'students/:userId',
        builder: (context, state) =>
            AttendanceHistoryScreen(userId: state.pathParameters['userId']!),
      ),
    ],
  ),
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
List<RouteBase> _classRoutes(GlobalKey<NavigatorState> root) => [
  GoRoute(
    path: 'new',
    builder: (context, state) => MeetingFormScreen.create(
      instant: state.uri.queryParameters['type'] == 'instant',
      groupId: state.uri.queryParameters['groupId'],
    ),
  ),
  // Before ':meetingId' so it isn't read as a class id.
  GoRoute(path: 'join', builder: (context, state) => const JoinScreen()),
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
      GoRoute(
        path: 'attendance',
        builder: (context, state) => ClassAttendanceScreen(
          meetingId: state.pathParameters['meetingId']!,
        ),
        routes: [
          GoRoute(
            path: ':userId',
            builder: (context, state) => PersonAttendanceScreen(
              meetingId: state.pathParameters['meetingId']!,
              userId: state.pathParameters['userId']!,
            ),
          ),
        ],
      ),
      // Over the whole app, not inside the tab: no bottom bar in a class.
      GoRoute(
        path: 'room',
        parentNavigatorKey: root,
        builder: (context, state) => ClassRoomScreen(
          meetingId: state.pathParameters['meetingId']!,
          code: state.extra is String ? state.extra! as String : null,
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
