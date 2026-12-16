import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/theme/app_theme.dart';
import 'package:musa_theory/core/widgets/widgets.dart';
import 'package:musa_theory/features/admin/data/admin_models.dart';
import 'package:musa_theory/features/groups/data/groups_models.dart';

import '../helpers/fake_photos.dart';

void main() {
  Future<void> show(WidgetTester tester, Widget child) => tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light(),
      home: Scaffold(body: Center(child: child)),
    ),
  );

  testWidgets('shows initials without a photo', (tester) async {
    await show(tester, const PersonAvatar(name: 'Amelia Clarke'));
    expect(find.text('AC'), findsOneWidget);
    expect(find.byType(Image), findsNothing);
  });

  testWidgets('shows the photo over the initials once it arrives', (
    tester,
  ) async {
    PersonAvatar.debugImage = testPhotoImage;
    addTearDown(() => PersonAvatar.debugImage = null);
    await show(
      tester,
      PersonAvatar(name: 'Ben Ward', photoUrl: testPhoto('ben')),
    );
    double opacity() =>
        tester.widget<AnimatedOpacity>(find.byType(AnimatedOpacity)).opacity;
    expect(opacity(), 0);
    expect(find.text('BW'), findsOneWidget);

    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 100)),
    );
    await tester.pump();
    expect(opacity(), 1);
  });

  testWidgets('falls back to initials when the photo can’t load', (
    tester,
  ) async {
    // Nothing answers in tests, so the download fails.
    await show(
      tester,
      const PersonAvatar(
        name: 'Ben Ward',
        photoUrl: 'https://storage.test/gone.jpg?signature=old',
      ),
    );
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 100)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(find.text('BW'), findsOneWidget);
  });

  testWidgets('is silent to screen readers: the name is next to it', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    await show(tester, const PersonAvatar(name: 'Amelia Clarke'));
    expect(find.bySemanticsLabel('AC'), findsNothing);
    semantics.dispose();
  });

  test('a newly signed link to the same photo is the same picture', () {
    const first = PersonPhoto('https://s.test/photos/u/1.jpg?sig=a');
    expect(first, const PersonPhoto('https://s.test/photos/u/1.jpg?sig=b'));
    expect(
      first,
      isNot(const PersonPhoto('https://s.test/photos/u/2.jpg?sig=a')),
    );
  });

  test('reads the photo link the API sends with a person', () {
    expect(
      PersonRef.fromJson({'id': '1', 'name': 'Ben', 'photoUrl': 'https://x'})
          .photoUrl,
      'https://x',
    );
    // Responses that only name someone have no link.
    expect(PersonRef.fromJson({'id': '1', 'name': 'Ben'}).photoUrl, isNull);
    final enrolled = Enrollment.fromJson({
      'id': 'e',
      'student': {'id': 's', 'name': 'Amelia', 'photoUrl': 'https://y'},
      'status': 'ACTIVE',
      'enrolledAt': '2026-12-01T10:00:00.000Z',
    });
    expect(enrolled.studentPhotoUrl, 'https://y');
  });
}
