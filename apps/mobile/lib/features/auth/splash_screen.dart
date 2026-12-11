import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';

/// Launch: restores the saved session (secure storage → `GET /auth/me`),
/// then the router moves on. If the server cannot be reached, says so and
/// offers a retry without signing anyone out.
///
/// While it works, the screen is the client's dark splash artwork on pure
/// black, in light and dark mode alike (it is a brand moment, not a themed
/// page). It matches the native launch screen (`flutter_native_splash`: same
/// black, same artwork, same size, centred) so nothing jumps at the hand-off.
/// The failure state is an ordinary themed screen.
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
    return const SplashBrand();
  }
}

/// The black brand splash: badge, tagline and a thin progress bar.
class SplashBrand extends StatelessWidget {
  const SplashBrand({super.key});

  static const assetPath = 'assets/branding/splash_logo.png';

  /// The native launch screen shows the artwork at 1080 px / 4 = 270 dp wide
  /// (flutter_native_splash treats the source as the xxxhdpi image). The
  /// artwork's height follows its 1080 × 1101 pixel size.
  static const double logoWidth = 270;
  static const double logoHeight = logoWidth * 1101 / 1080;

  static const tagline = 'LEARN  •  PRACTICE  •  PASS';

  /// Letter spacing of the tagline. The last letter is followed by one gap too,
  /// so the line is nudged right by the same amount to look centred.
  static const double taglineSpacing = 3;

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final dpr = MediaQuery.devicePixelRatioOf(context);
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    return AnnotatedRegion<SystemUiOverlayStyle>(
      // Light status-bar and navigation icons on the black canvas.
      value: SystemUiOverlayStyle.light.copyWith(
        statusBarColor: Colors.transparent,
        systemNavigationBarColor: Colors.black,
      ),
      child: Scaffold(
        backgroundColor: Colors.black,
        body: LayoutBuilder(
          builder: (context, box) {
            // The badge is centred exactly like the native launch screen; the
            // tagline hangs below it.
            final logoBottom = (box.maxHeight + logoHeight) / 2;
            return Stack(
              children: [
                Center(
                  child: Image.asset(
                    assetPath,
                    width: logoWidth,
                    height: logoHeight,
                    cacheWidth: (logoWidth * dpr).round(),
                    filterQuality: FilterQuality.medium,
                    semanticLabel: 'Musa Driving Theory Training Center logo',
                  ),
                ),
                Positioned(
                  top: logoBottom + AppSpace.s6,
                  left: 0,
                  right: 0,
                  child: ExcludeSemantics(
                    child: Padding(
                      padding: const EdgeInsets.only(
                        left: AppSpace.pageInset + taglineSpacing,
                        right: AppSpace.pageInset,
                      ),
                      // One line always: it shrinks on a narrow phone or with
                      // large text instead of wrapping.
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          tagline,
                          softWrap: false,
                          style: type.footnote.copyWith(
                            // 70% white on black is about 11:1.
                            color: const Color(0xB3FFFFFF),
                            letterSpacing: taglineSpacing,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                Positioned(
                  bottom: bottomInset + AppSpace.s12,
                  left: 0,
                  right: 0,
                  child: const Center(child: SplashProgress()),
                ),
              ],
            );
          },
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
