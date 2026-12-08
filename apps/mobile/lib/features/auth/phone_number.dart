import 'package:flutter/foundation.dart';

/// A country in the phone screen's picker.
@immutable
class Country {
  const Country(this.isoCode, this.name, this.dialCode);

  final String isoCode;
  final String name;

  /// Calling code without the plus, e.g. `44`.
  final String dialCode;

  String get label => '$name (+$dialCode)';
}

/// The UK is the default (plan.md Phase 3). The rest are the countries
/// students are most likely to have numbers from; the server accepts any
/// valid number, and "+" followed by the full number works for all others.
const ukCountry = Country('GB', 'United Kingdom', '44');

const countries = <Country>[
  ukCountry,
  Country('IE', 'Ireland', '353'),
  Country('BD', 'Bangladesh', '880'),
  Country('IN', 'India', '91'),
  Country('PK', 'Pakistan', '92'),
  Country('LK', 'Sri Lanka', '94'),
  Country('NP', 'Nepal', '977'),
  Country('AF', 'Afghanistan', '93'),
  Country('SO', 'Somalia', '252'),
  Country('NG', 'Nigeria', '234'),
  Country('GH', 'Ghana', '233'),
  Country('KE', 'Kenya', '254'),
  Country('PL', 'Poland', '48'),
  Country('RO', 'Romania', '40'),
  Country('LT', 'Lithuania', '370'),
  Country('PT', 'Portugal', '351'),
  Country('ES', 'Spain', '34'),
  Country('FR', 'France', '33'),
  Country('DE', 'Germany', '49'),
  Country('TR', 'Turkey', '90'),
  Country('AE', 'United Arab Emirates', '971'),
  Country('SA', 'Saudi Arabia', '966'),
  Country('US', 'United States or Canada', '1'),
];

/// Builds the number to send from what the person typed.
///
/// - `+…` or `00…` is taken as a full international number.
/// - Otherwise it is a national number for [country]; a leading trunk `0`
///   is dropped (07700 900123 → +447700900123).
///
/// The server does the real validation (libphonenumber); this only shapes
/// the input.
String toInternational(Country country, String input) {
  var digits = input.replaceAll(RegExp(r'[\s\-().]'), '');
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('00')) return '+${digits.substring(2)}';
  if (digits.startsWith('0')) digits = digits.substring(1);
  return '+${country.dialCode}$digits';
}

final _plausible = RegExp(r'^\+[1-9]\d{6,14}$');

/// A quick check before asking the server: a plus and 7–15 digits.
bool looksLikePhoneNumber(String international) =>
    _plausible.hasMatch(international);

/// A number for people to read: "+44 7700 900123".
String displayPhone(String phoneE164) {
  final (country, _) = splitInternational(phoneE164);
  final prefix = '+${country.dialCode}';
  if (!phoneE164.startsWith(prefix)) return phoneE164;
  final rest = phoneE164.substring(prefix.length);
  if (country == ukCountry && rest.length == 10) {
    return '$prefix ${rest.substring(0, 4)} ${rest.substring(4)}';
  }
  return '$prefix $rest';
}

/// Splits a stored number back into a country and national part, to fill the
/// phone screen with the last number used. Longest calling code wins.
(Country, String) splitInternational(String phoneE164) {
  final sorted = [...countries]
    ..sort((a, b) => b.dialCode.length.compareTo(a.dialCode.length));
  for (final country in sorted) {
    final prefix = '+${country.dialCode}';
    if (phoneE164.startsWith(prefix)) {
      final national = phoneE164.substring(prefix.length);
      // UK numbers are written with their trunk 0 at home.
      return (country, country == ukCountry ? '0$national' : national);
    }
  }
  return (ukCountry, phoneE164);
}
