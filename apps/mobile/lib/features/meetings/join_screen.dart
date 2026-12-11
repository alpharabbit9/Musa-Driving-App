import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/app_failure.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import 'data/meetings_api.dart';
import 'data/meetings_models.dart';
import 'meeting_widgets.dart';

/// S4: the student types the join code and the API checks every access
/// rule (account, code, group, bans, the join window, capacity). A refusal
/// says why in plain English. Video ("Enter class") arrives in Phase 10.
class JoinScreen extends ConsumerStatefulWidget {
  const JoinScreen({super.key, required this.meetingId});

  final String meetingId;

  @override
  ConsumerState<JoinScreen> createState() => _JoinScreenState();
}

/// Letters and digits from the code alphabet, upper-case, with the dash
/// after four characters as the person types.
class _JoinCodeFormatter extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final raw = newValue.text.toUpperCase().replaceAll(RegExp('[^A-Z0-9]'), '');
    final clipped = raw.length > 8 ? raw.substring(0, 8) : raw;
    final text = clipped.length > 4
        ? '${clipped.substring(0, 4)}-${clipped.substring(4)}'
        : clipped;
    return TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
  }
}

class _JoinScreenState extends ConsumerState<JoinScreen> {
  final _code = TextEditingController();
  bool _checking = false;
  String? _error;
  JoinEligibility? _result;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _check() async {
    if (_checking) return;
    final code = _code.text.trim();
    if (code.replaceAll('-', '').length != 8) {
      setState(() {
        _error = 'Enter all 8 characters of the code.';
        _result = null;
      });
      return;
    }
    setState(() {
      _checking = true;
      _error = null;
    });
    try {
      final result = await ref
          .read(meetingsApiProvider)
          .checkJoin(widget.meetingId, code: code);
      if (!mounted) return;
      setState(() {
        _result = result;
        _error = result.reason?.isCodeProblem ?? false ? result.message : null;
      });
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _error = failure.userMessage);
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final detail = ref.watch(meetingProvider(widget.meetingId));
    final colors = context.colors;
    final type = context.type;
    final meeting = detail.value?.meeting;
    final result = _result;

    return Scaffold(
      appBar: AppBar(title: const Text('Join class')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(AppSpace.pageInset),
          children: [
            if (meeting != null) ...[
              Text(
                meeting.groupName,
                style: type.subheadline.copyWith(color: colors.textSecondary),
              ),
              const SizedBox(height: AppSpace.s1),
              Semantics(
                header: true,
                child: Text(meeting.title, style: type.title),
              ),
              const SizedBox(height: AppSpace.s1),
              Text(
                '${UkTime.shortDate(meeting.startsAt)}, ${timeRange(meeting)} '
                'UK time',
                style: type.body.copyWith(color: colors.textSecondary),
              ),
              const SizedBox(height: AppSpace.s6),
            ],
            AppTextField(
              label: 'Join code',
              controller: _code,
              hint: 'ABCD-EFGH',
              helper: 'Your instructor gives you this code.',
              error: _error,
              autofocus: true,
              keyboardType: TextInputType.visiblePassword,
              textInputAction: TextInputAction.go,
              inputFormatters: [_JoinCodeFormatter()],
              onChanged: (_) {
                if (_error != null || _result != null) {
                  setState(() {
                    _error = null;
                    _result = null;
                  });
                }
              },
              onSubmitted: (_) => _check(),
            ),
            const SizedBox(height: AppSpace.s5),
            AppButton(
              label: 'Check code',
              expand: true,
              loading: _checking,
              onPressed: _check,
            ),
            // Opacity only, so it suits reduced motion too; the card's
            // icon and title carry the result without the fade.
            AnimatedSwitcher(
              duration: AppMotion.standard,
              switchInCurve: AppMotion.easing,
              switchOutCurve: AppMotion.easing,
              child: result != null && !(result.reason?.isCodeProblem ?? false)
                  ? Padding(
                      key: ValueKey(result),
                      padding: const EdgeInsets.only(top: AppSpace.sectionGap),
                      child: _ResultCard(
                        result: result,
                        videoEnabled: detail.value?.videoEnabled ?? false,
                      ),
                    )
                  : const SizedBox.shrink(),
            ),
          ],
        ),
      ),
    );
  }
}

class _ResultCard extends StatelessWidget {
  const _ResultCard({required this.result, required this.videoEnabled});

  final JoinEligibility result;

  /// "Enter class" arrives with video (Phase 10); until then, say so.
  final bool videoEnabled;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final ok = result.eligible;
    final waiting = result.reason == JoinDenial.notOpenYet;
    final (icon, background, foreground) = ok
        ? (LucideIcons.circleCheck, colors.successBg, colors.successText)
        : waiting
        ? (LucideIcons.clock, colors.infoBg, colors.infoText)
        : (LucideIcons.circleX, colors.dangerBg, colors.dangerText);
    final title = ok
        ? 'Code accepted'
        : waiting
        ? 'Not open yet'
        : 'You can’t join this class';
    final opensAt = result.opensAt;

    return Semantics(
      liveRegion: true,
      child: AppCard(
        color: background,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, size: AppSize.iconLg, color: foreground),
            const SizedBox(width: AppSpace.s3),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: type.headline.copyWith(color: foreground)),
                  const SizedBox(height: AppSpace.s1),
                  Text(
                    result.message,
                    style: type.body.copyWith(color: colors.textPrimary),
                  ),
                  if (waiting && opensAt != null) ...[
                    const SizedBox(height: AppSpace.s1),
                    Text(
                      'Opens ${UkTime.dateTime(opensAt)} UK time.',
                      style: type.body.copyWith(color: colors.textPrimary),
                    ),
                  ],
                  if (ok && !videoEnabled) ...[
                    const SizedBox(height: AppSpace.s2),
                    Text(
                      'Joining the video class from the app is coming in a '
                      'later update.',
                      style: type.footnote.copyWith(
                        color: colors.textSecondary,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
