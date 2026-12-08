import 'package:flutter/widgets.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';

/// Scales its child to 0.96 while a pointer is down (150ms, ease-out).
///
/// - Never scales when [enabled] is false (better-ui: disabled never scales).
/// - Skipped entirely under the OS reduce-motion setting; the child's own
///   colour/opacity pressed state still gives feedback.
/// - Scale is a paint transform, so it never shifts surrounding layout.
///
/// It only observes pointers; taps, focus and semantics stay with the child.
class PressableScale extends StatefulWidget {
  const PressableScale({super.key, required this.child, this.enabled = true});

  final Widget child;
  final bool enabled;

  @override
  State<PressableScale> createState() => _PressableScaleState();
}

class _PressableScaleState extends State<PressableScale> {
  bool _pressed = false;

  void _set(bool value) {
    if (_pressed != value) setState(() => _pressed = value);
  }

  @override
  void didUpdateWidget(PressableScale oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.enabled) _pressed = false;
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.enabled || context.reduceMotion) return widget.child;

    return Listener(
      onPointerDown: (_) => _set(true),
      onPointerUp: (_) => _set(false),
      onPointerCancel: (_) => _set(false),
      child: AnimatedScale(
        scale: _pressed ? AppMotion.pressScale : 1,
        duration: AppMotion.press,
        curve: Curves.easeOut,
        child: widget.child,
      ),
    );
  }
}
