import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/admin/data/admin_api.dart';
import 'package:musa_theory/features/admin/data/admin_models.dart';

import '../helpers/fake_admin.dart';
import '../helpers/fake_auth.dart';

/// The admin screens (plan.md Phase 4) in the real app, over fake APIs.
void main() {
  setUpAll(UkTime.initialise);

  late FakeAuthApi auth;
  late FakeSecureStore store;
  late FakeAdminApi admin;

  setUp(() {
    auth = FakeAuthApi()
      ..onMe = () => fakeMe(roles: [Role.admin], name: 'Alex Morgan');
    store = FakeSecureStore()..seedTokens();
    admin = FakeAdminApi()
      ..add(
        adminUser(id: 'user-1', name: 'Alex Morgan', roles: [Role.admin]),
        session: adminSession(id: 's-me', userId: 'user-1', name: 'Alex'),
      );
  });

  Future<void> pumpAdmin(WidgetTester tester) async {
    // Tall enough that long screens build every row.
    tester.view.physicalSize = const Size(1200, 7200);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpMusaApp(
      auth,
      store,
      overrides: [adminApiProvider.overrideWithValue(admin)],
    );
  }

  testWidgets('dashboard → registration → approve (the admin half of the '
      'onboarding loop)', (tester) async {
    admin.add(
      adminUser(
        id: 'p-1',
        name: 'Priya Shah',
        status: AccountStatus.pendingApproval,
      ),
    );
    await pumpAdmin(tester);

    expect(find.text('Hello, Alex'), findsOneWidget);
    expect(
      find.bySemanticsLabel(RegExp('^1 registration to review')),
      findsOneWidget,
    );

    await tapLabel(tester, 'Students waiting for approval.');
    expect(find.text('Registrations'), findsWidgets);
    await tapLabel(tester, 'Priya Shah');
    expect(find.text('Waiting'), findsOneWidget);

    await tapLabel(tester, 'Approve');
    expect(find.text('Approve Priya Shah?'), findsOneWidget);
    await tapLabel(tester, 'Approve');

    expect(admin.calls, contains('approve:p-1'));
    expect(find.text('Priya Shah approved'), findsOneWidget);
    expect(find.text('Active'), findsOneWidget);
  });

  testWidgets('rejecting needs a reason, which is sent', (tester) async {
    admin.add(
      adminUser(
        id: 'p-2',
        name: 'Tom Hughes',
        status: AccountStatus.pendingApproval,
      ),
    );
    await pumpAdmin(tester);
    await tapLabel(tester, 'Students waiting for approval.');
    await tapLabel(tester, 'Tom Hughes');

    await tapLabel(tester, 'Reject');
    await tapLabel(tester, 'Reject registration');
    expect(find.textContaining('Give a short reason'), findsOneWidget);
    expect(admin.calls.where((c) => c.startsWith('reject')), isEmpty);

    await tester.enterText(
      find.descendant(
        of: find.byType(Dialog),
        matching: find.byType(TextField),
      ),
      'Not a student here',
    );
    await tapLabel(tester, 'Reject registration');
    expect(admin.calls, contains('reject:p-2:Not a student here'));
    expect(find.text('Registration rejected'), findsOneWidget);
  });

  testWidgets('People: search reaches the API and opens a person', (
    tester,
  ) async {
    admin
      ..add(adminUser(id: 'a', name: 'Amelia Clarke'))
      ..add(adminUser(id: 'b', name: 'Ben Ward', roles: [Role.instructor]));
    await pumpAdmin(tester);
    await tapLabel(tester, 'People');

    expect(find.text('Amelia Clarke'), findsOneWidget);
    expect(find.text('Ben Ward'), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'ben');
    await tester.pumpSteps(6);
    expect(admin.userQueries.last, 'ben');
    expect(find.text('Amelia Clarke'), findsNothing);
    expect(find.text('Ben Ward'), findsOneWidget);

    // The search text survives the reload of the rows below it.
    expect(find.text('ben'), findsOneWidget);

    await tapLabel(tester, 'Instructors');
    expect(find.text('Ben Ward'), findsOneWidget);
    await tapLabel(tester, 'Ben Ward');
    expect(find.text('Person'), findsOneWidget);
  });

  testWidgets('Add a person: checks the form, then creates and opens them', (
    tester,
  ) async {
    await pumpAdmin(tester);
    await tapLabel(tester, 'People');
    await tester.tap(find.byTooltip('Add a person'));
    await tester.pumpSteps();

    await tapLabel(tester, 'Create account');
    expect(find.text('Enter their full name.'), findsOneWidget);
    expect(find.text('Enter their mobile number.'), findsOneWidget);

    await enterField(tester, 'Full name', 'Dana  O’Neill');
    await enterField(tester, 'Mobile number', '07700 900555');
    await tapLabel(tester, 'Instructor');
    await tapLabel(tester, 'Student'); // off
    await tapLabel(tester, 'Create account');

    expect(
      admin.calls,
      contains("create:Dana O'Neill:07700 900555:INSTRUCTOR"),
    );
    expect(find.text('Person'), findsOneWidget);
    expect(find.text("Dana O'Neill"), findsWidgets);
  });

  testWidgets('an admin can’t remove their own admin role or suspend '
      'themselves', (tester) async {
    await pumpAdmin(tester);
    await tapLabel(tester, 'People');
    await tapLabel(tester, 'Alex Morgan');

    expect(
      find.text('You can’t remove your own admin role. Ask another admin.'),
      findsOneWidget,
    );
    final adminSwitch = tester.widget<Switch>(
      find.descendant(
        of: find
            .ancestor(of: find.text('Admin'), matching: find.byType(Row))
            .first,
        matching: find.byType(Switch),
      ),
    );
    expect(adminSwitch.onChanged, isNull);
    expect(find.text('Suspend account'), findsNothing);
    expect(find.text('Sign out this device'), findsNothing);
  });

  testWidgets('suspending someone asks first and signs them out', (
    tester,
  ) async {
    admin.add(
      adminUser(id: 'st', name: 'Sam Patel'),
      session: adminSession(id: 's-sam', userId: 'st', name: 'Sam Patel'),
    );
    await pumpAdmin(tester);
    await tapLabel(tester, 'People');
    await tapLabel(tester, 'Sam Patel');
    expect(find.text('Pixel 7 · Android 15'), findsOneWidget);

    await tapLabel(tester, 'Suspend account');
    expect(find.text('Suspend Sam Patel?'), findsOneWidget);
    await tapLabel(tester, 'Suspend account');

    expect(admin.calls, contains('suspend:st:null'));
    expect(find.text('Account suspended'), findsWidgets);
    expect(find.text('Suspended'), findsOneWidget);
    expect(find.text('Not signed in'), findsOneWidget);
    expect(find.text('Reactivate'), findsOneWidget);
  });

  testWidgets('Devices and sessions: sign out a lost device (D4)', (
    tester,
  ) async {
    admin.add(
      adminUser(id: 'st', name: 'Sam Patel'),
      session: adminSession(id: 's-sam', userId: 'st', name: 'Sam Patel'),
    );
    await pumpAdmin(tester);
    await tapLabel(tester, 'Devices and sessions');

    expect(find.text('Sam Patel'), findsOneWidget);
    await tapLabel(tester, 'Sam Patel');
    await tapLabel(tester, 'Sign out this device');
    expect(find.text('Sign out this device?'), findsOneWidget);
    await tapLabel(tester, 'Sign out device');

    expect(admin.calls, contains('revoke:s-sam'));
    expect(find.text('Device signed out'), findsOneWidget);
    expect(find.text('Sam Patel'), findsNothing);
  });

  testWidgets('Activity log: readable entries and filters', (tester) async {
    admin.audit = [
      AuditLogEntry(
        id: 'log-1',
        action: 'account.approved',
        actor: const PersonRef(id: 'user-1', name: 'Alex Morgan'),
        systemActor: null,
        targetType: 'user',
        targetId: 'p-1',
        targetName: 'Priya Shah',
        before: const {'status': 'PENDING_APPROVAL'},
        after: const {'status': 'ACTIVE'},
        metadata: null,
        requestId: 'req-1',
        createdAt: DateTime.utc(2026, 12, 8, 18, 30),
      ),
    ];
    await pumpAdmin(tester);
    await tapLabel(tester, 'Activity log');

    expect(find.text('Approved account'), findsOneWidget);
    expect(find.textContaining('Priya Shah'), findsOneWidget);
    expect(
      find.textContaining('Alex Morgan · Tue 8 Dec, 18:30'),
      findsOneWidget,
    );

    await tapLabel(tester, 'Roles');
    expect(admin.auditActions.last, ['role.*']);

    await tapLabel(tester, 'Approved account');
    expect(find.textContaining('"status": "ACTIVE"'), findsOneWidget);
  });
}
