import 'package:flutter/widgets.dart';

import '../theme/app_theme.dart';

/// Draws a 2px focus-ring outline (WCAG 2.4.7) around its child while the
/// control inside has keyboard / switch-access focus. Touch users never see
/// it. Pass [FocusRingBuilder]'s callback to the control's `onFocusChange`.
class FocusRing extends StatefulWidget {
  const FocusRing({
    super.key,
    required this.builder,
    this.borderRadius = BorderRadius.zero,
  });

  final Widget Function(BuildContext context, ValueChanged<bool> onFocusChange)
  builder;
  final BorderRadius borderRadius;

  @override
  State<FocusRing> createState() => _FocusRingState();
}

class _FocusRingState extends State<FocusRing> {
  bool _focused = false;

  void _onFocusChange(bool focused) {
    if (focused != _focused) setState(() => _focused = focused);
  }

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      position: DecorationPosition.foreground,
      decoration: BoxDecoration(
        borderRadius: widget.borderRadius,
        border: _focused
            ? Border.all(color: context.colors.focusRing, width: 2)
            : null,
      ),
      child: widget.builder(context, _onFocusChange),
    );
  }
}
