import 'package:flutter/material.dart';
import 'package:livekit_client/livekit_client.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/theme/app_theme.dart';
import '../../../core/theme/tokens/app_tokens.dart';
import '../../../core/widgets/widgets.dart';
import 'room_model.dart';

/// The class room's building blocks (Design.md §16, Obsidian Glass): video
/// tiles, the focus stage with its strip, the paged grid and the control
/// bar. The room always draws in the dark theme so video stays the
/// brightest thing on screen.

/// One person's tile: their camera (or shared screen), or their photo.
/// A silver rim marks who is speaking; the name chip says when their
/// microphone is off.
class PersonTile extends StatelessWidget {
  const PersonTile({
    super.key,
    required this.person,
    this.showScreen = false,
    this.large = false,
  });

  final RoomPerson person;

  /// Draw the shared screen instead of the camera.
  final bool showScreen;

  /// The stage: bigger photo and corner radius.
  final bool large;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final track = showScreen ? person.screen : person.camera;
    final radius = BorderRadius.circular(large ? AppRadius.xl : AppRadius.md);
    final speaking = person.isSpeaking && !showScreen;

    final description = [
      person.label,
      if (person.isHost) 'host',
      if (showScreen)
        'shared screen'
      else
        person.hasCamera ? 'camera on' : 'camera off',
      if (!person.micOn) 'microphone off',
      if (speaking) 'speaking',
    ].join(', ');

    return Semantics(
      label: description,
      image: true,
      child: ExcludeSemantics(
        child: ClipRRect(
          borderRadius: radius,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: showScreen ? Colors.black : colors.surfaceSecondary,
            ),
            child: Stack(
              fit: StackFit.expand,
              children: [
                if (track != null)
                  VideoTrackRenderer(
                    track,
                    key: ValueKey(track.mediaStreamTrack.id),
                    fit: showScreen ? VideoViewFit.contain : VideoViewFit.cover,
                    // Your own front camera reads as a mirror, like any
                    // camera app; everyone else and shared screens don't.
                    mirrorMode: person.isLocal && !showScreen
                        ? VideoViewMirrorMode.auto
                        : VideoViewMirrorMode.off,
                  )
                else
                  Center(
                    child: PersonAvatar(
                      name: person.name,
                      photoUrl: person.photoUrl,
                      size: large ? 96 : 44,
                    ),
                  ),
                Positioned(
                  left: AppSpace.s2,
                  bottom: AppSpace.s2,
                  right: AppSpace.s2,
                  child: Align(
                    alignment: Alignment.bottomLeft,
                    child: NameChip(
                      text: showScreen
                          ? '${person.label} · screen'
                          : person.label,
                      // A strip tile has room for the name only; the People
                      // list says who the host is.
                      host: person.isHost && large,
                      micOff: !person.micOn && !showScreen,
                    ),
                  ),
                ),
                // The speaking rim sits on top of the video, inside the clip.
                IgnorePointer(
                  child: AnimatedContainer(
                    duration: AppMotion.standard,
                    curve: AppMotion.easing,
                    decoration: BoxDecoration(
                      borderRadius: radius,
                      border: Border.all(
                        color: speaking
                            ? colors.textPrimary
                            : colors.cardBorder,
                        width: speaking ? 2 : AppStroke.hairline,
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

/// The label on a tile: name, "Host", and a muted microphone. A dark
/// translucent pill so it reads over any picture.
class NameChip extends StatelessWidget {
  const NameChip({
    super.key,
    required this.text,
    this.host = false,
    this.micOff = false,
  });

  final String text;
  final bool host;
  final bool micOff;

  @override
  Widget build(BuildContext context) {
    final style = context.type.caption.copyWith(
      color: Colors.white,
      fontWeight: FontWeight.w500,
    );
    return DecoratedBox(
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.55),
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpace.s2,
          vertical: 3,
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (micOff) ...[
              const Icon(LucideIcons.micOff, size: 12, color: Colors.white),
              const SizedBox(width: AppSpace.s1),
            ],
            Flexible(
              child: Text(
                text,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: style,
              ),
            ),
            if (host) ...[
              const SizedBox(width: AppSpace.s1),
              Text('· Host', style: style.copyWith(color: Colors.white70)),
            ],
          ],
        ),
      ),
    );
  }
}

/// The focus layout: the stage large, everyone else in a strip under it.
/// The strip is built lazily, so tiles scrolled out of view have no
/// renderer and adaptive stream pauses their video.
class FocusLayout extends StatelessWidget {
  const FocusLayout({
    super.key,
    required this.people,
    required this.onStopSharing,
  });

  final List<RoomPerson> people;
  final VoidCallback onStopSharing;

  static const stripHeight = 112.0;

  @override
  Widget build(BuildContext context) {
    final stage = pickStage(people);
    final strip = stripPeople(people, stage);
    return Column(
      children: [
        Expanded(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpace.s3),
            child: switch (stage) {
              null => const SizedBox.shrink(),
              Stage(kind: StageKind.ownScreen) => _OwnScreenNotice(
                onStop: onStopSharing,
              ),
              Stage(:final kind, :final person) => PersonTile(
                person: person,
                showScreen: kind == StageKind.screen,
                large: true,
              ),
            },
          ),
        ),
        if (strip.isNotEmpty) ...[
          const SizedBox(height: AppSpace.s2),
          SizedBox(
            height: stripHeight,
            child: ListView.separated(
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.s3),
              scrollDirection: Axis.horizontal,
              itemCount: strip.length,
              separatorBuilder: (_, _) => const SizedBox(width: AppSpace.s2),
              itemBuilder: (context, i) => AspectRatio(
                aspectRatio: 3 / 4,
                child: PersonTile(
                  key: ValueKey(strip[i].identity),
                  person: strip[i],
                ),
              ),
            ),
          ),
        ],
      ],
    );
  }
}

class _OwnScreenNotice extends StatelessWidget {
  const _OwnScreenNotice({required this.onStop});

  final VoidCallback onStop;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    return GlassSurface(
      shadow: false,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpace.s6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const GlassIconTile(
                icon: LucideIcons.screenShare,
                size: AppSize.tileLg,
              ),
              const SizedBox(height: AppSpace.s4),
              Text(
                'You’re sharing your screen',
                style: type.headline,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: AppSpace.s1),
              Text(
                'Everyone in the class sees what’s on your screen, '
                'including notifications.',
                style: type.footnote.copyWith(color: colors.textSecondary),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: AppSpace.s4),
              AppButton.secondary(
                label: 'Stop sharing',
                icon: LucideIcons.screenShareOff,
                onPressed: onStop,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The grid layout: six tiles a page, swiped sideways. Only the page on
/// screen is built, so only its videos play.
class GridLayout extends StatefulWidget {
  const GridLayout({super.key, required this.people});

  final List<RoomPerson> people;

  @override
  State<GridLayout> createState() => _GridLayoutState();
}

class _GridLayoutState extends State<GridLayout> {
  final _pages = PageController();
  int _page = 0;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final pages = gridPages(orderPeople(widget.people));
    final current = _page.clamp(0, pages.isEmpty ? 0 : pages.length - 1);
    return Column(
      children: [
        Expanded(
          child: PageView.builder(
            controller: _pages,
            itemCount: pages.length,
            onPageChanged: (page) => setState(() => _page = page),
            itemBuilder: (context, index) => Padding(
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.s3),
              child: LayoutBuilder(
                builder: (context, box) {
                  const gap = AppSpace.s2;
                  final tileWidth = (box.maxWidth - gap) / 2;
                  final tileHeight = (box.maxHeight - gap * 2) / 3;
                  return GridView.count(
                    physics: const NeverScrollableScrollPhysics(),
                    crossAxisCount: 2,
                    mainAxisSpacing: gap,
                    crossAxisSpacing: gap,
                    childAspectRatio: tileWidth / tileHeight,
                    children: [
                      for (final person in pages[index])
                        PersonTile(
                          key: ValueKey(person.identity),
                          person: person,
                        ),
                    ],
                  );
                },
              ),
            ),
          ),
        ),
        if (pages.length > 1)
          Semantics(
            label: 'Page ${current + 1} of ${pages.length}',
            child: ExcludeSemantics(
              child: Padding(
                padding: const EdgeInsets.only(top: AppSpace.s2),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    for (var i = 0; i < pages.length; i++)
                      AnimatedContainer(
                        duration: context.reduceMotion
                            ? Duration.zero
                            : AppMotion.standard,
                        curve: AppMotion.easing,
                        margin: const EdgeInsets.symmetric(horizontal: 3),
                        width: i == current ? 16 : 6,
                        height: 6,
                        decoration: BoxDecoration(
                          color: i == current
                              ? context.colors.textPrimary
                              : context.colors.textTertiary,
                          borderRadius: BorderRadius.circular(AppRadius.pill),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
      ],
    );
  }
}

/// A round control with its label underneath. [off] draws the inverted
/// (light) fill used for a muted microphone or a camera that is off, so
/// the state shows without relying on colour alone (the icon changes too).
class RoomControl extends StatelessWidget {
  const RoomControl({
    super.key,
    required this.icon,
    required this.label,
    required this.semanticLabel,
    required this.onTap,
    this.off = false,
    this.toggled,
    this.badge = 0,
    this.overVideo = false,
  });

  final IconData icon;
  final String label;
  final String semanticLabel;
  final VoidCallback? onTap;
  final bool off;

  /// For switches (mic, camera, share): announced as on/off.
  final bool? toggled;

  /// Unread count (chat).
  final int badge;

  /// Drawn on top of video (the pre-join preview): the label uses the
  /// strongest text colour, over the preview's shade.
  final bool overVideo;

  static const double size = 52;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final enabled = onTap != null;
    final fill = off ? colors.textPrimary : colors.surfaceSecondary;
    final ink = off ? colors.canvas : colors.textPrimary;
    return Semantics(
      button: true,
      enabled: enabled,
      toggled: toggled,
      label: semanticLabel,
      // ExcludeSemantics drops the GestureDetector's own action, so the
      // screen-reader node needs one.
      onTap: onTap,
      child: ExcludeSemantics(
        child: Opacity(
          opacity: enabled ? 1 : 0.4,
          child: PressableScale(
            child: GestureDetector(
              onTap: onTap,
              behavior: HitTestBehavior.opaque,
              child: SizedBox(
                width: 60,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AnimatedContainer(
                      duration: AppMotion.standard,
                      curve: AppMotion.easing,
                      width: size,
                      height: size,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: fill,
                        border: Border.all(
                          color: colors.cardBorder,
                          width: AppStroke.hairline,
                        ),
                      ),
                      child: Center(
                        child: CountBadge(
                          count: badge,
                          child: Icon(icon, size: AppSize.iconMd, color: ink),
                        ),
                      ),
                    ),
                    const SizedBox(height: AppSpace.s1),
                    Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: context.type.caption.copyWith(
                        color: overVideo
                            ? colors.textPrimary
                            : colors.textSecondary,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A slim notice under the top bar: reconnecting, weak connection.
class RoomNotice extends StatelessWidget {
  const RoomNotice({
    super.key,
    required this.icon,
    required this.text,
    this.busy = false,
  });

  final IconData icon;
  final String text;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return Semantics(
      liveRegion: true,
      child: Container(
        margin: const EdgeInsets.fromLTRB(
          AppSpace.s3,
          0,
          AppSpace.s3,
          AppSpace.s2,
        ),
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpace.s3,
          vertical: AppSpace.s2,
        ),
        decoration: BoxDecoration(
          color: colors.warningBg,
          borderRadius: BorderRadius.circular(AppRadius.md),
        ),
        child: Row(
          children: [
            if (busy)
              SizedBox.square(
                dimension: AppSize.iconSm,
                child: CircularProgressIndicator(
                  strokeWidth: 2,
                  color: colors.warningText,
                ),
              )
            else
              Icon(icon, size: AppSize.iconSm, color: colors.warningText),
            const SizedBox(width: AppSpace.s2),
            Expanded(
              child: Text(
                text,
                style: context.type.footnote.copyWith(
                  color: colors.warningText,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
