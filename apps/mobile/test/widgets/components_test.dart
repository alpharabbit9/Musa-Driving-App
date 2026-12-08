import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/widgets/widgets.dart';

import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../helpers/pump.dart';

void main() {
  group('AppButton', () {
    testWidgets('calls onPressed and meets the 48dp touch target', (
      tester,
    ) async {
      var taps = 0;
      await tester.pumpThemed(
        Center(
          child: AppButton(label: 'Join meeting', onPressed: () => taps++),
        ),
      );
      await tester.tap(find.text('Join meeting'));
      expect(taps, 1);
      expect(
        tester.getSize(find.byType(TextButton)).height,
        greaterThanOrEqualTo(48),
      );
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(textContrastGuideline));
    });

    testWidgets('loading disables taps and announces loading', (tester) async {
      var taps = 0;
      final handle = tester.ensureSemantics();
      await tester.pumpThemed(
        Center(
          child: AppButton(
            label: 'Save',
            loading: true,
            onPressed: () => taps++,
          ),
        ),
      );
      await tester.tap(find.byType(AppButton), warnIfMissed: false);
      expect(taps, 0);
      expect(
        tester.getSemantics(find.byType(AppButton)),
        matchesSemantics(label: 'Save', value: 'Loading'),
      );
      handle.dispose();
    });

    testWidgets('disabled button does not scale on press', (tester) async {
      await tester.pumpThemed(
        const Center(child: AppButton(label: 'Off', onPressed: null)),
      );
      expect(find.byType(AnimatedScale), findsNothing);
    });

    testWidgets('enabled button scales to 0.96 while pressed', (tester) async {
      await tester.pumpThemed(
        Center(
          child: AppButton(label: 'On', onPressed: () {}),
        ),
      );
      final gesture = await tester.startGesture(
        tester.getCenter(find.text('On')),
      );
      await tester.pump(const Duration(milliseconds: 200));
      expect(
        tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale,
        0.96,
      );
      await gesture.up();
      await tester.pump(const Duration(milliseconds: 200));
      expect(tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale, 1);
    });
  });

  testWidgets('StatusPill reads its status to screen readers', (tester) async {
    final handle = tester.ensureSemantics();
    await tester.pumpThemed(
      const Center(
        child: StatusPill(label: 'Live', tone: StatusTone.danger),
      ),
    );
    expect(find.bySemanticsLabel('Status: Live'), findsOneWidget);
    await expectLater(tester, meetsGuideline(textContrastGuideline));
    handle.dispose();
  });

  testWidgets('AppSwitchRow toggles when the row is tapped', (tester) async {
    var value = false;
    await tester.pumpThemed(
      StatefulBuilder(
        builder: (context, setState) => AppSwitchRow(
          title: 'Class reminders',
          value: value,
          onChanged: (v) => setState(() => value = v),
        ),
      ),
    );
    await tester.tap(find.text('Class reminders'));
    await tester.pump();
    expect(value, isTrue);
  });

  testWidgets('AppTextField shows the error with an icon below the field', (
    tester,
  ) async {
    await tester.pumpThemed(
      const Padding(
        padding: EdgeInsets.all(16),
        child: AppTextField(
          label: 'Mobile number',
          error: 'Enter a UK mobile number.',
        ),
      ),
    );
    expect(find.text('Mobile number'), findsOneWidget);
    expect(find.text('Enter a UK mobile number.'), findsOneWidget);
    expect(
      tester.getTopLeft(find.text('Enter a UK mobile number.')).dy,
      greaterThan(tester.getBottomLeft(find.byType(TextField)).dy),
    );
  });

  testWidgets('showConfirmDialog resolves true only on confirm', (
    tester,
  ) async {
    bool? result;
    await tester.pumpThemed(
      Builder(
        builder: (context) => Center(
          child: AppButton(
            label: 'Open',
            onPressed: () async {
              result = await showConfirmDialog(
                context,
                title: 'Remove student?',
                message: 'They will lose access.',
                confirmLabel: 'Remove student',
                destructive: true,
              );
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(result, isFalse);

    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Remove student'));
    await tester.pumpAndSettle();
    expect(result, isTrue);
  });

  test('ProfileHeader.initialsOf', () {
    expect(ProfileHeader.initialsOf('Amira Khan'), 'AK');
    expect(ProfileHeader.initialsOf('  musa  '), 'M');
    expect(ProfileHeader.initialsOf('Mary Jane Smith'), 'MS');
    expect(ProfileHeader.initialsOf(''), '?');
  });

  testWidgets('AppLogo renders the brand asset with a label', (tester) async {
    final handle = tester.ensureSemantics();
    await tester.pumpThemed(const Center(child: AppLogo(size: 96)));
    await tester.pumpAndSettle();
    expect(find.bySemanticsLabel(RegExp('logo')), findsOneWidget);
    expect(tester.getSize(find.byType(AppLogo)), const Size(96, 96));
    handle.dispose();
  });

  testWidgets('AppBottomNav labels position and unread count', (tester) async {
    final handle = tester.ensureSemantics();
    var index = 0;
    await tester.pumpThemed(
      Align(
        alignment: Alignment.bottomCenter,
        child: AppBottomNav(
          currentIndex: index,
          onSelected: (i) => index = i,
          items: const [
            AppNavItem(label: 'Home', icon: Icons.home),
            AppNavItem(
              label: 'Alerts',
              icon: Icons.notifications,
              badgeCount: 3,
            ),
          ],
        ),
      ),
    );
    expect(
      find.bySemanticsLabel('Alerts, 3 unread, Tab 2 of 2'),
      findsOneWidget,
    );
    await tester.tap(find.text('Alerts'));
    expect(index, 1);
    handle.dispose();
  });

  for (final MapEntry(key: name, value: colors) in bothThemes.entries) {
    testWidgets('text contrast meets AA in the $name theme', (tester) async {
      await tester.pumpThemed(
        colors: colors,
        ListView(
          padding: const EdgeInsets.all(16),
          children: [
            AppButton(label: 'Primary', onPressed: () {}),
            AppButton.secondary(label: 'Secondary', onPressed: () {}),
            AppButton.tertiary(label: 'Tertiary', onPressed: () {}),
            AppButton.destructive(label: 'Remove student', onPressed: () {}),
            const Wrap(
              children: [
                StatusPill(label: 'Live', tone: StatusTone.danger),
                StatusPill(label: 'Present', tone: StatusTone.success),
                StatusPill(label: 'Scheduled', tone: StatusTone.info),
                StatusPill(label: 'Pending', tone: StatusTone.warning),
                StatusPill(label: 'Ended'),
              ],
            ),
            const AppCard(child: Text('Card text')),
            GroupedSection(
              header: 'Settings',
              footer: 'Footer text',
              children: [
                ListRow(title: 'Language', value: 'English (UK)', onTap: () {}),
                ListRow(
                  title: 'Sign out',
                  leadingIcon: LucideIcons.logOut,
                  destructive: true,
                  onTap: () {},
                ),
              ],
            ),
            const AppTextField(
              label: 'Mobile number',
              error: 'Enter a number.',
            ),
            const ProfileHeader(name: 'Amira Khan', subtitle: 'Student'),
            FilterChips<int>(
              selected: 1,
              onSelected: (_) {},
              options: const [
                FilterOption(1, 'Everyone'),
                FilterOption(2, 'Students'),
              ],
            ),
            AppSearchField(hint: 'Name or phone number', onChanged: (_) {}),
          ],
        ),
      );
      await expectLater(tester, meetsGuideline(textContrastGuideline));
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    });
  }
}
