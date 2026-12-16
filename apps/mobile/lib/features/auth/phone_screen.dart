import 'dart:ui' show ImageFilter;

import 'package:country_flags/country_flags.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/token_store.dart';
import '../../core/network/api_client.dart';
import '../../core/network/app_failure.dart';
import '../../core/router/join_link.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import 'auth_layout.dart';
import 'liquid_glass.dart';
import 'phone_number.dart';
import 'splash_screen.dart';
import '../../core/theme/system_ui.dart';

/// Sign in or register with a mobile number (UK by default). The same flow
/// serves both: a new number becomes a registration for the school to
/// approve.
///
/// A brand screen like the splash: the client's badge on dark waves, in
/// light and dark mode alike, set in Sora, with liquid-glass controls. The
/// country is part of the number field (flag and calling code), and opens a
/// searchable list of flags.
class PhoneScreen extends ConsumerStatefulWidget {
  const PhoneScreen({super.key});

  @override
  ConsumerState<PhoneScreen> createState() => _PhoneScreenState();
}

class _PhoneScreenState extends ConsumerState<PhoneScreen>
    with SingleTickerProviderStateMixin {
  static final _theme = AppTheme.signIn();

  final _number = TextEditingController();
  final _numberFocus = FocusNode();
  Country _country = ukCountry;
  String? _error;
  bool _sending = false;

  /// Logo, heading, field, button and footer rise in one after another.
  late final AnimationController _entrance = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 720),
  );

  @override
  void initState() {
    super.initState();
    _prefillLastNumber();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_entrance.isAnimating || _entrance.isCompleted) return;
    if (MediaQuery.disableAnimationsOf(context)) {
      _entrance.value = 1;
    } else {
      _entrance.forward();
    }
  }

  @override
  void dispose() {
    _entrance.dispose();
    _number.dispose();
    _numberFocus.dispose();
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

  /// [context] is below the sign-in theme, so the sheet is dark and in Sora.
  Future<void> _pickCountry(BuildContext context) async {
    final picked = await showModalBottomSheet<Country>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      barrierColor: Colors.black.withValues(alpha: 0.6),
      elevation: 0,
      builder: (context) => _CountrySheet(selected: _country),
    );
    if (picked != null && mounted) {
      setState(() => _country = picked);
      _numberFocus.requestFocus();
    }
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

  /// Fades in and rises; [index] sets its place in the stagger.
  Widget _enter(int index, Widget child) {
    final start = (index * 0.1).clamp(0.0, 0.6);
    final animation = CurvedAnimation(
      parent: _entrance,
      curve: Interval(start, start + 0.4, curve: AppMotion.easeOutStrong),
    );
    return AnimatedBuilder(
      animation: animation,
      child: child,
      builder: (context, child) => Opacity(
        opacity: animation.value,
        child: Transform.translate(
          offset: Offset(0, (1 - animation.value) * 12),
          child: child,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AnnotatedRegion<SystemUiOverlayStyle>(
      // Light status-bar and navigation icons on the dark waves.
      value: AppSystemUi.onDark,
      child: Theme(
        data: _theme,
        child: ColoredBox(
          color: Colors.black,
          child: Stack(
            fit: StackFit.expand,
            children: [
              // The splash's waves, stretched the same way, so they stay
              // put when Continue opens this screen. Outside the Scaffold,
              // so the keyboard doesn't squash them.
              Image(
                image: SplashBrand.backgroundImage(),
                fit: BoxFit.fill,
                filterQuality: FilterQuality.medium,
                excludeFromSemantics: true,
              ),
              Scaffold(
                backgroundColor: Colors.transparent,
                body: SafeArea(child: Builder(builder: _content)),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _content(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    final notice = auth is SignedOut ? auth.notice : null;
    final devTools = ref.watch(appConfigProvider).showDevTools;
    final type = context.type;
    final dpr = MediaQuery.devicePixelRatioOf(context);
    const vertical = AppSpace.s6;

    return LayoutBuilder(
      builder: (context, box) => SingleChildScrollView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpace.pageInset,
          vertical: vertical,
        ),
        child: ConstrainedBox(
          // At least the screen's height, so the form sits in the middle.
          constraints: BoxConstraints(
            minHeight: (box.maxHeight - vertical * 2).clamp(0, double.infinity),
          ),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // The badge's glow is mostly transparent below it; let
                  // the heading sit up into it.
                  _enter(
                    0,
                    Align(
                      alignment: Alignment.topCenter,
                      heightFactor: 0.9,
                      child: _logo(dpr),
                    ),
                  ),
                  const SizedBox(height: AppSpace.s4),
                  _enter(
                    1,
                    Column(
                      children: [
                        Semantics(
                          header: true,
                          child: Text(
                            'Sign in',
                            textAlign: TextAlign.center,
                            style: type.largeTitle.copyWith(
                              color: Colors.white,
                              fontWeight: FontWeight.w600,
                              letterSpacing: -0.8,
                            ),
                          ),
                        ),
                        const SizedBox(height: AppSpace.s2),
                        // Narrower than the column, so it breaks into two
                        // even lines instead of leaving one word behind.
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 300),
                          child: Text(
                            "Enter your mobile number and we'll text you a "
                            'code.',
                            textAlign: TextAlign.center,
                            style: type.callout.copyWith(
                              // 72% white on the near-black waves: over 10:1.
                              color: Colors.white.withValues(alpha: 0.72),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (notice != null) ...[
                    const SizedBox(height: AppSpace.s5),
                    NoticeBanner(message: notice.message),
                  ] else if (ref.read(joinLinksProvider).waiting) ...[
                    const SizedBox(height: AppSpace.s5),
                    const NoticeBanner(
                      message: 'Sign in, then we’ll open your class.',
                    ),
                  ],
                  const SizedBox(height: AppSpace.s8),
                  _enter(
                    2,
                    _PhoneField(
                      controller: _number,
                      focusNode: _numberFocus,
                      country: _country,
                      error: _error,
                      onPickCountry: () => _pickCountry(context),
                      onChanged: (_) {
                        if (_error != null) setState(() => _error = null);
                      },
                      onSubmitted: (_) => _send(),
                    ),
                  ),
                  const SizedBox(height: AppSpace.s6),
                  _enter(
                    3,
                    LiquidButton(
                      label: 'Send code',
                      icon: LucideIcons.arrowRight,
                      loading: _sending,
                      onPressed: _send,
                    ),
                  ),
                  const SizedBox(height: AppSpace.s6),
                  _enter(4, _footer(context)),
                  if (devTools) ...[
                    const SizedBox(height: AppSpace.s4),
                    _GhostLink(
                      label: 'Component gallery',
                      icon: LucideIcons.layoutGrid,
                      onTap: () => context.push(Routes.gallery),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// The splash's badge (transparent, so it glows on the waves).
  Widget _logo(double dpr) {
    const width = 176.0;
    return Image(
      image: ResizeImage.resizeIfNeeded(
        (width * dpr).round(),
        null,
        const AssetImage(SplashBrand.assetPath),
      ),
      width: width,
      height: width * SplashBrand.logoHeight / SplashBrand.logoWidth,
      filterQuality: FilterQuality.medium,
      semanticLabel: SplashBrand.logoLabel,
    );
  }

  Widget _footer(BuildContext context) {
    final type = context.type;
    return Column(
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: Icon(
                LucideIcons.userPlus,
                size: 16,
                color: Colors.white.withValues(alpha: 0.6),
              ),
            ),
            const SizedBox(width: AppSpace.s2),
            Flexible(
              child: Text(
                'New to Musa Driving Theory? Enter your number to register. '
                'The school approves new accounts.',
                style: type.footnote.copyWith(
                  color: Colors.white.withValues(alpha: 0.64),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: AppSpace.s3),
        _GhostLink(
          label: 'Privacy notice',
          icon: LucideIcons.shieldCheck,
          onTap: () => context.push(Routes.privacy),
        ),
      ],
    );
  }
}

/// The number field: a liquid-glass pill with the country (flag, calling
/// code) on the left, the number on the right, and a clear button once
/// something is typed. The label sits above, the error below with an icon.
class _PhoneField extends StatefulWidget {
  const _PhoneField({
    required this.controller,
    required this.focusNode,
    required this.country,
    required this.onPickCountry,
    required this.onChanged,
    required this.onSubmitted,
    this.error,
  });

  final TextEditingController controller;
  final FocusNode focusNode;
  final Country country;
  final VoidCallback onPickCountry;
  final ValueChanged<String> onChanged;
  final ValueChanged<String> onSubmitted;
  final String? error;

  @override
  State<_PhoneField> createState() => _PhoneFieldState();
}

class _PhoneFieldState extends State<_PhoneField> {
  @override
  void initState() {
    super.initState();
    widget.focusNode.addListener(_rebuild);
    widget.controller.addListener(_rebuild);
  }

  @override
  void dispose() {
    widget.focusNode.removeListener(_rebuild);
    widget.controller.removeListener(_rebuild);
    super.dispose();
  }

  void _rebuild() => setState(() {});

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final colors = context.colors;
    final error = widget.error;
    final hasError = error != null && error.isNotEmpty;
    final country = widget.country;
    final focused = widget.focusNode.hasFocus;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        ExcludeSemantics(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.s4,
              0,
              AppSpace.s4,
              AppSpace.s2,
            ),
            child: Text(
              'Mobile number',
              style: type.subheadline.copyWith(
                color: Colors.white.withValues(alpha: 0.86),
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
        ),
        LiquidGlass(
          active: focused,
          error: hasError,
          child: SizedBox(
            height: 60,
            child: Row(
              children: [
                _CountryButton(country: country, onTap: widget.onPickCountry),
                Container(
                  width: 1,
                  height: 26,
                  color: Colors.white.withValues(alpha: 0.2),
                ),
                Expanded(
                  child: Semantics(
                    label: 'Mobile number, +${country.dialCode}',
                    child: TextField(
                      controller: widget.controller,
                      focusNode: widget.focusNode,
                      keyboardType: TextInputType.phone,
                      textInputAction: TextInputAction.done,
                      autofillHints: const [AutofillHints.telephoneNumber],
                      inputFormatters: [
                        FilteringTextInputFormatter.allow(
                          RegExp(r'[0-9+\s\-()]'),
                        ),
                      ],
                      maxLength: 20,
                      onChanged: widget.onChanged,
                      onSubmitted: widget.onSubmitted,
                      cursorColor: Colors.white,
                      style: type.body.copyWith(
                        color: Colors.white,
                        fontSize: 17,
                        letterSpacing: 0.4,
                      ),
                      decoration: InputDecoration(
                        border: InputBorder.none,
                        enabledBorder: InputBorder.none,
                        focusedBorder: InputBorder.none,
                        filled: false,
                        counterText: '',
                        semanticCounterText: '',
                        hintText: country == ukCountry
                            ? '07700 900123'
                            : 'Mobile number',
                        // 50% white on the glass is about 6:1.
                        hintStyle: type.body.copyWith(
                          color: Colors.white.withValues(alpha: 0.5),
                          fontSize: 17,
                          letterSpacing: 0.4,
                        ),
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: AppSpace.s3,
                          vertical: AppSpace.s4,
                        ),
                      ),
                    ),
                  ),
                ),
                if (widget.controller.text.isNotEmpty)
                  IconButton(
                    tooltip: 'Clear number',
                    onPressed: () {
                      widget.controller.clear();
                      widget.onChanged('');
                      widget.focusNode.requestFocus();
                    },
                    icon: Icon(
                      LucideIcons.circleX,
                      size: AppSize.iconMd,
                      color: Colors.white.withValues(alpha: 0.6),
                    ),
                  )
                else
                  const SizedBox(width: AppSpace.s2),
              ],
            ),
          ),
        ),
        if (hasError)
          Semantics(
            liveRegion: true,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(
                AppSpace.s4,
                AppSpace.s2,
                AppSpace.s4,
                0,
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: Icon(
                      LucideIcons.circleAlert,
                      size: 16,
                      color: colors.dangerText,
                    ),
                  ),
                  const SizedBox(width: AppSpace.s2),
                  Expanded(
                    child: Text(
                      error,
                      style: type.subheadline.copyWith(
                        color: colors.dangerText,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}

/// The country part of the number field: flag, calling code, chevron.
class _CountryButton extends StatelessWidget {
  const _CountryButton({required this.country, required this.onTap});

  final Country country;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: 'Country, ${country.label}',
      hint: 'Double tap to change',
      onTap: onTap,
      excludeSemantics: true,
      // Its own Material, so the press shows on top of the glass.
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          onTap: onTap,
          overlayColor: WidgetStateProperty.resolveWith(
            (states) =>
                states.contains(WidgetState.pressed) ||
                    states.contains(WidgetState.focused)
                ? Colors.white.withValues(alpha: 0.1)
                : null,
          ),
          borderRadius: const BorderRadius.horizontal(
            left: Radius.circular(AppRadius.lg),
          ),
          child: Padding(
            padding: const EdgeInsets.only(
              left: AppSpace.s4,
              right: AppSpace.s3,
            ),
            child: SizedBox(
              height: 60,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  _Flag(country: country, size: 24),
                  const SizedBox(width: AppSpace.s2),
                  Text(
                    '+${country.dialCode}',
                    style: context.type.bodyStrong.copyWith(
                      color: Colors.white,
                      fontSize: 17,
                    ),
                  ),
                  const SizedBox(width: AppSpace.s1),
                  Icon(
                    LucideIcons.chevronDown,
                    size: 16,
                    color: Colors.white.withValues(alpha: 0.7),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A round flag with a faint rim, so dark and white flags both hold their
/// edge on the glass. Decorative: the country is always named beside it or
/// in its control's label.
class _Flag extends StatelessWidget {
  const _Flag({required this.country, required this.size});

  final Country country;
  final double size;

  @override
  Widget build(BuildContext context) {
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        foregroundDecoration: BoxDecoration(
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white.withValues(alpha: 0.28)),
        ),
        child: CountryFlag.fromCountryCode(
          country.isoCode,
          theme: ImageTheme(width: size, height: size, shape: const Circle()),
        ),
      ),
    );
  }
}

/// A quiet text link with an icon, on the waves.
class _GhostLink extends StatelessWidget {
  const _GhostLink({
    required this.label,
    required this.icon,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final color = Colors.white.withValues(alpha: 0.86);
    return Center(
      child: TextButton.icon(
        onPressed: onTap,
        icon: Icon(icon, size: AppSize.iconSm, color: color),
        label: Text(
          label,
          style: context.type.subheadline.copyWith(
            color: color,
            fontWeight: FontWeight.w500,
          ),
        ),
        style: TextButton.styleFrom(
          minimumSize: const Size(0, AppSize.minTouch),
          padding: const EdgeInsets.symmetric(horizontal: AppSpace.s4),
          shape: const StadiumBorder(),
        ),
      ),
    );
  }
}

/// The country list: a dark frosted sheet with a search box and flags.
class _CountrySheet extends StatefulWidget {
  const _CountrySheet({required this.selected});

  final Country selected;

  @override
  State<_CountrySheet> createState() => _CountrySheetState();
}

class _CountrySheetState extends State<_CountrySheet> {
  final _query = TextEditingController();
  final _searchFocus = FocusNode();

  @override
  void initState() {
    super.initState();
    _query.addListener(() => setState(() {}));
    _searchFocus.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _query.dispose();
    _searchFocus.dispose();
    super.dispose();
  }

  /// By name, ISO code or calling code ("ban", "bd", "880", "+880").
  List<Country> get _matches {
    final q = _query.text.trim().toLowerCase().replaceFirst('+', '');
    if (q.isEmpty) return countries;
    return [
      for (final c in countries)
        if (c.name.toLowerCase().contains(q) ||
            c.isoCode.toLowerCase() == q ||
            c.dialCode.startsWith(q))
          c,
    ];
  }

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final media = MediaQuery.of(context);
    final matches = _matches;
    final muted = Colors.white.withValues(alpha: 0.64);

    return Padding(
      // Rises with the keyboard while searching.
      padding: EdgeInsets.only(bottom: media.viewInsets.bottom),
      child: ClipRRect(
        borderRadius: const BorderRadius.vertical(
          top: Radius.circular(AppRadius.xxl),
        ),
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 30, sigmaY: 30),
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [
                  const Color(0xFF1C1C1E).withValues(alpha: 0.92),
                  const Color(0xFF0A0A0A).withValues(alpha: 0.96),
                ],
              ),
              border: Border(
                top: BorderSide(color: Colors.white.withValues(alpha: 0.22)),
              ),
            ),
            child: SizedBox(
              height: media.size.height * 0.78 - media.viewInsets.bottom / 2,
              child: SafeArea(
                top: false,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const SizedBox(height: AppSpace.s2),
                    Center(
                      child: Container(
                        width: 36,
                        height: 4,
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.3),
                          borderRadius: BorderRadius.circular(AppRadius.pill),
                        ),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(
                        AppSpace.pageInset,
                        AppSpace.s2,
                        AppSpace.s2,
                        AppSpace.s2,
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Semantics(
                              header: true,
                              child: Text(
                                'Choose a country',
                                style: type.headline.copyWith(
                                  color: Colors.white,
                                ),
                              ),
                            ),
                          ),
                          IconButton(
                            tooltip: 'Close',
                            onPressed: () => Navigator.of(context).pop(),
                            icon: Icon(
                              LucideIcons.x,
                              size: AppSize.iconLg,
                              color: muted,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: AppSpace.pageInset,
                      ),
                      child: LiquidGlass(
                        radius: AppRadius.pill,
                        active: _searchFocus.hasFocus,
                        child: SizedBox(
                          height: AppSize.control,
                          child: Row(
                            children: [
                              const SizedBox(width: AppSpace.s4),
                              Icon(
                                LucideIcons.search,
                                size: AppSize.iconSm,
                                color: muted,
                              ),
                              Expanded(
                                child: Semantics(
                                  label: 'Search countries',
                                  child: TextField(
                                    controller: _query,
                                    focusNode: _searchFocus,
                                    textInputAction: TextInputAction.search,
                                    cursorColor: Colors.white,
                                    style: type.body.copyWith(
                                      color: Colors.white,
                                    ),
                                    decoration: InputDecoration(
                                      border: InputBorder.none,
                                      enabledBorder: InputBorder.none,
                                      focusedBorder: InputBorder.none,
                                      filled: false,
                                      hintText: 'Country or code',
                                      hintStyle: type.body.copyWith(
                                        color: Colors.white.withValues(
                                          alpha: 0.5,
                                        ),
                                      ),
                                      contentPadding:
                                          const EdgeInsets.symmetric(
                                            horizontal: AppSpace.s3,
                                            vertical: AppSpace.s3,
                                          ),
                                    ),
                                  ),
                                ),
                              ),
                              if (_query.text.isNotEmpty)
                                IconButton(
                                  tooltip: 'Clear search',
                                  onPressed: _query.clear,
                                  icon: Icon(
                                    LucideIcons.circleX,
                                    size: AppSize.iconSm,
                                    color: muted,
                                  ),
                                )
                              else
                                const SizedBox(width: AppSpace.s4),
                            ],
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: AppSpace.s2),
                    Expanded(
                      child: ListView(
                        keyboardDismissBehavior:
                            ScrollViewKeyboardDismissBehavior.onDrag,
                        padding: const EdgeInsets.fromLTRB(
                          AppSpace.s3,
                          AppSpace.s1,
                          AppSpace.s3,
                          AppSpace.s4,
                        ),
                        children: [
                          for (final country in matches)
                            _CountryRow(
                              country: country,
                              selected: country == widget.selected,
                              onTap: () => Navigator.of(context).pop(country),
                            ),
                          if (matches.isEmpty)
                            Padding(
                              padding: const EdgeInsets.all(AppSpace.s6),
                              child: Column(
                                children: [
                                  Icon(
                                    LucideIcons.globe,
                                    size: 28,
                                    color: muted,
                                  ),
                                  const SizedBox(height: AppSpace.s3),
                                  Text(
                                    'No country matches "${_query.text}".',
                                    textAlign: TextAlign.center,
                                    style: type.callout.copyWith(
                                      color: Colors.white,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          Padding(
                            padding: const EdgeInsets.fromLTRB(
                              AppSpace.s4,
                              AppSpace.s4,
                              AppSpace.s4,
                              0,
                            ),
                            child: Text(
                              'Not listed? Close this and type + and your '
                              'full number, with its country code.',
                              textAlign: TextAlign.center,
                              style: type.footnote.copyWith(color: muted),
                            ),
                          ),
                        ],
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

class _CountryRow extends StatelessWidget {
  const _CountryRow({
    required this.country,
    required this.selected,
    required this.onTap,
  });

  final Country country;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    return Semantics(
      button: true,
      selected: selected,
      label: '${country.name}, +${country.dialCode}',
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: Ink(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(AppRadius.md),
              color: selected
                  ? Colors.white.withValues(alpha: 0.1)
                  : Colors.transparent,
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 56),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: AppSpace.s3,
                  vertical: AppSpace.s2,
                ),
                child: Row(
                  children: [
                    _Flag(country: country, size: 28),
                    const SizedBox(width: AppSpace.s3),
                    Expanded(
                      child: Text(
                        country.name,
                        style: type.body.copyWith(
                          color: Colors.white,
                          fontWeight: selected
                              ? FontWeight.w600
                              : FontWeight.w400,
                        ),
                      ),
                    ),
                    Text(
                      '+${country.dialCode}',
                      style: type.callout.copyWith(
                        color: Colors.white.withValues(alpha: 0.64),
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    const SizedBox(width: AppSpace.s3),
                    SizedBox(
                      width: AppSize.iconMd,
                      child: selected
                          ? const Icon(
                              LucideIcons.check,
                              size: AppSize.iconMd,
                              color: Colors.white,
                            )
                          : null,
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
