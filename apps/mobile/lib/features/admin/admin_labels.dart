import '../../core/auth/auth_models.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';

/// Plain-English labels for what admins see. UK English throughout.

extension AccountStatusLabel on AccountStatus {
  String get label => switch (this) {
    AccountStatus.pendingApproval => 'Waiting for approval',
    AccountStatus.active => 'Active',
    AccountStatus.rejected => 'Rejected',
    AccountStatus.suspended => 'Suspended',
    AccountStatus.deactivated => 'Deactivated',
  };

  /// Short form for filters and pills.
  String get shortLabel => switch (this) {
    AccountStatus.pendingApproval => 'Waiting',
    _ => label,
  };

  StatusTone get tone => switch (this) {
    AccountStatus.pendingApproval => StatusTone.warning,
    AccountStatus.active => StatusTone.success,
    AccountStatus.rejected => StatusTone.danger,
    AccountStatus.suspended => StatusTone.danger,
    AccountStatus.deactivated => StatusTone.neutral,
  };

  StatusPill get pill => StatusPill(label: shortLabel, tone: tone);
}

extension RolePlural on Role {
  String get plural => switch (this) {
    Role.admin => 'Admins',
    Role.instructor => 'Instructors',
    Role.student => 'Students',
  };
}

/// "Student", "Instructor, Admin".
String rolesLabel(List<Role> roles) =>
    roles.isEmpty ? 'No role' : roles.map((role) => role.label).join(', ');

/// "Tue 8 Dec, 18:30" in UK time, with the year when it isn't this year.
String whenLabel(DateTime instant, {DateTime? now}) {
  final london = UkTime.toLondon(instant);
  final today = UkTime.toLondon(now ?? DateTime.now());
  if (london.year != today.year) {
    return '${UkTime.date(instant)}, ${UkTime.time(instant)}';
  }
  return UkTime.dateTime(instant);
}

/// What an audit action means, e.g. `account.approved` → "Approved account".
String auditActionLabel(String action) => switch (action) {
  'account.registered' => 'Registered',
  'account.approved' => 'Approved account',
  'account.rejected' => 'Rejected registration',
  'account.suspended' => 'Suspended account',
  'account.reactivated' => 'Reactivated account',
  'account.deactivated' => 'Deactivated account',
  'account.erased' => 'Erased personal data',
  'user.data_exported' => 'Exported personal data',
  'user.created' => 'Created account',
  'user.updated' => 'Changed details',
  'role.assigned' => 'Gave a role',
  'role.removed' => 'Removed a role',
  'session.revoked' => 'Signed out a device',
  'group.created' => 'Created group',
  'group.updated' => 'Changed group',
  'group.archived' => 'Archived group',
  'group.restored' => 'Restored group',
  'enrollment.added' => 'Enrolled student',
  'enrollment.removed' => 'Removed student from group',
  'instructor.assigned' => 'Assigned instructor',
  'instructor.unassigned' => 'Unassigned instructor',
  'meeting.created' => 'Created class',
  'meeting.updated' => 'Changed class',
  'meeting.cancelled' => 'Cancelled class',
  'meeting.started' => 'Started class',
  'meeting.ended' => 'Ended class',
  'meeting.locked' => 'Locked class',
  'meeting.unlocked' => 'Unlocked class',
  'participant.muted' => 'Muted a student',
  'participant.all_muted' => 'Muted all students',
  'participant.permissions_changed' => 'Changed what a student can use',
  'participant.removed' => 'Removed a student from class',
  'participant.banned' => 'Removed and blocked a student',
  'participant.unbanned' => 'Let a student back in',
  'attendance.corrected' => 'Corrected attendance',
  'join_code.rotated' => 'New join code',
  'join_code.revoked' => 'Revoked join code',
  'platform_setting.updated' => 'Changed a setting',
  _ => action,
};
