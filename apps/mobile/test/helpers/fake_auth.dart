import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/app.dart';
import 'package:musa_theory/core/auth/auth_api.dart';
import 'package:musa_theory/core/auth/auth_controller.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/auth/device_details.dart';
import 'package:musa_theory/core/network/api_client.dart';
import 'package:musa_theory/core/network/app_failure.dart';
import 'package:musa_theory/core/router/splash_continued.dart';
import 'package:musa_theory/core/storage/secure_storage.dart';
import 'package:musa_theory/core/theme/theme_controller.dart';
import 'package:musa_theory/core/update/app_update.dart';
import 'package:musa_theory/features/meetings/data/meetings_api.dart';
import 'package:musa_theory/features/notifications/data/notifications_api.dart';

import 'fake_meetings.dart';
import 'fake_notifications.dart';

import 'pump.dart';

/// Keystore stand-in.
class FakeSecureStore implements SecureStore {
  final values = <String, String>{};

  @override
  Future<String?> read(String key) async => values[key];

  @override
  Future<void> write(String key, String value) async => values[key] = value;

  @override
  Future<void> delete(String key) async => values.remove(key);

  @override
  Future<void> deleteAll() async => values.clear();

  bool get hasTokens => values.containsKey(SecureKeys.refreshToken);

  /// Stores a session as if signed in earlier.
  void seedTokens({DateTime? accessExpiresAt}) {
    values[SecureKeys.accessToken] = 'access-1';
    values[SecureKeys.refreshToken] = 'refresh-1';
    values['auth.access_token_expires_at'] =
        (accessExpiresAt ?? DateTime.now().add(const Duration(minutes: 15)))
            .toUtc()
            .toIso8601String();
  }
}

Me fakeMe({
  AccountStatus status = AccountStatus.active,
  SessionScope scope = SessionScope.full,
  List<Role> roles = const [Role.student],
  String? name = 'Amelia Clarke',
  String phone = '+447700900123',
}) => Me(
  userId: 'user-1',
  name: name,
  phoneE164: phone,
  status: status,
  roles: roles,
  sessionScope: scope,
);

AuthTokens tokens([String suffix = '2']) => AuthTokens(
  accessToken: 'access-$suffix',
  accessTokenExpiresAt: DateTime.now().add(const Duration(minutes: 15)),
  refreshToken: 'refresh-$suffix',
);

OtpChallenge challenge({
  String phone = '+447700900123',
  int resendAfterSeconds = 60,
  DateTime? requestedAt,
}) => OtpChallenge(
  challengeId: 'challenge-1',
  phoneE164: phone,
  codeLength: 6,
  expiresAt: DateTime.now().add(const Duration(minutes: 5)),
  resendAfterSeconds: resendAfterSeconds,
  requestedAt: requestedAt ?? DateTime.now(),
);

ApiFailure apiFailure(int status, String code, {Object? details}) => ApiFailure(
  statusCode: status,
  code: code,
  message: 'Server says $code',
  details: details,
);

/// Scripted [AuthApi]. Each handler can return a value or throw an
/// [AppFailure]; calls are recorded.
class FakeAuthApi implements AuthApi {
  FutureOr<Me> Function() onMe = () => fakeMe();
  FutureOr<OtpChallenge> Function(String phone) onRequestCode = (phone) =>
      challenge(phone: phone);
  FutureOr<SignInResult> Function(String code) onVerify = (code) =>
      SignInResult(newAccount: false, tokens: tokens(), me: fakeMe());
  FutureOr<void> Function() onLogout = () {};
  FutureOr<RegistrationStatus> Function() onRegistrationStatus = () =>
      RegistrationStatus(
        status: AccountStatus.pendingApproval,
        name: 'Amelia Clarke',
        submittedAt: DateTime(2026, 12, 1),
      );
  String? devCode = '123456';

  final requestedPhones = <String>[];
  final verifiedCodes = <String>[];
  final submittedNames = <String>[];
  final updatedNames = <String>[];
  int logoutCalls = 0;
  int deleteCalls = 0;
  FutureOr<void> Function() onDeleteAccount = () {};
  int meCalls = 0;

  @override
  Future<OtpChallenge> requestCode(String phone) async {
    requestedPhones.add(phone);
    return onRequestCode(phone);
  }

  @override
  Future<SignInResult> verifyCode({
    required String challengeId,
    required String code,
    required DeviceDetails device,
  }) async {
    verifiedCodes.add(code);
    return onVerify(code);
  }

  @override
  Future<Me> me() async {
    meCalls++;
    return onMe();
  }

  @override
  Future<void> logout() async {
    logoutCalls++;
    await onLogout();
  }

  @override
  Future<void> deleteAccount() async {
    deleteCalls++;
    await onDeleteAccount();
  }

  @override
  Future<RegistrationStatus> registrationStatus() async =>
      onRegistrationStatus();

  @override
  Future<RegistrationStatus> submitName(String name) async {
    submittedNames.add(name);
    return RegistrationStatus(
      status: AccountStatus.pendingApproval,
      name: name,
      submittedAt: DateTime(2026, 12, 1),
    );
  }

  @override
  Future<Profile> updateName(String name) async {
    updatedNames.add(name);
    return Profile(
      name: name,
      phoneE164: '+447700900123',
      roles: const [Role.student],
      createdAt: DateTime(2026, 12, 1),
    );
  }

  @override
  Future<String?> devLatestCode(String phoneE164) async => devCode;
}

/// Says which builds may be used: every one, unless told otherwise. The
/// fake app is build 1.
class FakeVersionPolicyApi implements VersionPolicyApi {
  FakeVersionPolicyApi([FutureOr<VersionPolicy> Function()? onRead])
    : onRead = onRead ?? (() => const VersionPolicy(minBuild: 1));

  FutureOr<VersionPolicy> Function() onRead;
  int calls = 0;

  @override
  Future<VersionPolicy> read() async {
    calls++;
    return onRead();
  }
}

const testDevice = DeviceDetails(
  platform: 'ANDROID',
  model: 'Test phone',
  appVersion: '0.1.0 (1)',
);

List<Override> authOverrides(
  FakeAuthApi api,
  FakeSecureStore store, {
  FakeVersionPolicyApi? versions,
}) => [
  authApiProvider.overrideWithValue(api),
  secureStoreProvider.overrideWithValue(store),
  deviceDetailsProvider.overrideWith((ref) async => testDevice),
  appVersionProvider.overrideWith((ref) async => '0.1.0 (1)'),
  appBuildProvider.overrideWith((ref) async => 1),
  versionPolicyApiProvider.overrideWithValue(
    versions ?? FakeVersionPolicyApi(),
  ),
];

/// A container for controller tests, with restore finished.
Future<ProviderContainer> authContainer(
  FakeAuthApi api,
  FakeSecureStore store,
) async {
  final preferences = await testPreferences();
  final container = ProviderContainer(
    overrides: [
      appConfigProvider.overrideWithValue(testConfig),
      sharedPreferencesProvider.overrideWithValue(preferences),
      ...authOverrides(api, store),
    ],
  );
  addTearDown(container.dispose);
  container.read(authControllerProvider);
  await settle();
  return container;
}

/// Lets microtasks and fake async calls finish.
Future<void> settle() async {
  for (var i = 0; i < 10; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

extension PumpRealApp on WidgetTester {
  /// The real app (router, guards, theme) over a fake API and keystore.
  /// Classes come from [meetings] (an empty fake by default), since every
  /// Home screen lists the next ones; the bell's count from [notifications].
  Future<void> pumpMusaApp(
    FakeAuthApi api,
    FakeSecureStore store, {
    List<Override> overrides = const [],
    FakeMeetingsApi? meetings,
    FakeNotificationsApi? notifications,
    FakeVersionPolicyApi? versions,
    Map<String, Object> preferences = const {},
    // Most tests start past the splash's Continue button.
    bool splashContinued = true,
  }) async {
    final saved = await testPreferences(preferences);
    await pumpWidget(
      ProviderScope(
        overrides: [
          appConfigProvider.overrideWithValue(testConfig),
          sharedPreferencesProvider.overrideWithValue(saved),
          ...authOverrides(api, store, versions: versions),
          splashContinuedProvider.overrideWith(
            () => SplashContinued(splashContinued),
          ),
          meetingsApiProvider.overrideWithValue(meetings ?? FakeMeetingsApi()),
          notificationsApiProvider.overrideWithValue(
            notifications ?? FakeNotificationsApi(),
          ),
          ...overrides,
        ],
        child: const MusaApp(),
      ),
    );
    await pumpSteps();
  }

  /// A few frames: enough for fake calls, redirects and route transitions,
  /// without waiting on spinners the way pumpAndSettle would.
  Future<void> pumpSteps([int count = 12]) async {
    for (var i = 0; i < count; i++) {
      await pump(const Duration(milliseconds: 100));
    }
  }
}

/// The screen showing now, by its heading text.
Finder heading(String text) => find.text(text);

/// Tap a button by its label (works for AppButton and ListRow).
Future<void> tapLabel(WidgetTester tester, String label) async {
  final finder = find.text(label);
  await tester.ensureVisible(finder.last);
  await tester.pump();
  await tester.tap(finder.last);
  await tester.pumpSteps();
}

/// Types into the text field with the visible [label].
Future<void> enterField(WidgetTester tester, String label, String text) async {
  final field = find.descendant(
    of: find
        .ancestor(of: find.text(label), matching: find.byType(Column))
        .first,
    matching: find.byType(TextField),
  );
  await tester.enterText(field, text);
  await tester.pump();
}
