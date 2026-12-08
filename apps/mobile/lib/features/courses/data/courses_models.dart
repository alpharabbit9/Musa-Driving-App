import 'package:flutter/foundation.dart';

import '../../admin/data/admin_models.dart';

/// Models for courses, groups, enrolments and instructor assignments
/// (packages/api-contract/openapi.json: Course, CourseDetail, GroupSummary,
/// GroupDetail, Enrollment, InstructorAssignment).

DateTime _date(Object? value) => DateTime.parse(value as String);
DateTime? _dateOrNull(Object? value) =>
    value == null ? null : DateTime.parse(value as String);

/// Courses and groups are archived, never deleted.
enum RecordStatus {
  active('ACTIVE'),
  archived('ARCHIVED');

  const RecordStatus(this.wire);
  final String wire;

  static RecordStatus parse(Object? value) =>
      value == 'ARCHIVED' ? RecordStatus.archived : RecordStatus.active;
}

@immutable
class Course {
  const Course({
    required this.id,
    required this.name,
    required this.description,
    required this.status,
    required this.archivedAt,
    required this.activeGroupCount,
  });

  factory Course.fromJson(Map<String, dynamic> json) => Course(
    id: json['id'] as String,
    name: json['name'] as String,
    description: json['description'] as String?,
    status: RecordStatus.parse(json['status']),
    archivedAt: _dateOrNull(json['archivedAt']),
    activeGroupCount: (json['activeGroupCount'] as num?)?.toInt() ?? 0,
  );

  final String id;
  final String name;
  final String? description;
  final RecordStatus status;
  final DateTime? archivedAt;
  final int activeGroupCount;

  bool get archived => status == RecordStatus.archived;
}

@immutable
class CourseDetail {
  const CourseDetail({required this.course, required this.groups});

  factory CourseDetail.fromJson(Map<String, dynamic> json) => CourseDetail(
    course: Course.fromJson(json),
    groups: [
      for (final group in (json['groups'] as List? ?? const []))
        GroupSummary.fromJson(group as Map<String, dynamic>),
    ],
  );

  final Course course;
  final List<GroupSummary> groups;
}

@immutable
class CourseRef {
  const CourseRef({required this.id, required this.name, required this.status});

  final String id;
  final String name;
  final RecordStatus status;
}

@immutable
class GroupSummary {
  const GroupSummary({
    required this.id,
    required this.name,
    required this.description,
    required this.status,
    required this.course,
    required this.studentCount,
    required this.instructors,
  });

  factory GroupSummary.fromJson(Map<String, dynamic> json) {
    final course = json['course'] as Map<String, dynamic>;
    return GroupSummary(
      id: json['id'] as String,
      name: json['name'] as String,
      description: json['description'] as String?,
      status: RecordStatus.parse(json['status']),
      course: CourseRef(
        id: course['id'] as String,
        name: course['name'] as String,
        status: RecordStatus.parse(course['status']),
      ),
      studentCount: (json['studentCount'] as num?)?.toInt() ?? 0,
      instructors: [
        for (final person in (json['instructors'] as List? ?? const []))
          PersonRef.fromJson(person as Map<String, dynamic>),
      ],
    );
  }

  final String id;
  final String name;
  final String? description;
  final RecordStatus status;
  final CourseRef course;
  final int studentCount;
  final List<PersonRef> instructors;

  bool get archived => status == RecordStatus.archived;

  /// "Priya Shah", "Priya Shah and Ben Ward", or "No instructor yet".
  String get instructorsLabel {
    final names = [for (final person in instructors) person.displayName];
    return switch (names.length) {
      0 => 'No instructor yet',
      1 => names.single,
      _ => '${names.sublist(0, names.length - 1).join(', ')} and ${names.last}',
    };
  }

  /// "1 student", "12 students".
  String get studentsLabel =>
      studentCount == 1 ? '1 student' : '$studentCount students';
}

@immutable
class GroupDetail {
  const GroupDetail({
    required this.group,
    required this.canManage,
    required this.canTeach,
  });

  factory GroupDetail.fromJson(Map<String, dynamic> json) {
    final viewer = json['viewer'] as Map<String, dynamic>? ?? const {};
    return GroupDetail(
      group: GroupSummary.fromJson(json),
      canManage: viewer['canManage'] == true,
      canTeach: viewer['canTeach'] == true,
    );
  }

  final GroupSummary group;

  /// Admin: edit, archive, enrol and assign.
  final bool canManage;

  /// Admin or the group's instructor: sees the class list.
  final bool canTeach;
}

@immutable
class Enrollment {
  const Enrollment({
    required this.id,
    required this.studentId,
    required this.studentName,
    required this.studentPhoneE164,
    required this.active,
    required this.enrolledAt,
    required this.removedAt,
    required this.removalReason,
  });

  factory Enrollment.fromJson(Map<String, dynamic> json) {
    final student = json['student'] as Map<String, dynamic>;
    return Enrollment(
      id: json['id'] as String,
      studentId: student['id'] as String,
      studentName: student['name'] as String?,
      studentPhoneE164: student['phoneE164'] as String?,
      active: json['status'] == 'ACTIVE',
      enrolledAt: _date(json['enrolledAt']),
      removedAt: _dateOrNull(json['removedAt']),
      removalReason: json['removalReason'] as String?,
    );
  }

  final String id;
  final String studentId;
  final String? studentName;

  /// Admins only; null for instructors.
  final String? studentPhoneE164;
  final bool active;
  final DateTime enrolledAt;
  final DateTime? removedAt;
  final String? removalReason;

  String get displayName =>
      (studentName ?? '').trim().isEmpty ? 'No name yet' : studentName!;
}

/// Result of enrolling or removing: [changed] is false when nothing
/// changed (already enrolled, already removed).
@immutable
class ChangeResult {
  const ChangeResult({required this.changed});

  factory ChangeResult.fromJson(Map<String, dynamic> json) =>
      ChangeResult(changed: json['changed'] == true);

  final bool changed;
}
