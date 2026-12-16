import 'dart:io';

import 'package:flutter/painting.dart';

/// Drawn portraits (nobody real) for tests that show people's photos.
String testPhoto(String who) =>
    'https://storage.test/profile-photos/$who.png?signature=test';

/// What `PersonAvatar.debugImage` draws for [testPhoto].
ImageProvider testPhotoImage(String url) {
  final file = Uri.parse(url).pathSegments.last;
  final path = 'test/fixtures/photos/$file';
  return File(path).existsSync()
      ? MemoryImage(File(path).readAsBytesSync())
      : NetworkImage(url);
}

/// The people in the fakes who have added a photo; the rest show initials.
String? photoOf(String? name) => switch (name) {
  'Ben Ward' => testPhoto('ben'),
  'Amelia Clarke' => testPhoto('amelia'),
  'Sophie Clarke' => testPhoto('sophie'),
  _ => null,
};
