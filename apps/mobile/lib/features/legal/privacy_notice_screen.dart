import 'package:flutter/material.dart';

import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';

/// The privacy notice (plan.md Phase 8, UK GDPR). The same text is published
/// at `https://API_DOMAIN/privacy` for the app stores
/// (infra/deployment/site/privacy.html): change both together.
///
/// Open to everyone, signed in or not, from sign-in and from Settings.
class PrivacyNoticeScreen extends StatelessWidget {
  const PrivacyNoticeScreen({super.key});

  /// Shown in the screen and checked by a test against the web page.
  static const lastUpdated = '9 December 2026';

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final colors = context.colors;

    Widget heading(String text) => Padding(
      padding: const EdgeInsets.only(top: AppSpace.s6, bottom: AppSpace.s2),
      child: Semantics(header: true, child: Text(text, style: type.headline)),
    );
    Widget para(String text) => Padding(
      padding: const EdgeInsets.only(bottom: AppSpace.s3),
      child: Text(text, style: type.body),
    );
    Widget bullets(List<String> items) => Padding(
      padding: const EdgeInsets.only(bottom: AppSpace.s3),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final item in items)
            Padding(
              padding: const EdgeInsets.only(bottom: AppSpace.s2),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ExcludeSemantics(child: Text('•  ', style: type.body)),
                  Expanded(child: Text(item, style: type.body)),
                ],
              ),
            ),
        ],
      ),
    );
    Widget table(List<(String, String)> rows) => Padding(
      padding: const EdgeInsets.only(bottom: AppSpace.s3),
      child: GroupedSection(
        children: [
          for (final (title, detail) in rows)
            ListRow(title: title, subtitle: detail, showChevron: false),
        ],
      ),
    );

    return Scaffold(
      appBar: AppBar(title: const Text('Privacy notice')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(
            AppSpace.pageInset,
            AppSpace.s4,
            AppSpace.pageInset,
            AppSpace.s8,
          ),
          children: [
            Text(
              'Last updated $lastUpdated',
              style: type.footnote.copyWith(color: colors.textSecondary),
            ),
            const SizedBox(height: AppSpace.s3),
            para(
              'This notice explains what personal information the Musa '
              'Driving Theory Practice Center app uses, why, who it is shared '
              'with, how long it is kept and what your rights are. It applies '
              'to students, instructors and administrators.',
            ),
            heading('Who is responsible'),
            para(
              'Musa Driving Theory Practice Center is the data controller. '
              'For anything about your data, contact the school office.',
            ),
            heading('What we collect'),
            table(const [
              (
                'Account',
                'Your name, mobile number and role (student, instructor or '
                    'admin).',
              ),
              (
                'Profile photo',
                'Only if you add one. You can remove it at any time.',
              ),
              (
                'Courses and classes',
                'Your course and group, the classes you are invited to, and '
                    '(when live classes start) when you joined and left them, '
                    'to work out attendance.',
              ),
              (
                'Devices and sign-in',
                'The phone model, app version and platform you sign in from, '
                    'your active sessions, and a notification token for class '
                    'reminders. Sign-in codes are never stored in readable '
                    'form.',
              ),
              (
                'Security records',
                'Records of sign-ins and of changes made by administrators. '
                    'Internet addresses are stored only in a scrambled form.',
              ),
              (
                'Error reports',
                'If the app or server fails, a technical report without your '
                    'name, number or messages.',
              ),
            ]),
            para(
              'We do not use advertising, tracking or analytics tools, and we '
              'do not sell data.',
            ),
            heading('Why we use it'),
            bullets(const [
              'To provide the course you signed up for (a contract): your '
                  'account, classes, reminders and attendance.',
              'To keep the service secure (legitimate interests): sign-in '
                  'checks, limits on repeated attempts, security records and '
                  'error reports.',
              'To meet legal obligations, for example keeping business '
                  'records.',
            ]),
            heading('Who we share it with'),
            para(
              'Only service providers that run the app for us, under data '
              'processing terms. They may not use your data for their own '
              'purposes.',
            ),
            table(const [
              ('Neon', 'Database hosting, London (UK).'),
              ('Oracle Cloud', 'Server hosting, London (UK).'),
              ('Cloudflare R2', 'Profile photos and backups, European Union.'),
              (
                'Twilio',
                'Sends sign-in codes by text message: your number and the '
                    'code.',
              ),
              ('Google Firebase', 'Delivers notifications to your phone.'),
              ('Sentry', 'Error reports, with personal details removed.'),
            ]),
            para(
              'Twilio and Google may process data in the United States, '
              'protected by the UK International Data Transfer Addendum or the '
              'UK–US data bridge.',
            ),
            heading('How long we keep it'),
            bullets(const [
              'Your account: while it is active, and until an administrator '
                  'erases it after it is closed.',
              'Rejected registrations: erased automatically after 180 days.',
              'Notifications: 365 days. Ended sign-in sessions: 90 days.',
              'Security records: 365 days. Database backups: 30 days.',
              'Records of administrator actions are kept for accountability. '
                  'They never contain your phone number, and your name is '
                  'removed when your account is erased.',
            ]),
            para(
              'Administrators can shorten or lengthen these periods within '
              'set limits.',
            ),
            heading('Your rights'),
            para(
              'You can ask for a copy of your data, ask us to correct it, ask '
              'us to erase it once your account is closed, or object to how we '
              'use it. Contact the school office; we reply within one month. '
              'You can change your name and photo yourself in the app.',
            ),
            para(
              "If you are unhappy with how we handle your data, you can "
              "complain to the Information Commissioner's Office at "
              'ico.org.uk.',
            ),
            heading('Students outside the UK'),
            para(
              'Some students take part from Bangladesh. Their data is handled '
              'in the same way and stored in the UK and the EU.',
            ),
            heading('Changes'),
            para(
              'We will update this notice and tell you in the app if anything '
              'important changes.',
            ),
          ],
        ),
      ),
    );
  }
}
