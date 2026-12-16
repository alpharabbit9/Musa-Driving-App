import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_models.dart';
import '../../core/network/app_failure.dart';
import 'data/profile_api.dart';
import 'jpeg_metadata.dart';

/// The signed-in person's profile as `GET /users/me` returns it, with the
/// photo link. Changing the photo updates it in place.
class MyProfileController extends AsyncNotifier<Profile> {
  @override
  Future<Profile> build() {
    // Home shows it too, so never carry it over to the next person.
    ref.watch(
      authControllerProvider.select((s) => s is SignedIn ? s.me.userId : null),
    );
    return ref.watch(profileApiProvider).fetch();
  }

  /// Checks, cleans and uploads a picked photo. Throws an [AppFailure].
  Future<void> setPhoto(Uint8List picked) async {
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
    final profile = await ref.read(profileApiProvider).uploadPhoto(bytes, type);
    state = AsyncData(profile);
  }

  Future<void> removePhoto() async {
    final profile = await ref.read(profileApiProvider).removePhoto();
    state = AsyncData(profile);
  }
}

final myProfileProvider =
    AsyncNotifierProvider.autoDispose<MyProfileController, Profile>(
      MyProfileController.new,
    );
