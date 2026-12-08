import 'package:flutter_test/flutter_test.dart';
import 'package:musa_theory/features/auth/phone_number.dart';
import 'package:musa_theory/features/profile/name_rules.dart';

void main() {
  final bangladesh = countries.firstWhere((c) => c.isoCode == 'BD');

  group('toInternational', () {
    test('UK numbers lose their trunk 0', () {
      expect(toInternational(ukCountry, '07700 900123'), '+447700900123');
      expect(toInternational(ukCountry, '7700-900-123'), '+447700900123');
    });

    test('Bangladesh numbers get +880', () {
      expect(toInternational(bangladesh, '01712 345678'), '+8801712345678');
    });

    test('a full international number is kept as typed', () {
      expect(toInternational(ukCountry, '+880 1712 345678'), '+8801712345678');
      expect(toInternational(ukCountry, '00447700900123'), '+447700900123');
    });
  });

  test('looksLikePhoneNumber is only a rough check', () {
    expect(looksLikePhoneNumber('+447700900123'), isTrue);
    expect(looksLikePhoneNumber('+44123'), isFalse);
    expect(looksLikePhoneNumber('+0447700900123'), isFalse);
  });

  test('splitInternational and displayPhone', () {
    final (country, national) = splitInternational('+447700900123');
    expect(country, ukCountry);
    expect(national, '07700900123');
    expect(splitInternational('+8801712345678').$1, bangladesh);
    expect(displayPhone('+447700900123'), '+44 7700 900123');
    expect(displayPhone('+8801712345678'), '+880 1712345678');
  });

  group('person names', () {
    test('accepts real names, including accents and apostrophes', () {
      for (final name in [
        'Amelia Clarke',
        'Zoë Brontë',
        "Siobhan O'Brien",
        'Jean-Luc',
        'Md. Rahman',
      ]) {
        expect(validatePersonName(name), isNull, reason: name);
      }
    });

    test('refuses empty, too short and odd input', () {
      expect(validatePersonName('  '), isNotNull);
      expect(validatePersonName('A'), isNotNull);
      expect(validatePersonName('Amelia 2'), isNotNull);
      expect(validatePersonName('-Amelia'), isNotNull);
    });

    test('normalises spaces and curly apostrophes like the server', () {
      expect(normalisePersonName('  Siobhan   O’Brien '), "Siobhan O'Brien");
    });
  });
}
