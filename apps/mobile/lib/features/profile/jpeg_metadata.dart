import 'dart:typed_data';

/// Removes the location from a JPEG photo before it leaves the phone.
///
/// Phones write where a photo was taken into its EXIF data (the GPS block).
/// A profile photo taken at home would otherwise carry the home address to
/// everyone who can see it. Only the GPS block is emptied: the orientation
/// and the picture itself are untouched. Anything that isn't a well-formed
/// JPEG with EXIF is returned as it is.
Uint8List removeJpegLocation(Uint8List input) {
  if (input.length < 4 || input[0] != 0xff || input[1] != 0xd8) return input;
  final bytes = Uint8List.fromList(input);
  var pos = 2;
  while (pos + 4 <= bytes.length && bytes[pos] == 0xff) {
    final marker = bytes[pos + 1];
    // Start of scan: the metadata segments are all before it.
    if (marker == 0xda) break;
    final length = (bytes[pos + 2] << 8) | bytes[pos + 3];
    final segment = pos + 4;
    if (marker == 0xe1 && _isExif(bytes, segment)) {
      _emptyGpsBlock(bytes, segment + 6, pos + 2 + length);
    }
    pos += 2 + length;
  }
  return bytes;
}

bool _isExif(Uint8List b, int at) =>
    at + 6 <= b.length &&
    b[at] == 0x45 && // E
    b[at + 1] == 0x78 && // x
    b[at + 2] == 0x69 && // i
    b[at + 3] == 0x66 && // f
    b[at + 4] == 0 &&
    b[at + 5] == 0;

/// [tiff] is where the TIFF header starts; [end] where the segment ends.
void _emptyGpsBlock(Uint8List b, int tiff, int end) {
  if (tiff + 8 > end) return;
  final little = b[tiff] == 0x49 && b[tiff + 1] == 0x49; // "II"
  final big = b[tiff] == 0x4d && b[tiff + 1] == 0x4d; // "MM"
  if (!little && !big) return;
  final data = ByteData.sublistView(b, tiff, end);
  final endian = little ? Endian.little : Endian.big;
  int u16(int at) => data.getUint16(at, endian);
  int u32(int at) => data.getUint32(at, endian);

  final ifd0 = u32(4);
  if (ifd0 + 2 > data.lengthInBytes) return;
  final count = u16(ifd0);
  for (var i = 0; i < count; i++) {
    final entry = ifd0 + 2 + i * 12;
    if (entry + 12 > data.lengthInBytes) return;
    if (u16(entry) != 0x8825) continue; // GPSInfo pointer
    final gps = u32(entry + 8);
    if (gps + 2 > data.lengthInBytes) return;
    final gpsCount = u16(gps);
    // Zero every GPS entry and the count: readers then see no location.
    final gpsEnd = gps + 2 + gpsCount * 12;
    if (gpsEnd > data.lengthInBytes) return;
    for (var at = gps; at < gpsEnd; at++) {
      data.setUint8(at, 0);
    }
    return;
  }
}
