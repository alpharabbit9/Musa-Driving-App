import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

/// Where a new profile photo comes from.
enum PhotoSource { camera, library }

/// Picks a photo and returns its bytes, already shrunk by the phone, or null
/// when the person cancels. Behind an interface so tests don't need a camera.
abstract interface class PhotoPicker {
  Future<Uint8List?> pick(PhotoSource source);
}

class ImagePickerPhotoPicker implements PhotoPicker {
  final _picker = ImagePicker();

  /// Plenty for a 96 px avatar on a 3x screen, and well under 2 MB.
  static const maxSide = 1024.0;

  @override
  Future<Uint8List?> pick(PhotoSource source) async {
    final file = await _picker.pickImage(
      source: source == PhotoSource.camera
          ? ImageSource.camera
          : ImageSource.gallery,
      maxWidth: maxSide,
      maxHeight: maxSide,
      imageQuality: 85,
      preferredCameraDevice: CameraDevice.front,
      // The iOS photo picker then needs no library permission.
      requestFullMetadata: false,
    );
    return file?.readAsBytes();
  }
}

final photoPickerProvider = Provider<PhotoPicker>(
  (ref) => ImagePickerPhotoPicker(),
);
