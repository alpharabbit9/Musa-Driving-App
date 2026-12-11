import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/auth/auth_models.dart';
import 'package:musa_theory/core/monitoring/error_reporting.dart';
import 'package:musa_theory/core/utils/uk_time.dart';
import 'package:musa_theory/features/admin/data/admin_api.dart';
import 'package:musa_theory/features/admin/data/admin_notifications_api.dart';
import 'package:musa_theory/features/admin/data_export_share.dart';
import 'package:musa_theory/features/profile/data/profile_api.dart';
import 'package:musa_theory/features/profile/jpeg_metadata.dart';
import 'package:musa_theory/features/profile/photo_picker.dart';
import 'package:sentry_flutter/sentry_flutter.dart';

import '../helpers/fake_admin.dart';
import '../helpers/fake_auth.dart';
import '../helpers/fake_notifications.dart';

/// plan.md Phase 8: profile photos, the privacy notice, the admin's data
/// export and erasure, retention settings, and what leaves the phone.
void main() {
  setUpAll(UkTime.initialise);

  // ---------------------------------------------------------------------------
  group('profile photo', () {
    late FakeAuthApi auth;
    late FakeSecureStore store;
    late FakeProfileApi profile;
    late FakePhotoPicker picker;

    setUp(() {
      auth = FakeAuthApi();
      store = FakeSecureStore()..seedTokens();
      profile = FakeProfileApi();
      picker = FakePhotoPicker();
    });

    Future<void> openProfile(WidgetTester tester) async {
      tester.view.physicalSize = const Size(1200, 4000);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpMusaApp(
        auth,
        store,
        overrides: [
          profileApiProvider.overrideWithValue(profile),
          photoPickerProvider.overrideWithValue(picker),
        ],
      );
      await tapLabel(tester, 'Profile');
      expect(find.text('My profile'), findsOneWidget);
    }

    testWidgets('choose from the library: uploaded, then shown', (
      tester,
    ) async {
      picker.next = jpegWithLocation();
      await openProfile(tester);
      expect(find.text('Add'), findsOneWidget);

      await tapLabel(tester, 'Photo');
      expect(find.text('Take a photo'), findsOneWidget);
      expect(find.text('Remove photo'), findsNothing);
      await tapLabel(tester, 'Choose from library');

      expect(picker.sources, [PhotoSource.library]);
      expect(profile.uploads, hasLength(1));
      expect(profile.uploads.single.type, PhotoType.jpeg);
      // The location was removed before upload.
      expect(gpsEntryCount(profile.uploads.single.bytes), 0);
      expect(find.text('Photo updated'), findsOneWidget);
      expect(find.text('Change'), findsOneWidget);
    });

    testWidgets('a file that is not a photo is refused on the phone', (
      tester,
    ) async {
      picker.next = Uint8List.fromList('GIF89a not allowed'.codeUnits);
      await openProfile(tester);
      await tapLabel(tester, 'Photo');
      await tapLabel(tester, 'Choose from library');
      expect(profile.uploads, isEmpty);
      expect(find.text('Choose a JPEG, PNG or WebP photo.'), findsOneWidget);
    });

    testWidgets('remove asks first', (tester) async {
      profile.photoUrl = 'https://storage.test/p.jpg';
      await openProfile(tester);
      await tapLabel(tester, 'Photo');
      await tapLabel(tester, 'Remove photo');
      expect(find.text('Remove your photo?'), findsOneWidget);
      await tapLabel(tester, 'Remove photo');
      expect(profile.removed, 1);
      expect(find.text('Photo removed'), findsOneWidget);
      expect(find.text('Add'), findsOneWidget);
    });

    testWidgets('a server refusal is shown', (tester) async {
      picker.next = jpegWithLocation();
      profile.failUpload = apiFailure(422, 'FILE_INVALID');
      await openProfile(tester);
      await tapLabel(tester, 'Photo');
      await tapLabel(tester, 'Take a photo');
      expect(find.text('Server says FILE_INVALID'), findsOneWidget);
    });
  });

  // ---------------------------------------------------------------------------
  group('privacy notice', () {
    Future<void> pumpApp(WidgetTester tester, FakeSecureStore store) async {
      tester.view.physicalSize = const Size(1200, 4000);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpMusaApp(FakeAuthApi(), store);
    }

    testWidgets('readable before signing in', (tester) async {
      await pumpApp(tester, FakeSecureStore());
      await tapLabel(tester, 'Privacy notice');
      expect(find.text('Who is responsible'), findsOneWidget);
      expect(find.text('What we collect'), findsOneWidget);
    });

    testWidgets('and from Settings once signed in', (tester) async {
      await pumpApp(tester, FakeSecureStore()..seedTokens());
      await tapLabel(tester, 'Profile');
      await tapLabel(tester, 'Settings');
      await tapLabel(tester, 'Privacy notice');
      expect(find.text('Who is responsible'), findsOneWidget);
    });
  });

  // ---------------------------------------------------------------------------
  group('admin: export and erase', () {
    late FakeAuthApi auth;
    late FakeSecureStore store;
    late FakeAdminApi admin;
    late FakeSharer sharer;

    setUp(() {
      auth = FakeAuthApi()
        ..onMe = () => fakeMe(roles: [Role.admin], name: 'Alex Morgan');
      store = FakeSecureStore()..seedTokens();
      admin = FakeAdminApi()
        ..add(adminUser(id: 'user-1', name: 'Alex Morgan', roles: [Role.admin]))
        ..add(
          adminUser(
            id: '0193a1b2-c3d4-7000-8000-000000000001',
            name: 'Priya Shah',
            status: AccountStatus.deactivated,
          ),
        )
        ..add(adminUser(id: 'p-active', name: 'Tom Hughes'));
      sharer = FakeSharer();
    });

    Future<void> openPerson(WidgetTester tester, String name) async {
      tester.view.physicalSize = const Size(1200, 7200);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpMusaApp(
        auth,
        store,
        overrides: [
          adminApiProvider.overrideWithValue(admin),
          dataExportSharerProvider.overrideWithValue(sharer),
        ],
      );
      await tapLabel(tester, 'People');
      await tapLabel(tester, name);
    }

    testWidgets('export hands a JSON file to the share sheet', (tester) async {
      await openPerson(tester, 'Priya Shah');
      await tapLabel(tester, 'Export data');
      expect(
        admin.calls,
        contains('export:0193a1b2-c3d4-7000-8000-000000000001'),
      );
      expect(sharer.shared, hasLength(1));
      expect(
        sharer.shared.single.fileName,
        matches(RegExp(r'^musa-data-0193a1b2-\d{4}-\d{2}-\d{2}\.json$')),
      );
      expect(sharer.shared.single.export['account'], isNotNull);
    });

    testWidgets('erasing a deactivated account asks, then shows it erased', (
      tester,
    ) async {
      await openPerson(tester, 'Priya Shah');
      expect(find.text('Reactivate'), findsOneWidget);

      await tapLabel(tester, 'Erase personal data');
      expect(find.text('Erase Priya Shah’s personal data?'), findsOneWidget);
      await tapLabel(tester, 'Cancel');
      expect(admin.calls.where((c) => c.startsWith('erase:')), isEmpty);

      await tapLabel(tester, 'Erase personal data');
      await tapLabel(tester, 'Erase personal data');
      expect(
        admin.calls,
        contains('erase:0193a1b2-c3d4-7000-8000-000000000001'),
      );
      expect(find.text('Personal data erased'), findsWidgets);
      expect(find.text('Erased account'), findsWidgets);
      // Nothing can be done with an erased account any more.
      expect(find.text('Reactivate'), findsNothing);
      expect(find.text('Export data'), findsNothing);
      expect(find.byTooltip('Edit details'), findsNothing);
    });

    testWidgets('an active account can be exported but not erased', (
      tester,
    ) async {
      await openPerson(tester, 'Tom Hughes');
      expect(find.text('Export data'), findsOneWidget);
      expect(find.text('Erase personal data'), findsNothing);
      expect(find.textContaining('once the account is deactivated'), findsOne);
    });
  });

  // ---------------------------------------------------------------------------
  group('retention settings', () {
    testWidgets('checked against the limits, and only changes are sent', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1200, 7200);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      final adminNotifications = FakeAdminNotificationsApi();
      await tester.pumpMusaApp(
        FakeAuthApi()
          ..onMe = () => fakeMe(roles: [Role.admin], name: 'Alex Morgan'),
        FakeSecureStore()..seedTokens(),
        overrides: [
          adminApiProvider.overrideWithValue(FakeAdminApi()),
          adminNotificationsApiProvider.overrideWithValue(adminNotifications),
        ],
      );
      await tapLabel(tester, 'Platform settings');
      expect(find.text('Data retention'), findsOneWidget);

      await enterField(tester, 'Security records (days)', '30');
      await tapLabel(tester, 'Save changes');
      expect(
        find.text('Use a number of days from 90 to 1825.'),
        findsOneWidget,
      );
      expect(adminNotifications.settingsChanges, isEmpty);

      await enterField(tester, 'Security records (days)', '400');
      await enterField(tester, 'Notifications (days)', '120');
      await tapLabel(tester, 'Save changes');
      expect(adminNotifications.settingsChanges, [
        {'notificationRetentionDays': 120, 'securityEventRetentionDays': 400},
      ]);
      expect(find.text('Settings saved'), findsOneWidget);
    });
  });

  // ---------------------------------------------------------------------------
  group('what leaves the phone', () {
    test('photo types are recognised by their first bytes', () {
      expect(PhotoType.sniff(jpegWithLocation()), PhotoType.jpeg);
      expect(
        PhotoType.sniff(
          Uint8List.fromList([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        ),
        PhotoType.png,
      );
      expect(
        PhotoType.sniff(
          Uint8List.fromList('RIFF\x00\x00\x00\x00WEBPVP8 '.codeUnits),
        ),
        PhotoType.webp,
      );
      expect(PhotoType.sniff(Uint8List.fromList('GIF89a'.codeUnits)), isNull);
    });

    test('the GPS block is emptied and nothing else changes', () {
      final original = jpegWithLocation();
      expect(gpsEntryCount(original), 2);
      final cleaned = removeJpegLocation(original);
      expect(gpsEntryCount(cleaned), 0);
      expect(cleaned.length, original.length);
      // The orientation entry in IFD0 is untouched.
      expect(cleaned.sublist(0, 40), original.sublist(0, 40));
      // Not a JPEG, or no EXIF: returned as is.
      final png = Uint8List.fromList([0x89, 0x50, 0x4e, 0x47]);
      expect(removeJpegLocation(png), same(png));
    });

    test('the export file name holds no personal data', () {
      expect(
        exportFileName(
          '0193a1b2-c3d4-7000-8000-000000000001',
          DateTime(2026, 12, 9),
        ),
        'musa-data-0193a1b2-2026-12-09.json',
      );
    });

    test('error reports mask numbers and codes, and drop the user', () {
      expect(
        scrubText('Could not text +44 7700 900123 code 123456 or AB12-CD34'),
        'Could not text [number] code [code] or [code]',
      );
      final event = scrubEvent(
        SentryEvent(
          message: SentryMessage('Failed for 07700900123'),
          user: SentryUser(id: 'u1', username: 'Amelia'),
        ),
        Hint(),
      )!;
      expect(event.user, isNull);
      expect(event.message?.formatted, 'Failed for [number]');
      final http = scrubBreadcrumb(
        Breadcrumb(type: 'http', message: 'GET /x'),
        Hint(),
      );
      expect(http, isNull);
    });
  });
}

// -----------------------------------------------------------------------------
// Fakes

class FakeProfileApi extends ProfileApi {
  FakeProfileApi() : super(Dio(), _NoUploads());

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

class _NoUploads implements PhotoUploader {
  @override
  Future<void> put(PhotoUploadTicket ticket, Uint8List bytes) async {}
}

class FakePhotoPicker implements PhotoPicker {
  Uint8List? next;
  final sources = <PhotoSource>[];

  @override
  Future<Uint8List?> pick(PhotoSource source) async {
    sources.add(source);
    return next;
  }
}

class FakeSharer implements DataExportSharer {
  final shared = <({Map<String, dynamic> export, String fileName})>[];

  @override
  Future<void> share(
    Map<String, dynamic> export, {
    required String fileName,
  }) async {
    shared.add((export: export, fileName: fileName));
  }
}

/// A tiny JPEG header with EXIF: IFD0 has Orientation and a GPS pointer,
/// and the GPS IFD has two entries (latitude ref and latitude).
Uint8List jpegWithLocation() {
  final tiff = BytesBuilder();
  // TIFF header, little-endian, IFD0 at offset 8.
  tiff.add([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]);
  // IFD0: 2 entries.
  tiff.add([0x02, 0x00]);
  // Orientation (0x0112), SHORT, 1, value 1.
  tiff.add([
    0x12,
    0x01,
    0x03,
    0x00,
    0x01,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    0x00,
    0x00,
  ]);
  // GPSInfo (0x8825), LONG, 1, offset 38.
  tiff.add([
    0x25,
    0x88,
    0x04,
    0x00,
    0x01,
    0x00,
    0x00,
    0x00,
    0x26,
    0x00,
    0x00,
    0x00,
  ]);
  // Next IFD: none.
  tiff.add([0x00, 0x00, 0x00, 0x00]);
  // GPS IFD at 38: 2 entries.
  tiff.add([0x02, 0x00]);
  // GPSLatitudeRef 'N'.
  tiff.add([
    0x01,
    0x00,
    0x02,
    0x00,
    0x02,
    0x00,
    0x00,
    0x00,
    0x4e,
    0x00,
    0x00,
    0x00,
  ]);
  // GPSLatitude (pretend inline).
  tiff.add([
    0x02,
    0x00,
    0x05,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x33,
    0x00,
    0x00,
    0x00,
  ]);
  tiff.add([0x00, 0x00, 0x00, 0x00]);
  final exif = [...'Exif'.codeUnits, 0, 0, ...tiff.toBytes()];
  final length = exif.length + 2;
  return Uint8List.fromList([
    0xff, 0xd8, // SOI
    0xff, 0xe1, length >> 8, length & 0xff, ...exif, // APP1
    0xff, 0xda, 0x00, 0x02, // SOS
    0x01, 0x02, 0x03, 0xff, 0xd9,
  ]);
}

/// The entry count of the GPS IFD in [jpegWithLocation]'s layout.
int gpsEntryCount(Uint8List jpeg) {
  // SOI(2) + marker(2) + length(2) + "Exif\0\0"(6) = TIFF starts at 12.
  const tiff = 12;
  const gps = tiff + 38;
  return jpeg[gps] | (jpeg[gps + 1] << 8);
}
