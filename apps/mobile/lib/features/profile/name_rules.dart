/// The same rules as the API's `personNameSchema`
/// (apps/api/src/modules/users/users.service.ts), checked here first so the
/// person sees the problem without a round trip.
const personNameMinLength = 2;
const personNameMaxLength = 100;

final _allowed = RegExp(r"^[\p{L}\p{M}][\p{L}\p{M}' .\-]*$", unicode: true);

/// Trims, collapses runs of spaces and straightens curly apostrophes
/// (phone keyboards type O’Brien), as the server stores it.
String normalisePersonName(String input) => input
    .trim()
    .replaceAll(RegExp(r'\s+'), ' ')
    .replaceAll(RegExp('[‘’]'), "'");

/// A message for the field, or `null` if the name is acceptable.
String? validatePersonName(String input) {
  final name = normalisePersonName(input);
  if (name.isEmpty) return 'Enter your name.';
  if (name.length < personNameMinLength) {
    return 'Enter at least $personNameMinLength letters.';
  }
  if (name.length > personNameMaxLength) {
    return 'Use $personNameMaxLength characters or fewer.';
  }
  if (!_allowed.hasMatch(name)) {
    return 'Use letters, spaces, hyphens and apostrophes only.';
  }
  return null;
}
