import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/app_failure.dart';
import '../../core/router/join_link.dart';
import '../../core/router/routes.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/utils/uk_time.dart';
import '../../core/widgets/widgets.dart';
import 'data/meetings_api.dart';
import 'data/meetings_models.dart';
import 'meeting_widgets.dart';
import 'meetings_screen.dart';

/// S4: the person types the join code and the API checks every access
/// rule (account, code, group, bans, the join window, capacity). A refusal
/// says why in plain English. Once the code is accepted, "Enter class"
/// opens the video room with the code (Phase 10).
///
/// Opened from a class, the code is for that class ([meetingId]). Opened as
/// "Join with a code" (Phase 13), the code finds the class; a class link
/// that opened the app lands here too and is checked straight away.
class JoinScreen extends ConsumerStatefulWidget {
  const JoinScreen({super.key, this.meetingId});

  final String? meetingId;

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
  late final JoinLinks _links;

  bool get _findsClass => widget.meetingId == null;

  @override
  void initState() {
    super.initState();
    _links = ref.read(joinLinksProvider);
    if (_findsClass) {
      // Another link can be tapped while this screen is open.
      _links.addListener(_useLinkSoon);
      _useLinkSoon();
    }
  }

  @override
  void dispose() {
    _links.removeListener(_useLinkSoon);
    _code.dispose();
    super.dispose();
  }

  /// After this frame: links arrive while the router is working.
  void _useLinkSoon() {
    if (!_links.waiting) return;
    WidgetsBinding.instance
      ..addPostFrameCallback((_) {
        if (!mounted || !_links.waiting) return;
        final code = _links.take();
        if (code == null) {
          setState(() {
            _code.clear();
            _result = null;
            _error =
                'That link doesn’t have a full code. Type the code from your '
                'instructor instead.';
          });
          return;
        }
        _code.text = code;
        unawaited(_check());
      })
      ..ensureVisualUpdate();
  }

  Future<void> _check() async {
    if (_checking) return;
    final meetingId = widget.meetingId;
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
      _result = null;
    });
    final api = ref.read(meetingsApiProvider);
    try {
      final result = meetingId == null
          ? await api.joinByCode(code)
          : await api.checkJoin(meetingId, code: code);
      if (!mounted) return;
      final codeProblem = result.reason?.isCodeProblem ?? false;
      setState(() {
        _result = result;
        _error = codeProblem ? result.message : null;
      });
      // A wrong code keeps the keyboard up to fix it; any other answer
      // closes it so the result card underneath isn't covered.
      if (!codeProblem) FocusScope.of(context).unfocus();
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _error = failure.userMessage);
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final result = _result;
    final found = result?.meeting;
    // Only someone let in may read the class the code found.
    final id =
        widget.meetingId ?? ((result?.eligible ?? false) ? found?.id : null);
    final detail = id == null ? null : ref.watch(meetingProvider(id));
    final colors = context.colors;
    final type = context.type;
    final meeting = _findsClass ? null : detail?.value?.meeting;

    return Scaffold(
      appBar: AppBar(
        title: Text(_findsClass ? 'Join with a code' : 'Join class'),
      ),
      body: FormLayout(
        action: AppButton(
          label: 'Check code',
          expand: true,
          loading: _checking,
          onPressed: _check,
        ),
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
          if (_findsClass) ...[
            Text(
              'Enter the code for your class and we’ll find it for you.',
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
            // A link brings its own code: no keyboard over the answer.
            autofocus: !_links.waiting,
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
                      // The class by name: the code alone led here.
                      found: _findsClass ? found : null,
                      detail: detail,
                      onRetry: () => ref.invalidate(meetingProvider(id!)),
                      onOpen: () => context.pushReplacement(
                        Routes.classDetail(currentRole(ref), id!),
                      ),
                      onEnter: () => context.pushReplacement(
                        Routes.classRoom(currentRole(ref), id!),
                        extra: _code.text.trim(),
                      ),
                    ),
                  )
                : const SizedBox.shrink(),
          ),
        ],
      ),
    );
  }
}

class _ResultCard extends StatelessWidget {
  const _ResultCard({
    required this.result,
    required this.found,
    required this.detail,
    required this.onRetry,
    required this.onOpen,
    required this.onEnter,
  });

  final JoinEligibility result;

  /// The class, when this card has to say which one it is.
  final JoinedMeeting? found;

  /// Says whether video is switched on. Null when the person can't join.
  final AsyncValue<MeetingDetail>? detail;
  final VoidCallback onRetry;

  /// The class's page: where a host starts it.
  final VoidCallback onOpen;
  final VoidCallback onEnter;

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
    final live = result.meetingStatus == MeetingStatus.live;
    final hostStarts = result.asHost && !live;
    final loaded = detail?.value;
    final videoEnabled = loaded?.videoEnabled ?? false;
    final failed = loaded == null && (detail?.hasError ?? false);
    final found = this.found;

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
                  if (found != null) ...[
                    const SizedBox(height: AppSpace.s2),
                    Text(found.title, style: type.bodyStrong),
                    Text(
                      '${UkTime.shortDate(found.startsAt)}, '
                      '${UkTime.time(found.startsAt)}–'
                      '${UkTime.time(found.endsAt)} UK time',
                      style: type.footnote.copyWith(
                        color: colors.textSecondary,
                      ),
                    ),
                    const SizedBox(height: AppSpace.s1),
                  ],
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
                  if (ok && loaded == null) ...[
                    const SizedBox(height: AppSpace.s4),
                    AppButton(
                      label: failed ? 'Try again' : 'Enter class',
                      expand: true,
                      loading: !failed,
                      onPressed: onRetry,
                    ),
                  ],
                  if (ok && videoEnabled && hostStarts) ...[
                    const SizedBox(height: AppSpace.s4),
                    AppButton(
                      label: 'Open class to start it',
                      icon: LucideIcons.play,
                      expand: true,
                      onPressed: onOpen,
                    ),
                  ],
                  if (ok && videoEnabled && !hostStarts) ...[
                    if (!live) ...[
                      const SizedBox(height: AppSpace.s1),
                      Text(
                        'The class hasn’t started yet. You can go in now '
                        'and wait; you’ll join as soon as it starts.',
                        style: type.footnote.copyWith(
                          color: colors.textSecondary,
                        ),
                      ),
                    ],
                    const SizedBox(height: AppSpace.s4),
                    AppButton(
                      label: 'Enter class',
                      icon: LucideIcons.logIn,
                      expand: true,
                      onPressed: onEnter,
                    ),
                  ],
                  if (ok && loaded != null && !videoEnabled) ...[
                    const SizedBox(height: AppSpace.s2),
                    Text(
                      'Video classes aren’t switched on yet. Your '
                      'instructor will tell you when they are.',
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
