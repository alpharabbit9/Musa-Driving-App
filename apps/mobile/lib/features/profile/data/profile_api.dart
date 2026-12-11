import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_api.dart';
import '../../../core/auth/auth_models.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/app_failure.dart';
import '../../../core/network/paged.dart';

/// The signed-in person's profile and photo (`/api/v1/users/me`, plan.md
/// Phase 8, A13). The photo goes straight from the phone to private storage
/// with a signed upload link; the API never sees the bytes.

/// Largest photo the API accepts, after the phone has resized it.
const maxPhotoBytes = 2 * 1024 * 1024;

/// The photo types the API accepts.
enum PhotoType {
  jpeg('image/jpeg'),
  png('image/png'),
  webp('image/webp');

  const PhotoType(this.mime);
  final String mime;

  /// What the first bytes of a file say it is, or null if it isn't one of
  /// the accepted types (the API checks the same way).
  static PhotoType? sniff(Uint8List bytes) {
    bool starts(List<int> magic) {
      if (bytes.length < magic.length) return false;
      for (var i = 0; i < magic.length; i++) {
        if (bytes[i] != magic[i]) return false;
      }
      return true;
    }

    if (starts(const [0xff, 0xd8, 0xff])) return jpeg;
    if (starts(const [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      return png;
    }
    if (bytes.length >= 12 &&
        String.fromCharCodes(bytes.sublist(0, 4)) == 'RIFF' &&
        String.fromCharCodes(bytes.sublist(8, 12)) == 'WEBP') {
      return webp;
    }
    return null;
  }
}

/// A signed upload: PUT the bytes to [url] with exactly [headers].
@immutable
class PhotoUploadTicket {
  const PhotoUploadTicket({
    required this.fileId,
    required this.url,
    required this.headers,
  });

  factory PhotoUploadTicket.fromJson(Map<String, dynamic> json) {
    final upload = json['upload'] as Map<String, dynamic>;
    return PhotoUploadTicket(
      fileId: json['fileId'] as String,
      url: upload['url'] as String,
      headers: {
        for (final entry in (upload['headers'] as Map).entries)
          entry.key as String: entry.value as String,
      },
    );
  }

  final String fileId;
  final String url;
  final Map<String, String> headers;
}

/// Sends the photo bytes to storage. Its own client: the API's sign-in token
/// must never go to the storage host.
abstract interface class PhotoUploader {
  Future<void> put(PhotoUploadTicket ticket, Uint8List bytes);
}

class DioPhotoUploader implements PhotoUploader {
  DioPhotoUploader([Dio? dio])
    : _dio =
          dio ??
          Dio(
            BaseOptions(
              connectTimeout: const Duration(seconds: 15),
              sendTimeout: const Duration(seconds: 60),
              receiveTimeout: const Duration(seconds: 30),
              responseType: ResponseType.plain,
            ),
          );

  final Dio _dio;

  @override
  Future<void> put(PhotoUploadTicket ticket, Uint8List bytes) async {
    try {
      await _dio.put<String>(
        ticket.url,
        // A stream with a fixed length, so Dio sends exactly these bytes
        // with the signed Content-Length (no chunked encoding).
        data: Stream<List<int>>.value(bytes),
        options: Options(headers: ticket.headers),
      );
    } on DioException catch (error) {
      if (error.type == DioExceptionType.badResponse) {
        // Storage answers in XML, not our envelope; the link expired or the
        // file doesn't match what was signed.
        throw const ApiFailure(
          statusCode: 422,
          code: 'UPLOAD_REJECTED',
          message: 'The photo could not be uploaded. Please try again.',
        );
      }
      throw mapDioException(error);
    }
  }
}

class ProfileApi with EnvelopeCalls {
  ProfileApi(this.dio, this._uploader);

  @override
  final Dio dio;
  final PhotoUploader _uploader;

  static const _base = '/api/v1/users/me';

  Future<Profile> fetch() async =>
      Profile.fromJson(await callData((dio) => dio.get<Object>(_base)));

  /// Asks for an upload link, uploads, then makes it the profile photo.
  Future<Profile> uploadPhoto(Uint8List bytes, PhotoType type) async {
    final ticket = PhotoUploadTicket.fromJson(
      await callData(
        (dio) => dio.post<Object>(
          '$_base/photo/upload-url',
          data: {'contentType': type.mime, 'sizeBytes': bytes.length},
        ),
      ),
    );
    await _uploader.put(ticket, bytes);
    return Profile.fromJson(
      await callData(
        (dio) =>
            dio.put<Object>('$_base/photo', data: {'fileId': ticket.fileId}),
      ),
    );
  }

  Future<Profile> removePhoto() async => Profile.fromJson(
    await callData((dio) => dio.delete<Object>('$_base/photo')),
  );
}

final photoUploaderProvider = Provider<PhotoUploader>(
  (ref) => DioPhotoUploader(),
);

final profileApiProvider = Provider<ProfileApi>(
  (ref) => ProfileApi(
    ref.watch(authedDioProvider),
    ref.watch(photoUploaderProvider),
  ),
);
