import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/auth/auth_models.dart';
import 'data/profile_api.dart';
import 'photo_choice.dart';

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
    final photo = preparePhoto(picked);
    final profile = await ref
        .read(profileApiProvider)
        .uploadPhoto(photo.bytes, photo.type);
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
