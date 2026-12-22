import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'person_avatar.dart';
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
    this.photoUrl,
    this.pill,
    this.onPhotoTap,
    this.photoBusy = false,
  });

  final String name;

  /// e.g. "+44 7700 900123" or "Student".
  final String? subtitle;
  final String? photoUrl;
  final StatusPill? pill;

  /// Makes the avatar a button (with a camera badge) to change the photo.
  final VoidCallback? onPhotoTap;

  /// A photo is uploading: the avatar shows progress and can't be tapped.
  final bool photoBusy;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;

    Widget avatar = PersonAvatar(
      name: name,
      photoUrl: photoUrl,
      size: AppSize.avatar,
      busy: photoBusy,
    );

    if (onPhotoTap != null) {
      avatar = Semantics(
        button: true,
        enabled: !photoBusy,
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
                const Positioned(
                  right: -2,
                  bottom: -2,
                  child: PhotoBadge(icon: LucideIcons.camera),
                ),
              ],
            ),
          ),
        ),
      );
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

/// The small mark on an avatar that can be changed (camera) or added (plus).
class PhotoBadge extends StatelessWidget {
  const PhotoBadge({super.key, required this.icon, this.size = 22});

  final IconData icon;

  /// 22 on a profile avatar; larger on the sign-up photo.
  final double size;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: colors.surface,
        shape: BoxShape.circle,
        border: Border.all(color: colors.separator),
      ),
      child: Icon(icon, size: size * 0.55, color: colors.textPrimary),
    );
  }
}
