import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';

/// Layout shared by the sign-in and registration screens: a centred column,
/// at most 440 wide, that scrolls above the keyboard.
class AuthLayout extends StatelessWidget {
  const AuthLayout({super.key, required this.children, this.appBar});

  final List<Widget> children;
  final PreferredSizeWidget? appBar;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: appBar,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(
              horizontal: AppSpace.pageInset,
              vertical: AppSpace.s6,
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: children,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Screen heading with an optional supporting line.
class AuthHeading extends StatelessWidget {
  const AuthHeading({super.key, required this.title, this.message});

  final String title;
  final String? message;

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(header: true, child: Text(title, style: type.title)),
        if (message != null) ...[
          const SizedBox(height: AppSpace.s2),
          Text(
            message!,
            style: type.callout.copyWith(color: context.colors.textSecondary),
          ),
        ],
      ],
    );
  }
}

/// An information banner, e.g. why the person was signed out.
class NoticeBanner extends StatelessWidget {
  const NoticeBanner({
    super.key,
    required this.message,
    this.icon = LucideIcons.info,
  });

  final String message;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return Semantics(
      liveRegion: true,
      container: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: colors.infoBg,
          borderRadius: BorderRadius.circular(AppRadius.md),
        ),
        child: Padding(
          padding: const EdgeInsets.all(AppSpace.s4),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, size: AppSize.iconMd, color: colors.infoText),
              const SizedBox(width: AppSpace.s3),
              Expanded(
                child: Text(
                  message,
                  style: context.type.subheadline.copyWith(
                    color: colors.infoText,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
