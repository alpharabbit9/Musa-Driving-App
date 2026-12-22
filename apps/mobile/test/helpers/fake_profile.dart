import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/features/profile/data/profile_api.dart';
import 'package:musa_theory/features/profile/photo_picker.dart';

/// A profile API over memory: the signed-in person's profile and photo.
class FakeProfileApi extends ProfileApi {
  FakeProfileApi() : super(Dio(), NoUploads());

  String? photoUrl;
  final uploads = <({Uint8List bytes, PhotoType type})>[];
  int removed = 0;
  Object? failUpload;

  /// The photo link an upload answers with.
  String uploadedUrl = 'https://storage.test/new.jpg';

  Profile _profile() => Profile(
    name: 'Amelia Clarke',
    phoneE164: '+447700900123',
    roles: const [Role.student],
    createdAt: DateTime(2026, 12, 1),
    photoUrl: photoUrl,
  );

  @override
  Future<Profile> fetch() async => _profile();

  @override
  Future<Profile> uploadPhoto(Uint8List bytes, PhotoType type) async {
    if (failUpload case final failure?) throw failure;
    uploads.add((bytes: bytes, type: type));
    photoUrl = uploadedUrl;
    return _profile();
  }

  @override
  Future<Profile> removePhoto() async {
    removed++;
    photoUrl = null;
    return _profile();
  }
}

class NoUploads implements PhotoUploader {
  @override
  Future<void> put(PhotoUploadTicket ticket, Uint8List bytes) async {}
}

/// Hands back [next] instead of opening the camera or the library.
class FakePhotoPicker implements PhotoPicker {
  Uint8List? next;
  final sources = <PhotoSource>[];

  @override
  Future<Uint8List?> pick(PhotoSource source) async {
    sources.add(source);
    return next;
  }
}
