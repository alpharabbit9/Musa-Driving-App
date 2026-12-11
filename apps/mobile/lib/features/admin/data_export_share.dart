import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

/// Hands a person's data export to the phone's share sheet (save to Files,
/// email it to them, …). Behind an interface so tests don't open the sheet.
abstract interface class DataExportSharer {
  Future<void> share(Map<String, dynamic> export, {required String fileName});
}

class SharePlusDataExportSharer implements DataExportSharer {
  @override
  Future<void> share(
    Map<String, dynamic> export, {
    required String fileName,
  }) async {
    final bytes = Uint8List.fromList(
      utf8.encode(const JsonEncoder.withIndent('  ').convert(export)),
    );
    await SharePlus.instance.share(
      ShareParams(
        files: [XFile.fromData(bytes, mimeType: 'application/json')],
        fileNameOverrides: [fileName],
        subject: 'Personal data export',
      ),
    );
  }
}

final dataExportSharerProvider = Provider<DataExportSharer>(
  (ref) => SharePlusDataExportSharer(),
);

/// `musa-data-0193a1b2-2026-12-09.json`: the account id, not the name, so the
/// file name itself holds no personal data.
String exportFileName(String userId, DateTime now) {
  final id = userId.replaceAll('-', '');
  final short = id.length > 8 ? id.substring(0, 8) : id;
  final date = now.toIso8601String().substring(0, 10);
  return 'musa-data-$short-$date.json';
}
