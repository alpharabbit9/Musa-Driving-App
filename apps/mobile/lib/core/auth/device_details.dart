import 'dart:io' show Platform;

import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'auth_models.dart';

/// App version as shown in Settings, e.g. "0.1.0 (1)".
final appVersionProvider = FutureProvider<String>((ref) async {
  try {
    final info = await PackageInfo.fromPlatform();
    return info.buildNumber.isEmpty
        ? info.version
        : '${info.version} (${info.buildNumber})';
  } on Object {
    return 'Unknown';
  }
});

/// What this device reports with a sign-in, so admins can tell devices apart
/// in the session list. Model and OS only: no identifiers.
final deviceDetailsProvider = FutureProvider<DeviceDetails>((ref) async {
  final appVersion = await ref.watch(appVersionProvider.future);
  try {
    if (kIsWeb) return DeviceDetails(platform: 'WEB', appVersion: appVersion);
    final plugin = DeviceInfoPlugin();
    if (Platform.isAndroid) {
      final android = await plugin.androidInfo;
      return DeviceDetails(
        platform: 'ANDROID',
        model: '${android.manufacturer} ${android.model}',
        osVersion: 'Android ${android.version.release}',
        appVersion: appVersion,
      );
    }
    if (Platform.isIOS) {
      final ios = await plugin.iosInfo;
      return DeviceDetails(
        platform: 'IOS',
        model: ios.utsname.machine,
        osVersion: '${ios.systemName} ${ios.systemVersion}',
        appVersion: appVersion,
      );
    }
  } on Object {
    // Fall through: device details are helpful, never required.
  }
  return DeviceDetails(
    platform: !kIsWeb && Platform.isIOS
        ? 'IOS'
        : !kIsWeb && Platform.isAndroid
        ? 'ANDROID'
        // Desktop development builds have no platform of their own.
        : 'WEB',
    appVersion: appVersion,
  );
});
