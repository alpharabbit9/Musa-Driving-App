import 'package:flutter/material.dart';

import 'app_colors.dart';

/// The background artwork behind every page (Musa Platinum UI): soft pearl
/// waves in light mode, obsidian waves with a silver edge light in dark.
///
/// It sits under the whole app (MaterialApp.builder), and routes built from
/// the theme's page transitions paint their own copy as well (see
/// [BackdropPageTransitionsBuilder]), so those stay opaque and the artwork
/// moves with its page while it slides.
/// It also opens a [BackdropGroup], so the glass cards on a page share one
/// backdrop read instead of each taking its own.
class AppBackdrop extends StatefulWidget {
  const AppBackdrop({super.key, required this.child});

  final Widget child;

  @override
  State<AppBackdrop> createState() => _AppBackdropState();
}

class _AppBackdropState extends State<AppBackdrop> {
  static bool _precached = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // Decode both themes' artwork up front, so a theme switch never shows
    // a frame of bare canvas while the other picture loads.
    if (!_precached) {
      _precached = true;
      for (final colors in const [AppColors.light, AppColors.dark]) {
        precacheImage(AssetImage(colors.backdropAsset), context);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).extension<AppColors>();
    if (colors == null) return widget.child;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: colors.canvas,
        image: DecorationImage(
          image: AssetImage(colors.backdropAsset),
          fit: BoxFit.cover,
          alignment: Alignment.topCenter,
        ),
      ),
      child: BackdropGroup(child: widget.child),
    );
  }
}

/// Wraps a platform page transition so every page carries [AppBackdrop].
class BackdropPageTransitionsBuilder extends PageTransitionsBuilder {
  const BackdropPageTransitionsBuilder(this.inner);

  final PageTransitionsBuilder inner;

  @override
  Duration get transitionDuration => inner.transitionDuration;

  @override
  Duration get reverseTransitionDuration => inner.reverseTransitionDuration;

  @override
  DelegatedTransitionBuilder? get delegatedTransition =>
      inner.delegatedTransition;

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) => inner.buildTransitions(
    route,
    context,
    animation,
    secondaryAnimation,
    AppBackdrop(child: child),
  );
}
