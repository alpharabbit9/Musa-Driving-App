import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/admin/data/admin_api.dart';
import 'package:musa_theory/features/courses/data/courses_api.dart';

import '../helpers/fake_admin.dart';
import '../helpers/fake_auth.dart';
import '../helpers/fake_courses.dart';

/// Courses, groups, enrolments and assignments (plan.md Phase 5) in the
/// real app, over fake APIs.
void main() {
  setUpAll(UkTime.initialise);

  late FakeAuthApi auth;
  late FakeSecureStore store;
  late FakeAdminApi admin;
  late FakeCoursesApi courses;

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
    courses = FakeCoursesApi()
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
        coursesApiProvider.overrideWithValue(courses),
      ],
    );
  }

  testWidgets('admin builds a course, adds a group, enrols a student and '
      'assigns an instructor (Phase 5 exit criterion)', (tester) async {
    await pump(tester);
    await tapLabel(tester, 'Courses and groups');
    expect(find.text('No courses yet'), findsOneWidget);

    await tapLabel(tester, 'Add a course');
    await tapLabel(tester, 'Add course');
    expect(find.text('Use 2 characters or more.'), findsOneWidget);
    await enterField(tester, 'Course name', '  Car   theory test ');
    await tapLabel(tester, 'Add course');
    expect(courses.calls, contains('createCourse:Car theory test'));
    expect(find.text('Car theory test'), findsOneWidget);

    await tapLabel(tester, 'Add a group');
    await enterField(tester, 'Group name', 'Tuesday evenings');
    await tapLabel(tester, 'Add group');
    expect(courses.calls.last, startsWith('createGroup:'));
    expect(find.text('Tuesday evenings'), findsOneWidget);
    expect(find.text('No instructor yet'), findsNothing);

    // Enrol: suspended students are listed but can't be picked.
    await tapLabel(tester, 'Enrol a student');
    expect(find.text('Rhys Evans'), findsOneWidget);
    await tapLabel(tester, 'Rhys Evans');
    expect(courses.calls.where((c) => c.startsWith('enrol')), isEmpty);
    await tapLabel(tester, 'Amelia Clarke');
    expect(courses.calls.last, endsWith(':st-1'));
    expect(find.text('Amelia Clarke enrolled'), findsOneWidget);
    expect(find.text('1 student'), findsOneWidget);
    expect(find.text('+44 7700 900123'), findsOneWidget);

    await tapLabel(tester, 'Assign an instructor');
    expect(find.text('Amelia Clarke'), findsNothing);
    await tapLabel(tester, 'Ben Ward');
    expect(courses.calls.last, endsWith(':in-1'));
    expect(find.text('Ben Ward now teaches this group'), findsOneWidget);
    expect(find.text('Instructor'), findsOneWidget);
  });

  testWidgets('removing a student asks first and sends the reason', (
    tester,
  ) async {
    final course = courses.addCourse('Car theory test');
    final group = courses.addGroup(course, 'Tuesday evenings', id: 'g-1');
    courses.students[group]!['st-1'] = 'Amelia Clarke';
    await pump(tester);
    await tapLabel(tester, 'Courses and groups');
    await tapLabel(tester, 'Car theory test');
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

    expect(courses.calls, contains('remove:g-1:st-1:Moved to Thursdays'));
    expect(find.text('Amelia Clarke removed'), findsOneWidget);
    expect(find.text('0 students'), findsOneWidget);
  });

  testWidgets('archiving a course is confirmed and says what it archives', (
    tester,
  ) async {
    final course = courses.addCourse('Car theory test', id: 'c-1');
    courses.addGroup(course, 'Tuesday evenings');
    await pump(tester);
    await tapLabel(tester, 'Courses and groups');
    await tapLabel(tester, 'Car theory test');

    await tapLabel(tester, 'Archive course');
    expect(find.textContaining('Its active group is archived too'), findsOne);
    await tapLabel(tester, 'Archive course');
    expect(courses.calls, contains('archiveCourse:c-1'));
    expect(find.text('Course archived'), findsOneWidget);
    expect(find.text('Restore course'), findsOneWidget);
    expect(find.text('Add a group'), findsNothing);
  });

  testWidgets('a person record lists their groups and enrols them in one', (
    tester,
  ) async {
    final course = courses.addCourse('Car theory test');
    courses.addGroup(course, 'Tuesday evenings', id: 'g-1');
    await pump(tester);
    await tapLabel(tester, 'People');
    await tapLabel(tester, 'Amelia Clarke');
    expect(find.text('Groups they’re in'), findsOneWidget);

    await tapLabel(tester, 'Enrol in a group');
    await tapLabel(tester, 'Tuesday evenings');
    expect(courses.calls, contains('enrol:g-1:st-1'));
    expect(
      find.text('Amelia Clarke enrolled in Tuesday evenings'),
      findsOneWidget,
    );
    expect(find.text('Tuesday evenings'), findsOneWidget);
  });

  testWidgets('instructor sees the groups they teach and a class list '
      'without phone numbers or changes', (tester) async {
    auth.onMe = () => fakeMe(roles: [Role.instructor], name: 'Ben Ward');
    final course = courses.addCourse('Car theory test');
    final group = courses.addGroup(course, 'Tuesday evenings');
    courses
      ..students[group]!['st-1'] = 'Amelia Clarke'
      ..instructors[group]!['in-1'] = 'Ben Ward'
      ..ownGroupIds = [group]
      ..viewer = (canManage: false, canTeach: true);
    await pump(tester);

    expect(find.text('Groups you teach'), findsOneWidget);
    await tapLabel(tester, 'Tuesday evenings');
    expect(find.text('Amelia Clarke'), findsOneWidget);
    expect(find.text('1 student'), findsOneWidget);
    expect(find.text('+44 7700 900123'), findsNothing);
    expect(find.text('Enrol a student'), findsNothing);
    expect(find.byTooltip('Remove Amelia Clarke'), findsNothing);
    expect(find.byTooltip('Edit group'), findsNothing);
    // The bottom bar stays: the group opens inside the Home tab.
    expect(find.text('Classes'), findsOneWidget);
  });

  testWidgets('student sees their groups and instructors, not the class '
      'list', (tester) async {
    auth.onMe = () => fakeMe(roles: [Role.student], name: 'Amelia Clarke');
    final course = courses.addCourse('Car theory test');
    final group = courses.addGroup(course, 'Tuesday evenings');
    courses
      ..students[group]!['st-1'] = 'Amelia Clarke'
      ..instructors[group]!['in-1'] = 'Ben Ward'
      ..ownGroupIds = [group]
      ..viewer = (canManage: false, canTeach: false);
    await pump(tester);

    expect(find.text('Your groups'), findsOneWidget);
    expect(find.textContaining('1 student'), findsNothing);
    await tapLabel(tester, 'Tuesday evenings');
    expect(find.text('Car theory test'), findsOneWidget);
    expect(find.text('Ben Ward'), findsOneWidget);
    expect(find.text('Amelia Clarke'), findsNothing);
    expect(find.text('Students'), findsNothing);
  });

  testWidgets('the admin group screen meets tap target, label and contrast '
      'guidelines', (tester) async {
    final semantics = tester.ensureSemantics();
    final course = courses.addCourse('Car theory test');
    final group = courses.addGroup(course, 'Tuesday evenings');
    courses
      ..students[group]!['st-1'] = 'Amelia Clarke'
      ..instructors[group]!['in-1'] = 'Ben Ward';
    await pump(tester);
    await tapLabel(tester, 'Courses and groups');
    await tapLabel(tester, 'Car theory test');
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
