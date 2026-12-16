import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../network/app_failure.dart';
import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'state_views.dart';

/// Shows [value]'s data, or a loading or error state. Data already on
/// screen stays while it reloads after a change, so the screen never
/// flashes back to a spinner.
///
/// Motion (preventing a jarring change): when the content replaces the
/// spinner or the error, it fades in rising 8px (200ms, strong ease-out)
/// while the old state fades out faster (120ms). Data that is already
/// there on the first frame appears at once, and a reload never animates.
/// Under reduce motion it is a plain cross-fade.
class AsyncBody<T> extends StatelessWidget {
  const AsyncBody({
    super.key,
    required this.value,
    required this.builder,
    required this.onRetry,
    this.loadingLabel = 'Loading',
  });

  final AsyncValue<T> value;
  final Widget Function(BuildContext context, T data) builder;
  final VoidCallback onRetry;
  final String loadingLabel;

  @override
  Widget build(BuildContext context) {
    final Widget child;
    if (value.hasValue) {
      child = KeyedSubtree(
        key: const ValueKey('data'),
        child: builder(context, value.requireValue),
      );
    } else if (value.hasError) {
      final error = value.error;
      child = ErrorState(
        key: const ValueKey('error'),
        message: error is AppFailure
            ? error.userMessage
            : const UnexpectedFailure().userMessage,
        onRetry: onRetry,
      );
    } else {
      child = LoadingState(key: const ValueKey('loading'), label: loadingLabel);
    }

    final reduce = context.reduceMotion;
    return AnimatedSwitcher(
      duration: AppMotion.standard,
      reverseDuration: AppMotion.fast,
      switchInCurve: AppMotion.easeOutStrong,
      switchOutCurve: AppMotion.easeOutStrong,
      // Top-aligned, so a list doesn't jump while the spinner leaves.
      layoutBuilder: (current, previous) => Stack(
        alignment: Alignment.topCenter,
        children: [...previous, ?current],
      ),
      transitionBuilder: (child, animation) {
        final fade = FadeTransition(opacity: animation, child: child);
        // Only the arriving content rises; states leaving just fade.
        if (reduce || child.key != const ValueKey('data')) return fade;
        return AnimatedBuilder(
          animation: animation,
          // A paint transform: nothing around it is laid out again.
          builder: (context, faded) => Transform.translate(
            offset: Offset(0, 8 * (1 - animation.value)),
            child: faded,
          ),
          child: fade,
        );
      },
      child: child,
    );
  }
}
