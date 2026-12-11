import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/app_failure.dart';
import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../courses/data/courses_models.dart';
import 'admin_labels.dart';
import 'data/admin_notifications_api.dart';

/// Notifications Management (A7): how pushes are doing this week, and the
/// announcements sent to everyone, a role or one group, newest first.
class AnnouncementsScreen extends ConsumerWidget {
  const AnnouncementsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final version = ref.watch(dataVersionProvider);
    final api = ref.watch(adminNotificationsApiProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Announcements')),
      body: SafeArea(
        child: PagedListView<Announcement>(
          reloadKey: version,
          fetch: (page) => api.announcements(page: page),
          itemKey: (announcement) => announcement.id,
          header: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const _SummaryCard(),
              const SizedBox(height: AppSpace.s4),
              AppButton(
                label: 'New announcement',
                icon: LucideIcons.megaphone,
                expand: true,
                onPressed: () => context.push(Routes.adminAnnouncementNew),
              ),
            ],
          ),
          footer: 'Times are UK time.',
          empty: const EmptyState(
            icon: LucideIcons.megaphone,
            title: 'No announcements yet',
            message:
                'Send news to everyone, all students, all instructors or one '
                'group. It appears in their Notifications and as a push.',
          ),
          itemBuilder: (context, announcement) => ListRow(
            title: announcement.title,
            subtitle:
                '${announcement.audienceLabel} · '
                '${whenLabel(announcement.createdAt)}',
            value: announcement.sending
                ? 'Sending…'
                : readLabel(announcement.stats),
            onTap: () =>
                context.push(Routes.adminAnnouncement(announcement.id)),
          ),
        ),
      ),
    );
  }
}

/// "12 of 30 read", or "No one" when there was no one to send to.
String readLabel(DeliveryStats stats) => stats.recipients == 0
    ? 'No one'
    : '${stats.read} of ${stats.recipients} read';

/// The last 7 days of notifications and pushes (Design.md §11.2 summary).
class _SummaryCard extends ConsumerWidget {
  const _SummaryCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final summary = ref.watch(notificationsSummaryProvider);
    final colors = context.colors;
    final type = context.type;

    return AppCard(
      child: summary.when(
        loading: () => const SizedBox(
          height: 96,
          child: LoadingState(label: 'Loading push status'),
        ),
        error: (error, _) => ListRow(
          title: 'Couldn’t load push status',
          leadingIcon: LucideIcons.triangleAlert,
          onTap: () => ref.invalidate(notificationsSummaryProvider),
          value: 'Retry',
        ),
        data: (data) {
          final (tone, status) = switch (data.pushProvider) {
            'fcm' => (StatusTone.success, 'Push on'),
            'log' => (StatusTone.info, 'Push: test mode'),
            _ => (StatusTone.warning, 'Push not set up'),
          };
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Semantics(
                      header: true,
                      child: Text('Last 7 days', style: type.headline),
                    ),
                  ),
                  StatusPill(label: status, tone: tone),
                ],
              ),
              const SizedBox(height: AppSpace.s3),
              Wrap(
                spacing: AppSpace.s6,
                runSpacing: AppSpace.s3,
                children: [
                  _Figure('Notifications', data.notifications),
                  _Figure('Pushes sent', data.pushSent),
                  _Figure('Failed', data.pushFailed),
                  _Figure('Phones', data.activeDevices),
                ],
              ),
              if (!data.pushConfigured) ...[
                const SizedBox(height: AppSpace.s3),
                Text(
                  data.pushProvider == 'log'
                      ? 'Pushes are written to the server log instead of '
                            'being sent. Notifications still appear in the app.'
                      : 'Pushes aren’t being sent. Notifications still appear '
                            'in the app.',
                  style: type.footnote.copyWith(color: colors.textSecondary),
                ),
              ],
            ],
          );
        },
      ),
    );
  }
}

class _Figure extends StatelessWidget {
  const _Figure(this.label, this.value);

  final String label;
  final int value;

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    return Semantics(
      label: '$label: $value',
      excludeSemantics: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text('$value', style: type.title),
          Text(
            label,
            style: type.footnote.copyWith(color: context.colors.textSecondary),
          ),
        ],
      ),
    );
  }
}

/// A new announcement: title, message and who gets it. Sent at once.
class NewAnnouncementScreen extends ConsumerStatefulWidget {
  const NewAnnouncementScreen({super.key});

  @override
  ConsumerState<NewAnnouncementScreen> createState() =>
      _NewAnnouncementScreenState();
}

class _NewAnnouncementScreenState extends ConsumerState<NewAnnouncementScreen> {
  static const _titleMax = 120;
  static const _bodyMax = 1000;

  final _title = TextEditingController();
  final _body = TextEditingController();
  AnnouncementAudience _audience = AnnouncementAudience.everyone;
  GroupSummary? _group;
  bool _sending = false;
  bool _tried = false;

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    super.dispose();
  }

  String? get _titleError => !_tried
      ? null
      : _title.text.trim().isEmpty
      ? 'Add a title.'
      : null;

  String? get _bodyError => !_tried
      ? null
      : _body.text.trim().isEmpty
      ? 'Write the message.'
      : null;

  String? get _groupError =>
      _tried && _audience == AnnouncementAudience.group && _group == null
      ? 'Choose a group.'
      : null;

  Future<void> _pickGroup() async {
    final group = await context.push<GroupSummary>(Routes.adminPickGroup);
    if (group != null && mounted) setState(() => _group = group);
  }

  String get _audienceSentence => switch (_audience) {
    AnnouncementAudience.everyone => 'everyone on the platform',
    AnnouncementAudience.students => 'all students',
    AnnouncementAudience.instructors => 'all instructors',
    AnnouncementAudience.group =>
      'the students and instructors in ${_group?.name ?? 'the group'}',
  };

  Future<void> _send() async {
    setState(() => _tried = true);
    if (_titleError != null || _bodyError != null || _groupError != null) {
      return;
    }
    final confirmed = await showConfirmDialog(
      context,
      title: 'Send announcement?',
      message:
          'It goes to $_audienceSentence straight away, in the app and as a '
          'push. It can’t be unsent.',
      confirmLabel: 'Send',
    );
    if (!confirmed || !mounted) return;
    setState(() => _sending = true);
    try {
      final sent = await ref
          .read(adminNotificationsApiProvider)
          .sendAnnouncement(
            title: _title.text.trim(),
            body: _body.text.trim(),
            audience: _audience,
            groupId: _audience == AnnouncementAudience.group
                ? _group?.id
                : null,
          );
      if (!mounted) return;
      ref.read(dataVersionProvider.notifier).bump();
      context.pushReplacement(Routes.adminAnnouncement(sent.id));
    } on AppFailure catch (failure) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text("Couldn't send it. ${failure.userMessage}")),
      );
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final groupError = _groupError;

    return Scaffold(
      appBar: AppBar(title: const Text('New announcement')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(
            AppSpace.pageInset,
            AppSpace.s4,
            AppSpace.pageInset,
            AppSpace.s8,
          ),
          children: [
            FilterChips<AnnouncementAudience>(
              label: 'Send to',
              selected: _audience,
              onSelected: (audience) => setState(() => _audience = audience),
              options: [
                for (final audience in AnnouncementAudience.values)
                  FilterOption(audience, audience.label),
              ],
            ),
            if (_audience == AnnouncementAudience.group) ...[
              const SizedBox(height: AppSpace.s4),
              GroupedSection(
                children: [
                  ListRow(
                    title: _group?.name ?? 'Choose a group',
                    subtitle: _group == null
                        ? null
                        : '${_group!.course.name} · '
                              '${_group!.studentCount} students',
                    leadingIcon: LucideIcons.usersRound,
                    leadingColor: groupError == null ? null : colors.dangerText,
                    onTap: _sending ? null : _pickGroup,
                  ),
                ],
              ),
              if (groupError != null)
                Padding(
                  padding: const EdgeInsets.only(top: AppSpace.s2),
                  child: Text(
                    groupError,
                    style: type.footnote.copyWith(color: colors.dangerText),
                  ),
                ),
            ],
            const SizedBox(height: AppSpace.sectionGap),
            AppTextField(
              label: 'Title',
              controller: _title,
              hint: 'e.g. Office closed on Friday',
              maxLength: _titleMax,
              enabled: !_sending,
              textInputAction: TextInputAction.next,
              error: _titleError,
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: AppSpace.s4),
            AppTextField(
              label: 'Message',
              controller: _body,
              helper: '${_body.text.length} of $_bodyMax characters',
              maxLength: _bodyMax,
              minLines: 4,
              maxLines: 10,
              keyboardType: TextInputType.multiline,
              textInputAction: TextInputAction.newline,
              enabled: !_sending,
              error: _bodyError,
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: AppSpace.s3),
            Text(
              'Don’t include phone numbers, join codes or anything private: '
              'the title and the start of the message show on lock screens.',
              style: type.footnote.copyWith(color: colors.textSecondary),
            ),
            const SizedBox(height: AppSpace.sectionGap),
            AppButton(
              label: 'Send announcement',
              icon: LucideIcons.send,
              expand: true,
              loading: _sending,
              onPressed: _sending ? null : _send,
            ),
          ],
        ),
      ),
    );
  }
}

/// One announcement and how its delivery is going.
class AnnouncementDetailScreen extends ConsumerWidget {
  const AnnouncementDetailScreen({super.key, required this.announcementId});

  final String announcementId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final announcement = ref.watch(announcementProvider(announcementId));
    final type = context.type;
    final colors = context.colors;

    return Scaffold(
      appBar: AppBar(title: const Text('Announcement')),
      body: SafeArea(
        child: AsyncBody(
          value: announcement,
          onRetry: () => ref.invalidate(announcementProvider(announcementId)),
          builder: (context, item) {
            final stats = item.stats;
            return RefreshIndicator(
              onRefresh: () =>
                  ref.refresh(announcementProvider(announcementId).future),
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(
                  AppSpace.pageInset,
                  AppSpace.s4,
                  AppSpace.pageInset,
                  AppSpace.s8,
                ),
                children: [
                  Semantics(
                    header: true,
                    child: Text(item.title, style: type.title),
                  ),
                  const SizedBox(height: AppSpace.s2),
                  Text(
                    '${item.audienceLabel} · ${whenLabel(item.createdAt)} · '
                    'by ${item.createdBy.displayName}',
                    style: type.subheadline.copyWith(
                      color: colors.textSecondary,
                    ),
                  ),
                  const SizedBox(height: AppSpace.s4),
                  AppCard(child: SelectableText(item.body, style: type.body)),
                  const SizedBox(height: AppSpace.sectionGap),
                  GroupedSection(
                    header: 'Delivery',
                    footer: item.sending
                        ? 'Sending now. Pull down to refresh.'
                        : '“No push” means the person turned these off or '
                              'has no phone signed in. They still see it in '
                              'the app.',
                    children: [
                      if (item.sending)
                        const ListRow(
                          title: 'Status',
                          trailing: StatusPill(
                            label: 'Sending',
                            tone: StatusTone.info,
                          ),
                        ),
                      ListRow(
                        title: 'Recipients',
                        value: '${stats.recipients}',
                      ),
                      ListRow(title: 'Read', value: '${stats.read}'),
                      ListRow(title: 'Pushed', value: '${stats.pushed}'),
                      if (stats.pending > 0)
                        ListRow(title: 'Waiting', value: '${stats.pending}'),
                      ListRow(title: 'Push failed', value: '${stats.failed}'),
                      ListRow(title: 'No push', value: '${stats.noPush}'),
                    ],
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}
