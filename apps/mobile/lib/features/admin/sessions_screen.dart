import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/network/data_version.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../auth/phone_number.dart';
import 'admin_actions.dart';
import 'admin_labels.dart';
import 'data/admin_api.dart';
import 'data/admin_models.dart';
import '../../core/utils/plural.dart';

/// Device & Session Management (A8). Platform-wide by default, or one
/// person's history when [userId] is set. This is how admins help someone
/// who sees "Already signed in elsewhere" (plan.md D4).
class SessionsScreen extends ConsumerStatefulWidget {
  const SessionsScreen({super.key, this.userId, this.userName});

  final String? userId;
  final String? userName;

  @override
  ConsumerState<SessionsScreen> createState() => _SessionsScreenState();
}

class _SessionsScreenState extends ConsumerState<SessionsScreen> {
  SessionFilter _filter = SessionFilter.active;

  bool get _forPerson => widget.userId != null;

  Future<void> _open(AdminSession session) async {
    final auth = ref.read(authControllerProvider);
    final mine = auth is SignedIn && auth.me.userId == session.userId;
    final revoke = await showModalBottomSheet<bool>(
      context: context,
      // Above the floating tab bar, not under it.
      useRootNavigator: true,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => _SessionSheet(session: session, mine: mine),
    );
    if (revoke != true || !mounted) return;
    final ok = await showConfirmDialog(
      context,
      title: 'Sign out this device?',
      message:
          '${session.userDisplayName} is signed out of '
          '${session.device?.label ?? 'this device'}. They can sign in '
          'again with a code.',
      confirmLabel: 'Sign out device',
      destructive: true,
    );
    if (!ok || !mounted) return;
    await runServerAction(
      context,
      ref,
      action: () => ref.read(adminApiProvider).revokeSession(session.id),
      success: (_) => 'Device signed out',
    );
  }

  @override
  Widget build(BuildContext context) {
    final version = ref.watch(dataVersionProvider);
    final api = ref.watch(adminApiProvider);
    final userId = widget.userId;

    return Scaffold(
      appBar: AppBar(
        title: Text(_forPerson ? 'Session history' : 'Devices and sessions'),
      ),
      body: SafeArea(
        bottom: false,
        child: PagedListView<AdminSession>(
          reloadKey: (_filter, version),
          fetch: (page) => userId != null
              ? api.userSessions(userId, page: page)
              : api.sessions(filter: _filter, page: page),
          itemKey: (session) => session.id,
          countLabel: (count) => countOf(count, 'device'),
          endIcon: LucideIcons.smartphone,
          header: _forPerson
              ? Text(widget.userName ?? '', style: context.type.headline)
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      'Students can be signed in on one device. Instructors '
                      'and admins can use the app and the website together. '
                      'If someone lost their phone or sees “Already signed in '
                      'elsewhere”, sign out the old device here.',
                      style: context.type.subheadline.copyWith(
                        color: context.colors.textSecondary,
                      ),
                    ),
                    const SizedBox(height: AppSpace.s3),
                    FilterChips<SessionFilter>(
                      label: 'Show',
                      selected: _filter,
                      onSelected: (filter) => setState(() => _filter = filter),
                      options: const [
                        FilterOption(SessionFilter.active, 'Signed in now'),
                        FilterOption(SessionFilter.all, 'All sessions'),
                      ],
                    ),
                  ],
                ),
          empty: EmptyState(
            icon: LucideIcons.smartphone,
            title: _forPerson || _filter == SessionFilter.all
                ? 'No sessions yet'
                : 'No one is signed in',
          ),
          itemBuilder: (context, session) => ListRow(
            title: _forPerson
                ? session.device?.label ?? 'Unknown device'
                : session.userDisplayName,
            subtitle: _forPerson
                ? 'Signed in ${whenLabel(session.createdAt)}'
                : '${session.device?.label ?? 'Unknown device'}\n'
                      'Signed in ${whenLabel(session.createdAt)}',
            trailing: StatusPill(
              label: session.active ? 'Signed in' : session.stateLabel,
              tone: session.active ? StatusTone.success : StatusTone.neutral,
            ),
            showChevron: true,
            onTap: () => _open(session),
          ),
        ),
      ),
    );
  }
}

/// Everything about one session, and the way to end it.
class _SessionSheet extends StatelessWidget {
  const _SessionSheet({required this.session, required this.mine});

  final AdminSession session;
  final bool mine;

  @override
  Widget build(BuildContext context) {
    final device = session.device;
    final type = context.type;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
          AppSpace.pageInset,
          0,
          AppSpace.pageInset,
          AppSpace.s6,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              header: true,
              child: Text(session.userDisplayName, style: type.headline),
            ),
            const SizedBox(height: AppSpace.s1),
            Text(
              displayPhone(session.userPhoneE164),
              style: type.callout.copyWith(color: context.colors.textSecondary),
            ),
            const SizedBox(height: AppSpace.s4),
            GroupedSection(
              children: [
                ListRow(
                  title: 'Status',
                  value: session.active ? 'Signed in' : session.stateLabel,
                ),
                ListRow(title: 'Device', value: device?.label ?? 'Unknown'),
                if (device?.appVersion != null)
                  ListRow(title: 'App version', value: device!.appVersion),
                ListRow(
                  title: 'Signed in',
                  value: whenLabel(session.createdAt),
                ),
                if (device != null)
                  ListRow(
                    title: 'Last active',
                    value: whenLabel(device.lastSeenAt),
                  ),
                if (session.active)
                  ListRow(
                    title: 'Expires',
                    value: whenLabel(session.expiresAt),
                  ),
                if (session.revokedAt != null)
                  ListRow(
                    title: 'Ended',
                    value: session.revokedBy == null
                        ? whenLabel(session.revokedAt!)
                        : '${whenLabel(session.revokedAt!)} by '
                              '${session.revokedBy!.displayName}',
                  ),
              ],
            ),
            const SizedBox(height: AppSpace.s5),
            if (session.active && !mine)
              AppButton.destructive(
                label: 'Sign out this device',
                icon: LucideIcons.logOut,
                expand: true,
                onPressed: () => Navigator.of(context).pop(true),
              )
            else if (session.active && mine)
              Text(
                'This is your own device. Use Settings → Sign out instead.',
                textAlign: TextAlign.center,
                style: type.footnote.copyWith(
                  color: context.colors.textSecondary,
                ),
              ),
            const SizedBox(height: AppSpace.s2),
            AppButton.tertiary(
              label: 'View person',
              expand: true,
              onPressed: () {
                final router = GoRouter.of(context);
                Navigator.of(context).pop(false);
                router.push(Routes.adminUser(session.userId));
              },
            ),
          ],
        ),
      ),
    );
  }
}
