import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/app_failure.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'admin_labels.dart';
import 'data/admin_notifications_api.dart';

/// Platform Settings (A5): class reminders, the default class size, the
/// attendance target and video. Each change is checked by the API and
/// recorded in the activity log.
class PlatformSettingsScreen extends ConsumerWidget {
  const PlatformSettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final settings = ref.watch(platformSettingsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Platform settings')),
      body: SafeArea(
        bottom: false,
        child: AsyncBody(
          value: settings,
          onRetry: () => ref.invalidate(platformSettingsProvider),
          // Keyed by what was saved, so the form restarts from it.
          builder: (context, value) => _SettingsForm(
            key: ValueKey(value.updated.values.map((u) => u.at).join()),
            settings: value,
          ),
        ),
      ),
    );
  }
}

/// Reminder choices offered, in minutes before the class.
const reminderChoices = [15, 30, 60, 120, 1440, 2880];

/// "15 minutes", "1 hour", "1 day", "2 days".
String reminderLabel(int minutes) {
  if (minutes % 1440 == 0) {
    final days = minutes ~/ 1440;
    return days == 1 ? '1 day' : '$days days';
  }
  if (minutes % 60 == 0) {
    final hours = minutes ~/ 60;
    return hours == 1 ? '1 hour' : '$hours hours';
  }
  return '$minutes minutes';
}

class _SettingsForm extends ConsumerStatefulWidget {
  const _SettingsForm({super.key, required this.settings});

  final PlatformSettings settings;

  @override
  ConsumerState<_SettingsForm> createState() => _SettingsFormState();
}

class _SettingsFormState extends ConsumerState<_SettingsForm> {
  late final Set<int> _reminders = {
    ...widget.settings.values.reminderOffsetsMinutes,
  };
  late final _capacity = TextEditingController(
    text: '${widget.settings.values.meetingCapacityDefault}',
  );
  late bool _hasTarget =
      widget.settings.values.attendanceThresholdPercent != null;
  late final _target = TextEditingController(
    text: '${widget.settings.values.attendanceThresholdPercent ?? 10}',
  );
  late final Map<RetentionSetting, TextEditingController> _retention = {
    for (final MapEntry(:key, :value)
        in widget.settings.values.retentionDays.entries)
      if (widget.settings.retentionLimits.containsKey(key))
        key: TextEditingController(text: '$value'),
  };
  late bool _video = widget.settings.values.videoEnabled;
  bool _saving = false;
  bool _tried = false;

  PlatformSettingsValues get _saved => widget.settings.values;

  @override
  void dispose() {
    _capacity.dispose();
    _target.dispose();
    for (final controller in _retention.values) {
      controller.dispose();
    }
    super.dispose();
  }

  int? _retentionValue(RetentionSetting key) =>
      int.tryParse(_retention[key]!.text.trim());

  String? _retentionError(RetentionSetting key) {
    final value = _retentionValue(key);
    final range = widget.settings.retentionLimits[key]!;
    if (value == null || value < range.min || value > range.max) {
      return 'Use a number of days from ${range.min} to ${range.max}.';
    }
    return null;
  }

  int? get _capacityValue => int.tryParse(_capacity.text.trim());
  int? get _targetValue => int.tryParse(_target.text.trim());

  String? get _capacityError {
    final value = _capacityValue;
    final max = widget.settings.maxCapacity;
    if (value == null || value < 1 || value > max) {
      return 'Use a number from 1 to $max.';
    }
    return null;
  }

  String? get _targetError {
    if (!_hasTarget) return null;
    final value = _targetValue;
    if (value == null || value < 1 || value > 100) {
      return 'Use a percentage from 1 to 100.';
    }
    return null;
  }

  /// Only what differs from the saved settings.
  Map<String, Object?> get _changes {
    final reminders = _reminders.toList()..sort((a, b) => b.compareTo(a));
    final savedReminders = [..._saved.reminderOffsetsMinutes]
      ..sort((a, b) => b.compareTo(a));
    final target = _hasTarget ? _targetValue : null;
    return {
      if (reminders.join(',') != savedReminders.join(','))
        'reminderOffsetsMinutes': reminders,
      if (_capacityValue != _saved.meetingCapacityDefault)
        'meetingCapacityDefault': _capacityValue,
      if (target != _saved.attendanceThresholdPercent)
        'attendanceThresholdPercent': target,
      if (_video != _saved.videoEnabled) 'videoEnabled': _video,
      for (final key in _retention.keys)
        if (_retentionValue(key) != _saved.retentionDays[key])
          key.wire: _retentionValue(key),
    };
  }

  void _toggleReminder(int minutes) {
    setState(() {
      if (!_reminders.remove(minutes)) _reminders.add(minutes);
    });
  }

  Future<void> _save() async {
    setState(() => _tried = true);
    if (_capacityError != null ||
        _targetError != null ||
        _retention.keys.any((key) => _retentionError(key) != null)) {
      return;
    }
    final changes = _changes;
    if (changes.isEmpty) return;
    setState(() => _saving = true);
    try {
      await ref.read(adminNotificationsApiProvider).updateSettings(changes);
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('Settings saved')));
      // Reloads the screen from what the API now holds.
      ref.invalidate(platformSettingsProvider);
    } on AppFailure catch (failure) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text("Couldn't save. ${failure.userMessage}")),
      );
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  /// "Changed by Priya Shah, Tue 8 Dec, 18:30", or null if never changed.
  String? _changedLine(String key) {
    final entry = widget.settings.updated[key];
    if (entry == null) return null;
    final by = entry.by?.displayName;
    return 'Changed ${by == null ? '' : 'by $by, '}${whenLabel(entry.at)}.';
  }

  String _footer(String text, String key) =>
      [text, ?_changedLine(key)].join(' ');

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final max = widget.settings.maxReminders;
    final full = _reminders.length >= max;
    final choices = {
      ...reminderChoices,
      ..._saved.reminderOffsetsMinutes,
    }.toList()..sort();
    final dirty = _changes.isNotEmpty;

    return ListView(
      padding: EdgeInsets.fromLTRB(
        AppSpace.pageInset,
        AppSpace.s4,
        AppSpace.pageInset,
        AppSpace.s8 + context.bottomInset,
      ),
      children: [
        GroupedSection(
          header: 'Class reminders',
          footer: _footer(
            _reminders.isEmpty
                ? 'No reminders: students and hosts won’t be reminded '
                      'before class.'
                : 'Choose up to $max. Students and the host get a push this '
                      'long before each scheduled class.',
            'reminderOffsetsMinutes',
          ),
          children: [
            for (final minutes in choices)
              ListRow(
                title: '${reminderLabel(minutes)} before',
                selected: _reminders.contains(minutes),
                showChevron: false,
                trailing: _reminders.contains(minutes)
                    ? Icon(
                        LucideIcons.check,
                        size: AppSize.iconMd,
                        color: colors.textPrimary,
                      )
                    : null,
                onTap: _saving || (full && !_reminders.contains(minutes))
                    ? null
                    : () => _toggleReminder(minutes),
              ),
          ],
        ),
        const SizedBox(height: AppSpace.sectionGap),
        AppTextField(
          label: 'Default class size',
          controller: _capacity,
          helper: _footer(
            'Students allowed in a class that doesn’t set its own limit.',
            'meetingCapacityDefault',
          ),
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          maxLength: 4,
          enabled: !_saving,
          error: _tried ? _capacityError : null,
          onChanged: (_) => setState(() {}),
        ),
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          header: 'Attendance',
          footer: _footer(
            'Students who stay for less of a class than this are marked absent '
                'from it. Classes already marked keep their results.',
            'attendanceThresholdPercent',
          ),
          children: [
            AppSwitchRow(
              title: 'Attendance target',
              leadingIcon: LucideIcons.target,
              value: _hasTarget,
              onChanged: _saving
                  ? null
                  : (on) => setState(() => _hasTarget = on),
            ),
          ],
        ),
        if (_hasTarget) ...[
          const SizedBox(height: AppSpace.s4),
          AppTextField(
            label: 'Target',
            controller: _target,
            hint: '10',
            helper: 'Percentage of each class, 1 to 100.',
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            maxLength: 3,
            enabled: !_saving,
            error: _tried ? _targetError : null,
            onChanged: (_) => setState(() {}),
          ),
        ],
        if (_retention.isNotEmpty) ...[
          const SizedBox(height: AppSpace.sectionGap),
          // On the form's text inset, like the field labels below it.
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpace.s4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Semantics(
                  header: true,
                  child: Text('Data retention', style: type.headline),
                ),
                const SizedBox(height: AppSpace.s1),
                Text(
                  'How long records are kept before the nightly clean-up '
                  'deletes them (UK GDPR). The privacy notice lists these '
                  'periods: tell people if you change them.',
                  style: type.footnote.copyWith(color: colors.textSecondary),
                ),
              ],
            ),
          ),
          for (final key in RetentionSetting.values)
            if (_retention[key] case final controller?) ...[
              const SizedBox(height: AppSpace.s4),
              AppTextField(
                label: '${key.label} (days)',
                controller: controller,
                helper: _footer(
                  '${key.helper} '
                  '${widget.settings.retentionLimits[key]!.min}–'
                  '${widget.settings.retentionLimits[key]!.max} days.',
                  key.wire,
                ),
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                maxLength: 4,
                enabled: !_saving,
                error: _tried ? _retentionError(key) : null,
                onChanged: (_) => setState(() {}),
              ),
            ],
        ],
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          header: 'Video classes',
          footer: _footer(
            widget.settings.videoAvailable
                ? 'While this is off, classes show their time and join code, '
                      'and nobody can go into a video class.'
                : 'Video isn’t set up on the school’s server yet. Until it '
                      'is, classes show their time and join code only.',
            'videoEnabled',
          ),
          children: [
            AppSwitchRow(
              title: 'In-app video',
              leadingIcon: LucideIcons.video,
              value: _video,
              // A server without video can still switch it off.
              onChanged: _saving || !(widget.settings.videoAvailable || _video)
                  ? null
                  : (value) => setState(() => _video = value),
            ),
          ],
        ),
        const SizedBox(height: AppSpace.sectionGap),
        AppButton(
          label: 'Save changes',
          expand: true,
          loading: _saving,
          onPressed: _saving || !dirty ? null : _save,
        ),
        if (!dirty) ...[
          const SizedBox(height: AppSpace.s2),
          Text(
            'No changes to save.',
            textAlign: TextAlign.center,
            style: type.footnote.copyWith(color: colors.textSecondary),
          ),
        ],
      ],
    );
  }
}
