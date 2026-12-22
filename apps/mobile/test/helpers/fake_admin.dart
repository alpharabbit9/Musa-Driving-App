import 'package:dio/dio.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/network/paged.dart';
import 'package:musa_theory/features/admin/data/admin_api.dart';
import 'package:musa_theory/features/admin/data/admin_models.dart';

import 'fake_photos.dart';

final _t0 = DateTime.utc(2026, 12, 1, 10);

AdminUser adminUser({
  String id = 'u-1',
  String? name = 'Amelia Clarke',
  String phone = '+447700900123',
  AccountStatus status = AccountStatus.active,
  List<Role> roles = const [Role.student],
  String? reason,
  bool signedIn = false,
  DateTime? erasedAt,
}) => AdminUser(
  id: id,
  name: name,
  phoneE164: phone,
  status: status,
  statusReason: reason,
  roles: roles,
  signedIn: signedIn,
  createdAt: _t0,
  statusChangedAt: _t0,
  lastSignedInAt: null,
  erasedAt: erasedAt,
  photoUrl: erasedAt == null ? photoOf(name) : null,
);

AdminSession adminSession({
  String id = 's-1',
  String userId = 'u-1',
  String name = 'Amelia Clarke',
  bool active = true,
}) => AdminSession(
  id: id,
  userId: userId,
  userName: name,
  userPhoneE164: '+447700900123',
  scope: SessionScope.full,
  active: active,
  createdAt: _t0,
  expiresAt: _t0.add(const Duration(days: 30)),
  revokedAt: active ? null : _t0.add(const Duration(days: 1)),
  endReason: active ? null : SessionEndReason.adminRevoked,
  revokedBy: null,
  device: AdminDevice(
    platform: 'ANDROID',
    model: 'Pixel 7',
    osVersion: '15',
    appVersion: '0.1.0 (1)',
    lastSeenAt: _t0,
  ),
);

AdminUserDetail detailOf(AdminUser user, {AdminSession? session}) =>
    AdminUserDetail(
      user: user,
      phoneVerifiedAt: _t0,
      approvedAt: null,
      approvedBy: null,
      createdBy: null,
      roleAssignments: [
        for (final role in user.roles)
          RoleAssignment(role: role, assignedAt: _t0, assignedBy: null),
      ],
      activeSessions: [?session],
    );

Paged<T> pageOf<T>(List<T> items) => Paged(
  items: items,
  page: 1,
  pageSize: 20,
  total: items.length,
  totalPages: 1,
);

/// Scripted [AdminApi]: an in-memory set of people, with every call
/// recorded so tests can check what was sent.
class FakeAdminApi extends AdminApi {
  FakeAdminApi() : super(Dio());

  final people = <String, AdminUser>{};
  final sessionsByUser = <String, AdminSession>{};
  final calls = <String>[];
  final userQueries = <String?>[];
  final auditActions = <List<String>>[];
  List<AuditLogEntry> audit = [];

  void add(AdminUser user, {AdminSession? session}) {
    people[user.id] = user;
    if (session != null) sessionsByUser[user.id] = session;
  }

  AdminUser _with(AdminUser user, {AccountStatus? status, List<Role>? roles}) =>
      adminUser(
        id: user.id,
        name: user.name,
        phone: user.phoneE164,
        status: status ?? user.status,
        roles: roles ?? user.roles,
        erasedAt: user.erasedAt,
      );

  AdminUserAction _set(String id, AccountStatus status) {
    final user = _with(people[id]!, status: status);
    people[id] = user;
    if (status != AccountStatus.active) sessionsByUser.remove(id);
    return AdminUserAction(changed: true, user: detailOf(user));
  }

  @override
  Future<AdminDashboard> dashboard() async {
    calls.add('dashboard');
    final all = people.values;
    return AdminDashboard(
      pendingRegistrations: all
          .where((u) => u.status == AccountStatus.pendingApproval)
          .length,
      usersByStatus: {
        for (final status in AccountStatus.values)
          status: all.where((u) => u.status == status).length,
      },
      activeUsersByRole: {
        for (final role in Role.values)
          role: all
              .where(
                (u) =>
                    u.status == AccountStatus.active && u.roles.contains(role),
              )
              .length,
      },
      activeSessions: sessionsByUser.length,
    );
  }

  @override
  Future<Paged<AdminUser>> registrations({
    required RegistrationQueue queue,
    int page = 1,
  }) async {
    final status = queue == RegistrationQueue.waiting
        ? AccountStatus.pendingApproval
        : AccountStatus.rejected;
    return pageOf(people.values.where((u) => u.status == status).toList());
  }

  @override
  Future<AdminUserAction> approve(String userId) async {
    calls.add('approve:$userId');
    return _set(userId, AccountStatus.active);
  }

  @override
  Future<AdminUserAction> reject(String userId, String reason) async {
    calls.add('reject:$userId:$reason');
    return _set(userId, AccountStatus.rejected);
  }

  @override
  Future<Paged<AdminUser>> users({
    String? search,
    Role? role,
    AccountStatus? status,
    int page = 1,
  }) async {
    userQueries.add(search);
    final q = (search ?? '').toLowerCase();
    return pageOf(
      people.values
          .where(
            (u) =>
                (q.isEmpty || (u.name ?? '').toLowerCase().contains(q)) &&
                (role == null || u.roles.contains(role)) &&
                (status == null || u.status == status),
          )
          .toList(),
    );
  }

  @override
  Future<AdminUserDetail> user(String userId) async =>
      detailOf(people[userId]!, session: sessionsByUser[userId]);

  @override
  Future<AdminUserDetail> createUser({
    required String name,
    required String phone,
    required List<Role> roles,
  }) async {
    calls.add('create:$name:$phone:${roles.map((r) => r.wire).join(',')}');
    final user = adminUser(id: 'new-1', name: name, roles: roles);
    people[user.id] = user;
    return detailOf(user);
  }

  @override
  Future<AdminUserDetail> updateUser(
    String userId, {
    String? name,
    String? phone,
  }) async {
    calls.add('update:$userId:$name:$phone');
    return detailOf(people[userId]!);
  }

  @override
  Future<AdminUserAction> suspend(String userId, {String? reason}) async {
    calls.add('suspend:$userId:$reason');
    return _set(userId, AccountStatus.suspended);
  }

  @override
  Future<AdminUserAction> reactivate(String userId) async {
    calls.add('reactivate:$userId');
    return _set(userId, AccountStatus.active);
  }

  @override
  Future<AdminUserAction> deactivate(String userId, {String? reason}) async {
    calls.add('deactivate:$userId:$reason');
    return _set(userId, AccountStatus.deactivated);
  }

  @override
  Future<Map<String, dynamic>> exportUser(String userId) async {
    calls.add('export:$userId');
    final user = people[userId]!;
    return {
      'account': {'id': user.id, 'name': user.name},
      'sessions': <Object>[],
    };
  }

  @override
  Future<AdminUserAction> erase(String userId) async {
    calls.add('erase:$userId');
    final before = people[userId]!;
    if (before.isErased) {
      return AdminUserAction(changed: false, user: detailOf(before));
    }
    final user = adminUser(
      id: userId,
      name: null,
      phone: '+9991234567890',
      status: before.status,
      roles: before.roles,
      erasedAt: _t0.add(const Duration(days: 2)),
    );
    people[userId] = user;
    sessionsByUser.remove(userId);
    return AdminUserAction(changed: true, user: detailOf(user));
  }

  @override
  Future<AdminUserAction> assignRole(String userId, Role role) async {
    calls.add('assign:$userId:${role.wire}');
    final user = _with(
      people[userId]!,
      roles: [...people[userId]!.roles, role],
    );
    people[userId] = user;
    return AdminUserAction(changed: true, user: detailOf(user));
  }

  @override
  Future<AdminUserAction> removeRole(String userId, Role role) async {
    calls.add('remove:$userId:${role.wire}');
    final user = _with(
      people[userId]!,
      roles: [...people[userId]!.roles]..remove(role),
    );
    people[userId] = user;
    return AdminUserAction(changed: true, user: detailOf(user));
  }

  @override
  Future<Paged<AdminSession>> sessions({
    SessionFilter filter = SessionFilter.active,
    int page = 1,
  }) async => pageOf(sessionsByUser.values.toList());

  @override
  Future<Paged<AdminSession>> userSessions(
    String userId, {
    int page = 1,
  }) async => pageOf([?sessionsByUser[userId]]);

  @override
  Future<AdminSession> revokeSession(String sessionId) async {
    calls.add('revoke:$sessionId');
    final entry = sessionsByUser.entries.firstWhere(
      (e) => e.value.id == sessionId,
    );
    sessionsByUser.remove(entry.key);
    return adminSession(id: sessionId, active: false);
  }

  @override
  Future<Paged<AuditLogEntry>> auditLogs({
    List<String> actions = const [],
    String? targetId,
    String? actorId,
    int page = 1,
  }) async {
    auditActions.add(actions);
    return pageOf(audit);
  }
}
