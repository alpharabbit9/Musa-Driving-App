import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';

import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';

/// A pane of "liquid glass" for the sign-in screen's dark waves: frosted
/// (the waves blur behind it), a faint white body that is brighter at the
/// top-left where the light comes from, and a thin rim that catches the
/// light on two corners like the edge of a glass lens.
///
/// [active] (focus or press) brightens the body and rim; [error] tints the
/// rim with the danger colour. Both ease in rather than switching.
class LiquidGlass extends StatelessWidget {
  const LiquidGlass({
    super.key,
    required this.child,
    this.radius = AppRadius.lg,
    this.active = false,
    this.error = false,
    this.blur = 18,
  });

  final Widget child;
  final double radius;
  final bool active;
  final bool error;
  final double blur;

  @override
  Widget build(BuildContext context) {
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    final danger = context.colors.dangerText;
    final shape = BorderRadius.circular(radius);
    return TweenAnimationBuilder<double>(
      tween: Tween(end: active ? 1 : 0),
      duration: reduceMotion ? Duration.zero : AppMotion.standard,
      curve: AppMotion.easing,
      child: child,
      builder: (context, t, child) => CustomPaint(
        foregroundPainter: _RimPainter(
          radius: radius,
          t: t,
          tint: error ? danger : null,
        ),
        child: ClipRRect(
          borderRadius: shape,
          child: BackdropFilter(
            filter: ImageFilter.blur(sigmaX: blur, sigmaY: blur),
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [
                    Colors.white.withValues(alpha: 0.13 + 0.05 * t),
                    Colors.white.withValues(alpha: 0.05 + 0.03 * t),
                    Colors.white.withValues(alpha: 0.08 + 0.04 * t),
                  ],
                  stops: const [0, 0.55, 1],
                ),
              ),
              child: CustomPaint(
                painter: _SheenPainter(t: t),
                child: child,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The soft highlight across the top of the pane: light pooling on the
/// curved upper surface.
class _SheenPainter extends CustomPainter {
  const _SheenPainter({required this.t});

  final double t;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & Size(size.width, size.height * 0.55);
    canvas.drawRect(
      rect,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            Colors.white.withValues(alpha: 0.07 + 0.03 * t),
            Colors.white.withValues(alpha: 0),
          ],
        ).createShader(rect),
    );
  }

  @override
  bool shouldRepaint(_SheenPainter old) => old.t != t;
}

/// The rim: bright at the top-left and bottom-right, nearly gone between.
class _RimPainter extends CustomPainter {
  const _RimPainter({required this.radius, required this.t, this.tint});

  final double radius;
  final double t;

  /// Replaces the white rim (an error), at full strength all round.
  final Color? tint;

  @override
  void paint(Canvas canvas, Size size) {
    const width = 1.2;
    final rect = (Offset.zero & size).deflate(width / 2);
    final rrect = RRect.fromRectAndRadius(
      rect,
      Radius.circular(radius - width / 2),
    );
    final Shader shader;
    if (tint case final tint?) {
      shader = LinearGradient(
        colors: [tint, tint.withValues(alpha: 0.75), tint],
      ).createShader(rect);
    } else {
      // Unfocused: about 3:1 at the corners against the waves, so the field
      // edge is visible (WCAG 1.4.11); focused, close to white.
      shader = LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [
          Colors.white.withValues(alpha: 0.62 + 0.33 * t),
          Colors.white.withValues(alpha: 0.16 + 0.30 * t),
          Colors.white.withValues(alpha: 0.12 + 0.30 * t),
          Colors.white.withValues(alpha: 0.42 + 0.40 * t),
        ],
        stops: const [0, 0.35, 0.65, 1],
      ).createShader(rect);
    }
    canvas.drawRRect(
      rrect,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = width + 0.6 * t
        ..shader = shader,
    );
  }

  @override
  bool shouldRepaint(_RimPainter old) =>
      old.t != t || old.tint != tint || old.radius != radius;
}

/// The main action on the waves: a solid white liquid pill with a black
/// label, the brightest thing on screen after the logo. Presses sink
/// slightly; while [loading] it shows a spinner, keeps its size and
/// ignores taps.
class LiquidButton extends StatefulWidget {
  const LiquidButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.loading = false,
  });

  final String label;
  final VoidCallback? onPressed;

  /// Trailing icon (Lucide), e.g. an arrow for "go on".
  final IconData? icon;
  final bool loading;

  @override
  State<LiquidButton> createState() => _LiquidButtonState();
}

class _LiquidButtonState extends State<LiquidButton> {
  bool _pressed = false;
  bool _focused = false;

  bool get _enabled => widget.onPressed != null && !widget.loading;

  void _setPressed(bool value) {
    if (_pressed != value) setState(() => _pressed = value);
  }

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    const ink = Color(0xFF0A0A0A);
    final shape = BorderRadius.circular(AppRadius.pill);

    return Semantics(
      button: true,
      enabled: _enabled,
      label: widget.loading ? '${widget.label}, loading' : widget.label,
      excludeSemantics: true,
      onTap: _enabled ? widget.onPressed : null,
      // InkWell for keyboard and switch access (focus, Enter/Space); its own
      // ink is off, the press shows as the sink and the darker fill.
      child: InkWell(
        excludeFromSemantics: true,
        customBorder: const StadiumBorder(),
        splashFactory: NoSplash.splashFactory,
        overlayColor: const WidgetStatePropertyAll(Colors.transparent),
        onHighlightChanged: _setPressed,
        onFocusChange: (focused) => setState(() => _focused = focused),
        onTap: _enabled ? widget.onPressed : null,
        child: AnimatedScale(
          scale: _pressed ? 0.97 : 1,
          duration: reduceMotion ? Duration.zero : AppMotion.press,
          curve: AppMotion.easeOutStrong,
          child: AnimatedOpacity(
            opacity: widget.onPressed == null ? 0.5 : 1,
            duration: AppMotion.fast,
            child: Container(
              height: AppSize.control + 4,
              decoration: BoxDecoration(
                borderRadius: shape,
                // Lit from above: white at the top, a touch of grey below,
                // like a drop of milk glass.
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: _pressed
                      ? const [Color(0xFFE6E6E6), Color(0xFFCFCFCF)]
                      : const [Color(0xFFFFFFFF), Color(0xFFDADADA)],
                ),
                border: Border.all(color: const Color(0x99FFFFFF)),
                boxShadow: [
                  // Keyboard focus: a white ring clear of the edge.
                  if (_focused) ...const [
                    BoxShadow(color: Colors.white, spreadRadius: 4),
                    BoxShadow(color: Colors.black, spreadRadius: 2),
                  ],
                  BoxShadow(
                    color: Colors.white.withValues(
                      alpha: _pressed ? 0.06 : 0.14,
                    ),
                    blurRadius: 28,
                    spreadRadius: -6,
                    offset: const Offset(0, 8),
                  ),
                ],
              ),
              alignment: Alignment.center,
              child: widget.loading
                  ? const SizedBox.square(
                      dimension: 22,
                      child: CircularProgressIndicator(
                        strokeWidth: 2.4,
                        color: ink,
                      ),
                    )
                  : Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Flexible(
                          child: Text(
                            widget.label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: type.button.copyWith(
                              color: ink,
                              letterSpacing: 0.1,
                            ),
                          ),
                        ),
                        if (widget.icon != null) ...[
                          const SizedBox(width: AppSpace.s2),
                          Icon(widget.icon, size: AppSize.iconMd, color: ink),
                        ],
                      ],
                    ),
            ),
          ),
        ),
      ),
    );
  }
}
