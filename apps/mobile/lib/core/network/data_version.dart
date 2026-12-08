import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Bumped after any change the app makes on the server (approving someone,
/// creating a course). Screens that show server data watch it, so every
/// list and summary reloads after a change, wherever it was made.
class DataVersion extends Notifier<int> {
  @override
  int build() => 0;

  void bump() => state++;
}

final dataVersionProvider = NotifierProvider<DataVersion, int>(DataVersion.new);
