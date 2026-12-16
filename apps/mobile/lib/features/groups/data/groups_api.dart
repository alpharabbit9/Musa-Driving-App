import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_api.dart';
import '../../../core/network/data_version.dart';
import '../../../core/network/paged.dart';
import 'groups_models.dart';

/// Which groups to list (admins can see archived ones).
enum StatusFilter {
  active('ACTIVE'),
  archived('ARCHIVED');

  const StatusFilter(this.wire);
  final String wire;
}

/// Calls to `/api/v1/groups`, `/instructor` and `/users/me/groups`
/// (plan.md Phase 5). The school teaches one course, so there are no
/// course calls. The API scopes every read to what
/// the caller may see and allows changes to admins only.
class GroupsApi with EnvelopeCalls {
  GroupsApi(this.dio);

  @override
  final Dio dio;

  static const _v1 = '/api/v1';
  static const pageSize = 20;

  // Groups ------------------------------------------------------------------

  /// Admins can list a person's groups with [studentId] or [instructorId].
  Future<Paged<GroupSummary>> groups({
    StatusFilter status = StatusFilter.active,
    String? search,
    String? studentId,
    String? instructorId,
    int page = 1,
  }) => callPage('$_v1/groups', {
    'status': status.wire,
    'q': search,
    'studentId': studentId,
    'instructorId': instructorId,
    'page': page,
    'pageSize': pageSize,
  }, GroupSummary.fromJson);

  Future<GroupDetail> group(String groupId) async => GroupDetail.fromJson(
    await callData((dio) => dio.get('$_v1/groups/$groupId')),
  );

  Future<GroupDetail> createGroup({
    required String name,
    String? description,
  }) async => GroupDetail.fromJson(
    await callData(
      (dio) => dio.post(
        '$_v1/groups',
        data: {'name': name, 'description': ?description},
      ),
    ),
  );

  Future<GroupDetail> updateGroup(
    String groupId, {
    String? name,
    String? description,
  }) async => GroupDetail.fromJson(
    await callData(
      (dio) => dio.patch(
        '$_v1/groups/$groupId',
        data: {'name': ?name, 'description': ?description},
      ),
    ),
  );

  /// Also cancels the group's upcoming classes; refused while one is live.
  Future<ArchiveGroupResult> archiveGroup(String groupId) async =>
      ArchiveGroupResult.fromJson(
        await callData((dio) => dio.post('$_v1/groups/$groupId/archive')),
      );

  Future<ChangeResult> restoreGroup(String groupId) async =>
      ChangeResult.fromJson(
        await callData((dio) => dio.post('$_v1/groups/$groupId/restore')),
      );

  // Enrolments and assignments ----------------------------------------------

  Future<Paged<Enrollment>> enrollments(
    String groupId, {
    bool includeRemoved = false,
    int page = 1,
  }) => callPage('$_v1/groups/$groupId/enrollments', {
    'status': includeRemoved ? 'ALL' : 'ACTIVE',
    'page': page,
    'pageSize': 50,
  }, Enrollment.fromJson);

  Future<ChangeResult> enrol(String groupId, String studentId) async =>
      ChangeResult.fromJson(
        await callData(
          (dio) => dio.post(
            '$_v1/groups/$groupId/enrollments',
            data: {'studentId': studentId},
          ),
        ),
      );

  Future<ChangeResult> removeEnrollment(
    String groupId,
    String studentId, {
    String? reason,
  }) async => ChangeResult.fromJson(
    await callData(
      (dio) => dio.post(
        '$_v1/groups/$groupId/enrollments/$studentId/remove',
        data: {'reason': ?reason},
      ),
    ),
  );

  Future<ChangeResult> assignInstructor(
    String groupId,
    String instructorId,
  ) async => ChangeResult.fromJson(
    await callData(
      (dio) => dio.post(
        '$_v1/groups/$groupId/instructors',
        data: {'instructorId': instructorId},
      ),
    ),
  );

  Future<ChangeResult> unassignInstructor(
    String groupId,
    String instructorId,
  ) async => ChangeResult.fromJson(
    await callData(
      (dio) =>
          dio.post('$_v1/groups/$groupId/instructors/$instructorId/remove'),
    ),
  );

  // Own scope ---------------------------------------------------------------

  /// The student's groups.
  Future<List<GroupSummary>> myGroups() =>
      callDataList('$_v1/users/me/groups', GroupSummary.fromJson);

  /// The groups the instructor teaches.
  Future<List<GroupSummary>> teachingGroups() =>
      callDataList('$_v1/instructor/groups', GroupSummary.fromJson);
}

final groupsApiProvider = Provider<GroupsApi>(
  (ref) => GroupsApi(ref.watch(authedDioProvider)),
);

/// A group, as the signed-in person may see it (A13, I2).
final groupProvider = FutureProvider.autoDispose.family<GroupDetail, String>((
  ref,
  groupId,
) {
  ref.watch(dataVersionProvider);
  return ref.watch(groupsApiProvider).group(groupId);
});

/// The students in a group now, A to Z (admins and the group's instructors).
/// Loads every page: classes are small, and the list is read as a whole.
final classListProvider = FutureProvider.autoDispose
    .family<List<Enrollment>, String>((ref, groupId) async {
      ref.watch(dataVersionProvider);
      final api = ref.watch(groupsApiProvider);
      final students = <Enrollment>[];
      for (var page = 1; page <= 40; page++) {
        final result = await api.enrollments(groupId, page: page);
        students.addAll(result.items);
        if (!result.hasMore) break;
      }
      return students;
    });

/// Students who were in a group and were removed, most recent first
/// (admins only: the record of who left, when, why and who removed them).
/// A student removed and later re-enrolled shows in both lists, because
/// each enrolment is its own record.
final pastStudentsProvider = FutureProvider.autoDispose
    .family<List<Enrollment>, String>((ref, groupId) async {
      ref.watch(dataVersionProvider);
      final api = ref.watch(groupsApiProvider);
      final removed = <Enrollment>[];
      for (var page = 1; page <= 40; page++) {
        final result = await api.enrollments(
          groupId,
          includeRemoved: true,
          page: page,
        );
        removed.addAll(result.items.where((e) => !e.active));
        if (!result.hasMore) break;
      }
      final epoch = DateTime.fromMillisecondsSinceEpoch(0);
      removed.sort(
        (a, b) => (b.removedAt ?? epoch).compareTo(a.removedAt ?? epoch),
      );
      return removed;
    });

/// The student's groups, for the dashboard.
final myGroupsProvider = FutureProvider.autoDispose<List<GroupSummary>>((ref) {
  ref.watch(dataVersionProvider);
  return ref.watch(groupsApiProvider).myGroups();
});

/// The instructor's groups, for the dashboard.
final teachingGroupsProvider = FutureProvider.autoDispose<List<GroupSummary>>((
  ref,
) {
  ref.watch(dataVersionProvider);
  return ref.watch(groupsApiProvider).teachingGroups();
});

/// A person's groups for their admin record (A15), up to one page.
final personGroupsProvider = FutureProvider.autoDispose
    .family<List<GroupSummary>, ({String userId, bool instructor})>((
      ref,
      person,
    ) async {
      ref.watch(dataVersionProvider);
      final page = await ref
          .watch(groupsApiProvider)
          .groups(
            studentId: person.instructor ? null : person.userId,
            instructorId: person.instructor ? person.userId : null,
          );
      return page.items;
    });
