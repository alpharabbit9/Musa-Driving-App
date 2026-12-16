import 'dart:ui' show Tristate;

import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';

/// Everything announced as a button must do something when a screen reader
/// activates it. A `Semantics(button: true)` over an `ExcludeSemantics` that
/// forgets its own `onTap` looks fine on screen and is dead in TalkBack and
/// VoiceOver.
const AccessibilityGuideline buttonsWorkGuideline = _ButtonsWork();

class _ButtonsWork extends AccessibilityGuideline {
  const _ButtonsWork();

  @override
  String get description => 'Enabled buttons have a tap action';

  @override
  Evaluation evaluate(WidgetTester tester) {
    var result = const Evaluation.pass();
    void visit(SemanticsNode node) {
      final data = node.getSemanticsData();
      final flags = data.flagsCollection;
      final acts = data.hasAction(SemanticsAction.tap);
      if (flags.isButton &&
          flags.isEnabled != Tristate.isFalse &&
          !flags.isHidden &&
          !acts) {
        result += Evaluation.fail(
          '"${data.label}" is a button without a tap\n',
        );
      }
      node.visitChildren((child) {
        visit(child);
        return true;
      });
    }

    for (final view in tester.binding.renderViews) {
      final root = view.owner?.semanticsOwner?.rootSemanticsNode;
      if (root != null) visit(root);
    }
    return result;
  }
}

/// The checks every screen must pass (Design.md §14, plan.md Phase 12).
Future<void> expectAccessible(WidgetTester tester) async {
  await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(tester, meetsGuideline(textContrastGuideline));
  await expectLater(tester, meetsGuideline(buttonsWorkGuideline));
}
