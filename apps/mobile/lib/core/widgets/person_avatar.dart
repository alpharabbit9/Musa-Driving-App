import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';

/// One or two letters for someone without a photo.
String initialsOf(String name) {
  final parts = name
      .trim()
      .split(RegExp(r'\s+'))
      .where((p) => p.isNotEmpty)
      .toList();
  if (parts.isEmpty) return '?';
  final first = parts.first.characters.first;
  final last = parts.length > 1 ? parts.last.characters.first : '';
  return (first + last).toUpperCase();
}

/// Someone's profile photo in a circle, the same everywhere people appear:
/// lists, a class's host, attendance, the live room and profiles.
///
/// The initials sit underneath, so there is never an empty circle: they show
/// until the photo arrives, when there isn't one, and when it can't load.
/// Decorative: the person's name is always next to it.
class PersonAvatar extends StatelessWidget {
  const PersonAvatar({
    super.key,
    required this.name,
    this.photoUrl,
    this.size = AppSize.tile,
    this.busy = false,
  });

  final String name;

  /// The signed link from the API. Null without a photo.
  final String? photoUrl;
  final double size;

  /// A new photo is uploading.
  final bool busy;

  /// Tests draw a local picture here instead of downloading one.
  @visibleForTesting
  static ImageProvider Function(String url)? debugImage;

  /// Photos are decoded at one of two widths, so a person's photo in a list
  /// and in the People sheet is one entry in memory, not two.
  static const _small = 64.0;
  static const _large = 160.0;

  ImageProvider _image(BuildContext context, String url) {
    final width = size <= _small ? _small : _large;
    final ratio = MediaQuery.devicePixelRatioOf(context);
    return ResizeImage(
      debugImage?.call(url) ?? PersonPhoto(url),
      // Half as wide again, so a landscape photo still fills the circle.
      width: (width * ratio * 1.5).ceil(),
      policy: ResizeImagePolicy.fit,
    );
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final url = photoUrl;
    return ExcludeSemantics(
      child: SizedBox.square(
        dimension: size,
        child: DecoratedBox(
          // Image outline: pure black/white at 10% (better-ui), never tinted.
          position: DecorationPosition.foreground,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(color: colors.imageOutline),
          ),
          child: ClipOval(
            child: Stack(
              fit: StackFit.expand,
              children: [
                DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: [colors.iconTileTop, colors.iconTileBottom],
                    ),
                  ),
                  child: Center(
                    child: Text(
                      initialsOf(name),
                      // Part of the picture: it must stay inside the circle.
                      textScaler: TextScaler.noScaling,
                      maxLines: 1,
                      style: context.type.headline.copyWith(
                        fontSize: size * 0.36,
                        height: 1,
                        color: colors.textPrimary,
                      ),
                    ),
                  ),
                ),
                if (url != null)
                  Image(
                    image: _image(context, url),
                    fit: BoxFit.cover,
                    // Keeps the old picture while a re-signed link resolves.
                    gaplessPlayback: true,
                    frameBuilder: (context, child, frame, sync) => sync
                        ? child
                        : AnimatedOpacity(
                            opacity: frame == null ? 0 : 1,
                            duration: AppMotion.fast,
                            curve: Curves.easeOut,
                            child: child,
                          ),
                    errorBuilder: (context, error, stack) =>
                        const SizedBox.shrink(),
                  ),
                if (busy)
                  ColoredBox(
                    color: Colors.black.withValues(alpha: 0.35),
                    child: const Center(
                      child: SizedBox.square(
                        dimension: 20,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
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

/// A photo behind a signed link.
///
/// The API signs a new link on every request, so the same photo arrives
/// under a different address each time a list reloads. Only the part before
/// the signature says which photo it is, so that is what the image cache
/// goes by: the photo is downloaded once and doesn't flicker on refresh.
/// Changing the photo changes that part too.
@immutable
class PersonPhoto extends ImageProvider<PersonPhoto> {
  const PersonPhoto(this.url);

  final String url;

  String get _photo => url.split('?').first;

  @override
  Future<PersonPhoto> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture<PersonPhoto>(this);

  @override
  ImageStreamCompleter loadImage(PersonPhoto key, ImageDecoderCallback decode) {
    final source = NetworkImage(key.url);
    return source.loadImage(source, decode);
  }

  @override
  bool operator ==(Object other) =>
      other is PersonPhoto && other._photo == _photo;

  @override
  int get hashCode => _photo.hashCode;
}
