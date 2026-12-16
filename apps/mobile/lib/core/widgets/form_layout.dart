import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';

/// The frame for a form screen (Design.md §16.7): the fields scroll at the
/// top, and the screen's one action is pinned to the bottom edge, where
/// the thumb is, instead of floating mid-screen after the last field.
///
/// The space between them is the page's own breathing room rather than a
/// gap after a button. The pinned bar sits inside the body, so when the
/// keyboard opens (Scaffold resizes) it rides up above the keyboard and
/// stays reachable; under the role shell it stops above the floating tab
/// bar.
class FormLayout extends StatelessWidget {
  const FormLayout({
    super.key,
    required this.children,
    required this.action,
    this.note,
    this.padding = const EdgeInsets.fromLTRB(
      AppSpace.pageInset,
      AppSpace.s4,
      AppSpace.pageInset,
      AppSpace.s6,
    ),
    this.controller,
  });

  /// The fields.
  final List<Widget> children;

  /// The primary action, usually an expanded [AppButton].
  final Widget action;

  /// One short line under the action ("They sign in with a code…").
  final String? note;
  final EdgeInsetsGeometry padding;
  final ScrollController? controller;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return SafeArea(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            child: ListView(
              controller: controller,
              padding: padding,
              keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
              children: children,
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.pageInset,
              AppSpace.s3,
              AppSpace.pageInset,
              AppSpace.s4,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                action,
                if (note != null) ...[
                  const SizedBox(height: AppSpace.s3),
                  Text(
                    note!,
                    textAlign: TextAlign.center,
                    style: context.type.footnote.copyWith(
                      color: colors.textSecondary,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
