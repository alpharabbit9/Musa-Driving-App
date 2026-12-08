import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../network/app_failure.dart';
import 'state_views.dart';

/// Shows [value]'s data, or a loading or error state. Data already on
/// screen stays while it reloads after a change, so the screen never
/// flashes back to a spinner.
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
    if (value.hasValue) return builder(context, value.requireValue);
    if (value.hasError) {
      final error = value.error;
      return ErrorState(
        message: error is AppFailure
            ? error.userMessage
            : const UnexpectedFailure().userMessage,
        onRetry: onRetry,
      );
    }
    return LoadingState(label: loadingLabel);
  }
}
