import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_api.dart';
import '../../../core/auth/auth_models.dart';
import '../../../core/network/data_version.dart';
import '../../../core/network/paged.dart';
import 'admin_models.dart';

/// Which registrations to list.
enum RegistrationQueue { waiting, rejected }

/// Which sessions to list.
enum SessionFilter { active, all }

/// Calls to `/api/v1/admin` (plan.md Phase 4). Every method throws an
/// `AppFailure`; the API re-checks the ADMIN role on each call.
class AdminApi with EnvelopeCalls {
  AdminApi(this.dio);

  @override
  final Dio dio;

  static const _base = '/api/v1/admin';
  static const pageSize = 20;

  Future<AdminDashboard> dashboard() async => AdminDashboard.fromJson(
    await callData((dio) => dio.get('$_base/dashboard')),
  );

  // Registrations (A14) -----------------------------------------------------

  Future<Paged<AdminUser>> registrations({
    required RegistrationQueue queue,
    int page = 1,
  }) => callPage('$_base/registrations', {
    'status': queue == RegistrationQueue.waiting
        ? 'PENDING_APPROVAL'
        : 'REJECTED',
    'page': page,
    'pageSize': pageSize,
  }, AdminUser.fromJson);

  Future<AdminUserAction> approve(String userId) =>
      _userAction((dio) => dio.post('$_base/registrations/$userId/approve'));

  Future<AdminUserAction> reject(String userId, String reason) => _userAction(
    (dio) => dio.post(
      '$_base/registrations/$userId/reject',
      data: {'reason': reason},
    ),
  );

  // Users (A2, A3, A15) -----------------------------------------------------

  Future<Paged<AdminUser>> users({
    String? search,
    Role? role,
    AccountStatus? status,
    int page = 1,
  }) => callPage('$_base/users', {
    'q': search,
    'role': role?.wire,
    'status': status?.wire,
    'sort': 'name',
    'page': page,
    'pageSize': pageSize,
  }, AdminUser.fromJson);

  Future<AdminUserDetail> user(String userId) async => AdminUserDetail.fromJson(
    await callData((dio) => dio.get('$_base/users/$userId')),
  );

  Future<AdminUserDetail> createUser({
    required String name,
    required String phone,
    required List<Role> roles,
  }) async => AdminUserDetail.fromJson(
    await callData(
      (dio) => dio.post(
        '$_base/users',
        data: {
          'name': name,
          'phone': phone,
          'roles': [for (final role in roles) role.wire],
        },
      ),
    ),
  );

  Future<AdminUserDetail> updateUser(
    String userId, {
    String? name,
    String? phone,
  }) async => AdminUserDetail.fromJson(
    await callData(
      (dio) => dio.patch(
        '$_base/users/$userId',
        data: {'name': ?name, 'phone': ?phone},
      ),
    ),
  );

  Future<AdminUserAction> suspend(String userId, {String? reason}) =>
      _userAction(
        (dio) =>
            dio.post('$_base/users/$userId/suspend', data: {'reason': ?reason}),
      );

  Future<AdminUserAction> reactivate(String userId) =>
      _userAction((dio) => dio.post('$_base/users/$userId/reactivate'));

  Future<AdminUserAction> deactivate(String userId, {String? reason}) =>
      _userAction(
        (dio) => dio.post(
          '$_base/users/$userId/deactivate',
          data: {'reason': ?reason},
        ),
      );

  /// Everything held about a person, as JSON (a subject access request).
  Future<Map<String, dynamic>> exportUser(String userId) =>
      callData((dio) => dio.get('$_base/users/$userId/export'));

  /// Erases a deactivated or rejected account's personal data. Can't be
  /// undone.
  Future<AdminUserAction> erase(String userId) =>
      _userAction((dio) => dio.post('$_base/users/$userId/erase'));

  Future<AdminUserAction> assignRole(String userId, Role role) =>
      _userAction((dio) => dio.put('$_base/users/$userId/roles/${role.wire}'));

  Future<AdminUserAction> removeRole(String userId, Role role) => _userAction(
    (dio) => dio.delete('$_base/users/$userId/roles/${role.wire}'),
  );

  // Sessions (A8) -----------------------------------------------------------

  Future<Paged<AdminSession>> sessions({
    SessionFilter filter = SessionFilter.active,
    int page = 1,
  }) => callPage('$_base/sessions', {
    'status': filter == SessionFilter.active ? 'active' : 'all',
    'page': page,
    'pageSize': pageSize,
  }, AdminSession.fromJson);

  /// Every session of one person, newest first.
  Future<Paged<AdminSession>> userSessions(String userId, {int page = 1}) =>
      callPage('$_base/users/$userId/sessions', {
        'page': page,
        'pageSize': pageSize,
      }, AdminSession.fromJson);

  Future<AdminSession> revokeSession(String sessionId) async {
    final data = await callData(
      (dio) => dio.post('$_base/sessions/$sessionId/revoke'),
    );
    return AdminSession.fromJson(data['session'] as Map<String, dynamic>);
  }

  // Activity log (A6) -------------------------------------------------------

  /// [actions] are action names or groups such as `account.*`.
  Future<Paged<AuditLogEntry>> auditLogs({
    List<String> actions = const [],
    String? targetId,
    String? actorId,
    int page = 1,
  }) => callPage('$_base/audit-logs', {
    'action': actions.isEmpty ? null : actions.join(','),
    'targetId': targetId,
    'actorId': actorId,
    'page': page,
    'pageSize': pageSize,
  }, AuditLogEntry.fromJson);

  Future<AdminUserAction> _userAction(
    Future<Response<dynamic>> Function(Dio dio) send,
  ) async => AdminUserAction.fromJson(await callData(send));
}

final adminApiProvider = Provider<AdminApi>(
  (ref) => AdminApi(ref.watch(authedDioProvider)),
);

/// The admin dashboard (A1). Reloads after any change made in the app.
final adminDashboardProvider = FutureProvider.autoDispose<AdminDashboard>((
  ref,
) {
  ref.watch(dataVersionProvider);
  return ref.watch(adminApiProvider).dashboard();
});

/// One person's full record (A15).
final adminUserProvider = FutureProvider.autoDispose
    .family<AdminUserDetail, String>((ref, userId) {
      ref.watch(dataVersionProvider);
      return ref.watch(adminApiProvider).user(userId);
    });
