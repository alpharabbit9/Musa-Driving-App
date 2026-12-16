import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:timezone/timezone.dart' as tz;

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_models.dart';
import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import 'data/meetings_api.dart';
import 'data/meetings_models.dart';
import 'meeting_widgets.dart';
import '../../core/utils/plural.dart';

/// The signed-in person's role, for building role-specific routes.
Role currentRole(WidgetRef ref) {
  final auth = ref.watch(authControllerProvider);
  return auth is SignedIn ? auth.me.primaryRole : Role.student;
}

enum _View { upcoming, past, calendar }

/// Classes: S2 My Meetings (students), I3 Meeting Management (instructors)
/// and A11 (admins, every class). Upcoming and past lists, plus a simple
/// week calendar. Times are always UK time.
class MeetingsScreen extends ConsumerStatefulWidget {
  const MeetingsScreen({super.key});

  @override
  ConsumerState<MeetingsScreen> createState() => _MeetingsScreenState();
}

class _MeetingsScreenState extends ConsumerState<MeetingsScreen> {
  _View _view = _View.upcoming;

  @override
  Widget build(BuildContext context) {
    final role = currentRole(ref);
    final teaches = role != Role.student;
    final version = ref.watch(dataVersionProvider);
    final api = ref.watch(meetingsApiProvider);

    final header = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (teaches)
          _CreateButtons(role: role)
        else
          AppButton.secondary(
            label: 'Join with a code',
            icon: LucideIcons.keyRound,
            expand: true,
            onPressed: () => context.push(Routes.joinByCode(role)),
          ),
        const SizedBox(height: AppSpace.s4),
        FilterChips<_View>(
          label: 'Show',
          selected: _view,
          onSelected: (view) => setState(() => _view = view),
          options: const [
            FilterOption(_View.upcoming, 'Upcoming'),
            FilterOption(_View.past, 'Past'),
            FilterOption(_View.calendar, 'Week'),
          ],
        ),
      ],
    );

    return Scaffold(
      appBar: AppBar(
        title: const Text('Classes'),
        actions: [
          // Hosts' two main buttons are for making classes.
          if (teaches)
            IconButton(
              tooltip: 'Join with a code',
              icon: const Icon(LucideIcons.keyRound, size: AppSize.iconMd),
              onPressed: () => context.push(Routes.joinByCode(role)),
            ),
          const SizedBox(width: AppSpace.s2),
        ],
      ),
      body: SafeArea(
        bottom: false,
        child: _view == _View.calendar
            ? _WeekView(header: header, role: role)
            : PagedListView<MeetingSummary>(
                reloadKey: (_view, version),
                fetch: (page) => api.meetings(
                  when: _view == _View.past
                      ? MeetingWhen.past
                      : MeetingWhen.upcoming,
                  page: page,
                ),
                itemKey: (meeting) => meeting.id,
                countLabel: (count) => countOf(count, 'class', 'classes'),
                endIcon: LucideIcons.calendar,
                header: header,
                empty: EmptyState(
                  icon: LucideIcons.calendarDays,
                  title: _view == _View.past
                      ? 'No past classes'
                      : 'No upcoming classes',
                  message: _view == _View.past
                      ? 'Finished and cancelled classes appear here.'
                      : teaches
                      ? 'Schedule a class for one of your groups.'
                      : 'When your instructor schedules a class, it appears '
                            'here.',
                ),
                itemBuilder: (context, meeting) => MeetingRow(
                  meeting: meeting,
                  onTap: () =>
                      context.push(Routes.classDetail(role, meeting.id)),
                ),
              ),
      ),
    );
  }
}

/// "Schedule a class" (main action) and "Start now" for hosts.
class _CreateButtons extends StatelessWidget {
  const _CreateButtons({required this.role});

  final Role role;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: AppButton(
            label: 'Schedule',
            icon: LucideIcons.calendarPlus,
            expand: true,
            onPressed: () => context.push(Routes.classNew(role)),
          ),
        ),
        const SizedBox(width: AppSpace.s3),
        Expanded(
          child: AppButton.secondary(
            label: 'Start now',
            icon: LucideIcons.radio,
            expand: true,
            onPressed: () => context.push(Routes.classNew(role, instant: true)),
          ),
        ),
      ],
    );
  }
}

/// Midnight in London on the day of [instant].
tz.TZDateTime londonDay(DateTime instant) {
  final local = UkTime.toLondon(instant);
  return tz.TZDateTime(UkTime.london, local.year, local.month, local.day);
}

/// [day] plus [days] calendar days, at midnight in London (GMT/BST safe).
tz.TZDateTime addDays(tz.TZDateTime day, int days) =>
    tz.TZDateTime(UkTime.london, day.year, day.month, day.day + days);

/// A Monday-to-Sunday strip; days with classes have a dot. Picking a day
/// lists its classes below.
class _WeekView extends ConsumerStatefulWidget {
  const _WeekView({required this.header, required this.role});

  final Widget header;
  final Role role;

  @override
  ConsumerState<_WeekView> createState() => _WeekViewState();
}

class _WeekViewState extends ConsumerState<_WeekView> {
  late tz.TZDateTime _selected = londonDay(DateTime.now());

  tz.TZDateTime get _weekStart => addDays(_selected, 1 - _selected.weekday);

  void _moveWeek(int weeks) =>
      setState(() => _selected = addDays(_selected, 7 * weeks));

  @override
  Widget build(BuildContext context) {
    final start = _weekStart;
    final end = addDays(start, 7);
    final week = ref.watch(meetingsInRangeProvider((from: start, to: end)));
    final colors = context.colors;
    final type = context.type;

    final list = week.value ?? const <MeetingSummary>[];
    bool sameDay(MeetingSummary m, tz.TZDateTime day) {
      final local = UkTime.toLondon(m.startsAt);
      return local.year == day.year &&
          local.month == day.month &&
          local.day == day.day;
    }

    final today = list.where((m) => sameDay(m, _selected)).toList();
    final dayTitle = DateFormat('EEEE d MMMM', UkTime.locale).format(_selected);

    return RefreshIndicator(
      onRefresh: () =>
          ref.refresh(meetingsInRangeProvider((from: start, to: end)).future),
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(
          AppSpace.pageInset,
          AppSpace.s4,
          AppSpace.pageInset,
          AppSpace.s8 + context.bottomInset,
        ),
        children: [
          widget.header,
          const SizedBox(height: AppSpace.s4),
          Row(
            children: [
              IconButton(
                tooltip: 'Previous week',
                icon: const Icon(LucideIcons.chevronLeft, size: AppSize.iconMd),
                onPressed: () => _moveWeek(-1),
              ),
              Expanded(
                child: Text(
                  DateFormat('MMMM yyyy', UkTime.locale).format(start),
                  textAlign: TextAlign.center,
                  style: type.headline,
                ),
              ),
              IconButton(
                tooltip: 'Next week',
                icon: const Icon(
                  LucideIcons.chevronRight,
                  size: AppSize.iconMd,
                ),
                onPressed: () => _moveWeek(1),
              ),
            ],
          ),
          const SizedBox(height: AppSpace.s2),
          Row(
            children: [
              for (var i = 0; i < 7; i++)
                Expanded(
                  child: _DayCell(
                    day: addDays(start, i),
                    selected: addDays(start, i) == _selected,
                    count: list
                        .where((m) => sameDay(m, addDays(start, i)))
                        .length,
                    onTap: () => setState(() => _selected = addDays(start, i)),
                  ),
                ),
            ],
          ),
          const SizedBox(height: AppSpace.sectionGap),
          GroupedSection(
            header: dayTitle,
            footer:
                'Times are UK time (${UkTime.zoneAbbreviation(_selected)}).',
            children: [
              if (week.hasError && !week.hasValue)
                ListRow(
                  title: 'Couldn’t load classes',
                  subtitle: 'Tap to try again',
                  leadingIcon: LucideIcons.triangleAlert,
                  leadingColor: colors.danger,
                  onTap: () => ref.invalidate(
                    meetingsInRangeProvider((from: start, to: end)),
                  ),
                )
              else if (!week.hasValue)
                const ListRow(
                  title: 'Loading classes',
                  leadingIcon: LucideIcons.calendarDays,
                )
              else if (today.isEmpty)
                const ListRow(
                  title: 'No classes this day',
                  leadingIcon: LucideIcons.calendarDays,
                )
              else
                for (final meeting in today)
                  MeetingRow(
                    key: ValueKey(meeting.id),
                    meeting: meeting,
                    showDate: false,
                    onTap: () => context.push(
                      Routes.classDetail(widget.role, meeting.id),
                    ),
                  ),
            ],
          ),
        ],
      ),
    );
  }
}

class _DayCell extends StatelessWidget {
  const _DayCell({
    required this.day,
    required this.selected,
    required this.count,
    required this.onTap,
  });

  final tz.TZDateTime day;
  final bool selected;
  final int count;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final today = day == londonDay(DateTime.now());
    final foreground = selected ? colors.onPrimary : colors.textPrimary;
    final label =
        '${DateFormat('EEEE d MMMM', UkTime.locale).format(day)}'
        '${today ? ', today' : ''}, '
        '${count == 0
            ? 'no classes'
            : count == 1
            ? '1 class'
            : '$count classes'}';

    final radius = BorderRadius.circular(AppRadius.md);

    // Same press treatment as FilterChips: no ripple, a light overlay. The
    // Semantics node carries the tap, since excludeSemantics drops the
    // InkWell's own action.
    return Semantics(
      button: true,
      selected: selected,
      inMutuallyExclusiveGroup: true,
      label: label,
      onTap: onTap,
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 2),
        child: FocusRing(
          borderRadius: radius,
          builder: (context, onFocusChange) => Material(
            color: selected ? colors.primary : colors.surface,
            borderRadius: radius,
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: onTap,
              onFocusChange: onFocusChange,
              splashFactory: NoSplash.splashFactory,
              overlayColor: WidgetStateProperty.resolveWith(
                (states) => states.contains(WidgetState.pressed)
                    ? colors.textPrimary.withValues(alpha: 0.06)
                    : Colors.transparent,
              ),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 72),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      DateFormat('EEE', UkTime.locale).format(day),
                      style: type.caption.copyWith(
                        color: selected
                            ? colors.onPrimary
                            : colors.textSecondary,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${day.day}',
                      style: (today ? type.bodyStrong : type.body).copyWith(
                        color: foreground,
                      ),
                    ),
                    const SizedBox(height: AppSpace.s1),
                    Container(
                      width: 6,
                      height: 6,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: count == 0 ? Colors.transparent : foreground,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
