import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/token_store.dart';
import '../../core/network/api_client.dart';
import '../../core/network/app_failure.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'auth_layout.dart';
import 'phone_number.dart';

/// Sign in or register with a mobile number (UK by default). The same flow
/// serves both: a new number becomes a registration for the school to
/// approve.
class PhoneScreen extends ConsumerStatefulWidget {
  const PhoneScreen({super.key});

  @override
  ConsumerState<PhoneScreen> createState() => _PhoneScreenState();
}

class _PhoneScreenState extends ConsumerState<PhoneScreen> {
  final _number = TextEditingController();
  Country _country = ukCountry;
  String? _error;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _prefillLastNumber();
  }

  @override
  void dispose() {
    _number.dispose();
    super.dispose();
  }

  Future<void> _prefillLastNumber() async {
    final last = await ref.read(tokenStoreProvider).readLastPhone();
    if (last == null || !mounted || _number.text.isNotEmpty) return;
    final (country, national) = splitInternational(last);
    setState(() {
      _country = country;
      _number.text = national;
    });
  }

  Future<void> _pickCountry() async {
    final picked = await showModalBottomSheet<Country>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => _CountrySheet(selected: _country),
    );
    if (picked != null && mounted) setState(() => _country = picked);
  }

  Future<void> _send() async {
    if (_sending) return;
    if (_number.text.trim().isEmpty) {
      setState(() => _error = 'Enter your mobile number.');
      return;
    }
    final phone = toInternational(_country, _number.text);
    if (!looksLikePhoneNumber(phone)) {
      setState(() => _error = 'Enter a valid mobile number.');
      return;
    }
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      await ref.read(authControllerProvider.notifier).requestCode(phone);
      if (mounted) context.go(Routes.signInCode);
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _error = failure.userMessage);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    final notice = auth is SignedOut ? auth.notice : null;
    final devTools = ref.watch(appConfigProvider).showDevTools;
    final colors = context.colors;
    final type = context.type;

    return AuthLayout(
      children: [
        const Center(child: AppLogo(size: 96)),
        const SizedBox(height: AppSpace.s6),
        const AuthHeading(
          title: 'Sign in',
          message: "Enter your mobile number and we'll text you a code.",
        ),
        if (notice != null) ...[
          const SizedBox(height: AppSpace.s4),
          NoticeBanner(message: notice.message),
        ],
        const SizedBox(height: AppSpace.s6),
        _CountryField(country: _country, onTap: _pickCountry),
        const SizedBox(height: AppSpace.s4),
        AppTextField(
          label: 'Mobile number',
          controller: _number,
          prefix: Text('+${_country.dialCode}'),
          hint: _country == ukCountry ? '07700 900123' : null,
          error: _error,
          keyboardType: TextInputType.phone,
          textInputAction: TextInputAction.done,
          autofillHints: const [AutofillHints.telephoneNumber],
          inputFormatters: [
            FilteringTextInputFormatter.allow(RegExp(r'[0-9+\s\-()]')),
          ],
          maxLength: 20,
          onChanged: (_) {
            if (_error != null) setState(() => _error = null);
          },
          onSubmitted: (_) => _send(),
        ),
        const SizedBox(height: AppSpace.s6),
        AppButton(
          label: 'Send code',
          expand: true,
          loading: _sending,
          onPressed: _send,
        ),
        const SizedBox(height: AppSpace.s4),
        Text(
          'New to Musa Driving Theory? Enter your number to register. '
          'The school approves new accounts.',
          textAlign: TextAlign.center,
          style: type.footnote.copyWith(color: colors.textSecondary),
        ),
        const SizedBox(height: AppSpace.s2),
        Center(
          child: AppButton.tertiary(
            label: 'Privacy notice',
            onPressed: () => context.push(Routes.privacy),
          ),
        ),
        if (devTools) ...[
          const SizedBox(height: AppSpace.s6),
          AppButton.tertiary(
            label: 'Component gallery',
            icon: LucideIcons.layoutGrid,
            expand: true,
            onPressed: () => context.push(Routes.gallery),
          ),
        ],
      ],
    );
  }
}

/// Looks like a text field; opens the country list.
class _CountryField extends StatelessWidget {
  const _CountryField({required this.country, required this.onTap});

  final Country country;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(bottom: AppSpace.s2),
          child: Text(
            'Country',
            style: type.subheadline.copyWith(
              color: colors.textPrimary,
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
        Semantics(
          button: true,
          label: 'Country, ${country.label}',
          hint: 'Double tap to change',
          excludeSemantics: true,
          child: Material(
            color: colors.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(AppRadius.md),
              side: BorderSide(color: colors.borderStrong),
            ),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: onTap,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: AppSize.control),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpace.s4,
                    vertical: AppSpace.s3,
                  ),
                  child: Row(
                    children: [
                      Expanded(child: Text(country.label, style: type.body)),
                      Icon(
                        LucideIcons.chevronDown,
                        size: AppSize.iconMd,
                        color: colors.textSecondary,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _CountrySheet extends StatelessWidget {
  const _CountrySheet({required this.selected});

  final Country selected;

  @override
  Widget build(BuildContext context) {
    final height = MediaQuery.sizeOf(context).height * 0.75;
    return SizedBox(
      height: height,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.pageInset,
              0,
              AppSpace.pageInset,
              AppSpace.s3,
            ),
            child: Semantics(
              header: true,
              child: Text('Choose a country', style: context.type.headline),
            ),
          ),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(
                AppSpace.pageInset,
                0,
                AppSpace.pageInset,
                AppSpace.s6,
              ),
              children: [
                GroupedSection(
                  footer:
                      'Not listed? Type + and your full number, with its '
                      'country code.',
                  children: [
                    for (final country in countries)
                      ListRow(
                        title: country.name,
                        subtitle: '+${country.dialCode}',
                        showChevron: false,
                        selected: country == selected,
                        trailing: country == selected
                            ? Icon(
                                LucideIcons.check,
                                size: AppSize.iconMd,
                                color: context.colors.textPrimary,
                              )
                            : const SizedBox(width: AppSize.iconMd),
                        onTap: () => Navigator.of(context).pop(country),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
