import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import '../utils/uk_time.dart';
import '../widgets/widgets.dart';
import 'push_messaging.dart';

/// The push shown over the app right now, or null.
class PushBannerController extends Notifier<PushMessage?> {
  @override
  PushMessage? build() => null;

  void show(PushMessage message) => state = message;
  void hide() => state = null;
}

final pushBannerProvider = NotifierProvider<PushBannerController, PushMessage?>(
  PushBannerController.new,
);

/// Shows pushes that arrive while the app is open, sliding in from the top
/// over whichever screen is on (the phone itself stays quiet).
///
/// A class that has just started gets the same dark road card as the
/// phone's notification, with a Join button. Other news gets a small card.
/// It leaves by itself, or with the close button or a swipe up; with a
/// screen reader or switch control on, it waits.
class PushBannerHost extends ConsumerStatefulWidget {
  const PushBannerHost({super.key, required this.child, required this.onOpen});

  final Widget child;

  /// Opens what the push is about; [PushMessage.join] when they tapped Join.
  final void Function(PushMessage message) onOpen;

  @override
  ConsumerState<PushBannerHost> createState() => _PushBannerHostState();
}

class _PushBannerHostState extends ConsumerState<PushBannerHost>
    with SingleTickerProviderStateMixin {
  static const _classStays = Duration(seconds: 12);
  static const _newsStays = Duration(seconds: 6);

  late final AnimationController _entry = AnimationController(
    vsync: this,
    duration: AppMotion.springDuration,
    reverseDuration: AppMotion.standard,
  );
  late final _slide = CurvedAnimation(
    parent: _entry,
    curve: AppMotion.spring,
    reverseCurve: Curves.easeIn,
  );

  /// Kept while it slides out, after the provider has let go of it.
  PushMessage? _shown;
  Timer? _leave;
  double _drag = 0;

  @override
  void dispose() {
    _leave?.cancel();
    _slide.dispose();
    _entry.dispose();
    super.dispose();
  }

  void _onMessage(PushMessage? message) {
    _leave?.cancel();
    if (message == null) {
      unawaited(
        _entry.reverse().whenComplete(() {
          if (mounted && ref.read(pushBannerProvider) == null) {
            setState(() => _shown = null);
          }
        }),
      );
      return;
    }
    setState(() {
      _shown = message;
      _drag = 0;
    });
    if (message.isLiveClass) unawaited(HapticFeedback.mediumImpact());
    unawaited(_entry.forward());
    _leaveLater();
  }

  void _leaveLater() {
    _leave?.cancel();
    final message = _shown;
    if (message == null || MediaQuery.accessibleNavigationOf(context)) return;
    _leave = Timer(message.isLiveClass ? _classStays : _newsStays, _hide);
  }

  void _hide() => ref.read(pushBannerProvider.notifier).hide();

  void _open(PushMessage message) {
    _hide();
    widget.onOpen(message);
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(pushBannerProvider, (previous, next) => _onMessage(next));
    final message = _shown;
    return Stack(
      children: [
        widget.child,
        if (message != null)
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: SafeArea(
              bottom: false,
              child: Padding(
                padding: const EdgeInsets.all(AppSpace.s3),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 480),
                    child: _moving(context, _banner(message)),
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }

  /// Slides in from above the screen; only fades under reduce motion.
  Widget _moving(BuildContext context, Widget banner) {
    final reduce = context.reduceMotion;
    return AnimatedBuilder(
      animation: _slide,
      child: GestureDetector(
        onVerticalDragStart: (_) => _leave?.cancel(),
        onVerticalDragUpdate: (details) => setState(
          () => _drag = (_drag + details.delta.dy).clamp(-400.0, 0.0),
        ),
        onVerticalDragEnd: (details) {
          if (_drag < -24 || (details.primaryVelocity ?? 0) < -300) {
            _hide();
          } else {
            setState(() => _drag = 0);
            _leaveLater();
          }
        },
        child: banner,
      ),
      builder: (context, child) {
        final t = _slide.value;
        return Opacity(
          opacity: _entry.value.clamp(0, 1),
          child: Transform.translate(
            offset: Offset(0, _drag),
            child: reduce
                ? child
                : FractionalTranslation(
                    translation: Offset(0, -1.2 * (1 - t)),
                    child: child,
                  ),
          ),
        );
      },
    );
  }

  Widget _banner(PushMessage message) => Semantics(
    container: true,
    liveRegion: true,
    onDismiss: _hide,
    child: message.isLiveClass
        ? LiveClassBanner(
            message: message,
            onJoin: () => _open(message.joining()),
            onOpen: () => _open(message),
            onClose: _hide,
          )
        : NewsBanner(
            message: message,
            onOpen: () => _open(message),
            onClose: _hide,
          ),
  );
}

/// "Live now": the class's name, group and end time on the road artwork,
/// and a button to join it. Obsidian Glass in both themes, like the class
/// room it leads to and the phone's notification.
class LiveClassBanner extends StatelessWidget {
  const LiveClassBanner({
    super.key,
    required this.message,
    required this.onJoin,
    required this.onOpen,
    required this.onClose,
  });

  final PushMessage message;
  final VoidCallback onJoin;
  final VoidCallback onOpen;
  final VoidCallback onClose;

  static final _obsidian = AppTheme.dark();

  @override
  Widget build(BuildContext context) {
    return Theme(
      data: _obsidian,
      child: Builder(
        builder: (context) {
          final colors = context.colors;
          final type = context.type;
          final endsAt = message.endsAt;
          final details = [
            ?message.groupName,
            if (endsAt != null) 'until ${UkTime.time(endsAt)}',
          ].join(' · ');
          return _BannerCard(
            image: HeroCard.heroRoadImage,
            onTap: onOpen,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(
                AppSpace.s4,
                AppSpace.s1,
                AppSpace.s1,
                AppSpace.s4,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Row(
                    children: [
                      const Expanded(
                        child: Align(
                          alignment: Alignment.centerLeft,
                          child: StatusPill(
                            label: 'Live now',
                            tone: StatusTone.success,
                          ),
                        ),
                      ),
                      _CloseButton(onClose: onClose),
                    ],
                  ),
                  Padding(
                    padding: const EdgeInsets.only(right: AppSpace.s8),
                    child: Text(
                      message.meetingTitle ?? message.title ?? 'Class started',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: type.title.copyWith(color: colors.heroText),
                    ),
                  ),
                  if (details.isNotEmpty) ...[
                    const SizedBox(height: AppSpace.s1),
                    Padding(
                      padding: const EdgeInsets.only(right: AppSpace.s4),
                      child: Text(
                        details,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: type.subheadline.copyWith(
                          color: colors.heroTextSecondary,
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: AppSpace.s4),
                  Padding(
                    padding: const EdgeInsets.only(right: AppSpace.s3),
                    child: AppButton(
                      label: 'Join class',
                      icon: LucideIcons.video,
                      expand: true,
                      onPressed: onJoin,
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

/// Any other push: what it is about, in two or three lines. Tap to open.
class NewsBanner extends StatelessWidget {
  const NewsBanner({
    super.key,
    required this.message,
    required this.onOpen,
    required this.onClose,
  });

  final PushMessage message;
  final VoidCallback onOpen;
  final VoidCallback onClose;

  IconData get _icon => switch (message.type) {
    'meeting.reminder' => LucideIcons.alarmClock,
    'meeting.cancelled' => LucideIcons.calendarX,
    'meeting.rescheduled' => LucideIcons.calendarClock,
    'meeting.scheduled' => LucideIcons.calendarPlus,
    'announcement' => LucideIcons.megaphone,
    _ => LucideIcons.bell,
  };

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    final body = message.body;
    return _BannerCard(
      onTap: onOpen,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(
          AppSpace.s4,
          AppSpace.s3,
          AppSpace.s1,
          AppSpace.s3,
        ),
        child: Row(
          children: [
            GlassIconTile(icon: _icon),
            const SizedBox(width: AppSpace.s3),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    message.title ?? '',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: type.callout.copyWith(fontWeight: FontWeight.w600),
                  ),
                  if (body != null) ...[
                    const SizedBox(height: 2),
                    Text(
                      body,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: type.subheadline.copyWith(
                        color: context.colors.textSecondary,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            _CloseButton(onClose: onClose),
          ],
        ),
      ),
    );
  }
}

/// The floating surface: opaque, so it reads over any screen, with the
/// card rim and a lift. Optionally the road artwork behind the text.
class _BannerCard extends StatelessWidget {
  const _BannerCard({required this.child, required this.onTap, this.image});

  final Widget child;
  final VoidCallback onTap;
  final String? image;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final radius = BorderRadius.circular(AppRadius.card);
    return PressableScale(
      child: DecoratedBox(
        decoration: BoxDecoration(
          borderRadius: radius,
          // It floats over content, so it needs a lift in both themes.
          boxShadow: const [
            BoxShadow(
              color: Color(0x40000000),
              offset: Offset(0, 8),
              blurRadius: 28,
            ),
          ],
        ),
        child: ClipRRect(
          borderRadius: radius,
          child: Material(
            color: colors.surface,
            child: Stack(
              children: [
                if (image != null) ...[
                  Positioned.fill(
                    child: Image.asset(
                      image!,
                      fit: BoxFit.cover,
                      alignment: Alignment.centerRight,
                      excludeFromSemantics: true,
                    ),
                  ),
                  Positioned.fill(
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          colors: colors.heroScrim,
                          stops: const [0, 0.5, 0.92],
                        ),
                      ),
                    ),
                  ),
                ],
                InkWell(
                  onTap: onTap,
                  splashFactory: NoSplash.splashFactory,
                  overlayColor: WidgetStateProperty.resolveWith(
                    (states) => states.contains(WidgetState.pressed)
                        ? colors.textPrimary.withValues(alpha: 0.05)
                        : Colors.transparent,
                  ),
                  child: child,
                ),
                Positioned.fill(
                  child: IgnorePointer(
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        borderRadius: radius,
                        border: Border.all(color: colors.imageOutline),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// No tooltip: the banner sits above the navigator, where there is no
/// overlay to show one in.
class _CloseButton extends StatelessWidget {
  const _CloseButton({required this.onClose});

  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: 'Close',
    onTap: onClose,
    child: ExcludeSemantics(
      child: InkResponse(
        onTap: onClose,
        radius: AppSize.minTouch / 2,
        child: SizedBox.square(
          dimension: AppSize.minTouch,
          child: Icon(
            LucideIcons.x,
            size: AppSize.iconMd,
            color: context.colors.textSecondary,
          ),
        ),
      ),
    ),
  );
}
