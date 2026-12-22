import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/app_failure.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'data/profile_api.dart';
import 'jpeg_metadata.dart';
import 'photo_picker.dart';

/// Choosing a profile photo, shared by My Profile and the sign-up step:
/// the sheet that asks where it comes from, picking it, and checking it
/// before upload.

enum PhotoAction { camera, library, remove }

/// Take a photo, choose one, or (with a photo already) remove it.
Future<PhotoAction?> showPhotoActionSheet(
  BuildContext context, {
  required bool hasPhoto,
}) {
  return showModalBottomSheet<PhotoAction>(
    context: context,
    // Above the floating tab bar, not under it.
    useRootNavigator: true,
    showDragHandle: true,
    builder: (context) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(
          AppSpace.pageInset,
          0,
          AppSpace.pageInset,
          AppSpace.s4,
        ),
        child: GroupedSection(
          header: 'Profile photo',
          footer:
              'People in your groups and classes, and the school, can see '
              'it. Location details are removed before it is uploaded.',
          children: [
            ListRow(
              title: 'Take a photo',
              leadingIcon: LucideIcons.camera,
              onTap: () => Navigator.pop(context, PhotoAction.camera),
              showChevron: false,
            ),
            ListRow(
              title: 'Choose from library',
              leadingIcon: LucideIcons.images,
              onTap: () => Navigator.pop(context, PhotoAction.library),
              showChevron: false,
            ),
            if (hasPhoto)
              ListRow(
                title: 'Remove photo',
                leadingIcon: LucideIcons.trash2,
                destructive: true,
                onTap: () => Navigator.pop(context, PhotoAction.remove),
                showChevron: false,
              ),
          ],
        ),
      ),
    ),
  );
}

/// Opens the camera or the library for [action] and returns the photo, or
/// null when the person cancels. When the phone refuses (usually access was
/// turned off in its settings), [say] explains and null is returned.
Future<Uint8List?> pickPhoto(
  WidgetRef ref,
  PhotoAction action,
  void Function(String) say,
) async {
  assert(action != PhotoAction.remove);
  try {
    return await ref
        .read(photoPickerProvider)
        .pick(
          action == PhotoAction.camera
              ? PhotoSource.camera
              : PhotoSource.library,
        );
  } on Object {
    say(
      action == PhotoAction.camera
          ? "Couldn't open the camera. Check camera access in your phone's settings."
          : "Couldn't open your photos. Check photo access in your phone's settings.",
    );
    return null;
  }
}

/// Checks a picked photo and strips its location. Throws an [AppFailure]
/// the person can read.
({Uint8List bytes, PhotoType type}) preparePhoto(Uint8List picked) {
  final type = PhotoType.sniff(picked);
  if (type == null) {
    throw const ApiFailure(
      statusCode: 0,
      code: 'PHOTO_TYPE',
      message: 'Choose a JPEG, PNG or WebP photo.',
    );
  }
  final bytes = type == PhotoType.jpeg ? removeJpegLocation(picked) : picked;
  if (bytes.length > maxPhotoBytes) {
    throw const ApiFailure(
      statusCode: 0,
      code: 'PHOTO_TOO_LARGE',
      message: 'That photo is too large. Choose a smaller one.',
    );
  }
  return (bytes: bytes, type: type);
}
