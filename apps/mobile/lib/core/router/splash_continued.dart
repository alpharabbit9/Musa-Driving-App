import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Whether the person has tapped Continue on the launch splash.
///
/// Until then the app stays on the splash, whatever the session turns out
/// to be ([authRedirect]); push notifications that opened the app wait too
/// (PushCoordinator). It is per launch: it is not saved.
final splashContinuedProvider = NotifierProvider<SplashContinued, bool>(
  SplashContinued.new,
);

class SplashContinued extends Notifier<bool> {
  /// [initial] is for tests that start past the splash.
  SplashContinued([this._initial = false]);

  final bool _initial;

  @override
  bool build() => _initial;

  void proceed() => state = true;
}
