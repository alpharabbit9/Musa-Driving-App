import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'pressable_scale.dart';
import 'status_pill.dart';

/// Avatar, name, supporting line and an optional role/status pill
/// (Design.md §7.7). Without a photo, or while it can't load, it shows the
/// person's initials.
class ProfileHeader extends StatelessWidget {
  const ProfileHeader({
    super.key,
    required this.name,
    this.subtitle,
    this.photo,
    this.pill,
    this.onPhotoTap,
    this.photoBusy = false,
  });

  final String name;

  /// e.g. "+44 7700 900123" or "Student".
  final String? subtitle;
  final ImageProvider? photo;
  final StatusPill? pill;

  /// Makes the avatar a button (with a camera badge) to change the photo.
  final VoidCallback? onPhotoTap;

  /// A photo is uploading: the avatar shows progress and can't be tapped.
  final bool photoBusy;

  static String initialsOf(String name) {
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

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;

    final initials = ColoredBox(
      color: colors.surfaceTertiary,
      child: Center(
        child: Text(
          initialsOf(name),
          style: type.headline.copyWith(color: colors.textSecondary),
        ),
      ),
    );

    Widget avatar = SizedBox.square(
      dimension: AppSize.avatar,
      child: DecoratedBox(
        // Image outline: pure black/white at 10% (better-ui), never tinted.
        position: DecorationPosition.foreground,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          border: photo == null ? null : Border.all(color: colors.imageOutline),
        ),
        child: ClipOval(
          child: Stack(
            fit: StackFit.expand,
            children: [
              // Initials underneath: shown until the photo arrives, and if it
              // can't load.
              initials,
              if (photo != null)
                Image(
                  image: photo!,
                  fit: BoxFit.cover,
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
              if (photoBusy)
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
    );

    if (onPhotoTap != null) {
      avatar = Semantics(
        button: true,
        label: photoBusy ? 'Uploading photo' : 'Change profile photo',
        child: PressableScale(
          enabled: !photoBusy,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: photoBusy ? null : onPhotoTap,
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                avatar,
                Positioned(
                  right: -2,
                  bottom: -2,
                  child: Container(
                    width: 22,
                    height: 22,
                    decoration: BoxDecoration(
                      color: colors.surface,
                      shape: BoxShape.circle,
                      border: Border.all(color: colors.separator),
                    ),
                    child: Icon(
                      LucideIcons.camera,
                      size: 12,
                      color: colors.textPrimary,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    } else {
      avatar = ExcludeSemantics(child: avatar);
    }

    return Row(
      children: [
        avatar,
        const SizedBox(width: AppSpace.s4),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                name,
                style: type.title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                semanticsLabel: name,
              ),
              if (subtitle != null) ...[
                const SizedBox(height: 2),
                Text(
                  subtitle!,
                  style: type.callout.copyWith(color: colors.textSecondary),
                ),
              ],
              if (pill != null) ...[const SizedBox(height: AppSpace.s2), pill!],
            ],
          ),
        ),
      ],
    );
  }
}
