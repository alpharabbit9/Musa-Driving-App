@Tags(['golden'])
library;

import 'dart:async';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/router/routes.dart';
import 'package:musa_theory/core/update/app_update.dart';
import 'package:musa_theory/core/utils/uk_time.dart';

import '../helpers/fake_auth.dart';
import '../helpers/fake_photos.dart';
import '../helpers/screen_world.dart';

/// Phone-resolution screenshots of every screen, in light and dark, for sharing and review. Not a comparison test: it
/// only runs when SCREENSHOT_DIR is set, and writes
/// `<dir>/light/NN_who_screen.png` and `<dir>/dark/...`.
///
///     $env:SCREENSHOT_DIR = "C:\path\to\screenshots"
///     flutter test test/goldens/all_screenshots_test.dart
///
/// Uses the golden tests' fonts (flutter_test_config.dart) and the fake
/// school in [ScreenWorld]. Each picture is one phone screen (393 × 852 dp
/// at 3×); longer screens are cut off at the bottom like on a phone.
final _outDir = Platform.environment['SCREENSHOT_DIR'];

typedef _Open = Future<void> Function(WidgetTester tester, ThemeMode theme);

class _Shot {
  const _Shot(this.who, this.name, this.open);

  final String who;
  final String name;
  final _Open open;
}

_Shot _fromCase(ScreenCase screen) => _Shot(
  _whoName(screen.who),
  screen.name,
  (tester, theme) =>
      ScreenWorld(screen.who).open(tester, screen.location, theme: theme),
);

String _whoName(Who who) => switch (who) {
  Who.signedOut => 'signed-out',
  Who.pending => 'pending',
  Who.student => 'student',
  Who.instructor => 'instructor',
  Who.admin => 'admin',
};

ScreenCase _case(Who who, String name) =>
    allScreens.firstWhere((s) => s.who == who && s.name == name);

/// Signs in as far as the code screen, with [world]'s fake API.
Future<void> _toCodeScreen(
  WidgetTester tester,
  ScreenWorld world,
  ThemeMode theme,
) async {
  await world.open(tester, Routes.signIn, theme: theme);
  await tester.enterText(find.byType(TextField), '07700 900123');
  await tapLabel(tester, 'Send code');
}

Future<void> _enterCode(WidgetTester tester) async {
  await tester.enterText(find.byType(TextField), '123456');
  await tester.pumpSteps();
}

/// A new number, on its way to the registration screen.
ScreenWorld _applicant() {
  final world = ScreenWorld(Who.signedOut);
  world.auth.onVerify = (_) => SignInResult(
    newAccount: true,
    tokens: tokens(),
    me: fakeMe(
      status: AccountStatus.pendingApproval,
      scope: SessionScope.statusOnly,
      name: null,
    ),
  );
  return world;
}

Future<void> _toPhotoStep(
  WidgetTester tester,
  ScreenWorld world,
  ThemeMode theme,
) async {
  await _toCodeScreen(tester, world, theme);
  await _enterCode(tester);
  await tester.enterText(find.byType(TextField), 'Amelia Clarke');
  await tapLabel(tester, 'Continue');
}

/// Screens the golden list leaves out because they need a sign-in step or
/// are dev-only.
final _extra = <String, _Shot>{
  'splash': _Shot('signed-out', 'splash', (tester, theme) async {
    // Restoring a stored session that never answers keeps the splash up.
    final world = ScreenWorld(Who.student);
    world.auth.onMe = () => Completer<Me>().future;
    await world.open(tester, Routes.splash, theme: theme);
  }),
  'code': _Shot('signed-out', 'enter_code', (tester, theme) async {
    await _toCodeScreen(tester, ScreenWorld(Who.signedOut), theme);
  }),
  'details': _Shot('signed-out', 'registration_details', (tester, theme) async {
    final world = ScreenWorld(Who.signedOut);
    world.auth.onVerify = (_) => SignInResult(
      newAccount: true,
      tokens: tokens(),
      me: fakeMe(
        status: AccountStatus.pendingApproval,
        scope: SessionScope.statusOnly,
        name: null,
      ),
    );
    await _toCodeScreen(tester, world, theme);
    await _enterCode(tester);
  }),
  'photo': _Shot('signed-out', 'registration_photo', (tester, theme) async {
    await _toPhotoStep(tester, _applicant(), theme);
  }),
  'photo_added': _Shot('signed-out', 'registration_photo_added', (
    tester,
    theme,
  ) async {
    final world = _applicant();
    world.picker.next = Uint8List.fromList([
      0x89,
      0x50,
      0x4e,
      0x47,
      0x0d,
      0x0a,
      0x1a,
      0x0a,
      0,
      0,
    ]);
    world.profile.uploadedUrl = testPhoto('amelia');
    await _toPhotoStep(tester, world, theme);
    await tapLabel(tester, 'Add a photo');
    await tapLabel(tester, 'Choose from library');
    // Past the snack bar's entrance.
    await tester.pump(const Duration(seconds: 1));
  }),
  'blocked': _Shot('signed-out', 'blocked_suspended', (tester, theme) async {
    final world = ScreenWorld(Who.signedOut);
    world.auth.onVerify = (_) => throw apiFailure(
      403,
      'ACCOUNT_SUSPENDED',
      details: {'reason': 'Unpaid fees. Please contact the school office.'},
    );
    await _toCodeScreen(tester, world, theme);
    await _enterCode(tester);
  }),
  'update': _Shot('signed-out', 'update_required', (tester, theme) async {
    final world = ScreenWorld(Who.student);
    world.versions.onRead = () => VersionPolicy(
      minBuild: 2,
      updateUrl: Uri.parse('https://play.google.com/store/apps/details?id=x'),
    );
    await world.open(tester, Routes.updateRequired, theme: theme);
  }),
  'gallery': _Shot('dev', 'component_gallery', (tester, theme) async {
    await ScreenWorld(Who.signedOut).open(tester, Routes.gallery, theme: theme);
  }),
};

/// In the order a person meets them: signing in, then each role.
List<_Shot> _allShots() {
  final signedOut = [
    _extra['splash']!,
    _fromCase(_case(Who.signedOut, 'sign_in')),
    _extra['code']!,
    _extra['details']!,
    _extra['photo']!,
    _extra['photo_added']!,
    _fromCase(_case(Who.pending, 'waiting')),
    _extra['blocked']!,
    _extra['update']!,
    _fromCase(_case(Who.signedOut, 'privacy')),
  ];
  final roles = [
    for (final who in const [Who.student, Who.instructor, Who.admin])
      for (final screen in allScreens.where((s) => s.who == who))
        _fromCase(screen),
  ];
  return [...signedOut, ...roles, _extra['gallery']!];
}

Future<void> _save(WidgetTester tester, String path) async {
  await tester.runAsync(() async {
    final image = await captureImage(tester.element(find.byType(MaterialApp)));
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    final file = File(path)..parent.createSync(recursive: true);
    await file.writeAsBytes(bytes!.buffer.asUint8List());
  });
}

void main() {
  setUpAll(UkTime.initialise);

  final shots = _allShots();
  for (final (index, shot) in shots.indexed) {
    final number = '${index + 1}'.padLeft(2, '0');
    final file = '${number}_${shot.who}_${shot.name}.png';
    for (final theme in const [ThemeMode.light, ThemeMode.dark]) {
      testWidgets('$file (${theme.name})', skip: _outDir == null, (
        tester,
      ) async {
        tester.view.physicalSize = const Size(1179, 2556);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);

        await shot.open(tester, theme);
        // Let images decode and fades finish.
        for (var i = 0; i < 3; i++) {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 150)),
          );
          await tester.pumpSteps(4);
        }

        await _save(tester, '$_outDir/${theme.name}/$file');
      });
    }
  }
}
