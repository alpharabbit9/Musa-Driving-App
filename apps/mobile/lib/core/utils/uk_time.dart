import 'package:intl/date_symbol_data_local.dart';
import 'package:intl/intl.dart';
import 'package:timezone/data/latest_10y.dart' as tz_data;
import 'package:timezone/timezone.dart' as tz;

/// All times are shown in UK time (the client is in London), whatever the
/// phone's own time zone, so a tester in Bangladesh sees the same class time
/// as a student in London. The API sends and receives UTC (ISO-8601).
abstract final class UkTime {
  static const zoneName = 'Europe/London';
  static const locale = 'en_GB';

  static tz.Location? _london;

  /// Loads time zone rules and en_GB date names. Await once at startup,
  /// before any formatting.
  static Future<void> initialise() async {
    if (_london != null) return;
    await initializeDateFormatting(locale);
    tz_data.initializeTimeZones();
    _london = tz.getLocation(zoneName);
  }

  static tz.Location get london {
    final location = _london;
    if (location == null) {
      throw StateError('UkTime.initialise() must be called first.');
    }
    return location;
  }

  /// Converts an instant to London wall-clock time, applying GMT/BST.
  static tz.TZDateTime toLondon(DateTime instant) =>
      tz.TZDateTime.from(instant.toUtc(), london);

  /// Parses an API timestamp (UTC ISO-8601) into London time.
  static tz.TZDateTime parseApi(String iso8601) =>
      toLondon(DateTime.parse(iso8601));

  /// e.g. `08/12/2026`
  static String date(DateTime instant) =>
      DateFormat('dd/MM/yyyy', locale).format(toLondon(instant));

  /// e.g. `Tue 8 Dec`
  static String shortDate(DateTime instant) =>
      DateFormat('EEE d MMM', locale).format(toLondon(instant));

  /// 24-hour clock, e.g. `18:30`
  static String time(DateTime instant) =>
      DateFormat('HH:mm', locale).format(toLondon(instant));

  /// e.g. `Tue 8 Dec, 18:30`
  static String dateTime(DateTime instant) =>
      '${shortDate(instant)}, ${time(instant)}';

  /// `GMT` in winter, `BST` in summer.
  static String zoneAbbreviation(DateTime instant) =>
      toLondon(instant).timeZoneName;
}
