import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';

import 'push_messaging.dart';

/// The notifications Android draws for this app (`ClassNotifications.kt`),
/// over the `musa/push` channel. Firebase knows nothing of them, so what was
/// tapped comes from here. On iOS nobody answers and everything is a no-op.
class DrawnNotifications {
  DrawnNotifications();

  static const _channel = MethodChannel('musa/push');

  /// Calls [opened] for each notification tapped while the app is running.
  void onOpened(void Function(PushMessage message) opened) {
    _channel.setMethodCallHandler((call) async {
      if (call.method != 'opened') return;
      final message = await takeOpened();
      if (message != null) opened(message);
    });
  }

  /// The tapped notification, once: the one that started the app, or the
  /// one [onOpened] was just told about.
  Future<PushMessage?> takeOpened() async {
    final said = await _invoke<String>('takeOpened');
    if (said == null) return null;
    final data = jsonDecode(said);
    return data is Map<String, dynamic> ? PushMessage.fromData(data) : null;
  }

  Future<void> dismissClass(String meetingId) =>
      _invoke<void>('dismissClass', meetingId);

  Future<T?> _invoke<T>(String method, [Object? arguments]) async {
    try {
      return await _channel.invokeMethod<T>(method, arguments);
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }
}
