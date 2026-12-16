import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/app.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/network/app_failure.dart';
import 'package:musa_theory/core/router/app_router.dart';
import 'package:musa_theory/core/router/routes.dart';
import 'package:musa_theory/core/update/app_update.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/meetings/room/class_room_screen.dart';

import '../helpers/fake_auth.dart';
import '../helpers/guidelines.dart';
import '../helpers/screen_world.dart';

/// The update screen: shown when the server no longer accepts this version.
void main() {
  setUpAll(UkTime.initialise);

  final store = Uri.parse('https://play.google.com/store/apps/details?id=test');
  final title = find.text('Update the app');
  final home = find.text('Hello, Amelia');

  late FakeVersionPolicyApi versions;
  late List<Uri> opened;
  late bool canOpen;

  setUp(() {
    versions = FakeVersionPolicyApi();
    opened = [];
    canOpen = true;
  });

  List<Override> overrides() => [
    openUpdatePageProvider.overrideWithValue((url) async {
      opened.add(url);
      return canOpen;
    }),
  ];

  Future<void> open(WidgetTester tester, {bool signedIn = true}) async {
    final keys = FakeSecureStore();
    if (signedIn) keys.seedTokens();
    await tester.pumpMusaApp(
      FakeAuthApi(),
      keys,
      versions: versions,
      overrides: overrides(),
    );
  }

  Future<void> reopen(WidgetTester tester) async {
    for (final state in const [
      AppLifecycleState.inactive,
      AppLifecycleState.hidden,
      AppLifecycleState.paused,
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    await tester.pumpSteps();
  }

  testWidgets('this build is still allowed: the app opens as usual', (
    tester,
  ) async {
    await open(tester);
    expect(title, findsNothing);
    expect(home, findsOneWidget);
    expect(versions.calls, 1);
  });

  testWidgets('too old: only the update screen, and its button opens the '
      'store', (tester) async {
    versions.onRead = () => VersionPolicy(minBuild: 2, updateUrl: store);
    await open(tester);

    expect(title, findsOneWidget);
    expect(home, findsNothing);
    await tapLabel(tester, 'Update now');
    expect(opened, [store]);
    expect(find.textContaining("Couldn't open the store"), findsNothing);
  });

  testWidgets('also before signing in', (tester) async {
    versions.onRead = () => VersionPolicy(minBuild: 2, updateUrl: store);
    await open(tester, signedIn: false);
    expect(title, findsOneWidget);
  });

  testWidgets('the store will not open: says what to do', (tester) async {
    canOpen = false;
    versions.onRead = () => VersionPolicy(minBuild: 2, updateUrl: store);
    await open(tester);
    await tapLabel(tester, 'Update now');
    expect(find.textContaining("Couldn't open the store"), findsOneWidget);
  });

  testWidgets('no store page: contact the school, and check again', (
    tester,
  ) async {
    versions.onRead = () => const VersionPolicy(minBuild: 2);
    await open(tester);
    expect(find.textContaining('Contact the school'), findsOneWidget);
    expect(find.text('Update now'), findsNothing);

    versions.onRead = () => const VersionPolicy(minBuild: 1);
    await tapLabel(tester, 'Check again');
    expect(title, findsNothing);
    expect(home, findsOneWidget);
  });

  testWidgets('a failed check never locks anyone out', (tester) async {
    versions.onRead = () => throw const NetworkFailure();
    await open(tester);
    expect(home, findsOneWidget);
  });

  testWidgets('a slow answer does not hold the app up', (tester) async {
    final answer = Completer<VersionPolicy>();
    versions.onRead = () => answer.future;
    await open(tester);
    expect(home, findsOneWidget);

    answer.complete(VersionPolicy(minBuild: 2, updateUrl: store));
    await tester.pumpSteps();
    expect(title, findsOneWidget);
  });

  testWidgets('asks again when the app is opened again', (tester) async {
    await open(tester);
    versions.onRead = () => VersionPolicy(minBuild: 2, updateUrl: store);
    await reopen(tester);
    expect(title, findsOneWidget);

    // Offline now: the last answer stands.
    versions.onRead = () => throw const NetworkFailure();
    await reopen(tester);
    expect(title, findsOneWidget);
  });

  testWidgets('never interrupts a class: waits until it is left', (
    tester,
  ) async {
    final world = ScreenWorld(Who.student);
    versions = world.versions;
    await world.open(tester, Routes.studentHome, theme: ThemeMode.light);
    final router = ProviderScope.containerOf(
      tester.element(find.byType(MusaApp)),
    ).read(appRouterProvider);
    // Opened on top of another page, as the class page does.
    unawaited(router.push(Routes.classRoom(Role.student, 'm-1')));
    await tester.pumpSteps();
    expect(find.byType(ClassRoomScreen), findsOneWidget);

    versions.onRead = () => VersionPolicy(minBuild: 2, updateUrl: store);
    await reopen(tester);
    expect(versions.calls, 2);
    expect(title, findsNothing);
    expect(find.byType(ClassRoomScreen), findsOneWidget);

    router.pop();
    await tester.pumpSteps();
    expect(title, findsOneWidget);
  });

  for (final hasStore in const [true, false]) {
    final kind = hasStore ? 'with a store page' : 'without one';
    for (final theme in const [ThemeMode.light, ThemeMode.dark]) {
      testWidgets('$kind, ${theme.name}: targets, labels and contrast', (
        tester,
      ) async {
        final semantics = tester.ensureSemantics();
        final world = ScreenWorld(Who.student);
        world.versions.onRead = () =>
            VersionPolicy(minBuild: 2, updateUrl: hasStore ? store : null);
        await world.open(tester, Routes.updateRequired, theme: theme);
        expect(title, findsOneWidget);
        await expectAccessible(tester);
        semantics.dispose();
      });
    }

    testWidgets('$kind: 200% text fits a small phone', (tester) async {
      tester.view.physicalSize = const Size(320, 568);
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      versions.onRead = () =>
          VersionPolicy(minBuild: 2, updateUrl: hasStore ? store : null);
      await open(tester);
      expect(tester.takeException(), isNull);
      expect(title, findsOneWidget);
    });
  }

  group('what the server says', () {
    Future<VersionPolicy> read(Object body, TargetPlatform platform) async {
      debugDefaultTargetPlatformOverride = platform;
      try {
        final dio = Dio(BaseOptions(baseUrl: 'http://api.test'))
          ..interceptors.add(
            InterceptorsWrapper(
              onRequest: (options, handler) {
                expect(options.path, '/api/v1/app/versions');
                handler.resolve(
                  Response<Map<String, dynamic>>(
                    requestOptions: options,
                    statusCode: 200,
                    data: {'data': body},
                  ),
                );
              },
            ),
          );
        return await VersionPolicyApi(dio).read();
      } finally {
        debugDefaultTargetPlatformOverride = null;
      }
    }

    final body = {
      'android': {'minBuild': 7, 'updateUrl': '$store'},
      'ios': {'minBuild': 3, 'updateUrl': null},
    };

    test('each platform reads its own part', () async {
      final android = await read(body, TargetPlatform.android);
      expect((android.minBuild, android.updateUrl), (7, store));
      final ios = await read(body, TargetPlatform.iOS);
      expect((ios.minBuild, ios.updateUrl), (3, null));
    });

    test('only an https link is opened', () async {
      final policy = await read({
        'android': {'minBuild': 7, 'updateUrl': 'intent://evil'},
      }, TargetPlatform.android);
      expect(policy.updateUrl, isNull);
    });

    test('an answer it cannot read is a failure, not an update', () {
      expect(read({}, TargetPlatform.android), throwsA(isA<AppFailure>()));
    });
  });
}
