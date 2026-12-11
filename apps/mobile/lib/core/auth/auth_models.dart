import 'package:flutter/foundation.dart';

/// Models for the auth API (packages/api-contract/openapi.json: Me, Tokens,
/// OtpChallenge, RegistrationStatus, Profile). Parsed by hand: they are few
/// and small, and a malformed response becomes a clear [FormatException].

enum AccountStatus {
  pendingApproval('PENDING_APPROVAL'),
  active('ACTIVE'),
  rejected('REJECTED'),
  suspended('SUSPENDED'),
  deactivated('DEACTIVATED');

  const AccountStatus(this.wire);
  final String wire;

  static AccountStatus parse(Object? value) => AccountStatus.values.firstWhere(
    (status) => status.wire == value,
    orElse: () => throw FormatException('Unknown account status: $value'),
  );
}

enum Role {
  admin('ADMIN', 'Admin'),
  instructor('INSTRUCTOR', 'Instructor'),
  student('STUDENT', 'Student');

  const Role(this.wire, this.label);
  final String wire;
  final String label;

  static Role? tryParse(Object? value) {
    for (final role in Role.values) {
      if (role.wire == value) return role;
    }
    return null;
  }
}

enum SessionScope {
  full('FULL'),
  statusOnly('STATUS_ONLY');

  const SessionScope(this.wire);
  final String wire;

  static SessionScope parse(Object? value) => SessionScope.values.firstWhere(
    (scope) => scope.wire == value,
    orElse: () => throw FormatException('Unknown session scope: $value'),
  );
}

/// The signed-in account and session (`GET /auth/me`).
@immutable
class Me {
  const Me({
    required this.userId,
    required this.name,
    required this.phoneE164,
    required this.status,
    required this.roles,
    required this.sessionScope,
  });

  factory Me.fromJson(Map<String, dynamic> json) {
    final user = _map(json['user']);
    final session = _map(json['session']);
    return Me(
      userId: _string(user['id']),
      name: user['name'] as String?,
      phoneE164: _string(user['phoneE164']),
      status: AccountStatus.parse(user['status']),
      // Unknown future roles are ignored rather than crashing older apps.
      roles: [
        for (final role in (user['roles'] as List? ?? const []))
          ?Role.tryParse(role),
      ],
      sessionScope: SessionScope.parse(session['scope']),
    );
  }

  final String userId;
  final String? name;
  final String phoneE164;
  final AccountStatus status;
  final List<Role> roles;
  final SessionScope sessionScope;

  /// The role whose shell the app opens: Admin, then Instructor, then Student.
  Role get primaryRole =>
      Role.values.firstWhere(roles.contains, orElse: () => Role.student);

  bool get isPending => status == AccountStatus.pendingApproval;

  /// Active with a full session: the platform is open.
  bool get hasFullAccess =>
      status == AccountStatus.active && sessionScope == SessionScope.full;

  Me copyWith({String? name}) => Me(
    userId: userId,
    name: name ?? this.name,
    phoneE164: phoneE164,
    status: status,
    roles: roles,
    sessionScope: sessionScope,
  );
}

@immutable
class AuthTokens {
  const AuthTokens({
    required this.accessToken,
    required this.accessTokenExpiresAt,
    required this.refreshToken,
  });

  factory AuthTokens.fromJson(Map<String, dynamic> json) => AuthTokens(
    accessToken: _string(json['accessToken']),
    accessTokenExpiresAt: DateTime.parse(_string(json['accessTokenExpiresAt'])),
    refreshToken: _string(json['refreshToken']),
  );

  final String accessToken;
  final DateTime accessTokenExpiresAt;
  final String refreshToken;
}

/// Result of `POST /auth/otp/verify`.
@immutable
class SignInResult {
  const SignInResult({
    required this.newAccount,
    required this.tokens,
    required this.me,
  });

  factory SignInResult.fromJson(Map<String, dynamic> json) => SignInResult(
    newAccount: json['newAccount'] == true,
    tokens: AuthTokens.fromJson(_map(json['tokens'])),
    me: Me.fromJson(_map(json['me'])),
  );

  final bool newAccount;
  final AuthTokens tokens;
  final Me me;
}

/// Result of `POST /auth/otp/request`.
@immutable
class OtpChallenge {
  const OtpChallenge({
    required this.challengeId,
    required this.phoneE164,
    required this.codeLength,
    required this.expiresAt,
    required this.resendAfterSeconds,
    required this.requestedAt,
  });

  factory OtpChallenge.fromJson(
    Map<String, dynamic> json, {
    required DateTime requestedAt,
  }) => OtpChallenge(
    challengeId: _string(json['challengeId']),
    phoneE164: _string(json['phoneE164']),
    codeLength: (json['codeLength'] as num?)?.toInt() ?? 6,
    expiresAt: DateTime.parse(_string(json['expiresAt'])),
    resendAfterSeconds: (json['resendAfterSeconds'] as num?)?.toInt() ?? 60,
    requestedAt: requestedAt,
  );

  final String challengeId;
  final String phoneE164;
  final int codeLength;
  final DateTime expiresAt;
  final int resendAfterSeconds;

  /// When the app asked for this code (device clock), for the resend countdown.
  final DateTime requestedAt;

  DateTime get resendAvailableAt =>
      requestedAt.add(Duration(seconds: resendAfterSeconds));
}

/// `GET /auth/registration-status`.
@immutable
class RegistrationStatus {
  const RegistrationStatus({
    required this.status,
    required this.name,
    required this.submittedAt,
    this.reason,
  });

  factory RegistrationStatus.fromJson(Map<String, dynamic> json) =>
      RegistrationStatus(
        status: AccountStatus.parse(json['status']),
        name: json['name'] as String?,
        submittedAt: DateTime.parse(_string(json['submittedAt'])),
        reason: json['reason'] as String?,
      );

  final AccountStatus status;
  final String? name;
  final DateTime submittedAt;
  final String? reason;
}

/// `GET /users/me`.
@immutable
class Profile {
  const Profile({
    required this.name,
    required this.phoneE164,
    required this.roles,
    required this.createdAt,
    this.photoUrl,
  });

  factory Profile.fromJson(Map<String, dynamic> json) => Profile(
    name: json['name'] as String?,
    phoneE164: _string(json['phoneE164']),
    roles: [
      for (final role in (json['roles'] as List? ?? const []))
        ?Role.tryParse(role),
    ],
    createdAt: DateTime.parse(_string(json['createdAt'])),
    photoUrl: json['photoUrl'] as String?,
  );

  final String? name;
  final String phoneE164;
  final List<Role> roles;
  final DateTime createdAt;

  /// A signed link to the profile photo, valid for an hour, or null.
  final String? photoUrl;
}

/// Device details sent with a sign-in, shown to admins in the session list.
@immutable
class DeviceDetails {
  const DeviceDetails({
    required this.platform,
    this.model,
    this.osVersion,
    this.appVersion,
  });

  /// `ANDROID`, `IOS` or `WEB`.
  final String platform;
  final String? model;
  final String? osVersion;
  final String? appVersion;

  Map<String, dynamic> toJson() => {
    'platform': platform,
    if (model != null) 'model': _clip(model!, 100),
    if (osVersion != null) 'osVersion': _clip(osVersion!, 50),
    if (appVersion != null) 'appVersion': _clip(appVersion!, 50),
  };
}

String _clip(String value, int max) =>
    value.length <= max ? value : value.substring(0, max);

Map<String, dynamic> _map(Object? value) {
  if (value is Map<String, dynamic>) return value;
  throw FormatException('Expected an object, got ${value.runtimeType}');
}

String _string(Object? value) {
  if (value is String) return value;
  throw FormatException('Expected a string, got ${value.runtimeType}');
}
