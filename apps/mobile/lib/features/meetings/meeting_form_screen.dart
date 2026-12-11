import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:timezone/timezone.dart' as tz;

import '../../core/auth/auth_models.dart';
import '../../core/network/app_failure.dart';
import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import '../courses/data/courses_api.dart';
import '../courses/data/courses_models.dart';
import 'data/meetings_api.dart';
import 'data/meetings_models.dart';
import 'meeting_widgets.dart';
import 'meetings_screen.dart';

/// The groups a host can make classes for: an instructor's own groups, or
/// every active group for an admin.
final meetingGroupChoicesProvider = FutureProvider.autoDispose
    .family<List<GroupSummary>, Role>((ref, role) async {
      ref.watch(dataVersionProvider);
      final api = ref.watch(coursesApiProvider);
      if (role != Role.admin) return api.teachingGroups();
      final groups = <GroupSummary>[];
      for (var page = 1; page <= 10; page++) {
        final result = await api.groups(page: page);
        groups.addAll(result.items);
        if (!result.hasMore) break;
      }
      return groups;
    });

/// Same limits as the API.
const _titleMin = 2;
const _titleMax = 160;
const _descriptionMax = 4000;
const _durations = [30, 45, 60, 90, 120, 180];

/// I4 Create Instant Meeting and I5 Schedule Meeting (create and edit), for
/// instructors and admins. Times are picked as UK clock times and sent that
/// way, so the API applies GMT or BST for the chosen day.
class MeetingFormScreen extends ConsumerWidget {
  const MeetingFormScreen.create({
    super.key,
    required this.instant,
    this.groupId,
  }) : meetingId = null;

  const MeetingFormScreen.edit({super.key, required this.meetingId})
    : instant = false,
      groupId = null;

  final bool instant;
  final String? groupId;
  final String? meetingId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final id = meetingId;
    if (id == null) {
      return _Form(instant: instant, initialGroupId: groupId);
    }
    final detail = ref.watch(meetingProvider(id));
    return detail.hasValue
        ? _Form(instant: false, existing: detail.requireValue)
        : Scaffold(
            appBar: AppBar(title: const Text('Edit class')),
            body: AsyncBody(
              value: detail,
              onRetry: () => ref.invalidate(meetingProvider(id)),
              builder: (context, _) => const SizedBox.shrink(),
            ),
          );
  }
}

class _Form extends ConsumerStatefulWidget {
  const _Form({required this.instant, this.initialGroupId, this.existing});

  final bool instant;
  final String? initialGroupId;
  final MeetingDetail? existing;

  @override
  ConsumerState<_Form> createState() => _FormState();
}

class _FormState extends ConsumerState<_Form> {
  late final MeetingSummary? _before = widget.existing?.meeting;
  late final _title = TextEditingController(text: _before?.title ?? '');
  late final _description = TextEditingController(
    text: widget.existing?.description ?? '',
  );

  String? _groupId;
  String? _groupLabel;
  late DateTime _date;
  late TimeOfDay _time;
  late int _duration;
  late bool _mic;
  late bool _camera;
  late bool _screen;

  String? _groupError;
  String? _titleError;
  String? _whenError;
  String? _formError;
  bool _saving = false;

  bool get _editing => widget.existing != null;
  bool get _live => _before?.status == MeetingStatus.live;

  @override
  void initState() {
    super.initState();
    final existing = widget.existing;
    if (existing != null) {
      final start = UkTime.toLondon(existing.meeting.startsAt);
      _date = DateTime(start.year, start.month, start.day);
      _time = TimeOfDay(hour: start.hour, minute: start.minute);
      _duration = existing.meeting.durationMinutes;
      _mic = existing.settings.allowStudentMic;
      _camera = existing.settings.allowStudentCamera;
      _screen = existing.settings.allowStudentScreenShare;
      _groupId = existing.meeting.groupId;
      _groupLabel = existing.meeting.groupName;
    } else {
      // The next whole hour, UK time.
      final next = UkTime.toLondon(
        DateTime.now().add(const Duration(hours: 1)),
      );
      _date = DateTime(next.year, next.month, next.day);
      _time = TimeOfDay(hour: next.hour, minute: 0);
      _duration = 60;
      _mic = true;
      _camera = false;
      _screen = false;
      _groupId = widget.initialGroupId;
    }
  }

  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    super.dispose();
  }

  String get _startsAtLocal {
    String two(int n) => n.toString().padLeft(2, '0');
    return '${_date.year}-${two(_date.month)}-${two(_date.day)}'
        'T${two(_time.hour)}:${two(_time.minute)}';
  }

  tz.TZDateTime get _start => tz.TZDateTime(
    UkTime.london,
    _date.year,
    _date.month,
    _date.day,
    _time.hour,
    _time.minute,
  );

  Future<void> _pickGroup() async {
    final role = currentRole(ref);
    final picked = await showModalBottomSheet<GroupSummary>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => _GroupSheet(role: role, selectedId: _groupId),
    );
    if (picked == null || !mounted) return;
    setState(() {
      _groupId = picked.id;
      _groupLabel = picked.name;
      _groupError = null;
    });
  }

  Future<void> _pickDate() async {
    final today = UkTime.toLondon(DateTime.now());
    final first = DateTime(today.year, today.month, today.day);
    final picked = await showDatePicker(
      context: context,
      initialDate: _date.isBefore(first) ? first : _date,
      firstDate: first,
      lastDate: first.add(const Duration(days: 365)),
      helpText: 'Class date',
      locale: const Locale('en', 'GB'),
    );
    if (picked != null && mounted) {
      setState(() {
        _date = picked;
        _whenError = null;
      });
    }
  }

  Future<void> _pickTime() async {
    final picked = await showTimePicker(
      context: context,
      initialTime: _time,
      helpText: 'Start time (UK)',
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(alwaysUse24HourFormat: true),
        child: child!,
      ),
    );
    if (picked != null && mounted) {
      setState(() {
        _time = picked;
        _whenError = null;
      });
    }
  }

  bool _validate() {
    final title = _title.text.trim();
    final scheduling = !widget.instant && !_live;
    setState(() {
      _groupError = _groupId == null ? 'Choose a group.' : null;
      _titleError = title.length < _titleMin
          ? 'Use $_titleMin characters or more.'
          : null;
      _whenError = scheduling && !_start.isAfter(DateTime.now())
          ? 'Choose a start time in the future.'
          : null;
      _formError = null;
    });
    return _groupError == null && _titleError == null && _whenError == null;
  }

  Future<void> _save() async {
    if (_saving || !_validate()) return;
    final role = currentRole(ref);
    final api = ref.read(meetingsApiProvider);
    final title = _title.text.trim().replaceAll(RegExp(r'\s+'), ' ');
    final description = _description.text.trim();
    setState(() => _saving = true);
    try {
      final before = _before;
      if (before != null) {
        final existing = widget.existing!;
        final changes = <String, Object?>{
          if (title != before.title) 'title': title,
          if (description != (existing.description ?? ''))
            'description': description,
          if (!_live && !_start.isAtSameMomentAs(before.startsAt))
            'startsAtLocal': _startsAtLocal,
          if (_duration != before.durationMinutes) 'durationMinutes': _duration,
          if (_mic != existing.settings.allowStudentMic)
            'allowStudentMic': _mic,
          if (_camera != existing.settings.allowStudentCamera)
            'allowStudentCamera': _camera,
          if (_screen != existing.settings.allowStudentScreenShare)
            'allowStudentScreenShare': _screen,
        };
        if (changes.isNotEmpty) await api.update(before.id, changes);
        ref.read(dataVersionProvider.notifier).bump();
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              changes.isEmpty ? 'Nothing changed' : 'Class updated',
            ),
          ),
        );
        context.pop();
        return;
      }

      final created = await api.create(
        MeetingDraft(
          groupId: _groupId!,
          title: title,
          description: description.isEmpty ? null : description,
          type: widget.instant ? MeetingType.instant : MeetingType.scheduled,
          startsAtLocal: widget.instant ? null : _startsAtLocal,
          durationMinutes: _duration,
          allowStudentMic: _mic,
          allowStudentCamera: _camera,
          allowStudentScreenShare: _screen,
        ),
      );
      ref.read(dataVersionProvider.notifier).bump();
      if (!mounted) return;
      await showJoinCodeSheet(
        context,
        code: created.joinCode,
        meeting: created.detail.meeting,
        heading: widget.instant ? 'Class started' : 'Class scheduled',
      );
      if (!mounted) return;
      context.pushReplacement(
        Routes.classDetail(role, created.detail.meeting.id),
      );
    } on ApiFailure catch (failure) {
      if (mounted) _showApiErrors(failure);
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _formError = failure.userMessage);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  /// Puts each field error next to its field (the form keeps its values).
  void _showApiErrors(ApiFailure failure) {
    final details = failure.details;
    var placed = false;
    setState(() {
      if (details is List) {
        for (final item in details) {
          if (item is! Map) continue;
          final message = item['message'] as String? ?? failure.message;
          switch (item['path']) {
            case 'title':
              _titleError = message;
              placed = true;
            case 'startsAtLocal' || 'durationMinutes':
              _whenError = message;
              placed = true;
            case 'groupId':
              _groupError = message;
              placed = true;
          }
        }
      }
      if (!placed) _formError = failure.userMessage;
    });
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final scheduling = !widget.instant;
    final durations = {..._durations, _duration}.toList()..sort();
    final end = _start.add(Duration(minutes: _duration));
    // A group passed in from a group screen: show its name once loaded.
    final groupId = _groupId;
    var groupLabel = _groupLabel;
    if (groupLabel == null && groupId != null) {
      final choices = ref.watch(meetingGroupChoicesProvider(currentRole(ref)));
      for (final group in choices.value ?? const <GroupSummary>[]) {
        if (group.id == groupId) groupLabel = group.name;
      }
    }
    final heading = _editing
        ? 'Edit class'
        : widget.instant
        ? 'Start a class now'
        : 'Schedule a class';
    final saveLabel = _editing
        ? 'Save changes'
        : widget.instant
        ? 'Start class'
        : 'Schedule class';

    return Scaffold(
      appBar: AppBar(title: Text(heading)),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(AppSpace.pageInset),
          children: [
            GroupedSection(
              header: 'Group',
              footer: _groupError,
              children: [
                ListRow(
                  title:
                      groupLabel ??
                      (groupId == null ? 'Choose a group' : 'Loading group'),
                  leadingIcon: LucideIcons.usersRound,
                  leadingColor: _groupError == null ? null : colors.danger,
                  onTap: _editing ? null : _pickGroup,
                  showChevron: !_editing,
                ),
              ],
            ),
            const SizedBox(height: AppSpace.sectionGap),
            AppTextField(
              label: 'Title',
              controller: _title,
              hint: 'For example: Road signs and markings',
              error: _titleError,
              maxLength: _titleMax,
              autofocus: !_editing,
              textInputAction: TextInputAction.next,
              onChanged: (_) {
                if (_titleError != null) setState(() => _titleError = null);
              },
            ),
            const SizedBox(height: AppSpace.s5),
            AppTextField(
              label: 'Description (optional)',
              controller: _description,
              helper: 'Shown to students in the group.',
              maxLength: _descriptionMax,
              keyboardType: TextInputType.multiline,
              textInputAction: TextInputAction.newline,
            ),
            const SizedBox(height: AppSpace.sectionGap),
            GroupedSection(
              header: 'When',
              footer:
                  _whenError ??
                  (scheduling && !_live
                      ? 'UK time (${UkTime.zoneAbbreviation(_start)}). Ends at '
                            '${DateFormat('HH:mm').format(end)}.'
                      : _live
                      ? 'The class is live, so only its length can change.'
                      : 'Starts as soon as you tap Start class.'),
              children: [
                if (scheduling) ...[
                  ListRow(
                    title: 'Date',
                    value: DateFormat(
                      'EEE d MMM yyyy',
                      UkTime.locale,
                    ).format(_date),
                    leadingIcon: LucideIcons.calendarDays,
                    leadingColor: _whenError == null ? null : colors.danger,
                    showChevron: !_live,
                    onTap: _live ? null : _pickDate,
                  ),
                  ListRow(
                    title: 'Start time',
                    value:
                        '${_time.hour.toString().padLeft(2, '0')}:'
                        '${_time.minute.toString().padLeft(2, '0')}',
                    leadingIcon: LucideIcons.clock,
                    leadingColor: _whenError == null ? null : colors.danger,
                    showChevron: !_live,
                    onTap: _live ? null : _pickTime,
                  ),
                ],
              ],
            ),
            const SizedBox(height: AppSpace.s3),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.s1),
              child: Text('Length', style: type.subheadline),
            ),
            const SizedBox(height: AppSpace.s1),
            FilterChips<int>(
              label: 'Length',
              selected: _duration,
              onSelected: (minutes) => setState(() => _duration = minutes),
              options: [
                for (final minutes in durations)
                  FilterOption(minutes, durationLabel(minutes)),
              ],
            ),
            const SizedBox(height: AppSpace.sectionGap),
            GroupedSection(
              header: 'Students can',
              footer: 'Applies when video classes arrive.',
              children: [
                AppSwitchRow(
                  title: 'Use their microphone',
                  leadingIcon: LucideIcons.mic,
                  value: _mic,
                  onChanged: (value) => setState(() => _mic = value),
                ),
                AppSwitchRow(
                  title: 'Turn on their camera',
                  leadingIcon: LucideIcons.video,
                  value: _camera,
                  onChanged: (value) => setState(() => _camera = value),
                ),
                AppSwitchRow(
                  title: 'Share their screen',
                  leadingIcon: LucideIcons.monitorUp,
                  value: _screen,
                  onChanged: (value) => setState(() => _screen = value),
                ),
              ],
            ),
            if (_formError != null) ...[
              const SizedBox(height: AppSpace.s5),
              Semantics(
                liveRegion: true,
                child: Text(
                  _formError!,
                  style: type.callout.copyWith(color: colors.dangerText),
                ),
              ),
            ],
            const SizedBox(height: AppSpace.s6),
            AppButton(
              label: saveLabel,
              expand: true,
              loading: _saving,
              onPressed: _save,
            ),
          ],
        ),
      ),
    );
  }
}

/// Picks one of the groups the host can make classes for.
class _GroupSheet extends ConsumerWidget {
  const _GroupSheet({required this.role, required this.selectedId});

  final Role role;
  final String? selectedId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final groups = ref.watch(meetingGroupChoicesProvider(role));
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.75,
        ),
        child: AsyncBody(
          value: groups,
          onRetry: () => ref.invalidate(meetingGroupChoicesProvider(role)),
          builder: (context, list) => ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(
              AppSpace.pageInset,
              0,
              AppSpace.pageInset,
              AppSpace.s6,
            ),
            children: [
              Semantics(
                header: true,
                child: Text('Choose a group', style: context.type.title),
              ),
              const SizedBox(height: AppSpace.s4),
              GroupedSection(
                footer: list.isEmpty
                    ? 'You don’t teach any groups yet. An admin assigns them.'
                    : null,
                children: [
                  for (final group in list)
                    ListRow(
                      key: ValueKey('pick-${group.id}'),
                      title: group.name,
                      subtitle: group.course.name,
                      leadingIcon: LucideIcons.usersRound,
                      selected: group.id == selectedId,
                      trailing: group.id == selectedId
                          ? const Icon(LucideIcons.check, size: AppSize.iconMd)
                          : null,
                      onTap: () => Navigator.of(context).pop(group),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
