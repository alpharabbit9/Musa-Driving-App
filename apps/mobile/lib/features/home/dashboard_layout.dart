import 'package:flutter/material.dart';

import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import '../notifications/notifications_screen.dart';

/// The frame shared by the three dashboards (Musa Platinum UI, Design.md
/// §16): a left-aligned "Home" title with round glass notification and
/// theme buttons, then a pull-to-refresh list over the background artwork
/// that scrolls on under the floating tab bar. Sections fade in, staggered,
/// on first appearance.
class DashboardLayout extends StatelessWidget {
  const DashboardLayout({
    super.key,
    required this.onRefresh,
    required this.children,
  });

  final Future<void> Function() onRefresh;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        centerTitle: false,
        titleSpacing: AppSpace.pageInset + AppSpace.s1,
        title: Text('Home', style: context.type.section),
        // Quick theme toggle on the dashboards (plan.md §2.6).
        actions: const [
          NotificationsBell(),
          SizedBox(width: AppSpace.s2),
          AppThemeToggle(),
          SizedBox(width: AppSpace.pageInset - AppSpace.s1),
        ],
      ),
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          onRefresh: onRefresh,
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: EdgeInsets.fromLTRB(
              AppSpace.pageInset,
              AppSpace.s4,
              AppSpace.pageInset,
              AppSpace.s8 + context.bottomInset,
            ),
            children: _staggered(children),
          ),
        ),
      ),
    );
  }
}

/// Each content chunk enters in turn (fade + 12px rise, 100ms apart) the
/// first time the dashboard appears; the spacers between them don't count.
List<Widget> _staggered(List<Widget> children) {
  var step = 0;
  return [
    for (final child in children)
      child is SizedBox ? child : Entrance(step: step++, child: child),
  ];
}

/// Space between dashboard sections.
const dashboardSectionGap = SizedBox(height: AppSpace.s8);

/// Space between cards in one section (Design.md §16: 16px card spacing,
/// a little tighter within a list).
const dashboardCardGap = SizedBox(height: AppSpace.s3);
