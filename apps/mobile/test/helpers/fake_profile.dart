import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/features/profile/data/profile_api.dart';

/// A profile API over memory: the signed-in person's profile and photo.
class FakeProfileApi extends ProfileApi {
  FakeProfileApi() : super(Dio(), NoUploads());

  String? photoUrl;
  final uploads = <({Uint8List bytes, PhotoType type})>[];
  int removed = 0;
  Object? failUpload;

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
    photoUrl = 'https://storage.test/new.jpg';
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
