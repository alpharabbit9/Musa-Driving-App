import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';

/// Developer-only catalogue of every component and state, used to review
/// the design system on real devices. Only reachable in dev builds.
class GalleryScreen extends StatefulWidget {
  const GalleryScreen({super.key});

  @override
  State<GalleryScreen> createState() => _GalleryScreenState();
}

class _GalleryScreenState extends State<GalleryScreen> {
  bool _reminders = true;
  bool _saving = false;
  int _tab = 0;
  String? _phoneError;

  Future<void> _fakeSave() async {
    setState(() => _saving = true);
    await Future<void>.delayed(const Duration(seconds: 2));
    if (mounted) setState(() => _saving = false);
  }

  Future<void> _confirmRemove() async {
    final confirmed = await showConfirmDialog(
      context,
      title: 'Remove Amira from this meeting?',
      message: 'She will no longer see this meeting or receive reminders. You can add her again later.',
      confirmLabel: 'Remove student',
      destructive: true,
    );
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(confirmed ? 'Student removed' : 'Nothing changed'),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final colors = context.colors;
    final now = DateTime.now();

    return Scaffold(
      appBar: AppBar(
        title: const Text('Component gallery'),
        actions: [
          IconButton(
            tooltip: 'LiveKit spike (Phase 9)',
            icon: const Icon(LucideIcons.video),
            onPressed: () => context.push(Routes.liveKitSpike),
          ),
          const AppThemeToggle(),
          const SizedBox(width: AppSpace.s2),
        ],
      ),
      bottomNavigationBar: AppBottomNav(
        currentIndex: _tab,
        onSelected: (i) => setState(() => _tab = i),
        items: const [
          AppNavItem(label: 'Home', icon: LucideIcons.house),
          AppNavItem(label: 'Meetings', icon: LucideIcons.calendar),
          AppNavItem(label: 'Alerts', icon: LucideIcons.bell, badgeCount: 3),
          AppNavItem(label: 'Profile', icon: LucideIcons.userRound),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(
          AppSpace.pageInset,
          AppSpace.s2,
          AppSpace.pageInset,
          AppSpace.s12,
        ),
        children: [
          const _Section('Brand'),
          const Center(child: AppLogo(size: 120)),

          const _Section('Theme'),
          const AppearanceSection(),
          const SizedBox(height: AppSpace.s4),
          const _Swatches(),

          const _Section('Profile header'),
          const AppCard(
            child: ProfileHeader(
              name: 'Amira Khan',
              subtitle: '+44 7700 900123',
              pill: StatusPill(label: 'Student', tone: StatusTone.info),
            ),
          ),

          const _Section('Buttons'),
          AppButton(
            label: 'Join meeting',
            icon: LucideIcons.video,
            expand: true,
            onPressed: () {},
          ),
          const SizedBox(height: AppSpace.s3),
          AppButton.secondary(
            label: 'View details',
            expand: true,
            onPressed: () {},
          ),
          const SizedBox(height: AppSpace.s3),
          AppButton.tertiary(label: 'Not now', expand: true, onPressed: () {}),
          const SizedBox(height: AppSpace.s3),
          AppButton.destructive(
            label: 'Remove student',
            icon: LucideIcons.userMinus,
            expand: true,
            onPressed: _confirmRemove,
          ),
          const SizedBox(height: AppSpace.s3),
          AppButton(
            label: 'Save changes',
            loading: _saving,
            expand: true,
            onPressed: _fakeSave,
          ),
          const SizedBox(height: AppSpace.s3),
          const AppButton(label: 'Disabled', expand: true, onPressed: null),

          const _Section('Status pills'),
          const Wrap(
            spacing: AppSpace.s2,
            runSpacing: AppSpace.s2,
            children: [
              StatusPill(
                label: 'Live',
                tone: StatusTone.danger,
                icon: LucideIcons.radio,
              ),
              StatusPill(label: 'Scheduled', tone: StatusTone.info),
              StatusPill(label: 'Present', tone: StatusTone.success),
              StatusPill(label: 'Pending approval', tone: StatusTone.warning),
              StatusPill(label: 'Ended'),
            ],
          ),

          const _Section('Card'),
          AppCard(
            onTap: () {},
            semanticLabel:
                'Highway Code basics, today at ${UkTime.time(now)}. Open details.',
            // Status sits above the title so nothing gets squeezed when
            // the user's text size is large.
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const StatusPill(label: 'Scheduled', tone: StatusTone.info),
                const SizedBox(height: AppSpace.s3),
                Text('Highway Code basics', style: type.bodyStrong),
                const SizedBox(height: 2),
                Text(
                  '${UkTime.dateTime(now)} ${UkTime.zoneAbbreviation(now)} · 60 min',
                  style: type.subheadline.copyWith(color: colors.textSecondary),
                ),
              ],
            ),
          ),

          const _Section('Grouped list'),
          GroupedSection(
            header: 'Notifications',
            footer: 'Reminders arrive 30 minutes and 5 minutes before a class.',
            children: [
              AppSwitchRow(
                title: 'Class reminders',
                leadingIcon: LucideIcons.bell,
                value: _reminders,
                onChanged: (v) => setState(() => _reminders = v),
              ),
              const AppSwitchRow(
                title: 'Marketing emails',
                subtitle: 'Not available yet',
                leadingIcon: LucideIcons.mail,
                value: false,
                onChanged: null,
              ),
              ListRow(
                title: 'Language',
                leadingIcon: LucideIcons.languages,
                value: 'English (UK)',
                onTap: () {},
              ),
              ListRow(
                title: 'Sign out',
                leadingIcon: LucideIcons.logOut,
                destructive: true,
                showChevron: false,
                onTap: () {},
              ),
            ],
          ),

          const _Section('Text fields'),
          const AppTextField(
            label: 'Full name',
            hint: 'e.g. Amira Khan',
            autofillHints: [AutofillHints.name],
            textInputAction: TextInputAction.next,
          ),
          const SizedBox(height: AppSpace.s4),
          AppTextField(
            label: 'Mobile number',
            prefix: const Text('+44'),
            hint: '7700 900123',
            keyboardType: TextInputType.phone,
            autofillHints: const [AutofillHints.telephoneNumberNational],
            helper: "We'll text you a code to sign in.",
            error: _phoneError,
            onSubmitted: (v) => setState(
              () => _phoneError = v.trim().length < 10
                  ? 'Enter a UK mobile number, like 7700 900123.'
                  : null,
            ),
          ),
          const SizedBox(height: AppSpace.s4),
          const AppTextField(
            label: 'Join code',
            hint: 'Disabled field',
            enabled: false,
          ),

          const _Section('Empty state'),
          const SizedBox(
            height: 260,
            child: AppCard(
              child: EmptyState(
                icon: LucideIcons.calendarX,
                title: 'No meetings yet',
                message: 'Your instructor will add you to a class. It will show here.',
              ),
            ),
          ),

          const _Section('Error state'),
          SizedBox(
            height: 300,
            child: AppCard(
              child: ErrorState(
                message: "You're offline or the server can't be reached.",
                reference: 'req_1234',
                onRetry: () {},
              ),
            ),
          ),

          const _Section('Loading state'),
          const SizedBox(height: 96, child: AppCard(child: LoadingState())),
        ],
      ),
    );
  }
}

/// Current theme's colour tokens, for reviewing the palette on a device
/// (the dark values need product-owner sign-off, plan.md §9 Q8).
class _Swatches extends StatelessWidget {
  const _Swatches();

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final swatches = <(String, Color, Color)>[
      ('Canvas', c.canvas, c.textPrimary),
      ('Surface', c.surface, c.textPrimary),
      ('Surface 2', c.surfaceSecondary, c.textPrimary),
      ('Primary', c.primary, c.onPrimary),
      ('Success', c.successBg, c.successText),
      ('Info', c.infoBg, c.infoText),
      ('Warning', c.warningBg, c.warningText),
      ('Danger', c.dangerBg, c.dangerText),
    ];
    return Wrap(
      spacing: AppSpace.s2,
      runSpacing: AppSpace.s2,
      children: [
        for (final (name, bg, fg) in swatches)
          Container(
            width: 76,
            height: 56,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(AppRadius.sm),
              border: Border.all(color: c.border),
            ),
            child: Text(
              name,
              textAlign: TextAlign.center,
              style: context.type.footnote.copyWith(
                color: fg,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
      ],
    );
  }
}

class _Section extends StatelessWidget {
  const _Section(this.title);

  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(
        top: AppSpace.sectionGap,
        bottom: AppSpace.s3,
      ),
      child: Semantics(
        header: true,
        child: Text(title, style: context.type.headline),
      ),
    );
  }
}
