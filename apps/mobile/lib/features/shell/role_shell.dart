import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';

/// Bottom-navigation shell for one role (Student, Instructor or Admin).
/// Tabs keep their place when switching; tapping the current tab again
/// returns it to its first screen.
///
/// The tab bar floats over the page (liquid glass, [AppBottomNav]). The
/// page's bottom safe-area inset grows by the bar's height, so a screen
/// that uses [SafeArea] simply stops above it; a scrolling screen can
/// instead keep its bottom inset ([SafeArea] with `bottom: false`) and pad
/// its list by `MediaQuery.paddingOf(context).bottom`, so its content
/// scrolls on underneath the glass and the last item still clears it.
class RoleShell extends StatelessWidget {
  const RoleShell({
    super.key,
    required this.navigationShell,
    required this.items,
  });

  final StatefulNavigationShell navigationShell;
  final List<AppNavItem> items;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    // The keyboard covers the bar's place; tuck it away while typing.
    final typing = media.viewInsets.bottom > 0;
    final reserved = typing ? 0.0 : AppBottomNav.reservedHeight(context);
    final reduce = context.reduceMotion;

    return Scaffold(
      // The tab screens handle the keyboard themselves.
      resizeToAvoidBottomInset: false,
      body: Stack(
        children: [
          MediaQuery(
            data: media.copyWith(
              padding: media.padding.copyWith(
                bottom: math.max(media.padding.bottom, reserved),
              ),
            ),
            child: navigationShell,
          ),
          Positioned(
            left: AppSpace.pageInset,
            right: AppSpace.pageInset,
            bottom: AppBottomNav.bottomGap(context),
            child: IgnorePointer(
              ignoring: typing,
              child: AnimatedOpacity(
                opacity: typing ? 0 : 1,
                duration: AppMotion.press,
                curve: AppMotion.easeOutStrong,
                child: AnimatedSlide(
                  offset: typing && !reduce
                      ? const Offset(0, 0.5)
                      : Offset.zero,
                  duration: reduce ? Duration.zero : AppMotion.press,
                  curve: AppMotion.easeOutStrong,
                  child: Center(
                    child: AppBottomNav(
                      items: items,
                      currentIndex: navigationShell.currentIndex,
                      onSelected: (index) => navigationShell.goBranch(
                        index,
                        initialLocation: index == navigationShell.currentIndex,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// A tab whose feature arrives in a later phase.
class PlaceholderTab extends StatelessWidget {
  const PlaceholderTab({
    super.key,
    required this.title,
    required this.message,
    required this.icon,
  });

  final String title;
  final String message;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SafeArea(
        child: EmptyState(
          title: 'Nothing here yet',
          message: message,
          icon: icon,
        ),
      ),
    );
  }
}
