import 'package:dio/dio.dart';
import 'package:musa_theory/core/network/paged.dart';
import 'package:musa_theory/features/admin/data/admin_models.dart';
import 'package:musa_theory/features/courses/data/courses_api.dart';
import 'package:musa_theory/features/courses/data/courses_models.dart';

import 'fake_admin.dart';

final _t0 = DateTime.utc(2026, 12, 1, 10);

/// In-memory [CoursesApi]: courses, groups, enrolments and assignments,
/// with every change recorded in [calls]. [viewer] decides what `group()`
/// says the signed-in person may do.
class FakeCoursesApi extends CoursesApi {
  FakeCoursesApi() : super(Dio());

  final calls = <String>[];
  final courseNames = <String, String>{};
  final courseStatus = <String, RecordStatus>{};
  final groupNames = <String, String>{};
  final groupCourse = <String, String>{};
  final groupStatus = <String, RecordStatus>{};

  /// groupId → studentId → name, for active enrolments.
  final students = <String, Map<String, String>>{};

  /// groupId → instructorId → name.
  final instructors = <String, Map<String, String>>{};

  ({bool canManage, bool canTeach}) viewer = (canManage: true, canTeach: true);

  /// Groups returned by myGroups/teachingGroups.
  List<String> ownGroupIds = [];

  int _next = 1;

  String addCourse(String name, {String? id}) {
    final courseId = id ?? 'c-${_next++}';
    courseNames[courseId] = name;
    courseStatus[courseId] = RecordStatus.active;
    return courseId;
  }

  String addGroup(String courseId, String name, {String? id}) {
    final groupId = id ?? 'g-${_next++}';
    groupNames[groupId] = name;
    groupCourse[groupId] = courseId;
    groupStatus[groupId] = RecordStatus.active;
    students[groupId] = {};
    instructors[groupId] = {};
    return groupId;
  }

  Course _course(String id) => Course(
    id: id,
    name: courseNames[id]!,
    description: null,
    status: courseStatus[id]!,
    archivedAt: null,
    activeGroupCount: groupCourse.entries
        .where(
          (e) => e.value == id && groupStatus[e.key] == RecordStatus.active,
        )
        .length,
  );

  GroupSummary summary(String id) {
    final courseId = groupCourse[id]!;
    return GroupSummary(
      id: id,
      name: groupNames[id]!,
      description: null,
      status: groupStatus[id]!,
      course: CourseRef(
        id: courseId,
        name: courseNames[courseId]!,
        status: courseStatus[courseId]!,
      ),
      studentCount: students[id]!.length,
      instructors: [
        for (final entry in instructors[id]!.entries)
          PersonRef(id: entry.key, name: entry.value),
      ],
    );
  }

  @override
  Future<Paged<Course>> courses({
    StatusFilter status = StatusFilter.active,
    String? search,
    int page = 1,
  }) async {
    final q = (search ?? '').toLowerCase();
    return pageOf([
      for (final id in courseNames.keys)
        if (courseStatus[id]!.wire == status.wire &&
            courseNames[id]!.toLowerCase().contains(q))
          _course(id),
    ]);
  }

  @override
  Future<CourseDetail> course(String courseId) async => CourseDetail(
    course: _course(courseId),
    groups: [
      for (final entry in groupCourse.entries)
        if (entry.value == courseId) summary(entry.key),
    ],
  );

  @override
  Future<Course> createCourse({
    required String name,
    String? description,
  }) async {
    calls.add('createCourse:$name');
    return _course(addCourse(name));
  }

  @override
  Future<Course> updateCourse(
    String courseId, {
    String? name,
    String? description,
  }) async {
    calls.add('updateCourse:$courseId:$name');
    if (name != null) courseNames[courseId] = name;
    return _course(courseId);
  }

  @override
  Future<ChangeResult> archiveCourse(String courseId) async {
    calls.add('archiveCourse:$courseId');
    courseStatus[courseId] = RecordStatus.archived;
    for (final entry in groupCourse.entries) {
      if (entry.value == courseId) {
        groupStatus[entry.key] = RecordStatus.archived;
      }
    }
    return const ChangeResult(changed: true);
  }

  @override
  Future<ChangeResult> restoreCourse(String courseId) async {
    calls.add('restoreCourse:$courseId');
    courseStatus[courseId] = RecordStatus.active;
    return const ChangeResult(changed: true);
  }

  @override
  Future<Paged<GroupSummary>> groups({
    StatusFilter status = StatusFilter.active,
    String? search,
    String? courseId,
    String? studentId,
    String? instructorId,
    int page = 1,
  }) async {
    final q = (search ?? '').toLowerCase();
    return pageOf([
      for (final id in groupNames.keys)
        if (groupStatus[id]!.wire == status.wire &&
            groupNames[id]!.toLowerCase().contains(q) &&
            (courseId == null || groupCourse[id] == courseId) &&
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
    required String courseId,
    required String name,
    String? description,
  }) async {
    calls.add('createGroup:$courseId:$name');
    return group(addGroup(courseId, name));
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
  Future<ChangeResult> archiveGroup(String groupId) async {
    calls.add('archiveGroup:$groupId');
    groupStatus[groupId] = RecordStatus.archived;
    return const ChangeResult(changed: true);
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
        studentPhoneE164: viewer.canManage ? '+447700900123' : null,
        active: true,
        enrolledAt: _t0,
        removedAt: null,
        removalReason: null,
      ),
  ]);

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
    return ChangeResult(changed: students[groupId]!.remove(studentId) != null);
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
