import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/admin/data/admin_api.dart';
import 'package:musa_theory/features/groups/data/groups_api.dart';
import 'package:musa_theory/features/groups/data/groups_models.dart';

import '../helpers/fake_admin.dart';
import '../helpers/fake_auth.dart';
import '../helpers/fake_groups.dart';

/// Groups, enrolments and assignments (plan.md Phase 5) in the real app,
/// over fake APIs. The school teaches one course, so groups are the top
/// level of Group Management.
void main() {
  setUpAll(UkTime.initialise);

  late FakeAuthApi auth;
  late FakeSecureStore store;
  late FakeAdminApi admin;
  late FakeGroupsApi groups;

  setUp(() {
    auth = FakeAuthApi()
      ..onMe = () => fakeMe(roles: [Role.admin], name: 'Alex Morgan');
    store = FakeSecureStore()..seedTokens();
    admin = FakeAdminApi()
      ..add(adminUser(id: 'user-1', name: 'Alex Morgan', roles: [Role.admin]))
      ..add(adminUser(id: 'st-1', name: 'Amelia Clarke'))
      ..add(
        adminUser(
          id: 'st-2',
          name: 'Rhys Evans',
          status: AccountStatus.suspended,
        ),
      )
      ..add(adminUser(id: 'in-1', name: 'Ben Ward', roles: [Role.instructor]));
    groups = FakeGroupsApi()
      ..names.addAll({
        for (final user in admin.people.values) user.id: user.displayName,
      });
  });

  Future<void> pump(WidgetTester tester) async {
    // Tall enough that long screens build every row.
    tester.view.physicalSize = const Size(1200, 7200);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpMusaApp(
      auth,
      store,
      overrides: [
        adminApiProvider.overrideWithValue(admin),
        groupsApiProvider.overrideWithValue(groups),
      ],
    );
  }

  testWidgets('admin adds a group, enrols a student and assigns an '
      'instructor (Phase 5 exit criterion)', (tester) async {
    await pump(tester);
    await tapLabel(tester, 'Groups');
    expect(find.text('No groups yet'), findsOneWidget);

    await tapLabel(tester, 'Add a group');
    await tapLabel(tester, 'Add group');
    expect(find.text('Use 2 characters or more.'), findsOneWidget);
    await enterField(tester, 'Group name', '  Tuesday   evenings ');
    await tapLabel(tester, 'Add group');
    expect(groups.calls, contains('createGroup:Tuesday evenings'));
    expect(find.text('Tuesday evenings'), findsOneWidget);
    expect(find.text('No instructor yet'), findsNothing);

    // Enrol: suspended students are listed but can't be picked.
    await tapLabel(tester, 'Enrol a student');
    expect(find.text('Rhys Evans'), findsOneWidget);
    await tapLabel(tester, 'Rhys Evans');
    expect(groups.calls.where((c) => c.startsWith('enrol')), isEmpty);
    await tapLabel(tester, 'Amelia Clarke');
    expect(groups.calls.last, endsWith(':st-1'));
    expect(find.text('Amelia Clarke enrolled'), findsOneWidget);
    expect(find.text('1 student'), findsOneWidget);
    expect(find.text('+44 7700 900123'), findsOneWidget);

    await tapLabel(tester, 'Assign an instructor');
    expect(find.text('Amelia Clarke'), findsNothing);
    await tapLabel(tester, 'Ben Ward');
    expect(groups.calls.last, endsWith(':in-1'));
    expect(find.text('Ben Ward now teaches this group'), findsOneWidget);
    expect(find.text('Instructor'), findsOneWidget);
  });

  testWidgets('removing a student asks first and sends the reason', (
    tester,
  ) async {
    final group = groups.addGroup('Tuesday evenings', id: 'g-1');
    groups.students[group]!['st-1'] = 'Amelia Clarke';
    await pump(tester);
    await tapLabel(tester, 'Groups');
    await tapLabel(tester, 'Tuesday evenings');

    await tester.tap(find.byTooltip('Remove Amelia Clarke'));
    await tester.pumpSteps();
    expect(find.text('Remove Amelia Clarke?'), findsOneWidget);
    await tester.enterText(
      find.descendant(
        of: find.byType(Dialog),
        matching: find.byType(TextField),
      ),
      'Moved to Thursdays',
    );
    await tapLabel(tester, 'Remove student');

    expect(groups.calls, contains('remove:g-1:st-1:Moved to Thursdays'));
    expect(find.text('Amelia Clarke removed'), findsOneWidget);
    expect(find.text('0 students'), findsOneWidget);

    // The removal is kept as history, collapsed under "Past students".
    final toggle = find.text('Show 1 past student');
    await tester.scrollUntilVisible(toggle, 200);
    expect(find.text('Amelia Clarke'), findsNothing);
    await tester.tap(toggle);
    await tester.pumpSteps();
    expect(find.text('Hide past students'), findsOneWidget);
    expect(find.text('Amelia Clarke'), findsOneWidget);
    expect(
      find.text('Removed 03/12/2026 by Alex Morgan\n“Moved to Thursdays”'),
      findsOneWidget,
    );
  });

  testWidgets('archiving a group warns that its upcoming classes are '
      'cancelled, and says how many were', (tester) async {
    groups
      ..addGroup('Tuesday evenings', id: 'g-1')
      ..cancelledOnArchive = 2;
    await pump(tester);
    await tapLabel(tester, 'Groups');
    await tapLabel(tester, 'Tuesday evenings');

    final archive = find.text('Archive group');
    await tester.scrollUntilVisible(archive, 200);
    await tapLabel(tester, 'Archive group');
    expect(find.text('Archive Tuesday evenings?'), findsOneWidget);
    expect(
      find.textContaining('Its upcoming classes are cancelled'),
      findsOneWidget,
    );
    // Keeping the group changes nothing.
    await tapLabel(tester, 'Keep group');
    expect(groups.calls, isNot(contains('archiveGroup:g-1')));

    await tapLabel(tester, 'Archive group');
    await tester.tap(
      find.descendant(
        of: find.byType(Dialog),
        matching: find.text('Archive group'),
      ),
    );
    await tester.pumpSteps();
    expect(groups.calls, contains('archiveGroup:g-1'));
    expect(
      find.text('Group archived. 2 upcoming classes cancelled'),
      findsOneWidget,
    );
    expect(find.text('Restore group'), findsOneWidget);
    expect(
      find.textContaining('Classes cancelled when it was archived stay'),
      findsOneWidget,
    );
  });

  testWidgets('the group list searches and switches to archived groups', (
    tester,
  ) async {
    groups
      ..addGroup('Tuesday evenings')
      ..addGroup('Saturday mornings');
    final old = groups.addGroup('Summer crash course');
    groups.groupStatus[old] = RecordStatus.archived;
    await pump(tester);
    await tapLabel(tester, 'Groups');
    expect(find.text('Tuesday evenings'), findsOneWidget);
    expect(find.text('Saturday mornings'), findsOneWidget);
    expect(find.text('Summer crash course'), findsNothing);

    await tester.enterText(find.byType(TextField), 'sat');
    await tester.pumpSteps();
    expect(find.text('Tuesday evenings'), findsNothing);
    expect(find.text('Saturday mornings'), findsOneWidget);

    await tester.enterText(find.byType(TextField), '');
    await tapLabel(tester, 'Archived');
    expect(find.text('Summer crash course'), findsOneWidget);
    expect(find.text('Tuesday evenings'), findsNothing);
  });

  testWidgets('a person record lists their groups and enrols them in one', (
    tester,
  ) async {
    groups.addGroup('Tuesday evenings', id: 'g-1');
    await pump(tester);
    await tapLabel(tester, 'People');
    await tapLabel(tester, 'Amelia Clarke');
    expect(find.text('Groups they’re in'), findsOneWidget);

    await tapLabel(tester, 'Enrol in a group');
    await tapLabel(tester, 'Tuesday evenings');
    expect(groups.calls, contains('enrol:g-1:st-1'));
    expect(
      find.text('Amelia Clarke enrolled in Tuesday evenings'),
      findsOneWidget,
    );
    expect(find.text('Tuesday evenings'), findsOneWidget);
  });

  testWidgets('instructor sees the groups they teach and a class list '
      'without phone numbers or changes', (tester) async {
    auth.onMe = () => fakeMe(roles: [Role.instructor], name: 'Ben Ward');
    final group = groups.addGroup('Tuesday evenings');
    groups
      ..students[group]!['st-1'] = 'Amelia Clarke'
      ..instructors[group]!['in-1'] = 'Ben Ward'
      ..ownGroupIds = [group]
      ..viewer = (canManage: false, canTeach: true);
    await groups.removeEnrollment(group, 'st-1');
    groups.students[group]!['st-1'] = 'Amelia Clarke';
    await pump(tester);

    expect(find.text('Groups you teach'), findsOneWidget);
    await tapLabel(tester, 'Tuesday evenings');
    expect(find.text('Amelia Clarke'), findsOneWidget);
    expect(find.text('1 student'), findsOneWidget);
    expect(find.text('+44 7700 900123'), findsNothing);
    expect(find.text('Enrol a student'), findsNothing);
    expect(find.byTooltip('Remove Amelia Clarke'), findsNothing);
    expect(find.byTooltip('Edit group'), findsNothing);
    // Removal history is for admins only.
    expect(find.text('Past students'), findsNothing);
    // The bottom bar stays: the group opens inside the Home tab.
    expect(find.text('Classes'), findsOneWidget);
  });

  testWidgets('student sees their groups and instructors, not the class '
      'list', (tester) async {
    auth.onMe = () => fakeMe(roles: [Role.student], name: 'Amelia Clarke');
    final group = groups.addGroup('Tuesday evenings');
    groups
      ..students[group]!['st-1'] = 'Amelia Clarke'
      ..instructors[group]!['in-1'] = 'Ben Ward'
      ..ownGroupIds = [group]
      ..viewer = (canManage: false, canTeach: false);
    await pump(tester);

    expect(find.text('Your groups'), findsOneWidget);
    expect(find.textContaining('1 student'), findsNothing);
    await tapLabel(tester, 'Tuesday evenings');
    expect(find.text('Ben Ward'), findsOneWidget);
    expect(find.text('Amelia Clarke'), findsNothing);
    expect(find.text('Students'), findsNothing);
  });

  testWidgets('the admin group screen meets tap target, label and contrast '
      'guidelines', (tester) async {
    final semantics = tester.ensureSemantics();
    final group = groups.addGroup('Tuesday evenings');
    groups
      ..students[group]!['st-1'] = 'Amelia Clarke'
      ..instructors[group]!['in-1'] = 'Ben Ward';
    await pump(tester);
    await tapLabel(tester, 'Groups');
    await tapLabel(tester, 'Tuesday evenings');

    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(textContrastGuideline));
    semantics.dispose();
  });

  testWidgets('a student with no group is told what happens next', (
    tester,
  ) async {
    auth.onMe = () => fakeMe(roles: [Role.student], name: 'Amelia Clarke');
    await pump(tester);
    expect(find.text('You’re not in a group yet'), findsOneWidget);
    expect(find.textContaining('Your school adds you'), findsOneWidget);
  });
}
