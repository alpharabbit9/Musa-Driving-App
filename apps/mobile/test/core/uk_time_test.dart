import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/core/utils/uk_time.dart';

void main() {
  setUpAll(UkTime.initialise);

  group('UkTime', () {
    test('winter times are GMT (UTC+0)', () {
      final instant = DateTime.utc(2026, 12, 8, 18, 30);
      expect(UkTime.time(instant), '18:30');
      expect(UkTime.date(instant), '08/12/2026');
      expect(UkTime.zoneAbbreviation(instant), 'GMT');
    });

    test('summer times are BST (UTC+1)', () {
      final instant = DateTime.utc(2026, 7, 1, 17, 30);
      expect(UkTime.time(instant), '18:30');
      expect(UkTime.zoneAbbreviation(instant), 'BST');
    });

    test('clocks go forward at 01:00 UTC on the last Sunday of March', () {
      expect(UkTime.time(DateTime.utc(2026, 3, 29, 0, 59)), '00:59');
      expect(UkTime.time(DateTime.utc(2026, 3, 29, 1, 0)), '02:00');
    });

    test('clocks go back at 01:00 UTC on the last Sunday of October', () {
      expect(UkTime.time(DateTime.utc(2026, 10, 25, 0, 59)), '01:59');
      expect(UkTime.time(DateTime.utc(2026, 10, 25, 1, 0)), '01:00');
    });

    test('a Bangladesh-local instant is shown in London time', () {
      // 23:30 in Dhaka (UTC+6) on 8 Dec is 17:30 in London.
      final dhaka = DateTime.parse('2026-12-08T23:30:00+06:00');
      expect(UkTime.time(dhaka), '17:30');
    });

    test('parses API timestamps and formats the short date', () {
      final parsed = UkTime.parseApi('2026-12-08T18:30:00.000Z');
      expect(parsed.hour, 18);
      expect(UkTime.dateTime(parsed), 'Tue 8 Dec, 18:30');
    });
  });
}
