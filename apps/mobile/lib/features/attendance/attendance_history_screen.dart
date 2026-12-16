import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/plural.dart';
import '../../core/widgets/widgets.dart';
import '../admin/admin_labels.dart';
import '../admin/data/admin_models.dart';
import '../meetings/meetings_screen.dart';
import 'attendance_widgets.dart';
import 'data/attendance_api.dart';
import 'data/attendance_models.dart';

/// A student's attendance, newest class first: their own (S7), or one
/// student's for their instructor or an admin (I10, A9) when [userId] is
/// set. Instructors get only the classes of groups they teach.
class AttendanceHistoryScreen extends ConsumerStatefulWidget {
  const AttendanceHistoryScreen({super.key, this.userId});

  final String? userId;

  @override
  ConsumerState<AttendanceHistoryScreen> createState() =>
      _AttendanceHistoryScreenState();
}

class _AttendanceHistoryScreenState
    extends ConsumerState<AttendanceHistoryScreen> {
  /// From the latest page; its totals cover every class.
  AttendanceHistory? _latest;

  @override
  Widget build(BuildContext context) {
    final userId = widget.userId;
    final mine = userId == null;
    final role = currentRole(ref);
    final api = ref.watch(attendanceApiProvider);
    final latest = _latest;

    return Scaffold(
      appBar: AppBar(title: Text(mine ? 'My attendance' : 'Attendance')),
      body: SafeArea(
        bottom: false,
        child: PagedListView<AttendanceRecord>(
          reloadKey: (userId, ref.watch(dataVersionProvider)),
          fetch: (page) async {
            final history = await api.history(userId: userId, page: page);
            if (mounted) setState(() => _latest = history);
            return history.records;
          },
          itemKey: (record) => record.meeting.id,
          countLabel: (count) => countOf(count, 'class', 'classes'),
          endIcon: LucideIcons.clipboardCheck,
          header: latest == null || latest.classes == 0
              ? mine || latest == null
                    ? null
                    : _StudentHeader(student: latest.student)
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (!mine) ...[
                      _StudentHeader(student: latest.student),
                      const SizedBox(height: AppSpace.s4),
                    ],
                    AttendanceCounts(
                      counts: [
                        ('Present', latest.present),
                        ('Absent', latest.absent),
                        if (latest.pending > 0) ('Pending', latest.pending),
                      ],
                    ),
                    if (latest.pending > 0) ...[
                      const SizedBox(height: AppSpace.s3),
                      AttendanceNotice(
                        icon: LucideIcons.info,
                        text: mine
                            ? 'Pending classes are still being checked by '
                                  'the school.'
                            : 'Pending classes have no result yet: no '
                                  'minimum percentage is set, or a time '
                                  'needs checking.',
                      ),
                    ],
                  ],
                ),
          empty: EmptyState(
            icon: LucideIcons.clipboardCheck,
            title: 'No attendance yet',
            message: mine
                ? 'After your first class finishes, your attendance appears '
                      'here.'
                : 'Finished classes appear here.',
          ),
          itemBuilder: (context, record) => ListRow(
            title: record.meeting.title,
            subtitle:
                '${whenLabel(record.meeting.startsAt)}\n'
                '${percentLabel(record.percentage)} · '
                '${attendedLabel(record.attendedSeconds, record.classSeconds)}',
            trailing: resultPill(
              record.result,
              // "To check" is a job for the school, not for the student.
              needsReview: record.needsReview && !mine,
            ),
            showChevron: !mine,
            onTap: mine
                ? null
                : () => context.push(
                    Routes.classAttendancePerson(
                      role,
                      record.meeting.id,
                      userId,
                    ),
                  ),
          ),
        ),
      ),
    );
  }
}

/// Whose attendance this is.
class _StudentHeader extends StatelessWidget {
  const _StudentHeader({required this.student});

  final PersonRef student;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      PersonAvatar(
        name: student.displayName,
        photoUrl: student.photoUrl,
        size: AppSize.avatar,
      ),
      const SizedBox(width: AppSpace.s4),
      Expanded(
        child: Semantics(
          header: true,
          child: Text(student.displayName, style: context.type.title),
        ),
      ),
    ],
  );
}
