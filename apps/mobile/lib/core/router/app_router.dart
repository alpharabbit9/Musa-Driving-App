import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../features/dev/gallery_screen.dart';
import '../../features/start/start_screen.dart';
import '../network/api_client.dart';
import 'routes.dart';

/// App router. Phase 3 adds the auth redirect (signed out → sign-in,
/// pending approval → waiting screen) and role-based shells for student,
/// instructor and admin.
final appRouterProvider = Provider<GoRouter>((ref) {
  final config = ref.watch(appConfigProvider);

  final router = GoRouter(
    initialLocation: Routes.start,
    debugLogDiagnostics: config.showDevTools,
    redirect: (context, state) {
      // Dev tools never open outside dev builds, even by deep link.
      if (state.matchedLocation.startsWith('/dev') && !config.showDevTools) {
        return Routes.start;
      }
      return null;
    },
    routes: [
      GoRoute(
        path: Routes.start,
        builder: (context, state) => const StartScreen(),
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
