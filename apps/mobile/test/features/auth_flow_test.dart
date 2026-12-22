import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/network/app_failure.dart';
import 'package:musa_theory/core/widgets/app_theme_toggle.dart';
import 'package:musa_theory/core/widgets/person_avatar.dart';
import 'package:musa_theory/features/profile/data/profile_api.dart';
import 'package:musa_theory/features/profile/photo_picker.dart';

import '../helpers/fake_auth.dart';
import '../helpers/fake_photos.dart';
import '../helpers/fake_profile.dart';

final _png = Uint8List.fromList([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
]);

/// The real app, router and guards over a fake API: the Phase 3 exit
/// criteria, plus the phone, code and state screens.
void main() {
  late FakeAuthApi api;
  late FakeSecureStore store;

  setUp(() {
    api = FakeAuthApi();
    store = FakeSecureStore();
  });

  Future<void> enterNumberAndSend(WidgetTester tester, String number) async {
    await tester.enterText(find.byType(TextField), number);
    await tapLabel(tester, 'Send code');
  }

  Future<void> enterCode(WidgetTester tester, String code) async {
    await tester.enterText(find.byType(TextField), code);
    await tester.pumpSteps();
  }

  group('exit criteria', () {
    testWidgets('a new number registers and lands on "waiting for approval"', (
      tester,
    ) async {
      api.onVerify = (_) => SignInResult(
        newAccount: true,
        tokens: tokens(),
        me: fakeMe(
          status: AccountStatus.pendingApproval,
          scope: SessionScope.statusOnly,
          name: null,
        ),
      );
      await tester.pumpMusaApp(api, store);
      expect(find.text('Sign in'), findsOneWidget);

      await enterNumberAndSend(tester, '07700 900123');
      expect(api.requestedPhones, ['+447700900123']);
      expect(find.text('Enter your code'), findsOneWidget);
      expect(find.textContaining('+44 7700 900123'), findsOneWidget);

      // Six digits submit on their own.
      await enterCode(tester, '123456');
      expect(api.verifiedCodes, ['123456']);
      expect(find.text('Welcome'), findsOneWidget);

      await tester.enterText(find.byType(TextField), 'Amelia  Clarke');
      await tapLabel(tester, 'Continue');
      // The photo is optional: skipping sends the registration.
      expect(find.text('Add a photo'), findsWidgets);
      expect(api.submittedNames, isEmpty);
      await tapLabel(tester, 'Skip for now');
      expect(api.submittedNames, ['Amelia Clarke']);
      expect(find.text('Waiting for approval'), findsOneWidget);
      expect(find.text('Pending approval'), findsOneWidget);
    });

    testWidgets('a new applicant can add a photo before sending', (
      tester,
    ) async {
      final profile = FakeProfileApi();
      final picker = FakePhotoPicker()..next = _png;
      PersonAvatar.debugImage = testPhotoImage;
      addTearDown(() => PersonAvatar.debugImage = null);
      api.onVerify = (_) => SignInResult(
        newAccount: true,
        tokens: tokens(),
        me: fakeMe(
          status: AccountStatus.pendingApproval,
          scope: SessionScope.statusOnly,
          name: null,
        ),
      );
      await tester.pumpMusaApp(
        api,
        store,
        overrides: [
          profileApiProvider.overrideWithValue(profile),
          photoPickerProvider.overrideWithValue(picker),
        ],
      );
      await enterNumberAndSend(tester, '07700 900123');
      await enterCode(tester, '123456');

      // A name is needed before the photo step.
      await tapLabel(tester, 'Continue');
      expect(find.text('Enter your name.'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'Amelia Clarke');
      await tapLabel(tester, 'Continue');
      expect(find.text('Step 2 of 2'), findsOneWidget);

      // Back keeps the name.
      await tester.tap(find.byType(BackButton));
      await tester.pumpSteps();
      expect(find.text('Step 1 of 2'), findsOneWidget);
      expect(find.text('Amelia Clarke'), findsOneWidget);
      await tapLabel(tester, 'Continue');

      await tester.tap(find.bySemanticsLabel('Add a profile photo'));
      await tester.pumpSteps();
      await tapLabel(tester, 'Choose from library');
      expect(picker.sources, [PhotoSource.library]);
      expect(profile.uploads.single.type, PhotoType.png);
      expect(find.text('Skip for now'), findsNothing);
      expect(find.text('Change photo'), findsOneWidget);

      await tapLabel(tester, 'Send registration');
      expect(api.submittedNames, ['Amelia Clarke']);
      expect(find.text('Waiting for approval'), findsOneWidget);
    });

    testWidgets('a failed upload says why and still lets them skip', (
      tester,
    ) async {
      final profile = FakeProfileApi()
        ..failUpload = apiFailure(503, 'SERVICE_UNAVAILABLE');
      final picker = FakePhotoPicker()..next = _png;
      api.onVerify = (_) => SignInResult(
        newAccount: true,
        tokens: tokens(),
        me: fakeMe(
          status: AccountStatus.pendingApproval,
          scope: SessionScope.statusOnly,
          name: null,
        ),
      );
      await tester.pumpMusaApp(
        api,
        store,
        overrides: [
          profileApiProvider.overrideWithValue(profile),
          photoPickerProvider.overrideWithValue(picker),
        ],
      );
      await enterNumberAndSend(tester, '07700 900123');
      await enterCode(tester, '123456');
      await tester.enterText(find.byType(TextField), 'Amelia Clarke');
      await tapLabel(tester, 'Continue');

      await tapLabel(tester, 'Add a photo');
      await tapLabel(tester, 'Choose from library');
      expect(find.byType(SnackBar), findsOneWidget);
      await tapLabel(tester, 'Skip for now');
      expect(api.submittedNames, ['Amelia Clarke']);
    });

    testWidgets('the admin lands in the admin shell', (tester) async {
      api.onVerify = (_) => SignInResult(
        newAccount: false,
        tokens: tokens(),
        me: fakeMe(roles: [Role.admin], name: 'Alex Morgan'),
      );
      await tester.pumpMusaApp(api, store);
      await enterNumberAndSend(tester, '07700 900001');
      await enterCode(tester, '123456');

      expect(find.text('People'), findsOneWidget);
      expect(find.text('Home'), findsWidgets);

      await tapLabel(tester, 'Profile');
      expect(find.text('My profile'), findsOneWidget);
      expect(find.text('Alex Morgan'), findsWidgets);
      expect(find.text('Admin'), findsWidgets);
    });

    testWidgets('a second device is told to contact the school (D4)', (
      tester,
    ) async {
      api.onVerify = (_) => throw apiFailure(409, 'ACTIVE_SESSION_EXISTS');
      await tester.pumpMusaApp(api, store);
      await enterNumberAndSend(tester, '07700 900123');
      await enterCode(tester, '123456');

      expect(find.text('Already signed in elsewhere'), findsOneWidget);
      expect(
        find.textContaining('Contact the school to sign out your other device'),
        findsOneWidget,
      );
      expect(store.hasTokens, isFalse);

      await tapLabel(tester, 'Back to sign in');
      expect(find.text('Sign in'), findsOneWidget);
    });
  });

  group('phone screen', () {
    testWidgets('asks for a number before sending', (tester) async {
      await tester.pumpMusaApp(api, store);
      await tapLabel(tester, 'Send code');
      expect(find.text('Enter your mobile number.'), findsOneWidget);
      expect(api.requestedPhones, isEmpty);
    });

    testWidgets('shows the server’s answer for a number it refuses', (
      tester,
    ) async {
      api.onRequestCode = (_) => throw const ApiFailure(
        statusCode: 400,
        code: 'PHONE_INVALID',
        message: 'Enter a valid mobile number.',
      );
      await tester.pumpMusaApp(api, store);
      await enterNumberAndSend(tester, '07700 9001');
      expect(find.text('Enter a valid mobile number.'), findsOneWidget);
      expect(find.text('Sign in'), findsOneWidget);
    });

    testWidgets('another country from the picker', (tester) async {
      await tester.pumpMusaApp(api, store);
      await tapLabel(tester, '+44');
      await tapLabel(tester, 'Bangladesh');
      expect(find.text('+880'), findsOneWidget);
      expect(find.bySemanticsLabel('Country, Bangladesh (+880)'), findsOne);

      await enterNumberAndSend(tester, '01712 345678');
      expect(api.requestedPhones, ['+8801712345678']);
    });

    testWidgets('says why the app signed the person out', (tester) async {
      store.seedTokens();
      api.onMe = () => throw apiFailure(
        401,
        'SESSION_REVOKED',
        details: {'reason': 'ADMIN_REVOKED'},
      );
      await tester.pumpMusaApp(api, store);
      expect(find.text('Sign in'), findsOneWidget);
      expect(
        find.text('The school signed you out. Sign in again to continue.'),
        findsOneWidget,
      );
    });
  });

  group('code screen', () {
    Future<void> openCodeScreen(WidgetTester tester) async {
      await tester.pumpMusaApp(api, store);
      await enterNumberAndSend(tester, '07700 900123');
    }

    testWidgets('a wrong code says how many attempts are left', (tester) async {
      api.onVerify = (_) => throw apiFailure(
        400,
        'OTP_INVALID',
        details: {'attemptsRemaining': 3},
      );
      await openCodeScreen(tester);
      await enterCode(tester, '000000');
      expect(
        find.text("That code isn't right. You have 3 attempts left."),
        findsOneWidget,
      );
      expect(find.text('Enter your code'), findsOneWidget);
    });

    testWidgets('too many wrong codes → only a new code helps', (tester) async {
      api.onVerify = (_) => throw apiFailure(400, 'OTP_ATTEMPTS_EXCEEDED');
      await openCodeScreen(tester);
      await enterCode(tester, '000000');
      expect(
        find.text('Too many wrong codes. Send a new code to continue.'),
        findsOneWidget,
      );
      final field = tester.widget<TextField>(find.byType(TextField));
      expect(field.enabled, isFalse);
    });

    testWidgets('resend waits for the countdown', (tester) async {
      await openCodeScreen(tester);
      expect(find.textContaining('Send a new code in '), findsOneWidget);
      await tester.tap(find.textContaining('Send a new code in'));
      await tester.pumpSteps();
      expect(api.requestedPhones, hasLength(1));
    });

    testWidgets('resend sends a new code once allowed', (tester) async {
      api.onRequestCode = (phone) =>
          challenge(phone: phone, resendAfterSeconds: 0);
      await openCodeScreen(tester);
      await tapLabel(tester, 'Send a new code');
      expect(api.requestedPhones, hasLength(2));
      expect(find.text('We sent you a new code.'), findsOneWidget);
    });

    testWidgets('offers one-time-code autofill', (tester) async {
      await openCodeScreen(tester);
      final field = tester.widget<TextField>(find.byType(TextField));
      expect(field.autofillHints, contains(AutofillHints.oneTimeCode));
      expect(field.keyboardType, TextInputType.number);
    });

    testWidgets('"Change number" goes back to the phone screen', (
      tester,
    ) async {
      await openCodeScreen(tester);
      await tapLabel(tester, 'Change number');
      expect(find.text('Sign in'), findsOneWidget);
    });
  });

  group('launch splash', () {
    Future<void> assemble(WidgetTester tester) async {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 600)),
      );
      // The intro, frame by frame, then the entrance.
      for (var i = 0; i < 150; i++) {
        await tester.pump(const Duration(milliseconds: 16));
      }
      await tester.pumpSteps(8);
    }

    testWidgets('a stored session waits for Continue, then opens the shell', (
      tester,
    ) async {
      store.seedTokens();
      await tester.pumpMusaApp(api, store, splashContinued: false);
      await assemble(tester);
      expect(find.text('Classes'), findsNothing);
      await tapLabel(tester, 'Continue');
      expect(find.text('Classes'), findsWidgets);
    });

    testWidgets('signed out, Continue goes to sign-in', (tester) async {
      await tester.pumpMusaApp(api, store, splashContinued: false);
      await assemble(tester);
      expect(find.text('Sign in'), findsNothing);
      await tapLabel(tester, 'Continue');
      expect(find.text('Sign in'), findsOneWidget);
    });
  });

  group('state screens', () {
    testWidgets('a stored session reopens the student shell', (tester) async {
      store.seedTokens();
      await tester.pumpMusaApp(api, store);
      expect(find.text('Classes'), findsWidgets);
      expect(find.text('People'), findsNothing);
    });

    testWidgets('offline at launch → retry without signing out', (
      tester,
    ) async {
      store.seedTokens();
      api.onMe = () => throw const NetworkFailure();
      await tester.pumpMusaApp(api, store);
      expect(find.text("Couldn't connect"), findsOneWidget);
      expect(store.hasTokens, isTrue);

      api.onMe = () => fakeMe();
      await tapLabel(tester, 'Try again');
      expect(find.text('Classes'), findsWidgets);
    });

    testWidgets('suspended → the school’s reason is shown', (tester) async {
      api.onVerify = (_) => throw apiFailure(
        403,
        'ACCOUNT_SUSPENDED',
        details: {'reason': 'Unpaid fees'},
      );
      await tester.pumpMusaApp(api, store);
      await enterNumberAndSend(tester, '07700 900123');
      await enterCode(tester, '123456');
      expect(find.text('Account suspended'), findsOneWidget);
      expect(find.text('Unpaid fees'), findsOneWidget);
    });

    testWidgets('rejected and deactivated screens', (tester) async {
      api.onVerify = (_) => throw apiFailure(403, 'ACCOUNT_REJECTED');
      await tester.pumpMusaApp(api, store);
      await enterNumberAndSend(tester, '07700 900123');
      await enterCode(tester, '123456');
      expect(find.text('Registration not approved'), findsOneWidget);

      await tapLabel(tester, 'Back to sign in');
      api.onVerify = (_) => throw apiFailure(403, 'ACCOUNT_DEACTIVATED');
      await enterNumberAndSend(tester, '07700 900123');
      await enterCode(tester, '123456');
      expect(find.text('Account deactivated'), findsOneWidget);
    });

    testWidgets('pending: "Check status" while still waiting', (tester) async {
      store.seedTokens();
      api.onMe = () => fakeMe(
        status: AccountStatus.pendingApproval,
        scope: SessionScope.statusOnly,
      );
      await tester.pumpMusaApp(api, store);
      expect(find.text('Waiting for approval'), findsOneWidget);

      await tapLabel(tester, 'Check status');
      expect(
        find.text('Still waiting for the school to approve your registration.'),
        findsOneWidget,
      );
    });

    testWidgets('pending: Appearance can be changed while waiting', (
      tester,
    ) async {
      store.seedTokens();
      api.onMe = () => fakeMe(
        status: AccountStatus.pendingApproval,
        scope: SessionScope.statusOnly,
      );
      await tester.pumpMusaApp(api, store);
      expect(find.byType(AppThemeToggle), findsOneWidget);

      await tapLabel(tester, 'Appearance');
      expect(find.text('Use device setting'), findsOneWidget);
      await tapLabel(tester, 'Dark');
      final app = tester.widget<MaterialApp>(find.byType(MaterialApp));
      expect(app.themeMode, ThemeMode.dark);
    });

    testWidgets('pending: approved → sign in again', (tester) async {
      store.seedTokens();
      api.onMe = () => fakeMe(
        status: AccountStatus.pendingApproval,
        scope: SessionScope.statusOnly,
      );
      await tester.pumpMusaApp(api, store);
      api.onRegistrationStatus = () => RegistrationStatus(
        status: AccountStatus.active,
        name: 'Amelia Clarke',
        submittedAt: DateTime(2026, 12, 1),
      );
      await tapLabel(tester, 'Check status');
      expect(find.text('Sign in'), findsOneWidget);
      expect(
        find.text('Your registration is approved. Sign in to get started.'),
        findsOneWidget,
      );
    });
  });

  group('profile and settings', () {
    Future<void> openSettings(WidgetTester tester) async {
      // Tall enough that Settings builds every row, Sign out included.
      tester.view.physicalSize = const Size(1200, 4800);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      store.seedTokens();
      await tester.pumpMusaApp(api, store);
      await tapLabel(tester, 'Profile');
      await tapLabel(tester, 'Settings');
    }

    testWidgets('settings shows appearance, help and the app version', (
      tester,
    ) async {
      await openSettings(tester);
      expect(find.text('Appearance'), findsOneWidget);
      expect(find.text('Contact the school'), findsOneWidget);
      expect(find.text('0.1.0 (1)'), findsOneWidget);
    });

    testWidgets('a student deletes their account, after being asked', (
      tester,
    ) async {
      await openSettings(tester);
      await tapLabel(tester, 'Delete account');
      expect(find.text('Delete your account?'), findsOneWidget);
      expect(find.textContaining("can't be undone"), findsOneWidget);
      await tapLabel(tester, 'Cancel');
      expect(api.deleteCalls, 0);

      // Offline: still signed in, and told so.
      api.onDeleteAccount = () => throw const NetworkFailure();
      await tapLabel(tester, 'Delete account');
      await tapLabel(tester, 'Delete account');
      expect(find.textContaining("Couldn't delete"), findsOneWidget);
      expect(store.hasTokens, isTrue);

      api.onDeleteAccount = () {};
      await tapLabel(tester, 'Delete account');
      await tapLabel(tester, 'Delete account');
      expect(api.deleteCalls, 2);
      expect(store.hasTokens, isFalse);
      expect(
        find.text('Your account and personal details have been deleted.'),
        findsOneWidget,
      );
    });

    testWidgets('staff are not offered it: the school closes their account', (
      tester,
    ) async {
      api.onMe = () => fakeMe(roles: const [Role.admin]);
      await openSettings(tester);
      expect(find.text('Sign out'), findsOneWidget);
      expect(find.text('Delete account'), findsNothing);
    });

    testWidgets('someone waiting for approval can delete theirs too', (
      tester,
    ) async {
      api.onMe = () => fakeMe(
        status: AccountStatus.pendingApproval,
        scope: SessionScope.statusOnly,
      );
      store.seedTokens();
      await tester.pumpMusaApp(api, store);
      await tapLabel(tester, 'Delete account');
      await tapLabel(tester, 'Delete account');
      expect(api.deleteCalls, 1);
      expect(find.text('Sign in'), findsOneWidget);
    });

    testWidgets('sign out asks first, then returns to sign-in', (tester) async {
      await openSettings(tester);
      await tapLabel(tester, 'Sign out');
      expect(find.text('Sign out?'), findsOneWidget);
      // The dialog's confirm button.
      await tapLabel(tester, 'Sign out');
      expect(api.logoutCalls, 1);
      expect(find.text('Sign in'), findsOneWidget);
      expect(store.hasTokens, isFalse);
    });

    testWidgets('sign out offline keeps the person signed in', (tester) async {
      api.onLogout = () => throw const NetworkFailure();
      await openSettings(tester);
      await tapLabel(tester, 'Sign out');
      await tapLabel(tester, 'Sign out');
      expect(find.textContaining("Couldn't sign out."), findsOneWidget);
      expect(find.text('Settings'), findsOneWidget);
      expect(store.hasTokens, isTrue);
    });

    testWidgets('edit name', (tester) async {
      store.seedTokens();
      await tester.pumpMusaApp(api, store);
      await tapLabel(tester, 'Profile');
      await tapLabel(tester, 'Name');
      await tester.enterText(find.byType(TextField), 'Amelia Clarke-Jones');
      await tapLabel(tester, 'Save');
      expect(api.updatedNames, ['Amelia Clarke-Jones']);
      expect(find.text('My profile'), findsOneWidget);
      expect(find.text('Amelia Clarke-Jones'), findsWidgets);
    });
  });
}
