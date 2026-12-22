import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_models.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import '../auth/phone_number.dart';
import '../groups/instructors_screen.dart';
import 'admin_actions.dart';
import '../../core/network/app_failure.dart';
import 'admin_labels.dart';
import 'data/admin_api.dart';
import 'data_export_share.dart';
import 'data/admin_models.dart';

/// User Details (A15): who the person is, the next useful status action,
/// their roles, the device they are signed in on, and links to their
/// session history and activity, and (UK GDPR, plan.md Phase 8) exporting
/// or erasing their personal data. Destructive actions are confirmed and
/// name the person.
class UserDetailsScreen extends ConsumerWidget {
  const UserDetailsScreen({super.key, required this.userId});

  final String userId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(adminUserProvider(userId));
    return Scaffold(
      appBar: AppBar(
        title: const Text('Person'),
        actions: [
          if (detail.value case final value? when !value.user.isErased)
            IconButton(
              tooltip: 'Edit details',
              icon: const Icon(LucideIcons.pencil, size: AppSize.iconMd),
              onPressed: () =>
                  context.push(Routes.adminUserEdit(value.user.id)),
            ),
          const SizedBox(width: AppSpace.s2),
        ],
      ),
      body: SafeArea(
        bottom: false,
        child: AsyncBody(
          value: detail,
          onRetry: () => ref.invalidate(adminUserProvider(userId)),
          builder: (context, value) => _Details(value),
        ),
      ),
    );
  }
}

class _Details extends ConsumerStatefulWidget {
  const _Details(this.detail);

  final AdminUserDetail detail;

  @override
  ConsumerState<_Details> createState() => _DetailsState();
}

class _DetailsState extends ConsumerState<_Details> {
  /// The action running now, so its button shows progress and no second
  /// action starts meanwhile.
  String? _busy;

  AdminUser get _user => widget.detail.user;
  AdminApi get _api => ref.read(adminApiProvider);

  bool get _isMe {
    final auth = ref.read(authControllerProvider);
    return auth is SignedIn && auth.me.userId == _user.id;
  }

  Future<void> _run<T>(
    String key,
    Future<T> Function() action,
    String Function(T result) success,
  ) async {
    if (_busy != null) return;
    setState(() => _busy = key);
    await runServerAction(context, ref, action: action, success: success);
    if (mounted) setState(() => _busy = null);
  }

  String _changedOr(AdminUserAction result, String message) =>
      result.changed ? message : 'No change: already ${_user.status.label}';

  Future<void> _approve() async {
    final ok = await showConfirmDialog(
      context,
      title: 'Approve ${_user.displayName}?',
      message:
          'They can use the app once they sign in again. Enrol them in a '
          'group so they see their classes.',
      confirmLabel: 'Approve',
    );
    if (!ok || !mounted) return;
    await _run(
      'approve',
      () => _api.approve(_user.id),
      (result) => _changedOr(result, '${_user.displayName} approved'),
    );
  }

  Future<void> _reject() async {
    final reason = await showReasonDialog(
      context,
      title: 'Reject ${_user.displayName}?',
      message:
          'They will see this reason in the app and can’t use it. You can '
          'approve them later if this was a mistake.',
      hint: 'For example: not a student of the school',
      confirmLabel: 'Reject registration',
      destructive: true,
    );
    if (reason == null || !mounted) return;
    await _run(
      'reject',
      () => _api.reject(_user.id, reason),
      (result) => _changedOr(result, 'Registration rejected'),
    );
  }

  Future<void> _suspend() async {
    final reason = await showReasonDialog(
      context,
      title: 'Suspend ${_user.displayName}?',
      message:
          'They are signed out at once and can’t sign in until you '
          'reactivate them. They see the reason you give.',
      required: false,
      confirmLabel: 'Suspend account',
      destructive: true,
    );
    if (reason == null || !mounted) return;
    await _run(
      'suspend',
      () => _api.suspend(_user.id, reason: reason.isEmpty ? null : reason),
      (result) => _changedOr(result, 'Account suspended'),
    );
  }

  Future<void> _deactivate() async {
    final reason = await showReasonDialog(
      context,
      title: 'Deactivate ${_user.displayName}?',
      message:
          'Use this when someone leaves the school. They are signed out and '
          'can’t sign in. Their records are kept, and you can reactivate '
          'them later.',
      required: false,
      confirmLabel: 'Deactivate account',
      destructive: true,
    );
    if (reason == null || !mounted) return;
    await _run(
      'deactivate',
      () => _api.deactivate(_user.id, reason: reason.isEmpty ? null : reason),
      (result) => _changedOr(result, 'Account deactivated'),
    );
  }

  Future<void> _reactivate() async {
    final ok = await showConfirmDialog(
      context,
      title: 'Reactivate ${_user.displayName}?',
      message: 'They can sign in and use the app again.',
      confirmLabel: 'Reactivate',
    );
    if (!ok || !mounted) return;
    await _run(
      'reactivate',
      () => _api.reactivate(_user.id),
      (result) => _changedOr(result, 'Account reactivated'),
    );
  }

  Future<void> _setRole(Role role, bool on) async {
    if (on) {
      if (role == Role.admin) {
        final ok = await showConfirmDialog(
          context,
          title: 'Make ${_user.displayName} an admin?',
          message:
              'Admins can approve people, change roles and see every class. '
              'Their new access starts at their next request.',
          confirmLabel: 'Make admin',
        );
        if (!ok || !mounted) return;
      }
      await _run(
        'role-${role.wire}',
        () => _api.assignRole(_user.id, role),
        (_) => '${role.label} role given',
      );
    } else {
      final ok = await showConfirmDialog(
        context,
        title: 'Remove the ${role.label.toLowerCase()} role?',
        message: role == Role.instructor
            ? '${_user.displayName} stops seeing the groups they teach.'
            : '${_user.displayName} loses what this role gives them at once.',
        confirmLabel: 'Remove ${role.label.toLowerCase()} role',
        destructive: true,
      );
      if (!ok || !mounted) return;
      await _run(
        'role-${role.wire}',
        () => _api.removeRole(_user.id, role),
        (_) => '${role.label} role removed',
      );
    }
  }

  /// Subject access request: the export goes to the share sheet.
  Future<void> _export() async {
    if (_busy != null) return;
    setState(() => _busy = 'export');
    final messenger = ScaffoldMessenger.of(context);
    try {
      final data = await _api.exportUser(_user.id);
      await ref
          .read(dataExportSharerProvider)
          .share(data, fileName: exportFileName(_user.id, DateTime.now()));
    } on AppFailure catch (failure) {
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(failure.userMessage)));
    } on Object {
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(
          const SnackBar(content: Text("Couldn't open the share sheet.")),
        );
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _erase() async {
    final ok = await showConfirmDialog(
      context,
      title: 'Erase ${_user.displayName}’s personal data?',
      message:
          'Their name, mobile number, photo, devices, sessions and '
          'notifications are deleted for good. This can’t be undone, and the '
          'account can never be used again. Class and activity records stay, '
          'without their details. If they come back, they register again as '
          'a new person.',
      confirmLabel: 'Erase personal data',
      destructive: true,
    );
    if (!ok || !mounted) return;
    await _run(
      'erase',
      () => _api.erase(_user.id),
      (result) => result.changed
          ? 'Personal data erased'
          : 'Already erased: nothing changed',
    );
  }

  Future<void> _signOutDevice(AdminSession session) async {
    final ok = await showConfirmDialog(
      context,
      title: 'Sign out this device?',
      message:
          '${_user.displayName} is signed out of '
          '${session.device?.label ?? 'their device'}. They can sign in '
          'again with a code.',
      confirmLabel: 'Sign out device',
      destructive: true,
    );
    if (!ok || !mounted) return;
    await _run(
      'revoke',
      () => _api.revokeSession(session.id),
      (_) => 'Device signed out',
    );
  }

  @override
  Widget build(BuildContext context) {
    final detail = widget.detail;
    final user = _user;
    final colors = context.colors;
    final type = context.type;
    final isMe = _isMe;
    final sessions = detail.activeSessions;
    final staff =
        user.roles.contains(Role.instructor) || user.roles.contains(Role.admin);

    return ListView(
      padding: EdgeInsets.fromLTRB(
        AppSpace.pageInset,
        AppSpace.s4,
        AppSpace.pageInset,
        AppSpace.s8 + context.bottomInset,
      ),
      children: [
        ProfileHeader(
          name: user.displayName,
          photoUrl: user.photoUrl,
          subtitle: user.isErased
              ? 'Personal data erased'
              : displayPhone(user.phoneE164),
          pill: user.status.pill,
        ),
        if (user.isErased) ...[
          const SizedBox(height: AppSpace.s4),
          AppCard(
            color: colors.surfaceSecondary,
            padding: const EdgeInsets.all(AppSpace.s4),
            child: Text(
              'Personal data erased ${whenLabel(user.erasedAt!)}. This '
              'anonymous record stays so past classes and the activity log '
              'still add up. It can’t be changed.',
              style: type.callout,
            ),
          ),
        ],
        if (user.statusReason != null &&
            user.status != AccountStatus.active) ...[
          const SizedBox(height: AppSpace.s4),
          AppCard(
            color: colors.surfaceSecondary,
            padding: const EdgeInsets.all(AppSpace.s4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Reason shown to them',
                  style: type.footnote.copyWith(color: colors.textSecondary),
                ),
                const SizedBox(height: AppSpace.s1),
                Text(user.statusReason!, style: type.callout),
              ],
            ),
          ),
        ],
        ..._primaryActions(user),
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          header: 'Details',
          children: [
            ListRow(
              title: 'Mobile',
              value: user.isErased ? 'Erased' : displayPhone(user.phoneE164),
              leadingIcon: LucideIcons.phone,
            ),
            ListRow(
              title: 'Confirmed',
              value: detail.phoneVerifiedAt == null
                  ? 'Not yet'
                  : whenLabel(detail.phoneVerifiedAt!),
              leadingIcon: LucideIcons.badgeCheck,
            ),
            ListRow(
              title: detail.createdBy == null ? 'Signed up' : 'Added',
              value: detail.createdBy == null
                  ? whenLabel(user.createdAt)
                  : '${whenLabel(user.createdAt)} by '
                        '${detail.createdBy!.displayName}',
              leadingIcon: LucideIcons.calendarPlus,
            ),
            if (detail.approvedAt != null)
              ListRow(
                title: 'Approved',
                value: detail.approvedBy == null
                    ? whenLabel(detail.approvedAt!)
                    : '${whenLabel(detail.approvedAt!)} by '
                          '${detail.approvedBy!.displayName}',
                leadingIcon: LucideIcons.userCheck,
              ),
            ListRow(
              title: 'Last signed in',
              value: user.lastSignedInAt == null
                  ? 'Never'
                  : whenLabel(user.lastSignedInAt!),
              leadingIcon: LucideIcons.logIn,
            ),
          ],
        ),
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          header: 'Roles',
          footer: isMe
              ? 'You can’t remove your own admin role. Ask another admin.'
              : 'A person can have more than one role.',
          children: [
            for (final role in const [
              Role.student,
              Role.instructor,
              Role.admin,
            ])
              AppSwitchRow(
                title: role.label,
                subtitle: switch (detail.assignment(role)) {
                  final assignment? =>
                    'Since ${UkTime.date(assignment.assignedAt)}'
                        '${assignment.assignedBy == null ? '' : ' · ${assignment.assignedBy!.displayName}'}',
                  null => null,
                },
                value: user.roles.contains(role),
                onChanged:
                    _busy != null ||
                        user.isErased ||
                        (isMe && role == Role.admin)
                    ? null
                    : (on) => _setRole(role, on),
              ),
          ],
        ),
        for (final instructor in [
          if (user.roles.contains(Role.student)) false,
          if (user.roles.contains(Role.instructor)) true,
        ]) ...[
          const SizedBox(height: AppSpace.sectionGap),
          PersonGroupsSection(
            key: ValueKey('groups-$instructor'),
            userId: user.id,
            name: user.displayName,
            instructor: instructor,
            canAdd: user.isErased
                ? false
                : instructor
                ? user.status == AccountStatus.active
                : user.status == AccountStatus.active ||
                      user.status == AccountStatus.pendingApproval,
          ),
        ],
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          header: sessions.length > 1 ? 'Devices' : 'Device',
          footer: sessions.isEmpty
              ? null
              : staff
              ? 'Instructors and admins can use the app and the website at '
                    'the same time, one of each. Sign out a device they have '
                    'lost.'
              : 'Only one device can be signed in at a time. Sign this one '
                    'out if they have lost it or changed phone.',
          children: [
            if (sessions.isEmpty)
              const ListRow(
                title: 'Not signed in',
                leadingIcon: LucideIcons.smartphone,
              ),
            for (final session in sessions) ...[
              ListRow(
                title: session.device?.label ?? 'Unknown device',
                subtitle:
                    'Signed in ${whenLabel(session.createdAt)}'
                    '${session.device?.appVersion == null ? '' : '\nApp ${session.device!.appVersion}'}',
                leadingIcon: session.device?.platform == 'WEB'
                    ? LucideIcons.laptop
                    : LucideIcons.smartphone,
              ),
              if (!isMe)
                ListRow(
                  title: session.device?.platform == 'WEB'
                      ? 'Sign out of the website'
                      : 'Sign out this device',
                  leadingIcon: LucideIcons.logOut,
                  destructive: true,
                  showChevron: false,
                  onTap: _busy == null ? () => _signOutDevice(session) : null,
                ),
            ],
            ListRow(
              title: 'Session history',
              leadingIcon: LucideIcons.history,
              onTap: () => context.push(
                Routes.adminSessionsFor(user.id, user.displayName),
              ),
            ),
          ],
        ),
        const SizedBox(height: AppSpace.sectionGap),
        GroupedSection(
          children: [
            if (user.roles.contains(Role.student))
              ListRow(
                title: 'Attendance',
                subtitle: 'Their finished classes and results',
                leadingIcon: LucideIcons.clipboardCheck,
                onTap: () =>
                    context.push(Routes.studentAttendance(Role.admin, user.id)),
              ),
            ListRow(
              title: 'Activity',
              subtitle: 'Changes made to this account',
              leadingIcon: LucideIcons.scrollText,
              onTap: () => context.push(
                Routes.adminActivityFor(user.id, user.displayName),
              ),
            ),
          ],
        ),
        if (!user.isErased) ...[
          const SizedBox(height: AppSpace.sectionGap),
          GroupedSection(
            header: 'Personal data',
            footer: user.canBeErased && !isMe
                ? 'Erase when someone asks, or when the school no longer '
                      'needs their details. Rejected registrations are '
                      'erased automatically after the period in Platform '
                      'settings.'
                : 'Erasing becomes available once the account is '
                      'deactivated or rejected.',
            children: [
              ListRow(
                title: _busy == 'export' ? 'Preparing export…' : 'Export data',
                subtitle: 'Everything held about them, as a file to share',
                leadingIcon: LucideIcons.fileDown,
                showChevron: false,
                onTap: _busy == null ? _export : null,
              ),
              if (user.canBeErased && !isMe)
                ListRow(
                  title: _busy == 'erase' ? 'Erasing…' : 'Erase personal data',
                  subtitle: 'Can’t be undone',
                  leadingIcon: LucideIcons.eraser,
                  destructive: true,
                  showChevron: false,
                  onTap: _busy == null ? _erase : null,
                ),
            ],
          ),
        ],
        if (!isMe && !user.isErased && _canEndAccess(user.status)) ...[
          const SizedBox(height: AppSpace.sectionGap),
          GroupedSection(
            header: 'Account access',
            children: [
              if (user.status == AccountStatus.active)
                ListRow(
                  title: 'Suspend account',
                  subtitle: 'For a short break or a problem to sort out',
                  leadingIcon: LucideIcons.pause,
                  destructive: true,
                  showChevron: false,
                  onTap: _busy == null ? _suspend : null,
                ),
              ListRow(
                title: 'Deactivate account',
                subtitle: 'When someone leaves the school',
                leadingIcon: LucideIcons.userX,
                destructive: true,
                showChevron: false,
                onTap: _busy == null ? _deactivate : null,
              ),
            ],
          ),
        ],
      ],
    );
  }

  bool _canEndAccess(AccountStatus status) =>
      status == AccountStatus.active || status == AccountStatus.suspended;

  /// The next useful step for this account's state, as full-width buttons.
  List<Widget> _primaryActions(AdminUser user) {
    if (user.isErased) return const [];
    final buttons = <Widget>[
      if (user.status == AccountStatus.pendingApproval) ...[
        AppButton(
          label: 'Approve',
          icon: LucideIcons.check,
          expand: true,
          loading: _busy == 'approve',
          onPressed: _busy == null ? _approve : null,
        ),
        const SizedBox(height: AppSpace.s3),
        AppButton.secondary(
          label: 'Reject',
          icon: LucideIcons.x,
          expand: true,
          loading: _busy == 'reject',
          onPressed: _busy == null ? _reject : null,
        ),
      ],
      if (user.status == AccountStatus.rejected)
        AppButton.secondary(
          label: 'Approve after all',
          icon: LucideIcons.check,
          expand: true,
          loading: _busy == 'approve',
          onPressed: _busy == null ? _approve : null,
        ),
      if (user.status == AccountStatus.suspended ||
          user.status == AccountStatus.deactivated)
        AppButton(
          label: 'Reactivate',
          icon: LucideIcons.rotateCcw,
          expand: true,
          loading: _busy == 'reactivate',
          onPressed: _busy == null ? _reactivate : null,
        ),
    ];
    if (buttons.isEmpty) return const [];
    return [const SizedBox(height: AppSpace.s5), ...buttons];
  }
}
