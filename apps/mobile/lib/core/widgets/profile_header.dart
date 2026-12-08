import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'status_pill.dart';

/// Avatar, name, supporting line and an optional role/status pill
/// (Design.md §7.7). Without a photo it shows the person's initials.
class ProfileHeader extends StatelessWidget {
  const ProfileHeader({
    super.key,
    required this.name,
    this.subtitle,
    this.photo,
    this.pill,
  });

  final String name;

  /// e.g. "+44 7700 900123" or "Student".
  final String? subtitle;
  final ImageProvider? photo;
  final StatusPill? pill;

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

    final avatar = SizedBox.square(
      dimension: AppSize.avatar,
      child: DecoratedBox(
        // Image outline: pure black/white at 10% (better-ui), never tinted.
        position: DecorationPosition.foreground,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          border: photo == null ? null : Border.all(color: colors.imageOutline),
        ),
        child: ClipOval(
          child: photo != null
              ? Image(image: photo!, fit: BoxFit.cover)
              : ColoredBox(
                  color: colors.surfaceTertiary,
                  child: Center(
                    child: Text(
                      initialsOf(name),
                      style: type.headline.copyWith(
                        color: colors.textSecondary,
                      ),
                    ),
                  ),
                ),
        ),
      ),
    );

    return Row(
      children: [
        ExcludeSemantics(child: avatar),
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
