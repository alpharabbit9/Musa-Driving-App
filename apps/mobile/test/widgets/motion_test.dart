import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/theme/tokens/app_tokens.dart';
import 'package:musa_theory/core/widgets/widgets.dart';

import '../helpers/pump.dart';

/// The app's motion: what moves, for how long, and that reduce motion
/// takes the movement out.
void main() {
  const items = [
    AppNavItem(label: 'Home', icon: Icons.home),
    AppNavItem(label: 'Classes', icon: Icons.event),
    AppNavItem(label: 'Profile', icon: Icons.person),
  ];

  Widget nav(int index, {bool reduceMotion = false}) => Builder(
    builder: (context) => MediaQuery(
      data: MediaQuery.of(context).copyWith(disableAnimations: reduceMotion),
      child: Align(
        alignment: Alignment.bottomCenter,
        child: AppBottomNav(
          items: items,
          currentIndex: index,
          onSelected: (_) {},
        ),
      ),
    ),
  );

  // The lens surface (AnimatedSlide's translation applies to its child),
  // left edge in global coordinates.
  Finder lens() => find
      .descendant(
        of: find.byType(AnimatedSlide).first,
        matching: find.byType(DecoratedBox),
      )
      .first;
  double lensLeft(WidgetTester tester) => tester.getTopLeft(lens()).dx;

  testWidgets('the tab lens glides to the selected tab', (tester) async {
    await tester.pumpThemed(nav(0));
    final start = lensLeft(tester);
    final tabWidth = tester.getSize(lens()).width;

    await tester.pumpThemed(nav(2));
    await tester.pump(AppMotion.emphasized ~/ 4);
    final midway = lensLeft(tester);
    expect(midway, greaterThan(start));
    expect(midway, lessThan(start + 2 * tabWidth));

    await tester.pumpAndSettle();
    expect(lensLeft(tester), closeTo(start + 2 * tabWidth, 0.5));
  });

  testWidgets('with reduce motion the lens jumps', (tester) async {
    await tester.pumpThemed(nav(0, reduceMotion: true));
    final start = lensLeft(tester);
    final tabWidth = tester.getSize(lens()).width;

    await tester.pumpThemed(nav(2, reduceMotion: true));
    await tester.pump();
    expect(lensLeft(tester), closeTo(start + 2 * tabWidth, 0.5));
  });

  testWidgets('content that arrives after loading fades in', (tester) async {
    Widget body(AsyncValue<String> value) => AsyncBody<String>(
      value: value,
      onRetry: () {},
      builder: (context, text) => Text(text),
    );

    await tester.pumpThemed(body(const AsyncLoading()));
    await tester.pumpThemed(body(const AsyncData('Ready')));
    await tester.pump(AppMotion.standard ~/ 4);
    final fade = tester.widget<FadeTransition>(
      find
          .ancestor(
            of: find.text('Ready'),
            matching: find.byType(FadeTransition),
          )
          .first,
    );
    expect(fade.opacity.value, lessThan(1));

    await tester.pumpAndSettle();
    expect(find.byType(LoadingState), findsNothing);
  });

  testWidgets('content already there on the first frame does not animate', (
    tester,
  ) async {
    await tester.pumpThemed(
      AsyncBody<String>(
        value: const AsyncData('Ready'),
        onRetry: () {},
        builder: (context, text) => Text(text),
      ),
    );
    final fade = tester.widget<FadeTransition>(
      find
          .ancestor(
            of: find.text('Ready'),
            matching: find.byType(FadeTransition),
          )
          .first,
    );
    expect(fade.opacity.value, 1);
  });
}
