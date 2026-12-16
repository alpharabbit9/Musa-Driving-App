import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:timezone/timezone.dart' as tz;

import '../../core/network/app_failure.dart';
import '../../core/network/data_version.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import 'data/attendance_api.dart';
import 'data/attendance_models.dart';

/// The instant when a London clock shows [time] closest to the class. A
/// class can run past midnight, so 00:20 may mean the next day.
DateTime instantInClass(TimeOfDay time, DateTime classStart) {
  final start = UkTime.toLondon(classStart);
  DateTime on(int dayOffset) => tz.TZDateTime(
    UkTime.london,
    start.year,
    start.month,
    start.day + dayOffset,
    time.hour,
    time.minute,
  );
  final sameDay = on(0);
  // More than 12 hours before the start: it must be after midnight.
  return start.difference(sameDay) > const Duration(hours: 12)
      ? on(1)
      : sameDay;
}

/// Correcting attendance (A9, admins): change when a student joined and
/// left, stop a time from counting, or add one that wasn't recorded. A
/// reason is required; the change is kept in the activity log.
class CorrectAttendanceScreen extends ConsumerStatefulWidget {
  const CorrectAttendanceScreen({
    super.key,
    required this.record,
    this.interval,
  });

  final PersonAttendance record;

  /// The time to correct; null adds one.
  final AttendanceInterval? interval;

  @override
  ConsumerState<CorrectAttendanceScreen> createState() =>
      _CorrectAttendanceScreenState();
}

class _CorrectAttendanceScreenState
    extends ConsumerState<CorrectAttendanceScreen> {
  late final DateTime _classStart =
      widget.record.meeting.startedAt ?? widget.record.meeting.startsAt;
  late final DateTime _classEnd =
      widget.record.meeting.endedAt ?? widget.record.meeting.endsAt;

  late DateTime _joined = widget.interval?.joinedAt ?? _classStart;

  /// An uncertain leaving time starts at the end of the class.
  late DateTime _left = switch (widget.interval) {
    AttendanceInterval(:final leftAt?, needsReview: false, :final notCounted)
        when !notCounted =>
      leftAt,
    _ => _classEnd,
  };
  bool _count = true;
  final _reason = TextEditingController();
  String? _timeError;
  String? _reasonError;
  String? _formError;
  bool _saving = false;

  bool get _adding => widget.interval == null;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _pick({required bool joining}) async {
    final current = UkTime.toLondon(joining ? _joined : _left);
    final picked = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: current.hour, minute: current.minute),
      helpText: joining ? 'Joined (UK time)' : 'Left (UK time)',
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(alwaysUse24HourFormat: true),
        child: child!,
      ),
    );
    if (picked == null || !mounted) return;
    setState(() {
      final at = instantInClass(picked, _classStart);
      if (joining) {
        _joined = at;
      } else {
        _left = at;
      }
      _timeError = null;
      _formError = null;
    });
  }

  Future<void> _save() async {
    final reason = _reason.text.trim();
    setState(() {
      _formError = null;
      _timeError = _count && !_left.isAfter(_joined)
          ? 'The leaving time must be after the joining time.'
          : null;
      _reasonError = reason.length < reasonMinLength
          ? 'Give a short reason ($reasonMinLength characters or more).'
          : null;
    });
    if (_timeError != null || _reasonError != null) return;

    setState(() => _saving = true);
    final api = ref.read(attendanceApiProvider);
    final record = widget.record;
    final interval = widget.interval;
    final left = _count ? _left : _joined;
    try {
      final updated = interval == null
          ? await api.add(
              record.meeting.id,
              record.student.user.id,
              joinedAt: _joined,
              leftAt: left,
              reason: reason,
            )
          : await api.correct(
              interval.id,
              joinedAt: _joined,
              leftAt: left,
              reason: reason,
            );
      ref.read(dataVersionProvider.notifier).bump();
      if (!mounted) return;
      final messenger = ScaffoldMessenger.of(context);
      Navigator.of(context).pop();
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(
              'Attendance corrected. '
              '${updated.student.user.displayName}: '
              '${updated.student.percentage.floor()}%.',
            ),
          ),
        );
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _formError = failure.userMessage);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final colors = context.colors;
    final record = widget.record;
    final error = _timeError ?? _formError;
    return Scaffold(
      appBar: AppBar(title: Text(_adding ? 'Add a time' : 'Correct a time')),
      body: FormLayout(
        note: 'Saved in the activity log with your name and reason.',
        action: AppButton(
          label: _adding ? 'Add time' : 'Save correction',
          expand: true,
          loading: _saving,
          onPressed: _save,
        ),
        children: [
          Semantics(
            header: true,
            child: Text(record.student.user.displayName, style: type.title),
          ),
          const SizedBox(height: AppSpace.s1),
          Text(
            '${record.meeting.title}, live '
            '${UkTime.time(_classStart)}–${UkTime.time(_classEnd)} '
            'UK time',
            style: type.footnote.copyWith(color: colors.textSecondary),
          ),
          const SizedBox(height: AppSpace.sectionGap),
          GroupedSection(
            header: 'Time in class',
            footer: 'Only time while the class was live is counted.',
            children: [
              if (!_adding)
                AppSwitchRow(
                  title: 'Count this time',
                  subtitle: _count ? null : 'It won’t count towards the result',
                  value: _count,
                  onChanged: (value) => setState(() {
                    _count = value;
                    _timeError = null;
                  }),
                ),
              if (_count) ...[
                ListRow(
                  title: 'Joined',
                  value: UkTime.time(_joined),
                  leadingIcon: LucideIcons.logIn,
                  onTap: () => _pick(joining: true),
                ),
                ListRow(
                  title: 'Left',
                  value: UkTime.time(_left),
                  leadingIcon: LucideIcons.logOut,
                  onTap: () => _pick(joining: false),
                ),
              ],
            ],
          ),
          if (error != null) ...[
            const SizedBox(height: AppSpace.s3),
            Semantics(
              liveRegion: true,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    LucideIcons.circleAlert,
                    size: AppSize.iconSm,
                    color: colors.dangerText,
                  ),
                  const SizedBox(width: AppSpace.s2),
                  Expanded(
                    child: Text(
                      error,
                      style: type.footnote.copyWith(color: colors.dangerText),
                    ),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: AppSpace.sectionGap),
          AppTextField(
            label: 'Reason',
            controller: _reason,
            hint: 'For example: their phone lost connection',
            error: _reasonError,
            maxLength: reasonMaxLength,
            minLines: 2,
            maxLines: 4,
            onChanged: (_) {
              if (_reasonError != null) setState(() => _reasonError = null);
            },
          ),
        ],
      ),
    );
  }
}
