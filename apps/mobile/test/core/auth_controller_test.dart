import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_controller.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/auth/session_end.dart';
import 'package:musa_theory/core/network/app_failure.dart';

import '../helpers/fake_auth.dart';

void main() {
  late FakeAuthApi api;
  late FakeSecureStore store;

  setUp(() {
    api = FakeAuthApi();
    store = FakeSecureStore();
  });

  AuthState stateOf(ProviderContainer container) =>
      container.read(authControllerProvider);
  AuthController controllerOf(ProviderContainer container) =>
      container.read(authControllerProvider.notifier);

  group('restore', () {
    test(
      'no stored session → signed out, without calling the server',
      () async {
        final container = await authContainer(api, store);
        expect(stateOf(container), isA<SignedOut>());
        expect((stateOf(container) as SignedOut).notice, isNull);
        expect(api.meCalls, 0);
      },
    );

    test('stored session → signed in as the server says', () async {
      store.seedTokens();
      api.onMe = () => fakeMe(roles: [Role.admin]);
      final container = await authContainer(api, store);
      final state = stateOf(container);
      expect(state, isA<SignedIn>());
      expect((state as SignedIn).me.primaryRole, Role.admin);
    });

    test(
      'waiting for approval stays signed in with the limited session',
      () async {
        store.seedTokens();
        api.onMe = () => fakeMe(
          status: AccountStatus.pendingApproval,
          scope: SessionScope.statusOnly,
        );
        final container = await authContainer(api, store);
        expect((stateOf(container) as SignedIn).me.isPending, isTrue);
      },
    );

    test('approved since the waiting session began → sign in again', () async {
      store.seedTokens();
      api.onMe = () => fakeMe(scope: SessionScope.statusOnly);
      final container = await authContainer(api, store);
      expect((stateOf(container) as SignedOut).notice, SignInNotice.approved);
      expect(api.logoutCalls, 1);
      expect(store.hasTokens, isFalse);
    });

    test('offline → retryable failure, and the session is kept', () async {
      store.seedTokens();
      api.onMe = () => throw const NetworkFailure();
      final container = await authContainer(api, store);
      expect(stateOf(container), isA<AuthRestoreFailed>());
      expect(store.hasTokens, isTrue);

      api.onMe = () => fakeMe();
      await controllerOf(container).restore();
      expect(stateOf(container), isA<SignedIn>());
    });

    test(
      'a rejected session → signed out with the reason, tokens gone',
      () async {
        store.seedTokens();
        api.onMe = () => throw apiFailure(
          401,
          'SESSION_REVOKED',
          details: {'reason': 'ADMIN_REVOKED'},
        );
        final container = await authContainer(api, store);
        expect(
          (stateOf(container) as SignedOut).notice,
          SignInNotice.revokedByAdmin,
        );
        expect(store.hasTokens, isFalse);
      },
    );
  });

  group('sign in', () {
    test('requestCode remembers the challenge for the code screen', () async {
      final container = await authContainer(api, store);
      await controllerOf(container).requestCode('+447700900123');
      expect(api.requestedPhones, ['+447700900123']);
      expect(container.read(otpChallengeProvider)?.phoneE164, '+447700900123');
    });

    test('a correct code stores the session and signs in', () async {
      final container = await authContainer(api, store);
      await controllerOf(container).requestCode('+447700900123');
      await controllerOf(container).verifyCode('123456');

      expect(stateOf(container), isA<SignedIn>());
      expect(store.values['auth.refresh_token'], 'refresh-2');
      expect(store.values['auth.last_phone'], '+447700900123');
      expect(container.read(otpChallengeProvider), isNull);
    });

    test(
      'a wrong code is thrown for the screen; nothing else changes',
      () async {
        api.onVerify = (_) => throw apiFailure(
          400,
          'OTP_INVALID',
          details: {'attemptsRemaining': 3},
        );
        final container = await authContainer(api, store);
        await controllerOf(container).requestCode('+447700900123');

        await expectLater(
          controllerOf(container).verifyCode('000000'),
          throwsA(
            isA<ApiFailure>().having((f) => f.code, 'code', 'OTP_INVALID'),
          ),
        );
        expect(stateOf(container), isA<SignedOut>());
        expect(container.read(otpChallengeProvider), isNotNull);
        expect(store.hasTokens, isFalse);
      },
    );

    test('signed in on another device → blocked screen (D4)', () async {
      api.onVerify = (_) => throw apiFailure(409, 'ACTIVE_SESSION_EXISTS');
      final container = await authContainer(api, store);
      await controllerOf(container).requestCode('+447700900123');
      await controllerOf(container).verifyCode('123456');

      final state = stateOf(container) as AccessBlocked;
      expect(state.kind, BlockKind.signedInElsewhere);
      expect(store.hasTokens, isFalse);
    });

    test('a suspended account is blocked, with the school’s reason', () async {
      api.onVerify = (_) => throw apiFailure(
        403,
        'ACCOUNT_SUSPENDED',
        details: {'reason': 'Unpaid fees'},
      );
      final container = await authContainer(api, store);
      await controllerOf(container).requestCode('+447700900123');
      await controllerOf(container).verifyCode('123456');

      final state = stateOf(container) as AccessBlocked;
      expect(state.kind, BlockKind.suspended);
      expect(state.reason, 'Unpaid fees');
    });

    test('rejected and deactivated accounts are blocked too', () async {
      for (final (code, kind) in [
        ('ACCOUNT_REJECTED', BlockKind.rejected),
        ('ACCOUNT_DEACTIVATED', BlockKind.deactivated),
      ]) {
        api.onVerify = (_) => throw apiFailure(403, code);
        final container = await authContainer(api, store);
        await controllerOf(container).requestCode('+447700900123');
        await controllerOf(container).verifyCode('123456');
        expect((stateOf(container) as AccessBlocked).kind, kind);
      }
    });
  });

  group('sign out', () {
    test('ends the session on the server, then here', () async {
      store.seedTokens();
      final container = await authContainer(api, store);
      await controllerOf(container).signOut();
      expect(api.logoutCalls, 1);
      expect(stateOf(container), isA<SignedOut>());
      expect(store.hasTokens, isFalse);
    });

    test(
      'offline → fails and keeps the session (it would block sign-in)',
      () async {
        store.seedTokens();
        final container = await authContainer(api, store);
        api.onLogout = () => throw const NetworkFailure();

        await expectLater(
          controllerOf(container).signOut(),
          throwsA(isA<NetworkFailure>()),
        );
        expect(stateOf(container), isA<SignedIn>());
        expect(store.hasTokens, isTrue);
      },
    );

    test('a session already ended on the server still signs out', () async {
      store.seedTokens();
      final container = await authContainer(api, store);
      api.onLogout = () => throw apiFailure(401, 'SESSION_REVOKED');
      await controllerOf(container).signOut();
      expect(stateOf(container), isA<SignedOut>());
      expect(store.hasTokens, isFalse);
    });
  });

  group('session ended by the server', () {
    Future<ProviderContainer> signedIn() async {
      store.seedTokens();
      return authContainer(api, store);
    }

    test('suspension → blocked screen', () async {
      final container = await signedIn();
      controllerOf(container).sessionEnded(
        SessionEnded.fromFailure(
          apiFailure(
            401,
            'SESSION_REVOKED',
            details: {'reason': 'ACCOUNT_SUSPENDED'},
          ),
        ),
      );
      expect((stateOf(container) as AccessBlocked).kind, BlockKind.suspended);
    });

    test('refresh-token reuse → signed out for security', () async {
      final container = await signedIn();
      controllerOf(container).sessionEnded(
        SessionEnded.fromFailure(
          apiFailure(
            401,
            'SESSION_REVOKED',
            details: {'reason': 'REFRESH_TOKEN_REUSE'},
          ),
        ),
      );
      expect((stateOf(container) as SignedOut).notice, SignInNotice.security);
    });

    test('rejected while waiting → blocked with the reason', () async {
      final container = await signedIn();
      controllerOf(container).sessionEnded(
        SessionEnded.fromFailure(
          apiFailure(
            403,
            'ACCOUNT_REJECTED',
            details: {'reason': 'Not a student of this school'},
          ),
        ),
      );
      final state = stateOf(container) as AccessBlocked;
      expect(state.kind, BlockKind.rejected);
      expect(state.reason, 'Not a student of this school');
    });

    test('expired → signed out with a notice', () async {
      final container = await signedIn();
      controllerOf(container).sessionEnded(
        SessionEnded.fromFailure(apiFailure(401, 'SESSION_EXPIRED')),
      );
      expect(
        (stateOf(container) as SignedOut).notice,
        SignInNotice.sessionExpired,
      );
    });
  });

  group('registration and profile', () {
    test('the registration name is sent and shown', () async {
      store.seedTokens();
      api.onMe = () => fakeMe(
        status: AccountStatus.pendingApproval,
        scope: SessionScope.statusOnly,
        name: null,
      );
      final container = await authContainer(api, store);
      await controllerOf(container).submitRegistrationName('Amelia Clarke');
      expect(api.submittedNames, ['Amelia Clarke']);
      expect((stateOf(container) as SignedIn).me.name, 'Amelia Clarke');
    });

    test(
      'approved on "Check status" → sign in again for full access',
      () async {
        store.seedTokens();
        api.onMe = () => fakeMe(
          status: AccountStatus.pendingApproval,
          scope: SessionScope.statusOnly,
        );
        final container = await authContainer(api, store);
        api.onRegistrationStatus = () => RegistrationStatus(
          status: AccountStatus.active,
          name: 'Amelia Clarke',
          submittedAt: DateTime(2026, 12, 1),
        );

        final status = await controllerOf(container).checkRegistration();
        expect(status, AccountStatus.active);
        expect((stateOf(container) as SignedOut).notice, SignInNotice.approved);
        expect(store.hasTokens, isFalse);
      },
    );

    test('still pending → nothing changes', () async {
      store.seedTokens();
      api.onMe = () => fakeMe(
        status: AccountStatus.pendingApproval,
        scope: SessionScope.statusOnly,
      );
      final container = await authContainer(api, store);
      final status = await controllerOf(container).checkRegistration();
      expect(status, AccountStatus.pendingApproval);
      expect(stateOf(container), isA<SignedIn>());
    });

    test('a new name updates the signed-in person', () async {
      store.seedTokens();
      final container = await authContainer(api, store);
      await controllerOf(container).updateName('Amelia Clarke-Jones');
      expect((stateOf(container) as SignedIn).me.name, 'Amelia Clarke-Jones');
    });
  });
}
