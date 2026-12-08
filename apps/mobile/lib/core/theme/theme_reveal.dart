import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'theme_controller.dart';
import 'tokens/app_tokens.dart';

/// Wraps the whole app (in `MaterialApp.builder`) and plays the theme switch
/// described in plan.md §2.6:
///
/// 1. capture the current (old-theme) screen as an image,
/// 2. switch the theme underneath,
/// 3. lay the old image on top and cut a circle out of it that grows from
///    the bottom-left corner until it reaches the top-right corner.
///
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

  ui.Image? _snapshot;
  SystemUiOverlayStyle _oldOverlayStyle = SystemUiOverlayStyle.dark;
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

      setState(() {
        _snapshot = image;
        _reduceMotion = MediaQuery.disableAnimationsOf(context);
        // Keep the old status-bar icons until the circle has passed.
        _oldOverlayStyle = from == Brightness.dark
            ? SystemUiOverlayStyle.light
            : SystemUiOverlayStyle.dark;
      });
      // Make sure the snapshot is on screen before the theme changes under it.
      await WidgetsBinding.instance.endOfFrame;
      if (!mounted) return;

      final saved = controller.setMode(mode);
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
      return await boundary.toImage(
        pixelRatio: MediaQuery.devicePixelRatioOf(context),
      );
    } catch (_) {
      return null;
    }
  }

  @override
  void dispose() {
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
        RepaintBoundary(key: _boundaryKey, child: widget.child),
        if (snapshot != null)
          Positioned.fill(
            // The snapshot is a picture: it must never swallow taps.
            child: IgnorePointer(
              child: AnnotatedRegion<SystemUiOverlayStyle>(
                value: _oldOverlayStyle,
                child: AnimatedBuilder(
                  animation: _controller,
                  builder: (context, _) {
                    final image = RawImage(image: snapshot, fit: BoxFit.fill);
                    if (_reduceMotion) {
                      return Opacity(
                        opacity:
                            1 - Curves.easeOut.transform(_controller.value),
                        child: image,
                      );
                    }
                    final t = AppMotion.easeInOutStrong.transform(
                      _controller.value,
                    );
                    return ClipPath(
                      clipper: _RevealHoleClipper(t),
                      child: image,
                    );
                  },
                ),
              ),
            ),
          ),
      ],
    );
  }
}

/// Everything except a circle centred on the bottom-left corner. At
/// progress 1 the radius equals the screen diagonal, so the circle touches
/// the top-right corner exactly as the animation ends.
class _RevealHoleClipper extends CustomClipper<Path> {
  _RevealHoleClipper(this.progress);

  final double progress;

  @override
  Path getClip(Size size) {
    final maxRadius = math.sqrt(
      size.width * size.width + size.height * size.height,
    );
    return Path()
      ..fillType = PathFillType.evenOdd
      ..addRect(Offset.zero & size)
      ..addOval(
        Rect.fromCircle(
          center: Offset(0, size.height),
          radius: maxRadius * progress,
        ),
      );
  }

  @override
  bool shouldReclip(_RevealHoleClipper oldClipper) =>
      oldClipper.progress != progress;
}
