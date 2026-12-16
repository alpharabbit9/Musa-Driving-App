import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_models.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import '../admin/admin_labels.dart';
import '../meetings/meetings_screen.dart';
import 'attendance_widgets.dart';
import 'data/attendance_api.dart';
import 'data/attendance_models.dart';

enum _Show { all, present, absent, pending }

/// One class's attendance (I10, A9): every student who was in the group
/// while it ran, including those who never joined. While the class is live
/// it shows the figures so far; pull down for newer ones.
class ClassAttendanceScreen extends ConsumerWidget {
  const ClassAttendanceScreen({super.key, required this.meetingId});

  final String meetingId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = classAttendanceProvider(meetingId);
    return Scaffold(
      appBar: AppBar(title: const Text('Class attendance')),
      body: SafeArea(
        bottom: false,
        child: AsyncBody(
          value: ref.watch(provider),
          onRetry: () => ref.invalidate(provider),
          builder: (context, value) => RefreshIndicator(
            onRefresh: () => ref.refresh(provider.future),
            child: _ClassAttendance(value),
          ),
        ),
      ),
    );
  }
}

class _ClassAttendance extends ConsumerStatefulWidget {
  const _ClassAttendance(this.data);

  final ClassAttendance data;

  @override
  ConsumerState<_ClassAttendance> createState() => _ClassAttendanceState();
}

class _ClassAttendanceState extends ConsumerState<_ClassAttendance> {
  _Show _show = _Show.all;

  @override
  Widget build(BuildContext context) {
    final data = widget.data;
    final totals = data.totals;
    final meeting = data.meeting;
    final role = currentRole(ref);
    final colors = context.colors;
    final type = context.type;
    final ready = data.state == AttendanceState.ready;
    final live = data.state == AttendanceState.live;

    // A filter that has run out of students falls back to everyone.
    bool shown(StudentAttendance s) => switch (_show) {
      _Show.all => true,
      _Show.present => s.result == AttendanceResult.present,
      _Show.absent => s.result == AttendanceResult.absent,
      _Show.pending => s.result == AttendanceResult.pending,
    };
    final filtered = data.students.where(shown).toList();
    final students = filtered.isEmpty ? data.students : filtered;
    final inClass = data.students.where((s) => s.inClassNow).length;

    final header = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          meeting.groupName,
          style: type.subheadline.copyWith(color: colors.textSecondary),
        ),
        const SizedBox(height: AppSpace.s1),
        Semantics(header: true, child: Text(meeting.title, style: type.title)),
        const SizedBox(height: AppSpace.s1),
        Text(
          [
            whenLabel(meeting.startsAt),
            if (data.state != AttendanceState.notStarted)
              live
                  ? 'live for ${data.classSeconds ~/ 60} min'
                  : 'ran for ${data.classSeconds ~/ 60} min',
          ].join(' · '),
          style: type.footnote.copyWith(color: colors.textSecondary),
        ),
        if (data.students.isNotEmpty) ...[
          const SizedBox(height: AppSpace.s4),
          AttendanceCounts(
            counts: live
                ? [
                    ('In class now', inClass),
                    ('Not in class', totals.students - inClass),
                  ]
                : [
                    ('Present', totals.present),
                    ('Absent', totals.absent),
                    if (totals.pending > 0) ('Pending', totals.pending),
                  ],
          ),
        ],
        for (final (icon, text, warning) in _notices(data, role)) ...[
          const SizedBox(height: AppSpace.s3),
          AttendanceNotice(icon: icon, text: text, warning: warning),
        ],
        if (ready && data.students.isNotEmpty) ...[
          const SizedBox(height: AppSpace.s4),
          FilterChips<_Show>(
            label: 'Show',
            selected: filtered.isEmpty ? _Show.all : _show,
            onSelected: (show) => setState(() => _show = show),
            options: [
              const FilterOption(_Show.all, 'All'),
              if (totals.present > 0)
                const FilterOption(_Show.present, 'Present'),
              if (totals.absent > 0) const FilterOption(_Show.absent, 'Absent'),
              if (totals.pending > 0)
                const FilterOption(_Show.pending, 'Pending'),
            ],
          ),
        ],
        const SizedBox(height: AppSpace.s4),
      ],
    );

    return CustomScrollView(
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(
            AppSpace.pageInset,
            AppSpace.s4,
            AppSpace.pageInset,
            0,
          ),
          sliver: SliverToBoxAdapter(child: header),
        ),
        if (data.students.isEmpty)
          SliverFillRemaining(
            hasScrollBody: false,
            child: EmptyState(
              icon: LucideIcons.users,
              title: data.state == AttendanceState.notStarted
                  ? 'The class hasn’t started'
                  : 'No students in this class',
              message: data.state == AttendanceState.notStarted
                  ? 'Attendance is recorded while the class is live.'
                  : null,
            ),
          )
        else
          SliverPadding(
            padding: EdgeInsets.fromLTRB(
              AppSpace.pageInset,
              0,
              AppSpace.pageInset,
              AppSpace.s8 + context.bottomInset,
            ),
            sliver: SliverList.builder(
              itemCount: students.length,
              itemBuilder: (context, i) {
                final student = students[i];
                return GroupedItem(
                  key: ValueKey(student.user.id),
                  first: i == 0,
                  last: i == students.length - 1,
                  child: _StudentRow(
                    student: student,
                    data: data,
                    onTap: () => context.push(
                      Routes.classAttendancePerson(
                        role,
                        meeting.id,
                        student.user.id,
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
      ],
    );
  }
}

List<(IconData, String, bool)> _notices(ClassAttendance data, Role role) => [
  if (data.state == AttendanceState.live)
    (
      LucideIcons.radio,
      'Figures so far. Results follow after the class ends.',
      false,
    ),
  if (data.state == AttendanceState.calculating)
    (
      LucideIcons.hourglass,
      'The class has just ended. Results are ready in a few minutes.',
      false,
    ),
  if (data.state == AttendanceState.ready && data.thresholdPercent == null)
    (
      LucideIcons.slidersHorizontal,
      role == Role.admin
          ? 'No minimum percentage is set, so results are pending. Set it in '
                'Platform settings.'
          : 'The school hasn’t set a minimum percentage yet, so results are '
                'pending.',
      false,
    ),
  if (data.state == AttendanceState.ready && data.totals.needsReview > 0)
    (
      LucideIcons.circleAlert,
      role == Role.admin
          ? 'Some times are uncertain, usually after a lost connection. Open '
                'each student marked “To check” and correct them.'
          : 'Some times are uncertain, usually after a lost connection. An '
                'admin checks and corrects them.',
      true,
    ),
];

class _StudentRow extends StatelessWidget {
  const _StudentRow({
    required this.student,
    required this.data,
    required this.onTap,
  });

  final StudentAttendance student;
  final ClassAttendance data;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final s = student;
    final live = data.state == AttendanceState.live;
    final joined = s.firstJoinedAt;
    final left = s.lastLeftAt;
    final times = joined == null
        ? (live ? 'Hasn’t joined' : 'Didn’t join')
        : [
            'Joined ${UkTime.time(joined)}',
            // A lost connection leaves no reliable leaving time.
            if (s.needsReview)
              'a leaving time is unknown'
            else if (left != null)
              'left ${UkTime.time(left)}',
          ].join(', ');
    return ListRow(
      title: s.user.displayName,
      leading: PersonAvatar(
        name: s.user.displayName,
        photoUrl: s.user.photoUrl,
      ),
      subtitle: joined == null
          ? times
          : '${percentLabel(s.percentage)} · '
                '${attendedLabel(s.attendedSeconds, data.classSeconds)}\n'
                '$times',
      trailing: live
          ? (s.inClassNow
                ? const StatusPill(
                    label: 'In class',
                    tone: StatusTone.success,
                    icon: LucideIcons.radio,
                  )
                : null)
          : data.state == AttendanceState.ready
          ? resultPill(s.result, needsReview: s.needsReview)
          : null,
      showChevron: true,
      onTap: onTap,
    );
  }
}
