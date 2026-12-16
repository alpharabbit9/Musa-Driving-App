import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Opens this app's page in the phone's own Settings, so someone who turned
/// notifications (or the camera or microphone) off can turn them back on.
/// Android opens the app's notification settings (app info on Android 7) or
/// its app info page; iOS opens the app's notification settings (iOS 16+) or
/// its Settings page.
///
/// Implemented in `MainActivity.kt` and `AppDelegate.swift` on the
/// `musa/phone_settings` channel, so no plugin is needed.
class PhoneSettings {
  const PhoneSettings();

  static const _channel = MethodChannel('musa/phone_settings');

  /// True if the Settings page opened.
  Future<bool> openNotificationSettings() async {
    try {
      return await _channel.invokeMethod<bool>('openNotificationSettings') ??
          false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  /// The app's own Settings page (camera and microphone permissions).
  Future<bool> openAppSettings() async {
    try {
      return await _channel.invokeMethod<bool>('openAppSettings') ?? false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }
}

final phoneSettingsProvider = Provider<PhoneSettings>(
  (ref) => const PhoneSettings(),
);
