import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../network/api_client.dart';
import '../network/app_failure.dart';

/// Which builds may still be used on this platform, as the server says.
@immutable
class VersionPolicy {
  const VersionPolicy({required this.minBuild, this.updateUrl});

  /// The oldest build allowed: the number after `+` in pubspec.yaml.
  final int minBuild;

  /// The app's store page, or null when the server has none.
  final Uri? updateUrl;
}

/// `GET /api/v1/app/versions`: public, so it works before signing in.
class VersionPolicyApi {
  VersionPolicyApi(this._dio);

  final Dio _dio;

  /// Throws an [AppFailure].
  Future<VersionPolicy> read() async {
    try {
      final response = await _dio.get<Map<String, dynamic>>(
        '/api/v1/app/versions',
      );
      final data = response.data?['data'] as Map<String, dynamic>;
      final ios = defaultTargetPlatform == TargetPlatform.iOS;
      final mine = data[ios ? 'ios' : 'android'] as Map<String, dynamic>;
      final url = Uri.tryParse(mine['updateUrl'] as String? ?? '');
      return VersionPolicy(
        minBuild: (mine['minBuild'] as num).toInt(),
        updateUrl: url != null && url.isScheme('https') ? url : null,
      );
    } catch (error) {
      throw mapDioException(error);
    }
  }
}

final versionPolicyApiProvider = Provider<VersionPolicyApi>(
  (ref) => VersionPolicyApi(ref.watch(dioProvider)),
);

/// This app's own build number, or null where there is none (the web demo).
final appBuildProvider = FutureProvider<int?>((ref) async {
  if (kIsWeb) return null;
  final info = await PackageInfo.fromPlatform();
  return int.tryParse(info.buildNumber);
});

/// Opens the store page outside the app. False if the phone couldn't.
final openUpdatePageProvider = Provider<Future<bool> Function(Uri url)>(
  (ref) => (url) async {
    try {
      return await launchUrl(url, mode: LaunchMode.externalApplication);
    } on Object {
      return false;
    }
  },
);

/// Whether this app is too old to use. Set to the policy that says so, or
/// null while it may be used ([updateDueProvider] decides when to show it).
///
/// Asked at launch and each time the app is opened again. If the server
/// can't be asked (offline, an error), the last answer stands, and that is
/// "may be used" at launch: a failed check must never lock anyone out.
class RequiredUpdate extends Notifier<VersionPolicy?> {
  Future<void>? _checking;

  @override
  VersionPolicy? build() {
    final lifecycle = AppLifecycleListener(onResume: () => unawaited(check()));
    ref.onDispose(lifecycle.dispose);
    unawaited(check());
    return null;
  }

  /// One request at a time; a second call waits for the first.
  Future<void> check() =>
      _checking ??= _check().whenComplete(() => _checking = null);

  Future<void> _check() async {
    try {
      final build = await ref.read(appBuildProvider.future);
      if (build == null || !ref.mounted) return;
      final policy = await ref.read(versionPolicyApiProvider).read();
      if (!ref.mounted) return;
      state = build < policy.minBuild ? policy : null;
    } on Object catch (error) {
      debugPrint('App version not checked: $error');
    }
  }
}

final requiredUpdateProvider = NotifierProvider<RequiredUpdate, VersionPolicy?>(
  RequiredUpdate.new,
);

/// True while a class room is on screen, so an update never interrupts a
/// class: the update screen waits until the person has left it.
class ClassRoomOpen extends Notifier<bool> {
  /// One room can open before the one it replaces has closed.
  int _open = 0;

  @override
  bool build() => false;

  void entered() => _change(1);
  void left() => _change(-1);

  void _change(int by) {
    _open += by;
    // The whole app may have closed with the room.
    if (ref.mounted) state = _open > 0;
  }
}

final classRoomOpenProvider = NotifierProvider<ClassRoomOpen, bool>(
  ClassRoomOpen.new,
);

/// Whether the update screen must show now.
final updateDueProvider = Provider<bool>(
  (ref) =>
      ref.watch(requiredUpdateProvider) != null &&
      !ref.watch(classRoomOpenProvider),
);
