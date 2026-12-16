@Tags(['golden'])
library;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/push/push_banner.dart';
import 'package:musa_theory/core/push/push_messaging.dart';
import 'package:musa_theory/core/router/routes.dart';
import 'package:musa_theory/core/utils/uk_time.dart';

import '../helpers/fake_auth.dart';
import '../helpers/screen_world.dart';

/// Pushes over an open app: the "Live now" card, and other news.
void main() {
  setUpAll(UkTime.initialise);

  final live = PushMessage.fromData(const {
    'type': 'meeting.started',
    'title': 'Class started: Road signs and markings',
    'meetingId': 'm-9',
    'meetingTitle': 'Road signs and markings',
    'groupName': 'Tuesday evenings',
    'endsAt': '2026-12-15T19:30:00.000Z',
  });
  const news = PushMessage(
    type: 'meeting.rescheduled',
    title: 'Class time changed: Hazard perception',
    body: 'Now Wed 16 Dec, 18:00–19:30 (UK time) · Tuesday evenings',
    meetingId: 'm-2',
  );

  for (final theme in const [ThemeMode.light, ThemeMode.dark]) {
    for (final (name, message, kind) in [
      ('live', live, LiveClassBanner),
      ('news', news, NewsBanner),
    ]) {
      testWidgets('$name (${theme.name})', (tester) async {
        tester.view.physicalSize = const Size(393, 852);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);

        final world = ScreenWorld(Who.student);
        await world.open(tester, Routes.studentHome, theme: theme);
        world.push.foreground.add(message);
        await tester.pumpSteps(12);
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 50)),
        );
        await tester.pumpSteps(4);
        expect(find.byType(kind), findsOneWidget);

        await expectLater(
          find.byType(MaterialApp),
          matchesGoldenFile('screens/push_${name}_${theme.name}.png'),
        );
      });
    }
  }
}
