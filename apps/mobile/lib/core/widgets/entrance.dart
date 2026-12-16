import 'package:flutter/widgets.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';

/// A subtle, once-only entrance for a chunk of content (Design.md §16.8,
/// better-ui "stagger infrequent entrances"): it fades in and rises 12px
/// over 300ms on an ease-out, [step] × 100ms after its screen first builds.
///
/// Only for a screen's first appearance (a dashboard's sections, the first
/// rows of a list): it never replays on rebuilds, scrolling or refreshes.
/// Under reduce motion it is an opacity fade only.
class Entrance extends StatefulWidget {
  const Entrance({super.key, required this.child, this.step = 0});

  final Widget child;

  /// Position in the sequence (0 = first). Capped, so long lists don't wait.
  final int step;

  @override
  State<Entrance> createState() => _EntranceState();
}

class _EntranceState extends State<Entrance>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;
  late final Animation<double> _curve;

  @override
  void initState() {
    super.initState();
    // The delay is the start of an Interval on one controller (not a
    // Timer), so the sequence is frame-driven: it settles in tests and
    // stops with the screen.
    final steps = widget.step.clamp(0, AppMotion.entranceMaxSteps);
    final delay = AppMotion.entranceStagger * steps;
    final total = delay + AppMotion.entrance;
    _controller = AnimationController(vsync: this, duration: total);
    _curve = CurvedAnimation(
      parent: _controller,
      curve: Interval(
        delay.inMicroseconds / total.inMicroseconds,
        1,
        curve: AppMotion.easeOutStrong,
      ),
    );
    _controller.forward();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final reduce = context.reduceMotion;
    return AnimatedBuilder(
      animation: _curve,
      // The child is built once and only repainted with new opacity/offset.
      child: widget.child,
      builder: (context, child) {
        final t = _curve.value;
        if (t == 1) return child!;
        return Opacity(
          opacity: t,
          child: reduce
              ? child
              : Transform.translate(
                  offset: Offset(0, (1 - t) * AppMotion.entranceOffset),
                  child: child,
                ),
        );
      },
    );
  }
}
