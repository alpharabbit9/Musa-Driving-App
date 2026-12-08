import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/network/app_failure.dart';
import 'package:musa_theory/core/network/paged.dart';
import 'package:musa_theory/core/widgets/widgets.dart';

import '../helpers/pump.dart';

Paged<String> _page(int page, int totalPages, int size) => Paged(
  items: [for (var i = 0; i < size; i++) 'Row ${(page - 1) * size + i + 1}'],
  page: page,
  pageSize: size,
  total: totalPages * size,
  totalPages: totalPages,
);

void main() {
  Widget list({
    required PageFetcher<String> fetch,
    Object? reloadKey,
    Widget? header,
  }) => PagedListView<String>(
    fetch: fetch,
    reloadKey: reloadKey,
    header: header,
    itemKey: (row) => row,
    empty: const EmptyState(title: 'Nothing here'),
    itemBuilder: (context, row) => ListRow(title: row),
  );

  testWidgets('loads the next page as the end comes into view', (tester) async {
    final asked = <int>[];
    await tester.pumpThemed(
      list(
        fetch: (page) async {
          asked.add(page);
          return _page(page, 3, 10);
        },
      ),
    );
    await tester.pump();
    expect(find.text('Row 1'), findsOneWidget);

    await tester.drag(find.byType(Scrollable).first, const Offset(0, -2000));
    await tester.pump();
    await tester.pump();
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -2000));
    await tester.pump();
    await tester.pump();
    expect(asked, [1, 2, 3]);
  });

  testWidgets('an older answer never replaces a newer filter’s rows', (
    tester,
  ) async {
    final slow = Completer<Paged<String>>();
    String filter = 'old';
    late StateSetter setOuter;
    await tester.pumpThemed(
      StatefulBuilder(
        builder: (context, setState) {
          setOuter = setState;
          return list(
            reloadKey: filter,
            fetch: (page) => filter == 'old'
                ? slow.future
                : Future.value(
                    Paged(
                      items: const ['New row'],
                      page: 1,
                      pageSize: 20,
                      total: 1,
                      totalPages: 1,
                    ),
                  ),
          );
        },
      ),
    );
    setOuter(() => filter = 'new');
    await tester.pump();
    await tester.pump();
    expect(find.text('New row'), findsOneWidget);

    slow.complete(_page(1, 1, 3));
    await tester.pump();
    expect(find.text('New row'), findsOneWidget);
    expect(find.text('Row 1'), findsNothing);
  });

  testWidgets('shows the empty state, and an error with a retry', (
    tester,
  ) async {
    var fail = true;
    await tester.pumpThemed(
      list(
        fetch: (page) async {
          if (fail) throw const NetworkFailure();
          return Paged(
            items: const [],
            page: 1,
            pageSize: 20,
            total: 0,
            totalPages: 0,
          );
        },
      ),
    );
    await tester.pump();
    expect(find.text("Couldn't load this"), findsOneWidget);

    fail = false;
    await tester.tap(find.text('Try again'));
    await tester.pump();
    await tester.pump();
    expect(find.text('Nothing here'), findsOneWidget);
  });

  testWidgets('filter chips announce the selected choice', (tester) async {
    final handle = tester.ensureSemantics();
    String selected = 'a';
    await tester.pumpThemed(
      StatefulBuilder(
        builder: (context, setState) => FilterChips<String>(
          label: 'Role',
          selected: selected,
          onSelected: (value) => setState(() => selected = value),
          options: const [
            FilterOption('a', 'Everyone'),
            FilterOption('b', 'Students'),
          ],
        ),
      ),
    );
    expect(
      tester.getSemantics(find.text('Everyone')),
      matchesSemantics(
        label: 'Everyone',
        isButton: true,
        isSelected: true,
        hasSelectedState: true,
        isInMutuallyExclusiveGroup: true,
        hasTapAction: true,
      ),
    );
    await tester.tap(find.text('Students'));
    await tester.pumpAndSettle();
    expect(selected, 'b');
    // The pill looks 36dp tall but its touch target is 48dp.
    final target = find.ancestor(
      of: find.text('Students'),
      matching: find.byType(GestureDetector),
    );
    expect(tester.getSize(target.first).height, greaterThanOrEqualTo(48));
    handle.dispose();
  });
}
