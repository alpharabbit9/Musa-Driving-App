import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'system_ui.dart';
import 'theme_controller.dart';
import 'tokens/app_tokens.dart';

/// Wraps the whole app (in `MaterialApp.builder`) and plays the theme switch
/// described in plan.md §2.6:
///
/// 1. capture the current (old-theme) screen as an image (on the GPU, so
///    there is no pause after the tap),
/// 2. lay it on top and switch the theme underneath,
/// 3. let that rebuild finish before the clock starts: it is the one heavy
///    frame of the switch, and timing the circle from it makes it jump,
/// 4. cut a soft-edged circle out of the old image that grows from the
///    bottom-left corner until its edge has passed the top-right corner.
///
/// The circle only repaints its own layer each frame; nothing rebuilds.
/// With the OS "reduce motion" setting on, the old image cross-fades out
/// instead. If the capture fails for any reason, the theme just switches.
class ThemeRevealHost extends ConsumerStatefulWidget {
  const ThemeRevealHost({super.key, required this.child});

  final Widget child;

  /// Switches to [mode], with the reveal when the visible theme changes.
  /// Works without a host too (tests, isolated widgets): it then just switches.
  static Future<void> switchTheme(
    BuildContext context,
    WidgetRef ref,
    ThemeMode mode,
  ) {
    final host = context.findAncestorStateOfType<_ThemeRevealHostState>();
    if (host != null) return host.switchTo(mode);
    return ref.read(themeControllerProvider.notifier).setMode(mode);
  }

  /// The old-theme picture laid over the app while a switch plays.
  @visibleForTesting
  static const overlayKey = ValueKey('theme-reveal-overlay');

  /// The circle (as opposed to the reduce-motion cross-fade).
  @visibleForTesting
  static const circleKey = ValueKey('theme-reveal-circle');

  /// True while a reveal is playing; controls ignore taps meanwhile.
  static bool isSwitching(BuildContext context) =>
      context.findAncestorStateOfType<_ThemeRevealHostState>()?._busy ?? false;

  @override
  ConsumerState<ThemeRevealHost> createState() => _ThemeRevealHostState();
}

class _ThemeRevealHostState extends ConsumerState<ThemeRevealHost>
    with SingleTickerProviderStateMixin {
  final _boundaryKey = GlobalKey();
  late final AnimationController _controller = AnimationController(vsync: this);
  late final CurvedAnimation _circle = CurvedAnimation(
    parent: _controller,
    curve: AppMotion.themeRevealCurve,
  );
  late final CurvedAnimation _fade = CurvedAnimation(
    parent: _controller,
    curve: Curves.easeOut,
  );

  ui.Image? _snapshot;
  SystemUiOverlayStyle _oldOverlayStyle = AppSystemUi.onLight;
  bool _reduceMotion = false;
  bool _busy = false;

  Future<void> switchTo(ThemeMode mode) async {
    final controller = ref.read(themeControllerProvider.notifier);
    final current = ref.read(themeControllerProvider);
    if (_busy || mode == current) return;

    final platform = MediaQuery.platformBrightnessOf(context);
    final from = resolveBrightness(current, platform);
    final to = resolveBrightness(mode, platform);
    if (from == to) {
      // Nothing visible changes (e.g. Dark → System while the phone is dark).
      await controller.setMode(mode);
      return;
    }

    _busy = true;
    try {
      final image = await _capture();
      if (!mounted) return;
      if (image == null) {
        await controller.setMode(mode);
        return;
      }

      _controller.value = 0;
      setState(() {
        _snapshot = image;
        _reduceMotion = MediaQuery.disableAnimationsOf(context);
        // Keep the old status-bar icons until the circle has passed.
        _oldOverlayStyle = AppSystemUi.forBrightness(from);
      });
      // Make sure the snapshot is on screen before the theme changes under it.
      await WidgetsBinding.instance.endOfFrame;
      if (!mounted) return;

      final saved = controller.setMode(mode);
      // The whole app rebuilds in the new theme here, hidden under the
      // snapshot. Start the clock only after that frame (and one more, for
      // the raster thread), so the first step of the circle is a small one.
      await WidgetsBinding.instance.endOfFrame;
      await WidgetsBinding.instance.endOfFrame;
      if (!mounted) return;

      _controller.duration = _reduceMotion
          ? AppMotion.themeRevealReduced
          : AppMotion.themeReveal;
      await _controller.forward(from: 0);
      await saved;
    } finally {
      final image = _snapshot;
      if (mounted) setState(() => _snapshot = null);
      image?.dispose();
      _busy = false;
    }
  }

  Future<ui.Image?> _capture() async {
    try {
      final boundary =
          _boundaryKey.currentContext?.findRenderObject()
              as RenderRepaintBoundary?;
      if (boundary == null || !boundary.hasSize) return null;
      final pixelRatio = MediaQuery.devicePixelRatioOf(context);
      try {
        // Stays on the GPU: no read-back, no wait.
        return boundary.toImageSync(pixelRatio: pixelRatio);
      } catch (_) {
        return await boundary.toImage(pixelRatio: pixelRatio);
      }
    } catch (_) {
      return null;
    }
  }

  @override
  void dispose() {
    _circle.dispose();
    _fade.dispose();
    _controller.dispose();
    _snapshot?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final snapshot = _snapshot;
    return Stack(
      alignment: Alignment.topLeft,
      fit: StackFit.expand,
      children: [
        // Status-bar icons for screens without an app bar (sign-in, the
        // waiting screen). Without this they keep whatever the last screen
        // set, e.g. white icons from the black splash on a light screen.
        // App bars and the splash set their own, which win over this.
        AnnotatedRegion<SystemUiOverlayStyle>(
          value: AppSystemUi.forBrightness(Theme.of(context).brightness),
          child: RepaintBoundary(key: _boundaryKey, child: widget.child),
        ),
        if (snapshot != null)
          Positioned.fill(
            // The snapshot is a picture: it must never swallow taps.
            child: IgnorePointer(
              child: AnnotatedRegion<SystemUiOverlayStyle>(
                value: _oldOverlayStyle,
                child: KeyedSubtree(
                  key: ThemeRevealHost.overlayKey,
                  child: _reduceMotion
                      ? FadeTransition(
                          opacity: ReverseAnimation(_fade),
                          child: RawImage(image: snapshot, fit: BoxFit.fill),
                        )
                      // Its own layer: each frame repaints only the circle.
                      : RepaintBoundary(
                          child: CustomPaint(
                            key: ThemeRevealHost.circleKey,
                            painter: _RevealPainter(
                              image: snapshot,
                              progress: _circle,
                            ),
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

/// The old-theme [image] with a circle cut out of it, centred on the
/// bottom-left corner. The circle's edge is feathered over [feather] logical
/// pixels so the two themes meet in a soft band rather than a hard,
/// stair-stepped line. At progress 1 the whole band has passed the
/// top-right corner, so the last of the old theme fades out instead of
/// vanishing in one frame.
class _RevealPainter extends CustomPainter {
  _RevealPainter({required this.image, required this.progress})
    : super(repaint: progress);

  final ui.Image image;
  final Animation<double> progress;

  static const double feather = 24;

  /// The erase mask's falloff across the feather: a smoothstep, so the band
  /// has no visible start or end line (a linear ramp shows both).
  static const _steps = [0.0, 0.25, 0.5, 0.75, 1.0];
  static final _colors = [
    for (final t in _steps) Color.fromRGBO(0, 0, 0, 1 - t * t * (3 - 2 * t)),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    final bounds = Offset.zero & size;
    final source = Rect.fromLTWH(
      0,
      0,
      image.width.toDouble(),
      image.height.toDouble(),
    );
    final picture = Paint()..filterQuality = FilterQuality.low;

    final diagonal = math.sqrt(
      size.width * size.width + size.height * size.height,
    );
    final radius = (diagonal + feather) * progress.value;
    if (radius <= 0) {
      canvas.drawImageRect(image, source, bounds, picture);
      return;
    }

    final centre = Offset(0, size.height);
    final solid = math.max(0.0, radius - feather) / radius;
    canvas
      ..saveLayer(bounds, Paint())
      ..drawImageRect(image, source, bounds, picture)
      // Erase the circle: fully inside, fading out across the feather.
      ..drawCircle(
        centre,
        radius,
        Paint()
          ..blendMode = BlendMode.dstOut
          ..shader = ui.Gradient.radial(
            centre,
            radius,
            [_colors.first, ..._colors],
            [0, for (final t in _steps) solid + (1 - solid) * t],
          ),
      )
      ..restore();
  }

  @override
  bool shouldRepaint(_RevealPainter oldDelegate) =>
      oldDelegate.image != image || oldDelegate.progress != progress;
}
