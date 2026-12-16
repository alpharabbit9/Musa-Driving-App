import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/plural.dart';
import '../../core/widgets/widgets.dart';
import '../admin/admin_labels.dart';
import '../meetings/meetings_screen.dart';
import 'data/attendance_api.dart';
import 'data/attendance_models.dart';

/// Attendance Management (I9 for instructors, A9 for admins): live and
/// finished classes with their totals. Admins see every class; instructors
/// the classes of the groups they teach.
class AttendanceMeetingsScreen extends ConsumerStatefulWidget {
  const AttendanceMeetingsScreen({super.key});

  @override
  ConsumerState<AttendanceMeetingsScreen> createState() =>
      _AttendanceMeetingsScreenState();
}

class _AttendanceMeetingsScreenState
    extends ConsumerState<AttendanceMeetingsScreen> {
  bool _toCheck = false;
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final role = currentRole(ref);
    final api = ref.watch(attendanceApiProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Attendance')),
      body: SafeArea(
        bottom: false,
        child: PagedListView<AttendanceMeeting>(
          reloadKey: (_toCheck, _query, ref.watch(dataVersionProvider)),
          fetch: (page) =>
              api.meetings(needsReview: _toCheck, query: _query, page: page),
          itemKey: (row) => row.meeting.id,
          countLabel: (count) => countOf(count, 'class', 'classes'),
          endIcon: LucideIcons.clipboardCheck,
          header: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AppSearchField(
                hint: 'Search by class title',
                semanticLabel: 'Search classes',
                onChanged: (value) => setState(() => _query = value),
              ),
              const SizedBox(height: AppSpace.s3),
              FilterChips<bool>(
                label: 'Show',
                selected: _toCheck,
                onSelected: (value) => setState(() => _toCheck = value),
                options: const [
                  FilterOption(false, 'All classes'),
                  FilterOption(true, 'To check'),
                ],
              ),
            ],
          ),
          empty: _query.isNotEmpty
              ? const EmptyState(
                  icon: LucideIcons.searchX,
                  title: 'No class with that title',
                  message: 'Check the spelling or clear the search.',
                )
              : _toCheck
              ? const EmptyState(
                  icon: LucideIcons.circleCheck,
                  title: 'Nothing to check',
                  message: 'Every recorded time is certain.',
                )
              : const EmptyState(
                  icon: LucideIcons.clipboardCheck,
                  title: 'No attendance yet',
                  message: 'Classes appear here once they start.',
                ),
          itemBuilder: (context, row) => ListRow(
            title: row.meeting.title,
            subtitle:
                '${whenLabel(row.meeting.startsAt)}\n'
                '${row.meeting.groupName}\n'
                '${classSummary(row)}',
            leadingIcon: row.state == AttendanceState.live
                ? LucideIcons.radio
                : LucideIcons.clipboardCheck,
            trailing: switch (row) {
              AttendanceMeeting(state: AttendanceState.live) =>
                const StatusPill(
                  label: 'Live',
                  tone: StatusTone.success,
                  icon: LucideIcons.radio,
                ),
              AttendanceMeeting(totals: AttendanceTotals(:final needsReview))
                  when needsReview > 0 =>
                StatusPill(
                  label: '$needsReview to check',
                  tone: StatusTone.warning,
                  icon: LucideIcons.circleAlert,
                ),
              _ => null,
            },
            showChevron: true,
            onTap: () =>
                context.push(Routes.classAttendance(role, row.meeting.id)),
          ),
        ),
      ),
    );
  }
}

/// "12 of 15 present", or why there is no result yet.
String classSummary(AttendanceMeeting row) {
  final totals = row.totals;
  return switch (row.state) {
    AttendanceState.live => 'In progress',
    AttendanceState.calculating => 'Working out results',
    AttendanceState.notStarted => 'Not started',
    AttendanceState.ready when totals.students == 0 => 'No students',
    AttendanceState.ready when totals.pending == totals.students =>
      '${countOf(totals.students, 'student')}, results pending',
    AttendanceState.ready => '${totals.present} of ${totals.students} present',
  };
}
