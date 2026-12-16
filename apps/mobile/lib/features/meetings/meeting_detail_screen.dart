import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/app_failure.dart';
import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import '../admin/admin_actions.dart';
import 'data/meetings_api.dart';
import 'data/meetings_models.dart';
import 'meeting_widgets.dart';
import 'meetings_screen.dart';

/// One class (S3 for students, I6 for instructors, A10 for admins).
///
/// Students see when it is, who teaches it and "Enter join code". Hosts
/// also start, end, edit or cancel it and manage its join code; admins can
/// revoke the code too. What each person may do comes from the API
/// (`viewer`), which re-checks every call.
class MeetingDetailScreen extends ConsumerWidget {
  const MeetingDetailScreen({super.key, required this.meetingId});

  final String meetingId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(meetingProvider(meetingId));
    final role = currentRole(ref);
    final value = detail.value;
    final editable =
        value != null &&
        value.canManage &&
        (value.meeting.status == MeetingStatus.scheduled ||
            value.meeting.status == MeetingStatus.live);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Class'),
        actions: [
          if (editable)
            IconButton(
              tooltip: 'Edit class',
              icon: const Icon(LucideIcons.pencil, size: AppSize.iconMd),
              onPressed: () => context.push(Routes.classEdit(role, meetingId)),
            ),
          const SizedBox(width: AppSpace.s2),
        ],
      ),
      body: SafeArea(
        bottom: false,
        child: AsyncBody(
          value: detail,
          onRetry: () => ref.invalidate(meetingProvider(meetingId)),
          builder: (context, value) => _Details(value),
        ),
      ),
    );
  }
}

class _Details extends ConsumerStatefulWidget {
  const _Details(this.detail);

  final MeetingDetail detail;

  @override
  ConsumerState<_Details> createState() => _DetailsState();
}

class _DetailsState extends ConsumerState<_Details> {
  bool _busy = false;

  MeetingSummary get _meeting => widget.detail.meeting;
  MeetingsApi get _api => ref.read(meetingsApiProvider);

  Future<void> _run<T>(Future<T> Function() action, String done) async {
    if (_busy) return;
    setState(() => _busy = true);
    await runServerAction<T>(
      context,
      ref,
      action: action,
      success: (_) => done,
    );
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _start() async {
    final ok = await showConfirmDialog(
      context,
      title: 'Start ${_meeting.title}?',
      message: widget.detail.videoEnabled
          ? 'The class goes live and students with the join code can come '
                'in. Then tap Enter class to join it yourself.'
          : 'The class goes live and students with the join code can come '
                'in.',
      confirmLabel: 'Start class',
    );
    if (ok && mounted) {
      await _run(() => _api.start(_meeting.id), 'Class started');
    }
  }

  Future<void> _end() async {
    final ok = await showConfirmDialog(
      context,
      title: 'End ${_meeting.title}?',
      message: 'No one can join after this, and the join code stops working.',
      confirmLabel: 'End class',
      destructive: true,
    );
    if (ok && mounted) await _run(() => _api.end(_meeting.id), 'Class ended');
  }

  Future<void> _cancel() async {
    final reason = await showReasonDialog(
      context,
      title: 'Cancel ${_meeting.title}?',
      message:
          'Students in ${_meeting.groupName} see it as cancelled, with your '
          'reason. This can’t be undone: schedule a new class instead.',
      required: false,
      hint: 'For example: instructor unwell',
      confirmLabel: 'Cancel class',
      destructive: true,
    );
    if (reason == null || !mounted) return;
    await _run(
      () => _api.cancel(_meeting.id, reason: reason.isEmpty ? null : reason),
      'Class cancelled',
    );
  }

  Future<void> _share() async {
    if (_busy) return;
    setState(() => _busy = true);
    await shareClassLink(context, ref, _meeting);
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _rotate() async {
    final hadCode = widget.detail.joinCode?.active ?? false;
    if (hadCode) {
      final ok = await showConfirmDialog(
        context,
        title: 'Make a new join code?',
        message:
            'The current code stops working at once. Share the new one with '
            'your students.',
        confirmLabel: 'Make new code',
      );
      if (!ok || !mounted) return;
    }
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final code = await _api.rotateJoinCode(_meeting.id);
      ref.read(dataVersionProvider.notifier).bump();
      if (!mounted) return;
      await showJoinCodeSheet(
        context,
        code: code,
        meeting: _meeting,
        heading: 'New join code',
      );
    } on AppFailure catch (failure) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(failure.userMessage)));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _revoke() async {
    final ok = await showConfirmDialog(
      context,
      title: 'Revoke the join code?',
      message:
          'No student can join until a host makes a new code. Use this if the '
          'code was shared outside the group.',
      confirmLabel: 'Revoke code',
      destructive: true,
    );
    if (ok && mounted) {
      await _run(() => _api.revokeJoinCode(_meeting.id), 'Join code revoked');
    }
  }

  @override
  Widget build(BuildContext context) {
    final detail = widget.detail;
    final meeting = _meeting;
    final colors = context.colors;
    final type = context.type;
    final role = currentRole(ref);
    final now = DateTime.now();
    final open =
        meeting.status == MeetingStatus.scheduled ||
        meeting.status == MeetingStatus.live;
    final over = !open || !meeting.endsAt.isAfter(now);
    final description = detail.description?.trim() ?? '';

    return ListView(
      padding: EdgeInsets.fromLTRB(
        AppSpace.pageInset,
        AppSpace.s4,
        AppSpace.pageInset,
        AppSpace.s8 + context.bottomInset,
      ),
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              meeting.groupName,
              style: type.subheadline.copyWith(color: colors.textSecondary),
            ),
            const SizedBox(height: AppSpace.s1),
            Semantics(
              header: true,
              child: Text(meeting.title, style: type.title),
            ),
            const SizedBox(height: AppSpace.s2),
            meetingStatusPill(meeting.status),
            if (description.isNotEmpty) ...[
              const SizedBox(height: AppSpace.s3),
              Text(
                description,
                style: type.body.copyWith(color: colors.textSecondary),
              ),
            ],
          ],
        ),
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          header: 'When',
          footer:
              'UK time (${UkTime.zoneAbbreviation(meeting.startsAt)}), '
              'wherever you are.',
          children: [
            ListRow(
              title: DateFormat(
                'EEEE d MMMM yyyy',
                UkTime.locale,
              ).format(UkTime.toLondon(meeting.startsAt)),
              leadingIcon: LucideIcons.calendarDays,
            ),
            ListRow(
              title: timeRange(meeting),
              subtitle: durationLabel(meeting.durationMinutes),
              leadingIcon: LucideIcons.clock,
            ),
            ListRow(
              title: meeting.host.displayName,
              subtitle: 'Host',
              leading: PersonAvatar(
                name: meeting.host.displayName,
                photoUrl: meeting.host.photoUrl,
              ),
            ),
          ],
        ),
        if (meeting.status == MeetingStatus.cancelled) ...[
          const SizedBox(height: AppSpace.sectionGap),
          GroupedSection(
            header: 'Cancelled',
            children: [
              ListRow(
                title: meeting.cancellationReason ?? 'No reason given',
                subtitle: meeting.cancelledAt == null
                    ? null
                    : 'On ${UkTime.dateTime(meeting.cancelledAt!)}',
                leadingIcon: LucideIcons.circleX,
                leadingColor: colors.danger,
              ),
            ],
          ),
        ],
        if (!detail.joinsAsHost && !over) ...[
          const SizedBox(height: AppSpace.sectionGap),
          AppButton(
            label: 'Enter join code',
            icon: LucideIcons.keyRound,
            expand: true,
            onPressed: () => context.push(Routes.classJoin(role, meeting.id)),
          ),
          const SizedBox(height: AppSpace.s2),
          Text(
            'Your instructor gives you the code. You can join from 15 '
            'minutes before the start.',
            style: type.footnote.copyWith(color: colors.textSecondary),
          ),
        ],
        if (detail.joinsAsHost &&
            meeting.status == MeetingStatus.live &&
            detail.videoEnabled) ...[
          const SizedBox(height: AppSpace.sectionGap),
          AppButton(
            label: 'Enter class',
            icon: LucideIcons.logIn,
            expand: true,
            onPressed: () => context.push(Routes.classRoom(role, meeting.id)),
          ),
        ],
        if (detail.canManage) ...[
          if (open) ...[
            const SizedBox(height: AppSpace.sectionGap),
            if (meeting.status == MeetingStatus.scheduled)
              AppButton(
                label: 'Start class',
                icon: LucideIcons.play,
                expand: true,
                loading: _busy,
                onPressed: _start,
              )
            else
              AppButton.destructive(
                label: 'End class',
                icon: LucideIcons.square,
                expand: true,
                loading: _busy,
                onPressed: _end,
              ),
          ],
          if (open) ...[
            const SizedBox(height: AppSpace.sectionGap),
            _JoinCodeSection(
              status: detail.joinCode,
              canRevoke: detail.canRevokeJoinCode,
              busy: _busy,
              onShare: _share,
              onRotate: _rotate,
              onRevoke: _revoke,
            ),
          ],
          if (meeting.status == MeetingStatus.live ||
              meeting.status == MeetingStatus.ended) ...[
            const SizedBox(height: AppSpace.sectionGap),
            GroupedSection(
              children: [
                ListRow(
                  title: 'Attendance',
                  subtitle: meeting.status == MeetingStatus.live
                      ? 'Who is in the class, so far'
                      : 'Who came, and for how long',
                  leadingIcon: LucideIcons.clipboardCheck,
                  onTap: () =>
                      context.push(Routes.classAttendance(role, meeting.id)),
                ),
              ],
            ),
          ],
          const SizedBox(height: AppSpace.sectionGap),
          GroupedSection(
            header: 'Students can',
            footer:
                'Up to ${detail.settings.effectiveCapacity} students at once.',
            children: [
              _SettingRow(
                'Use their microphone',
                detail.settings.allowStudentMic,
              ),
              _SettingRow(
                'Turn on their camera',
                detail.settings.allowStudentCamera,
              ),
              _SettingRow(
                'Share their screen',
                detail.settings.allowStudentScreenShare,
              ),
            ],
          ),
          if (meeting.status == MeetingStatus.scheduled) ...[
            const SizedBox(height: AppSpace.sectionGap),
            GroupedSection(
              children: [
                ListRow(
                  title: 'Cancel class',
                  leadingIcon: LucideIcons.circleX,
                  destructive: true,
                  showChevron: false,
                  onTap: _busy ? null : _cancel,
                ),
              ],
            ),
          ],
        ],
      ],
    );
  }
}

class _JoinCodeSection extends StatelessWidget {
  const _JoinCodeSection({
    required this.status,
    required this.canRevoke,
    required this.busy,
    required this.onShare,
    required this.onRotate,
    required this.onRevoke,
  });

  final JoinCodeStatus? status;
  final bool canRevoke;
  final bool busy;
  final VoidCallback onShare;
  final VoidCallback onRotate;
  final VoidCallback onRevoke;

  @override
  Widget build(BuildContext context) {
    final active = status?.active ?? false;
    final made = status?.createdAt;
    return GroupedSection(
      header: 'Join code',
      footer:
          'Only approved students in this group can join with it. Make a new '
          'code if this one was shared outside the group; the old one stops '
          'working.',
      children: [
        ListRow(
          title: active ? 'Code active' : 'No working code',
          subtitle: active && made != null
              ? 'Made ${UkTime.dateTime(made)}'
              : 'Students can’t join until you make a code',
          leadingIcon: active ? LucideIcons.keyRound : LucideIcons.keySquare,
        ),
        if (active)
          ListRow(
            title: 'Share link and code',
            leadingIcon: LucideIcons.share2,
            onTap: busy ? null : onShare,
          ),
        ListRow(
          title: active ? 'Make a new code' : 'Make a code',
          leadingIcon: LucideIcons.refreshCw,
          onTap: busy ? null : onRotate,
        ),
        if (canRevoke && active)
          ListRow(
            title: 'Revoke code',
            leadingIcon: LucideIcons.ban,
            destructive: true,
            showChevron: false,
            onTap: busy ? null : onRevoke,
          ),
      ],
    );
  }
}

class _SettingRow extends StatelessWidget {
  const _SettingRow(this.title, this.on);

  final String title;
  final bool on;

  @override
  Widget build(BuildContext context) =>
      ListRow(title: title, value: on ? 'Yes' : 'No');
}
