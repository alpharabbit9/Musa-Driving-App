import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/router/splash_continued.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/app_typography.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'particle_logo.dart';
import '../../core/theme/system_ui.dart';

/// Launch: restores the saved session (secure storage → `GET /auth/me`)
/// while the client's badge builds itself from particles on the dark wave
/// background ([ParticleLogo]), in light and dark mode alike (a brand
/// moment, not a themed page). Once the badge is whole and the session is
/// known, Continue goes on to sign-in or the person's home; the router waits
/// for it ([splashContinuedProvider]). If the server cannot be reached, says
/// so and offers a retry without signing anyone out.
///
/// The native launch screen (`flutter_native_splash`) is the waves alone on
/// iOS and Android 11 and older, and plain black on Android 12+, so the
/// badge's first appearance is the burst. [SplashGate] holds Flutter's first
/// frame until the artwork and the particles are ready, so the burst starts
/// on the first frame. The failure state is an ordinary themed screen.
class SplashScreen extends ConsumerWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);

    if (auth case AuthRestoreFailed(:final failure)) {
      return Scaffold(
        body: SafeArea(
          child: ErrorState(
            title: "Couldn't connect",
            message: failure.userMessage,
            onRetry: () => ref.read(authControllerProvider.notifier).restore(),
          ),
        ),
      );
    }
    return SplashBrand(
      ready: auth is! AuthRestoring,
      onContinue: () => ref.read(splashContinuedProvider.notifier).proceed(),
    );
  }
}

/// Holds Flutter's first frame on the native launch screen until the
/// splash artwork is decoded (see [SplashScreen]).
///
/// [hold] runs just before `runApp`. The splash calls [release] once its
/// images are ready; if the first screen built is not the splash, it is
/// released straight after that frame, and never later than [timeout].
abstract final class SplashGate {
  static const timeout = Duration(seconds: 3);

  static bool _held = false;
  static bool _splashWaiting = false;

  static void hold() {
    if (_held) return;
    _held = true;
    final binding = WidgetsBinding.instance..deferFirstFrame();
    // After the first build: nothing to wait for unless the splash is there.
    binding.addPostFrameCallback((_) {
      if (!_splashWaiting) release();
    });
    Future<void>.delayed(timeout, release);
  }

  static void release() {
    if (!_held) return;
    _held = false;
    WidgetsBinding.instance.allowFirstFrame();
  }
}

/// The brand splash: the particle badge on the dark waves; once it is
/// whole, the tagline and Continue (or, while the session is still being
/// restored, a thin progress bar where Continue will be).
class SplashBrand extends StatefulWidget {
  const SplashBrand({super.key, this.ready = false, this.onContinue});

  /// The session is restored, so Continue can go somewhere.
  final bool ready;
  final VoidCallback? onContinue;

  /// The native splash artwork with its black made transparent (see
  /// tool/make_splash_assets.py): identical on black, no box on the waves.
  static const assetPath = 'assets/branding/splash_logo_alpha.png';

  /// Dark waves behind the badge, the same file the native launch screen
  /// uses (as PNG). Both stretch it to the screen, so they line up exactly.
  static const backgroundPath = 'assets/branding/splash_background.webp';

  /// The images exactly as [build] draws them, so precaching them fills the
  /// same cache entries the first frame reads.
  static ImageProvider backgroundImage() => const AssetImage(backgroundPath);
  static ImageProvider logoImage(double dpr) => ResizeImage.resizeIfNeeded(
    (logoWidth * dpr).round(),
    null,
    const AssetImage(assetPath),
  );

  /// The artwork is 1080 × 1101 px, shown 270 dp wide.
  static const double logoWidth = 270;
  static const double logoHeight = logoWidth * 1101 / 1080;
  static const logoSize = Size(logoWidth, logoHeight);

  static const logoLabel = 'Musa Driving Theory Training Center logo';

  static const tagline = 'LEARN  •  PRACTICE  •  PASS';

  /// Letter spacing of the tagline. The last letter is followed by one gap too,
  /// so the line is nudged right by the same amount to look centred.
  static const double taglineSpacing = 3;

  @override
  State<SplashBrand> createState() => _SplashBrandState();
}

class _SplashBrandState extends State<SplashBrand>
    with SingleTickerProviderStateMixin {
  bool _precached = false;
  bool _assembled = false;
  Future<ParticleField>? _field;

  /// Tagline and Continue entering once the badge is whole.
  late final AnimationController _entrance = AnimationController(
    vsync: this,
    duration: _entranceDuration,
  );
  static const _entranceDuration = Duration(milliseconds: 360);
  late final Animation<double> _taglineIn = CurvedAnimation(
    parent: _entrance,
    curve: const Interval(0, 0.78, curve: AppMotion.easeOutStrong),
  );
  late final Animation<double> _actionIn = CurvedAnimation(
    parent: _entrance,
    curve: const Interval(0.22, 1, curve: AppMotion.easeOutStrong),
  );

  @override
  void initState() {
    super.initState();
    SplashGate._splashWaiting = true;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_precached) return;
    _precached = true;
    final dpr = MediaQuery.devicePixelRatioOf(context);
    final field = _field = ParticleField.load(
      DefaultAssetBundle.of(context),
      SplashBrand.assetPath,
      size: SplashBrand.logoSize,
    );
    Future.wait<Object?>([
      precacheImage(SplashBrand.backgroundImage(), context),
      precacheImage(SplashBrand.logoImage(dpr), context),
      field.then<Object?>((f) => f, onError: (Object _) => null),
    ]).whenComplete(SplashGate.release);
  }

  @override
  void dispose() {
    SplashGate.release();
    _entrance.dispose();
    super.dispose();
  }

  void _onAssembled() {
    setState(() => _assembled = true);
    if (MediaQuery.disableAnimationsOf(context)) {
      _entrance.value = 1;
    } else {
      _entrance.forward();
    }
  }

  /// Fades in and rises [rise] dp.
  Widget _enter(Animation<double> animation, double rise, Widget child) {
    return AnimatedBuilder(
      animation: animation,
      child: child,
      builder: (context, child) => Opacity(
        opacity: animation.value,
        child: Transform.translate(
          offset: Offset(0, (1 - animation.value) * rise),
          child: child,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final dpr = MediaQuery.devicePixelRatioOf(context);
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    return AnnotatedRegion<SystemUiOverlayStyle>(
      // Light status-bar and navigation icons on the black canvas.
      value: AppSystemUi.onDark,
      child: Scaffold(
        backgroundColor: Colors.black,
        body: LayoutBuilder(
          builder: (context, box) {
            // The badge is centred; the tagline hangs below it.
            final logoBottom = (box.maxHeight + SplashBrand.logoHeight) / 2;
            return Stack(
              children: [
                // Stretched to the screen like the native launch screen's
                // background, so the hand-off is pixel for pixel.
                Positioned.fill(
                  child: Image(
                    image: SplashBrand.backgroundImage(),
                    fit: BoxFit.fill,
                    filterQuality: FilterQuality.medium,
                    excludeFromSemantics: true,
                  ),
                ),
                // Fills the screen so the burst and touches reach anywhere.
                Positioned.fill(
                  child: ParticleLogo(
                    field: _field!,
                    image: SplashBrand.logoImage(dpr),
                    logoSize: SplashBrand.logoSize,
                    semanticLabel: SplashBrand.logoLabel,
                    onAssembled: _onAssembled,
                  ),
                ),
                Positioned(
                  top: logoBottom + AppSpace.s6,
                  left: 0,
                  right: 0,
                  child: IgnorePointer(
                    child: _enter(_taglineIn, 6, _tagline(type)),
                  ),
                ),
                // Nothing to tap or read out until the badge is whole.
                if (_assembled)
                  Positioned(
                    bottom: bottomInset + AppSpace.s10,
                    left: AppSpace.pageInset,
                    right: AppSpace.pageInset,
                    child: _enter(_actionIn, 10, _action()),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _tagline(AppTypography type) {
    return ExcludeSemantics(
      child: Padding(
        padding: const EdgeInsets.only(
          left: AppSpace.pageInset + SplashBrand.taglineSpacing,
          right: AppSpace.pageInset,
        ),
        // One line always: it shrinks on a narrow phone or with large text
        // instead of wrapping.
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(
            SplashBrand.tagline,
            softWrap: false,
            style: type.footnote.copyWith(
              // 70% white on black is about 11:1.
              color: const Color(0xB3FFFFFF),
              letterSpacing: SplashBrand.taglineSpacing,
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
      ),
    );
  }

  /// Continue, or the progress bar in its place while the session is still
  /// being restored. A fixed height, so the swap moves nothing.
  Widget _action() {
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 420),
        child: SizedBox(
          height: AppSize.control,
          child: AnimatedSwitcher(
            duration: reduceMotion ? Duration.zero : AppMotion.standard,
            switchInCurve: AppMotion.easing,
            switchOutCurve: AppMotion.easing,
            child: widget.ready
                ? Theme(
                    // Always on black: the dark theme's primary button is the
                    // white one with a black label.
                    key: const ValueKey('continue'),
                    data: AppTheme.dark(),
                    child: AppButton(
                      label: 'Continue',
                      onPressed: widget.onContinue,
                      expand: true,
                    ),
                  )
                : const Center(
                    key: ValueKey('progress'),
                    child: SplashProgress(),
                  ),
          ),
        ),
      ),
    );
  }
}

/// A thin, indeterminate bar: a short bright segment slides along a dim track.
/// With reduced motion it stands still (a static segment in the middle), and
/// screen readers get "Signing you in" instead of a moving shape.
class SplashProgress extends StatefulWidget {
  const SplashProgress({super.key});

  static const double width = 96;
  static const double height = 3;
  static const double segment = 0.4;

  @override
  State<SplashProgress> createState() => _SplashProgressState();
}

class _SplashProgressState extends State<SplashProgress>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1400),
  );
  bool _reduceMotion = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final reduce = MediaQuery.disableAnimationsOf(context);
    if (reduce == _reduceMotion && _controller.isAnimating) return;
    _reduceMotion = reduce;
    if (reduce) {
      _controller.stop();
    } else {
      _controller.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Signing you in',
      liveRegion: true,
      child: ExcludeSemantics(
        child: SizedBox(
          width: SplashProgress.width,
          height: SplashProgress.height,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(AppRadius.pill),
            child: ColoredBox(
              // Visible track: 24% white is 3:1 against black, so the bar is
              // there even when its segment is not moving.
              color: const Color(0x3DFFFFFF),
              child: AnimatedBuilder(
                animation: _controller,
                builder: (context, _) {
                  final t = _reduceMotion
                      ? 0.5
                      : Curves.easeInOutCubic.transform(_controller.value);
                  return Align(
                    alignment: Alignment(-1 + 2 * t, 0),
                    child: FractionallySizedBox(
                      widthFactor: SplashProgress.segment,
                      // Full height: a ColoredBox with no child collapses to
                      // nothing under loose constraints.
                      heightFactor: 1,
                      child: const ColoredBox(color: Colors.white),
                    ),
                  );
                },
              ),
            ),
          ),
        ),
      ),
    );
  }
}
