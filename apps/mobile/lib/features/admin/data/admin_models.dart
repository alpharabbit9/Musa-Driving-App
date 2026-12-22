import 'package:flutter/foundation.dart';

import '../../../core/auth/auth_models.dart';

/// Models for `/api/v1/admin` (packages/api-contract/openapi.json:
/// AdminUser, AdminUserDetail, AdminSession, AuditLogEntry, AdminDashboard).

DateTime _date(Object? value) => DateTime.parse(value as String);
DateTime? _dateOrNull(Object? value) =>
    value == null ? null : DateTime.parse(value as String);

List<Role> _roles(Object? value) => [
  for (final role in (value as List? ?? const [])) ?Role.tryParse(role),
];

/// A person referenced by another record (who approved, who revoked).
@immutable
class PersonRef {
  const PersonRef({required this.id, required this.name, this.photoUrl});

  factory PersonRef.fromJson(Map<String, dynamic> json) => PersonRef(
    id: json['id'] as String,
    name: json['name'] as String?,
    photoUrl: json['photoUrl'] as String?,
  );

  static PersonRef? maybe(Object? json) =>
      json is Map<String, dynamic> ? PersonRef.fromJson(json) : null;

  final String id;
  final String? name;

  /// Signed link to their photo. Null without one, and where the API only
  /// names the person (who approved, who removed).
  final String? photoUrl;

  String get displayName =>
      (name ?? '').trim().isEmpty ? 'Unnamed person' : name!;
}

@immutable
class AdminUser {
  const AdminUser({
    required this.id,
    required this.name,
    required this.phoneE164,
    required this.status,
    required this.statusReason,
    required this.roles,
    required this.signedIn,
    required this.createdAt,
    required this.statusChangedAt,
    required this.lastSignedInAt,
    this.erasedAt,
    this.photoUrl,
  });

  factory AdminUser.fromJson(Map<String, dynamic> json) => AdminUser(
    id: json['id'] as String,
    name: json['name'] as String?,
    phoneE164: json['phoneE164'] as String,
    status: AccountStatus.parse(json['status']),
    statusReason: json['statusReason'] as String?,
    roles: _roles(json['roles']),
    signedIn: json['signedIn'] == true,
    createdAt: _date(json['createdAt']),
    statusChangedAt: _date(json['statusChangedAt']),
    lastSignedInAt: _dateOrNull(json['lastSignedInAt']),
    erasedAt: _dateOrNull(json['erasedAt']),
    photoUrl: json['photoUrl'] as String?,
  );

  final String id;
  final String? name;
  final String phoneE164;
  final AccountStatus status;
  final String? statusReason;
  final List<Role> roles;
  final bool signedIn;
  final DateTime createdAt;
  final DateTime statusChangedAt;
  final DateTime? lastSignedInAt;

  /// When an admin (or the retention job) erased the personal data. The
  /// record stays, anonymous, and can't be changed again.
  final DateTime? erasedAt;

  final String? photoUrl;

  bool get isErased => erasedAt != null;

  /// Deactivated or rejected accounts can have their personal data erased.
  bool get canBeErased =>
      !isErased &&
      (status == AccountStatus.deactivated || status == AccountStatus.rejected);

  bool get hasName => (name ?? '').trim().isNotEmpty;
  String get displayName => isErased
      ? 'Erased account'
      : hasName
      ? name!
      : 'No name yet';
}

@immutable
class RoleAssignment {
  const RoleAssignment({
    required this.role,
    required this.assignedAt,
    required this.assignedBy,
  });

  final Role role;
  final DateTime assignedAt;
  final PersonRef? assignedBy;
}

@immutable
class AdminUserDetail {
  const AdminUserDetail({
    required this.user,
    required this.phoneVerifiedAt,
    required this.approvedAt,
    required this.approvedBy,
    required this.createdBy,
    required this.roleAssignments,
    required this.activeSessions,
  });

  factory AdminUserDetail.fromJson(Map<String, dynamic> json) =>
      AdminUserDetail(
        user: AdminUser.fromJson(json),
        phoneVerifiedAt: _dateOrNull(json['phoneVerifiedAt']),
        approvedAt: _dateOrNull(json['approvedAt']),
        approvedBy: PersonRef.maybe(json['approvedBy']),
        createdBy: PersonRef.maybe(json['createdBy']),
        roleAssignments: [
          for (final entry in (json['roleAssignments'] as List? ?? const []))
            if (Role.tryParse((entry as Map)['role']) case final role?)
              RoleAssignment(
                role: role,
                assignedAt: _date(entry['assignedAt']),
                assignedBy: PersonRef.maybe(entry['assignedBy']),
              ),
        ],
        activeSessions: [
          for (final session in (json['activeSessions'] as List? ?? const []))
            AdminSession.fromJson(session as Map<String, dynamic>),
        ],
      );

  final AdminUser user;
  final DateTime? phoneVerifiedAt;
  final DateTime? approvedAt;
  final PersonRef? approvedBy;
  final PersonRef? createdBy;
  final List<RoleAssignment> roleAssignments;

  /// Newest first. Students have at most one; instructors and admins can be
  /// signed in on the app and the website together.
  final List<AdminSession> activeSessions;

  RoleAssignment? assignment(Role role) {
    for (final entry in roleAssignments) {
      if (entry.role == role) return entry;
    }
    return null;
  }
}

/// Result of a status or role change. [changed] is false when the account
/// was already in that state (the API made no change).
@immutable
class AdminUserAction {
  const AdminUserAction({required this.changed, required this.user});

  factory AdminUserAction.fromJson(Map<String, dynamic> json) =>
      AdminUserAction(
        changed: json['changed'] == true,
        user: AdminUserDetail.fromJson(json['user'] as Map<String, dynamic>),
      );

  final bool changed;
  final AdminUserDetail user;
}

@immutable
class AdminDevice {
  const AdminDevice({
    required this.platform,
    required this.model,
    required this.osVersion,
    required this.appVersion,
    required this.lastSeenAt,
  });

  factory AdminDevice.fromJson(Map<String, dynamic> json) => AdminDevice(
    platform: json['platform'] as String,
    model: json['model'] as String?,
    osVersion: json['osVersion'] as String?,
    appVersion: json['appVersion'] as String?,
    lastSeenAt: _date(json['lastSeenAt']),
  );

  /// `ANDROID`, `IOS` or `WEB`.
  final String platform;
  final String? model;
  final String? osVersion;
  final String? appVersion;
  final DateTime lastSeenAt;

  String get platformLabel => switch (platform) {
    'ANDROID' => 'Android',
    'IOS' => 'iPhone or iPad',
    'WEB' => 'Web',
    _ => platform,
  };

  /// e.g. "Pixel 7 · Android 15", or "Chrome · Windows" for the website.
  String get label {
    if (platform == 'WEB') return [model ?? 'Browser', ?osVersion].join(' · ');
    final os = osVersion == null ? platformLabel : '$platformLabel $osVersion';
    return model == null ? os : '$model · $os';
  }
}

/// Why a session ended (SessionRevocationReason).
enum SessionEndReason {
  logout('LOGOUT', 'Signed out'),
  adminRevoked('ADMIN_REVOKED', 'Signed out by an admin'),
  accountSuspended('ACCOUNT_SUSPENDED', 'Account suspended'),
  accountDeactivated('ACCOUNT_DEACTIVATED', 'Account deactivated'),
  accountStatusChanged('ACCOUNT_STATUS_CHANGED', 'Account status changed'),
  refreshTokenReuse('REFRESH_TOKEN_REUSE', 'Ended for security'),
  expired('EXPIRED', 'Expired'),
  superseded('SUPERSEDED', 'Replaced by a new sign-in');

  const SessionEndReason(this.wire, this.label);
  final String wire;
  final String label;

  static SessionEndReason? tryParse(Object? value) {
    for (final reason in values) {
      if (reason.wire == value) return reason;
    }
    return null;
  }
}

@immutable
class AdminSession {
  const AdminSession({
    required this.id,
    required this.userId,
    required this.userName,
    required this.userPhoneE164,
    required this.scope,
    required this.active,
    required this.createdAt,
    required this.expiresAt,
    required this.revokedAt,
    required this.endReason,
    required this.revokedBy,
    required this.device,
  });

  factory AdminSession.fromJson(Map<String, dynamic> json) {
    final user = json['user'] as Map<String, dynamic>;
    return AdminSession(
      id: json['id'] as String,
      userId: user['id'] as String,
      userName: user['name'] as String?,
      userPhoneE164: user['phoneE164'] as String,
      scope: SessionScope.parse(json['scope']),
      active: json['active'] == true,
      createdAt: _date(json['createdAt']),
      expiresAt: _date(json['expiresAt']),
      revokedAt: _dateOrNull(json['revokedAt']),
      endReason: SessionEndReason.tryParse(json['revocationReason']),
      revokedBy: PersonRef.maybe(json['revokedBy']),
      device: json['device'] is Map<String, dynamic>
          ? AdminDevice.fromJson(json['device'] as Map<String, dynamic>)
          : null,
    );
  }

  final String id;
  final String userId;
  final String? userName;
  final String userPhoneE164;
  final SessionScope scope;
  final bool active;
  final DateTime createdAt;
  final DateTime expiresAt;
  final DateTime? revokedAt;
  final SessionEndReason? endReason;
  final PersonRef? revokedBy;
  final AdminDevice? device;

  String get userDisplayName =>
      (userName ?? '').trim().isEmpty ? 'No name yet' : userName!;

  /// "Active", or why and roughly when it ended.
  String get stateLabel {
    if (active) return 'Active';
    if (endReason != null) return endReason!.label;
    return revokedAt == null ? 'Expired' : 'Ended';
  }
}

@immutable
class AuditLogEntry {
  const AuditLogEntry({
    required this.id,
    required this.action,
    required this.actor,
    required this.systemActor,
    required this.targetType,
    required this.targetId,
    required this.targetName,
    required this.before,
    required this.after,
    required this.metadata,
    required this.requestId,
    required this.createdAt,
  });

  factory AuditLogEntry.fromJson(Map<String, dynamic> json) => AuditLogEntry(
    id: json['id'] as String,
    action: json['action'] as String,
    actor: PersonRef.maybe(json['actor']),
    systemActor: json['systemActor'] as String?,
    targetType: json['targetType'] as String,
    targetId: json['targetId'] as String?,
    targetName: json['targetName'] as String?,
    before: json['before'],
    after: json['after'],
    metadata: json['metadata'],
    requestId: json['requestId'] as String?,
    createdAt: _date(json['createdAt']),
  );

  final String id;
  final String action;
  final PersonRef? actor;
  final String? systemActor;
  final String targetType;
  final String? targetId;
  final String? targetName;
  final Object? before;
  final Object? after;
  final Object? metadata;
  final String? requestId;
  final DateTime createdAt;

  /// Who did it: a person, the system, or a command-line tool.
  String get actorLabel {
    if (actor != null) return actor!.displayName;
    if (systemActor != null && systemActor!.startsWith('cli:')) {
      return 'Command line';
    }
    return 'System';
  }
}

@immutable
class AdminDashboard {
  const AdminDashboard({
    required this.pendingRegistrations,
    required this.usersByStatus,
    required this.activeUsersByRole,
    required this.activeSessions,
  });

  factory AdminDashboard.fromJson(Map<String, dynamic> json) {
    final byStatus = json['usersByStatus'] as Map<String, dynamic>? ?? {};
    final byRole = json['activeUsersByRole'] as Map<String, dynamic>? ?? {};
    return AdminDashboard(
      pendingRegistrations: (json['pendingRegistrations'] as num).toInt(),
      usersByStatus: {
        for (final status in AccountStatus.values)
          status: (byStatus[status.wire] as num?)?.toInt() ?? 0,
      },
      activeUsersByRole: {
        for (final role in Role.values)
          role: (byRole[role.wire] as num?)?.toInt() ?? 0,
      },
      activeSessions: (json['activeSessions'] as num).toInt(),
    );
  }

  final int pendingRegistrations;
  final Map<AccountStatus, int> usersByStatus;
  final Map<Role, int> activeUsersByRole;
  final int activeSessions;
}
