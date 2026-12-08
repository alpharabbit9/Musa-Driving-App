import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/network/app_failure.dart';
import '../../core/network/data_version.dart';

/// Runs a change on the server, then tells every screen to reload and
/// confirms it in a snackbar. A failure shows the server's plain-English
/// message (for example "You can't suspend your own account").
///
/// Returns the result, or `null` when it failed.
Future<T?> runServerAction<T>(
  BuildContext context,
  WidgetRef ref, {
  required Future<T> Function() action,
  required String Function(T result) success,
}) async {
  final messenger = ScaffoldMessenger.of(context);
  try {
    final result = await action();
    ref.read(dataVersionProvider.notifier).bump();
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(success(result))));
    return result;
  } on AppFailure catch (failure) {
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(failure.userMessage)));
    return null;
  }
}
