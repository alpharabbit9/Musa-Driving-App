import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

/// Golden tests draw real text and icons, so the pictures can be read:
/// Roboto from the Flutter SDK (the Android system font, Design.md §4.1)
/// the Lucide icon font from its package, and Sora (the sign-in screen). Other tests keep Flutter's
/// block font, which makes layout identical on every machine.
///
/// Font rendering differs a little between Windows, macOS and Linux, so
/// these tests are tagged `golden` and kept out of CI. Run and update them
/// on one machine:
///
///     flutter test --tags golden
///     flutter test --tags golden --update-goldens
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  TestWidgetsFlutterBinding.ensureInitialized();
  // Styles with no font family (the app's type scale) mean "the system
  // font" on a phone; in tests that is the FlutterTest family.
  for (final family in const ['Roboto', 'FlutterTest']) {
    await _loadRoboto(family);
  }
  await _loadFont('MaterialIcons', _sdkFont('materialicons-regular.otf'));
  await _loadFont(
    'packages/lucide_icons_flutter/Lucide',
    rootBundle.load('packages/lucide_icons_flutter/assets/lucide.ttf'),
  );
  // Sora, the sign-in screen's bundled typeface.
  final sora = FontLoader('Sora');
  for (final weight in const [400, 500, 600, 700]) {
    sora.addFont(rootBundle.load('assets/fonts/Sora-$weight.ttf'));
  }
  await sora.load();
  await testMain();
}

/// The SDK's copy of the Material fonts (Roboto and Material Icons).
Directory get _materialFonts {
  final root = Platform.environment['FLUTTER_ROOT'];
  if (root == null) {
    throw StateError('FLUTTER_ROOT is not set; run with `flutter test`.');
  }
  return Directory('$root/bin/cache/artifacts/material_fonts');
}

Future<ByteData> _sdkFont(String name) =>
    File('${_materialFonts.path}/$name')
        .readAsBytes()
        .then(ByteData.sublistView);

Future<void> _loadRoboto(String family) async {
  final loader = FontLoader(family);
  for (final file in _materialFonts.listSync().whereType<File>()) {
    final name = file.uri.pathSegments.last;
    if (name.startsWith('roboto-') &&
        !name.contains('condensed') &&
        name.endsWith('.ttf')) {
      loader.addFont(_sdkFont(name));
    }
  }
  await loader.load();
}

Future<void> _loadFont(String family, Future<ByteData> data) =>
    (FontLoader(family)..addFont(data)).load();
