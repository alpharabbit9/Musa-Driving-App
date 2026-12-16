import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// `https://join.<domain>/join/ABCD-EFGH`, the link an instructor shares
/// (ADR-011). Android App Links and iOS Universal Links open the app with
/// it; the same address in a browser is the join website.
const joinLinkPrefix = '/join/';

/// The code in a class link's path, as `ABCD-EFGH`. Null when the path is
/// not a class link, or what follows isn't shaped like a code.
String? joinCodeFromPath(String path) {
  if (!path.startsWith(joinLinkPrefix)) return null;
  var tail = path.substring(joinLinkPrefix.length);
  try {
    tail = Uri.decodeComponent(tail);
  } on ArgumentError {
    return null;
  }
  final code = tail.toUpperCase().replaceAll(RegExp(r'[\s/-]'), '');
  if (!RegExp(r'^[A-Z0-9]{8}$').hasMatch(code)) return null;
  return '${code.substring(0, 4)}-${code.substring(4)}';
}

/// A class link that opened the app and hasn't been used yet.
///
/// The link can arrive before the person may use it: on the splash, signed
/// out, or waiting for approval. The router keeps it here until they are in,
/// then opens "Join with a code", which takes it: each link opens once. Only
/// in memory, like the sign-in challenge; a code is never written to disk.
class JoinLinks extends ChangeNotifier {
  bool _waiting = false;
  String? _code;

  /// A link opened the app and its screen hasn't been shown yet.
  bool get waiting => _waiting;

  /// Keeps the link at [path]. A link with no usable code still opens the
  /// screen, where the person can type it.
  void hold(String path) {
    _waiting = true;
    _code = joinCodeFromPath(path);
    notifyListeners();
  }

  /// The waiting link's code, once. Null when there is none.
  String? take() {
    final code = _code;
    _waiting = false;
    _code = null;
    return code;
  }
}

final joinLinksProvider = Provider<JoinLinks>((ref) {
  final links = JoinLinks();
  ref.onDispose(links.dispose);
  return links;
});
