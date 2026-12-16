import 'package:dio/dio.dart';
import 'package:musa_theory/core/network/paged.dart';
import 'package:musa_theory/features/admin/data/admin_models.dart';
import 'package:musa_theory/features/groups/data/groups_api.dart';
import 'package:musa_theory/features/groups/data/groups_models.dart';

import 'fake_admin.dart';
import 'fake_photos.dart';

final _t0 = DateTime.utc(2026, 12, 1, 10);

/// In-memory [GroupsApi]: groups, enrolments and assignments,
/// with every change recorded in [calls]. [viewer] decides what `group()`
/// says the signed-in person may do.
class FakeGroupsApi extends GroupsApi {
  FakeGroupsApi() : super(Dio());

  final calls = <String>[];
  final groupNames = <String, String>{};
  final groupStatus = <String, RecordStatus>{};

  /// groupId → studentId → name, for active enrolments.
  final students = <String, Map<String, String>>{};

  /// groupId → instructorId → name.
  final instructors = <String, Map<String, String>>{};

  ({bool canManage, bool canTeach}) viewer = (canManage: true, canTeach: true);

  /// Groups returned by myGroups/teachingGroups.
  List<String> ownGroupIds = [];

  /// How many upcoming classes the next archive cancels.
  int cancelledOnArchive = 0;

  int _next = 1;

  String addGroup(String name, {String? id}) {
    final groupId = id ?? 'g-${_next++}';
    groupNames[groupId] = name;
    groupStatus[groupId] = RecordStatus.active;
    students[groupId] = {};
    instructors[groupId] = {};
    return groupId;
  }

  GroupSummary summary(String id) {
    return GroupSummary(
      id: id,
      name: groupNames[id]!,
      description: null,
      status: groupStatus[id]!,
      studentCount: students[id]!.length,
      instructors: [
        for (final entry in instructors[id]!.entries)
          PersonRef(
            id: entry.key,
            name: entry.value,
            photoUrl: photoOf(entry.value),
          ),
      ],
    );
  }

  @override
  Future<Paged<GroupSummary>> groups({
    StatusFilter status = StatusFilter.active,
    String? search,
    String? studentId,
    String? instructorId,
    int page = 1,
  }) async {
    final q = (search ?? '').toLowerCase();
    return pageOf([
      for (final id in groupNames.keys)
        if (groupStatus[id]!.wire == status.wire &&
            groupNames[id]!.toLowerCase().contains(q) &&
            (studentId == null || students[id]!.containsKey(studentId)) &&
            (instructorId == null ||
                instructors[id]!.containsKey(instructorId)))
          summary(id),
    ]);
  }

  @override
  Future<GroupDetail> group(String groupId) async => GroupDetail(
    group: summary(groupId),
    canManage: viewer.canManage,
    canTeach: viewer.canTeach,
  );

  @override
  Future<GroupDetail> createGroup({
    required String name,
    String? description,
  }) async {
    calls.add('createGroup:$name');
    return group(addGroup(name));
  }

  @override
  Future<GroupDetail> updateGroup(
    String groupId, {
    String? name,
    String? description,
  }) async {
    calls.add('updateGroup:$groupId:$name');
    if (name != null) groupNames[groupId] = name;
    return group(groupId);
  }

  @override
  Future<ArchiveGroupResult> archiveGroup(String groupId) async {
    calls.add('archiveGroup:$groupId');
    groupStatus[groupId] = RecordStatus.archived;
    return ArchiveGroupResult(
      changed: true,
      cancelledClasses: cancelledOnArchive,
    );
  }

  @override
  Future<ChangeResult> restoreGroup(String groupId) async {
    calls.add('restoreGroup:$groupId');
    groupStatus[groupId] = RecordStatus.active;
    return const ChangeResult(changed: true);
  }

  @override
  Future<Paged<Enrollment>> enrollments(
    String groupId, {
    bool includeRemoved = false,
    int page = 1,
  }) async => pageOf([
    for (final entry in students[groupId]!.entries)
      Enrollment(
        id: 'e-${entry.key}',
        studentId: entry.key,
        studentName: entry.value,
        studentPhotoUrl: photoOf(entry.value),
        studentPhoneE164: viewer.canManage ? '+447700900123' : null,
        active: true,
        enrolledAt: _t0,
        removedAt: null,
        removalReason: null,
      ),
    if (includeRemoved) ...?removed[groupId],
  ]);

  /// Removed enrolments per group, kept as history like the API does.
  final removed = <String, List<Enrollment>>{};

  /// When removals made through the API happen.
  DateTime removedAtClock = DateTime.utc(2026, 12, 3, 10);

  /// Names for people enrolled or assigned through the API.
  final names = <String, String>{};

  @override
  Future<ChangeResult> enrol(String groupId, String studentId) async {
    calls.add('enrol:$groupId:$studentId');
    final already = students[groupId]!.containsKey(studentId);
    students[groupId]![studentId] = names[studentId] ?? studentId;
    return ChangeResult(changed: !already);
  }

  @override
  Future<ChangeResult> removeEnrollment(
    String groupId,
    String studentId, {
    String? reason,
  }) async {
    calls.add('remove:$groupId:$studentId:${reason ?? ''}');
    final name = students[groupId]!.remove(studentId);
    if (name == null) return const ChangeResult(changed: false);
    (removed[groupId] ??= []).add(
      Enrollment(
        id: 'e-$studentId-removed-${removed[groupId]?.length ?? 0}',
        studentId: studentId,
        studentName: name,
        studentPhoneE164: '+447700900123',
        active: false,
        enrolledAt: _t0,
        removedAt: removedAtClock,
        removalReason: reason,
        removedBy: const PersonRef(id: 'admin-1', name: 'Alex Morgan'),
      ),
    );
    return const ChangeResult(changed: true);
  }

  @override
  Future<ChangeResult> assignInstructor(
    String groupId,
    String instructorId,
  ) async {
    calls.add('assign:$groupId:$instructorId');
    final already = instructors[groupId]!.containsKey(instructorId);
    instructors[groupId]![instructorId] = names[instructorId] ?? instructorId;
    return ChangeResult(changed: !already);
  }

  @override
  Future<ChangeResult> unassignInstructor(
    String groupId,
    String instructorId,
  ) async {
    calls.add('unassign:$groupId:$instructorId');
    return ChangeResult(
      changed: instructors[groupId]!.remove(instructorId) != null,
    );
  }

  @override
  Future<List<GroupSummary>> myGroups() async => [
    for (final id in ownGroupIds) summary(id),
  ];

  @override
  Future<List<GroupSummary>> teachingGroups() async => [
    for (final id in ownGroupIds) summary(id),
  ];
}
