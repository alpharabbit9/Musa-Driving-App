import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_controller.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/network/app_failure.dart';
import 'package:musa_theory/core/router/auth_redirect.dart';
import 'package:musa_theory/core/router/routes.dart';

import '../helpers/fake_auth.dart';

void main() {
  String? go(
    AuthState auth,
    String location, {
    bool devTools = false,
    bool hasChallenge = false,
  }) => authRedirect(
    auth: auth,
    location: location,
    devTools: devTools,
    hasChallenge: hasChallenge,
  );

  final student = SignedIn(fakeMe());
  final instructor = SignedIn(fakeMe(roles: [Role.instructor]));
  final admin = SignedIn(fakeMe(roles: [Role.student, Role.admin]));
  final pendingNoName = SignedIn(
    fakeMe(
      status: AccountStatus.pendingApproval,
      scope: SessionScope.statusOnly,
      name: null,
    ),
  );
  final pendingNamed = SignedIn(
    fakeMe(
      status: AccountStatus.pendingApproval,
      scope: SessionScope.statusOnly,
    ),
  );

  test('restoring, or unable to restore → splash', () {
    expect(go(const AuthRestoring(), Routes.studentHome), Routes.splash);
    expect(go(const AuthRestoring(), Routes.splash), isNull);
    expect(
      go(const AuthRestoreFailed(NetworkFailure()), Routes.signIn),
      Routes.splash,
    );
  });

  test('signed out → sign-in; the code screen only with a code sent', () {
    const out = SignedOut();
    expect(go(out, Routes.splash), Routes.signIn);
    expect(go(out, Routes.adminHome), Routes.signIn);
    expect(go(out, Routes.settings), Routes.signIn);
    expect(go(out, Routes.signIn), isNull);
    expect(go(out, Routes.signInCode), Routes.signIn);
    expect(go(out, Routes.signInCode, hasChallenge: true), isNull);
  });

  test('blocked → the blocked screen, wherever it was', () {
    const blocked = AccessBlocked(BlockKind.signedInElsewhere);
    expect(go(blocked, Routes.signInCode), Routes.blocked);
    expect(go(blocked, Routes.studentHome), Routes.blocked);
    expect(go(blocked, Routes.blocked), isNull);
  });

  test('waiting for approval → name first, then the pending screen', () {
    expect(go(pendingNoName, Routes.signInCode), Routes.registrationDetails);
    expect(
      go(pendingNoName, Routes.registrationPending),
      Routes.registrationDetails,
    );
    expect(
      go(pendingNamed, Routes.registrationDetails),
      Routes.registrationPending,
    );
    expect(go(pendingNamed, Routes.studentHome), Routes.registrationPending);
    expect(go(pendingNamed, Routes.settings), Routes.registrationPending);
    expect(go(pendingNamed, Routes.registrationPending), isNull);
  });

  test('each role lands in its own shell', () {
    expect(go(student, Routes.signInCode), Routes.studentHome);
    expect(go(instructor, Routes.splash), Routes.instructorHome);
    expect(go(admin, Routes.splash), Routes.adminHome);
  });

  test('another role’s screens are never reachable', () {
    expect(go(student, Routes.adminPeople), Routes.studentHome);
    expect(go(student, Routes.instructorClasses), Routes.studentHome);
    expect(go(instructor, Routes.adminHome), Routes.instructorHome);
    expect(go(admin, Routes.studentClasses), Routes.adminHome);
    // Admin tools (Phase 4) open on top of the tabs, for admins only.
    expect(go(student, Routes.adminUser('u-1')), Routes.studentHome);
    expect(go(instructor, Routes.adminSessions), Routes.instructorHome);
    expect(go(instructor, Routes.adminRegistrations), Routes.instructorHome);
    // Phase 5: course management is admin-only; each role opens a group
    // from its own Home, never through another role's path.
    expect(go(instructor, Routes.adminGroup('g-1')), Routes.instructorHome);
    expect(go(student, Routes.adminCourses), Routes.studentHome);
    expect(go(student, Routes.instructorGroup('g-1')), Routes.studentHome);
    expect(go(instructor, Routes.studentGroup('g-1')), Routes.instructorHome);
  });

  test('students and instructors open their groups from Home', () {
    expect(go(student, Routes.studentGroup('g-1')), isNull);
    expect(go(instructor, Routes.instructorGroup('g-1')), isNull);
  });

  test('admins reach every admin tool', () {
    for (final location in [
      Routes.adminRegistrations,
      Routes.adminUserNew,
      Routes.adminUser('u-1'),
      Routes.adminUserEdit('u-1'),
      Routes.adminSessions,
      Routes.adminActivity,
      Routes.adminCourses,
      Routes.adminCourseNew,
      Routes.adminCourse('c-1'),
      Routes.adminCourseEdit('c-1'),
      Routes.adminGroupNew('c-1'),
      Routes.adminGroup('g-1'),
      Routes.adminGroupEdit('g-1'),
      Routes.adminInstructors,
      Routes.adminPickGroup,
      '/admin/pick/person',
    ]) {
      expect(go(admin, location), isNull, reason: location);
    }
  });

  test('inside the shell, Settings and Edit name are allowed', () {
    expect(go(student, Routes.studentClasses), isNull);
    expect(go(student, Routes.studentProfile), isNull);
    expect(go(admin, Routes.adminPeople), isNull);
    expect(go(admin, Routes.settings), isNull);
    expect(go(instructor, Routes.editName), isNull);
  });

  test('a signed-in person never sees sign-in or registration again', () {
    expect(go(student, Routes.signIn), Routes.studentHome);
    expect(go(student, Routes.registrationPending), Routes.studentHome);
    expect(go(student, Routes.blocked), Routes.studentHome);
  });

  test('the router refreshes only for changes that move the person', () {
    // A new name for an active person: same key, no refresh (a refresh
    // would undo the pop back from Edit name).
    expect(
      authRouteKey(SignedIn(fakeMe(name: 'A Clarke'))),
      authRouteKey(SignedIn(fakeMe(name: 'Amelia Clarke'))),
    );
    // A waiting person adding their name moves on to the pending screen.
    expect(authRouteKey(pendingNoName), isNot(authRouteKey(pendingNamed)));
    expect(authRouteKey(student), isNot(authRouteKey(admin)));
    expect(
      authRouteKey(const SignedOut()),
      authRouteKey(const SignedOut(notice: SignInNotice.approved)),
    );
  });

  test('dev tools only in dev builds', () {
    expect(go(const SignedOut(), Routes.gallery, devTools: true), isNull);
    expect(go(const SignedOut(), Routes.gallery), Routes.signIn);
    expect(go(student, Routes.gallery), Routes.studentHome);
  });
}
